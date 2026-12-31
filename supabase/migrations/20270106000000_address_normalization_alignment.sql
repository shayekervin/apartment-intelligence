-- Align public.clean_property_address() and intake.street() for valid Dallas
-- road suffixes while preserving original addresses, existing property rows,
-- and legacy intake.official_community_staging.site_key values.
-- Does not alter RLS policies, auth, table grants, or verification_status.

create or replace function intake.street_legacy(s text) returns text
language plpgsql immutable strict set search_path='' as $$
declare a text[]; v text:=lower(s);
begin
 v:=regexp_replace(v,'\s+(#|apt\.? |unit |suite |ste\.? ).*$','','i');
 foreach a slice 1 in array array[['street','st'],['boulevard','blvd'],['avenue','ave'],['road','rd'],
 ['drive','dr'],['lane','ln'],['parkway','pkwy'],['place','pl'],['court','ct'],['highway','hwy'],
 ['north','n'],['south','s'],['east','e'],['west','w'],['circle','cir'],['trail','trl']] loop
   v:=regexp_replace(v,'\m'||a[1]||'\M',a[2],'g');
 end loop;
 return intake.key(v);
end $$;
revoke all on function intake.street_legacy(text) from public, anon, authenticated;
do $$ begin
  if exists(select from pg_roles where rolname='service_role') then
    grant execute on function intake.street_legacy(text) to service_role;
  end if;
end $$;

create or replace function public.clean_property_address(address_text text, postal_text text default null)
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
 -- Anchor additional Dallas road suffixes to the end (optional post-direction)
 -- so street names like "100 Plaza Dr" or "100 Crossing Blvd" stay unchanged.
 foreach pair slice 1 in array array[
   ['expwy','expy'],['freeway','fwy'],['frwy','fwy'],['extension','ext'],
   ['turnpike','tpke'],['trnpk','tpke'],['tollway','tlwy'],
   ['plaza','plz'],['square','sq'],['crossing','xing']
 ] loop
   street := regexp_replace(street, '\m'||pair[1]||'\M(?=( (n|s|e|w|ne|nw|se|sw))?$)', pair[2], 'g');
 end loop;
 street := regexp_replace(street, '\m([0-9]+)(st|nd|rd|th)\M', '\1', 'g');
 street := trim(regexp_replace(street, '\s+', ' ', 'g'));
 -- Conservative grammar: a named street with a known suffix (optional post-direction).
 -- Highway numbers, PO boxes, intersections and unfamiliar formats stay unresolved.
 if street !~ '^[a-z0-9][a-z0-9 ''-]* (st|ave|blvd|rd|dr|ln|ct|cir|pkwy|pl|ter|trl|hwy|expy|fwy|ext|way|tpke|tlwy|loop|plz|sq|xing|row|cutoff)( (n|s|e|w|ne|nw|se|sw))?$'
    or street ~ '\m(apt|apartment|suite|ste|unit|unknown|tbd)\M' then return null; end if;
 return jsonb_build_object('house_number',house,'street_norm',street,'zip5',z);
end $$;

create or replace function intake.street(s text) returns text
language plpgsql immutable strict set search_path='' as $$
declare
 pair text[];
 v text := lower(trim(regexp_replace(s, '\s+', ' ', 'g')));
begin
 v := regexp_replace(v, '(?:,\s*|\s+)(#|apt\.?\s+|apartment\s+|unit\s+|suite\s+|ste\.?\s+).*$', '', 'i');
 v := replace(v, '.', '');
 v := trim(regexp_replace(v, '\s+', ' ', 'g'));
 foreach pair slice 1 in array array[
   ['north','n'],['south','s'],['east','e'],['west','w'],
   ['northeast','ne'],['northwest','nw'],['southeast','se'],['southwest','sw'],
   ['street','st'],['avenue','ave'],['boulevard','blvd'],['road','rd'],
   ['drive','dr'],['lane','ln'],['court','ct'],['circle','cir'],
   ['parkway','pkwy'],['place','pl'],['terrace','ter'],['trail','trl'],
   ['highway','hwy'],['expressway','expy']
 ] loop
   v := regexp_replace(v, '\m'||pair[1]||'\M', pair[2], 'g');
 end loop;
 foreach pair slice 1 in array array[
   ['expwy','expy'],['freeway','fwy'],['frwy','fwy'],['extension','ext'],
   ['turnpike','tpke'],['trnpk','tpke'],['tollway','tlwy'],
   ['plaza','plz'],['square','sq'],['crossing','xing']
 ] loop
   v := regexp_replace(v, '\m'||pair[1]||'\M(?=( (n|s|e|w|ne|nw|se|sw))?$)', pair[2], 'g');
 end loop;
 v := regexp_replace(v, '\m([0-9]+)(st|nd|rd|th)\M', '\1', 'g');
 return intake.key(v);
end $$;

-- Preserve previously staged official_community_staging.site_key values that
-- were generated using the original intake.street() implementation.
do $$
declare
 c text;
begin
 for c in
   select conname from pg_constraint
   where conrelid = 'intake.official_community_staging'::regclass
     and contype = 'c'
     and pg_get_constraintdef(oid) ~ 'street\('
 loop
   execute format('alter table intake.official_community_staging drop constraint %I', c);
 end loop;
end $$;
alter table intake.official_community_staging
  add constraint official_community_staging_site_key_aligned_check
  check (
    site_key = postal_code || ':' || intake.street(address)
    or site_key = postal_code || ':' || intake.street_legacy(address)
  );

-- Backfill only the derived address identity columns; preserve all original
-- columns (including updated_at) and never merge existing property rows.
alter table public.properties disable trigger trg_properties_updated_at;
with cleaned as materialized (
  select id, public.clean_property_address(address, postal_code) as parts
  from public.properties
)
update public.properties p
set house_number = c.parts->>'house_number',
    street_norm = c.parts->>'street_norm',
    zip5 = c.parts->>'zip5'
from cleaned c
where p.id = c.id
  and c.parts is not null
  and (
    p.house_number is distinct from c.parts->>'house_number'
    or p.street_norm is distinct from c.parts->>'street_norm'
    or p.zip5 is distinct from c.parts->>'zip5'
  );
alter table public.properties enable trigger trg_properties_updated_at;

-- Rebuild the expression unique index so entries match the updated intake.street().
reindex index public.community_identity;
