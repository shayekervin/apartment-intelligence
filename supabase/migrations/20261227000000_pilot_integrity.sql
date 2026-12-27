-- Additive pilot changes. Keep historical migrations and unowned notes intact.
create table private.local_sessions (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
alter table private.local_sessions enable row level security;
alter table private.local_sessions force row level security;
revoke all on private.local_sessions from public,anon,authenticated;
do $$ begin
  if to_regclass('public._schema_migrations') is not null then
    revoke all on public._schema_migrations from public,anon,authenticated;
  end if;
end $$;

-- Managed database default grants can cover non-row operations as well.
revoke truncate, references, trigger on
  public.profiles,public.clients,public.renter_preferences,public.leads,public.searches,
  public.matches,public.tours,public.interactions,public.tasks,public.commissions,
  public.comparisons,public.comparison_properties,public.property_locator_notes,
  public.properties,public.property_sources,public.floor_plans,public.property_pricing
  from public,anon,authenticated;

-- Only existing intake administrators can edit shared market data.
create function private.is_catalog_admin() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from intake.admins where user_id=auth.uid())
$$;
revoke all on function private.is_catalog_admin() from public,anon;
grant execute on function private.is_catalog_admin() to authenticated;
do $$
declare t text;
begin
  foreach t in array array['properties','floor_plans','property_sources','property_pricing'] loop
    execute format('create policy admin_add on public.%I as restrictive for insert to authenticated with check ((select private.is_catalog_admin()))',t);
    execute format('create policy admin_edit on public.%I as restrictive for update to authenticated using ((select private.is_catalog_admin())) with check ((select private.is_catalog_admin()))',t);
    execute format('revoke delete, truncate on public.%I from anon,authenticated',t);
  end loop;
end $$;
revoke select on public.property_sources from anon;
grant select(id,property_id,source_name,source_url,source_type,last_checked_at,verification_status)
  on public.property_sources to anon;

-- Old rows have no reliable author. Do not guess or copy them across accounts.
alter table public.property_locator_notes
  drop constraint property_locator_notes_property_id_key,
  add column agent_id uuid references public.profiles(id) on delete cascade,
  add unique(agent_id,property_id);
alter table public.property_locator_notes alter column agent_id set default private.current_agent_profile_id();
drop policy property_locator_notes_authenticated_select on public.property_locator_notes;
drop policy property_locator_notes_authenticated_insert on public.property_locator_notes;
drop policy property_locator_notes_authenticated_update on public.property_locator_notes;
create policy own_notes on public.property_locator_notes for all to authenticated
  using (agent_id=(select private.current_agent_profile_id()))
  with check (agent_id=(select private.current_agent_profile_id()));

do $$ declare t text;
begin
  foreach t in array array['renter_preferences','leads','searches','commissions'] loop
    execute format('create policy client_owned on public.%I as restrictive for all to authenticated
      using (private.client_belongs_to_current_agent(client_id))
      with check (private.client_belongs_to_current_agent(client_id))',t);
  end loop;
end $$;

-- Contact entry is not an opt-in. Only the validated concierge function writes
-- a consent receipt. An agent can advance a lead but cannot rewrite the receipt.
alter table public.leads alter column consent_status set default 'PENDING';
update public.leads set consent_status='PENDING'
 where source='MANUAL' and consent_text='Agent direct CRM entry' and consent_status='GRANTED';
create policy manual_lead on public.leads as restrictive for insert to authenticated
  with check (source <> 'RENTER_CONCIERGE' and consent_status='PENDING');
revoke update,delete on public.leads from authenticated;
grant update(status) on public.leads to authenticated;

-- Keep the existing atomic capture and inventory checks behind this entry point.
alter function public.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz)
  rename to capture_checked_shortlist;
