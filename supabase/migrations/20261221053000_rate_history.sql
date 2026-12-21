create table public.rate_history (
  id uuid primary key default gen_random_uuid(),
  agent uuid not null default auth.uid() references auth.users(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  field text not null check (field in ('Send %','Escort %','Flat fee $','Payer')),
  amount text,
  source text not null check (source in ('Recording','Leasing call','Leasing email','Partner agreement','Other')),
  evidence text not null check (length(trim(evidence)) between 1 and 500),
  observed date not null check (isfinite(observed) and observed <= (now() at time zone 'America/Chicago')::date),
  verified boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  check (not verified or (amount is not null and source in ('Leasing call','Leasing email','Partner agreement'))),
  check (amount is null or case when field='Payer' then amount in ('Owner','Tenant')
    else amount ~ '^[0-9]{1,7}([.][0-9]{1,2})?$' end)
);
create index rate_history_lookup on public.rate_history(agent, property_id, observed desc, created_at desc);
alter table public.rate_history enable row level security;
revoke all on public.rate_history from public, anon, authenticated;
grant select, insert(property_id,field,amount,source,evidence,observed,verified) on public.rate_history to authenticated;
create policy own_rate_read on public.rate_history for select to authenticated using (agent=auth.uid());
create policy own_rate_write on public.rate_history for insert to authenticated
 with check (agent=auth.uid() and exists(select 1 from public.properties p where p.id=property_id));
