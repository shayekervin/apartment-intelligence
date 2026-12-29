create or replace function private.sync_tour_stage() returns trigger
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
  elsif tg_op='UPDATE' and old.status='CONFIRMED' and new.status in ('CANCELLED','REQUESTED') then
    update public.clients set status='Searching'
     where id=new.client_id and agent_id=new.agent_id and status='Tour Scheduled'
       and not exists (select from public.tours where client_id=new.client_id and status='CONFIRMED');
  end if;
  return new;
end;
$$;
