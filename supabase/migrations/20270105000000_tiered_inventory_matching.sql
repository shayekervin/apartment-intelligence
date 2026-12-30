-- Admit unconfirmed inventory (NEEDS_CONFIRMATION, or VERIFIED older than 7 days)
-- within the 30-day freshness window while keeping OUTDATED properties,
-- research-only identities, revoked leasing authorizations, withheld releases,
-- and revoked provider rights strictly excluded.
-- Preserves the exact 4-column contract (property_id, plan_id, site_key, checked).
CREATE OR REPLACE VIEW intake.current_checks WITH (security_invoker=true) AS
select f.property_id,f.id plan_id,c.site_key,c.checked
from (select distinct on(plan_id) * from intake.plan_checks order by plan_id,checked desc) c
join intake.independent_directory_eligible e on e.site_key=c.site_key and e.classification='verified_leasing_partner'
join intake.directory_leasing_authorizations a on a.site_key=c.site_key and a.verified_at=c.authorized_at
join public.floor_plans f on f.id=c.plan_id and to_jsonb(f)=c.snapshot
join public.properties p on p.id=f.property_id and not p.is_demo_seed and not p.catalog_research_only and p.property_status in ('ACTIVE','LEASE_UP')
join public.property_sources s on s.id=c.source_id and s.property_id=p.id
where p.property_name=e.name and p.address=e.street and p.city=e.city and p.state='TX' and p.postal_code=e.zip
 and s.verification_status in ('VERIFIED','NEEDS_CONFIRMATION') and s.last_checked_at=c.checked
 and f.availability_status='AVAILABLE' and f.pricing_min>0
 and c.checked between statement_timestamp()-interval '30 days' and statement_timestamp()
 and exists (
   select 1 from (
     select ps.verification_status, ps.last_checked_at
     from public.property_sources ps
     where ps.property_id = p.id
     order by ps.last_checked_at desc, ps.id desc
     limit 1
   ) latest_ps
   where latest_ps.verification_status <> 'OUTDATED'
     and latest_ps.last_checked_at between statement_timestamp()-interval '30 days' and statement_timestamp()
 )
 and private.provider_shared_use_allowed(p.id,'renter_display',false)
 and private.provider_shared_use_allowed(p.id,'ai_match',false);
