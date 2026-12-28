-- Proposals are evidence for a human, never instructions to merge or publish.
create table public.merge_proposal (
 source_record uuid not null references intake.observations(id),
 candidate_community_id uuid not null references public.properties(id),
 score numeric(5,4) not null check(score>0 and score<=1),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 primary key(source_record,candidate_community_id)
);
alter table public.merge_proposal enable row level security;
alter table public.merge_proposal force row level security;
revoke all on public.merge_proposal from public,anon,authenticated;
-- Pending proposals include links to held raw records; review belongs to the
-- trusted system, not the authenticated SQL role.
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
   REVOKE ALL ON public.merge_proposal FROM service_role;
   GRANT SELECT ON public.merge_proposal TO service_role;
   GRANT UPDATE(status) ON public.merge_proposal TO service_role;
 END IF;
END $$;

-- Dice similarity of distinct padded trigrams, without a pg_trgm dependency.
-- This works identically on hosted PostgreSQL and the embedded PGlite runtime.
create function intake.address_street_similarity(a text,b text) returns numeric
language sql immutable strict set search_path='' as $$
 with aa as (select distinct substr('  '||a||' ',i,3) gram from generate_series(1,length(a)+1) i),
      bb as (select distinct substr('  '||b||' ',i,3) gram from generate_series(1,length(b)+1) i)
 select 2.0*(select count(*) from aa join bb using(gram)) /
   nullif((select count(*) from aa)+(select count(*) from bb),0)
$$;
revoke all on function intake.address_street_similarity(text,text) from public,anon,authenticated;

create function public.propose_property_matches(p_source_record uuid)
returns setof public.merge_proposal language plpgsql security definer set search_path='' as $$
declare
 observation intake.observations;
 provider intake.providers;
 parts jsonb;
 identity_key text;
begin
 if not public.can_review_property_identity() then raise insufficient_privilege; end if;
 select * into observation from intake.observations where id=p_source_record;
 if not found then raise exception 'Unknown source record'; end if;
 -- Linked, withdrawn and unlicensed records must not generate suggestions.
 if observation.property_id is not null or observation.state<>'held' then return; end if;
 select * into strict provider from intake.providers where code=observation.provider;
 if not intake.allowed(provider) or not provider.match_ok
    or (provider.expires_at is not null and provider.expires_at <= statement_timestamp())
    or not public.can_read(observation.provider, 'identity', 'ai_match') then return; end if;
 parts := public.clean_property_address(
   coalesce(nullif(observation.mapped->>'address',''),observation.mapped->>'street'),
   coalesce(nullif(observation.mapped->>'postal_code',''),observation.mapped->>'zip')
 );
 if parts is null then return; end if;
 identity_key := (parts->>'house_number')||'|'||(parts->>'street_norm')||'|'||(parts->>'zip5');
 insert into public.merge_proposal(source_record,candidate_community_id,score)
 select observation.id,p.id,
   case when p.address_key=identity_key then 1
        else round(0.5+0.49*intake.address_street_similarity(parts->>'street_norm',p.street_norm),4) end
 from public.properties p
 where not p.is_demo_seed and p.address_key is not null
   and p.zip5=parts->>'zip5'
   -- A known different house number is contradictory evidence, even on the same street.
   and p.house_number=parts->>'house_number'
   and (p.address_key=identity_key or intake.address_street_similarity(parts->>'street_norm',p.street_norm)>=0.65)
 on conflict(source_record,candidate_community_id) do nothing;
 -- Reruns preserve earlier scores and human decisions. Exact matches rank first.
 return query select m.* from public.merge_proposal m where m.source_record=observation.id
   order by m.score desc,m.candidate_community_id;
end $$;
revoke all on function public.propose_property_matches(uuid) from public,anon,authenticated;
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
   GRANT EXECUTE ON FUNCTION public.propose_property_matches(uuid) TO service_role;
 END IF;
END $$;