alter function public.capture_checked_shortlist(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) set schema private;
revoke all on function private.capture_checked_shortlist(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) from public,anon,authenticated;
create function public.capture_public_concierge_lead(
  p_agent_slug text,p_full_name text,p_email text,p_phone text,p_consent_granted boolean,
  p_consent_text text,p_criteria jsonb,p_brief_summary text,p_transcript text,p_matches jsonb,
  p_requested_tour_property_id uuid default null,p_preferred_tour_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  copy text := 'I understand I am interacting with an AI apartment assistant and consent to sharing my search preferences and contact details with this licensed apartment locator so they may contact me regarding apartment matches and tours.';
begin
  if nullif(p_transcript,'') is not null then
    copy := copy || ' I also agree to share this chat with my locator.';
  end if;
  if p_consent_granted is distinct from true or p_consent_text is distinct from copy then
    raise exception 'Please review and accept the current consent statement.';
  end if;
  if length(p_agent_slug)>100 or length(trim(p_full_name)) not between 2 and 120
    or length(p_email)>254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or length(p_phone)>30 or length(p_transcript)>12000 or length(p_brief_summary)>4000
    or jsonb_typeof(p_criteria) is distinct from 'object' or length(p_criteria::text)>20000
    or jsonb_typeof(p_matches) is distinct from 'array' or jsonb_array_length(p_matches)>5
    or length(p_matches::text)>32000 then raise exception 'Invalid inquiry.'; end if;
  if exists (select from jsonb_array_elements(p_matches) m
    where not exists(select from intake.current_checks c where c.property_id::text=m->>'property_id'))
  then raise exception 'Inventory changed. Refresh your search.'; end if;
  return private.capture_checked_shortlist($1,$2,$3,$4,$5,copy,$7,$8,$9,$10,$11,$12);
end $$;
revoke all on function public.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) from public;
grant execute on function public.capture_public_concierge_lead(text,text,text,text,boolean,text,jsonb,text,text,jsonb,uuid,timestamptz) to anon,authenticated;

-- As in the checked-offers branch, use the latest authorized verification
-- for the community. Unknown or withdrawn evidence never grants credit.
alter table intake.plan_checks add column referral_policy text not null default 'UNKNOWN'
  check (referral_policy in ('PHONE_GUEST_CARD','ESCORT_ONLY','NO_REFERRALS','UNKNOWN'));
create function public.pilot_referral_rules() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(c.property_id,coalesce((
    select t.referral_policy from intake.plan_checks t
    join intake.directory_leasing_authorizations a on a.site_key=t.site_key and a.verified_at=t.authorized_at
    where t.site_key=c.site_key order by t.checked desc,t.id limit 1
  ),'UNKNOWN')),'{}') from intake.current_checks c
$$;
revoke all on function public.pilot_referral_rules() from public,anon;
grant execute on function public.pilot_referral_rules() to authenticated;

alter table public.tours
  add column referral_method text check (referral_method in ('SEND','ESCORT')),
  add column confirmation_note text check(length(confirmation_note)<=500),
  add column confirmed_at timestamptz;
