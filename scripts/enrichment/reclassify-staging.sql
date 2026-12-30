-- After merge and migration, run against staging with psql -v ON_ERROR_STOP=1 -f ...
-- Only policy metadata changes. The trigger also covers new rows and URL edits.
begin;
update intake.official_community_staging
set source_tier = intake.directory_source_tier(source_url), expression_blocked = true
where intake.directory_source_tier(source_url) is not null
  and (source_tier is distinct from intake.directory_source_tier(source_url)
       or expression_blocked is not true);

select source_tier, count(*) as communities
from intake.official_community_staging group by source_tier order by source_tier;

select site_key, property_name, source_url
from intake.official_community_staging where source_tier is null order by site_key;
commit;
