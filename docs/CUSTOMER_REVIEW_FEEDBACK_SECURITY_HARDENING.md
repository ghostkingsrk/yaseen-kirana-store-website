# Customer Review & Feedback Ownership Hardening — Audit and Implementation Plan

**Audit date:** 2026-12-26  
**Branch:** `main`  
**Scope:** Read-only source review; no production RPC, grant, schema, or customer-data changes.

## Source snapshot checked

- Website `index.html`, blob `6a5c195f6214fd2867cdde606ce6fd3cda73def2`
- `customer-account.js`, blob `4aa8e84d4c57d90361f0ae31e1595115750557c1`
- `supabase/functions/customer-account/index.ts`, blob `0da35a52521473731754194c97eff9615b256c92`
- Website `main` HEAD at audit start: `301526fef0ffa09c7faa729d3cb68d895b7c0d96`

## Confirmed current behavior

### Product review
The website calls `submit_store_product_review` with order UUID, product UUID, mobile number, rating, and review text. The client filters its UI to completed orders and products present in those orders, but these client-side checks are not a security boundary. The RPC's previously inspected server-side implementation validates completed order + normalized mobile + product membership, but does not bind the order to a verified customer-account session or a high-entropy guest access key.

### Order-linked feedback
The website calls `submit_store_customer_feedback` with feedback fields and optional order UUID. When an order is selected, the client only checks that a mobile number was entered; it sends no account session proof or guest order access key. Previously inspected RPC logic checks that the submitted mobile matches the referenced order, but does not prove account/session ownership.

### Existing stronger mechanisms to preserve
- Website customer account stores a session token in localStorage and exposes `window.yaseenCustomerAccount.getSessionToken()` / `.call()`.
- `customer-account.js` hashes session tokens with SHA-256 before server validation; Edge Function `requireCustomer()` validates sessions via `service_store_customer_validate_session`.
- Guest order access key is 32 random bytes encoded as 64 hex characters; website stores it under `yaseen_customer_order_access_key_v1`.
- Legacy-order claim action validates customer session and requires a 64-hex access key.
- Account order listing in the Edge Function requires a validated session and filters `store_orders.customer_account_id` to the session's customer ID.
- Restock alert is a separate mobile-based public opt-in flow; do not accidentally break or conflate it with order ownership.

## Risk and scope

Order UUID and mobile number are identifiers, not reliable secrets or ownership proof. If a caller can obtain another person's order ID and knows/guesses the mobile number, the present review/feedback validation may allow an order-linked submission as that customer. This is a verified design gap in the inspected validation contract; exploitability depends on order-ID exposure and other controls. Do not label it a confirmed live exploit without a controlled test.

## Safe target contract

1. **Account-owned order:** require a currently valid customer session proof; server-side session customer ID must equal `store_orders.customer_account_id`. Mobile must not substitute for this check.
2. **Guest/legacy order:** require the existing 64-hex high-entropy order access key; hash it server-side and compare against the stored order-access hash. Keep order UUID + mobile as supplemental matching only, not sole proof.
3. **Review:** additionally require completed status and that the product belongs to the order; keep rating/text limits, duplicate-review behavior, and moderation flow.
4. **Order-linked feedback:** enforce the same order ownership proof. Feedback without an order UUID may remain public if that is the intended business flow.
5. **Compatibility:** preserve guest checkout, legacy order binding/claim, account checkout, My Orders, review display/moderation, and feedback Admin notification. Update website and native Customer APK callers together if native callers are added/confirmed.
6. **Permissions:** do not revoke `anon` execute grants blindly; guest checkout and other public customer workflows may rely on them. Add server validation first and verify callers/tests before any grant change.

## Implementation and verification gates

- [ ] Identify exact current SQL migration definitions and function signatures for both RPCs, order-access table/columns, and session validation helper.
- [ ] Design backward-compatible RPC inputs for account session proof and guest access-key proof; reject missing proof for order-linked submissions.
- [ ] Add isolated tests for account owner success, wrong account rejection, expired/revoked session rejection, valid guest key success, wrong/missing guest key rejection, wrong mobile rejection, non-completed order rejection, unrelated product rejection, feedback with no order, and legacy/guest order compatibility.
- [ ] Test website UX and ensure no session token/access key is logged or included in user-facing errors.
- [ ] Inspect Native Customer APK for review/feedback RPC callers before changing shared RPC contract.
- [ ] Run available SQL/Edge/client checks and review GitHub Actions; clearly separate CI results from device verification.
- [ ] Only after source and isolated tests pass, prepare a production deployment plan. Do not apply production migration or deploy Edge Function without a separate safety review.

