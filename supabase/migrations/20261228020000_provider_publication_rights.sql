-- Provider promotion must not bypass the new field permissions merely because
-- the older provider-level flags authorize broad processing. This additive
-- migration leaves independent, explicitly reviewed directory releases alone.
-- No production/provider permissions are inferred or seeded.
create function intake.publication_groups(d jsonb) returns table(field_group text)
language sql immutable set search_path='' as $$
 select 'identity' union all
 select 'property' where d ?| array['neighborhood','latitude','longitude','website_url','phone','description','pet_policy','parking_information','amenities'] union all
 select 'locator' where d ?| array['management_company','send_commission_pct','escort_commission_pct','flat_bonus_amount','min_lease_months','income_requirement_multiplier','guest_card_rules','min_credit_score','broken_lease_conditions','eviction_conditions','background_conditions','restricted_dog_breeds','accepts_broken_leases','accepts_evictions','accepts_criminal_background','accepts_co_signers'] union all
 select 'layout' where d ? 'floor_plan_name' union all
 select 'unit' where d ? 'unit_number' union all
 select 'pricing' where d ?| array['minimum_price','maximum_price','special_offer','fee_notes']
$$;
create function intake.permanent_publication_right(provider_code text, field_group text) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from public.source_rights r where r.source=provider_code and r.field_group=$2
   and r.expires_at is null and r.can_store and r.can_locator_view
   and (r.field_group in ('locator','unit') or (r.can_renter_display and r.can_ai_match)))
$$;
revoke all on function intake.publication_groups(jsonb),intake.permanent_publication_right(text,text) from public,anon,authenticated;

create or replace function intake.publish(oid uuid, chosen uuid default null, separate boolean default false)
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
 -- The legacy shared tables expose whole rows, so only permanent, explicit
 -- permission for every affected use may enter them. Leave anything else held.
 if exists(select 1 from intake.publication_groups(d) g
   where not intake.permanent_publication_right(p.code,g.field_group)) then
   return 'held';
 end if;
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

create or replace function intake.dispatch(action text, payload jsonb) returns jsonb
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
     -- Original payload and each mapped group must be explicitly licensed for
     -- storage. A display/match grant alone is not permission to retain data.
     if not public.can_read(p.code,'raw_record','store') or exists (
       select 1 from intake.publication_groups(d) g
       where not public.can_read(p.code,g.field_group,'store')
     ) then raise insufficient_privilege; end if;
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

-- Shared rows contain denormalized copies. Fail closed at read time if any
-- provider fact or historical published change in that row loses permission.
-- This is intentionally coarse (hide the row, never silently expose a field).
-- Private locator fields and system-only unit fields are evaluated separately.
create function private.provider_shared_use_allowed(pid uuid, use_case text, locator_only boolean default false)
returns boolean language sql stable security definer set search_path='' as $$
 select use_case in ('locator_view','renter_display','ai_match')
   and not exists (
     select 1 from (
       select f.scope,f.observation from intake.facts f where f.property_id=pid
       union
       select c.scope,c.observation from intake.changes c where c.property_id=pid and c.observation is not null
     ) f
     left join intake.observations o on o.id=f.observation
     left join intake.providers p on p.code=o.provider
     where (case when locator_only then split_part(f.scope,':',1)='locator'
                 else split_part(f.scope,':',1) not in ('locator','unit') end)
       and not coalesce(o.state='linked' and o.property_id=pid
         and p.enabled and p.process_ok and p.store_ok and p.permanent_ok
         and nullif(trim(p.evidence),'') is not null
         and (p.expires_at is null or p.expires_at>statement_timestamp())
         and (case when use_case='ai_match' then p.match_ok else p.display_ok end)
         and public.can_read(o.provider,split_part(f.scope,':',1),'store')
         and public.can_read(o.provider,split_part(f.scope,':',1),use_case),false)
   )
$$;
revoke all on function private.provider_shared_use_allowed(uuid,text,boolean) from public,anon,authenticated;
grant execute on function private.provider_shared_use_allowed(uuid,text,boolean) to anon,authenticated;

-- Restrictive policies AND the original tenant/catalog policies. Empty legacy
-- provenance does not grant any provider data; independent directory and
-- explicitly verified leasing-office records are a separate authorization path.
create policy properties_provider_rights on public.properties as restrictive for select to anon,authenticated
 using (private.provider_shared_use_allowed(id,case when (select auth.uid()) is null then 'renter_display' else 'locator_view' end,false));
create policy floor_plans_provider_rights on public.floor_plans as restrictive for select to anon,authenticated
 using (private.provider_shared_use_allowed(property_id,case when (select auth.uid()) is null then 'renter_display' else 'locator_view' end,false));
create policy property_pricing_provider_rights on public.property_pricing as restrictive for select to anon,authenticated
 using (private.provider_shared_use_allowed(property_id,case when (select auth.uid()) is null then 'renter_display' else 'locator_view' end,false));
create policy property_sources_provider_rights on public.property_sources as restrictive for select to anon,authenticated
 using (private.provider_shared_use_allowed(property_id,case when (select auth.uid()) is null then 'renter_display' else 'locator_view' end,false));
create policy locator_notes_provider_rights on public.property_locator_notes as restrictive for select to authenticated
 using (private.provider_shared_use_allowed(property_id,'locator_view',false)
   and private.provider_shared_use_allowed(property_id,'locator_view',true));

create or replace view intake.current_checks with (security_invoker=true) as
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
