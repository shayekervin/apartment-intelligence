-- Additive source/field-group rights. Existing catalogs and intake are unchanged.
-- No rights are inferred or seeded: an operator must record permission evidence.
CREATE TABLE public.source_rights (
  source TEXT NOT NULL CHECK (btrim(source) <> ''),
  field_group TEXT NOT NULL CHECK (btrim(field_group) <> ''),
  can_store BOOLEAN NOT NULL DEFAULT FALSE,
  can_locator_view BOOLEAN NOT NULL DEFAULT FALSE,
  can_renter_display BOOLEAN NOT NULL DEFAULT FALSE,
  can_ai_match BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ,
  evidence_ref TEXT NOT NULL CHECK (btrim(evidence_ref) <> ''),
  PRIMARY KEY (source, field_group)
);

CREATE TABLE public.source_rights_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source TEXT NOT NULL,
  field_group TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  changed_by UUID,
  changed_by_role TEXT NOT NULL,
  session_user_name TEXT NOT NULL,
  old_row JSONB,
  new_row JSONB
);
CREATE INDEX source_rights_audit_history
  ON public.source_rights_audit (source, field_group, changed_at, id);

-- These are shared operator-managed permissions, not tenant-owned data.
ALTER TABLE public.source_rights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_rights FORCE ROW LEVEL SECURITY;
ALTER TABLE public.source_rights_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_rights_audit FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.source_rights, public.source_rights_audit FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.source_rights_audit_id_seq FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.audit_source_rights() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.source_rights_audit (
    source, field_group, operation, changed_by, changed_by_role,
    session_user_name, old_row, new_row
  ) VALUES (
    CASE WHEN TG_OP = 'DELETE' THEN OLD.source ELSE NEW.source END,
    CASE WHEN TG_OP = 'DELETE' THEN OLD.field_group ELSE NEW.field_group END,
    TG_OP, auth.uid(),
    coalesce(nullif(current_setting('role', true), 'none'), session_user),
    session_user,
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.audit_source_rights() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER source_rights_audit_change
  AFTER INSERT OR UPDATE OR DELETE ON public.source_rights
  FOR EACH ROW EXECUTE FUNCTION private.audit_source_rights();

-- Each switch is independent. NULL expiry means permission has no scheduled end.
-- Unknown uses and NULL arguments deny access, as do missing/expired rows.
-- statement_timestamp() also observes expiry in a long-lived transaction.
CREATE FUNCTION public.can_read(source TEXT, field_group TEXT, "use" TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT CASE $3
      WHEN 'store' THEN r.can_store
      WHEN 'locator_view' THEN r.can_locator_view
      WHEN 'renter_display' THEN r.can_renter_display
      WHEN 'ai_match' THEN r.can_ai_match
      ELSE FALSE
    END
    FROM public.source_rights r
    WHERE r.source = $1 AND r.field_group = $2
      AND (r.expires_at IS NULL OR r.expires_at > statement_timestamp())
  ), FALSE)
$$;
REVOKE ALL ON FUNCTION public.can_read(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_read(TEXT, TEXT, TEXT) TO anon, authenticated;

-- Facts already carry their observation's provider. Scope prefixes group layout
-- and unit instances, e.g. layout:a1 -> layout; no wildcard or cross-source grant.
-- Owner-executed barrier views deliberately expose only filtered fact columns;
-- callers never receive privileges on the private intake tables.
CREATE VIEW public.facts_for_locator WITH (security_barrier = true) AS
  SELECT f.property_id, o.provider AS source,
    split_part(f.scope, ':', 1) AS field_group,
    f.scope, f.field, f.val, f.confidence, f.observed
  FROM intake.facts f
  JOIN intake.observations o ON o.id = f.observation
  JOIN intake.providers p ON p.code = o.provider
  WHERE o.state = 'linked' AND o.property_id = f.property_id
    AND p.enabled AND p.process_ok AND p.store_ok AND p.permanent_ok
    AND nullif(trim(p.evidence), '') IS NOT NULL AND p.display_ok
    AND (p.expires_at IS NULL OR p.expires_at > statement_timestamp())
    AND auth.uid() IS NOT NULL
    AND public.can_read(o.provider, split_part(f.scope, ':', 1), 'locator_view');

CREATE VIEW public.facts_for_renter WITH (security_barrier = true) AS
  SELECT f.property_id, o.provider AS source,
    split_part(f.scope, ':', 1) AS field_group,
    f.scope, f.field, f.val, f.confidence, f.observed
  FROM intake.facts f
  JOIN intake.observations o ON o.id = f.observation
  JOIN intake.providers p ON p.code = o.provider
  WHERE o.state = 'linked' AND o.property_id = f.property_id
    AND p.enabled AND p.process_ok AND p.store_ok AND p.permanent_ok
    AND nullif(trim(p.evidence), '') IS NOT NULL AND p.display_ok
    AND (p.expires_at IS NULL OR p.expires_at > statement_timestamp())
    AND public.can_read(o.provider, split_part(f.scope, ':', 1), 'renter_display')
    -- Preserve the existing absolute boundary for private locator business data.
    AND split_part(f.scope, ':', 1) <> 'locator';

-- An AI-only grant must not make a fact visible to a renter or locator.
CREATE VIEW public.facts_for_ai_match WITH (security_barrier = true) AS
  SELECT f.property_id, o.provider AS source,
    split_part(f.scope, ':', 1) AS field_group,
    f.scope, f.field, f.val, f.confidence, f.observed
  FROM intake.facts f
  JOIN intake.observations o ON o.id = f.observation
  JOIN intake.providers p ON p.code = o.provider
  WHERE o.state = 'linked' AND o.property_id = f.property_id
    AND p.enabled AND p.process_ok AND p.store_ok AND p.permanent_ok
    AND nullif(trim(p.evidence), '') IS NOT NULL AND p.match_ok
    AND (p.expires_at IS NULL OR p.expires_at > statement_timestamp())
    AND public.can_read(o.provider, split_part(f.scope, ':', 1), 'ai_match')
    AND split_part(f.scope, ':', 1) <> 'locator';

REVOKE ALL ON public.facts_for_locator, public.facts_for_renter, public.facts_for_ai_match
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.facts_for_locator TO authenticated;
GRANT SELECT ON public.facts_for_renter TO anon, authenticated;

-- Hosted Supabase has service_role; embedded PostgreSQL need not. Even the
-- service role writes history only through the trigger, and cannot truncate it.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.source_rights, public.source_rights_audit FROM service_role;
    REVOKE ALL ON SEQUENCE public.source_rights_audit_id_seq FROM service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.source_rights TO service_role;
    GRANT SELECT ON public.source_rights_audit TO service_role;
    GRANT EXECUTE ON FUNCTION public.can_read(TEXT, TEXT, TEXT) TO service_role;
    GRANT SELECT ON public.facts_for_locator, public.facts_for_renter, public.facts_for_ai_match TO service_role;
  END IF;
END $$;