## Actions taken in this audit

Read-only source inspection only. No production database changes, function deployments, grant changes, customer/order reads, or real customer submissions were performed. The next implementation step is to retrieve the exact SQL migration/function definitions and establish isolated test coverage before editing the RPCs.

## Native Customer APK caller check (2026-12-26 follow-up)

- Native `main` HEAD: `2ba10a49aa64b2c9540e4b5f6705e1bf0da374c2`.
- Inspected `customer/src/main/java/in/yaseenkirana/customer/MainActivity.kt`, blob `971cda2f017e6826f9a823d0abc1c51e8cff3965` (281,521 characters).
- No calls to `submit_store_product_review`, `submit_store_customer_feedback`, or `subscribe_store_restock_alert` were found in that file. Native has review display/UI references, but these three website RPC submission flows are not currently called from the inspected Customer APK source. This is limited to the inspected main source file; confirm repo-wide before finalizing a shared RPC contract.
- RPC names present in the file (source inventory): none detected.

## Live database function-definition check (read-only, 2026-12-26)

The connected Supabase project was queried using catalog metadata and `pg_get_functiondef` only; no customer/order rows were queried or changed. Exact current signatures/behavior confirmed:

- `submit_store_product_review(uuid,uuid,text,integer,text)`: validates rating and text length; matches completed order UUID + normalized mobile; confirms product is in order; upserts pending review. It does not verify account session or guest access-key hash.
- `submit_store_customer_feedback(text,text,text,integer,text,uuid)`: validates name/mobile/type/rating/message; when order UUID is supplied, only checks order UUID + normalized mobile. No account session/access-key ownership proof.
- `bind_customer_order_access(uuid,text,text)`: hashes supplied access key and binds it after order UUID + normalized mobile match; refuses a different existing hash. Binding requires key length 32+, but does not itself establish account identity.
- `get_customer_store_orders_secure(text,text)`: guest order history requires matching normalized mobile and SHA-256 access-key hash; limit 30.
- Account checkout validates active, unexpired, unrevoked session hash and sets `store_orders.customer_account_id`.
- `service_store_customer_validate_session(text)` returns validated customer ID and mobile after active session/account checks; this is the trusted identity anchor for account-owned orders.
- `service_store_customer_claim_legacy_orders(text,text)` requires validated session hash and access key, then claims matching guest orders for that account.

The original review function is present in source migration `supabase/migrations/20261203031754_customer_reviews_and_restock_alerts.sql` (blob `46785c7c82369365ac0863131f2683c08029c2b8`). A direct fetch for likely newer account migration files returned 404 on the repository main branch, while the production database lists those migrations as applied. Before code changes, reconcile exact migration file paths/source history to avoid creating duplicate or out-of-order migration files.

## Revised implementation approach

- For account-owned orders, pass a customer session token through the trusted Edge Function/session validator and compare the returned customer ID to the order's `customer_account_id` inside the RPC; never accept a raw client-supplied customer ID as proof.
- For guest orders, require the 64-hex access key and compare its SHA-256 hash to `store_customer_order_access.access_key_hash`; ensure the order is not already owned by a different account.
- Avoid sending the raw access key into SQL logs or error messages. Prefer the existing customer-account Edge Function as a validation boundary for session tokens; the SQL function should receive only a hash or an authenticated proof contract.
- Keep the review and feedback RPCs' current validation/moderation/uniqueness behavior, and add proof checks before writes.
- Test all success/failure cases against isolated fixtures before production rollout. Production remains unchanged.

## RPC execute privilege confirmation (read-only)

Catalog privilege check confirmed all four reviewed functions are `SECURITY DEFINER`, owned by `postgres`, and executable by both `anon` and `authenticated`:

- `bind_customer_order_access(uuid,text,text)`
- `get_customer_store_orders_secure(text,text)`
- `submit_store_customer_feedback(text,text,text,integer,text,uuid)`
- `submit_store_product_review(uuid,uuid,text,integer,text)`

This confirms they are public-callable privileged RPC endpoints. It does not by itself prove a vulnerability; each function must validate caller proof and minimize returned data. Do not revoke guest-flow grants until an isolated compatibility test proves the replacement path.

## Migration source reconciliation and safe next-step blocker (2026-12-26)

