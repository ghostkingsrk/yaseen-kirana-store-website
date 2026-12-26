# Production Backup & Recovery Runbook

**Project:** Yaseen Kirana Store  
**Supabase project ref:** `ijlakzfwilussjrrkpfr`  
**Status:** Operational runbook; no backup or restore was executed by this change.  
**Safety:** Production data exports contain customer information and authentication material. Never commit backup files, connection strings, API keys, access tokens, or Storage credentials to Git.

## 1. Current production snapshot (read-only audit, 2026-12-26)

- Supabase organization plan: Free. Supabase documents scheduled daily database backups for Pro, Team, and Enterprise; Free projects should regularly export their data and keep off-site copies.
- Storage inventory: 4 buckets, 22 objects, approximately 53.9 MB total:
  - `product-images`: public, 16 objects, approximately 34.3 MB.
  - `supplier-bills`: private, 5 objects, approximately 15.6 MB.
  - `khata-receipts`: private, 1 object, approximately 4.1 MB.
  - `store-complaint-photos`: private, 0 objects.
- A database dump does **not** include the actual Storage file bytes. It only contains Storage metadata. Storage objects must be exported separately.
- One active database cron job was found: `khata-receipt-expiry`, every 15 minutes. It has recent successful executions. Cron job definitions, Vault secrets, Edge Function deployments, and Auth/provider configuration need separate recovery notes; do not assume a database dump recreates them.

This inventory is a point-in-time snapshot, not a permanent expected object count.

## 2. Recommended backup policy

Until an off-site automation destination is deliberately configured:

1. Take a full manual backup at least weekly.
2. Take an additional backup immediately before any production migration, security-policy change, or major release that changes backend data structures.
3. Export all four Storage buckets in the same backup window.
4. Keep at least two encrypted copies in separate locations where possible (for example, an encrypted computer drive and a separately stored encrypted USB drive). Prefer local/offline copies so the backup process has ₹0 recurring cost. A cloud copy is optional only when the user already has a genuinely free account/storage allowance and the copy can be encrypted before upload; never start a paid trial, upgrade, or paid storage service for this project.
5. Keep a dated backup manifest containing the backup time, project ref, CLI version, file names, file sizes, and SHA-256 checksums. Do not put credentials or customer data in the manifest.
6. Do not treat a successful export as a proven backup until a restore has been tested in an isolated local or non-production environment.

## 3. Database export (operator-run)

### Prerequisites

- A trusted computer with Docker and the current Supabase CLI installed.
- A database connection string copied from the Supabase Dashboard **Connect** panel.
- A private backup directory on encrypted storage.
- Sufficient free disk space.

Do not paste the connection string into Git, chat, shell scripts committed to the repository, or screenshots. Do not use a service-role key as a substitute for the database password.

### Export

Run from a private working directory, not inside the Git repository. Use the official Supabase CLI dump flow:

```sh
set -euo pipefail
umask 077
BACKUP_ROOT="$HOME/yaseen-secure-backups"
BACKUP_DIR="$BACKUP_ROOT/$(date -u +%Y-%m-%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
cd "$BACKUP_DIR"
read -rsp "Supabase database connection string: " SUPABASE_DB_URL
echo
trap 'unset SUPABASE_DB_URL' EXIT
supabase --version
supabase db dump --remote="$SUPABASE_DB_URL" -f roles.sql --role-only
supabase db dump --remote="$SUPABASE_DB_URL" -f schema.sql
supabase db dump --remote="$SUPABASE_DB_URL" -f data.sql --use-copy --data-only \
  -x storage.buckets_vectors -x storage.vector_indexes -x storage.buckets_analytics
```

Keep the resulting files private and encrypt them before making a second copy. The default destination is a separate local/offline drive. Do not assume any cloud destination is free. The data dump contains sensitive authentication data such as password hashes, MFA factor secrets, and active refresh tokens.

The Supabase CLI uses a Postgres image through Docker for its dump operation. If Docker is unavailable (for example, in a restricted Android/Termux environment), run this procedure on a trusted computer or use an approved secure export workflow; do not attempt to work around it by exposing database credentials.

## 4. Storage object export

Export the bytes from every bucket separately:

- `product-images`
- `supplier-bills`
- `khata-receipts`
- `store-complaint-photos`

Supported operator choices:

- Use Supabase Dashboard **Storage → Files** to download objects, ensuring nested folders and every page of results are included; or
- Configure an S3-compatible client such as rclone/Cyberduck from **Storage → Configuration → S3**, then download each bucket to the private backup directory.

The three private buckets must remain private in the backup destination. Do not make them public to simplify exporting. Do not create or share S3 credentials in this repository. Verify the downloaded file count and total bytes against a fresh Storage inventory query before declaring the export complete.

## 5. Configuration and service inventory

Record/export these separately because a database dump alone is not a complete project recovery:

