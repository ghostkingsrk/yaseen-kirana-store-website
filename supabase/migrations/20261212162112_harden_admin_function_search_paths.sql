-- Remove the mutable public schema from SECURITY DEFINER search paths.
alter function public.admin_edit_store_order_bill(uuid, jsonb, text) set search_path to '';
alter function public.admin_update_counter_sale_packing(uuid, jsonb, integer, text) set search_path to '';
