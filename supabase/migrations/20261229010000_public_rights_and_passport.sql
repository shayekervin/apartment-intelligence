-- H2: enforce current provider rights and harden public tour passport writes.
-- Replace only these two functions; preserve signatures, policies and grants.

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
    AND private.provider_shared_use_allowed(p.id, 'renter_display', false)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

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

  SELECT tr.id, tr.agent_id, tr.client_id, tr.property_id, tr.status
  INTO v_tour
  FROM public.tours tr
  WHERE tr.passport_token = TRIM(p_passport_token)
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tour passport not found.';
  END IF;

  IF v_tour.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'Cancelled tours cannot be updated.';
  END IF;

  UPDATE public.tours tr
  SET
    guest_card_registered = tr.guest_card_registered OR COALESCE(p_guest_card_confirmed, FALSE),
    guest_card_confirmation_note = CASE
      WHEN p_guest_card_confirmed = TRUE THEN COALESCE(tr.guest_card_confirmation_note, 'Renter confirmed locator listed on guest card / application.')
      ELSE tr.guest_card_confirmation_note
    END,
    post_tour_rating = COALESCE(p_rating, tr.post_tour_rating),
    post_tour_feedback = COALESCE(v_clean_feedback, tr.post_tour_feedback)
  WHERE tr.id = v_tour.id
    AND (
      (p_guest_card_confirmed = TRUE AND
        (NOT tr.guest_card_registered OR tr.guest_card_confirmation_note IS NULL))
      OR (p_rating IS NOT NULL AND p_rating IS DISTINCT FROM tr.post_tour_rating)
      OR (v_clean_feedback IS NOT NULL AND v_clean_feedback IS DISTINCT FROM tr.post_tour_feedback)
    );

  -- Retries and empty submissions must not create CRM activity.
  IF NOT FOUND THEN
    RETURN public.get_public_tour_passport_by_token(p_passport_token);
  END IF;

  -- Serialize the check/insert across all passports for this client. The tour
  -- lock above also keeps cancellation and guest-card confirmation atomic.
  PERFORM 1 FROM public.clients c
  WHERE c.id = v_tour.client_id AND c.agent_id = v_tour.agent_id
  FOR UPDATE;

  -- Keep saving the latest feedback, but cap public timeline activity at one
  -- row per agent/client per minute, even when POST bodies keep changing.
  IF EXISTS (
    SELECT 1 FROM public.interactions i
    WHERE i.agent_id = v_tour.agent_id AND i.client_id = v_tour.client_id
      AND i.interaction_type = 'TOUR_UPDATE'
      AND i.content LIKE 'Tour Passport update for %'
      AND i.created_at > clock_timestamp() - INTERVAL '1 minute'
  ) THEN
    RETURN public.get_public_tour_passport_by_token(p_passport_token);
  END IF;

  SELECT p.property_name INTO v_prop_name
  FROM public.properties p
  WHERE p.id = v_tour.property_id
  LIMIT 1;

  INSERT INTO public.interactions (agent_id, client_id, interaction_type, content, interaction_date, created_at)
  VALUES (
    v_tour.agent_id,
    v_tour.client_id,
    'TOUR_UPDATE',
    'Tour Passport update for ' || COALESCE(v_prop_name, 'Property') ||
    CASE WHEN p_guest_card_confirmed = TRUE THEN ' · Guest card confirmed' ELSE '' END ||
    CASE WHEN p_rating IS NOT NULL THEN ' · Rated ' || p_rating::text || '/5' ELSE '' END ||
    CASE WHEN v_clean_feedback IS NOT NULL THEN ' · "' || v_clean_feedback || '"' ELSE '' END,
    clock_timestamp(),
    clock_timestamp()
  );

  RETURN public.get_public_tour_passport_by_token(p_passport_token);
END;
$$;
