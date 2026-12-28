-- Observed facts are immutable. Status and a write-once successor are metadata.
CREATE TYPE public.promotion_status AS ENUM (
  'staged', 'normalized', 'proposed', 'confirmed', 'rights_labeled',
  'promoted', 'held', 'stale', 'rejected'
);

ALTER TABLE public.properties ADD COLUMN last_verified_at timestamptz;

CREATE TABLE public.fact_observation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE RESTRICT,
  field_group text NOT NULL CHECK (length(btrim(field_group)) BETWEEN 1 AND 200),
  payload jsonb NOT NULL,
  source text NOT NULL CHECK (length(btrim(source)) BETWEEN 1 AND 1000),
  observed_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(observed_at)),
  confidence numeric NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  status public.promotion_status NOT NULL DEFAULT 'staged',
  rights_snapshot jsonb NOT NULL DEFAULT '{}',
  -- Remembers confirmation even after promotion/holding, so re-confirmation
  -- cannot create cycles or detach a previously confirmed historical row.
  confirmed_at timestamptz,
  superseded_by uuid REFERENCES public.fact_observation(id)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  CHECK (superseded_by IS DISTINCT FROM id)
);

CREATE INDEX fact_observation_history
  ON public.fact_observation(community_id, field_group, observed_at DESC, id);
CREATE INDEX fact_observation_successor ON public.fact_observation(superseded_by)
  WHERE superseded_by IS NOT NULL;
CREATE UNIQUE INDEX fact_observation_current
  ON public.fact_observation(community_id, field_group)
  WHERE confirmed_at IS NOT NULL AND superseded_by IS NULL;

CREATE FUNCTION private.guard_fact_observation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'Observations are permanent; append a correction instead';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- BEFORE triggers run even for ON CONFLICT DO NOTHING. Reject reused IDs
    -- before touching lineage, including concurrent inserts of the same ID.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.id::text, 280101));
    IF EXISTS (SELECT 1 FROM public.fact_observation WHERE id = NEW.id) THEN
      RAISE EXCEPTION 'Observation ID already exists; append with a new ID';
    END IF;
    IF NEW.superseded_by IS NOT NULL OR NEW.confirmed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Observation lineage is managed by confirmation';
    END IF;
  ELSE
    IF (to_jsonb(NEW) - ARRAY['status', 'superseded_by']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status', 'superseded_by']) THEN
      RAISE EXCEPTION 'Observation values are immutable; append a correction instead';
    END IF;
    IF NEW.superseded_by IS DISTINCT FROM OLD.superseded_by AND
       (pg_trigger_depth() < 2 OR OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL) THEN
      RAISE EXCEPTION 'Observation successor is write-once and managed by confirmation';
    END IF;
  END IF;

  IF NEW.status = 'confirmed' AND
     (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    IF NEW.confirmed_at IS NOT NULL OR NEW.superseded_by IS NOT NULL THEN
      RAISE EXCEPTION 'Already confirmed; append a new observation for a recheck';
    END IF;
    -- Serialize confirmations for a community; the unique index also prevents
    -- competing heads under stronger transaction isolation. Retry serialization
    -- or unique conflicts as a whole transaction.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.community_id::text, 280100));
    NEW.confirmed_at := clock_timestamp();
    -- BEFORE is intentional: free the unique head before inserting its successor.
    -- The deferred FK validates the successor once the new row exists.
    UPDATE public.fact_observation SET superseded_by = NEW.id
      WHERE community_id = NEW.community_id AND field_group = NEW.field_group
        AND confirmed_at IS NOT NULL AND superseded_by IS NULL AND id <> NEW.id;
    UPDATE public.properties
      SET last_verified_at = greatest(last_verified_at, NEW.observed_at)
      WHERE id = NEW.community_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER fact_observation_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.fact_observation
  FOR EACH ROW EXECUTE FUNCTION private.guard_fact_observation();
CREATE TRIGGER fact_observation_no_truncate
  BEFORE TRUNCATE ON public.fact_observation
  FOR EACH STATEMENT EXECUTE FUNCTION private.guard_fact_observation();
REVOKE ALL ON FUNCTION private.guard_fact_observation() FROM PUBLIC, anon, authenticated;

