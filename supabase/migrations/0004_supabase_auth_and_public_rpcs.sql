-- =============================================================================
-- Migration 0004: Supabase Auth Profile Trigger & Controlled Public Concierge RPCs
-- Eliminates any need for SUPABASE_SERVICE_ROLE_KEY in Next.js server routes
-- while keeping public endpoints strictly capability-gated and consent-enforced.
-- =============================================================================

-- 1. Automatic profile provisioning trigger on auth.users signup
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_business_name TEXT;
  v_phone TEXT;
  v_desired_slug TEXT;
  v_base_slug TEXT;
  v_final_slug TEXT;
  v_counter INTEGER := 2;
BEGIN
  -- Only auto-create when full_name or agent_slug metadata is present on Supabase Auth signup
  IF NEW.raw_user_meta_data IS NULL OR (
    COALESCE(NEW.raw_user_meta_data->>'full_name', '') = '' AND
    COALESCE(NEW.raw_user_meta_data->>'auto_profile', '') != 'true'
  ) THEN
    RETURN NEW;
  END IF;

  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1));
  v_business_name := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'business_name', '')), '');
  v_phone := NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'phone', '')), '');
  v_desired_slug := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'agent_slug'), ''),
    v_business_name,
    v_full_name
  );

  v_base_slug := LOWER(REGEXP_REPLACE(v_desired_slug, '[^a-zA-Z0-9]+', '-', 'g'));
  v_base_slug := TRIM(BOTH '-' FROM v_base_slug);
  IF v_base_slug = '' THEN
    v_base_slug := 'locator';
  END IF;
  v_base_slug := LEFT(v_base_slug, 42);
  v_final_slug := v_base_slug;

  WHILE EXISTS (SELECT 1 FROM public.profiles WHERE agent_slug = v_final_slug) LOOP
    v_final_slug := v_base_slug || '-' || v_counter::TEXT;
    v_counter := v_counter + 1;
  END LOOP;

  INSERT INTO public.profiles (
    auth_user_id, full_name, email, phone, agent_slug, business_name, bio
  ) VALUES (
    NEW.id,
    v_full_name,
    LOWER(TRIM(NEW.email)),
    v_phone,
    v_final_slug,
    v_business_name,
    'Licensed Dallas–Fort Worth apartment locator helping renters compare verified communities.'
  )
  ON CONFLICT (auth_user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_auth_user() FROM PUBLIC;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_auth_user();

-- 2. Controlled public branding lookup by exact agent_slug (exposes zero private data)
CREATE OR REPLACE FUNCTION public.get_public_agent_by_slug(p_slug TEXT)
RETURNS TABLE (
  id UUID,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  agent_slug TEXT,
  business_name TEXT,
  profile_image TEXT,
  bio TEXT,
  market_focus TEXT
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
    p.market_focus
  FROM public.profiles p
  WHERE p.agent_slug = LOWER(TRIM(p_slug))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_agent_by_slug(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_agent_by_slug(TEXT) TO anon, authenticated;

-- 3. Capability-token lookup for shared comparison reports (prevents table enumeration)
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
    SELECT p.id, p.full_name, p.email, p.phone, p.agent_slug, p.business_name, p.profile_image, p.bio, p.market_focus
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

-- 4. Consent-enforced public Renter Concierge lead capture RPC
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
SET search_path = public
AS $$
DECLARE
  v_agent_id UUID;
  v_client_id UUID;
  v_lead_id UUID;
  v_search_id UUID;
  v_tour_id UUID := NULL;
  v_match JSONB;
  v_cities TEXT[];
  v_neighborhoods TEXT[];
  v_amenities TEXT[];
  v_locations TEXT[];
BEGIN
  IF p_consent_granted IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Explicit renter consent is required before saving personal data.';
  END IF;

  IF COALESCE(TRIM(p_full_name), '') = '' OR COALESCE(TRIM(p_email), '') = '' THEN
    RAISE EXCEPTION 'Renter full name and email are required.';
  END IF;

  SELECT id INTO v_agent_id
  FROM public.profiles
  WHERE agent_slug = LOWER(TRIM(p_agent_slug))
  LIMIT 1;

  IF v_agent_id IS NULL THEN
    RAISE EXCEPTION 'Apartment locator profile not found.';
  END IF;

  SELECT COALESCE(array_agg(x), '{}'::text[]) INTO v_cities
  FROM jsonb_array_elements_text(COALESCE(p_criteria->'preferred_cities', '[]'::jsonb)) x;

  SELECT COALESCE(array_agg(x), '{}'::text[]) INTO v_neighborhoods
  FROM jsonb_array_elements_text(COALESCE(p_criteria->'preferred_neighborhoods', '[]'::jsonb)) x;

  SELECT COALESCE(array_agg(x), '{}'::text[]) INTO v_amenities
  FROM jsonb_array_elements_text(COALESCE(p_criteria->'amenities', '[]'::jsonb)) x;

  v_locations := v_neighborhoods || v_cities;

  INSERT INTO public.clients (
    agent_id, full_name, email, phone, status, move_in_date,
    budget_min, budget_max, preferred_locations, bedroom_count,
    bathroom_count, notes
  ) VALUES (
    v_agent_id,
    TRIM(p_full_name),
    LOWER(TRIM(p_email)),
    NULLIF(TRIM(COALESCE(p_phone, '')), ''),
    CASE WHEN p_requested_tour_property_id IS NOT NULL THEN 'Tour Scheduled' ELSE 'New Lead' END,
    NULLIF(p_criteria->>'move_in_date', ''),
    (p_criteria->>'budget_min')::INTEGER,
    (p_criteria->>'budget_max')::INTEGER,
    v_locations,
    (p_criteria->>'bedroom_count')::NUMERIC,
    (p_criteria->>'bathroom_count')::NUMERIC,
    p_brief_summary
  )
  RETURNING id INTO v_client_id;

  INSERT INTO public.renter_preferences (
    client_id, agent_id, preferred_cities, preferred_neighborhoods,
    commute_destination, maximum_commute_minutes, budget_min, budget_max,
    bedroom_count, bathroom_count, amenities, pet_requirements,
    parking_requirements, lifestyle_preferences, move_in_date, additional_requirements
  ) VALUES (
    v_client_id,
    v_agent_id,
    v_cities,
    v_neighborhoods,
    NULLIF(p_criteria->>'commute_destination', ''),
    (p_criteria->>'maximum_commute_minutes')::INTEGER,
    (p_criteria->>'budget_min')::INTEGER,
    (p_criteria->>'budget_max')::INTEGER,
    (p_criteria->>'bedroom_count')::NUMERIC,
    (p_criteria->>'bathroom_count')::NUMERIC,
    v_amenities,
    NULLIF(p_criteria->>'pet_requirements', ''),
    NULLIF(p_criteria->>'parking_requirements', ''),
    NULLIF(p_criteria->>'lifestyle_preferences', ''),
    NULLIF(p_criteria->>'move_in_date', ''),
    NULLIF(p_criteria->>'additional_requirements', '')
  );

  INSERT INTO public.leads (
    agent_id, client_id, source, status, consent_status, consent_text, intake_transcript
  ) VALUES (
    v_agent_id,
    v_client_id,
    'RENTER_CONCIERGE',
    'NEW',
    'GRANTED',
    p_consent_text,
    CASE WHEN COALESCE(p_transcript, '') != '' THEN p_brief_summary || E'\n\n' || p_transcript ELSE p_brief_summary END
  )
  RETURNING id INTO v_lead_id;

  INSERT INTO public.searches (
    agent_id, client_id, search_name, raw_conversation, search_criteria, status
  ) VALUES (
    v_agent_id,
    v_client_id,
    'Concierge Intake — ' || TRIM(p_full_name),
    NULLIF(p_transcript, ''),
    COALESCE(p_criteria, '{}'::jsonb),
    'ACTIVE'
  )
  RETURNING id INTO v_search_id;

  FOR v_match IN SELECT * FROM jsonb_array_elements(COALESCE(p_matches, '[]'::jsonb)) LOOP
    INSERT INTO public.matches (
      search_id, property_id, match_score, match_explanation,
      mismatch_reasons, score_breakdown, verification_status
    ) VALUES (
      v_search_id,
      (v_match->>'property_id')::UUID,
      (v_match->>'match_score')::INTEGER,
      COALESCE(v_match->>'match_explanation', ''),
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_match->'mismatch_reasons', '[]'::jsonb))),
      COALESCE(v_match->'score_breakdown', '{}'::jsonb),
      COALESCE(v_match->>'verification_status', 'NEEDS_CONFIRMATION')
    );
  END LOOP;

  INSERT INTO public.interactions (
    agent_id, client_id, interaction_type, content
  ) VALUES (
    v_agent_id,
    v_client_id,
    'CONCIERGE_INTAKE',
    'Renter submitted AI Concierge intake with explicit consent. ' || COALESCE(p_brief_summary, '')
  );

  IF p_requested_tour_property_id IS NOT NULL THEN
    INSERT INTO public.tours (
      agent_id, client_id, property_id, scheduled_at, status, notes
    ) VALUES (
      v_agent_id,
      v_client_id,
      p_requested_tour_property_id,
      COALESCE(p_preferred_tour_at, NOW() + INTERVAL '3 days'),
      'REQUESTED',
      'Tour requested directly by renter via AI Concierge.'
    )
    RETURNING id INTO v_tour_id;
  END IF;

  INSERT INTO public.tasks (
    agent_id, client_id, title, description, due_date, status
  ) VALUES (
    v_agent_id,
    v_client_id,
    'Review Concierge intake & verify shortlist for ' || TRIM(p_full_name),
    p_brief_summary,
    NOW() + INTERVAL '1 day',
    'PENDING'
  );

  RETURN jsonb_build_object(
    'clientId', v_client_id,
    'leadId', v_lead_id,
    'searchId', v_search_id,
    'tourId', v_tour_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.capture_public_concierge_lead(TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, JSONB, TEXT, TEXT, JSONB, UUID, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.capture_public_concierge_lead(TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, JSONB, TEXT, TEXT, JSONB, UUID, TIMESTAMPTZ) TO anon, authenticated;