- Production migration history confirms `20261225131837 unified_customer_identity_foundation` and `20261225131841 customer_account_checkout_and_recovery` are applied.
- The corresponding expected `supabase/migrations/<version>_<name>.sql` files were not retrievable from current website `main` at the expected paths (GitHub fetch returned 404); repository code search also returned no results for those migration names. This is a source-history mismatch to resolve, not proof that migrations are absent from production.
- Since the exact account/session table DDL, constraints, and migration source need to be reviewed before adding dependent SQL, I have not created a speculative migration or modified live functions. A new migration should be authored only after finding the canonical source and verifying local/remote schema alignment.
- Safe next work: search repository tree/history and migration artifacts for the missing SQL; inspect existing CI migration validation; if canonical definitions cannot be recovered, create a new forward-only migration that depends only on verified live catalog definitions and is reviewed/tested locally before any production apply.

## Source implementation prepared (2026-12-26)

### New forward-only migration authored on website `main`
- File: `supabase/migrations/20261226120000_harden_customer_review_feedback_order_ownership.sql`
- Commit: `1604ec967c7639c5a434b8fc6ac2afa59986d886`
- Adds proof-aware overloads for product review and order-linked feedback.
- Account-owned orders require a valid active/unrevoked/unexpired session token hashed server-side and its customer ID must equal `store_orders.customer_account_id`.
- Guest/legacy orders require the existing 64-hex device access key, SHA-256 matched against `store_customer_order_access`; mobile remains supplemental matching.
- Review keeps completed-order, product-in-order, rating/text limits and pending moderation.
- Feedback without an order remains available; order-linked feedback now needs ownership proof.
- Revokes execution of old identifier-only function signatures from public/anon/authenticated; grants the new proof-aware signatures to anon/authenticated so guest website flows remain possible but must prove possession.

### Website caller updated
- `index.html` now sends account session token plus saved guest access key for review, and for feedback sends both proof values when an order is selected.
- Commits: `c7faef5e3a2bdf6fb0b1452d97fe65c489454f1f`, followed by compatibility correction `8678546646571d269629cc1876638b762cd0d22c`.
- Sending both proofs supports account orders (server validates session) and older guest orders after login (server validates saved guest key), without letting one proof type bypass the other's order ownership rule.

### Verification status / production gate
- Source-level contract checked against current live function definitions and account/guest session mechanics.
- The new migration has NOT been applied to production; Edge Function not deployed; no customer/order submissions or data changes performed.
- No isolated Supabase database/test project was available in this task, so SQL execution and end-to-end account/guest tests remain pending. Do not claim build/CI/device verification yet.
- Required pre-deploy tests: correct account owner succeeds; different/expired/revoked session fails; account order without session fails; guest correct access key succeeds; missing/wrong guest key fails; mobile mismatch fails; incomplete order review fails; unrelated product review fails; order-linked feedback ownership enforced; general feedback without order still succeeds; legacy orders remain readable/claimable; old RPC signature denied; Admin review moderation and FCM feedback notification unchanged.


## Follow-up verification and token minimization (2026-12-26)

- Read-only live catalog inspection confirmed the migration's referenced columns and types exist: `store_orders.customer_account_id`, `store_customer_sessions.token_hash/customer_id/expires_at/revoked_at`, `store_customer_accounts.status`, `store_customer_order_access.order_id/customer_mobile/access_key_hash`, `store_order_items.order_id/product_id`, and the review/feedback insert columns.
- The live original feedback RPC confirmed the accepted feedback types are exactly `service`, `delivery`, `product`, `suggestion`, `other`; the new function retains this list. Original review RPC confirmed the completed-order, product-membership, rating/text and pending-upsert behavior copied into the overload.
- The account session table stores a 64-character SHA-256 token hash. To avoid sending the raw session token to the review/feedback RPC request body, the source was tightened: website now calls its existing `hashSession()` helper and sends `p_customer_session_hash`; SQL validates 64 lowercase hex characters and compares it to the active session hash. Raw token is no longer passed to these RPCs.
- Follow-up commits on `main`: migration token-minimization `94b2072bc5c72e0d3d618da98b0f894ca0fc8415`; website caller `0657470ef56f6be193f81c2eb1807bc292c782dc`.
- These were catalog/source checks only. No SQL execution of the new overloads, isolated fixture tests, CI run, production migration, Edge deployment, or real customer submission has occurred. Production remains unchanged.


## Additional validation pass (2026-12-26)

