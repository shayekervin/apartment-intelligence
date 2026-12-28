-- Shared reference data is readable by every authenticated user; only trusted
-- system connections may write it. Private renter/deal data stays owner-only.
-- Rules/privileges only: no tables, columns, data, functions or triggers reshaped.
-- Apply atomically with the migration runner (or psql --single-transaction).
-- Undo: supabase/rollbacks/20261227000000_shared_private_rls.sql
-- Existing anonymous catalog policies and token-gated renter RPCs are retained.

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.properties FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS properties_authenticated_insert ON public.properties;
DROP POLICY IF EXISTS properties_authenticated_select ON public.properties;
DROP POLICY IF EXISTS properties_authenticated_update ON public.properties;
CREATE POLICY properties_shared_read ON public.properties
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.properties FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.properties TO authenticated;

ALTER TABLE public.floor_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.floor_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS floor_plans_authenticated_insert ON public.floor_plans;
DROP POLICY IF EXISTS floor_plans_authenticated_select ON public.floor_plans;
DROP POLICY IF EXISTS floor_plans_authenticated_update ON public.floor_plans;
CREATE POLICY floor_plans_shared_read ON public.floor_plans
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.floor_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.floor_plans TO authenticated;

ALTER TABLE public.property_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_sources FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS property_sources_authenticated_insert ON public.property_sources;
DROP POLICY IF EXISTS property_sources_authenticated_select ON public.property_sources;
CREATE POLICY property_sources_shared_read ON public.property_sources
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.property_sources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.property_sources TO authenticated;

ALTER TABLE public.property_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_pricing FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS property_pricing_authenticated_insert ON public.property_pricing;
DROP POLICY IF EXISTS property_pricing_authenticated_select ON public.property_pricing;
CREATE POLICY property_pricing_shared_read ON public.property_pricing
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.property_pricing FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.property_pricing TO authenticated;

ALTER TABLE public.property_locator_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_locator_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS property_locator_notes_authenticated_insert ON public.property_locator_notes;
DROP POLICY IF EXISTS property_locator_notes_authenticated_select ON public.property_locator_notes;
DROP POLICY IF EXISTS property_locator_notes_authenticated_update ON public.property_locator_notes;
CREATE POLICY property_locator_notes_shared_read ON public.property_locator_notes
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.property_locator_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.property_locator_notes TO authenticated;

ALTER TABLE intake.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.units FORCE ROW LEVEL SECURITY;
CREATE POLICY units_shared_read ON intake.units
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON intake.units FROM PUBLIC, anon, authenticated;
GRANT SELECT ON intake.units TO authenticated;

ALTER TABLE intake.observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.observations FORCE ROW LEVEL SECURITY;
CREATE POLICY observations_shared_read ON intake.observations
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON intake.observations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON intake.observations TO authenticated;

ALTER TABLE intake.identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.identities FORCE ROW LEVEL SECURITY;
CREATE POLICY identities_shared_read ON intake.identities
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON intake.identities FROM PUBLIC, anon, authenticated;
GRANT SELECT ON intake.identities TO authenticated;

ALTER TABLE intake.providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.providers FORCE ROW LEVEL SECURITY;
CREATE POLICY providers_shared_read ON intake.providers
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON intake.providers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON intake.providers TO authenticated;

ALTER TABLE intake.directory_leasing_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake.directory_leasing_authorizations FORCE ROW LEVEL SECURITY;
CREATE POLICY directory_leasing_authorizations_shared_read ON intake.directory_leasing_authorizations
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON intake.directory_leasing_authorizations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON intake.directory_leasing_authorizations TO authenticated;

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS clients_tenant_isolation ON public.clients;
CREATE POLICY clients_owner_only ON public.clients
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id()))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id()));

ALTER TABLE public.renter_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.renter_preferences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS renter_preferences_tenant_isolation ON public.renter_preferences;
CREATE POLICY renter_preferences_owner_only ON public.renter_preferences
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.searches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS searches_tenant_isolation ON public.searches;
CREATE POLICY searches_owner_only ON public.searches
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS matches_tenant_isolation ON public.matches;
CREATE POLICY matches_owner_only ON public.matches
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.searches s WHERE s.id = matches.search_id AND s.agent_id = (SELECT private.current_agent_profile_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.searches s WHERE s.id = matches.search_id AND s.agent_id = (SELECT private.current_agent_profile_id())));

ALTER TABLE public.comparisons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comparisons FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS comparisons_client_owned_insert ON public.comparisons;
DROP POLICY IF EXISTS comparisons_client_owned_update ON public.comparisons;
DROP POLICY IF EXISTS comparisons_tenant_isolation ON public.comparisons;
CREATE POLICY comparisons_owner_only ON public.comparisons
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.comparison_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comparison_properties FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS comparison_properties_tenant_isolation ON public.comparison_properties;
CREATE POLICY comparison_properties_owner_only ON public.comparison_properties
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.comparisons c WHERE c.id = comparison_properties.comparison_id AND c.agent_id = (SELECT private.current_agent_profile_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.comparisons c WHERE c.id = comparison_properties.comparison_id AND c.agent_id = (SELECT private.current_agent_profile_id())));

