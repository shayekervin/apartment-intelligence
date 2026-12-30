-- Identity-only catalog import. No pricing, plans, unit inventory or leasing authorization.
-- Public directory eligibility remains the live authority for the mirrored identities.
ALTER TABLE public.properties
  ADD COLUMN directory_site_key text UNIQUE REFERENCES intake.official_community_staging(site_key) ON DELETE RESTRICT,
  ADD COLUMN catalog_research_only boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT research_requires_directory_identity CHECK (NOT catalog_research_only OR directory_site_key IS NOT NULL);

CREATE FUNCTION private.directory_origin_visible(site text, n text, street text, city text, state text, zip text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT $1 IS NULL OR EXISTS (
    SELECT 1 FROM intake.independent_directory_eligible e
      WHERE e.site_key=$1 AND e.name=$2 AND e.street=$3 AND e.city=$4
        AND $5='TX' AND e.zip=$6
  )
$$;
REVOKE ALL ON FUNCTION private.directory_origin_visible(text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.directory_origin_visible(text,text,text,text,text,text) TO anon, authenticated;
CREATE POLICY properties_directory_origin ON public.properties AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (private.directory_origin_visible(directory_site_key, property_name, address, city, state, postal_code));

-- Derived related rows cannot outlive the directory authorization either.
CREATE FUNCTION private.directory_related_visible(pid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (SELECT 1 FROM public.properties p WHERE p.id=pid AND
   private.directory_origin_visible(p.directory_site_key,p.property_name,p.address,p.city,p.state,p.postal_code))
$$;
REVOKE ALL ON FUNCTION private.directory_related_visible(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.directory_related_visible(uuid) TO anon, authenticated;
CREATE POLICY floor_plans_directory_origin ON public.floor_plans AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (private.directory_related_visible(property_id));
CREATE POLICY property_sources_directory_origin ON public.property_sources AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (private.directory_related_visible(property_id));
CREATE POLICY property_pricing_directory_origin ON public.property_pricing AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (private.directory_related_visible(property_id));
CREATE POLICY locator_notes_directory_origin ON public.property_locator_notes AS RESTRICTIVE FOR SELECT TO authenticated
  USING (private.directory_related_visible(property_id));

-- Preserve the complete, previously deployed checked-plan predicate and add a
-- research-only exclusion. This intentionally does not activate matching.
CREATE OR REPLACE VIEW intake.current_checks WITH (security_invoker=true) AS
select f.property_id,f.id plan_id,c.site_key,c.checked
from (select distinct on(plan_id) * from intake.plan_checks order by plan_id,checked desc) c
join intake.independent_directory_eligible e on e.site_key=c.site_key and e.classification='verified_leasing_partner'
join intake.directory_leasing_authorizations a on a.site_key=c.site_key and a.verified_at=c.authorized_at
join public.floor_plans f on f.id=c.plan_id and to_jsonb(f)=c.snapshot
join public.properties p on p.id=f.property_id and not p.is_demo_seed and not p.catalog_research_only and p.property_status in ('ACTIVE','LEASE_UP')
join public.property_sources s on s.id=c.source_id and s.property_id=p.id
where p.property_name=e.name and p.address=e.street and p.city=e.city and p.state='TX' and p.postal_code=e.zip
 and s.verification_status='VERIFIED' and s.last_checked_at=c.checked
 and f.availability_status='AVAILABLE' and f.pricing_min>0
 and c.checked between statement_timestamp()-interval '7 days' and statement_timestamp()
 and private.provider_shared_use_allowed(p.id,'renter_display',false)
 and private.provider_shared_use_allowed(p.id,'ai_match',false);

-- Fail closed on direct API/SQL writes, including bypassing the dashboard picker.
CREATE FUNCTION private.reject_research_match_or_tour() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.properties p WHERE p.id=NEW.property_id AND p.catalog_research_only) THEN
    RAISE EXCEPTION 'Research-only community: verify leasing details before matching, comparing or scheduling a tour' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.reject_research_match_or_tour() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER research_only_matches_guard BEFORE INSERT OR UPDATE OF property_id ON public.matches
  FOR EACH ROW EXECUTE FUNCTION private.reject_research_match_or_tour();
CREATE TRIGGER research_only_tours_guard BEFORE INSERT OR UPDATE OF property_id,status ON public.tours
  FOR EACH ROW EXECUTE FUNCTION private.reject_research_match_or_tour();
-- Comparisons have a token-gated public snapshot. Do not let a research copy
-- become an independently persisted public card before promotion.
CREATE TRIGGER research_only_comparison_guard BEFORE INSERT OR UPDATE OF property_id ON public.comparison_properties
  FOR EACH ROW EXECUTE FUNCTION private.reject_research_match_or_tour();

-- Trusted system import only. An explicitly reviewed list of Dallas site keys
-- is supplied at execution; no actual properties are hardcoded in this file.
CREATE FUNCTION intake.import_directory_identities(keys text[]) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  k text;
  e intake.independent_directory_eligible;
  parts jsonb;
  existing public.properties;
  pid uuid;
  snapshot jsonb;
  observed date;
  imported jsonb := '[]'::jsonb;
  retained jsonb := '[]'::jsonb;
BEGIN
  IF keys IS NULL OR cardinality(keys) NOT BETWEEN 1 AND 100 OR
     EXISTS (SELECT 1 FROM unnest(keys) AS t(v) WHERE v IS NULL OR length(v)>200)
     OR cardinality(keys) <> (SELECT count(DISTINCT v) FROM unnest(keys) AS t(v)) THEN
    RAISE EXCEPTION 'Provide 1 to 100 distinct reviewed directory site keys';
  END IF;
  -- Serialize against other catalog writers during identity conflict checks.
  LOCK TABLE public.properties IN SHARE ROW EXCLUSIVE MODE;
  FOREACH k IN ARRAY keys LOOP
    SELECT * INTO STRICT e FROM intake.independent_directory_eligible
      WHERE site_key=k AND city='Dallas';
    parts := public.clean_property_address(e.street,e.zip);
    IF parts IS NULL THEN RAISE EXCEPTION 'Unresolved canonical address for %',k; END IF;
    SELECT * INTO existing FROM public.properties WHERE directory_site_key=k;
    IF FOUND THEN
      IF existing.property_name IS DISTINCT FROM e.name OR existing.address IS DISTINCT FROM e.street
         OR existing.city IS DISTINCT FROM e.city OR existing.postal_code IS DISTINCT FROM e.zip
         OR existing.state IS DISTINCT FROM 'TX' OR existing.is_demo_seed THEN
        RAISE EXCEPTION 'Directory identity changed for %, review before reimport',k;
      END IF;
      retained := retained || jsonb_build_array(jsonb_build_object('site_key',k,'property_id',existing.id));
      CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM public.properties p WHERE not p.is_demo_seed AND
       ((p.house_number=parts->>'house_number' AND p.street_norm=parts->>'street_norm' AND p.zip5=parts->>'zip5')
         OR (left(p.postal_code,5)||':'||intake.street(p.address)=k)
         OR (intake.key(p.property_name)=intake.key(e.name) AND lower(p.city)=lower(e.city)))) THEN
      RAISE EXCEPTION 'Existing community identity conflict for %',k;
    END IF;
    SELECT jsonb_agg(to_jsonb(f) ORDER BY f.fact,f.verified_on),min(f.verified_on)
      INTO snapshot,observed
      FROM intake.directory_fact_evidence f
      WHERE f.site_key=k AND f.verified_on<=current_date
        AND f.basis IN ('reviewed_no_conflicting_terms','independent_public_source','express_grant')
        AND ((f.fact='name' AND f.value=e.name) OR (f.fact='street' AND f.value=e.street)
          OR (f.fact='city' AND f.value=e.city) OR (f.fact='zip' AND f.value=e.zip));
    IF snapshot IS NULL OR observed IS NULL THEN RAISE EXCEPTION 'Missing approved identity evidence for %',k; END IF;
    INSERT INTO public.properties(property_name,address,city,state,postal_code,slug,directory_site_key,catalog_research_only,description)
      VALUES(e.name,e.street,e.city,'TX',e.zip,'dfw-directory-'||md5(k),k,true,
        'Research only. Community identity verified in the independent directory; leasing details, prices, floor plans and availability are not confirmed.')
      RETURNING id INTO pid;
    INSERT INTO public.fact_observation(community_id,field_group,payload,source,observed_at,confidence,status,rights_snapshot)
      VALUES(pid,'identity',jsonb_build_object('site_key',k,'property_name',e.name,'street',e.street,'city',e.city,'zip',e.zip),
        'independent_directory',observed::timestamp AT TIME ZONE 'UTC',0,'confirmed',
        jsonb_build_object('basis','independent_directory_eligible','scope','identity_only','evidence_date_precision','day',
          'confidence_note','No numeric confidence captured','leasing_authorization',false,'ai_match',false,'facts',snapshot));
    imported := imported || jsonb_build_array(jsonb_build_object('site_key',k,'property_id',pid));
  END LOOP;
  RETURN jsonb_build_object('imported',imported,'retained',retained);
END $$;
REVOKE ALL ON FUNCTION intake.import_directory_identities(text[]) FROM PUBLIC, anon, authenticated;