- Website CI workflow was extended with static assertions for the ownership migration: active/unexpired session checks, account-owner binding, guest-key hash verification, completed-order/product-membership review gates, legacy RPC revoke statements, and pinned empty search path.
- GitHub Actions run **466** for commit `bd642bb6ccba62f556b2015e4063fb019b6528b4` completed successfully. This verifies the repository's required feature markers and JavaScript syntax plus the new migration text assertions; it does **not** execute the SQL migration.
- Read-only live schema inspection reconfirmed all referenced columns and types, including `customer_account_id`, session `token_hash/expires_at/revoked_at`, guest `access_key_hash`, order item `product_id`, and review/feedback insert columns.
- Confirmed the website's existing `hashSession()` uses Web Crypto SHA-256 over the exact session token and lowercase hexadecimal output. The active `customer-account` Edge Function hashes that same token with SHA-256/lowercase hex before calling the session validator; this matches the new RPC comparison contract.
- Confirmed live `store_product_reviews_order_id_product_id_key` unique index exists, matching the migration's `ON CONFLICT(order_id,product_id)` target.
- The migration source was reviewed against the live original function definitions. Existing rating/text/name/mobile/type checks, completed-order and product-membership checks, pending-review upsert behavior, and feedback return shape are retained.
- No production migration, Edge deployment, customer/order data mutation, or real submission was performed. No isolated test database was available; SQL runtime and end-to-end tests remain a release blocker.


## Guest-key casing and test-environment check (2026-12-26)

- Read the live `bind_customer_order_access(uuid,text,text)` definition: it stores SHA-256 of the supplied access key exactly as received (case-sensitive).
- Inspected the current website generator in `index.html`: `ensureCustomerOrderAccessKey()` creates 32 random bytes and serializes each byte as two lowercase hexadecimal characters. The same persisted key is passed to the binder and the new review/feedback RPCs. Therefore the normal website-generated guest key matches the migration's lowercase-before-hash contract; no caller change is indicated by this casing check.
- The production session validator also confirms 64-character lowercase SHA-256 hex and checks active, unrevoked, unexpired sessions, consistent with the new RPC contract.
- Supabase project listing shows a separate project named `Yaseen Store Test`, but its status is `INACTIVE`. It was not started or modified. The active production project was queried read-only only.
- Remaining release blocker: restore/use an isolated test database and run SQL migration + account/guest positive/negative tests there before any production apply. No migration, deployment, or customer/order data change was made in this pass.


## Supabase advisor snapshot (2026-12-26, read-only)

- Security advisor reports 10 anon-callable `SECURITY DEFINER` functions. The legacy mobile-only `submit_store_product_review(uuid,uuid,text,integer,text)` and `submit_store_customer_feedback(text,text,text,integer,text,uuid)` are among them. This is expected to remain a known exposure until the prepared ownership migration is applied; the migration explicitly revokes those old signatures. Do not mark this issue closed based on source code or Build 466 alone.
- The advisor also reports 16 RLS-enabled tables without direct policies. Several are private/RPC-managed tables (including customer sessions, order access, audit logs and notifications); no policy changes were made because the intended access model must be checked table-by-table and broad policies could expose private data.
- Auth advisor reports leaked-password protection disabled. This is an account-level setting and was not changed.
- Performance advisor reports 13 foreign keys without covering indexes and 39 currently unused indexes. No index was added or removed: usage counters may be immature and schema changes need workload/constraint review first.
- All advisor checks were read-only. No production settings, grants, policies, indexes, functions, or data were changed.


## Main-only continuation update (2026-12-26)

- User explicitly confirmed that all project work must remain on the existing MAIN production project; do not create, start, or use a separate test project/environment. The previously noted inactive `Yaseen Store Test` project remains untouched.
- Read-only verification against active production confirms the new proof-aware RPC overloads are not yet present. Only the legacy identifier/mobile signatures currently exist, and both remain executable by `anon` and `authenticated`. The ownership migration has not been applied; this is still an open production risk, not a completed fix.
- Current website `main` `index.html` sends `p_customer_session_hash` and `p_guest_access_key` for both order review and order-linked feedback. This means the website caller contract now depends on the new SQL overloads; do not deploy the new caller/migration independently of the other.
- Static review found PostgreSQL three-valued-logic edge cases: `p_rating NOT BETWEEN ...` and `p_feedback_type NOT IN (...)` do not reject NULL by themselves. The prepared migration now explicitly rejects NULL ratings in both RPCs and NULL feedback types, and CI asserts these guards.
- Verification remains source/static only. No production migration, Edge deployment, customer/order data change, or real submission was performed. Production migration and end-to-end caller verification remain pending; no isolated test project will be created or used.


