-- =============================================================================
-- Migration T5: Structured Match Rationale & Comparison Shared Snapshot
--
-- Scope constraints:
-- - Does NOT alter RLS policies, grants, auth, or verification_status enum.
-- - Issues ZERO GRANT/REVOKE statements; CREATE OR REPLACE preserves exact
--   signatures, SECURITY DEFINER boundaries, and existing function ACLs.
-- - Stores no private IDs or locator notes in public comparison snapshots.
-- =============================================================================

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS match_rationale JSONB
    CHECK (match_rationale IS NULL OR jsonb_typeof(match_rationale) = 'object');

ALTER TABLE public.comparison_properties
  ADD COLUMN IF NOT EXISTS shared_snapshot JSONB
    CHECK (shared_snapshot IS NULL OR jsonb_typeof(shared_snapshot) = 'object');

-- Preserve M2 private-ID redaction; add cp.shared_snapshot to raw_items only.
CREATE OR REPLACE FUNCTION public.get_public_comparison_by_token(p_share_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comp RECORD;
  v_agent JSONB;
  v_items JSONB;
BEGIN
  IF p_share_token IS NULL OR LENGTH(TRIM(p_share_token)) < 16 THEN
    RETURN NULL;
  END IF;

  SELECT c.id, c.agent_id, c.title, c.summary_note, c.share_token, c.status, c.created_at
  INTO v_comp
  FROM public.comparisons c
  WHERE c.share_token = TRIM(p_share_token)
    AND c.status = 'SHARED'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT to_jsonb(a) INTO v_agent
  FROM (
    SELECT
      p.full_name, p.email, p.phone, p.agent_slug, p.business_name,
      p.profile_image, p.bio, p.market_focus,
      p.trec_license_number, p.sponsoring_broker_name,
      p.iabs_url, p.consumer_protection_url
    FROM public.profiles p
    WHERE p.id = v_comp.agent_id
    LIMIT 1
  ) a;

  SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.display_order ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      cp.id,
      cp.comparison_id,
      cp.property_id,
      cp.display_order,
      cp.agent_notes,
      cp.pros,
      cp.cons,
      cp.estimated_monthly_note,
      cp.verified_move_in_fees_note,
      cp.shared_snapshot,
      cp.renter_reaction,
      cp.renter_comment,
      cp.renter_reacted_at
    FROM public.comparison_properties cp
    WHERE cp.comparison_id = v_comp.id
    ORDER BY cp.display_order ASC
  ) i;

  RETURN jsonb_build_object(
    'id', v_comp.id,
    'title', v_comp.title,
    'summary_note', v_comp.summary_note,
    'share_token', v_comp.share_token,
    'status', v_comp.status,
    'created_at', v_comp.created_at,
    'agent', v_agent,
    'raw_items', v_items
  );
END;
$$;

