-- No keys in this schema. Only the reviewed, permanent publication subset may
-- enter existing shared tables. Deny temporary licenses until purge is supported.
create schema intake;
revoke all on schema intake from public, anon, authenticated;
create table intake.admins(user_id uuid primary key references auth.users on delete cascade);
create table intake.providers(
  code text primary key check(code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null, kind text not null default 'community' check(kind in ('community','context')),
  priority int not null default 30 check(priority between 0 and 100),
  confidence int not null default 50 check(confidence between 0 and 100),
  field_priority jsonb not null default '{}', mapping jsonb not null default '{}',
  approved_fields text[] not null default '{}', evidence text,
  enabled boolean not null default false, process_ok boolean not null default false,
  store_ok boolean not null default false, permanent_ok boolean not null default false,
  display_ok boolean not null default false, match_ok boolean not null default false,
  expires_at timestamptz, scheduled boolean not null default false,
  min_seconds int not null default 60 check(min_seconds >= 1),
  window_start timestamptz, window_end timestamptz, allowance int not null default 0 check(allowance >= 0),
  already_used int not null default 0 check(already_used >= 0),
  check(code <> 'rentcast' or allowance <= 50)
);
insert into intake.providers(code,label,kind) values
 ('rentcast','RentCast','community'),('housingfeed','HousingFeed','community'),
 ('hellodata','HelloData','community'),('rentometer','Rentometer','context'),
 ('smart','SMART Apartment Data','community'),('aln','ALN Apartment Data','community'),
 ('mri','MRI ApartmentData','community'),('dallas','Dallas Open Data','community'),
 ('hud','HUD','community'),('census','Census','context');
insert into intake.providers(code,label,priority,confidence,enabled,process_ok,store_ok,permanent_ok,
 display_ok,match_ok,evidence,approved_fields) values
 ('direct','Leasing office',90,85,true,true,true,true,true,true,'First-party public facts with permission. Confirm each batch.',array['*']);
create table intake.runs(
 id uuid primary key default gen_random_uuid(), provider text not null references intake.providers,
 actor uuid, started timestamptz not null default clock_timestamp(),finished timestamptz,
 api boolean not null default false, status text not null default 'running',
 accepted int not null default 0, held int not null default 0, errors jsonb not null default '[]'
);
create index on intake.runs(provider,started desc);
create table intake.observations(
 id uuid primary key default gen_random_uuid(), run_id uuid not null references intake.runs,
 provider text not null references intake.providers, external_id text not null,
 observed timestamptz not null, received timestamptz not null default clock_timestamp(),
 original jsonb not null, mapped jsonb not null, property_id uuid references public.properties,
 state text not null default 'held', candidates uuid[] not null default '{}',
 reviewer uuid, reviewed timestamptz
);
create index on intake.observations(provider,external_id,received desc);
create index on intake.observations(property_id);
create index on intake.observations(state,received desc);
create table intake.identities(
 provider text references intake.providers, external_id text, property_id uuid not null references public.properties,
 primary key(provider,external_id)
);
create index on intake.identities(property_id);
create table intake.units(
 id uuid primary key default gen_random_uuid(),property_id uuid not null references public.properties,
 unit_key text not null,unit_label text not null,details jsonb not null default '{}',
 unique(property_id,unit_key)
);
create table intake.facts(
 property_id uuid references public.properties, scope text, field text, val jsonb not null,
 observation uuid not null references intake.observations, priority int not null,
 confidence int not null, observed timestamptz not null, primary key(property_id,scope,field)
);
create table intake.conflicts(
 id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties,
 scope text not null,field text not null, current_val jsonb, proposed jsonb,
 observation uuid not null references intake.observations, resolved timestamptz, reviewer uuid
);
create unique index on intake.conflicts(property_id,scope,field) where resolved is null;
create table intake.changes(
 property_id uuid not null references public.properties, scope text not null,field text not null,
 old_val jsonb,new_val jsonb,observation uuid references intake.observations, changed timestamptz default clock_timestamp()
);
create index on intake.changes(property_id,changed desc);
do $$ declare t text; begin
 foreach t in array array['admins','providers','runs','observations','identities','units','facts','conflicts','changes'] loop
  execute format('alter table intake.%I enable row level security',t);
 end loop;
end $$;
revoke all on all tables in schema intake from public,anon,authenticated;

create function intake.key(s text) returns text language sql immutable strict set search_path='' as $$
 select regexp_replace(lower(s),'[^a-z0-9]','','g')
$$;
create function intake.street(s text) returns text language plpgsql immutable strict set search_path='' as $$
declare a text[]; v text:=lower(s);
begin
 v:=regexp_replace(v,'\s+(#|apt\.? |unit |suite |ste\.? ).*$','','i');
 foreach a slice 1 in array array[['street','st'],['boulevard','blvd'],['avenue','ave'],['road','rd'],
 ['drive','dr'],['lane','ln'],['parkway','pkwy'],['place','pl'],['court','ct'],['highway','hwy'],
 ['north','n'],['south','s'],['east','e'],['west','w'],['circle','cir'],['trail','trl']] loop
   v:=regexp_replace(v,'\m'||a[1]||'\M',a[2],'g');
 end loop;
 return intake.key(v);
end $$;
-- Keep the manual forms on the same identities. Demo records are a separate namespace.
create unique index community_identity on public.properties
 (intake.street(address),left(postal_code,5),intake.key(property_name)) where not is_demo_seed;
create unique index layout_identity on public.floor_plans(property_id,intake.key(floor_plan_name));
create index on public.properties(intake.key(property_name));
create index on public.properties(latitude,longitude);
create index on public.property_sources(property_id,last_checked_at desc);
create index on public.property_pricing(property_id,created_at desc);
alter table public.floor_plans add column feed_observed_at timestamptz, add column feed_confidence smallint check(feed_confidence between 0 and 100);
alter table public.property_sources add column feed_confidence smallint check(feed_confidence between 0 and 100);

create function intake.allowed(p intake.providers) returns boolean language sql stable set search_path='' as $$
 select p.enabled and p.process_ok and p.store_ok and p.permanent_ok and nullif(trim(p.evidence),'') is not null
 and (p.expires_at is null or p.expires_at>now())
$$;
-- Nulls are not deletions. An untracked value or an edit made outside this
-- pipeline is human-owned. A verification freezes existing facts as well.
create function intake.merge_fields(pid uuid, section text, current_data jsonb, incoming jsonb,
 o intake.observations,p intake.providers, frozen boolean) returns jsonb
language plpgsql set search_path=pg_catalog,intake,public as $$
declare k text; v jsonb; prev jsonb; f intake.facts; rank int; result jsonb:=current_data;
begin
 for k,v in select * from jsonb_each(jsonb_strip_nulls(incoming)) loop
   prev:=nullif(current_data->k,'null'::jsonb);
   if v in ('""'::jsonb,'[]'::jsonb) then continue; end if;
   select * into f from intake.facts where property_id=pid and scope=section and field=k;
   rank:=coalesce((p.field_priority->>k)::int,p.priority);
   if (prev is not null and prev<>'[]'::jsonb and
       (f.observation is null or f.val is distinct from prev or frozen))
       or (f.observation is not null and (o.observed<f.observed or rank<f.priority
          or (rank=f.priority and p.confidence<f.confidence))) then
     if prev is distinct from v then
       insert into intake.conflicts(property_id,scope,field,current_val,proposed,observation)
       values(pid,section,k,prev,v,o.id)
       on conflict(property_id,scope,field) where resolved is null do update
       set current_val=excluded.current_val,proposed=excluded.proposed,observation=excluded.observation;
     end if;
     continue;
   end if;
   if prev is distinct from v then
     insert into intake.changes(property_id,scope,field,old_val,new_val,observation)
     values(pid,section,k,prev,v,o.id);
   end if;
   result:=result||jsonb_build_object(k,v);
   insert into intake.facts values(pid,section,k,v,o.id,rank,p.confidence,o.observed)
   on conflict(property_id,scope,field) do update set val=v,observation=o.id,priority=rank,confidence=p.confidence,observed=o.observed;
 end loop;
 return result;
end $$;

create function intake.subset(obj jsonb, keys text[]) returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(obj) where key=any(keys)
$$;

create function intake.publish(oid uuid, chosen uuid default null, separate boolean default false)
returns text language plpgsql set search_path=pg_catalog,intake,public as $$
declare
 o intake.observations; p intake.providers; d jsonb; pid uuid; ids uuid[]; mapped_id uuid;
 prop public.properties; notes public.property_locator_notes; price public.property_pricing;
 fp public.floor_plans; u intake.units; src uuid; old_data jsonb; patch jsonb; merged jsonb;
 frozen boolean; fresh boolean:=false; is_new boolean:=false; plan_key text; unit_key_ text;
begin
 select * into strict o from intake.observations where id=oid for update;
 select * into strict p from intake.providers where code=o.provider;
 if not intake.allowed(p) then raise exception 'Blocked provider'; end if;
 -- Time-limited acquisition may be staged with unlimited storage permission.
 -- Publish only when continued display and use after termination are approved.
 if not p.display_ok or not p.match_ok or p.kind='context' or p.expires_at is not null then return 'held'; end if;
 d:=o.mapped;
 if p.code<>'direct' then d:=intake.subset(d,p.approved_fields); end if;
 if not (d ?& array['property_name','address','city','postal_code']) or
   d->>'postal_code' !~ '^[0-9]{5}$' or coalesce(d->>'state','TX')<>'TX' or
   intake.key(d->>'property_name')='' or intake.street(d->>'address')='' then
   raise exception 'Incomplete identity';
 end if;
 select property_id into mapped_id from intake.identities where provider=p.code and external_id=o.external_id;
 if chosen is not null and (not chosen=any(o.candidates) or (mapped_id is not null and mapped_id<>chosen)) then
   raise exception 'Invalid candidate';
 end if;
 if separate and mapped_id is not null then raise exception 'ID already linked'; end if;
 if chosen is not null then pid:=chosen;
 elsif not separate then
   select array_agg(x.id) into ids from public.properties x
   left join public.property_locator_notes n on n.property_id=x.id
   where not x.is_demo_seed and (
     x.id=mapped_id or
     (intake.street(x.address)=intake.street(d->>'address') and
       (left(x.postal_code,5)=d->>'postal_code' or intake.key(x.city)=intake.key(d->>'city'))) or
     (intake.key(x.property_name)=intake.key(d->>'property_name') and
       (intake.key(x.city)=intake.key(d->>'city') or left(x.postal_code,5)=d->>'postal_code'
       or intake.key(n.management_company)=intake.key(d->>'management_company'))) or
     (abs(x.latitude-(d->>'latitude')::float)<0.0008 and abs(x.longitude-(d->>'longitude')::float)<0.00095));
   if ids is not null then
     select x.id into pid from public.properties x where x.id=any(ids) and
       (x.id=mapped_id or (mapped_id is null and cardinality(ids)=1 and intake.key(x.property_name)=intake.key(d->>'property_name')))
       and intake.street(x.address)=intake.street(d->>'address') and left(x.postal_code,5)=d->>'postal_code'
       and coalesce(abs(x.latitude-(d->>'latitude')::float),0)<0.003
       and coalesce(abs(x.longitude-(d->>'longitude')::float),0)<0.003;
     if pid is null then
       update intake.observations set state='duplicate',candidates=case when mapped_id is null then ids else array[mapped_id] end where id=oid;
       return 'duplicate';
     end if;
   end if;
 end if;
 if pid is null then
   is_new:=true;
   insert into public.properties(property_name,slug,address,city,state,postal_code)
   values(d->>'property_name','dfw-'||gen_random_uuid(),d->>'address',d->>'city','TX',d->>'postal_code') returning id into pid;
 end if;
 select * into strict prop from public.properties where id=pid and not is_demo_seed for update;
 insert into intake.identities values(p.code,o.external_id,pid) on conflict do nothing;
 if not exists(select from intake.identities where provider=p.code and external_id=o.external_id and property_id=pid)
   then raise exception 'Identity conflict'; end if;
 update intake.observations set state='linked',property_id=pid where id=oid;
 frozen:=exists(select from public.property_sources where property_id=pid and verification_status='VERIFIED');
 if is_new then
   perform intake.merge_fields(pid,'identity','{}',intake.subset(d,array['property_name','city','address','postal_code']),o,p,false);
 end if;
 patch:=intake.subset(d,array['neighborhood','latitude','longitude','website_url','phone','description','pet_policy','parking_information','amenities']);
 if patch ? 'website_url' and patch->>'website_url' !~ '^https?://' then raise exception 'Unsafe URL'; end if;
 if patch<>'{}' then
   merged:=intake.merge_fields(pid,'property',to_jsonb(prop),patch,o,p,frozen);
   prop:=jsonb_populate_record(prop,merged);
   update public.properties set neighborhood=prop.neighborhood,latitude=prop.latitude,longitude=prop.longitude,
    website_url=prop.website_url,phone=prop.phone,description=prop.description,pet_policy=prop.pet_policy,
    parking_information=prop.parking_information,amenities=prop.amenities where id=pid;
 end if;
 patch:=intake.subset(d,array['management_company','send_commission_pct','escort_commission_pct','flat_bonus_amount',
   'min_lease_months','income_requirement_multiplier','guest_card_rules','min_credit_score','broken_lease_conditions',
   'eviction_conditions','background_conditions','restricted_dog_breeds','accepts_broken_leases','accepts_evictions',
   'accepts_criminal_background','accepts_co_signers']);
 if patch<>'{}' then
   select * into notes from public.property_locator_notes where property_id=pid for update;
   old_data:=coalesce(to_jsonb(notes),'{}');
   if notes.id is null then
     old_data:='{}';
     insert into public.property_locator_notes(property_id,min_lease_months,income_requirement_multiplier)
      values(pid,null,null) returning * into notes;
   end if;
   merged:=intake.merge_fields(pid,'locator',old_data,patch,o,p,frozen);
   notes:=jsonb_populate_record(notes,merged);
   update public.property_locator_notes set management_company=notes.management_company,send_commission_pct=notes.send_commission_pct,
    escort_commission_pct=notes.escort_commission_pct,flat_bonus_amount=notes.flat_bonus_amount,min_lease_months=notes.min_lease_months,
    income_requirement_multiplier=notes.income_requirement_multiplier,guest_card_rules=notes.guest_card_rules,
    min_credit_score=notes.min_credit_score,broken_lease_conditions=notes.broken_lease_conditions,eviction_conditions=notes.eviction_conditions,
    background_conditions=notes.background_conditions,restricted_dog_breeds=notes.restricted_dog_breeds,
    accepts_broken_leases=notes.accepts_broken_leases,accepts_evictions=notes.accepts_evictions,
    accepts_criminal_background=notes.accepts_criminal_background,accepts_co_signers=notes.accepts_co_signers where property_id=pid;
 end if;
 if d ? 'floor_plan_name' then
   plan_key:=intake.key(d->>'floor_plan_name');
   if plan_key='' then raise exception 'Missing layout name'; end if;
   select * into fp from public.floor_plans where property_id=pid and intake.key(floor_plan_name)=plan_key for update;
   if fp.id is null then
     insert into public.floor_plans(property_id,floor_plan_name,bedrooms,bathrooms)
     values(pid,d->>'floor_plan_name',(d->>'bedrooms')::numeric,(d->>'bathrooms')::numeric) returning * into fp;
     old_data:='{}';
   else
     if fp.bedrooms<>(d->>'bedrooms')::numeric or fp.bathrooms<>(d->>'bathrooms')::numeric then
       raise exception 'Incompatible layout';
     end if;
     old_data:=to_jsonb(fp);
   end if;
   patch:=intake.subset(d,array['bedrooms','bathrooms','square_feet','pricing_min','pricing_max','availability_status']);
   merged:=intake.merge_fields(pid,'layout:'||plan_key,old_data,patch,o,p,frozen);
   fp:=jsonb_populate_record(fp,merged);
   if fp.pricing_min>fp.pricing_max then raise exception 'Invalid layout range'; end if;
   update public.floor_plans set square_feet=fp.square_feet,pricing_min=fp.pricing_min,pricing_max=fp.pricing_max,
     availability_status=fp.availability_status,
     (feed_observed_at,feed_confidence)=(select min(observed),min(confidence) from intake.facts
       where property_id=pid and scope='layout:'||plan_key and field in ('pricing_min','pricing_max','availability_status'))
      where id=fp.id;
 end if;
 if d ? 'unit_number' then
   unit_key_:=coalesce(intake.key(d->>'building'),'')||':'||intake.key(d->>'unit_number');
   if intake.key(d->>'unit_number')='' then raise exception 'Missing unit'; end if;
   insert into intake.units(property_id,unit_key,unit_label) values(pid,unit_key_,d->>'unit_number') on conflict do nothing;
   select * into strict u from intake.units where property_id=pid and unit_key=unit_key_ for update;
   merged:=intake.merge_fields(pid,'unit:'||unit_key_,u.details,
    intake.subset(d,array['unit_rent','unit_status','available_on','floor_plan_name']),o,p,frozen);
   update intake.units set details=merged where id=u.id;
 end if;
 patch:=intake.subset(d,array['minimum_price','maximum_price','special_offer','fee_notes']);
 if patch<>'{}' then
   select * into price from public.property_pricing where property_id=pid and floor_plan_id is null order by created_at desc limit 1;
   old_data:=intake.subset(to_jsonb(price),array['minimum_price','maximum_price','special_offer','fee_notes']);
   merged:=intake.merge_fields(pid,'pricing',old_data,patch,o,p,frozen);
   if (merged->>'minimum_price')::int>(merged->>'maximum_price')::int then raise exception 'Invalid price range'; end if;
 end if;
 fresh:=exists(select from intake.facts where property_id=pid and observation=oid and
  field in ('minimum_price','pricing_min','availability_status','unit_status','unit_rent'));
 if (is_new or fresh or (patch<>'{}' and jsonb_strip_nulls(merged) is distinct from jsonb_strip_nulls(old_data)))
   and not exists(select from public.property_sources where property_id=pid and source_name=p.label and last_checked_at=o.observed) then
   insert into public.property_sources(property_id,source_name,source_type,last_checked_at,feed_confidence)
   values(pid,p.label,case when p.code='direct' then 'LEASING_OFFICE' else 'AUTHORIZED_FEED' end,o.observed,p.confidence) returning id into src;
 end if;
 if patch<>'{}' and jsonb_strip_nulls(merged) is distinct from jsonb_strip_nulls(old_data) then
   if src is null then
     select id into strict src from public.property_sources where property_id=pid and source_name=p.label and last_checked_at=o.observed limit 1;
   end if;
   insert into public.property_pricing(property_id,minimum_price,maximum_price,special_offer,fee_notes,source_id,effective_date,created_at)
   values(pid,(merged->>'minimum_price')::int,(merged->>'maximum_price')::int,merged->>'special_offer',merged->>'fee_notes',src,o.observed::date,clock_timestamp());
 end if;
 return 'linked';
end $$;

create function intake.report(q jsonb) returns jsonb language sql stable set search_path=pg_catalog,intake,public as $$
with base as (
 select x.id,x.property_name as name,x.address,x.city,x.postal_code as zip,x.neighborhood,x.phone,
  s.verified,s.checked,
  coalesce((select array_agg(distinct i.provider) from intake.identities i where i.property_id=x.id),array['manual']) as providers,
  array_remove(array[
    case when nullif(trim(x.phone),'') is null then 'phone' end,
    case when x.neighborhood is null then 'neighborhood' end,
    case when x.pet_policy is null then 'pet policy' end,
    case when x.parking_information is null then 'parking' end,
    case when cardinality(x.amenities)=0 then 'amenities' end,
    case when not exists(select from public.floor_plans where property_id=x.id) then 'layouts' end,
    case when not exists(select from public.floor_plans where property_id=x.id and pricing_min is not null)
      and not exists(select from public.property_pricing where property_id=x.id and minimum_price is not null) then 'price' end,
    case when not exists(select from public.floor_plans where property_id=x.id and availability_status in ('AVAILABLE','LIMITED','WAITLIST'))
      and not exists(select from intake.units where property_id=x.id and details ? 'unit_status') then 'availability' end,
    case when n.management_company is null then 'management' end,
    case when n.guest_card_rules is null then 'guest card' end
  ],null) as missing,
  (s.checked is null or s.checked<now()-interval '30 days' or s.outdated or exists(
    select from intake.facts f where f.property_id=x.id and f.field in ('pricing_min','unit_status','unit_rent','availability_status','minimum_price')
    and f.observed<now()-interval '7 days')) stale
 from public.properties x left join public.property_locator_notes n on n.property_id=x.id
 left join lateral (select max(last_checked_at) filter(where verification_status='VERIFIED') verified,
   max(last_checked_at) checked,(array_agg(verification_status order by last_checked_at desc))[1]='OUTDATED' outdated
   from public.property_sources where property_id=x.id) s on true
 where not x.is_demo_seed
), market as (
 select *,100-10*cardinality(missing) completeness,
 (stale or verified is null or verified<now()-interval '14 days' or cardinality(missing)>0) outreach from base
), filtered as (
 select * from market where
  (coalesce(q->>'area','')='' or coalesce(nullif(to_jsonb(market)->>(q->>'group'),''),'Unassigned')=q->>'area')
  and (coalesce(q->>'provider','')='' or q->>'provider'=any(providers))
  and (coalesce(q->>'search','')='' or concat_ws(' ',name,address,city,zip,neighborhood) ilike '%'||left(q->>'search',100)||'%')
  and case q->>'issue' when 'stale' then stale when 'outreach' then outreach when 'incomplete' then completeness<100 else true end
), grouped as (
 select coalesce(nullif(to_jsonb(market)->>(case when q->>'group' in ('zip','neighborhood') then q->>'group' else 'city' end),''),'Unassigned') area,
 count(*) total, round(avg(completeness)) completeness from market group by 1
)
select jsonb_build_object(
 'total',(select count(*) from market),'demo',(select count(*) from public.properties where is_demo_seed),
 'stale',(select count(*) from market where stale),'outreach',(select count(*) from market where outreach),
 'completeness',(select round(avg(completeness)) from market),
 'areas',coalesce((select jsonb_agg(grouped order by total desc,area) from grouped),'[]'),
 'count',(select count(*) from filtered),
 'rows',coalesce((select jsonb_agg(a) from (select * from filtered order by stale desc,name,id limit 30 offset greatest(0,coalesce((q->>'offset')::int,0))) a),'[]'),
 'providers',(select jsonb_agg(a) from (select p.code,p.label,intake.allowed(p) enabled,(p.display_ok and p.expires_at is null) display_ok,p.match_ok,p.kind,p.scheduled,
   (select count(*) from intake.observations where provider=p.code) records,
   (select count(distinct property_id) from intake.identities where provider=p.code) communities,
   (select max(finished) from intake.runs where provider=p.code and status='success') last_success,
   (select status from intake.runs where provider=p.code order by started desc limit 1) last_status,
   p.window_start,p.window_end,p.allowance,p.already_used+(select count(*) from intake.runs where provider=p.code and api and started>=p.window_start and started<p.window_end) used
   from intake.providers p order by label) a),
 'runs',coalesce((select jsonb_agg(a) from (select id,provider,started,status,accepted,held,errors from intake.runs
  where coalesce(q->>'provider','')='' or provider=q->>'provider' order by started desc limit 20) a),'[]'),
 'duplicates',(select count(*) from intake.observations where state='duplicate'),
 'review',coalesce((select jsonb_agg(a) from (select id,provider,external_id,mapped->>'property_name' name,mapped->>'address' address,
   (select jsonb_agg(jsonb_build_object('id',x.id,'name',x.property_name,'address',x.address,'city',x.city))
   from public.properties x where x.id=any(o.candidates)) candidates
   from intake.observations o where state='duplicate' order by received limit 30) a),'[]'),
 'conflict_count',(select count(*) from intake.conflicts where resolved is null),
 'conflicts',coalesce((select jsonb_agg(a) from (select c.id,c.property_id,x.property_name as name,c.scope,c.field,c.current_val,c.proposed,o.provider
   from intake.conflicts c join intake.observations o on o.id=c.observation join public.properties x on x.id=c.property_id
   where c.resolved is null order by o.received limit 30) a),'[]')
)
$$;

-- One narrow, authenticated entry point. Rights are configured only by DB operators.
create function intake.dispatch(action text, payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,intake,public as $$
declare
 uid uuid:=auth.uid(); worker boolean:=current_setting('role',true)='service_role';
 admin boolean:=exists(select from intake.admins where user_id=uid);
 p intake.providers; r intake.runs; o intake.observations; item jsonb; d jsonb; seq int:=0;
 outcome text; oid uuid; pid uuid; problems jsonb:='[]'; accepted_count int:=0; held_count int:=0;
begin
 if action='access' then return to_jsonb(admin); end if;
 if action is null or (not admin and not (coalesce(worker,false) and action in ('reserve','finish','scheduled'))) then
   raise insufficient_privilege;
 end if;
 if action='report' then return intake.report(payload); end if;
 if action='detail' then
   pid:=(payload->>'id')::uuid;
   return jsonb_build_object('facts',coalesce((select jsonb_agg(a) from
    (select f.scope,f.field,f.val,f.confidence,f.observed,obs.provider,obs.external_id from intake.facts f join intake.observations obs on obs.id=f.observation
      where f.property_id=pid order by f.scope,f.field limit 300) a),'[]'),
    'history',coalesce((select jsonb_agg(a) from (select c.scope,c.field,c.old_val,c.new_val,c.changed,obs.provider
    from intake.changes c join intake.observations obs on obs.id=c.observation where c.property_id=pid order by changed desc limit 60) a),'[]'));
 end if;
 if action='scheduled' and worker then
    return coalesce((select jsonb_agg(code) from intake.providers a where scheduled and intake.allowed(a)),'[]');
 end if;
 if action='keep' then
   update intake.conflicts set resolved=clock_timestamp(),reviewer=uid where id=(payload->>'id')::uuid and resolved is null;
   if not found then raise exception 'Already resolved'; end if;
   return 'true';
 end if;
 if action='review' then
   perform pg_advisory_xact_lock(781442);
   select * into strict o from intake.observations where id=(payload->>'id')::uuid and state='duplicate' for update;
   if payload->>'choice'='reject' then outcome:='rejected';
   elsif payload->>'choice'='separate' then outcome:=intake.publish(o.id,null,true);
   else outcome:=intake.publish(o.id,(payload->>'choice')::uuid); end if;
   if outcome not in ('rejected','linked') then raise exception 'Review required'; end if;
   update intake.observations set state=outcome,reviewer=uid,reviewed=clock_timestamp() where id=o.id;
   return to_jsonb(outcome);
 end if;
 select * into strict p from intake.providers where code=payload->>'provider' for update;
 if not intake.allowed(p) then raise insufficient_privilege; end if;
 if action='config' then return jsonb_build_object('mapping',p.mapping,'kind',p.kind); end if;
 if action='reserve' and worker then
   if not p.scheduled or p.code='direct' or p.window_start is null or p.window_end is null or now()<p.window_start or now()>=p.window_end
     or (p.code='rentcast' and (p.window_end-p.window_start>interval '31 days'
       or p.already_used+(select count(*) from intake.runs where provider=p.code and api and started>now()-interval '31 days')>=50))
     or exists(select from intake.runs where provider=p.code and api and started>clock_timestamp()-make_interval(secs=>p.min_seconds))
     or p.already_used+(select count(*) from intake.runs where provider=p.code and api and started>=p.window_start)>=p.allowance
   then return 'null'; end if;
   update intake.runs set status='timeout',finished=now() where provider=p.code and status='running' and started<now()-interval '10 minutes';
   insert into intake.runs(provider,api) values(p.code,true) returning * into r;
   return jsonb_build_object('id',r.id,'mapping',p.mapping,'kind',p.kind);
 elsif action='finish' and worker then
   select * into strict r from intake.runs where id=(payload->>'id')::uuid and provider=p.code and api and status='running' for update;
 elsif action='import' and admin then
   insert into intake.runs(provider,actor) values(p.code,uid) returning * into r;
 else raise insufficient_privilege;
 end if;
 if jsonb_array_length(payload->'rows')>250 then raise exception 'Batch too large'; end if;
 perform pg_advisory_xact_lock(781442);
 for item in select * from jsonb_array_elements(payload->'rows') loop
   seq:=seq+1;
   begin
     if item ? 'error' then
       problems:=problems||jsonb_build_object('row',seq,'message',left(item->>'error',120));
       continue;
     end if;
     d:=jsonb_strip_nulls(item->'mapped');
     if jsonb_typeof(item->'original') is distinct from 'object' or (item->'original')::text ~* '"(password|secret|token|api[_-]?key|access_token|authorization|is_demo_seed|synthetic)"[[:space:]]*:' or
        nullif(trim(d->>'external_id'),'') is null or d ? 'is_demo_seed' or
        coalesce(d->>'property_name','') ~* '\[(demo|synthetic)' or
        (d->>'observed_at')::timestamptz>clock_timestamp()+interval '1 minute' then raise exception 'Invalid record'; end if;
     insert into intake.observations(run_id,provider,external_id,original,mapped,observed)
     values(r.id,p.code,d->>'external_id',item->'original',d,(d->>'observed_at')::timestamptz) returning id into oid;
     outcome:=intake.publish(oid);
     if outcome='linked' then accepted_count:=accepted_count+1; else held_count:=held_count+1; end if;
   exception when others then
     problems:=problems||jsonb_build_object('row',seq,'message','Invalid identity, range or constraint ('||sqlstate||')');
   end;
 end loop;
 if seq=0 then problems:='[{"row":0,"message":"Empty response"}]'; end if;
 update intake.runs set accepted=accepted_count,held=held_count,errors=problems,finished=clock_timestamp(),
   status=case when jsonb_array_length(problems)=0 then 'success' when accepted_count+held_count=0 then 'failed' else 'partial' end
   where id=r.id returning * into r;
 return to_jsonb(r)-'actor';
end $$;

create function public.provider_intake(action text, payload jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$ select intake.dispatch(action,payload) $$;
revoke all on all functions in schema intake from public,anon,authenticated;
revoke all on function public.provider_intake(text,jsonb) from public,anon,authenticated;
grant usage on schema intake to authenticated;
grant execute on function intake.key(text),intake.street(text),intake.dispatch(text,jsonb),public.provider_intake(text,jsonb) to authenticated;
do $$ begin
 if exists(select from pg_roles where rolname='service_role') then
   grant usage on schema intake to service_role;
   grant execute on function intake.dispatch(text,jsonb),public.provider_intake(text,jsonb),intake.key(text),intake.street(text) to service_role;
 end if;
end $$;
