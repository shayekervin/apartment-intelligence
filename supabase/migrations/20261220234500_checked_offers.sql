-- The existing check owns the whole batch. A renewal replaces, never merges,
-- prior unit quotes. No new columns on floor_plans (its snapshot is signed off).
alter table intake.plan_checks
  add column offers jsonb not null default '[]',
  add column methods text[] not null default '{}';

create or replace function public.inventory_review(q jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; batch jsonb := coalesce(q->'offers','[]');
  methods_input text[]; item jsonb; normalized jsonb:='[]'; low numeric;
begin
  -- intake.inventory enforces the admin, identity and authorization checks.
  result := intake.inventory(q);
  if q->>'op' <> 'verify' then return result; end if;
  methods_input := array(select jsonb_array_elements_text(coalesce(q->'methods','[]')));
  if not methods_input <@ array['SEND','ESCORT'] or jsonb_array_length(batch)>50 then
    raise exception 'Invalid referral methods or quote count';
  end if;
  for item in select value from jsonb_array_elements(batch) loop
    if jsonb_typeof(item->'rent') is distinct from 'number'
      or (item->>'rent')::numeric not between 1 and 50000
      or (item->>'rent')::numeric <> (item->>'rent')::int
      or (item->>'fees')::numeric not between 0 and 50000
      or round((item->>'fees')::numeric,2) <> (item->>'fees')::numeric
      or (item->>'months')::int not between 1 and 120
      or length(item->>'unit')>40
      or (item->>'ready') !~ '^\d{4}-\d{2}-\d{2}$'
      or not isfinite((item->>'ready')::date)
    then raise exception 'Invalid unit offer'; end if;
    low := least(low,(item->>'rent')::numeric);
    normalized := normalized || jsonb_build_array(jsonb_build_object(
      'unit',nullif(trim(item->>'unit'),''),'rent',(item->>'rent')::int,
      'fees',(item->>'fees')::numeric,'months',(item->>'months')::int,
      'ready',(item->>'ready')::date));
  end loop;
  if low <> (q->>'rent')::int then raise exception 'Check minimum rent'; end if;
  update intake.plan_checks set offers=normalized, methods=methods_input
  where site_key=q->>'site' and actor=auth.uid() and checked=now()
    and source_id in (select id from public.property_sources where property_id=(result->>'property')::uuid)
    and intake.key(snapshot->>'floor_plan_name')=intake.key(q->>'layout');
  if not found then raise exception 'No checked plan'; end if;
  return result;
end $$;
revoke all on function public.inventory_review(jsonb) from public,anon;
grant execute on function public.inventory_review(jsonb) to authenticated;

-- The latest community review controls methods, even if older layouts remain.
create view intake.checked_offers with (security_invoker=true) as
select c.property_id,c.plan_id,c.checked,t.offers,
  least(a.valid_until,c.checked+interval '7 days') as valid_until,
  (select r.methods from intake.plan_checks r where r.site_key=c.site_key
    and r.authorized_at=a.verified_at order by r.checked desc,r.id limit 1) as methods
from intake.current_checks c
join intake.directory_leasing_authorizations a using(site_key)
join intake.plan_checks t on t.plan_id=c.plan_id and t.checked=c.checked;
revoke all on intake.checked_offers from public,anon,authenticated;

create function public.checked_offer_data(ids uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(c.plan_id,jsonb_build_object('offers',coalesce(o.offers,'[]'),
    'checked_at',c.checked,'valid_until',o.valid_until,'approved',true,
    'referral_methods',case when auth.uid() is not null then coalesce(o.methods,'{}') else '{}'::text[] end)), '{}')
  from intake.current_checks c left join intake.checked_offers o using(plan_id,property_id) where c.property_id=any(ids)
$$;
revoke all on function public.checked_offer_data(uuid[]) from public;
grant execute on function public.checked_offer_data(uuid[]) to anon,authenticated;

-- Legacy internal appointments and unassigned tour requests confer no referral.
alter table public.tours add column referral_method text check (referral_method in ('SEND','ESCORT'));
create function private.check_tour_referral() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.referral_method is not null and (new.status in ('REQUESTED','CONFIRMED') or tg_op='INSERT' or new.referral_method is distinct from old.referral_method or new.property_id is distinct from old.property_id) then
    perform pg_advisory_xact_lock(781442);
    if not exists (select from intake.checked_offers o where o.property_id=new.property_id
      and new.referral_method=any(o.methods)) then
      raise exception 'This referral method is not currently approved.';
    end if;
  end if;
  return new;
end $$;
create trigger verify_referral before insert or update of property_id, referral_method,status,scheduled_at
on public.tours for each row execute function private.check_tour_referral();

-- Reject the entire public report if any property loses approval. Partial
-- filtering would leave the removed property in the saved report summary.
alter function public.get_public_comparison_by_token(text) set schema intake;
revoke all on function intake.get_public_comparison_by_token(text) from public,anon,authenticated;
create function public.get_public_comparison_by_token(p_share_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare data jsonb := intake.get_public_comparison_by_token(p_share_token);
begin
  if data is null or jsonb_array_length(data->'raw_items')=0 or exists (
    select from jsonb_array_elements(data->'raw_items') item
    where not exists (select from intake.current_checks c where c.property_id=(item->>'property_id')::uuid)
  ) then return null; end if;
  return data;
end $$;
revoke all on function public.get_public_comparison_by_token(text) from public;
grant execute on function public.get_public_comparison_by_token(text) to anon,authenticated;