-- Preserve T1 renter_preferences persistence; additionally store match_rationale
-- on captured matches when supplied in p_matches.
CREATE OR REPLACE FUNCTION public.capture_public_concierge_lead(
  p_agent_slug TEXT,
  p_full_name TEXT,
  p_email TEXT,
  p_phone TEXT,
  p_consent_granted BOOLEAN,
  p_consent_text TEXT,
  p_criteria JSONB,
  p_brief_summary TEXT,
  p_transcript TEXT,
  p_matches JSONB,
  p_requested_tour_property_id UUID DEFAULT NULL,
  p_preferred_tour_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
set search_path = ''
as $$
declare
  picks jsonb := coalesce(p_criteria->'shortlist_ids','[]');
  ids uuid[];
  names text[];
  result jsonb;
begin
  if jsonb_typeof(picks) <> 'array' or jsonb_array_length(picks)>3 then
    raise exception 'Select up to three communities.';
  end if;
  select array(select x::uuid from jsonb_array_elements_text(picks) x) into ids;
  if cardinality(ids) <> (select count(distinct x) from unnest(ids) x) then
    raise exception 'Each selection must be unique.';
  end if;
  if (p_requested_tour_property_id is null) <> (p_preferred_tour_at is null)
    or not isfinite(p_preferred_tour_at) or
    (p_preferred_tour_at at time zone 'America/Chicago')::date < (now() at time zone 'America/Chicago')::date then
    raise exception 'Select a valid preferred tour date.';
  end if;

  if cardinality(ids)>0 or p_requested_tour_property_id is not null then
    perform pg_advisory_xact_lock(781442);
    if exists (
      select from unnest(array_remove(array_append(ids,p_requested_tour_property_id),null)) i(id)
      where not exists (select from jsonb_array_elements(p_matches) m where m->>'property_id'=i.id::text)
        or not exists (select from intake.current_checks c where c.property_id=i.id)
    ) then raise exception 'Inventory changed. Refresh your search or clear your selections.'; end if;
    select array_agg(p.property_name order by i.n) into names
    from unnest(ids) with ordinality i(id,n) join public.properties p on p.id=i.id;
  end if;

  result := intake.capture_public_concierge_lead($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12);

  if jsonb_typeof(p_matches) = 'array' then
    update public.matches m
    set match_rationale = pm->'match_rationale'
    from jsonb_array_elements(p_matches) pm
    where m.search_id = (result->>'searchId')::uuid
      and m.property_id::text = pm->>'property_id'
      and jsonb_typeof(pm->'match_rationale') = 'object';
  end if;

  update public.renter_preferences
  set
    budget_soft = case
      when jsonb_typeof(p_criteria->'budget_soft') = 'number'
        then case when (p_criteria->>'budget_soft')::numeric >= 0
          then (p_criteria->>'budget_soft')::numeric
          else null
        end
      when jsonb_typeof(p_criteria->'budget_soft') = 'string'
        then case when (p_criteria->>'budget_soft') ~ '^[0-9]+(\.[0-9]+)?$'
          then (p_criteria->>'budget_soft')::numeric
          else null
        end
      else null
    end,
    move_in_month = case
      when jsonb_typeof(p_criteria->'move_in_month') in ('number', 'string')
        then case when (p_criteria->>'move_in_month') ~ '^[0-9]{1,2}$'
          then case when (p_criteria->>'move_in_month')::integer between 1 and 12
            then (p_criteria->>'move_in_month')::integer
            else null
          end
          else null
        end
      else null
    end,
    move_in_year = case
      when jsonb_typeof(p_criteria->'move_in_year') in ('number', 'string')
        then case when (p_criteria->>'move_in_year') ~ '^[0-9]{4}$'
          then case when (p_criteria->>'move_in_year')::integer between 1900 and 2100
            then (p_criteria->>'move_in_year')::integer
            else null
          end
          else null
        end
      else null
    end,
    move_in_flexible = case
      when jsonb_typeof(p_criteria->'move_in_flexible') = 'boolean'
        then (p_criteria->>'move_in_flexible')::boolean
      else false
    end,
    pets_required = case
      when (p_criteria->>'pets_required') in ('none', 'dog', 'cat', 'other', 'unknown')
        then (p_criteria->>'pets_required')::public.pets_required
      else 'unknown'::public.pets_required
    end,
    parking_required = case
      when jsonb_typeof(p_criteria->'parking_required') = 'boolean'
        then (p_criteria->>'parking_required')::boolean
      else null
    end,
    field_provenance = case
      when jsonb_typeof(p_criteria->'field_provenance') = 'object'
        then p_criteria->'field_provenance'
      else '{}'::jsonb
    end
  where client_id = (result->>'clientId')::uuid;

  if cardinality(ids)>0 then
    update public.leads set shortlist_names=names where id=(result->>'leadId')::uuid;
    if not found then raise exception 'Could not save selections.'; end if;
  end if;
  -- A requested date is a preference. Only a confirmed tour should advance the pipeline.
  if p_requested_tour_property_id is not null then
    update public.clients set status='New Lead' where id=(result->>'clientId')::uuid and status='Tour Scheduled';
  end if;
  return result;
end;
$$;
