-- This trigger function is invoked by the order-item trigger only, never by the API.
revoke execute on function public.reset_store_order_packing_after_item_change() from public, anon, authenticated;
