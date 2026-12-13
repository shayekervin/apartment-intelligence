-- Listing IDs are NOT property IDs. Keep RentCast snapshots private and separate
-- from the publication path until the community is identified by an operator.
create table intake.rc_batch (
 id uuid primary key default gen_random_uuid(),
 token_hash bytea unique not null check(octet_length(token_hash)=32),
 starts timestamptz not null, ends timestamptz not null,
 expires timestamptz not null, cities text[] not null,
 budget int not null check(budget between 1 and 45),
 closed boolean not null default false
);
create table intake.rc_page (
 run_id uuid primary key references intake.runs, batch_id uuid not null references intake.rc_batch,
 city text not null, skip int not null check(skip>=0 and skip%500=0),
 total int, received int, http_status int, unique(batch_id,city,skip)
);
alter table intake.rc_batch enable row level security;
alter table intake.rc_page enable row level security;
revoke all on intake.rc_batch,intake.rc_page from public,anon,authenticated;
create index on intake.observations(run_id);
create index rc_street on intake.observations((mapped->>'site')) where provider='rentcast';
create unique index rc_page_listing on intake.observations(run_id,external_id) where provider='rentcast';

create function intake.rc_bulk(token text, op text, arg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b intake.rc_batch; p intake.providers; pg intake.rc_page; previous intake.rc_page;
 stamp timestamptz; requested text; start_at int; remaining int; rid uuid;
 n int; saved int; code int; total_count int;
begin
 if current_setting('role',true) is distinct from 'service_role' or token is null or token !~ '^[0-9a-f]{64}$'
 then raise insufficient_privilege; end if;
 select * into b from intake.rc_batch where token_hash=sha256(convert_to(token,'UTF8')) for update;
 if not found or b.closed or b.expires<=clock_timestamp() then raise insufficient_privilege; end if;
 select * into strict p from intake.providers pr where pr.code='rentcast' for update;
 stamp:=clock_timestamp();
 if not intake.allowed(p) or p.scheduled or p.match_ok or p.display_ok or p.allowance>45
    or p.window_start is distinct from b.starts or p.window_end is distinct from b.ends
    or stamp<b.starts or stamp>=b.ends or b.ends-b.starts>interval '31 days 1 hour'
    or b.ends<=b.starts then raise insufficient_privilege; end if;
 if op='reserve' then
   requested:=arg->>'city'; start_at:=(arg->>'offset')::int;
   if (requested=any(b.cities)) is not true or start_at is null or start_at<0 or start_at%500<>0 then
      return '{"stop":"invalid query"}'; end if;
   if stamp+interval '90 seconds'>least(b.expires,b.ends) then return '{"stop":"window"}'; end if;
   if exists(select from intake.rc_page a where a.batch_id=b.id and (a.received is null or a.http_status<>200)) then
     return '{"stop":"prior page unresolved"}'; end if;
   if exists(select from intake.rc_page a where a.batch_id=b.id and a.city=requested and a.skip=start_at) then
     return '{"stop":"already reserved"}'; end if;
   if start_at>0 then
     select * into previous from intake.rc_page a where a.batch_id=b.id and a.city=requested and a.skip=start_at-500;
     if not found or previous.received is distinct from 500 or previous.total<=start_at then
       return '{"stop":"end or gap"}'; end if;
   end if;
   select least(b.budget-(select count(*) from intake.rc_page a where a.batch_id=b.id),
     p.allowance-p.already_used-count(*)) into remaining from intake.runs
     where provider=p.code and api and started>=least(b.starts,stamp-interval '31 days');
   if remaining<=0 then return '{"stop":"cap"}'; end if;
   if exists(select from intake.runs where provider=p.code and api and
      (started>stamp-make_interval(secs=>p.min_seconds) or status in ('running','probe_reserved'))) then
     return '{"stop":"spacing"}'; end if;
   insert into intake.runs(provider,api,started) values(p.code,true,stamp) returning id into rid;
   insert into intake.rc_page(run_id,batch_id,city,skip,total) values(rid,b.id,requested,start_at,previous.total);
   return jsonb_build_object('id',rid,'remaining',remaining-1);
 end if;
 if op is distinct from 'finish' then raise insufficient_privilege; end if;
 select * into strict pg from intake.rc_page a where a.batch_id=b.id and a.run_id=(arg->>'id')::uuid and a.received is null for update;
 code:=coalesce((arg->>'status')::int,0);
 total_count:=coalesce(pg.total,(arg->>'total')::int);
 n:=coalesce(jsonb_array_length(arg->'rows'),0);
 if code<>200 or n>500 or jsonb_typeof(arg->'rows') is distinct from 'array' then
   update intake.runs set status='failed',finished=stamp,
    errors=jsonb_build_array(jsonb_build_object('row',0,'message','RentCast request or response failed, status '||code))
    where id=pg.run_id;
   update intake.rc_page set received=0,http_status=case when code=200 then 0 else code end where run_id=pg.run_id;
   return jsonb_build_object('stop','provider error','status',code);
 end if;
 insert into intake.observations(run_id,provider,external_id,observed,original,mapped,state)
 select pg.run_id,'rentcast',x->>'id',coalesce((x->>'seen')::timestamptz,stamp),x->'original',
   (x-'original')||jsonb_build_object('site',case when length(intake.street(x->>'street'))>2
     and x->>'zip' ~ '^[0-9]{5}$' then (x->>'zip')||':'||intake.street(x->>'street') end),'held'
 from jsonb_array_elements(arg->'rows') x
 where length(x->>'id') between 1 and 512 and jsonb_typeof(x->'original')='object'
 and x->'original'->>'state'='TX' and x->'original'->>'propertyType'='Apartment'
 and x->'original'->>'status'='Active'
 on conflict do nothing;
 get diagnostics saved=row_count;
 update intake.rc_page set received=n,http_status=code,total=total_count where run_id=pg.run_id;
 update intake.runs set held=saved,finished=clock_timestamp(),status=case when saved=n then 'success' else 'partial' end,
   errors=case when saved=n then '[]'::jsonb else jsonb_build_array(jsonb_build_object('row',0,'message',(n-saved)||' repeated or invalid items skipped')) end
   where id=pg.run_id;
 return jsonb_build_object('status',code,'city',pg.city,'offset',pg.skip,'total',total_count,'received',n,'saved',saved,
   'more',n=500 and (total_count is null or total_count>pg.skip+n));
end $$;

create function public.rc_bulk(token text, op text, arg jsonb) returns jsonb language sql
 security invoker set search_path='' as $$ select intake.rc_bulk(token,op,arg) $$;
revoke all on function intake.rc_bulk(text,text,jsonb), public.rc_bulk(text,text,jsonb) from public,anon,authenticated;
do $$ begin
 if exists(select from pg_roles where rolname='service_role') then
   grant execute on function intake.rc_bulk(text,text,jsonb), public.rc_bulk(text,text,jsonb) to service_role;
 end if;
end $$;

-- One latest snapshot per provider listing. Changes and older observations
-- remain in the source history. Never infer that an omitted unit was leased.
create view intake.rc_latest with (security_invoker=true) as
 select distinct on(o.external_id) o.id,o.external_id,o.observed,o.received,o.property_id,
 o.mapped->>'site' as site,o.mapped->>'street' as street,o.mapped->>'city' as city,
 o.mapped->>'zip' as zip,(o.mapped->>'price')::numeric as price,
 (o.mapped->>'beds')::numeric as beds,(o.mapped->>'baths')::numeric as baths,
 (o.mapped->>'sqft')::numeric as sqft,o.mapped->>'unit' as unit_label
 from intake.observations o join intake.rc_page a on a.run_id=o.run_id
 where o.provider='rentcast' order by o.external_id,o.observed desc,o.received desc,o.id;
revoke all on intake.rc_latest from public,anon,authenticated;

create function intake.rc_review(q jsonb) returns jsonb language plpgsql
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
 sites as (select site,min(street) street,min(city) city,min(zip) zip,count(*) n,min(price) low,max(price) high,
   max(observed) seen,count(*) filter(where property_id is null) pending
   from listings where site is not null group by site),
 filtered as (select * from sites where (coalesce(q->>'city','')='' or city=q->>'city')
  and concat_ws(' ',street,city,zip) ilike '%'||left(coalesce(q->>'search',''),100)||'%'
  and (coalesce(q->>'pending','')<>'yes' or pending>0)),
 page as (select * from filtered order by n desc,site limit 25 offset greatest(0,(q->>'offset')::int))
 select jsonb_build_object('listings',(select count(*) from listings),'unlocated',(select count(*) from listings where site is null),
  'sites',(select count(*) from sites),'pending',(select count(*) from sites where pending>0),
  'cities',coalesce((select jsonb_agg(a order by a.city) from (select city,count(*) n from listings group by city) a),'[]'),
  'count',(select count(*) from filtered),
  'rows',coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('matches',coalesce((
   select jsonb_agg(jsonb_build_object('id',x.id,'name',x.property_name)) from public.properties x where not x.is_demo_seed
    and x.state='TX' and left(x.postal_code,5)||':'||intake.street(x.address)=a.site),'[]')) order by a.n desc,a.site) from page a),'[]')));
end $$;
create function public.rc_review(q jsonb) returns jsonb language sql security invoker
set search_path='' as $$ select intake.rc_review(q) $$;
revoke all on function public.rc_review(jsonb),intake.rc_review(jsonb) from public,anon,authenticated;
grant execute on function public.rc_review(jsonb),intake.rc_review(jsonb) to authenticated;
