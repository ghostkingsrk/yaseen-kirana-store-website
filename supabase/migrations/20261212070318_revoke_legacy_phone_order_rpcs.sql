-- Disable obsolete phone-number-only order lookup and cancellation endpoints.
-- The storefront now uses device-saved order IDs plus the access-key RPCs.
revoke execute on function public.get_customer_store_orders(text) from public, anon, authenticated;
revoke execute on function public.customer_cancel_store_order(uuid, text) from public, anon, authenticated;
