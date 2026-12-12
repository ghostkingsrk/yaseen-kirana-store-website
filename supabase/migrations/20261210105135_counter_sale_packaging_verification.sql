-- Item-wise packing verification for offline counter bills.
-- Restored from the live MY STORE schema so fresh database setups retain
-- the same server-side validation used by the website and native Admin app.

alter table public.store_counter_sales
  add column if not exists packing_checklist jsonb not null default '[]'::jsonb,
  add column if not exists packing_verified_at timestamptz,
  add column if not exists packing_verified_by uuid references auth.users(id) on delete set null,
  add column if not exists packing_bag_count integer not null default 0
    constraint store_counter_sales_packing_bag_count_check check (packing_bag_count >= 0 and packing_bag_count <= 1000),
  add column if not exists packing_note text;

create or replace function public.admin_update_counter_sale_packing(
  p_sale_id uuid,
  p_checklist jsonb,
  p_bag_count integer,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_item_count integer;
  v_input_count integer;
  v_verified_count integer;
  v_checklist jsonb;
  v_complete boolean;
begin
  if v_uid is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = v_uid
  ) then
    raise exception 'Admin access required.';
  end if;
  if p_bag_count is null or p_bag_count < 0 or p_bag_count > 1000 then
    raise exception 'Theli / katte ki ginti 0 se 1000 ke beech honi chahiye.';
  end if;
  if jsonb_typeof(p_checklist) <> 'array' then
    raise exception 'Packing checklist format invalid hai.';
  end if;

  perform 1 from public.store_counter_sales where id = p_sale_id for update;
  if not found then raise exception 'Counter bill not found.'; end if;

  select count(*) into v_item_count
    from public.store_counter_sale_items i where i.sale_id = p_sale_id;
  v_input_count := jsonb_array_length(p_checklist);
  if v_item_count = 0 or v_input_count <> v_item_count then
    raise exception 'Har counter bill item ki packing entry zaroori hai.';
  end if;

  if (
    select count(distinct x.item_id)
      from jsonb_to_recordset(p_checklist) as x(item_id uuid, packed_quantity numeric)
  ) <> v_item_count then
    raise exception 'Packing checklist mein duplicate ya missing item hai.';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_checklist) as x(item_id uuid, packed_quantity numeric)
      left join public.store_counter_sale_items i
        on i.id = x.item_id and i.sale_id = p_sale_id
     where i.id is null
        or x.packed_quantity is null
        or x.packed_quantity < 0
        or x.packed_quantity > i.quantity
  ) then
    raise exception 'Packed quantity ordered quantity se zyada ya invalid nahi ho sakti.';
  end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'item_id', i.id,
      'product_name', i.product_name,
      'unit', i.unit,
      'ordered_quantity', i.quantity,
      'packed_quantity', x.packed_quantity,
      'verified', x.packed_quantity = i.quantity
    ) order by i.created_at, i.id), '[]'::jsonb),
    count(*) filter (where x.packed_quantity = i.quantity)
  into v_checklist, v_verified_count
  from public.store_counter_sale_items i
  join jsonb_to_recordset(p_checklist) as x(item_id uuid, packed_quantity numeric)
    on x.item_id = i.id
  where i.sale_id = p_sale_id;

  v_complete := v_verified_count = v_item_count;
  update public.store_counter_sales
     set packing_checklist = v_checklist,
         packing_verified_at = case when v_complete then now() end,
         packing_verified_by = case when v_complete then v_uid end,
         packing_bag_count = p_bag_count,
         packing_note = nullif(trim(coalesce(p_note,'')), '')
   where id = p_sale_id;

  return jsonb_build_object(
    'ok', true,
    'packing_complete', v_complete,
    'verified_items', v_verified_count,
    'total_items', v_item_count,
    'packing_checklist', v_checklist,
    'packing_verified_at', case when v_complete then now() end,
    'packing_bag_count', p_bag_count,
    'packing_note', nullif(trim(coalesce(p_note,'')), '')
  );
end;
$function$;

revoke all on function public.admin_update_counter_sale_packing(uuid,jsonb,integer,text) from public, anon;
grant execute on function public.admin_update_counter_sale_packing(uuid,jsonb,integer,text) to authenticated;
