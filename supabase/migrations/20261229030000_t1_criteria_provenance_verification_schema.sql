-- =============================================================================
-- Migration T1: Criteria Schema, Single JSONB Provenance, Property Verification
-- Fields, and Soft Budget Support
--
-- Scope constraints:
-- - Does NOT alter RLS policies, grants, auth, or verification_status enum.
-- - Keeps existing free-text move_in_date column intact and unrenamed.
-- - Keeps properties.last_verified_at intact.
-- - Stores per-field provenance (source_span, confidence, method) in ONE jsonb
--   column keyed by field name on public.renter_preferences.
-- =============================================================================

CREATE TYPE public.pets_required AS ENUM (
  'none',
  'dog',
  'cat',
  'other',
  'unknown'
);

CREATE TYPE public.verification_source AS ENUM (
  'leasing_office',
  'mls',
  'website',
  'manual'
);

-- 1. Criteria columns + single JSONB provenance column on renter_preferences
ALTER TABLE public.renter_preferences
  ADD COLUMN budget_soft NUMERIC CHECK (budget_soft IS NULL OR budget_soft >= 0),
  ADD COLUMN move_in_month INTEGER CHECK (move_in_month IS NULL OR move_in_month BETWEEN 1 AND 12),
  ADD COLUMN move_in_year INTEGER CHECK (move_in_year IS NULL OR move_in_year BETWEEN 1900 AND 2100),
  ADD COLUMN move_in_flexible BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN pets_required public.pets_required NOT NULL DEFAULT 'unknown',
  ADD COLUMN parking_required BOOLEAN,
  ADD COLUMN field_provenance JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(field_provenance) = 'object');

-- Backfill move_in_year from free-text move_in_date where parseable.
-- Existing rows receive pets_required = 'unknown' via NOT NULL DEFAULT above.
UPDATE public.renter_preferences
SET move_in_year = (
  regexp_match(move_in_date, '(?:^|[^0-9])(20[0-9]{2})(?:$|[^0-9])')
)[1]::INTEGER
WHERE move_in_year IS NULL
  AND move_in_date IS NOT NULL
  AND move_in_date ~ '(?:^|[^0-9])20[0-9]{2}(?:$|[^0-9])';

-- 2. Verification & fee schedule columns on properties
ALTER TABLE public.properties
  ADD COLUMN verification_source public.verification_source,
  ADD COLUMN verified_at TIMESTAMPTZ,
  ADD COLUMN fee_schedule JSONB
    CHECK (fee_schedule IS NULL OR jsonb_typeof(fee_schedule) = 'object');

-- 3. Persist the new renter_preferences fields during public concierge lead capture.
-- CREATE OR REPLACE preserves the exact signature, SECURITY DEFINER boundary,
-- and existing function ACLs without touching intake.capture_public_concierge_lead
-- or issuing any GRANT/REVOKE statements.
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
  where client_id = (result->>'clientId')::uuid;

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
