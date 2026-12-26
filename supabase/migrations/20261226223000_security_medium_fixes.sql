-- =============================================================================
-- Security medium fixes (REVIEW.md M1, M2, M3)
-- Compatible with hosted Supabase PostgreSQL and embedded PGlite.
-- =============================================================================

-- M1. Database generated tour passport tokens use cryptographic randomness.
-- gen_random_uuid() is built into PostgreSQL 13+ and PGlite and uses a CSPRNG.
-- Two UUIDs give 244 bits of cryptographic entropy as 64 hex characters.
-- pgcrypto gen_random_bytes() is not bundled with the embedded PGlite runtime.
-- Existing passport tokens are intentionally not rotated so links already sent
-- to renters keep working.
CREATE OR REPLACE FUNCTION private.ensure_tour_passport_token()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.passport_token IS NULL OR LENGTH(TRIM(NEW.passport_token)) < 16 THEN
    NEW.passport_token :=
      REPLACE(gen_random_uuid()::text, '-', '') || REPLACE(gen_random_uuid()::text, '-', '');
  END IF;
  RETURN NEW;
END;
$$;

-- M2. Public shared comparison payload no longer returns internal client_id or
-- agent_id, and the agent branding object no longer includes the agent profile id.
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

REVOKE ALL ON FUNCTION public.get_public_comparison_by_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_comparison_by_token(TEXT) TO anon, authenticated;

-- M3. Writes may only reference a client owned by the current agent.
-- The clients lookup runs as the caller, so clients RLS already hides other
-- agents' clients. The explicit agent_id check keeps the rule self contained.
CREATE OR REPLACE FUNCTION private.client_belongs_to_current_agent(p_client_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT p_client_id IS NULL OR EXISTS (
    SELECT 1 FROM public.clients c
    WHERE c.id = p_client_id
      AND c.agent_id = (SELECT private.current_agent_profile_id())
  );
$$;

REVOKE ALL ON FUNCTION private.client_belongs_to_current_agent(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.client_belongs_to_current_agent(UUID) TO authenticated;

DROP POLICY IF EXISTS tours_client_owned_insert ON public.tours;
CREATE POLICY tours_client_owned_insert ON public.tours
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS tours_client_owned_update ON public.tours;
CREATE POLICY tours_client_owned_update ON public.tours
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS tasks_client_owned_insert ON public.tasks;
CREATE POLICY tasks_client_owned_insert ON public.tasks
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS tasks_client_owned_update ON public.tasks;
CREATE POLICY tasks_client_owned_update ON public.tasks
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS interactions_client_owned_insert ON public.interactions;
CREATE POLICY interactions_client_owned_insert ON public.interactions
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS interactions_client_owned_update ON public.interactions;
CREATE POLICY interactions_client_owned_update ON public.interactions
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS comparisons_client_owned_insert ON public.comparisons;
CREATE POLICY comparisons_client_owned_insert ON public.comparisons
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

DROP POLICY IF EXISTS comparisons_client_owned_update ON public.comparisons;
CREATE POLICY comparisons_client_owned_update ON public.comparisons
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));
