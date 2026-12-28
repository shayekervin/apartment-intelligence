-- ROLLBACK: restores the policies and privileges from the preceding migrations.
-- This deliberately restores the old shared-write and cross-client weaknesses.
-- Run atomically, before any subsequent policy migration, using a trusted owner.
-- See docs/RLS_POLICY_CHANGE.md for migration-ledger handling and verification.
-- The preceding migrations grant only SELECT/INSERT/UPDATE/DELETE on private
-- tables to authenticated; TRUNCATE/REFERENCES/TRIGGER remain revoked. This
-- rollback restores that canonical baseline, not out-of-band default ACLs.

DROP POLICY IF EXISTS properties_shared_read ON public.properties;
ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.properties FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.properties TO authenticated;

DROP POLICY IF EXISTS floor_plans_shared_read ON public.floor_plans;
ALTER TABLE public.floor_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.floor_plans FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.floor_plans TO authenticated;

DROP POLICY IF EXISTS property_sources_shared_read ON public.property_sources;
ALTER TABLE public.property_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_sources FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.property_sources TO authenticated;

DROP POLICY IF EXISTS property_pricing_shared_read ON public.property_pricing;
ALTER TABLE public.property_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_pricing FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.property_pricing TO authenticated;

DROP POLICY IF EXISTS property_locator_notes_shared_read ON public.property_locator_notes;
ALTER TABLE public.property_locator_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_locator_notes FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.property_locator_notes TO authenticated;

DROP POLICY IF EXISTS units_shared_read ON intake.units;
ALTER TABLE intake.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.units NO FORCE ROW LEVEL SECURITY;
REVOKE SELECT ON intake.units FROM authenticated;

DROP POLICY IF EXISTS observations_shared_read ON intake.observations;
ALTER TABLE intake.observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.observations NO FORCE ROW LEVEL SECURITY;
REVOKE SELECT ON intake.observations FROM authenticated;

DROP POLICY IF EXISTS identities_shared_read ON intake.identities;
ALTER TABLE intake.identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.identities NO FORCE ROW LEVEL SECURITY;
REVOKE SELECT ON intake.identities FROM authenticated;

DROP POLICY IF EXISTS providers_shared_read ON intake.providers;
ALTER TABLE intake.providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.providers NO FORCE ROW LEVEL SECURITY;
REVOKE SELECT ON intake.providers FROM authenticated;

DROP POLICY IF EXISTS directory_leasing_authorizations_shared_read ON intake.directory_leasing_authorizations;
ALTER TABLE intake.directory_leasing_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.directory_leasing_authorizations NO FORCE ROW LEVEL SECURITY;
REVOKE SELECT ON intake.directory_leasing_authorizations FROM authenticated;

DROP POLICY IF EXISTS clients_owner_only ON public.clients;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS renter_preferences_owner_only ON public.renter_preferences;
ALTER TABLE public.renter_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.renter_preferences FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS searches_owner_only ON public.searches;
ALTER TABLE public.searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.searches FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS matches_owner_only ON public.matches;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comparisons_owner_only ON public.comparisons;
ALTER TABLE public.comparisons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comparisons FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comparison_properties_owner_only ON public.comparison_properties;
ALTER TABLE public.comparison_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comparison_properties FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS interactions_owner_only ON public.interactions;
ALTER TABLE public.interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interactions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tasks_owner_only ON public.tasks;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tours_owner_only ON public.tours;
ALTER TABLE public.tours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tours FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leads_owner_only ON public.leads;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS commissions_owner_only ON public.commissions;
ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions FORCE ROW LEVEL SECURITY;

CREATE POLICY clients_tenant_isolation ON public.clients
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY commissions_delete_own ON public.commissions
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY commissions_insert_own ON public.commissions
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY commissions_select_own ON public.commissions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY commissions_update_own ON public.commissions
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY comparison_properties_tenant_isolation ON public.comparison_properties
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM comparisons c
  WHERE ((c.id = comparison_properties.comparison_id) AND (c.agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM comparisons c
  WHERE ((c.id = comparison_properties.comparison_id) AND (c.agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id))))));

CREATE POLICY comparisons_client_owned_insert ON public.comparisons
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY comparisons_client_owned_update ON public.comparisons
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY comparisons_tenant_isolation ON public.comparisons
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY floor_plans_authenticated_insert ON public.floor_plans
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY floor_plans_authenticated_select ON public.floor_plans
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

CREATE POLICY floor_plans_authenticated_update ON public.floor_plans
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((( SELECT auth.uid() AS uid) IS NOT NULL))
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY interactions_client_owned_insert ON public.interactions
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY interactions_client_owned_update ON public.interactions
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY interactions_tenant_isolation ON public.interactions
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY leads_tenant_isolation ON public.leads
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY matches_tenant_isolation ON public.matches
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM searches s
  WHERE ((s.id = matches.search_id) AND (s.agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM searches s
  WHERE ((s.id = matches.search_id) AND (s.agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id))))));

CREATE POLICY properties_authenticated_insert ON public.properties
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY properties_authenticated_select ON public.properties
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

CREATE POLICY properties_authenticated_update ON public.properties
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((( SELECT auth.uid() AS uid) IS NOT NULL))
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY property_locator_notes_authenticated_insert ON public.property_locator_notes
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY property_locator_notes_authenticated_select ON public.property_locator_notes
  AS PERMISSIVE FOR SELECT TO authenticated
  USING ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY property_locator_notes_authenticated_update ON public.property_locator_notes
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((( SELECT auth.uid() AS uid) IS NOT NULL))
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY property_pricing_authenticated_insert ON public.property_pricing
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY property_pricing_authenticated_select ON public.property_pricing
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

CREATE POLICY property_sources_authenticated_insert ON public.property_sources
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((( SELECT auth.uid() AS uid) IS NOT NULL));

CREATE POLICY property_sources_authenticated_select ON public.property_sources
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

CREATE POLICY renter_preferences_tenant_isolation ON public.renter_preferences
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY searches_tenant_isolation ON public.searches
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY tasks_client_owned_insert ON public.tasks
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY tasks_client_owned_update ON public.tasks
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY tasks_tenant_isolation ON public.tasks
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

CREATE POLICY tours_client_owned_insert ON public.tours
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY tours_client_owned_update ON public.tours
  AS RESTRICTIVE FOR UPDATE TO authenticated
  WITH CHECK (private.client_belongs_to_current_agent(client_id));

CREATE POLICY tours_tenant_isolation ON public.tours
  AS PERMISSIVE FOR ALL TO authenticated
  USING ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)))
  WITH CHECK ((agent_id = ( SELECT private.current_agent_profile_id() AS current_agent_profile_id)));

GRANT EXECUTE ON FUNCTION public.provider_intake(action text, payload jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION intake.dispatch(action text, payload jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rc_review(q jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION intake.rc_review(q jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.inventory_review(q jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION intake.inventory(q jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_comparison_by_token(p_share_token text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_public_comparison_feedback(p_share_token text, p_comparison_property_id uuid, p_reaction text, p_comment text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_tour_passport_by_token(p_passport_token text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_public_tour_passport_update(p_passport_token text, p_guest_card_confirmed boolean, p_rating integer, p_feedback text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.capture_public_concierge_lead(p_agent_slug text, p_full_name text, p_email text, p_phone text, p_consent_granted boolean, p_consent_text text, p_criteria jsonb, p_brief_summary text, p_transcript text, p_matches jsonb, p_requested_tour_property_id uuid, p_preferred_tour_at timestamp with time zone) TO authenticated;
