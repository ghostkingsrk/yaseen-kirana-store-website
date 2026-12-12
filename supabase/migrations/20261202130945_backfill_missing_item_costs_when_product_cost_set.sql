
create or replace function public.fill_missing_store_item_costs()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.purchase_cost is not null and new.purchase_cost is distinct from old.purchase_cost then
   update public.store_order_items set unit_cost=new.purchase_cost where product_id=new.id and unit_cost is null;
   update public.store_counter_sale_items set unit_cost=new.purchase_cost where product_id=new.id and unit_cost is null;
 end if;
 return new;
end $$;
drop trigger if exists trg_fill_missing_store_item_costs on public.store_products;
create trigger trg_fill_missing_store_item_costs after update of purchase_cost on public.store_products
for each row execute function public.fill_missing_store_item_costs();
