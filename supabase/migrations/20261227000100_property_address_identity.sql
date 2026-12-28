-- Additive identity layer. Original names, addresses and legacy intake are retained.
-- One cleaner is shared by backfill, future writes and proposal generation.
create function public.clean_property_address(address_text text, postal_text text default null)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
 v text := lower(trim(regexp_replace(address_text, '\s+', ' ', 'g')));
 z text := nullif(trim(postal_text), '');
 embedded text[];
 parts text[];
 street text;
 house text;
 m text[];
 pair text[];
 locality text;
begin
 if v is null or length(v) not between 4 and 500 then return null; end if;
 if z is not null then
   if z !~ '^[0-9]{5}(-[0-9]{4})?$' then return null; end if;
   z := left(z,5);
 end if;
 embedded := regexp_match(v, '\s([0-9]{5})(-[0-9]{4})?$');
 if embedded is not null then
   if z is not null and z <> embedded[1] then return null; end if;
   z := embedded[1];
   v := trim(regexp_replace(v, '\s[0-9]{5}(-[0-9]{4})?$', ''));
 end if;
 if z is null or z='00000' then return null; end if;
 parts := regexp_split_to_array(v, '\s*,\s*');
 street := parts[1];
 -- Comma-separated secondary units are accepted only with an explicit unit label.
 if cardinality(parts)>1 and parts[2] ~ '^(apt\.?|apartment|suite|ste\.?|unit|#)\s*#?\s*[a-z0-9]+(-[a-z0-9]+)?$' then
   parts := array[parts[1]] || parts[3:cardinality(parts)];
 end if;
 if cardinality(parts)>1 then
   if cardinality(parts)>3 then return null; end if;
   locality := array_to_string(parts[2:cardinality(parts)], ' ');
   if locality !~ '^[a-z][a-z ''-]* [a-z]{2}$'
      or right(locality,2) <> all(array['al','ak','az','ar','ca','co','ct','de','dc','fl','ga','hi','id','il','in','ia','ks','ky','la','me','md','ma','mi','mn','ms','mo','mt','ne','nv','nh','nj','nm','ny','nc','nd','oh','ok','or','pa','ri','sc','sd','tn','tx','ut','vt','va','wa','wv','wi','wy']) then
     return null;
   end if;
 end if;
 street := regexp_replace(street, '\s+((apt\.?|apartment|suite|ste\.?|unit)\s+#?\s*|#\s*)[a-z0-9]+(-[a-z0-9]+)?$', '');
 -- Reject ranges, fractions and missing house numbers instead of guessing.
 m := regexp_match(street, '^([0-9]{1,7}[a-z]?)\s+(.+)$');
 if m is null or m[1] ~ '^0+$' then return null; end if;
 house := m[1];
 street := m[2];
 if street ~ '[^a-z0-9 .''-]' or street ~ '[0-9]\.' then return null; end if;
 street := replace(street,'.','');
 foreach pair slice 1 in array array[
   ['north','n'],['south','s'],['east','e'],['west','w'],
   ['northeast','ne'],['northwest','nw'],['southeast','se'],['southwest','sw'],
   ['street','st'],['avenue','ave'],['boulevard','blvd'],['road','rd'],
   ['drive','dr'],['lane','ln'],['court','ct'],['circle','cir'],
   ['parkway','pkwy'],['place','pl'],['terrace','ter'],['trail','trl'],
   ['highway','hwy'],['expressway','expy']
 ] loop
   street := regexp_replace(street, '\m'||pair[1]||'\M', pair[2], 'g');
 end loop;
 street := regexp_replace(street, '\m([0-9]+)(st|nd|rd|th)\M', '\1', 'g');
 street := trim(regexp_replace(street, '\s+', ' ', 'g'));
 -- Conservative grammar: a named street with a known suffix (optional post-direction).
 -- Highway numbers, PO boxes, intersections and unfamiliar formats stay unresolved.
 if street !~ '^[a-z0-9][a-z0-9 ''-]* (st|ave|blvd|rd|dr|ln|ct|cir|pkwy|pl|ter|trl|hwy|expy)( (n|s|e|w|ne|nw|se|sw))?$'
    or street ~ '\m(apt|apartment|suite|ste|unit|unknown|tbd)\M' then return null; end if;
 return jsonb_build_object('house_number',house,'street_norm',street,'zip5',z);
