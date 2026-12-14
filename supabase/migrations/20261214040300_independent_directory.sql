-- Independent factual publication lane. No changes to provider rights, public
-- catalog, listings, or matching. Bring forward the existing private stage.
-- Independent directory evidence, isolated from provider intake and production.
-- No feeds, matching, public views, publication functions or job schedules.
create table if not exists intake.official_community_staging (
  site_key text primary key check (site_key ~ '^[0-9]{5}:[a-z0-9]+$'),
  property_name text not null check (length(trim(property_name)) between 1 and 150),
  address text not null check (length(trim(address)) between 1 and 200),
  city text not null check (length(trim(city)) between 1 and 80),
  state text not null check (state = 'TX'),
  postal_code text not null check (postal_code ~ '^[0-9]{5}$'),
  phone text not null check (phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  website_url text not null check (website_url like 'https://%'),
  operator_brand text not null,
  source_url text not null check (source_url like 'https://%'),
  source_type text not null check (source_type in ('official_community_website','official_operator_directory')),
  checked_on date not null,
  phone_type text not null check (phone_type = 'published leasing contact; not phone-confirmed'),
  review_status text not null default 'held' check (review_status = 'held'),
  check (site_key = postal_code || ':' || intake.street(address))
);
alter table intake.official_community_staging enable row level security;
revoke all on intake.official_community_staging from public, anon, authenticated;

create table intake.directory_fact_evidence (
  site_key text not null references intake.official_community_staging(site_key),
  fact text not null check(fact in ('name','street','city','zip','phone','website','management','coordinates','year_built','unit_count','amenities')),
  value text not null check(length(btrim(value)) between 1 and 1000),
  verification_url text not null check(verification_url ~ '^https://[^[:space:]]+$'),
  access_review_url text not null check(access_review_url ~ '^https://[^[:space:]]+$'),
  verified_on date not null,
  basis text not null check(basis in ('reviewed_no_conflicting_terms','independent_public_source','express_grant','restricted','needs_verification')),
  decision_note text not null check(length(btrim(decision_note)) between 4 and 1200),
  primary key(site_key,fact)
);
create table intake.independent_directory_release (
  site_key text primary key references intake.official_community_staging(site_key),
  batch text not null check(batch ~ '^[A-Za-z0-9_-]{1,80}$'),
  approved_at timestamptz not null default now(),
  withheld_at timestamptz
);
create index independent_directory_release_batch on intake.independent_directory_release(batch);

-- Deliberately separate from enrichment and provider settings. Only a manually
-- substantiated current authorization can change the classification. No grants
-- to app/browser roles and no pricing, commission or availability projection.
create table intake.directory_leasing_authorizations (
  site_key text primary key references intake.official_community_staging(site_key),
  authorization_reference text not null check(length(btrim(authorization_reference))>=12),
  verified_at timestamptz not null,
  valid_until timestamptz not null check(valid_until>verified_at),
  revoked_at timestamptz
);
alter table intake.directory_fact_evidence enable row level security;
alter table intake.independent_directory_release enable row level security;
alter table intake.directory_leasing_authorizations enable row level security;
revoke all on intake.directory_fact_evidence,intake.independent_directory_release,intake.directory_leasing_authorizations
  from public,anon,authenticated;

-- Re-evaluate every included fact at read time. Changing evidence or marking
-- a batch withheld takes effect without deleting any underlying records.
create view intake.independent_directory_eligible with (security_invoker=true) as
select s.site_key,s.property_name as name,s.address as street,s.city,s.postal_code as zip,
       case when a.site_key is not null then 'verified_leasing_partner' else 'directory_listed' end as classification
from intake.official_community_staging s
join intake.independent_directory_release r on r.site_key=s.site_key and r.withheld_at is null
left join intake.directory_leasing_authorizations a on a.site_key=s.site_key and a.revoked_at is null
 and a.verified_at<=statement_timestamp() and a.valid_until>statement_timestamp()
where not exists (
 select 1 from (values ('name',s.property_name),('street',s.address),('city',s.city),('zip',s.postal_code)) required(fact,value)
 where not exists (select 1 from intake.directory_fact_evidence e
   where e.site_key=s.site_key and e.fact=required.fact and e.value=required.value
   and e.verified_on<=current_date
   and e.basis in ('reviewed_no_conflicting_terms','independent_public_source','express_grant'))
);
revoke all on intake.independent_directory_eligible from public,anon,authenticated;

-- The original RPC remains unchanged. This larger projection reproduces its
-- existing provider gate verbatim before adding source-separated facts.
create function public.apartment_directory(search_text text, page_no integer)
returns jsonb language sql stable security definer set search_path='' as $$
 with legacy_eligible as (
   select name,street,city,zip,site,directory_ok,display_indefinitely,count(*) over(partition by site) copies
   from intake.hf_names
 ), legacy as materialized (
   select e.name,e.street,e.city,e.zip, e.zip||':'||intake.street(e.street) address_key,
          'directory_listed'::text classification,'housingfeed'::text source
   from legacy_eligible e
   where copies=1 and e.directory_ok
   and exists(select 1 from intake.providers p where p.code='housingfeed'
     and p.process_ok and p.display_ok and (e.display_indefinitely or p.expires_at>statement_timestamp())
     and p.approved_fields @> array['property_name','street','city','zip'])
 ), independent as (
   select i.name,i.street,i.city,i.zip,i.site_key address_key,i.classification,'independent'::text source
   from intake.independent_directory_eligible i
   where not exists(select 1 from legacy l where l.address_key=i.site_key
      or (lower(l.city)=lower(i.city) and intake.key(l.name)=intake.key(i.name)))
 ), together as (
   select * from legacy union all select * from independent
 ), results as materialized (
   select name,street,city,zip,classification,source
   from together
   where strpos(lower(concat_ws(' ',name,street,city,zip)),
     lower(trim(left(coalesce(search_text,''),80))))>0
 ), batch as (
   select * from results order by city,name,street,zip,source limit 18
   offset (greatest(1,least(coalesce(page_no,1),10000))-1)*18
 )
 select jsonb_build_object('total',(select count(*) from results),
   'rows',coalesce((select jsonb_agg(b order by city,name,street,zip,source) from batch b),'[]'))
$$;
revoke all on function public.apartment_directory(text,integer) from public;
grant execute on function public.apartment_directory(text,integer) to anon,authenticated;
