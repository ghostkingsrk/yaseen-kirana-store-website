-- Admin audit trail for unified customer account management.
-- No PINs, reset tokens, session tokens, or authentication secrets are stored here.
create table public.store_customer_account_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_admin_id uuid references auth.users(id) on delete set null,
  customer_account_id uuid references public.store_customer_accounts(id) on delete set null,
  action text not null check (action in (
    'pin_reset_issued',
    'pin_reset_rejected',
    'session_revoked',
    'khata_link_created'
  )),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index store_customer_account_audit_created_idx
  on public.store_customer_account_audit_logs(created_at desc);
create index store_customer_account_audit_customer_idx
  on public.store_customer_account_audit_logs(customer_account_id, created_at desc);

alter table public.store_customer_account_audit_logs enable row level security;
revoke all on public.store_customer_account_audit_logs from public, anon, authenticated;
grant all on public.store_customer_account_audit_logs to service_role;

comment on table public.store_customer_account_audit_logs is
  'Admin-only audit events for customer account actions. Never store PINs, reset codes, session tokens, or other authentication secrets.';
