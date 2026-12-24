-- Preserve an audit marker when a shopkeeper manually deletes a Khata receipt photo.
alter table public.store_debtor_ledger
  add column if not exists receipt_deleted_at timestamptz,
  add column if not exists receipt_deleted_by uuid references auth.users(id) on delete set null;

create index if not exists store_debtor_ledger_receipt_deleted_idx
  on public.store_debtor_ledger(receipt_deleted_at)
  where receipt_deleted_at is not null;
