-- =============================================================================
-- Migration 0006: Texas TREC Brokerage Compliance & Private Locator Commissions
-- 1. Adds TREC license, sponsoring broker, IABS URL, and Consumer Protection URL
--    to `public.profiles` and exposes them on public branding RPCs.
-- 2. Creates `public.property_locator_notes` for locator-only Send/Escort
--    commission percentages and guest-card registration rules — strictly
--    revoked from `anon` so renters can NEVER read commission payouts.
-- =============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS trec_license_number TEXT,
  ADD COLUMN IF NOT EXISTS sponsoring_broker_name TEXT,
  ADD COLUMN IF NOT EXISTS iabs_url TEXT,
  ADD COLUMN IF NOT EXISTS consumer_protection_url TEXT
    DEFAULT 'https://www.trec.texas.gov/sites/default/files/pdf-forms/CN%201-5_0.pdf';

-- Private locator-only commission & guest-card intelligence per shared property
CREATE TABLE IF NOT EXISTS public.property_locator_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL UNIQUE REFERENCES public.properties(id) ON DELETE CASCADE,
  management_company TEXT,
  send_commission_pct NUMERIC(5,2) CHECK (send_commission_pct IS NULL OR (send_commission_pct >= 0 AND send_commission_pct <= 200)),
  escort_commission_pct NUMERIC(5,2) CHECK (escort_commission_pct IS NULL OR (escort_commission_pct >= 0 AND escort_commission_pct <= 200)),
  flat_bonus_amount INTEGER CHECK (flat_bonus_amount IS NULL OR flat_bonus_amount >= 0),
  min_lease_months INTEGER DEFAULT 12 CHECK (min_lease_months IS NULL OR min_lease_months >= 1),
  income_requirement_multiplier NUMERIC(3,1) DEFAULT 3.0,
  guest_card_rules TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_property_locator_notes_property_id
  ON public.property_locator_notes(property_id);

DROP TRIGGER IF EXISTS trg_property_locator_notes_updated_at ON public.property_locator_notes;
CREATE TRIGGER trg_property_locator_notes_updated_at
  BEFORE UPDATE ON public.property_locator_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Strict Defense-in-Depth: Authenticated locators ONLY; zero `anon` privileges
REVOKE ALL ON TABLE public.property_locator_notes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.property_locator_notes TO authenticated;

ALTER TABLE public.property_locator_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_locator_notes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS property_locator_notes_authenticated_select ON public.property_locator_notes;
CREATE POLICY property_locator_notes_authenticated_select ON public.property_locator_notes
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS property_locator_notes_authenticated_insert ON public.property_locator_notes;
CREATE POLICY property_locator_notes_authenticated_insert ON public.property_locator_notes
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS property_locator_notes_authenticated_update ON public.property_locator_notes;
CREATE POLICY property_locator_notes_authenticated_update ON public.property_locator_notes
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

-- Seed clearly labeled [DEMO SEED] locator commission intel for the 8 DFW demo properties
INSERT INTO public.property_locator_notes (
  property_id, management_company, send_commission_pct, escort_commission_pct,
  flat_bonus_amount, min_lease_months, income_requirement_multiplier, guest_card_rules
)
SELECT v.property_id, v.mgmt, v.send_pct, v.escort_pct, v.bonus, 12, 3.0, v.rules
FROM (
  VALUES
    ('11111111-1111-4111-8111-111111111101'::UUID, 'Cortland [DEMO]', 50.0, 100.0, NULL::INTEGER, '[DEMO SEED] Register guest card via leasing portal 24h prior to first visit; client must list locator on application.'),
    ('11111111-1111-4111-8111-111111111102'::UUID, 'Greystar High-Rise [DEMO]', 50.0, 100.0, 250, '[DEMO SEED] Escort requires advance concierge appointment; 12+ month lease required for full payout.'),
    ('11111111-1111-4111-8111-111111111103'::UUID, 'Bell Partners [DEMO]', 50.0, 75.0, NULL::INTEGER, '[DEMO SEED] Email guest card to leasing desk before client tours; 60-day protection window.'),
    ('11111111-1111-4111-8111-111111111104'::UUID, 'Lincoln / Willow Bridge [DEMO]', 50.0, 100.0, NULL::INTEGER, '[DEMO SEED] Confirm active locator commission rate sheet prior to submitting guest card.'),
    ('11111111-1111-4111-8111-111111111105'::UUID, ' Bozzuto / North DFW [DEMO]', 50.0, 100.0, NULL::INTEGER, '[DEMO SEED] Guest card valid 30 days; client must name locator on initial tour sign-in.'),
    ('11111111-1111-4111-8111-111111111106'::UUID, 'RPM Living [DEMO]', 50.0, 75.0, NULL::INTEGER, '[DEMO SEED] Register via phone/email with Near Southside leasing desk.'),
    ('11111111-1111-4111-8111-111111111107'::UUID, 'Boutique Oak Cliff Mgmt [DEMO]', 50.0, 100.0, NULL::INTEGER, '[DEMO SEED] Text/email leasing manager to register guest card prior to streetcar tour.'),
    ('11111111-1111-4111-8111-111111111108'::UUID, 'Addison Residential [DEMO]', 50.0, 50.0, NULL::INTEGER, '[DEMO SEED] Historical commission record — re-confirm current locator payout with leasing.')
) AS v(property_id, mgmt, send_pct, escort_pct, bonus, rules)
WHERE EXISTS (SELECT 1 FROM public.properties p WHERE p.id = v.property_id)
ON CONFLICT (property_id) DO NOTHING;

-- Update public branding RPCs to return TREC compliance fields (never commission data)
DROP FUNCTION IF EXISTS public.get_public_agent_by_slug(TEXT);

CREATE FUNCTION public.get_public_agent_by_slug(p_slug TEXT)
RETURNS TABLE (
  id UUID,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  agent_slug TEXT,
  business_name TEXT,
  profile_image TEXT,
  bio TEXT,
  market_focus TEXT,
  trec_license_number TEXT,
  sponsoring_broker_name TEXT,
  iabs_url TEXT,
  consumer_protection_url TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.full_name,
    p.email,
    p.phone,
    p.agent_slug,
    p.business_name,
    p.profile_image,
    p.bio,
    p.market_focus,
    p.trec_license_number,
    p.sponsoring_broker_name,
    p.iabs_url,
    p.consumer_protection_url
  FROM public.profiles p
  WHERE p.agent_slug = LOWER(TRIM(p_slug))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_agent_by_slug(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_agent_by_slug(TEXT) TO anon, authenticated;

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

  SELECT c.id, c.agent_id, c.client_id, c.title, c.summary_note, c.share_token, c.status, c.created_at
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
      p.id, p.full_name, p.email, p.phone, p.agent_slug, p.business_name,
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
      cp.verified_move_in_fees_note
    FROM public.comparison_properties cp
    WHERE cp.comparison_id = v_comp.id
    ORDER BY cp.display_order ASC
  ) i;

  RETURN jsonb_build_object(
    'id', v_comp.id,
    'agent_id', v_comp.agent_id,
    'client_id', v_comp.client_id,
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
