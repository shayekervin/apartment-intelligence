-- Never dismantle visibility protection or erase provenance after an identity import.
-- A populated deployment requires a reviewed forward repair, not this schema rollback.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.properties WHERE directory_site_key IS NOT NULL OR catalog_research_only)
  THEN RAISE EXCEPTION 'Directory identities are present; keep safeguards and use a reviewed forward repair'; END IF;
END $$;

DROP FUNCTION intake.import_directory_identities(text[]);
DROP TRIGGER research_only_comparison_guard ON public.comparison_properties;
DROP TRIGGER research_only_tours_guard ON public.tours;
DROP TRIGGER research_only_matches_guard ON public.matches;
DROP FUNCTION private.reject_research_match_or_tour();

CREATE OR REPLACE VIEW intake.current_checks WITH (security_invoker=true) AS
select f.property_id,f.id plan_id,c.site_key,c.checked
from (select distinct on(plan_id) * from intake.plan_checks order by plan_id,checked desc) c
join intake.independent_directory_eligible e on e.site_key=c.site_key and e.classification='verified_leasing_partner'
join intake.directory_leasing_authorizations a on a.site_key=c.site_key and a.verified_at=c.authorized_at
join public.floor_plans f on f.id=c.plan_id and to_jsonb(f)=c.snapshot
join public.properties p on p.id=f.property_id and not p.is_demo_seed and p.property_status in ('ACTIVE','LEASE_UP')
join public.property_sources s on s.id=c.source_id and s.property_id=p.id
where p.property_name=e.name and p.address=e.street and p.city=e.city and p.state='TX' and p.postal_code=e.zip
 and s.verification_status='VERIFIED' and s.last_checked_at=c.checked
 and f.availability_status='AVAILABLE' and f.pricing_min>0
 and c.checked between statement_timestamp()-interval '7 days' and statement_timestamp()
 and private.provider_shared_use_allowed(p.id,'renter_display',false)
 and private.provider_shared_use_allowed(p.id,'ai_match',false);

DROP POLICY locator_notes_directory_origin ON public.property_locator_notes;
DROP POLICY property_pricing_directory_origin ON public.property_pricing;
DROP POLICY property_sources_directory_origin ON public.property_sources;
DROP POLICY floor_plans_directory_origin ON public.floor_plans;
DROP POLICY properties_directory_origin ON public.properties;
DROP FUNCTION private.directory_related_visible(uuid);
DROP FUNCTION private.directory_origin_visible(text,text,text,text,text,text);
ALTER TABLE public.properties DROP CONSTRAINT research_requires_directory_identity,
  DROP COLUMN catalog_research_only,
  DROP COLUMN directory_site_key;
