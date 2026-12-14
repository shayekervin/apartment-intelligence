-- Independent directory evidence, isolated from provider intake and production.
-- No feeds, matching, public views, publication functions or job schedules.
create table if not exists intake.official_community_staging (
  site_key text primary key check (site_key ~ '^[0-9]{5}:[a-z0-9]+$'),
  property_name text not null check (length(trim(property_name)) between 1 and 150),
  address text not null check (length(trim(address)) between 1 and 200),
  city text not null check (length(trim(city)) between 1 and 80),
  state text not null check (state = 'TX'),
  postal_code text not null check (postal_code ~ '^[0-9]{5}$'),
  phone text not null check (phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  website_url text not null check (website_url like 'https://%'),
  operator_brand text not null,
  source_url text not null check (source_url like 'https://%'),
  source_type text not null check (source_type in ('official_community_website','official_operator_directory')),
  checked_on date not null,
  phone_type text not null check (phone_type = 'published leasing contact; not phone-confirmed'),
  review_status text not null default 'held' check (review_status = 'held'),
  check (site_key = postal_code || ':' || intake.street(address))
);
alter table intake.official_community_staging enable row level security;
revoke all on intake.official_community_staging from public, anon, authenticated;
