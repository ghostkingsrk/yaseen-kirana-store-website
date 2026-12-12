-- Packaging verification for customer orders.
-- Reuse the existing packing_checklist / packing_verified_at fields and make
-- packing a server-enforced prerequisite for dispatch or pickup completion.

alter table public.store_orders
  add column if not exists packing_bag_count integer not null default 0
    check (packing_bag_count >= 0 and packing_bag_count <= 1000),
  add column if not exists packing_note text;

create or replace function public.reset_store_order_packing_after_item_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
begin
  v_order_id := coalesce(NEW.order_id, OLD.order_id);
  update public.store_orders
     set packing_checklist = '[]'::jsonb,
         packing_verified_at = null,
         packing_verified_by = null,
         packing_bag_count = 0,
         packing_note = null,
         updated_at = now()
   where id = v_order_id;
  if TG_OP = 'UPDATE' and OLD.order_id is distinct from NEW.order_id then
    update public.store_orders
       set packing_checklist = '[]'::jsonb,
           packing_verified_at = null,
           packing_verified_by = null,
           packing_bag_count = 0,
           packing_note = null,
           updated_at = now()
     where id = OLD.order_id;
  end if;
  return coalesce(NEW, OLD);
end;
$$;

drop trigger if exists trg_reset_store_order_packing_after_item_change on public.store_order_items;
create trigger trg_reset_store_order_packing_after_item_change
after insert or update or delete on public.store_order_items
for each row execute function public.reset_store_order_packing_after_item_change();

create or replace function public.admin_update_order_packing(
  p_order_id uuid,
  p_checklist jsonb,
  p_bag_count integer default 0,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_item_count integer;
  v_input_count integer;
  v_verified_count integer;
  v_checklist jsonb;
  v_complete boolean;
  v_order public.store_orders%rowtype;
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

  select * into v_order
    from public.store_orders
   where id = p_order_id
   for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.order_status in ('completed','cancelled') then
    raise exception 'Completed ya cancelled order ki packing edit nahi ho sakti.';
  end if;

  select count(*) into v_item_count
    from public.store_order_items i where i.order_id = p_order_id;
  v_input_count := jsonb_array_length(p_checklist);
  if v_item_count = 0 or v_input_count <> v_item_count then
    raise exception 'Har order item ki packing entry zaroori hai. Order refresh karke dobara try karein.';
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
      left join public.store_order_items i
        on i.id = x.item_id and i.order_id = p_order_id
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
    ) order by i.id), '[]'::jsonb),
    count(*) filter (where x.packed_quantity = i.quantity)
  into v_checklist, v_verified_count
  from public.store_order_items i
  join jsonb_to_recordset(p_checklist) as x(item_id uuid, packed_quantity numeric)
    on x.item_id = i.id
  where i.order_id = p_order_id;

  v_complete := v_verified_count = v_item_count;
  update public.store_orders
     set packing_checklist = v_checklist,
         packing_verified_at = case when v_complete then now() else null end,
         packing_verified_by = case when v_complete then v_uid else null end,
         packing_bag_count = p_bag_count,
         packing_note = nullif(trim(coalesce(p_note,'')), ''),
         updated_at = now()
   where id = p_order_id;

  return jsonb_build_object(
    'ok', true,
    'packing_complete', v_complete,
    'verified_items', v_verified_count,
    'total_items', v_item_count,
    'packing_checklist', v_checklist,
    'packing_verified_at', case when v_complete then now() else null end,
    'packing_bag_count', p_bag_count,
    'packing_note', nullif(trim(coalesce(p_note,'')), '')
  );
end;
$$;

revoke all on function public.admin_update_order_packing(uuid,jsonb,integer,text) from public, anon;
grant execute on function public.admin_update_order_packing(uuid,jsonb,integer,text) to authenticated;

create or replace function public.enforce_store_order_packing_before_dispatch()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_total_items integer;
  v_verified_items integer;
begin
  if new.order_status is distinct from old.order_status
     and new.order_status in ('out_for_delivery','completed')
     and old.order_status not in ('out_for_delivery','completed') then
    select count(*) into v_total_items
      from public.store_order_items i where i.order_id = new.id;
    select count(*) into v_verified_items
      from public.store_order_items i
      join jsonb_to_recordset(coalesce(new.packing_checklist,'[]'::jsonb))
        as x(item_id uuid, packed_quantity numeric)
        on x.item_id = i.id
     where i.order_id = new.id and x.packed_quantity = i.quantity;

    if v_total_items = 0
       or new.packing_verified_at is null
       or v_verified_items <> v_total_items
       or jsonb_array_length(coalesce(new.packing_checklist,'[]'::jsonb)) <> v_total_items then
      raise exception 'Pehle Packaging Verification mein saare items tick karke packing complete karein.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_store_order_packing_before_dispatch on public.store_orders;
create trigger trg_enforce_store_order_packing_before_dispatch
before update of order_status on public.store_orders
for each row execute function public.enforce_store_order_packing_before_dispatch();

create or replace function public.admin_list_store_orders()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare result jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then raise exception 'Admin access required.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'customer_name', o.customer_name,
    'customer_mobile', o.customer_mobile, 'order_type', o.order_type,
    'delivery_address', o.delivery_address, 'pickup_time', o.pickup_time,
    'delivery_slot_label', o.delivery_slot_label,
    'payment_method', o.payment_method, 'payment_status', o.payment_status,
    'payment_reference', o.payment_reference, 'paid_at', o.paid_at,
    'packing_preference', o.packing_preference, 'packing_checklist', o.packing_checklist,
    'packing_verified_at', o.packing_verified_at, 'packing_verified_by', o.packing_verified_by,
    'packing_bag_count', o.packing_bag_count, 'packing_note', o.packing_note,
    'order_status', o.order_status,
    'subtotal', o.subtotal, 'delivery_charge', o.delivery_charge, 'total', o.total,
    'customer_note', o.customer_note, 'created_at', o.created_at, 'delivery_otp', o.delivery_otp,
    'customer_latitude', o.customer_latitude, 'customer_longitude', o.customer_longitude,
    'delivery_location', (select jsonb_build_object('latitude', t.latitude, 'longitude', t.longitude, 'updated_at', t.updated_at)
      from public.store_delivery_tracking t where t.order_id = o.id),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', i.id, 'product_id', i.product_id, 'product_name', i.product_name, 'unit', i.unit,
      'quantity', i.quantity, 'unit_price', i.unit_price, 'line_total', i.line_total
    ) order by i.id) from public.store_order_items i where i.order_id = o.id), '[]'::jsonb)
  ) order by o.created_at desc), '[]'::jsonb)
  into result
  from (select * from public.store_orders order by created_at desc limit 100) o;
  return result;
end;
$function$;

revoke all on function public.admin_list_store_orders() from public, anon;
grant execute on function public.admin_list_store_orders() to authenticated;