## Guest and account proof contract review (2026-12-26)

- Rechecked the current website guest-key generator: it creates 32 cryptographically random bytes and persists the 64-character lowercase hexadecimal value in `yaseen_customer_order_access_key_v1`.
- The live `bind_customer_order_access` RPC hashes the exact supplied key with SHA-256. The prepared review/feedback migration hashes the lowercase key with SHA-256; these contracts match the current lowercase generator. The customer-account legacy-claim Edge Function independently accepts 64 hex characters and lowercases before passing to the claim RPC.
- Rechecked the website account helper and Edge Function: both use Web Crypto SHA-256 and lowercase hex for session-token hashing, matching the prepared RPC's `store_customer_sessions.token_hash` lookup.
- Guest-key generator, binder hash, and account-session hashing were manually cross-checked against the live source and prepared SQL. An attempted extra CI assertion caused workflow runs 469–472 to fail before any job was exposed; those extra assertions were removed by restoring the last known-good workflow version. Build 473 (workflow run 51920322928) is the latest confirmed successful workflow: its syntax-check job passed the required storefront/admin feature checks and parsed all inline scripts. Build 468 also passed earlier; Builds 469–472 were failed attempts from the temporary extra assertions. Build 473 validates the restored workflow and checked source snapshot, but does not execute the SQL migration or prove production deployment.
- Production catalog still exposes only the legacy identifier/mobile RPC signatures to `anon`; no proof-aware overloads are installed. No production change was made.


## Production cutover readiness gate (2026-12-26)

### Verified against active production project `ijlakzfwilussjrrkpfr`

- Project status is `ACTIVE_HEALTHY`, PostgreSQL 17.12.
- Migration history currently ends at `20261225131844` (`customer_account_admin_audit_log`). The review/feedback ownership migration `20261226120000` is not applied.
- Live catalog contains only the legacy review RPC `(uuid,uuid,text,integer,text)` and feedback RPC `(text,text,text,integer,text,uuid)`. Both are `SECURITY DEFINER`, pin `search_path` to empty, and are executable by `anon` and `authenticated`.
- RLS is enabled on all seven inspected tables: customer accounts, sessions, guest order access, orders, order items, reviews, and feedback. Admin-only policies exist for feedback/orders/order-items/review management; approved reviews have a public read policy. No table policies were changed.
- Existing required columns and supporting indexes are present, including unique `(order_id, product_id)` review index, unique session token hash, and unique guest order-access order ID. `extensions.digest(text,text)` is present.
- Website `main` caller passes all proof parameters for both order review and feedback. Account session hash is SHA-256 lowercase hex; guest key is 32 random bytes encoded as 64 lowercase hex. Checkout binds the guest key to new orders; My Orders retries binding for saved legacy IDs.

### Cutover blocker and safe sequence

- The website repository currently exposes only syntax-check, Edge-function-check, and Android build workflows; no Cloudflare Worker deploy workflow is present in `.github/workflows`.
- The live Worker URL could not be inspected through the available read-only web access in this session. Therefore the deployed storefront version is not proven to include the proof-aware RPC parameters.
- Applying the migration before the live Worker is confirmed updated would revoke the old RPC contracts while stale browser code may still call them. This can interrupt customer review/feedback submissions.
- Do not apply the production migration until the live Worker is independently confirmed to send `p_customer_session_hash` and `p_guest_access_key` for both RPCs. Then apply the migration as a forward-only schema change, immediately verify both new signatures/grants and legacy revocation, and run a controlled non-customer-data smoke check. Never restore public EXECUTE on the identifier-only legacy functions as a rollback.
- No production DDL, privilege, policy, Edge Function, customer, order, review, or feedback changes were made during this readiness review.


## Follow-up verification (2026-12-26)

