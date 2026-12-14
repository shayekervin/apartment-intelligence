-- The provider expiry still governs API access. Each new directory entry
-- remains time-limited unless its display rights are separately confirmed.
alter table intake.hf_names add column display_indefinitely boolean not null default false;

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
revoke all on function public.community_directory(text,integer) from public;
grant execute on function public.community_directory(text,integer) to anon,authenticated;