ALTER TABLE public.interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interactions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS interactions_client_owned_insert ON public.interactions;
DROP POLICY IF EXISTS interactions_client_owned_update ON public.interactions;
DROP POLICY IF EXISTS interactions_tenant_isolation ON public.interactions;
CREATE POLICY interactions_owner_only ON public.interactions
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tasks_client_owned_insert ON public.tasks;
DROP POLICY IF EXISTS tasks_client_owned_update ON public.tasks;
DROP POLICY IF EXISTS tasks_tenant_isolation ON public.tasks;
CREATE POLICY tasks_owner_only ON public.tasks
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.tours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tours FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tours_client_owned_insert ON public.tours;
DROP POLICY IF EXISTS tours_client_owned_update ON public.tours;
DROP POLICY IF EXISTS tours_tenant_isolation ON public.tours;
CREATE POLICY tours_owner_only ON public.tours
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leads_tenant_isolation ON public.leads;
CREATE POLICY leads_owner_only ON public.leads
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id));

ALTER TABLE public.commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS commissions_delete_own ON public.commissions;
DROP POLICY IF EXISTS commissions_insert_own ON public.commissions;
DROP POLICY IF EXISTS commissions_select_own ON public.commissions;
DROP POLICY IF EXISTS commissions_update_own ON public.commissions;
CREATE POLICY commissions_owner_only ON public.commissions
  FOR ALL TO authenticated
  USING (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id)
    AND (tour_id IS NULL OR EXISTS (SELECT 1 FROM public.tours t WHERE t.id = commissions.tour_id AND t.agent_id = (SELECT private.current_agent_profile_id()))))
  WITH CHECK (agent_id = (SELECT private.current_agent_profile_id())
    AND private.client_belongs_to_current_agent(client_id)
    AND (tour_id IS NULL OR EXISTS (SELECT 1 FROM public.tours t WHERE t.id = commissions.tour_id AND t.agent_id = (SELECT private.current_agent_profile_id()))));

-- RLS does not govern TRUNCATE. Hosted default grants must not let a locator
-- erase other owners' private rows or attach foreign keys/triggers to them.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.clients, public.renter_preferences, public.searches, public.matches,
  public.comparisons, public.comparison_properties, public.interactions,
  public.tasks, public.tours, public.leads, public.commissions
FROM PUBLIC, anon, authenticated;

-- Close SECURITY DEFINER entry points that bypass these row policies.
-- Anonymous renter capabilities remain intentionally token/consent gated.
REVOKE EXECUTE ON FUNCTION public.provider_intake(action text, payload jsonb) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION intake.dispatch(action text, payload jsonb) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.rc_review(q jsonb) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION intake.rc_review(q jsonb) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.inventory_review(q jsonb) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION intake.inventory(q jsonb) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_public_comparison_by_token(p_share_token text) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.submit_public_comparison_feedback(p_share_token text, p_comparison_property_id uuid, p_reaction text, p_comment text) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_public_tour_passport_by_token(p_passport_token text) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.submit_public_tour_passport_update(p_passport_token text, p_guest_card_confirmed boolean, p_rating integer, p_feedback text) FROM PUBLIC, authenticated;
REVOKE EXECUTE ON FUNCTION public.capture_public_concierge_lead(p_agent_slug text, p_full_name text, p_email text, p_phone text, p_consent_granted boolean, p_consent_text text, p_criteria jsonb, p_brief_summary text, p_transcript text, p_matches jsonb, p_requested_tour_property_id uuid, p_preferred_tour_at timestamp with time zone) FROM PUBLIC, authenticated;

-- Fail closed on deployment drift; no unreviewed policy is silently retained.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policy p
    WHERE p.polrelid = ANY (ARRAY['public.properties','public.floor_plans','public.property_sources','public.property_pricing','public.property_locator_notes','intake.units','intake.observations','intake.identities','intake.providers','intake.directory_leasing_authorizations','public.clients','public.renter_preferences','public.searches','public.matches','public.comparisons','public.comparison_properties','public.interactions','public.tasks','public.tours','public.leads','public.commissions']::regclass[])
      AND NOT EXISTS (
        SELECT 1 FROM (VALUES
          ('public.properties'::regclass,'properties_shared_read'),
          ('public.floor_plans'::regclass,'floor_plans_shared_read'),
          ('public.property_sources'::regclass,'property_sources_shared_read'),
          ('public.property_pricing'::regclass,'property_pricing_shared_read'),
          ('public.property_locator_notes'::regclass,'property_locator_notes_shared_read'),
          ('intake.units'::regclass,'units_shared_read'),
          ('intake.observations'::regclass,'observations_shared_read'),
          ('intake.identities'::regclass,'identities_shared_read'),
          ('intake.providers'::regclass,'providers_shared_read'),
          ('intake.directory_leasing_authorizations'::regclass,'directory_leasing_authorizations_shared_read'),
          ('public.clients'::regclass,'clients_owner_only'),
          ('public.renter_preferences'::regclass,'renter_preferences_owner_only'),
          ('public.searches'::regclass,'searches_owner_only'),
          ('public.matches'::regclass,'matches_owner_only'),
          ('public.comparisons'::regclass,'comparisons_owner_only'),
          ('public.comparison_properties'::regclass,'comparison_properties_owner_only'),
          ('public.interactions'::regclass,'interactions_owner_only'),
          ('public.tasks'::regclass,'tasks_owner_only'),
          ('public.tours'::regclass,'tours_owner_only'),
          ('public.leads'::regclass,'leads_owner_only'),
          ('public.commissions'::regclass,'commissions_owner_only'),
          ('public.floor_plans'::regclass,'floor_plans_anon_read'),
          ('public.properties'::regclass,'properties_anon_read_active'),
          ('public.property_pricing'::regclass,'property_pricing_anon_read'),
          ('public.property_sources'::regclass,'property_sources_anon_read')
        ) expected(table_id, policy_name)
        WHERE expected.table_id = p.polrelid AND expected.policy_name = p.polname
      )
  ) THEN
    RAISE EXCEPTION 'Unexpected policy on shared/private tables; review policy drift before applying';
  END IF;
END;
$$;
