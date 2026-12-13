-- No credentials, payloads or provider activation. Operator creates a short-lived
-- ticket with a SHA-256 digest only after independently verifying the account.
create table intake.rentcast_probe (
  singleton boolean primary key default true check (singleton),
  digest bytea not null check (octet_length(digest) = 32),
  valid_until timestamptz not null,
  verified_start timestamptz not null,
  verified_end timestamptz not null,
  external_used int not null check (external_used between 0 and 44),
  run_id uuid unique references intake.runs,
  summary jsonb
);
alter table intake.rentcast_probe enable row level security;
revoke all on intake.rentcast_probe from public, anon, authenticated;

create function intake.rentcast_once(ticket text, operation text, result_summary jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  t intake.rentcast_probe;
  p intake.providers;
  stamp timestamptz;
  rid uuid;
  used bigint;
begin
  if current_setting('role',true) is distinct from 'service_role'
     or ticket is null or length(ticket) <> 64 then return false; end if;
  select * into t from intake.rentcast_probe
   where singleton and digest = sha256(convert_to(ticket,'UTF8')) for update;
  if not found then return false; end if;
  if operation = 'finish' and t.run_id is not null and t.summary is null then
    if result_summary is null or jsonb_typeof(result_summary) <> 'object'
       or result_summary - array['status','count','fields','outcome'] <> '{}'
       or pg_column_size(result_summary)>12000 then return false; end if;
    update intake.runs set status=case when result_summary->>'outcome'='ok'
      then 'probe_complete' else 'probe_failed' end, finished=clock_timestamp()
      where id=t.run_id and status='probe_reserved';
    if not found then return false; end if;
    update intake.rentcast_probe set summary=result_summary where singleton;
    return true;
  end if;
  if t.run_id is not null then return false; end if;
  select * into strict p from intake.providers where code='rentcast' for update;
  stamp:=clock_timestamp();
  if t.valid_until<=stamp or t.valid_until>stamp+interval '15 minutes'
     or p.scheduled or p.allowance<>45 or p.already_used<>t.external_used
     or p.window_start is distinct from t.verified_start
     or p.window_end is distinct from t.verified_end
     or stamp < t.verified_start or stamp+interval '30 seconds'>=t.verified_end
     or t.verified_end-t.verified_start > interval '31 days 1 hour'
     or (p.expires_at is not null and p.expires_at<=stamp)
     then return false; end if;
  select count(*) into used from intake.runs where provider='rentcast'
     and api and started>=least(p.window_start,stamp-interval '31 days');
  if used+p.already_used>=p.allowance or exists(
    select from intake.runs where provider='rentcast' and api and
      (status in ('running','probe_reserved','probe_complete','probe_failed')
       or started>stamp-make_interval(secs=>p.min_seconds))
  ) then return false; end if;
  if operation='check' then return true; end if;
  if operation='reserve' then
    insert into intake.runs(provider,api,status,started)
    values('rentcast',true,'probe_reserved',stamp) returning id into rid;
    update intake.rentcast_probe set run_id=rid where singleton;
    return true;
  end if;
  return false;
end $$;

create function public.rentcast_once(ticket text, operation text, result_summary jsonb default null)
returns boolean language sql security invoker set search_path='' as $$
  select intake.rentcast_once(ticket,operation,result_summary)
$$;
revoke all on function intake.rentcast_once(text,text,jsonb),public.rentcast_once(text,text,jsonb)
from public,anon,authenticated;
do $$ begin
 if exists(select from pg_roles where rolname='service_role') then
   grant execute on function intake.rentcast_once(text,text,jsonb),public.rentcast_once(text,text,jsonb) to service_role;
 end if;
end $$;
