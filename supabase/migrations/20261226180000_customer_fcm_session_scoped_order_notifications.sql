-- Bind order-status push delivery to the exact active shopping-account session.
-- Anonymous device tokens remain eligible for store-wide campaigns.
alter table public.store_fcm_tokens
  add column if not exists customer_session_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'store_fcm_tokens_customer_session_id_fkey'
      and conrelid = 'public.store_fcm_tokens'::regclass
  ) then
    alter table public.store_fcm_tokens
      add constraint store_fcm_tokens_customer_session_id_fkey
      foreign key (customer_session_id)
      references public.store_customer_sessions(id)
      on delete set null;
  end if;
end
$$;

create index if not exists store_fcm_tokens_active_customer_session_idx
  on public.store_fcm_tokens(customer_session_id)
  where role = 'customer' and is_enabled = true and customer_session_id is not null;

comment on column public.store_fcm_tokens.customer_session_id is
  'Shopping-account session allowed to receive order-status push notifications; NULL means no order push association.';
