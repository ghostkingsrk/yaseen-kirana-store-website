-- Cover the new customer Khata foreign keys with indexes for future admin/account growth.
create index if not exists store_debtor_customer_accounts_approved_by_idx
  on public.store_debtor_customer_accounts(approved_by) where approved_by is not null;
create index if not exists store_debtor_customer_requests_ledger_entry_id_idx
  on public.store_debtor_customer_requests(ledger_entry_id) where ledger_entry_id is not null;
create index if not exists store_debtor_customer_requests_reviewed_by_idx
  on public.store_debtor_customer_requests(reviewed_by) where reviewed_by is not null;
