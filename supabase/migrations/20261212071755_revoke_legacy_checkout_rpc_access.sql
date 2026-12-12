-- Disable legacy client RPCs; current web and native clients use the combined offer + slot checkout.
-- Nested SECURITY DEFINER callers (WhatsApp import and the combined checkout RPC) continue to run as the function owner.
revoke execute on function public.get_available_store_delivery_slots(date, date) from public, anon, authenticated;
revoke execute on function public.place_store_order(text, text, text, text, text, text, text, jsonb, double precision, double precision) from public, anon, authenticated;
revoke execute on function public.place_store_order_with_delivery_slot(text, text, text, text, text, text, text, jsonb, double precision, double precision, jsonb, uuid) from public, anon, authenticated;
revoke execute on function public.place_store_order_with_offer(text, text, text, text, text, text, text, jsonb, double precision, double precision, boolean, uuid) from public, anon, authenticated;
revoke execute on function public.place_store_order_with_options(text, text, text, text, text, text, text, jsonb, double precision, double precision, jsonb) from public, anon, authenticated;
