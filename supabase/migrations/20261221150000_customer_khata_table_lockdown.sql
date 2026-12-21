-- Customer and request rows are exposed only through the authenticated Edge Function.
-- In particular, never let browser/mobile clients select the bcrypt PIN hash.
revoke all on public.store_debtor_customer_accounts from anon, authenticated;
revoke all on public.store_debtor_customer_sessions from anon, authenticated;
revoke all on public.store_debtor_customer_requests from anon, authenticated;
