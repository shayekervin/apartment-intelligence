-- =============================================================================
-- Migration: Add nullable public.leads.search_id FK -> public.searches(id)
--
-- Scope constraints:
-- - Adds nullable public.leads.search_id referencing public.searches(id)
--   ON DELETE SET NULL plus a partial index for non-null lookups.
-- - Backfills only strictly unambiguous 1:1 RENTER_CONCIERGE matches sharing
--   agent_id, client_id, exact created_at, and 'Concierge Intake%' search_name.
--   Ambiguous rows remain NULL.
-- - Updates public.capture_public_concierge_lead ONLY to persist
--   leads.search_id for newly captured concierge leads. Keeps the exact
--   signature, SECURITY DEFINER, set search_path = '', and issues ZERO
--   GRANT/REVOKE statements.
-- - IMPORTANT: Any later migration that re-creates
--   public.capture_public_concierge_lead MUST preserve the leads.search_id
--   update below.
-- - Does NOT alter RLS policies, auth, grants, or any other table.
-- =============================================================================

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS search_id UUID REFERENCES public.searches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leads_search_id
  ON public.leads(search_id)
  WHERE search_id IS NOT NULL;

WITH candidate_matches AS (
  SELECT l.id AS lead_id, s.id AS search_id
  FROM public.leads l
  JOIN public.searches s
    ON s.agent_id = l.agent_id
   AND s.client_id = l.client_id
   AND s.created_at = l.created_at
   AND s.search_name LIKE 'Concierge Intake%'
  WHERE l.search_id IS NULL
    AND l.source = 'RENTER_CONCIERGE'
    AND NOT EXISTS (
      SELECT 1 FROM public.leads l2 WHERE l2.search_id = s.id
    )
),
unambiguous_matches AS (
  SELECT lead_id, search_id
  FROM (
    SELECT
      lead_id,
      search_id,
      COUNT(*) OVER (PARTITION BY lead_id) AS searches_for_lead,
      COUNT(*) OVER (PARTITION BY search_id) AS leads_for_search
    FROM candidate_matches
  ) counted
  WHERE searches_for_lead = 1
    AND leads_for_search = 1
)
UPDATE public.leads l
SET search_id = u.search_id
FROM unambiguous_matches u
WHERE l.id = u.lead_id
  AND l.search_id IS NULL;