- Re-read the current main versions of index.html, customer-account.js, and supabase/functions/customer-account/index.ts. Both review and feedback callers still send p_customer_session_hash and p_guest_access_key; the account helper and Edge Function both use Web Crypto SHA-256 and lowercase hexadecimal output for session-token hashing.
- Confirmed the guest key generator uses 32 cryptographically random bytes encoded as 64 lowercase hexadecimal characters. This matches the migration's input format. The guest-key binder and the SQL hash comparison were previously cross-checked; no production rows were read or changed.
- Rechecked the live production RPC catalog read-only: only the legacy identifier/mobile signatures are installed, and both remain executable by anon and authenticated. The new proof-aware overloads remain unapplied.
- Rechecked Build 473 job details: syntax-check completed successfully, including storefront/admin inline-script parsing. The documentation-only commit 20c2c5380da2dbff263f4793d4743b5307644659 has no associated push workflow run.
- Attempted to inspect the public Worker URL using the available web access; it returned an internal access error. A direct network probe from the execution environment also failed at DNS resolution. Therefore the deployed Worker version remains unverified. No Cloudflare deployment tool or deployment workflow was found in the connected repository/tooling checks.
- No repository source code was changed in this follow-up. No migration, production DDL, grants, Edge Function deployment, Worker deployment, or customer/order/review/feedback data changes were performed.

### Current gate

Production migration remains blocked until a trustworthy deployment-side check confirms that the live Worker serves the proof-aware caller code. Repository main source correctness and successful static CI are not substitutes for that deployment confirmation.

## Additional cross-client audit — order access binding (2026-12-26)

A read-only review of all ten currently anon-executable SECURITY DEFINER functions identified a separate ownership weakness in the legacy `bind_customer_order_access(uuid,text,text)` contract:

- It accepted an order UUID, matching mobile number, and caller-chosen access key, but did not require an authenticated customer-account session or verify `store_orders.customer_account_id`.
- The website account-checkout path and native customer app both called this legacy RPC after creating an order. The same public contract could also attach a device key to an unbound historical order when the caller knew its order ID and mobile number.
- This undermines the intended “same high-entropy key already bound” protection in `service_store_customer_claim_legacy_orders`, because the public binder could create that binding using only order ID + mobile.
- Existing access-key rows are not changed by this finding. No order/customer data was read or modified.

### Forward-only source remediation prepared

- Added `20261226150000_harden_customer_order_access_binding.sql`. Its new four-argument RPC requires a valid 64-hex SHA-256 customer-session hash, active/unexpired session, active account, matching account-owned order, and matching mobile before binding the caller's 64-hex device key. It revokes the old three-argument binder.
- Website `index.html` now sends the session hash during account checkout and no longer attempts to claim unbound orders in the unauthenticated legacy My Orders path. Existing already-bound guest access remains readable.
- Native `StoreApi.kt` and customer `MainActivity.kt` now send the account session hash for order binding, product reviews, and order-linked feedback. General feedback sends no order proof because it is not linked to an order.
- Native source changes are on `main`; the Android release workflow was triggered and must be checked for a completed result before considering the APK source build verified.

### Cutover gates (not yet applied to production)

1. Verify the deployed Cloudflare Worker serves the updated website source.
2. Verify the native Android release workflow/build and decide rollout of the updated APK; older installed APKs still call the old three-argument binder and identifier-only review/feedback RPCs.
3. Review backward compatibility for older installed clients, especially their review/feedback and notification/complaint access flows.
4. Only then apply the proof-aware review/feedback and order-access migrations in the intended order and verify live signatures/grants.

The new migration is source-only at this point. No production DDL, function grants, RLS policies, Edge Function deployments, Worker deployments, or customer/order data were changed.

### Follow-up source verification (2026-12-26)

- Website source commit `8e58bd569180f97fa4aaaf3ac93d809b0b3773e0` updates checkout binding and removes unauthenticated auto-binding from the legacy My Orders path.
- Binding migration commit `4c7ea81133e57193be6a5c3ca3a6f904d7a6c432` now locks the verified customer session while binding and allows that verified owner to rotate the single device key. This supports recovery if an older vulnerable binder had already attached a different key.
- Website syntax workflow Build 475 and Build 476 both completed successfully. These runs parse storefront/admin JavaScript and check existing shopping controls; they do not execute SQL or deploy the Worker.
- Native main commits: `bbb143937d1a1b2a13c46109dca73e4e02d2b49b` (RPC client proof arguments), `831ccf8e46796466092778ec7be9e0ed33f6857b` (customer UI call sites), and `93f6e936f6c14947e3da20e848279b871879d8a7` (retry binding on session changes). The latest native release workflow run `51924776098` had core unit tests and Firebase configuration preparation completed; release compilation was still running at the time of this note.
- One intermediate native workflow run failed because the API method signature commit preceded the caller updates; the subsequent full-source run is the authoritative verification and remains pending.
- Production still exposes only the legacy three-argument binder, and the new four-argument binder plus proof-aware review/feedback RPCs are not installed. No production migration was applied.
