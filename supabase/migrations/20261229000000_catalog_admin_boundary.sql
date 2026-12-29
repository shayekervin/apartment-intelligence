-- H3: server-side admin boundary for shared catalog writes and intake review.
-- Adds SECURITY DEFINER functions executable only by service_role. Each one
-- verifies the actor is an intake admin, sets the actor as auth.uid() for the
-- call, and delegates to the existing function, so existing admin checks and
-- reviewer/actor attribution are preserved.
-- No policy, table grant, or existing revocation is changed.

CREATE FUNCTION public.intake_admin_check(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL
    AND EXISTS (SELECT 1 FROM intake.admins a WHERE a.user_id = p_user);
$$;

CREATE FUNCTION public.admin_provider_intake(p_actor uuid, action text, payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM intake.admins a WHERE a.user_id = p_actor) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor::text, true);
  RETURN public.provider_intake(action, payload);
END;
$$;

CREATE FUNCTION public.admin_rc_review(p_actor uuid, q jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM intake.admins a WHERE a.user_id = p_actor) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor::text, true);
  RETURN public.rc_review(q);
END;
$$;

CREATE FUNCTION public.admin_inventory_review(p_actor uuid, q jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM intake.admins a WHERE a.user_id = p_actor) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor::text, true);
  RETURN public.inventory_review(q);
END;
$$;

REVOKE ALL ON FUNCTION public.intake_admin_check(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_provider_intake(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_rc_review(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_inventory_review(uuid, jsonb) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.intake_admin_check(uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.admin_provider_intake(uuid, text, jsonb) TO service_role;
    GRANT EXECUTE ON FUNCTION public.admin_rc_review(uuid, jsonb) TO service_role;
    GRANT EXECUTE ON FUNCTION public.admin_inventory_review(uuid, jsonb) TO service_role;
  END IF;
END;
$$;