-- Preserve the leads.search_id update below if a later migration re-creates
-- public.capture_public_concierge_lead.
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
  v_client_id uuid;
  v_agent_id uuid;
  v_client_label text := trim(p_full_name);
  v_unverified_property_name text;
  v_picked_property_name text;
  v_task_title text;
  v_task_description text;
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
  v_client_id := (result->>'clientId')::uuid;

  -- Preserve this search_id linkage if a later migration re-creates capture_public_concierge_lead.
  if (result->>'searchId') is not null then
    update public.leads
    set search_id = (result->>'searchId')::uuid
    where id = (result->>'leadId')::uuid;
  end if;

  if jsonb_typeof(p_matches) = 'array' then
    update public.matches m
    set
      match_rationale = case
        when jsonb_typeof(pm->'match_rationale') = 'object'
          then pm->'match_rationale'
        else m.match_rationale
      end,
      match_rank = case
        when (pm->>'match_rank') ~ '^[0-9]+$'
          and (pm->>'match_rank')::integer >= 1
          then (pm->>'match_rank')::integer
        else m.match_rank
      end,
      reason_chips = case
        when jsonb_typeof(pm->'reason_chips') = 'array'
          then pm->'reason_chips'
        else m.reason_chips
      end
    from jsonb_array_elements(p_matches) pm
    where m.search_id = (result->>'searchId')::uuid
      and m.property_id::text = pm->>'property_id'
      and (
        jsonb_typeof(pm->'match_rationale') = 'object'
        or ((pm->>'match_rank') ~ '^[0-9]+$' and (pm->>'match_rank')::integer >= 1)
        or jsonb_typeof(pm->'reason_chips') = 'array'
      );
  end if;

  update public.renter_preferences
  set
    budget_soft = case
      when jsonb_typeof(p_criteria->'budget_soft') = 'number'
        then case when (p_criteria->>'budget_soft')::numeric >= 0
          then (p_criteria->>'budget_soft')::numeric
          else null
        end
      when jsonb_typeof(p_criteria->'budget_soft') = 'string'
        then case when (p_criteria->>'budget_soft') ~ '^[0-9]+(\.[0-9]+)?$'
          then (p_criteria->>'budget_soft')::numeric
          else null
        end
      else null
    end,
    move_in_month = case
      when jsonb_typeof(p_criteria->'move_in_month') in ('number', 'string')
        then case when (p_criteria->>'move_in_month') ~ '^[0-9]{1,2}$'
          then case when (p_criteria->>'move_in_month')::integer between 1 and 12
            then (p_criteria->>'move_in_month')::integer
            else null
          end
          else null
        end
      else null
    end,
    move_in_year = case
      when jsonb_typeof(p_criteria->'move_in_year') in ('number', 'string')
        then case when (p_criteria->>'move_in_year') ~ '^[0-9]{4}$'
          then case when (p_criteria->>'move_in_year')::integer between 1900 and 2100
            then (p_criteria->>'move_in_year')::integer
            else null
          end
          else null
        end
      else null
    end,
    move_in_flexible = case
      when jsonb_typeof(p_criteria->'move_in_flexible') = 'boolean'
        then (p_criteria->>'move_in_flexible')::boolean
      else false
    end,
    pets_required = case
      when (p_criteria->>'pets_required') in ('none', 'dog', 'cat', 'other', 'unknown')
        then (p_criteria->>'pets_required')::public.pets_required
      else 'unknown'::public.pets_required
    end,
    parking_required = case
      when jsonb_typeof(p_criteria->'parking_required') = 'boolean'
        then (p_criteria->>'parking_required')::boolean
      else null
    end,
    field_provenance = case
      when jsonb_typeof(p_criteria->'field_provenance') = 'object'
        then p_criteria->'field_provenance'
      else '{}'::jsonb
    end
  where client_id = v_client_id;

  if cardinality(ids)>0 then
    update public.leads set shortlist_names=names where id=(result->>'leadId')::uuid;
    if not found then raise exception 'Could not save selections.'; end if;
  end if;
  -- A requested date is a preference. Only a confirmed tour should advance the pipeline.
  if p_requested_tour_property_id is not null then
    update public.clients set status='New Lead' where id=v_client_id and status='Tour Scheduled';
  end if;

  -- T8 rule-table auto task:
  -- 1. unverified_rate -> Confirm rate
  -- 2. renter_picked   -> Book tour
  -- 3. initial_follow_up -> Follow up
  if jsonb_typeof(p_matches) = 'array' then
    select p.property_name
    into v_unverified_property_name
    from jsonb_array_elements(p_matches) with ordinality as elem(pm, ord)
    join public.properties p on p.id::text = pm->>'property_id'
    where coalesce(pm->>'verification_status', 'NEEDS_CONFIRMATION') <> 'VERIFIED'
    order by elem.ord asc
    limit 1;
  end if;

  if v_unverified_property_name is not null then
    v_task_title := left('Confirm rate: ' || v_unverified_property_name || ' (' || v_client_label || ')', 200);
    v_task_description := 'Rule unverified_rate: confirm current rate for ' || v_unverified_property_name || ' with leasing before quoting.';
  elsif cardinality(ids) > 0 then
    v_picked_property_name := names[1];
    v_task_title := left('Book tour: ' || v_picked_property_name || ' for ' || v_client_label, 200);
    v_task_description := 'Rule renter_picked: schedule tour at ' || v_picked_property_name || ' for ' || v_client_label || '.';
  elsif p_requested_tour_property_id is not null then
    select p.property_name
    into v_picked_property_name
    from public.properties p
    where p.id = p_requested_tour_property_id
    limit 1;
    v_picked_property_name := coalesce(v_picked_property_name, 'requested property');
    v_task_title := left('Book tour: ' || v_picked_property_name || ' for ' || v_client_label, 200);
    v_task_description := 'Rule renter_picked: schedule tour at ' || v_picked_property_name || ' for ' || v_client_label || '.';
  else
    v_task_title := left('Follow up with ' || v_client_label, 200);
    v_task_description := 'Rule initial_follow_up: initial locator outreach for new lead ' || v_client_label || '.';
  end if;

  update public.tasks
  set title = v_task_title,
      description = v_task_description
  where client_id = v_client_id
    and status = 'PENDING';

  if not found then
    select agent_id into v_agent_id from public.leads where id = (result->>'leadId')::uuid limit 1;
    if v_agent_id is not null then
      insert into public.tasks (agent_id, client_id, title, description, due_date, status)
      values (v_agent_id, v_client_id, v_task_title, v_task_description, now() + interval '1 day', 'PENDING');
    end if;
  end if;

  return result;
end;
$$;