-- Rights and source evidence remain private to intake reviewers, as in intake.
CREATE FUNCTION private.can_review_observations() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM intake.admins WHERE user_id = (SELECT auth.uid()))
$$;
REVOKE ALL ON FUNCTION private.can_review_observations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_review_observations() TO authenticated;
ALTER TABLE public.fact_observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fact_observation FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.fact_observation FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.fact_observation TO authenticated;
GRANT UPDATE(status) ON public.fact_observation TO authenticated;
CREATE POLICY fact_observation_review ON public.fact_observation TO authenticated
  USING ((SELECT private.can_review_observations()))
  WITH CHECK ((SELECT private.can_review_observations()));

CREATE INDEX properties_recheck ON public.properties(last_verified_at ASC NULLS FIRST, id)
  WHERE property_status IN ('ACTIVE', 'LEASE_UP') AND NOT is_demo_seed;
CREATE VIEW public.stale_communities WITH (security_invoker = true) AS
  SELECT id AS community_id, property_name, address, city, state, postal_code,
         property_status, last_verified_at
  FROM public.properties
  WHERE property_status IN ('ACTIVE', 'LEASE_UP') AND NOT is_demo_seed
    AND (last_verified_at IS NULL OR last_verified_at < statement_timestamp() - interval '14 days')
  ORDER BY last_verified_at ASC NULLS FIRST, id;
REVOKE ALL ON public.stale_communities FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stale_communities TO authenticated;

-- Existing verification writers keep their current projections, but every new
-- check now also appends its evidence to the permanent ledger. A plan's identity
-- is part of its group so confirming A2 never supersedes A1.
CREATE FUNCTION private.observe_inventory_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.fact_observation
    (community_id, field_group, payload, source, observed_at, confidence, status, rights_snapshot)
  SELECT f.property_id, 'inventory:' || NEW.plan_id, NEW.snapshot,
    'property_sources/' || NEW.source_id, NEW.checked, coalesce(s.feed_confidence, 85), 'confirmed',
    jsonb_build_object('check_id', NEW.id, 'actor', NEW.actor, 'source', to_jsonb(s),
      'authorized_at', NEW.authorized_at, 'authorization', to_jsonb(a))
  FROM public.floor_plans f
  JOIN public.property_sources s ON s.id = NEW.source_id AND s.property_id = f.property_id
  JOIN intake.directory_leasing_authorizations a ON a.site_key = NEW.site_key
  WHERE f.id = NEW.plan_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory observation requires matching source and authorization'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER plan_check_observation AFTER INSERT ON intake.plan_checks
  FOR EACH ROW EXECUTE FUNCTION private.observe_inventory_check();
REVOKE ALL ON FUNCTION private.observe_inventory_check() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.observe_property_pricing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.property_sources;
BEGIN
  SELECT * INTO s FROM public.property_sources WHERE id = NEW.source_id AND property_id = NEW.property_id;
  INSERT INTO public.fact_observation
    (community_id, field_group, payload, source, observed_at, confidence, status, rights_snapshot)
  VALUES (NEW.property_id, 'pricing:' || coalesce(NEW.floor_plan_id::text, 'community'), to_jsonb(NEW),
    'property_pricing/' || NEW.id, coalesce(s.last_checked_at, NEW.created_at), coalesce(s.feed_confidence, 0),
    CASE WHEN NEW.verification_status = 'VERIFIED' AND s.verification_status = 'VERIFIED'
      THEN 'confirmed'::public.promotion_status
      WHEN NEW.verification_status = 'OUTDATED' THEN 'stale'::public.promotion_status
      ELSE 'proposed'::public.promotion_status END,
    jsonb_build_object('source', to_jsonb(s), 'basis', 'legacy_source_no_explicit_rights_grant'));
  RETURN NEW;
END;
$$;
CREATE TRIGGER property_pricing_observation AFTER INSERT ON public.property_pricing
  FOR EACH ROW EXECUTE FUNCTION private.observe_property_pricing();
REVOKE ALL ON FUNCTION private.observe_property_pricing() FROM PUBLIC, anon, authenticated;
