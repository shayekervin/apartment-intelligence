-- Rollback 20270106000000_address_normalization_alignment.sql
-- Restores the prior clean_property_address() (20261227000100), original
-- intake.street() (20261213180420), the strict official_community_staging
-- site_key CHECK constraint, derived property address columns (preserving
-- updated_at), and the community_identity expression index.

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
 if street !~ '^[a-z0-9][a-z0-9 ''-]* (st|ave|blvd|rd|dr|ln|ct|cir|pkwy|pl|ter|trl|hwy|expy)( (n|s|e|w|ne|nw|se|sw))?$'
    or street ~ '\m(apt|apartment|suite|ste|unit|unknown|tbd)\M' then return null; end if;
 return jsonb_build_object('house_number',house,'street_norm',street,'zip5',z);
end $$;

create or replace function intake.street(s text) returns text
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

alter table intake.official_community_staging
  drop constraint if exists official_community_staging_site_key_aligned_check;
alter table intake.official_community_staging
  add constraint official_community_staging_check
  check (site_key = postal_code || ':' || intake.street(address));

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
  and (
    p.house_number is distinct from c.parts->>'house_number'
    or p.street_norm is distinct from c.parts->>'street_norm'
    or p.zip5 is distinct from c.parts->>'zip5'
  );
alter table public.properties enable trigger trg_properties_updated_at;

reindex index public.community_identity;
drop function if exists intake.street_legacy(text);
