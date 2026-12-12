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
     and new.order_status = 'completed'
     and new.order_type = 'home_delivery'
     and old.order_status <> 'out_for_delivery' then
    raise exception 'Home delivery order ko OTP verification se pehle complete nahi kar sakte. Pehle Out for Delivery karein.';
  end if;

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
