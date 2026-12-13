-- Name/address leads only. Never feed these into automatic catalog publication.
create table intake.hf_names(
  name text not null check(length(trim(name)) between 1 and 150),
  street text not null check(length(street) between 3 and 200),
  city text not null check(length(city) between 1 and 80),
  zip text not null check(zip ~ '^[0-9]{5}$'),
  site text generated always as (zip||':'||intake.street(street)) stored,
  captured timestamptz not null default now()
);
create unique index hf_name_site on intake.hf_names(site,lower(city),intake.key(name));
alter table intake.hf_names enable row level security;
revoke all on intake.hf_names from public,anon,authenticated;

create or replace function intake.rc_review(q jsonb) returns jsonb language plpgsql
security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target public.properties; k text:=q->>'site'; affected int;
begin
 if uid is null or not exists(select from intake.admins a where a.user_id=uid) then raise insufficient_privilege; end if;
 if q->>'action'='link' then
   select * into strict target from public.properties where id=(q->>'property')::uuid
     and not is_demo_seed and state='TX' and left(postal_code,5)||':'||intake.street(address)=k;
   update intake.observations set property_id=target.id,reviewer=uid,reviewed=now(),state='linked'
    where provider='rentcast' and mapped->>'site'=k and property_id is null and state='held';
   get diagnostics affected=row_count;
   if affected=0 then raise exception 'No pending rows'; end if;
   insert into intake.identities(provider,external_id,property_id)
    values('rentcast','site:'||k,target.id) on conflict do nothing;
   if not exists(select from intake.identities where provider='rentcast' and external_id='site:'||k and property_id=target.id)
    then raise exception 'Conflicting address link'; end if;
   return to_jsonb(affected);
 end if;
 if q->>'action'='units' then
   return (select coalesce(jsonb_agg(a),'[]') from (select price,beds,baths,sqft,unit_label,observed from intake.rc_latest
     where site=k order by price,external_id limit 50 offset greatest(0,(q->>'offset')::int)) a);
 end if;
 return (
 with listings as materialized (select * from intake.rc_latest),
 grouped as (select site,min(street) street,min(city) city,min(zip) zip,count(*) n,min(price) low,max(price) high,
   max(observed) seen,count(*) filter(where property_id is null) pending
   from listings where site is not null group by site),
 evidence as (
   select site, count(distinct intake.key(candidate)) names,
    jsonb_agg(jsonb_build_object('source',source,'name',candidate,'records',cardinality(refs)) order by source,candidate) leads
   from (
     select site,candidate,source,refs from intake.community_evidence
     union all
     select h.site,h.name,'housingfeed',array['snapshot']::text[]
     from intake.hf_names h join grouped g using(site)
     where lower(h.city)=lower(g.city)
   ) sources group by site
 ),
 sites as (select g.*,coalesce(e.leads,'[]') leads,
   case when names is null then 'missing' when names=0 then 'permit'
        when names=1 then 'candidate' else 'conflict' end identity_status
   from grouped g left join evidence e using(site)),
 filtered as (select * from sites where (coalesce(q->>'city','')='' or city=q->>'city')
  and (coalesce(q->>'housingfeed','')<>'true' or leads @> '[{"source":"housingfeed"}]'::jsonb)
  and (coalesce(q->>'identity','')='' or identity_status=q->>'identity')
  and concat_ws(' ',street,city,zip,(select string_agg(x->>'name',' ') from jsonb_array_elements(leads) x)) ilike '%'||left(coalesce(q->>'search',''),100)||'%'
  and (coalesce(q->>'pending','')<>'yes' or pending>0)),
 page as (select * from filtered order by n desc,site limit 25 offset greatest(0,(q->>'offset')::int))
 select jsonb_build_object('listings',(select count(*) from listings),'unlocated',(select count(*) from listings where site is null),
  'named',(select count(*) from sites where identity_status in ('candidate','conflict')),
  'sites',(select count(*) from sites),'pending',(select count(*) from sites where pending>0),
  'cities',coalesce((select jsonb_agg(a order by a.city) from (select city,count(*) n from listings group by city) a),'[]'),
  'count',(select count(*) from filtered),
  'rows',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('matches',coalesce((
   select jsonb_agg(jsonb_build_object('id',x.id,'name',x.property_name)) from public.properties x where not x.is_demo_seed
    and x.state='TX' and left(x.postal_code,5)||':'||intake.street(x.address)=a.site),'[]')) order by a.n desc,a.site) from page a),'[]')));
end $$;