- Current Edge Function source and deployment names/versions.
- Auth settings, enabled providers, redirect URLs, email/phone settings, and leaked-password protection state.
- Storage bucket settings, file size/MIME restrictions, and Storage policies.
- Cron job names, schedules, active flags, and reviewed command definitions.
- Vault secret *names/purpose only*. Never put secret values in the manifest or Git.
- Project URL, enabled extensions, custom domains/DNS, webhooks, and required external service configuration.
- Website and Android repository SHAs corresponding to the backup.

The current `khata-receipt-expiry` cron job calls the `customer-khata` Edge Function with a private cleanup token. Preserve the job/function relationship and recreate the secret securely during a disaster-recovery exercise; do not copy its value into a backup manifest.

## 6. Backup verification checklist

A backup is **verified** only when all applicable checks pass:

- [ ] Database roles, schema, and data exports exist and are non-empty.
- [ ] Files are encrypted and stored outside the repository.
- [ ] Every Storage bucket has been exported, including private buckets.
- [ ] Storage file counts and byte totals match a fresh inventory snapshot.
- [ ] SHA-256 checksums have been recorded for each backup file.
- [ ] Edge Function, Auth, Storage, cron, and Vault configuration inventory is complete.
- [ ] A restore has been tested in an isolated environment.
- [ ] Restored table/schema counts, RLS policies, function grants, Storage metadata, and representative non-sensitive test flows have been checked.
- [ ] Backup retention and deletion dates are recorded.

## 7. Restore safety

**Never restore an old backup directly over the live production project as a test.** A restore replaces current database state and can discard orders, payments, Khata entries, customer registrations, and stock changes created after the backup.

Preferred sequence:

1. Restore into a local isolated Supabase stack or a separately approved non-production project.
2. Verify the PostgreSQL version and required extensions.
3. Restore database files using the current official Supabase restore guide.
4. Recreate required Auth/Storage policies and triggers, cron jobs, Vault secrets, Edge Functions, and external configuration as appropriate.
5. Restore Storage object bytes separately and verify private/public bucket behavior.
6. Run schema/RLS/RPC checks and non-production customer/admin smoke tests.
7. Record the restore result and any missing configuration.
8. Only plan a production recovery after an incident-specific review and explicit approval.

A new hosted Supabase project can incur charges. Do not create one or run a production restore without the owner's approval of the destination and any quoted cost.

## 8. Current gaps and next actions

- [ ] Perform the first operator-run encrypted database export.
- [ ] Export all Storage buckets and compare inventory.
- [ ] Create a non-secret configuration inventory for Auth, Storage, cron, Edge Functions, and Vault.
- [ ] Test a local isolated restore. Confirm Docker/CLI availability first.
- [ ] Decide whether a second encrypted offline drive is available. Consider cloud storage only if an existing free allowance is confirmed; do not create a paid account, start a paid trial, or enable a paid automation service. Do not schedule automation until credentials, encryption, retention, and failure alerts are designed.
- [ ] Review leaked-password protection and the public-callable customer RPCs separately; do not change permissions as part of backup setup.

## Official references

- [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups)
- [Supabase backup and restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
- [Supabase Storage: Download Objects](https://supabase.com/docs/guides/storage/management/download-objects)
- [Supabase Storage CLI](https://supabase.com/docs/reference/cli/supabase-storage)
- [Supabase Auth leaked-password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)


## 9. Khata receipt expiry — read-only operational check (2026-12-26)

A read-only production inspection confirmed the current retention workflow:

- Active Supabase Cron job `jobid=2` is scheduled every 15 minutes (`*/15 * * * *`). It POSTs to the `customer-khata` Edge Function with action `cleanup-expired-receipts` and a private token sourced from Vault. Do not copy or expose that token.
- The Edge Function checks the token through `verify_khata_receipt_cleanup_token`, selects up to 100 ledger entries with a non-null receipt path and expiry at/before current time, removes the Storage object, then clears only receipt path/upload/expiry metadata. The ledger entry and balance columns are not deleted or modified by this cleanup branch.
- Admin manual deletion separately records `receipt_deleted_at` and `receipt_deleted_by`; automatic expiry currently clears receipt metadata without writing those manual-deletion audit columns.
- Cron run history showed the latest 12 executions successful on the inspection date. The Edge Function logs also showed successful HTTP 200 responses at the sampled scheduled times. This confirms the scheduled invocation is functioning, but does not prove an expired object was physically deleted during those runs.
- A metadata-only aggregate showed 0 expired receipts awaiting cleanup, 1 unexpired receipt, 0 receipt paths missing expiry, and 0 stale expiry metadata at the time checked. No receipt path, customer identity, file contents, or individual ledger details were retrieved for this aggregate.

### Verification limits and follow-up

- No test receipt was uploaded, deleted, or altered; no customer data was used for a destructive test.
- To fully verify object deletion, use an isolated test receipt in a safe non-production environment or a dedicated operator-approved test account/file. Do not create a fake financial ledger entry in production just to test the cleanup.
- If an audit trail for automatic expiry is later required, add a distinct expiry marker/event with a migration after checking privacy, storage retry behavior, and the existing manual-delete semantics. Current requirement remains: remove only receipt photo/object and its receipt metadata after 30 days; preserve ledger, customer, amount, balance, and transaction history.
