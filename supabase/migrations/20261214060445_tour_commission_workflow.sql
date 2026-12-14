-- Only an actual confirmed appointment reserves the locator's start time.
create unique index tours_confirmed_slot on public.tours(agent_id,scheduled_at)
  where status='CONFIRMED';

alter table public.commissions add column tour_id uuid references public.tours(id) on delete set null;
create unique index commissions_one_per_tour on public.commissions(tour_id) where tour_id is not null;
create unique index commissions_invoice_per_agent on public.commissions(agent_id,invoice_number)
  where invoice_number is not null;

-- Invoker rights retain client and tour RLS, including for direct table writes.
create function private.check_commission_origin() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if exists (select from public.properties where id=new.property_id and is_demo_seed) then
    raise exception 'Demo properties cannot earn commissions.';
  end if;
  if new.client_id is not null and not exists (
    select from public.clients c where c.id=new.client_id and c.agent_id=new.agent_id
  ) then raise exception 'Client unavailable.'; end if;
  if new.tour_id is not null and not exists (
    select from public.tours t where t.id=new.tour_id and t.agent_id=new.agent_id
      and t.client_id=new.client_id and t.property_id=new.property_id and t.status='COMPLETED'
    for update
  ) then raise exception 'Choose a completed tour for this client and property.'; end if;
  return new;
end;
$$;
create trigger commission_origin before insert or update of tour_id,client_id,property_id,agent_id
 on public.commissions for each row execute function private.check_commission_origin();

create function private.sync_tour_stage() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.status in ('CONFIRMED','COMPLETED') and exists (
    select from public.properties where id=new.property_id and is_demo_seed
  ) then raise exception 'Demo properties cannot be booked.'; end if;
  if tg_op='UPDATE' and old.status='COMPLETED' and new.status<>'COMPLETED'
    and exists (select from public.commissions where tour_id=new.id) then
    raise exception 'This completed tour is linked to a commission.';
  end if;
  if tg_op='UPDATE' and old.status='REQUESTED' and new.status='COMPLETED' then
    raise exception 'Confirm a time before completing a tour.';
  end if;
  if new.status='CONFIRMED' then
    update public.clients set status='Tour Scheduled'
     where id=new.client_id and agent_id=new.agent_id
       and status in ('New Lead','Contacted','Searching','Shortlist Sent');
  elsif tg_op='UPDATE' and old.status='CONFIRMED' then
    update public.clients set status='Searching'
     where id=new.client_id and agent_id=new.agent_id and status='Tour Scheduled'
       and not exists (select from public.tours where client_id=new.client_id and status='CONFIRMED');
  end if;
  return new;
end;
$$;
create trigger tour_stage after insert or update of status,property_id on public.tours
 for each row execute function private.sync_tour_stage();
revoke all on function private.sync_tour_stage(),private.check_commission_origin() from public,anon,authenticated;