create function private.check_tour_evidence() returns trigger
language plpgsql security invoker set search_path='' as $$
declare policy text;
begin
  if tg_op='INSERT' then
    if new.status <> 'REQUESTED' then raise exception 'Start with a tour request.'; end if;
    if exists(select from public.properties where id=new.property_id and is_demo_seed)
      and current_user='authenticated' then raise exception 'Demo properties cannot be booked.'; end if;
  elsif (new.agent_id,new.client_id,new.property_id) is distinct from (old.agent_id,old.client_id,old.property_id) then
    raise exception 'The tour origin cannot be changed.';
  elsif old.status='COMPLETED' and (new.status,new.scheduled_at,new.referral_method,new.confirmation_note,
      new.guest_card_registered,new.guest_card_confirmation_note)
    is distinct from (old.status,old.scheduled_at,old.referral_method,old.confirmation_note,
      old.guest_card_registered,old.guest_card_confirmation_note) then
    raise exception 'Completed tour and linked evidence are locked.';
  end if;
  if tg_op='UPDATE' and old.status='CANCELLED' and new.status<>'CANCELLED' then
    raise exception 'Keep the cancellation and create a new request.';
  end if;
  if new.status='REQUESTED' and (tg_op='INSERT' or old.status<>'REQUESTED' or old.scheduled_at<>new.scheduled_at)
    and (not isfinite(new.scheduled_at) or (new.scheduled_at at time zone 'America/Chicago')::date < (now() at time zone 'America/Chicago')::date)
    then raise exception 'Choose today or a later date.'; end if;
  if tg_op='UPDATE' and new.status='COMPLETED' and old.status not in ('CONFIRMED','COMPLETED') then
    raise exception 'Confirm a time before completing a tour.';
  end if;
  if new.status='COMPLETED' and old.status='CONFIRMED' and new.scheduled_at>now() then
    raise exception 'Wait until the appointment starts before recording a visit.';
  end if;
  if new.guest_card_registered and coalesce(length(trim(new.guest_card_confirmation_note)),0) not between 3 and 500
    then raise exception 'Enter guest card evidence.'; end if;
  if new.status='REQUESTED' then
    new.confirmation_note:=null;
    new.confirmed_at:=null;
    new.referral_method:=null;
  elsif new.status='CONFIRMED' then
    if coalesce(length(trim(new.confirmation_note)),0)<3 or
      (old.status='CONFIRMED' and old.scheduled_at<>new.scheduled_at and
       trim(old.confirmation_note) is not distinct from trim(new.confirmation_note))
      then raise exception 'Record fresh leasing office confirmation for this time.'; end if;
    if old.status<>'CONFIRMED' or old.scheduled_at<>new.scheduled_at then
      if not isfinite(new.scheduled_at) or (new.scheduled_at at time zone 'America/Chicago')::date < (now() at time zone 'America/Chicago')::date
        then raise exception 'Choose today or a later date.'; end if;
      new.confirmed_at:=now();
    else new.confirmed_at:=old.confirmed_at; end if;
    perform pg_advisory_xact_lock(781442);
    policy:=coalesce(public.pilot_referral_rules()->>new.property_id::text,'UNKNOWN');
    if policy='PHONE_GUEST_CARD' and (new.referral_method is distinct from 'SEND' or not new.guest_card_registered)
      then raise exception 'Log the guest card and phone confirmation before booking.'; end if;
    if policy='ESCORT_ONLY' and new.referral_method is distinct from 'ESCORT'
      then raise exception 'This community requires an escort.'; end if;
    if policy in ('UNKNOWN','NO_REFERRALS') and new.referral_method is not null
      then raise exception 'No referral approval for this community.'; end if;
  elsif tg_op='UPDATE' then
    if new.scheduled_at<>old.scheduled_at or new.referral_method is distinct from old.referral_method
      or new.confirmation_note is distinct from old.confirmation_note
      or new.guest_card_registered<>old.guest_card_registered
      or new.guest_card_confirmation_note is distinct from old.guest_card_confirmation_note
      then raise exception 'Preserve appointment and referral evidence.'; end if;
    new.confirmed_at:=old.confirmed_at;
  end if;
  return new;
end $$;
create trigger verify_tour_evidence before insert or update on public.tours
  for each row execute function private.check_tour_evidence();
revoke all on function private.check_tour_evidence() from public,anon,authenticated;

-- A reschedule invalidates the active confirmation but retains the evidence
-- in the client's private timeline. No session data or tokens go in the log.
create function private.log_booking_change() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  insert into public.interactions(agent_id,client_id,interaction_type,content)
  select new.agent_id,new.client_id,'TOUR_UPDATE',
    concat_ws(' · ',p.property_name,old.status || ' → ' || new.status,
      case when old.status='CONFIRMED' then
        'Previous appointment ' || to_char(old.scheduled_at at time zone 'America/Chicago','YYYY-MM-DD HH24:MI') || ' CT'
      end,
      case when old.status='CONFIRMED' then old.confirmation_note end,
      case when new.status='CONFIRMED' then
        'Confirmed for ' || to_char(new.scheduled_at at time zone 'America/Chicago','YYYY-MM-DD HH24:MI') || ' CT'
      end,
      case when new.status='CONFIRMED' then new.confirmation_note end,
      case when new.guest_card_registered and new.guest_card_confirmation_note is distinct from old.guest_card_confirmation_note
        then 'Guest card · ' || new.guest_card_confirmation_note end)
  from public.properties p where p.id=new.property_id;
  return new;
