-- All mapped registrable domains are directly under .com. Parse only the
-- authority, then compare complete labels. Reject userinfo and malformed hosts.
create function intake.directory_source_tier(url text) returns text
language sql immutable strict set search_path='' as $$
  with parsed as (
    select regexp_match(lower(url),
      '^https?://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])*([a-z0-9-]+[.]com)[.]?(?::([0-9]{1,5}))?(?:[/?#]|$)') m
  )
  select case
    when m[2]::int > 65535 then null
    when m[1] in ('zrsapartments.com','cortland.com','knightvestresidential.com',
                  'simpsonpropertygroup.com','udr.com','willowbridgepc.com') then 'A'
    when m[1] in ('rpmliving.com','weidner.com','livebh.com','amli.com',
                  'camdenliving.com','gables.com','greystar.com','maac.com') then 'C'
  end from parsed
$$;

alter table intake.official_community_staging
  add column source_tier text check (source_tier in ('A','C')),
  add column expression_blocked boolean,
  add constraint directory_expression_rule check (source_tier is null or expression_blocked is true);

comment on column intake.official_community_staging.source_tier is
  'A = facts only. C = verify independently. Neither tier withholds facts or grants publication.';
comment on column intake.official_community_staging.expression_blocked is
  'Exclude copied descriptions, photos and floor plan artwork. NULL means unmapped.';

create function intake.classify_directory_source() returns trigger
language plpgsql set search_path='' as $$
begin
  new.source_tier := intake.directory_source_tier(new.source_url);
  new.expression_blocked := case when new.source_tier is not null then true end;
  return new;
end
$$;
create trigger classify_directory_source before insert or update of source_url, source_tier, expression_blocked
on intake.official_community_staging for each row execute function intake.classify_directory_source();
revoke all on function intake.classify_directory_source(), intake.directory_source_tier(text)
  from public, anon, authenticated;

-- apartment_directory already selects only name, street, city, zip and system
-- labels. Leave its release, evidence and provider permissions intact.
-- Project legacy comparison snapshots at read time without modifying originals.
create function private.directory_snapshot_facts(snapshot jsonb) returns jsonb
language sql immutable strict set search_path='' as $$
  select coalesce((select jsonb_object_agg(key,value) from jsonb_each(snapshot)
    where key in ('min_rent','max_rent','effective_verification_status','verification_date',
      'active_special','verified_fee_notes','fee_schedule','pet_policy','parking_information',
      'amenities','property_status')), '{}'::jsonb)
    || jsonb_build_object('floor_plans', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f->'id', 'floor_plan_name', concat(f->>'bedrooms',' bed / ',f->>'bathrooms',' bath'),
        'bedrooms', f->'bedrooms', 'bathrooms', f->'bathrooms', 'square_feet', f->'square_feet',
        'pricing_min', f->'pricing_min', 'pricing_max', f->'pricing_max',
        'availability_status', f->'availability_status') order by n)
      from jsonb_array_elements(case when jsonb_typeof(snapshot->'floor_plans')='array'
        then snapshot->'floor_plans' else '[]'::jsonb end) with ordinality as plans(f,n)
    ), '[]'::jsonb))
$$;
revoke all on function private.directory_snapshot_facts(jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_comparison_by_token(p_share_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_comp RECORD;
  v_agent JSONB;
  v_items JSONB;
BEGIN
  IF p_share_token IS NULL OR LENGTH(TRIM(p_share_token)) < 16 THEN
    RETURN NULL;
  END IF;

  SELECT c.id, c.agent_id, c.title, c.summary_note, c.share_token, c.status, c.created_at
  INTO v_comp
  FROM public.comparisons c
  WHERE c.share_token = TRIM(p_share_token)
    AND c.status = 'SHARED'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT to_jsonb(a) INTO v_agent
  FROM (
    SELECT
      p.full_name, p.email, p.phone, p.agent_slug, p.business_name,
      p.profile_image, p.bio, p.market_focus,
      p.trec_license_number, p.sponsoring_broker_name,
      p.iabs_url, p.consumer_protection_url
    FROM public.profiles p
    WHERE p.id = v_comp.agent_id
    LIMIT 1
  ) a;

  SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.display_order ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      cp.id,
      cp.comparison_id,
      cp.property_id,
      cp.display_order,
      cp.agent_notes,
      cp.pros,
      cp.cons,
      cp.estimated_monthly_note,
      cp.verified_move_in_fees_note,
      policy.expression_blocked,
      CASE WHEN policy.expression_blocked THEN private.directory_snapshot_facts(cp.shared_snapshot)
           ELSE cp.shared_snapshot END AS shared_snapshot,
      cp.renter_reaction,
      cp.renter_comment,
      cp.renter_reacted_at
    FROM public.comparison_properties cp
    JOIN public.properties p ON p.id = cp.property_id
    -- Older inventory imports predate directory_site_key. Only match those
    -- by the same complete identity used by intake.inventory.
    LEFT JOIN intake.official_community_staging s ON
      s.site_key = coalesce(p.directory_site_key, p.postal_code || ':' || intake.street(p.address))
      AND (p.directory_site_key IS NOT NULL OR
        (s.property_name=p.property_name AND s.address=p.address AND s.city=p.city AND s.state=p.state))
    -- Protect existing links during the interval before the staging backfill.
    CROSS JOIN LATERAL (SELECT coalesce(s.expression_blocked,
      intake.directory_source_tier(s.source_url) IS NOT NULL) AS expression_blocked) policy
    WHERE cp.comparison_id = v_comp.id
      AND private.directory_origin_visible(p.directory_site_key,p.property_name,p.address,p.city,p.state,p.postal_code)
    ORDER BY cp.display_order ASC
  ) i;

  RETURN jsonb_build_object(
    'id', v_comp.id,
    'title', v_comp.title,
    'summary_note', v_comp.summary_note,
    'share_token', v_comp.share_token,
    'status', v_comp.status,
    'created_at', v_comp.created_at,
    'agent', v_agent,
    'raw_items', v_items
  );
END;
$$;
