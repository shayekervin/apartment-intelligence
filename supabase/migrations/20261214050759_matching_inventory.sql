-- Inventory approval is specific to a plan, a source and an authorization.
create table intake.plan_checks (
 id uuid primary key default gen_random_uuid(),
 site_key text not null references intake.directory_leasing_authorizations,
 plan_id uuid not null references public.floor_plans,
 source_id uuid not null references public.property_sources,
 actor uuid not null, checked timestamptz not null default now(),
 authorized_at timestamptz not null, snapshot jsonb not null
);
create index on intake.plan_checks(plan_id,checked desc);
alter table intake.plan_checks enable row level security;
revoke all on intake.plan_checks from public,anon,authenticated;

create view intake.current_checks with (security_invoker=true) as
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
 and c.checked between statement_timestamp()-interval '7 days' and statement_timestamp();
revoke all on intake.current_checks from public,anon,authenticated;

-- Only candidate IDs are exposed. Never return private evidence or contacts.
create function public.matchable_plans() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(plan_id,property_id),'{}') from intake.current_checks
$$;
revoke all on function public.matchable_plans() from public;
grant execute on function public.matchable_plans() to anon,authenticated;

create function intake.inventory(q jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid(); k text:=q->>'site'; e intake.independent_directory_eligible;
 a intake.directory_leasing_authorizations; pid uuid; f public.floor_plans; sid uuid;
 label text:=trim(q->>'layout'); beds numeric:=(q->>'beds')::numeric; baths numeric:=(q->>'baths')::numeric;
 rent int:=(q->>'rent')::int; ref text:=trim(q->>'reference'); expiry timestamptz;
begin
 if uid is null or not exists(select from intake.admins where user_id=uid) then raise insufficient_privilege; end if;
 if q->>'op'='list' then
   return (select coalesce(jsonb_agg(b order by b.city,b.name),'[]') from (
    select d.site_key,d.name,d.street,d.zip,d.city,d.classification,
     (select count(*) from intake.current_checks c where c.site_key=d.site_key) plans,
     (select max(t.checked) from intake.plan_checks t where t.site_key=d.site_key) last_check,
     (select jsonb_agg(distinct t.snapshot->>'floor_plan_name') from intake.plan_checks t where t.site_key=d.site_key) layouts,
     (select s.valid_until from intake.directory_leasing_authorizations s where s.site_key=d.site_key and s.revoked_at is null) until_at
    from intake.independent_directory_eligible d
   ) b);
 end if;
 perform pg_advisory_xact_lock(781442);
 if q->>'op'='revoke' then
   update intake.directory_leasing_authorizations set revoked_at=clock_timestamp()
    where site_key=k and revoked_at is null;
   if not found then raise exception 'Already revoked'; end if;
   return 'true';
 end if;
 if q->>'op' is distinct from 'verify' or q->>'confirmed' is distinct from 'true'
  or nullif(intake.key(label),'') is null or length(label)>120 or beds is null or baths is null
  or beds not between 0 and 10 or beds<>trunc(beds) or baths not between 0.5 and 10
  or baths*2<>trunc(baths*2) or rent is null or rent not between 1 and 50000
  then raise exception 'Current plan required'; end if;
 select * into strict e from intake.independent_directory_eligible where site_key=k;
 if e.name is distinct from q->>'name' or e.street is distinct from q->>'street' then raise exception 'Identity changed'; end if;
 select * into a from intake.directory_leasing_authorizations where site_key=k for update;
 if e.classification<>'verified_leasing_partner' then
   expiry:=(q->>'expiry')::timestamptz;
   if ref is null or length(ref) not between 12 and 500 or expiry is null or not isfinite(expiry) or expiry<=clock_timestamp()
    then raise exception 'Current authorization required'; end if;
   insert into intake.directory_leasing_authorizations values(k,ref,now(),expiry,null)
    on conflict(site_key) do update set authorization_reference=excluded.authorization_reference,
      verified_at=excluded.verified_at,valid_until=excluded.valid_until,revoked_at=null returning * into a;
 end if;
 select id into pid from public.properties where not is_demo_seed and property_name=e.name
   and address=e.street and city=e.city and postal_code=e.zip and state='TX' and property_status in ('ACTIVE','LEASE_UP') for update;
 if exists(select from public.properties p where not p.is_demo_seed and p.id is distinct from pid and
   (left(postal_code,5)||':'||intake.street(address)=k or
   (intake.key(p.property_name)=intake.key(e.name) and lower(city)=lower(e.city))))
   then raise exception 'Resolve identity conflict first'; end if;
 if pid is null then
  insert into public.properties(property_name,address,city,state,postal_code,slug)
   values(e.name,e.street,e.city,'TX',e.zip,'dfw-'||gen_random_uuid()) returning id into pid;
 end if;
 select * into f from public.floor_plans where property_id=pid and intake.key(floor_plan_name)=intake.key(label) for update;
 if f.id is null then
  insert into public.floor_plans(property_id,floor_plan_name,bedrooms,bathrooms,pricing_min,availability_status)
    values(pid,label,beds,baths,rent,'AVAILABLE') returning * into f;
 else
  if f.bedrooms<>beds or f.bathrooms<>baths then raise exception 'Layout conflict'; end if;
  if f.pricing_min is distinct from rent or f.availability_status<>'AVAILABLE' then
   if not exists(select from intake.plan_checks t where t.plan_id=f.id and t.snapshot=to_jsonb(f))
    or f.pricing_max is not null then raise exception 'Review manual changes first'; end if;
   update public.floor_plans set pricing_min=rent,availability_status='AVAILABLE' where id=f.id returning * into f;
  end if;
 end if;
 insert into public.property_sources(property_id,source_name,source_type,verification_status,last_checked_at)
   values(pid,'Leasing office','LEASING_OFFICE','VERIFIED',now()) returning id into sid;
 insert into intake.plan_checks(site_key,plan_id,source_id,actor,authorized_at,snapshot)
   values(k,f.id,sid,uid,a.verified_at,to_jsonb(f));
 return jsonb_build_object('property',pid);
end $$;
create function public.inventory_review(q jsonb) returns jsonb language sql security invoker set search_path='' as $$
 select intake.inventory(q)
$$;
revoke all on function intake.inventory(jsonb),public.inventory_review(jsonb) from public,anon,authenticated;
grant execute on function intake.inventory(jsonb),public.inventory_review(jsonb) to authenticated;
