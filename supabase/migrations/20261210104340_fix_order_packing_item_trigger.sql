create or replace function public.reset_store_order_packing_after_item_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
begin
  if TG_OP = 'DELETE' then
    v_order_id := OLD.order_id;
  else
    v_order_id := NEW.order_id;
  end if;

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
  return null;
end;
$$;