end $$;
revoke all on function private.log_booking_change() from public,anon,authenticated;
create trigger log_booking_change after update on public.tours for each row
  when ((old.status,old.scheduled_at,old.guest_card_confirmation_note)
    is distinct from (new.status,new.scheduled_at,new.guest_card_confirmation_note))
  execute function private.log_booking_change();

-- Preserve the completed tour and its approved method as the source of truth.
create function private.check_deal_referral() returns trigger
language plpgsql security invoker set search_path='' as $$
declare visit public.tours;
begin
  if tg_op='UPDATE' and (new.agent_id,new.tour_id,new.property_id,new.client_id,new.referral_type)
    is distinct from (old.agent_id,old.tour_id,old.property_id,old.client_id,old.referral_type)
    then raise exception 'The commission origin cannot be changed.'; end if;
  if tg_op='UPDATE' and new.guest_card_confirmed=old.guest_card_confirmed then return new; end if;
  if (new.property_id is not null or new.client_id is not null) and new.tour_id is null then
    raise exception 'Choose a completed tour with referral evidence.';
  end if;
  if new.tour_id is not null then
    select * into visit from public.tours where id=new.tour_id and agent_id=new.agent_id and status='COMPLETED'
      and client_id=new.client_id and property_id=new.property_id for update;
    if not found or visit.confirmed_at is null or visit.referral_method is distinct from new.referral_type
      or (visit.referral_method='SEND' and not visit.guest_card_registered)
      then raise exception 'Choose a completed tour with the approved referral method.'; end if;
    new.guest_card_confirmed:=visit.guest_card_registered;
  end if;
  return new;
end $$;
create trigger verify_deal_referral before insert or update of agent_id,client_id,property_id,tour_id,referral_type,guest_card_confirmed
  on public.commissions for each row execute function private.check_deal_referral();
revoke all on function private.check_deal_referral() from public,anon,authenticated;

