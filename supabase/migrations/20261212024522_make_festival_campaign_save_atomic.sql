-- Save festival campaign metadata and product mapping in one admin-verified transaction.
create or replace function public.admin_save_store_festival_campaign(
  p_campaign_id uuid,p_title text,p_subtitle text,p_image_url text,
  p_start_date date,p_end_date date,p_is_active boolean,p_sort_order integer,p_product_ids uuid[]
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_id uuid; v_title text:=btrim(coalesce(p_title,''));
begin
  if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required.'; end if;
  if char_length(v_title) not between 3 and 100 then raise exception 'Festival name 3 se 100 characters ka hona chahiye.'; end if;
  if p_start_date is null or p_end_date is null or p_end_date<p_start_date then raise exception 'Festival dates valid nahi hain.'; end if;
  if coalesce(array_length(p_product_ids,1),0) not between 1 and 100 then raise exception 'Kam se kam ek aur maximum 100 products select karein.'; end if;
  if exists(select 1 from unnest(p_product_ids) requested(product_id) left join public.store_products p on p.id=requested.product_id where p.id is null) then raise exception 'Selected product catalogue mein nahi mila.'; end if;
  if p_campaign_id is null then
    insert into public.store_festival_campaigns(title,subtitle,image_url,start_date,end_date,is_active,sort_order,created_by,updated_at)
    values(v_title,nullif(btrim(coalesce(p_subtitle,'')),''),nullif(btrim(coalesce(p_image_url,'')),''),p_start_date,p_end_date,coalesce(p_is_active,true),coalesce(p_sort_order,0),auth.uid(),now())
    returning id into v_id;
  else
    update public.store_festival_campaigns set title=v_title,subtitle=nullif(btrim(coalesce(p_subtitle,'')),''),image_url=nullif(btrim(coalesce(p_image_url,'')),''),start_date=p_start_date,end_date=p_end_date,is_active=coalesce(p_is_active,true),sort_order=coalesce(p_sort_order,0),updated_at=now()
    where id=p_campaign_id returning id into v_id;
    if v_id is null then raise exception 'Festival campaign nahi mila.'; end if;
  end if;
  delete from public.store_festival_campaign_products where campaign_id=v_id;
  insert into public.store_festival_campaign_products(campaign_id,product_id,sort_order)
  select v_id,requested.product_id,(requested.ordinality-1)::integer
  from unnest(p_product_ids) with ordinality as requested(product_id,ordinality);
  return jsonb_build_object('ok',true,'campaign_id',v_id);
end;
$function$;
revoke all on function public.admin_save_store_festival_campaign(uuid,text,text,text,date,date,boolean,integer,uuid[]) from anon, public;
grant execute on function public.admin_save_store_festival_campaign(uuid,text,text,text,date,date,boolean,integer,uuid[]) to authenticated;
