
create or replace function public.get_customer_store_orders(
  p_mobile text,
  p_order_numbers bigint[] default '{}'::bigint[],
  p_order_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'order_number', o.order_number,
      'customer_name', o.customer_name,
      'order_type', o.order_type,
      'delivery_address', o.delivery_address,
      'pickup_time', o.pickup_time,
      'payment_method', o.payment_method,
      'payment_status', o.payment_status,
      'order_status', o.order_status,
      'subtotal', o.subtotal,
      'delivery_charge', o.delivery_charge,
      'total', o.total,
      'customer_note', o.customer_note,
      'created_at', o.created_at,
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'product_name', i.product_name,
          'unit', i.unit,
          'quantity', i.quantity,
          'unit_price', i.unit_price,
          'line_total', i.line_total
        ) order by i.id)
        from public.store_order_items i
        where i.order_id = o.id
      ), '[]'::jsonb)
    ) order by o.created_at desc
  ), '[]'::jsonb)
  from public.store_orders o
  where regexp_replace(coalesce(o.customer_mobile,''), '[^0-9]', '', 'g')
      = regexp_replace(coalesce(p_mobile,''), '[^0-9]', '', 'g')
    and length(regexp_replace(coalesce(p_mobile,''), '[^0-9]', '', 'g')) between 10 and 15
    and (
      o.id = any(coalesce(p_order_ids, '{}'::uuid[]))
      or o.order_number = any(coalesce(p_order_numbers, '{}'::bigint[]))
    )
  limit 20;
$$;

revoke all on public.store_orders from anon;
revoke all on public.store_order_items from anon;
grant select, insert, update, delete on public.store_orders to authenticated;
grant select, insert, update, delete on public.store_order_items to authenticated;
drop policy if exists "Admins can read store orders" on public.store_orders;
create policy "Admins can read store orders" on public.store_orders
for select to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
drop policy if exists "Admins can read store order items" on public.store_order_items;
create policy "Admins can read store order items" on public.store_order_items
for select to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
revoke execute on function public.get_customer_store_orders(text,bigint[],uuid[]) from public, authenticated;
grant execute on function public.get_customer_store_orders(text,bigint[],uuid[]) to anon;