-- Explicit passport projection. Guest card state and contacts remain private.
CREATE OR REPLACE FUNCTION public.get_public_tour_passport_by_token(p_passport_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF p_passport_token IS NULL OR LENGTH(TRIM(p_passport_token)) < 16 THEN
    RETURN NULL;
  END IF;

  SELECT
    tr.id,
    tr.scheduled_at,
    tr.status,
    case when tr.notes='Tour requested directly by renter via AI Concierge.' then null else tr.notes end as notes,
    tr.passport_token,
    tr.post_tour_rating,
    tr.post_tour_feedback,
    split_part(COALESCE(c.full_name, 'Guest'), ' ', 1) AS client_first_name,
    jsonb_build_object(
      'id', p.id,
      'property_name', p.property_name,
      'address', p.address,
      'city', p.city,
      'state', p.state,
      'postal_code', p.postal_code,
      'neighborhood', p.neighborhood,
      'website_url', p.website_url,
      'phone', p.phone,
      'parking_information', p.parking_information,
      'pet_policy', p.pet_policy
    ) AS property,
    jsonb_build_object(
      'full_name', ag.full_name,
      'email', ag.email,
      'phone', ag.phone,
      'agent_slug', ag.agent_slug,
      'business_name', ag.business_name,
      'profile_image', ag.profile_image,
      'bio', ag.bio,
      'market_focus', ag.market_focus,
      'trec_license_number', ag.trec_license_number,
      'sponsoring_broker_name', ag.sponsoring_broker_name,
      'iabs_url', ag.iabs_url,
      'consumer_protection_url', ag.consumer_protection_url
    ) AS agent
  INTO v_row
  FROM public.tours tr
  JOIN public.clients c ON c.id = tr.client_id AND c.agent_id = tr.agent_id
  JOIN public.properties p ON p.id = tr.property_id
  JOIN public.profiles ag ON ag.id = tr.agent_id
  WHERE tr.passport_token = TRIM(p_passport_token)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_tour_passport_by_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_tour_passport_by_token(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_public_tour_passport_update(
  p_passport_token TEXT,
  p_guest_card_confirmed BOOLEAN DEFAULT NULL,
  p_rating INTEGER DEFAULT NULL,
  p_feedback TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tour RECORD;
  v_prop_name TEXT;
  v_clean_feedback TEXT;
BEGIN
  IF p_passport_token IS NULL OR LENGTH(TRIM(p_passport_token)) < 16 THEN
    RAISE EXCEPTION 'Invalid tour passport token.';
  END IF;

  IF p_rating IS NOT NULL AND (p_rating < 1 OR p_rating > 5) THEN
    RAISE EXCEPTION 'Rating must be between 1 and 5.';
  END IF;

  IF p_guest_card_confirmed IS NOT NULL OR LENGTH(p_feedback)>1000
     OR (p_rating IS NULL AND NULLIF(TRIM(p_feedback),'') IS NULL) THEN
    RAISE EXCEPTION 'Only post-visit feedback is accepted.';
  END IF;
  v_clean_feedback := NULLIF(TRIM(p_feedback), '');

  SELECT tr.id, tr.agent_id, tr.client_id, tr.property_id
  INTO v_tour
  FROM public.tours tr
  WHERE tr.passport_token = TRIM(p_passport_token) AND tr.status='COMPLETED'
    AND EXISTS (SELECT FROM public.clients c WHERE c.id=tr.client_id AND c.agent_id=tr.agent_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tour passport not found.';
  END IF;

  UPDATE public.tours tr
  SET
    post_tour_rating = COALESCE(p_rating, tr.post_tour_rating),
    post_tour_feedback = COALESCE(v_clean_feedback, tr.post_tour_feedback)
  WHERE tr.id = v_tour.id;

  SELECT p.property_name INTO v_prop_name
  FROM public.properties p
  WHERE p.id = v_tour.property_id
  LIMIT 1;

  INSERT INTO public.interactions (agent_id, client_id, interaction_type, content)
  VALUES (
    v_tour.agent_id,
    v_tour.client_id,
    'TOUR_UPDATE',
    'Tour Passport update for ' || COALESCE(v_prop_name, 'Property') ||
    CASE WHEN p_rating IS NOT NULL THEN ' · Rated ' || p_rating::text || '/5' ELSE '' END ||
    CASE WHEN v_clean_feedback IS NOT NULL THEN ' · "' || v_clean_feedback || '"' ELSE '' END
  );

  RETURN public.get_public_tour_passport_by_token(p_passport_token);
END;
$$;

-- Reject the entire public report if any property loses approval. Partial
-- filtering would leave the removed property in the saved report summary.
alter function public.get_public_comparison_by_token(text) set schema intake;
revoke all on function intake.get_public_comparison_by_token(text) from public,anon,authenticated;
create function public.get_public_comparison_by_token(p_share_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare data jsonb := intake.get_public_comparison_by_token(p_share_token);
begin
  if data is null or exists (select from public.comparisons c where c.id=(data->>'id')::uuid and c.client_id is not null and not exists (select from public.clients cl where cl.id=c.client_id and cl.agent_id=c.agent_id)) or jsonb_array_length(data->'raw_items')=0 or exists (
    select from jsonb_array_elements(data->'raw_items') item
    where not exists (select from intake.current_checks c where c.property_id=(item->>'property_id')::uuid)
  ) then return null; end if;
  return jsonb_set(data,'{raw_items}',(
    select jsonb_agg(item - array['pros','cons','estimated_monthly_note','verified_move_in_fees_note'] order by n)
    from jsonb_array_elements(data->'raw_items') with ordinality x(item,n)));
end $$;
revoke all on function public.get_public_comparison_by_token(text) from public;
grant execute on function public.get_public_comparison_by_token(text) to anon,authenticated;

-- The write capability expires with the visible comparison.
alter function public.submit_public_comparison_feedback(text,uuid,text,text) set schema private;
revoke all on function private.submit_public_comparison_feedback(text,uuid,text,text) from public,anon,authenticated;
create function public.submit_public_comparison_feedback(
  p_share_token text,p_comparison_property_id uuid,p_reaction text,p_comment text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if length(p_comment)>1000 or public.get_public_comparison_by_token(p_share_token) is null then
    raise exception 'Comparison unavailable.';
  end if;
  return private.submit_public_comparison_feedback($1,$2,$3,$4);
end $$;
revoke all on function public.submit_public_comparison_feedback(text,uuid,text,text) from public;
grant execute on function public.submit_public_comparison_feedback(text,uuid,text,text) to anon,authenticated;
