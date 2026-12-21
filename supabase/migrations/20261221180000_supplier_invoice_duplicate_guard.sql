-- Prevent a supplier invoice from being recorded twice.
-- Existing duplicate audit returned zero conflicting supplier/invoice pairs.
create unique index if not exists store_inventory_purchases_supplier_invoice_uidx
on public.store_inventory_purchases (lower(btrim(supplier_name)), lower(btrim(invoice_number)))
where nullif(btrim(invoice_number), '') is not null;

comment on index public.store_inventory_purchases_supplier_invoice_uidx
is 'Prevents duplicate supplier invoice records for the same normalized supplier and invoice number.';