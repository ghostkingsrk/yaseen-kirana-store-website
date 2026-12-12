-- Retire legacy mobile-only endpoints that are not used by the current website or native app.
-- Monthly savings returned private purchase totals by phone number alone.
-- Group-buy flows are not exposed in the current customer/admin applications.
revoke execute on function public.get_customer_monthly_savings(text) from public, anon, authenticated;
revoke execute on function public.list_active_store_group_buy_campaigns(text) from public, anon, authenticated;
revoke execute on function public.join_store_group_buy(uuid, text, integer) from public, anon, authenticated;
revoke execute on function public.place_store_group_buy_order(uuid, text, text, text, text, text, text, text, jsonb, double precision, double precision, jsonb, uuid) from public, anon, authenticated;
