-- Checkout now requires a verified shopping-account session.
-- The account checkout SECURITY DEFINER wrapper calls this function as its owner,
-- so the nested call remains valid while direct legacy guest checkout is disabled.
revoke all on function public.place_store_order_with_offer_and_delivery_slot(
  text,text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) from public, anon, authenticated;

grant execute on function public.place_store_order_with_offer_and_delivery_slot(
  text,text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) to service_role;

comment on function public.place_store_order_with_offer_and_delivery_slot(
  text,text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) is 'Internal legacy checkout implementation; customer-facing checkout must use the account-session-validated wrapper.';
