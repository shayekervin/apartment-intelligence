-- =============================================================================
-- Migration 0002: Row Level Security (RLS) & Strict Multi-Tenant Isolation
-- Follows Supabase RLS performance best practices:
-- - Non-exposed `private` schema for SECURITY DEFINER tenant helper
-- - `(SELECT auth.uid())` & `(SELECT private.current_agent_profile_id())`
--   subqueries so Postgres caches initPlan once per statement
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.current_agent_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = (SELECT auth.uid()) LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.current_agent_profile_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_agent_profile_id() TO authenticated;

-- Enable & Force RLS across all 15 tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients FORCE ROW LEVEL SECURITY;

ALTER TABLE public.renter_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.renter_preferences FORCE ROW LEVEL SECURITY;

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.properties FORCE ROW LEVEL SECURITY;

ALTER TABLE public.floor_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.floor_plans FORCE ROW LEVEL SECURITY;

ALTER TABLE public.property_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_sources FORCE ROW LEVEL SECURITY;

ALTER TABLE public.property_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_pricing FORCE ROW LEVEL SECURITY;

ALTER TABLE public.searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.searches FORCE ROW LEVEL SECURITY;

ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches FORCE ROW LEVEL SECURITY;

ALTER TABLE public.comparisons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comparisons FORCE ROW LEVEL SECURITY;

ALTER TABLE public.comparison_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comparison_properties FORCE ROW LEVEL SECURITY;

ALTER TABLE public.interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interactions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.tours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tours FORCE ROW LEVEL SECURITY;

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;

-- 1. profiles policies
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated
  USING (auth_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth_user_id = (SELECT auth.uid()))
  WITH CHECK (auth_user_id = (SELECT auth.uid()));

-- 2. clients policies
DROP POLICY IF EXISTS clients_tenant_isolation ON public.clients;
CREATE POLICY clients_tenant_isolation ON public.clients
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

-- 3. renter_preferences policies
DROP POLICY IF EXISTS renter_preferences_tenant_isolation ON public.renter_preferences;
CREATE POLICY renter_preferences_tenant_isolation ON public.renter_preferences
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

-- 4-7. Shared market Property Intelligence policies
DROP POLICY IF EXISTS properties_authenticated_select ON public.properties;
CREATE POLICY properties_authenticated_select ON public.properties
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS properties_authenticated_insert ON public.properties;
CREATE POLICY properties_authenticated_insert ON public.properties
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS properties_authenticated_update ON public.properties;
CREATE POLICY properties_authenticated_update ON public.properties
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS properties_anon_read_active ON public.properties;
CREATE POLICY properties_anon_read_active ON public.properties
  FOR SELECT TO anon
  USING (property_status IN ('ACTIVE', 'LEASE_UP'));

DROP POLICY IF EXISTS floor_plans_authenticated_select ON public.floor_plans;
CREATE POLICY floor_plans_authenticated_select ON public.floor_plans
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS floor_plans_authenticated_insert ON public.floor_plans;
CREATE POLICY floor_plans_authenticated_insert ON public.floor_plans
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS floor_plans_authenticated_update ON public.floor_plans;
CREATE POLICY floor_plans_authenticated_update ON public.floor_plans
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS floor_plans_anon_read ON public.floor_plans;
CREATE POLICY floor_plans_anon_read ON public.floor_plans
  FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.properties p
      WHERE p.id = floor_plans.property_id
        AND p.property_status IN ('ACTIVE', 'LEASE_UP')
    )
  );

DROP POLICY IF EXISTS property_sources_authenticated_select ON public.property_sources;
CREATE POLICY property_sources_authenticated_select ON public.property_sources
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS property_sources_authenticated_insert ON public.property_sources;
CREATE POLICY property_sources_authenticated_insert ON public.property_sources
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS property_sources_anon_read ON public.property_sources;
CREATE POLICY property_sources_anon_read ON public.property_sources
  FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.properties p
      WHERE p.id = property_sources.property_id
        AND p.property_status IN ('ACTIVE', 'LEASE_UP')
    )
  );

DROP POLICY IF EXISTS property_pricing_authenticated_select ON public.property_pricing;
CREATE POLICY property_pricing_authenticated_select ON public.property_pricing
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS property_pricing_authenticated_insert ON public.property_pricing;
CREATE POLICY property_pricing_authenticated_insert ON public.property_pricing
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS property_pricing_anon_read ON public.property_pricing;
CREATE POLICY property_pricing_anon_read ON public.property_pricing
  FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.properties p
      WHERE p.id = property_pricing.property_id
        AND p.property_status IN ('ACTIVE', 'LEASE_UP')
    )
  );

-- 8. searches policies
DROP POLICY IF EXISTS searches_tenant_isolation ON public.searches;
CREATE POLICY searches_tenant_isolation ON public.searches
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

-- 9. matches policies
DROP POLICY IF EXISTS matches_tenant_isolation ON public.matches;
CREATE POLICY matches_tenant_isolation ON public.matches
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.searches s
      WHERE s.id = matches.search_id
        AND s.agent_id = (SELECT private.current_agent_profile_id())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.searches s
      WHERE s.id = matches.search_id
        AND s.agent_id = (SELECT private.current_agent_profile_id())
    )
  );

-- 10-11. comparisons & comparison_properties policies (authenticated owner only;
-- anonymous token access is strictly gated by get_public_comparison_by_token RPC)
DROP POLICY IF EXISTS comparisons_tenant_isolation ON public.comparisons;
CREATE POLICY comparisons_tenant_isolation ON public.comparisons
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS comparison_properties_tenant_isolation ON public.comparison_properties;
CREATE POLICY comparison_properties_tenant_isolation ON public.comparison_properties
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.comparisons c
      WHERE c.id = comparison_properties.comparison_id
        AND c.agent_id = (SELECT private.current_agent_profile_id())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.comparisons c
      WHERE c.id = comparison_properties.comparison_id
        AND c.agent_id = (SELECT private.current_agent_profile_id())
    )
  );

-- 12-15. interactions, tasks, tours, leads policies
DROP POLICY IF EXISTS interactions_tenant_isolation ON public.interactions;
CREATE POLICY interactions_tenant_isolation ON public.interactions
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS tasks_tenant_isolation ON public.tasks;
CREATE POLICY tasks_tenant_isolation ON public.tasks
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS tours_tenant_isolation ON public.tours;
CREATE POLICY tours_tenant_isolation ON public.tours
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

DROP POLICY IF EXISTS leads_tenant_isolation ON public.leads;
CREATE POLICY leads_tenant_isolation ON public.leads
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));
