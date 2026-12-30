-- Restore the 7-day VERIFIED-only intake.current_checks view from 20261230180150_directory_identity_catalog.sql.
CREATE OR REPLACE VIEW intake.current_checks WITH (security_invoker=true) AS
select f.property_id,f.id plan_id,c.site_key,c.checked
from (select distinct on(plan_id) * from intake.plan_checks order by plan_id,checked desc) c
join intake.independent_directory_eligible e on e.site_key=c.site_key and e.classification='verified_leasing_partner'
join intake.directory_leasing_authorizations a on a.site_key=c.site_key and a.verified_at=c.authorized_at
join public.floor_plans f on f.id=c.plan_id and to_jsonb(f)=c.snapshot
join public.properties p on p.id=f.property_id and not p.is_demo_seed and not p.catalog_research_only and p.property_status in ('ACTIVE','LEASE_UP')
join public.property_sources s on s.id=c.source_id and s.property_id=p.id
where p.property_name=e.name and p.address=e.street and p.city=e.city and p.state='TX' and p.postal_code=e.zip
 and s.verification_status='VERIFIED' and s.last_checked_at=c.checked
 and f.availability_status='AVAILABLE' and f.pricing_min>0
 and c.checked between statement_timestamp()-interval '7 days' and statement_timestamp()
 and private.provider_shared_use_allowed(p.id,'renter_display',false)
 and private.provider_shared_use_allowed(p.id,'ai_match',false);
