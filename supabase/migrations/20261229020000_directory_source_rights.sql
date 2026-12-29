-- Recheck HousingFeed identity display rights on every directory read.
-- Keep both RPC contracts and existing grants; independent facts retain their own gate.
create or replace function public.community_directory(search_text text, page_no integer)
returns jsonb language sql stable security definer set search_path='' as $$
 with eligible as (
   select name,street,city,zip,site,directory_ok,display_indefinitely,count(*) over(partition by site) copies
   from intake.hf_names
 ),
 results as materialized (
   select e.name,e.street,e.city,e.zip
   from eligible e
   where copies=1 and e.directory_ok
   AND public.can_read('housingfeed', 'identity', 'renter_display')
   and exists(select 1 from intake.providers p where p.code='housingfeed'
     and p.process_ok and p.display_ok and (e.display_indefinitely or p.expires_at>statement_timestamp())
     and p.approved_fields @> array['property_name','street','city','zip'])
   and strpos(lower(concat_ws(' ',e.name,e.street,e.city,e.zip)),
     lower(trim(left(coalesce(search_text,''),80))))>0
 ), batch as (
   select * from results order by city,name,street,zip limit 18
   offset (greatest(1,least(coalesce(page_no,1),10000))-1)*18
 )
 select jsonb_build_object('total',(select count(*) from results),
   'rows',coalesce((select jsonb_agg(b order by city,name,street,zip) from batch b),'[]'))
$$;

create or replace function public.apartment_directory(search_text text, page_no integer)
returns jsonb language sql stable security definer set search_path='' as $$
 with legacy_eligible as (
   select name,street,city,zip,site,directory_ok,display_indefinitely,count(*) over(partition by site) copies
   from intake.hf_names
 ), legacy as materialized (
   select e.name,e.street,e.city,e.zip, e.zip||':'||intake.street(e.street) address_key,
          'directory_listed'::text classification,'housingfeed'::text source
   from legacy_eligible e
   where copies=1 and e.directory_ok
   AND public.can_read('housingfeed', 'identity', 'renter_display')
   and exists(select 1 from intake.providers p where p.code='housingfeed'
     and p.process_ok and p.display_ok and (e.display_indefinitely or p.expires_at>statement_timestamp())
     and p.approved_fields @> array['property_name','street','city','zip'])
 ), independent as (
   select i.name,i.street,i.city,i.zip,i.site_key address_key,i.classification,'independent'::text source
   from intake.independent_directory_eligible i
   where not exists(select 1 from legacy l where l.address_key=i.site_key
      or (lower(l.city)=lower(i.city) and intake.key(l.name)=intake.key(i.name)))
 ), together as (
   select * from legacy union all select * from independent
 ), results as materialized (
   select name,street,city,zip,classification,source
   from together
   where strpos(lower(concat_ws(' ',name,street,city,zip)),
     lower(trim(left(coalesce(search_text,''),80))))>0
 ), batch as (
   select * from results order by city,name,street,zip,source limit 18
   offset (greatest(1,least(coalesce(page_no,1),10000))-1)*18
 )
 select jsonb_build_object('total',(select count(*) from results),
   'rows',coalesce((select jsonb_agg(b order by city,name,street,zip,source) from batch b),'[]'))
$$;
