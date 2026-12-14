-- Keep the existing intake transaction (including deployment-specific preferences)
-- private. Only the validated entry point is callable through PostgREST.
alter table public.leads add column shortlist_names text[] not null default '{}';
alter function public.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) set schema intake;
revoke all on function intake.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.capture_public_concierge_lead(
  p_agent_slug TEXT,
  p_full_name TEXT,
  p_email TEXT,
  p_phone TEXT,
  p_consent_granted BOOLEAN,
  p_consent_text TEXT,
  p_criteria JSONB,
  p_brief_summary TEXT,
  p_transcript TEXT,
  p_matches JSONB,
  p_requested_tour_property_id UUID DEFAULT NULL,
  p_preferred_tour_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
set search_path = ''
as $$
declare
  picks jsonb := coalesce(p_criteria->'shortlist_ids','[]');
  ids uuid[];
  names text[];
  result jsonb;
begin
  if jsonb_typeof(picks) <> 'array' or jsonb_array_length(picks)>3 then
    raise exception 'Select up to three communities.';
  end if;
  select array(select x::uuid from jsonb_array_elements_text(picks) x) into ids;
  if cardinality(ids) <> (select count(distinct x) from unnest(ids) x) then
    raise exception 'Each selection must be unique.';
  end if;
  if (p_requested_tour_property_id is null) <> (p_preferred_tour_at is null)
    or not isfinite(p_preferred_tour_at) or
    (p_preferred_tour_at at time zone 'America/Chicago')::date < (now() at time zone 'America/Chicago')::date then
    raise exception 'Select a valid preferred tour date.';
  end if;

  if cardinality(ids)>0 or p_requested_tour_property_id is not null then
    perform pg_advisory_xact_lock(781442);
    if exists (
      select from unnest(array_remove(array_append(ids,p_requested_tour_property_id),null)) i(id)
      where not exists (select from jsonb_array_elements(p_matches) m where m->>'property_id'=i.id::text)
        or not exists (select from intake.current_checks c where c.property_id=i.id)
    ) then raise exception 'Inventory changed. Refresh your search or clear your selections.'; end if;
    select array_agg(p.property_name order by i.n) into names
    from unnest(ids) with ordinality i(id,n) join public.properties p on p.id=i.id;
  end if;

  result := intake.capture_public_concierge_lead($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12);
  if cardinality(ids)>0 then
    update public.leads set shortlist_names=names where id=(result->>'leadId')::uuid;
    if not found then raise exception 'Could not save selections.'; end if;
  end if;
  -- A requested date is a preference. Only a confirmed tour should advance the pipeline.
  if p_requested_tour_property_id is not null then
    update public.clients set status='New Lead' where id=(result->>'clientId')::uuid and status='Tour Scheduled';
  end if;
  return result;
end;
$$;
revoke all on function public.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) from public;
grant execute on function public.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) to anon,authenticated;
