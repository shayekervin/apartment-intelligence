-- =============================================================================
-- Migration 0007: Locator Advantage v2.0
-- 1. Interactive Comparison Portals (Love / Like / Pass + Renter Comments)
-- 2. Commission Pipeline, Deal Invoicing & Brokerage Split Tracking
-- 3. Guest-Card Protection & Mobile Tour Passports
-- 4. Lease-Expiration Renewal Tracking (75-day repeat client funnel)
-- 5. Private Second-Chance Screening Criteria & Payout Speed Rating
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Interactive Comparison Portals
-- ---------------------------------------------------------------------------
ALTER TABLE public.comparison_properties
  ADD COLUMN IF NOT EXISTS renter_reaction TEXT
    CHECK (renter_reaction IS NULL OR renter_reaction IN ('LOVE', 'LIKE', 'PASS')),
  ADD COLUMN IF NOT EXISTS renter_comment TEXT,
  ADD COLUMN IF NOT EXISTS renter_reacted_at TIMESTAMPTZ;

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

CREATE OR REPLACE FUNCTION public.submit_public_comparison_feedback(
  p_share_token TEXT,
  p_comparison_property_id UUID,
  p_reaction TEXT,
  p_comment TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_comp RECORD;
  v_prop_name TEXT;
  v_clean_reaction TEXT;
  v_clean_comment TEXT;
BEGIN
  IF p_share_token IS NULL OR LENGTH(TRIM(p_share_token)) < 16 THEN
    RAISE EXCEPTION 'Invalid share token.';
  END IF;

  v_clean_reaction := NULLIF(UPPER(TRIM(COALESCE(p_reaction, ''))), '');
  IF v_clean_reaction IS NOT NULL AND v_clean_reaction NOT IN ('LOVE', 'LIKE', 'PASS') THEN
    RAISE EXCEPTION 'Invalid reaction value.';
  END IF;

  v_clean_comment := NULLIF(LEFT(TRIM(COALESCE(p_comment, '')), 1000), '');

  SELECT c.id, c.agent_id, c.client_id, c.title
  INTO v_comp
  FROM public.comparisons c
  WHERE c.share_token = TRIM(p_share_token)
    AND c.status = 'SHARED'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Comparison report not found or not shared.';
  END IF;

  UPDATE public.comparison_properties cp
  SET renter_reaction = v_clean_reaction,
      renter_comment = v_clean_comment,
      renter_reacted_at = NOW()
  WHERE cp.id = p_comparison_property_id
    AND cp.comparison_id = v_comp.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Property entry not found in this comparison report.';
  END IF;

  SELECT p.property_name INTO v_prop_name
  FROM public.comparison_properties cp
  JOIN public.properties p ON p.id = cp.property_id
  WHERE cp.id = p_comparison_property_id
  LIMIT 1;

  IF v_comp.client_id IS NOT NULL THEN
    INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
    VALUES (
      v_comp.agent_id,
      v_comp.client_id,
      'COMPARISON_SHARED',
      'Renter reacted on "' || COALESCE(v_prop_name, 'Property') || '" (' || COALESCE(v_clean_reaction, 'COMMENT') || ')' ||
      CASE WHEN v_clean_comment IS NOT NULL THEN ': "' || v_clean_comment || '"' ELSE '' END
    );
  END IF;

  RETURN jsonb_build_object(
    'id', p_comparison_property_id,
    'renter_reaction', v_clean_reaction,
    'renter_comment', v_clean_comment,
    'renter_reacted_at', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_public_comparison_feedback(TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_comparison_feedback(TEXT, UUID, TEXT, TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Commission Pipeline & Property Invoicing
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  property_id UUID REFERENCES public.properties(id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL,
  unit_number TEXT,
  lease_term_months INTEGER DEFAULT 12 CHECK (lease_term_months IS NULL OR (lease_term_months >= 1 AND lease_term_months <= 36)),
  monthly_rent INTEGER NOT NULL CHECK (monthly_rent >= 0),
  referral_type TEXT NOT NULL DEFAULT 'ESCORT' CHECK (referral_type IN ('SEND', 'ESCORT', 'FLAT')),
  commission_pct NUMERIC(5,2),
  flat_bonus_amount INTEGER NOT NULL DEFAULT 0 CHECK (flat_bonus_amount >= 0),
  gross_commission_amount INTEGER NOT NULL CHECK (gross_commission_amount >= 0),
  brokerage_split_pct NUMERIC(5,2) NOT NULL DEFAULT 80.0 CHECK (brokerage_split_pct >= 0 AND brokerage_split_pct <= 100),
  agent_net_amount INTEGER NOT NULL CHECK (agent_net_amount >= 0),
  move_in_date DATE,
  lease_end_date DATE,
  invoice_sent_at TIMESTAMPTZ,
  expected_payout_days INTEGER NOT NULL DEFAULT 45 CHECK (expected_payout_days >= 1 AND expected_payout_days <= 365),
  paid_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'PENDING_MOVE_IN'
    CHECK (status IN ('PENDING_MOVE_IN', 'INVOICE_SENT', 'OVERDUE', 'PAID', 'DISPUTED')),
  property_accounting_email TEXT,
  guest_card_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commissions_agent_status ON public.commissions(agent_id, status);
CREATE INDEX IF NOT EXISTS idx_commissions_client_id ON public.commissions(client_id);
CREATE INDEX IF NOT EXISTS idx_commissions_property_id ON public.commissions(property_id);

DROP TRIGGER IF EXISTS trg_commissions_updated_at ON public.commissions;
CREATE TRIGGER trg_commissions_updated_at
  BEFORE UPDATE ON public.commissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

REVOKE ALL ON TABLE public.commissions FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.commissions TO authenticated;

ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS commissions_select_own ON public.commissions;
CREATE POLICY commissions_select_own ON public.commissions
  FOR SELECT TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS commissions_insert_own ON public.commissions;
CREATE POLICY commissions_insert_own ON public.commissions
  FOR INSERT TO authenticated
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS commissions_update_own ON public.commissions;
CREATE POLICY commissions_update_own ON public.commissions
  FOR UPDATE TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS commissions_delete_own ON public.commissions;
CREATE POLICY commissions_delete_own ON public.commissions
  FOR DELETE TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()));

-- ---------------------------------------------------------------------------
-- 3. Guest-Card Protection & Mobile Tour Passports
-- ---------------------------------------------------------------------------
ALTER TABLE public.tours
  ADD COLUMN IF NOT EXISTS passport_token TEXT,
  ADD COLUMN IF NOT EXISTS guest_card_registered BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS guest_card_confirmation_note TEXT,
  ADD COLUMN IF NOT EXISTS leasing_contact_name TEXT,
  ADD COLUMN IF NOT EXISTS leasing_contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS post_tour_rating INTEGER
    CHECK (post_tour_rating IS NULL OR (post_tour_rating >= 1 AND post_tour_rating <= 5)),
  ADD COLUMN IF NOT EXISTS post_tour_feedback TEXT;

UPDATE public.tours
SET passport_token = md5(id::text || clock_timestamp()::text || random()::text) || LEFT(md5(random()::text || id::text), 12)
WHERE passport_token IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tours_passport_token_unique
  ON public.tours(passport_token) WHERE passport_token IS NOT NULL;

CREATE OR REPLACE FUNCTION private.ensure_tour_passport_token()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.passport_token IS NULL OR LENGTH(TRIM(NEW.passport_token)) < 16 THEN
    NEW.passport_token := md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text) || LEFT(md5(random()::text), 12);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tours_passport_token ON public.tours;
CREATE TRIGGER trg_tours_passport_token
  BEFORE INSERT ON public.tours
  FOR EACH ROW EXECUTE FUNCTION private.ensure_tour_passport_token();

CREATE OR REPLACE FUNCTION public.get_public_tour_passport_by_token(p_passport_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF p_passport_token IS NULL OR LENGTH(TRIM(p_passport_token)) < 16 THEN
    RETURN NULL;
  END IF;

  SELECT
    tr.id,
    tr.scheduled_at,
    tr.status,
    tr.notes,
    tr.passport_token,
    tr.guest_card_registered,
    tr.guest_card_confirmation_note,
    tr.leasing_contact_name,
    tr.leasing_contact_phone,
    tr.post_tour_rating,
    tr.post_tour_feedback,
    split_part(COALESCE(c.full_name, 'Guest'), ' ', 1) AS client_first_name,
    jsonb_build_object(
      'id', p.id,
      'property_name', p.property_name,
      'address', p.address,
      'city', p.city,
      'state', p.state,
      'postal_code', p.postal_code,
      'neighborhood', p.neighborhood,
      'website_url', p.website_url,
      'phone', p.phone,
      'parking_information', p.parking_information,
      'pet_policy', p.pet_policy
    ) AS property,
    jsonb_build_object(
      'id', ag.id,
      'full_name', ag.full_name,
      'email', ag.email,
      'phone', ag.phone,
      'agent_slug', ag.agent_slug,
      'business_name', ag.business_name,
      'profile_image', ag.profile_image,
      'bio', ag.bio,
      'market_focus', ag.market_focus,
      'trec_license_number', ag.trec_license_number,
      'sponsoring_broker_name', ag.sponsoring_broker_name,
      'iabs_url', ag.iabs_url,
      'consumer_protection_url', ag.consumer_protection_url
    ) AS agent
  INTO v_row
  FROM public.tours tr
  JOIN public.clients c ON c.id = tr.client_id
  JOIN public.properties p ON p.id = tr.property_id
  JOIN public.profiles ag ON ag.id = tr.agent_id
  WHERE tr.passport_token = TRIM(p_passport_token)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_tour_passport_by_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_tour_passport_by_token(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_public_tour_passport_update(
  p_passport_token TEXT,
  p_guest_card_confirmed BOOLEAN DEFAULT NULL,
  p_rating INTEGER DEFAULT NULL,
  p_feedback TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tour RECORD;
  v_prop_name TEXT;
  v_clean_feedback TEXT;
BEGIN
  IF p_passport_token IS NULL OR LENGTH(TRIM(p_passport_token)) < 16 THEN
    RAISE EXCEPTION 'Invalid tour passport token.';
  END IF;

  IF p_rating IS NOT NULL AND (p_rating < 1 OR p_rating > 5) THEN
    RAISE EXCEPTION 'Rating must be between 1 and 5.';
  END IF;

  v_clean_feedback := NULLIF(LEFT(TRIM(COALESCE(p_feedback, '')), 1000), '');

  SELECT tr.id, tr.agent_id, tr.client_id, tr.property_id
  INTO v_tour
  FROM public.tours tr
  WHERE tr.passport_token = TRIM(p_passport_token)
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tour passport not found.';
  END IF;

  UPDATE public.tours tr
  SET
    guest_card_registered = COALESCE(p_guest_card_confirmed, tr.guest_card_registered),
    guest_card_confirmation_note = CASE
      WHEN p_guest_card_confirmed = TRUE THEN COALESCE(tr.guest_card_confirmation_note, 'Renter confirmed locator listed on guest card / application.')
      ELSE tr.guest_card_confirmation_note
    END,
    post_tour_rating = COALESCE(p_rating, tr.post_tour_rating),
    post_tour_feedback = COALESCE(v_clean_feedback, tr.post_tour_feedback)
  WHERE tr.id = v_tour.id;

  SELECT p.property_name INTO v_prop_name
  FROM public.properties p
  WHERE p.id = v_tour.property_id
  LIMIT 1;

  INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
  VALUES (
    v_tour.agent_id,
    v_tour.client_id,
    'TOUR_UPDATE',
    'Tour Passport update for ' || COALESCE(v_prop_name, 'Property') ||
    CASE WHEN p_guest_card_confirmed = TRUE THEN ' · Guest card confirmed' ELSE '' END ||
    CASE WHEN p_rating IS NOT NULL THEN ' · Rated ' || p_rating::text || '/5' ELSE '' END ||
    CASE WHEN v_clean_feedback IS NOT NULL THEN ' · "' || v_clean_feedback || '"' ELSE '' END
  );

  RETURN public.get_public_tour_passport_by_token(p_passport_token);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_public_tour_passport_update(TEXT, BOOLEAN, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_tour_passport_update(TEXT, BOOLEAN, INTEGER, TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lease-Expiration Renewal Tracker on Clients
-- ---------------------------------------------------------------------------
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS leased_property_id UUID REFERENCES public.properties(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lease_start_date DATE,
  ADD COLUMN IF NOT EXISTS lease_end_date DATE,
  ADD COLUMN IF NOT EXISTS renewal_reminder_sent BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_clients_lease_end_date
  ON public.clients(agent_id, lease_end_date)
  WHERE lease_end_date IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. Private Second-Chance Screening & Payout Speed Intelligence
-- ---------------------------------------------------------------------------
ALTER TABLE public.property_locator_notes
  ADD COLUMN IF NOT EXISTS payout_speed_rating TEXT
    CHECK (payout_speed_rating IS NULL OR payout_speed_rating IN ('FAST_UNDER_30D', 'STANDARD_30_60D', 'SLOW_60_90D', 'DIFFICULT')),
  ADD COLUMN IF NOT EXISTS min_credit_score INTEGER
    CHECK (min_credit_score IS NULL OR (min_credit_score >= 300 AND min_credit_score <= 850)),
  ADD COLUMN IF NOT EXISTS accepts_broken_leases BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS broken_lease_conditions TEXT,
  ADD COLUMN IF NOT EXISTS accepts_evictions BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS eviction_conditions TEXT,
  ADD COLUMN IF NOT EXISTS accepts_criminal_background BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS background_conditions TEXT,
  ADD COLUMN IF NOT EXISTS accepts_co_signers BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS restricted_dog_breeds TEXT;

-- Populate demo screening & payout speed intel on the 8 [DEMO SEED] properties
UPDATE public.property_locator_notes SET
  payout_speed_rating = 'FAST_UNDER_30D',
  min_credit_score = 620,
  accepts_broken_leases = FALSE,
  accepts_evictions = FALSE,
  accepts_criminal_background = FALSE,
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Pit Bull, Rottweiler, Doberman'
WHERE property_id = '11111111-1111-4111-8111-111111111101'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'STANDARD_30_60D',
  min_credit_score = 650,
  accepts_broken_leases = FALSE,
  accepts_evictions = FALSE,
  accepts_criminal_background = FALSE,
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Standard aggressive breeds restricted'
WHERE property_id = '11111111-1111-4111-8111-111111111102'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'FAST_UNDER_30D',
  min_credit_score = 580,
  accepts_broken_leases = TRUE,
  broken_lease_conditions = '[DEMO SEED] Accepts paid broken leases > 18 months old with 1-month deposit.',
  accepts_evictions = FALSE,
  accepts_criminal_background = TRUE,
  background_conditions = '[DEMO SEED] Case-by-case misdemeanors > 3 years; no felonies.',
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Aggressive breeds require DNA & weight check'
WHERE property_id = '11111111-1111-4111-8111-111111111103'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'STANDARD_30_60D',
  min_credit_score = 600,
  accepts_broken_leases = TRUE,
  broken_lease_conditions = '[DEMO SEED] Broken lease > 24 months or settled zero-balance acceptable.',
  accepts_evictions = FALSE,
  accepts_criminal_background = FALSE,
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'No weight limit; aggressive breed restrictions apply'
WHERE property_id = '11111111-1111-4111-8111-111111111104'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'FAST_UNDER_30D',
  min_credit_score = 640,
  accepts_broken_leases = FALSE,
  accepts_evictions = FALSE,
  accepts_criminal_background = FALSE,
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Breed restrictions per mgmt policy'
WHERE property_id = '11111111-1111-4111-8111-111111111105'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'STANDARD_30_60D',
  min_credit_score = 560,
  accepts_broken_leases = TRUE,
  broken_lease_conditions = '[DEMO SEED] Flexible second-chance review; unpaid balance under $1,500 may qualify with extra deposit.',
  accepts_evictions = TRUE,
  eviction_conditions = '[DEMO SEED] Eviction > 3 years old and paid in full considered.',
  accepts_criminal_background = TRUE,
  background_conditions = '[DEMO SEED] Misdemeanors accepted; older non-violent records reviewed case-by-case.',
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Pit Bull / Mastiff / Wolf Hybrid restricted'
WHERE property_id = '11111111-1111-4111-8111-111111111106'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'FAST_UNDER_30D',
  min_credit_score = 600,
  accepts_broken_leases = FALSE,
  accepts_evictions = FALSE,
  accepts_criminal_background = FALSE,
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Up to 2 pets, 65 lb limit'
WHERE property_id = '11111111-1111-4111-8111-111111111107'::UUID;

UPDATE public.property_locator_notes SET
  payout_speed_rating = 'SLOW_60_90D',
  min_credit_score = 580,
  accepts_broken_leases = TRUE,
  broken_lease_conditions = '[DEMO SEED] Broken lease > 2 years considered; confirm with leasing desk.',
  accepts_evictions = FALSE,
  accepts_criminal_background = FALSE,
  accepts_co_signers = TRUE,
  restricted_dog_breeds = 'Confirm current breed list during verification audit'
WHERE property_id = '11111111-1111-4111-8111-111111111108'::UUID;