end $$;
revoke all on function public.clean_property_address(text,text) from public,anon;
grant execute on function public.clean_property_address(text,text) to authenticated;

alter table public.properties
 add column house_number text check(house_number ~ '^[0-9]{1,7}[a-z]?$'),
 add column street_norm text check(length(street_norm) between 3 and 500 and street_norm=lower(trim(street_norm))),
 add column zip5 text check(zip5 ~ '^[0-9]{5}$' and zip5<>'00000'),
 add column address_key text generated always as (house_number || '|' || street_norm || '|' || zip5) stored,
 add constraint property_address_parts_complete check (
   (house_number is null and street_norm is null and zip5 is null)
   or (house_number is not null and street_norm is not null and zip5 is not null)
 );
-- Not unique: duplicate properties must remain available for human review.
create index properties_address_key_idx on public.properties(address_key) where address_key is not null;
create index properties_address_zip_idx on public.properties(zip5,house_number) where zip5 is not null;

-- Preserve every original column, including updated_at, during the backfill.
-- Migrations run transactionally; the temporary trigger disable is not published.
alter table public.properties disable trigger trg_properties_updated_at;
with cleaned as materialized (
 select id,public.clean_property_address(address,postal_code) parts from public.properties
)
update public.properties p set house_number=c.parts->>'house_number',
 street_norm=c.parts->>'street_norm',zip5=c.parts->>'zip5'
from cleaned c where p.id=c.id and c.parts is not null;
alter table public.properties enable trigger trg_properties_updated_at;

create function intake.set_property_address_parts() returns trigger
language plpgsql set search_path='' as $$
declare parts jsonb;
begin
 parts := public.clean_property_address(new.address,new.postal_code);
 new.house_number := parts->>'house_number';
 new.street_norm := parts->>'street_norm';
 new.zip5 := parts->>'zip5';
 return new;
end $$;
revoke all on function intake.set_property_address_parts() from public,anon,authenticated;
create trigger property_address_parts before insert or update of address,postal_code
 on public.properties for each row execute function intake.set_property_address_parts();

-- Shared identity review is restricted to existing intake administrators.
create function public.can_review_property_identity() returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select from intake.admins where user_id=auth.uid())
$$;
revoke all on function public.can_review_property_identity() from public,anon;
grant execute on function public.can_review_property_identity() to authenticated;

create table public.name_alias (
 community_id uuid not null references public.properties(id),
 alias text not null check(length(trim(alias)) between 1 and 250),
 source text not null check(length(trim(source)) between 1 and 500),
 confirmed boolean not null default false,
 primary key(community_id,alias,source)
);
alter table public.name_alias enable row level security;
alter table public.name_alias force row level security;
revoke all on public.name_alias from public,anon,authenticated;
-- Raw alias provenance is system-only. Locators may read a confirmed alias
-- only when that exact source has a current identity-view permission.
CREATE VIEW public.aliases_for_locator WITH (security_barrier = true) AS
 SELECT a.community_id, a.alias
 FROM public.name_alias a
 LEFT JOIN intake.providers p ON p.code = a.source
 WHERE a.confirmed AND auth.uid() IS NOT NULL
   AND public.can_read(a.source, 'identity', 'locator_view')
   AND (p.code IS NULL OR (p.enabled AND p.process_ok AND p.store_ok AND p.permanent_ok
     AND nullif(trim(p.evidence), '') IS NOT NULL AND p.display_ok
     AND (p.expires_at IS NULL OR p.expires_at > statement_timestamp())));
REVOKE ALL ON public.aliases_for_locator FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.aliases_for_locator TO authenticated;
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
   REVOKE ALL ON public.name_alias FROM service_role;
   GRANT SELECT, INSERT ON public.name_alias TO service_role;
   GRANT UPDATE(confirmed) ON public.name_alias TO service_role;
   GRANT SELECT ON public.aliases_for_locator TO service_role;
 END IF;
END $$;
