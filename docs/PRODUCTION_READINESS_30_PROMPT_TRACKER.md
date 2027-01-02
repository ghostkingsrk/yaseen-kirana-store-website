# Production Readiness — 30 Prompt Tracker

Last updated: 2027-01-02  
Scope: the active 27-item Part 3 shortlist only. Paid/scale-dependent autoscaling, database read replicas and table partitioning were removed from the active scope at the user's direction. This is not a restart of the 78-prompt audit.

## Status key
- **Verified** — implementation evidence found in current source; still subject to production/device behaviour where applicable.
- **Partial** — implementation exists but coverage or proof is incomplete.
- **Needs audit** — no reliable current-source evidence yet.
- **Deferred** — infrastructure/cost/scale dependent; do not add paid services without explicit approval.
- **Not applicable** — the named technology/architecture is not used in that surface.

## Current progress — active 27-prompt scope

| # | Prompt | Current status | Evidence / next action |
|---:|---|---|---|
| 1 | Browser caching | Partial | `_headers` now applies short-lived static asset caching and no-store/no-cache rules to Admin, bills and HTML; CI asserts these rules. Verify live Worker responses separately. |
| 2 | Parallel API calls | Verified | Storefront \`loadStore()\` and Admin \`loadAll()\` use parallel requests. |
| 3 | Virtual scrolling | Partial | Native customer/Admin use Compose \`LazyColumn\`/keyed lazy items; storefront renders product cards into DOM. Evaluate a safe web strategy for large catalogs. |
| 4 | Duplicate-request prevention | Partial — improved | Commit \`55a760998ebf98fc4935bce1becb72fab8409aeb\` adds shared in-flight request guards to six storefront refresh paths. Commit \`b90f8e0a107eace0ea6029377fce968fe97bdf90\` pauses periodic polling while the page is hidden. Browser runtime/load verification remains. |
| 5 | Error states with retry | Partial | Retry/error states exist in storefront and native screens; audit all high-value flows for consistency. |
| 6 | Button-click feedback | Partial | Loading labels/disabled states and Admin feedback exist; audit remaining actions and duplicate-submit paths. |
| 7 | Shared design tokens | Partial | Existing design variables/theme system exists; measure coverage across website and APKs. |
| 8 | Colour contrast | Partial | Replaced legacy `#777` muted text with `#666` and added WCAG AA ratio regression checks for common paper/white surfaces; full component/state audit remains. |
| 9 | Keyboard navigation | Partial | Customer and Admin web CSS include `:focus-visible`; CI checks presence. Full tab order, dialogs/menus and native accessibility still need review. |
| 10 | Reduced-motion support | Partial | Customer and Admin web CSS include `prefers-reduced-motion:reduce` and CI asserts it; audit all animation paths and native Compose motion remains. |
| 11 | Scroll-position preservation | Partial | Storefront stock/order refresh code preserves anchors in key views; verify other rerender paths. |
| 12 | CSRF protection | Verified — token-based/no ambient-cookie mutations | Reviewed all 8 deployed Edge Function entrypoints. Browser state-changing Edge Functions enforce the fixed production Origin; notifications and complaints also check Origin on POST. Photo-search endpoints are intentionally public, use no ambient browser credentials, validate payloads and apply shared database-backed rate limits. Website direct PostgREST calls use explicit bearer headers rather than ambient cookies. Native Origin-less requests remain supported where required. This addresses classic CSRF exposure; CORS is not treated as authentication. |
| 13 | Content Security Policy | Partial | `_headers` sets `frame-ancestors 'none'`, `object-src 'none'`, and `base-uri 'self'`; this is a deliberately limited CSP, not a complete script/style/connect policy. Verify live Worker headers and expand safely. |
| 14 | Server validation | Partial — additional Khata amount bounds enforced | Migration `20261227081939_harden_customer_review_feedback_order_ownership` is applied in production. Live function inspection confirms 8-argument review/feedback RPCs require account session hash or 64-hex guest access key; legacy 5-/6-argument identifier-only overloads have anon/authenticated execution revoked. Website `index.html` calls the proof-aware overloads. Remaining financial, order, stock and Khata mutations still need audit. |
| 15 | Refresh-token rotation | Partial | Native secure session restore exists; verify actual refresh rotation/revocation semantics and web account handling. |
| 16 | Upload type/size checks | Partial — hardened | Khata receipts (4 MB), customer complaint photos (5 MB), supplier bill scan images (9 MB decoded), and active/legacy customer photo-search inputs validate actual JPEG/PNG/WEBP signatures against declared MIME types before storage/AI processing. Other upload endpoints remain to audit. Commits: `498de63`, `b1bfc67`, `8b6ccf5`, `bba855c`, `dfa8460`, `ba18086`, `dae0eb7`, `60e81c4`, `b277095`, `df78aae`. |
| 17 | One-time reset links | Verified | Existing reset flow uses one-time/expiring tokens; re-check backend invalidation semantics during security pass. |
| 18 | HTTPS | Verified | Production Supabase and storefront endpoints use HTTPS. |
| 19 | Exponential backoff | Partial | Native StoreApi applies bounded 250/500 ms retry delays (capped at 2 s) to transient GET I/O/408/429/5xx failures; unit tests and Android CI passed. Other clients remain unaudited. |
| 20 | Object storage | Verified | Supabase Storage is used for product/receipt/bill media. |
| 21 | Backpressure | Partial — improved | Admin native `loadAll` limits concurrent data calls to 4; Customer native startup catalog load now limits its five parallel requests to 3 with a coroutine semaphore (commit `1350525`). Storefront single-flight/polling guards and Admin bulk action safeguards also exist. Broader background-work and large-catalog audit remains. |
| 22 | Graceful shutdown | Not applicable | Current repos use mobile apps, static/Worker delivery and serverless Edge Functions; no long-running owned process/worker loop to gracefully shut down was identified. Revisit if architecture changes. |
| 23 | React error boundaries | Not applicable | Website and native apps are not React applications; use equivalent JS/Compose error containment where needed. |
| 24 | Dead-letter queue | Not applicable | No queue consumer or asynchronous job queue exists in the current repo architecture; do not add queue infrastructure without a demonstrated job pipeline. |
| 25 | Uptime alerts | Partial | Free GitHub Actions scheduled checks verify storefront and Supabase Auth health every six hours; failure notification depends on GitHub notification settings and coverage is limited. |
| 26 | Versioned migrations | Verified | Supabase migrations are versioned in the repository. |
| 27 | Load testing | Partial — low-volume smoke test passed | Read-only GitHub Actions concurrency smoke test `53266801271` passed (15 storefront GETs in three batches of five). This is a low-volume availability/concurrency check, not a stress/load test or measured capacity baseline; no separate test project or paid service was introduced. |

## 10-step challenge — execution notes

### Step 1: CSRF + server-side validation (security audit substantially complete; validation coverage follow-up remains)

- Rechecked website and Native repository branch heads; both remain on the existing `main` branches. No branch switch or production data mutation was performed.
- Confirmed the customer review/feedback ownership-hardening migration is present in source and applied in production as version `20261227081939`.
- Read-only live SQL inspection confirmed the proof-aware 8-argument review/feedback RPC overloads require the customer session hash or guest access key; legacy identifier-only overloads have execution revoked for `anon` and `authenticated`.
- Confirmed current website callers send `p_customer_session_hash` and `p_guest_access_key` for both review and order-linked feedback.
- CSRF assessment: website direct RPC uses explicit bearer Authorization headers; the inspected account/Khata Edge Functions enforce the fixed website Origin on browser POST and preflight while permitting Origin-less native clients. This reduces classic ambient-cookie CSRF exposure but does not make CORS a substitute for authentication. Complete state-changing endpoint inventory is still required before marking prompt 12 fully verified.
- No code or production changes were needed for this verified slice. Continue auditing remaining mutation endpoints before closing Step 1.
- Completed a read-only live inventory of public SECURITY DEFINER mutation RPCs. Customer order binding, cancellation, order lookup, account checkout, reviews and feedback require an order access-key hash and/or active customer-session hash; legacy identifier-only review/feedback overloads and the legacy 3-argument order-binding overload have execution revoked for `anon` and `authenticated`.
- Audited exposed admin financial/order/stock/Khata mutation RPCs: authenticated admin membership is checked in each exposed function (direct `store_admin_users` membership checks or `is_store_admin()`); high-value write tables have RLS policies limited to authenticated admins. No anon direct-write policy was found for the inspected orders, order items, counter sales/items, debtor ledger/accounts, supplier purchases/payments, or product writes.
- Public restock-alert RPC accepts a mobile number and only creates/resets a pending subscription for an available catalogue product; it does not expose ledger/order data or perform a financial/stock mutation. Keep it on the abuse/rate-limit review list, not as an authorization bypass.
- Prompt 12 is now verified. Prompt 14 remains partial until direct PostgREST write paths and the remaining business-level validation constraints are checked end-to-end; no risky schema/permission changes were made.
- Reviewed current Admin direct-write paths in `admin/index.html`: product, delivery-slot, shop-control, theme, offer, banner and campaign mutations are authenticated Admin-client writes behind Admin-only RLS; order-status bulk writes are guarded by the database order-lifecycle and packing triggers; order payment/financial state is otherwise routed through dedicated admin RPCs. This is a verified authorization boundary, but direct-write business-rule coverage still needs per-table constraint/trigger review before prompt 14 can be marked fully verified.


### Step 1 follow-up — Live catalog validation/constraint inventory (read-only, 2026-12-31)

- Queried live `information_schema.columns`, `pg_constraint`, and `information_schema.triggers` for `store_products`, `store_product_pricing`, `store_product_price_options`, `store_offers`, `store_delivery_slots`, `store_delivery_settings`, `store_banners`, and `store_categories`.
- Required columns and defaults exist, but the inspected tables returned no CHECK/UNIQUE/PRIMARY/FOREIGN constraints in the queried constraint inventory. Current triggers found: category hierarchy enforcement and product cost fill; no trigger-level numeric range validation surfaced for product prices, stock, pricing option amounts, or offer reward/minimum amounts.
- This confirms website Admin client-side validation cannot be treated as server-side validation: authenticated direct writes can still need DB-level business constraints and transaction-safe product/pricing persistence. No production DDL or data changed. Proposed DB constraints/RPC should be prepared as migration, reviewed for existing data compatibility, and applied only with explicit user approval.

### Step 1 follow-up — Admin offer save failure safety (2026-12-31)

- Updated the Admin offer workflow to validate title/minimum/reward values before writes, capture currently active offer IDs, insert the new offer as inactive first, then deactivate previous offers and activate the new row.
- If draft insertion fails, existing active offer remains untouched. If old-offer deactivation fails, the draft is deleted. If new activation fails, the code attempts to restore the previously active rows by their captured IDs and removes the draft; any restore/delete failure is surfaced as an explicit warning rather than silently reported as success.
- Website Admin source commit: `3957712` (initial failure-safe sequence), follow-up `86bf7e2` (restore by captured active IDs).
- This is client-side compensating logic, not a database transaction. Network interruption or RLS/DB failure can still leave an inconsistent state; a server-side atomic RPC would be the stronger final solution and needs schema/security review. Do not count Step 1 complete yet.

## Recent implementation commits

- `d6397bf` — enforce fixed-origin CORS preflight checks in customer-account Edge Function.
- `f075893` — enforce fixed-origin CORS preflight checks in customer-khata Edge Function.
- `ad417a5` — enforce fixed-origin CORS preflight checks in supplier-bill-name Edge Function.
- CI for all three commits: Admin/Storefront JavaScript syntax checks and Supabase Edge Function type checks passed.

- \`55a760998ebf98fc4935bce1becb72fab8409aeb\` — single-flight guards for storefront store load, stock refresh, shop status, delivery settings, notifications and My Orders.
- \`b90f8e0a107eace0ea6029377fce968fe97bdf90\` — pause recurring storefront polling while document is hidden.
- \`85f8f8eea022f2a66adc7c3cc36d7b03d045c000\` — add CI regression assertions for single-flight guards and hidden-tab polling.

- `c5f8a37` — website invoice now suppresses both payment QR and Pay Now on cancelled/canceled orders; paid invoices also suppress Pay Now. Workflow assertion added in `5d8ecbfd`; JavaScript syntax/feature checks passed.
- `d631d36` — Admin category thumbnails defer offscreen loading and async decode; CI assertions added in `0b6825c` and passed in run `52684108623`.
- `fe306e2` — storefront CI now asserts product/category/festival/banner images retain lazy loading and async decoding. Run `52698989335` is pending at tracker update time; do not count these new assertions as verified until it passes.
- `2a7a528` — Customer Android photo-search decoded/scaled bitmaps are recycled in `finally` paths to reduce memory pressure on failure. Signed Customer + Admin release workflow `52694935142` passed.

## Safety / scope

- Work only on the existing production repositories and \`main\` branch.
- Do not create a separate test project or modify production customer/order/Khata data for audit purposes.
- Do not introduce paid infrastructure; mark it deferred.
- Preserve completed UI polish and existing features. Prefer targeted changes over rewrites.
- A source commit or green syntax check is not proof of runtime correctness; record device/browser verification separately.

- Follow-up direct-write validation audit (2026-12-31): read-only production catalog of constraints/triggers for `store_products`, `store_product_pricing`, `store_product_price_options`, `store_categories`, `store_banners`, `store_offers`, `store_delivery_slots`, and `store_delivery_settings` found no CHECK/UNIQUE/PRIMARY/FOREIGN KEY constraints in the returned set; only the category hierarchy trigger and product-cost snapshot trigger were present. This means client-side form checks must not be mistaken for authoritative server validation. In Admin product save, the product row is written before quantity-pricing validation/upsert, so a later pricing failure can leave a partially configured product. Offer creation deactivates the current active offer before attempting the new insert, so an insert failure can leave no active offer. These are concrete workflow/validation gaps for targeted remediation. No production DDL, permissions, customer data, or business records were changed. Adding database constraints/triggers requires a reviewed migration and explicit production-change approval; do not apply a speculative blanket constraint set.

- Admin product-form validation improvement (2026-12-31): `admin/index.html` now checks product name, selling price, stock quantity, MRP-vs-selling-price, purchase cost, quantity pricing, and custom-weight rate/min/max/step before image upload or the first product-table write. Commit `17aee78`. Static syntax check passed for the page's two classic inline scripts; module scripts were excluded from classic-script parsing because they contain imports. This is client-side validation hardening, not proof of authoritative database/server-side constraints; the product/pricing multi-table save is still non-transactional and remains a known gap. No production data/schema changed.


## Current Master Prompt — 30-item crosswalk (read-only audit, 2026-12-31)

This is a separate crosswalk for the user's current 30-item roadmap. It must not be conflated with the earlier Part 3 shortlist above. Statuses below reflect repository/live-source evidence observed on 2026-12-31; "partial" means some implementation exists but the complete requirement is not proven.

| # | Current roadmap item | Status | Evidence / next safe action |
|---:|---|---|---|
| 1 | Database backup system | Partial | Backup/recovery runbook exists; no recent database export artifact or scheduled backup proof verified. |
| 2 | Storage file backup | Partial | Runbook documents separate storage backup; no verified export of the live 25 objects in 4 buckets. |
| 3 | Backup restore test | Pending | No completed isolated restore evidence found. |
| 4 | RLS and permissions | Partial — substantial prior hardening | 55/55 public tables have RLS enabled; 81 public policies and 7 storage policies observed. Linter reports 16 RLS-enabled tables without policies (private/session-bound tables may be intentionally inaccessible), 10 anon-executable and 29 authenticated-executable SECURITY DEFINER functions. Function-level authorization review is required; do not blanket-revoke. |
| 5 | Server-side input validation | Partial | Customer review/feedback ownership and multiple secure mutation RPCs exist. Catalog table constraints/business validation remain incomplete; client-side validation is not authoritative. |
| 6 | File upload security | Partial — hardened | JPEG/PNG/WEBP signature and size validation exists for Khata receipts, complaint photos, supplier bill scans and customer photo-search inputs. Complete endpoint inventory still needed. |
| 7 | Session/token security | Partial | Native encrypted session storage and secure customer session/order access exist; refresh rotation/revocation semantics still need verification. |
| 8 | Admin 2FA parity and CSP | Partial | Website Admin includes Google Authenticator MFA flow. Native Admin MFA parity not verified; no repository response-header CSP configuration found. |
| 9 | Automated integration tests | Partial | CI and targeted unit/static regression checks exist; current Native core unit-test inventory is small and a full integration suite was not verified. |
| 10 | Dedicated error tracking | Pending | No verified Sentry/Crashlytics or equivalent dedicated error-tracking integration. |
| 11 | API/backend health checks | Needs audit | No complete current evidence of a monitored health-check endpoint and dependency readiness checks. |
| 12 | Uptime alerts | Pending | No verified free uptime alert configuration. |
| 13 | Structured logging | Pending | No complete structured log schema/centralized retention evidence verified. |
| 14 | Admin action audit trail | Partial | Customer-account, Khata receipt and related audit records exist; coverage of all sensitive Admin actions is incomplete. |
| 15 | Deployment rollback | Partial | CI/release artifacts and deployment history exist; tested one-step rollback procedure not verified. |
| 16 | Staging environment | Deferred | User's constraint is production repositories only and no separate test project/environment; do not create one. Use safe local/CI tests. |
| 17 | API pagination | Partial | Native Android StoreApi paginates products, approved reviews, categories, banners and offers in 500-row ranges. Website Admin now pages categories, products, active offers, banners, product pricing, price options and festival campaigns in 500-row ranges. The Khata customer-directory RPC returns a JSONB aggregate capped at the latest 100 orders, so PostgREST `.range()` cannot paginate it; no production SQL change was made. Broader website endpoint inventory and customer-directory coverage beyond the latest 100 orders remain open. Native commits: `13ed0e8`, `f058944`, `09b81fe`; website commit: `d6dff3c` (CI run `53065981916` passed). |
| 18 | N+1 query optimization | Needs audit | Requires tracing actual high-volume queries and request patterns before changing them. |
| 19 | Search debounce | Partial | Storefront website search applies a 160 ms delayed render; Native Admin quick/product searches filter immediately. Customer/native search parity and large-catalog performance still need review. |
| 20 | Browser caching | Partial | Some asset/image loading optimizations exist; safe static-vs-personalized cache policy is not fully verified. |
| 21 | Exponential backoff | Partial | Native StoreApi applies bounded 250/500 ms retry delays (capped at 2 s) to transient GET I/O/408/429/5xx failures; unit tests and Android CI passed. Other clients remain unaudited. |
| 22 | Circuit breaker | Pending | No verified circuit-breaker implementation. |
| 23 | Duplicate API/idempotency | Partial | Single-flight guards and selected financial client_request_id protections exist; endpoint coverage is incomplete. |
| 24 | Selective Undo | Needs audit | No verified complete user-safe undo flow across supported Admin operations. |
| 25 | Form validation | Partial | Product and offer validation improvements exist; server-side and cross-screen validation remains incomplete. |
| 26 | Empty states | Partial | Some screens have empty-state handling; complete customer/Admin flow inventory remains. |
| 27 | Layout-shift prevention | Partial | Lazy image loading and some layout protections exist; CLS measurement and broad reserved-space audit not verified. |
| 28 | Accessibility/contrast | Partial | Focus-visible, reduced-motion and forced-colours support exist in website Admin; full contrast/keyboard/native screen audit remains. |
| 29 | p95 latency monitoring | Pending | No verified p95 API latency dashboard/alert. |
| 30 | Load/stress testing | Pending | No recent measured load/stress baseline verified; production customer/order/financial data must not be used for destructive tests. |

### Additional live audit observations

- Supabase currently reports 10 ACTIVE Edge Functions. Eight have source folders in this repository: `customer-account`, `customer-khata`, `store-complaints`, `store-notifications`, `store-photo-search`, `store-photo-search-v2`, `supplier-bill-name`, and `yaseen-fcm`. The two active functions without source folders in this repository are `jarvis-assistant` and `store-description-generator`. Do not delete, redeploy or recreate them without explicit scope/approval.
- The Edge Function CI was changed on 2026-12-31 to discover and type-check every repository-managed `supabase/functions/*/index.ts` entrypoint automatically, rather than maintaining a hard-coded list. Commit `a96a55d`; CI run `52960112935` completed successfully on that exact commit. This verifies the automated type-check for all 8 repository-managed Edge Function entrypoints (not the 2 live functions whose source is absent from this repo).
- Current Supabase security advisor also reports leaked-password protection disabled. This is an Auth configuration change with potential login impact; inspect current Auth settings and prepare a change plan, but do not change production Auth settings without explicit approval.
- The SECURITY DEFINER advisor warnings are not proof of exploitable access by themselves. Read-only SQL confirms all 70 public SECURITY DEFINER functions have an explicit pinned `search_path` (none unpinned). The 10 anon-executable functions include public customer/order/availability/review/restock entrypoints; the 29 authenticated-executable functions include these inherited public functions plus admin RPCs. Review each function's body, grants and callers before changing EXECUTE permissions; no blanket revoke was performed. A static read-only pass over the 19 authenticated-only SECURITY DEFINER RPCs found an `auth.uid()`/admin-membership guard pattern in every definition; this is a screening result, not a substitute for role-impersonation tests.
- Performance advisor reports 13 unindexed foreign keys and 40 unused-index candidates. Do not add/drop indexes blindly; verify query plans, table size and usage windows first. Health advisor returned no findings in this scan. Leaked-password protection remains disabled per Auth security advisor and needs explicit configuration approval before changing production Auth behavior.
- No production schema, permissions, Auth settings, storage objects, customer records, orders, Khata or financial data were changed during this audit.


### API pagination + N+1 audit follow-up (2027-01-01)

- Native Android `StoreApi` list reads for available products, approved reviews, active categories, banners and offers now use PostgREST `Range-Unit: items` / `Range` requests in 500-row pages, concatenating results until a short/empty page is returned. This removes reliance on the default single-response row cap for these catalogue feeds. Commit: `13ed0e8d7a3d2ff0d858e69383e94ccf7affa268`.
- N+1 review: customer Android catalogue pricing loads product price options + pricing rows in concurrent batches of six (two scoped queries per product), rather than sequential per-product calls; this is bounded concurrency, not a true bulk endpoint. Website Admin Khata initial load uses three batched service/RPC requests, and Counter POS loads pricing only for the selected product. No safe shared bulk pricing RPC was introduced because it requires a reviewed database migration and production rollout. Keep prompt 18 open pending full endpoint/query-plan audit.
- Native release workflow was triggered for the pagination commit; build result must be recorded only after the workflow completes. No production data or schema changed.


- Website Admin pagination follow-up (2027-01-01): `admin/index.html` now retrieves categories, products, active offers, banners, product pricing, active price options and festival campaigns through a shared 500-row range helper with deterministic tie-breaker ordering. Commit `d6dff3cb8af42dab25f10667f5eaedcdcc3be897`; JavaScript syntax/regression workflow run `53065981916` completed successfully. This is static CI evidence, not a live Admin/browser or production-data test.
- Admin Khata customer directory audit: `admin_list_store_orders()` is a `RETURNS jsonb` PL/pgSQL function that aggregates the newest 100 `store_orders` rows and their items, ordered by `created_at DESC`. A PostgREST `.range()` on this single JSONB result would not provide true row pagination. Existing cap prevents an unbounded order response, but the directory is intentionally limited to recent 100 orders; changing that requires a separately reviewed database API design and is not included in this client-only commit.
## 2027-01-02 bulk continuation update

- Prompt 1 — Browser caching: added Cloudflare Pages _headers rules. Static /assets/* receives a one-hour public cache with stale-while-revalidate; root CSS/JS receive five-minute revalidation; /admin/* and /bill.html use no-store; storefront HTML revalidates. Regression assertions are in Admin/Storefront CI. Website workflow run 53223430110 (run #608) passed. Live response-header verification is still required, so keep this prompt Partial until the deployed response is checked.
- Prompt 3 — Virtual scrolling: Native Customer/Admin already use Compose lazy lists. Website product cards now use browser content-visibility:auto with intrinsic sizing to reduce offscreen rendering work; this is a safe rendering optimization, not full DOM virtualization. Website workflow run 53223562471 (run #609) passed the regression assertion. Keep Partial until large-catalog browser profiling proves the behaviour.
- Prompt 11 — API/backend health checks: added a free scheduled GitHub Actions workflow that probes the production storefront and Supabase Auth health endpoint. The initial storefront-only run 53223468347 passed. The first combined Auth probe returned HTTP 401 because the public publishable key was not sent; the workflow was corrected to send the existing public publishable key, and the corrected run is pending. This checks storefront availability and Auth reachability, not database query health or every Edge Function; keep Partial.
- Prompt 21 — Exponential backoff: Native StoreApi.call now retries transient GET/IO failures at bounded 250/500 ms exponential intervals (capped at 2 seconds) and does not retry POST/PATCH writes. Unit tests assert the delay sequence and bounds. Run #1425 (53223414706) passed the core unit regression test step; release compilation/signing is still running. Keep Partial until the full release workflow passes and device/network behaviour is checked.
- Prompt 25 — Graceful shutdown: repository architecture review found no long-running server process owned by either app repository; website backend endpoints are serverless Edge Functions. Mark Not Applicable for the current architecture.
- Prompt 27 — Dead-letter queue: repository tree review found no queue consumer or asynchronous job queue requiring dead-letter handling. Mark Not Applicable until a durable asynchronous queue is introduced.
- Prompt 28 — Uptime alerts: free scheduled GitHub Actions monitor added (every six hours, plus manual dispatch), with GitHub workflow-failure notifications subject to the account's GitHub notification settings. Storefront probe passed in run 53223468347; corrected storefront + Auth probe pending.
- No customer/order/Khata/financial records, production schema, or Auth settings were modified. No paid monitoring or test environment was introduced.
- Prompt 30 — Load testing remains open. Do not run stress traffic against the live production database or customer/order paths; a safe low-volume static/API read-only baseline must be designed and separately verified.
- Prompt 8 — Colour contrast: replaced the legacy muted gray #777 with #666 across customer storefront and Admin pages. CI computes the contrast ratio of #666 on the existing paper and white surfaces and checks the legacy token is absent; website workflow run `53223681752` (run #613) passed. This improves the common muted-text case; a complete element-by-element contrast audit is still open.
- Prompts 9 and 10 — Keyboard focus / reduced motion: added CI regression checks requiring visible `:focus-visible` styles and `prefers-reduced-motion: reduce` support on both website customer and Admin pages. Website workflow runs `53223702357` (#614) and `53223702736` (#615) passed these checks. Native and full tab-order/dialog-focus verification remains separate.
### Step 1 follow-up — Khata amount boundary validation (2027-01-02)

- Commit `d27444f` adds explicit server-side finite, positive, maximum-₹10,00,000 checks before both customer self-entry and Admin name-only Khata ledger RPC calls. The validated numeric value, not a second unchecked conversion, is passed to the RPC.
- Invalid, zero, negative, NaN/Infinity, and over-limit amounts now return HTTP 400 before reaching the database. Existing valid amount flows remain unchanged within the accepted range.
- This closes one concrete Edge Function validation gap only; other mutation paths and database constraints still need audit, so prompt 14 remains Partial. No production data or schema was changed.


## Execution update — 2027-01-02

- Prompt 14 follow-up: the Khata amount-bound validation commit `d27444f` passed the Supabase Edge Function Deno type-check workflow (run `53224352056`, job `deno-check` success) and the website JavaScript syntax workflow (run `53224352049` success). This verifies type/syntax only; remaining mutation paths and DB-level business constraints remain open.
- Prompt 16 follow-up: Native Admin product-image uploads now reject empty files, files over 10 MB, unsupported MIME types, and JPEG/PNG/WEBP MIME/signature mismatches before sending bytes to Supabase Storage. Added unit coverage for valid signatures, mismatches and oversize rejection. Native changes are on the existing `main` branch: StoreApi commit `772406d`; tests commit `1eddfbe`. Await Android CI before calling this change verified.
- Scope note: this is client-side defence-in-depth for the Native product-image upload path, not a replacement for Storage bucket/server enforcement. Supplier-bill original uploads and all other upload routes still require endpoint-specific review; do not mark prompt 16 complete.


## Execution update — 2027-01-02 (continued)

- Prompt 14: Khata self-entry/Admin name-entry amount bounds are committed in website main as `d27444f`. Website syntax run `53224352049` and Supabase Edge Function Deno check `53224352056` both completed successfully. This validates the changed function's syntax/types; broader mutation validation remains Partial.
- Prompt 15: Native Admin login and session restore now synchronously commit the rotated refresh token to EncryptedSharedPreferences before proceeding. Commit `3c290be`. Android release run `53229457276` is running; do not mark this complete until the test/build/signature workflow passes. Customer shopping/Khata sessions use separate custom session-token flows and were not changed.
- Prompt 16: Native product-image upload now validates non-empty bytes, a 10 MB maximum, and JPEG/PNG/WEBP magic bytes before Storage upload (commits `772406d`, tests `1eddfbe`). Android release run `53226330071` passed and test run `53226336137` passed. Website Admin product/category/banner image upload now applies a 10 MB limit and checks actual JPEG/PNG/WEBP signatures before optional image optimization and upload (commit `593cc97`); website syntax/regression run `53229490251` is queued. This is client-side hardening; Storage bucket policy/server enforcement and remaining supplier-bill upload paths still need audit.
- Prompt 21: Bounded exponential backoff exists for transient native GET requests only; Android run `53223416186` passed. Keep Partial because write calls intentionally are not retried and other clients/Edge Functions have not been comprehensively audited.
- Current strict fully Verified count remains 6/30 (20%). Partial, Deferred, Not applicable and Needs audit are not counted as fully verified. No paid infrastructure or production schema/data changes were introduced in this update.


- Prompt 15 additional guard: `StoreApi.refreshSession()` now rejects a successful-looking Auth response that omits the newly rotated refresh token instead of silently falling back to the potentially already-consumed old token. Commit `e1c6c39`. This complements the synchronous encrypted-preferences commit in `3c290be`; keep Partial until the newest Android release workflow passes and session rotation/revocation is verified against the real Auth behaviour.

- Prompt 16 CI follow-up: website Admin upload hardening commit `593cc97` passed syntax and regression workflow `53229490251` (run 617). Native product-upload validation and unit-test workflows `53226330071` / `53226336137` also passed. Prompt 16 remains Partial because the full set of Storage bucket/server-side upload entrypoints is not yet verified.
- Prompt 15 CI follow-up: native run `53229457276` passed core unit regression tests and Firebase config preparation; release compilation was still running at the latest check. A stricter follow-up commit `e1c6c39` is queued as run `53229535734`; its result is not yet known.

## Execution update — 2027-01-02 (supplier upload follow-up)

- Prompt 15: Native Admin refresh-token rotation persistence and the missing-rotated-token guard are committed (`3c290be`, `e1c6c39`). Both Android release workflows passed (`53229457276`, `53229535734`), including the workflow's test/build/signature checks. Customer-side custom sessions remain a separate audit item; this does not prove every session type rotates tokens.
- Prompt 16: Website Admin image uploads (`593cc97`, workflow `53229490251`), Native product-image validation (`772406d`, tests `1eddfbe`, workflows `53226330071` and `53226336137`) are passing. Native supplier-bill original upload now also validates JPEG/PNG/WEBP signatures, a 9 MB cap, and a constrained storage path before upload (`be32071`); unit tests cover accepted formats, unsupported types, mismatches and oversize (`2be32a6`). Android release workflows `53266397775` and `53266403748` are running/queued at the time of this update. Keep prompt 16 Partial until both pass and Storage bucket-side enforcement / remaining upload routes are confirmed.
- Prompt 14 remains Partial: the Khata amount-bound server validation is verified by Deno CI; broader action-by-action input and DB business constraints still require audit.
- Prompt 30 remains open: no stress test will be run against production customer/order/financial paths. A safe read-only static/API smoke baseline is not equivalent to a full load test.
- No production schema, Auth configuration, customer/order/Khata/financial data, or Storage objects were changed.
## Execution update — 2027-01-02 (request-boundary hardening)

- Prompt 14: `customer-account` Edge Function now rejects request bodies over 64 KiB, malformed JSON and non-object JSON before action dispatch (`7893a63`). Website JavaScript syntax workflow `53266472384` passed; Supabase Edge Function Deno type-check `53266472381` was still running at the time of this note. This is an additional boundary guard, not proof that every RPC/database constraint is complete.
- Prompt 16: Native supplier-bill upload validation commits `be32071` and `2be32a6` are awaiting Android release/test workflow results (`53266397775`, `53266403748`).

## Execution update — 2027-01-02 (safe concurrency check)

- Prompt 30: Added a free GitHub Actions read-only storefront concurrency smoke workflow (`337109d`). It issues 15 GET requests in three small batches of five against the public storefront only; it does not submit orders, touch customer records, or exercise financial mutations. Workflow `53266801271` passed. This is a low-volume smoke check, not a capacity/stress test, so Prompt 30 remains Partial pending a separately approved non-production load-test target or a production-safe capacity test plan.
- Prompt 16: Native supplier-bill upload implementation build `53266397775` passed. Its unit-test/release workflow `53266403748` was still running at this update; do not mark the test commit verified until that workflow completes successfully.

## Execution update — 2027-01-02 (verification + Storage policy audit)

- Prompt 16: Native supplier-bill upload validation and its regression tests are now fully green. Android release workflow run `53266403748` (Build 1432, source commit `2be32a654e02005494a8482e2b09ffdfd36107b5`) passed core unit tests, Customer/Admin release compilation, signing, package/version/Firebase verification, and public APK publication. This closes the outstanding CI gate for the new client-side validation, but Prompt 16 remains Partial pending a complete inventory and server-side byte-signature enforcement review.
- Published Build 1432 assets: Admin and Customer APKs are both attached to release `android-v1.3.3-build-1432`; release metadata confirms both assets are uploaded.
- Read-only Supabase Storage audit: `product-images` is public with a 5 MiB cap and JPEG/PNG/WEBP MIME allowlist; `khata-receipts` is private with a 4 MiB cap and image allowlist; `store-complaint-photos` is private with a 5 MiB cap and image allowlist; `supplier-bills` is private with a 12 MiB cap and JPEG/PNG/WEBP/PDF allowlist. Supplier-bill Storage policies restrict insert/delete to authenticated store admins and user-scoped folders; select is limited to authenticated store admins. These policies enforce bucket/MIME/size and admin access, but Storage metadata allowlists do not prove the actual file bytes match the MIME type. The native supplier upload path now checks byte signatures before upload. Existing PDF allowance was left unchanged to avoid breaking legacy supplier-bill flows; no Storage policy, bucket, or object was modified.
- Prompt 14: `customer-account` request boundary rejects declared/actual bodies over 64 KiB, malformed JSON and non-object JSON before action dispatch (commit `7893a63`); website syntax run `53266472384` passed and Deno type-check run `53266472381` passed. Broader mutation/RPC validation remains open.
- Prompt 30: free read-only storefront concurrency smoke workflow `53266801271` passed (15 GET requests in three batches of five). This is not a capacity/stress test; keep Partial.
- No production customer/order/Khata/financial data, database schema, Auth settings, Storage buckets, policies or objects were changed during this audit.


## Execution update — 2027-01-02 (Khata request boundary)

- Prompt 14: Added a 64 KiB request-body cap plus malformed-JSON and non-object-body rejection to the `customer-khata` Edge Function before action dispatch (commit `c5ad5e3`). Storefront/Admin JavaScript syntax workflow `53269711942` passed. Supabase Edge Function type-check workflow `53269711948` is still running; do not count this addition as verified until that run passes. This is a request-envelope guard only; individual RPC input and database constraints remain under audit.

## Execution update — 2027-01-02 (latest CI reconciliation)

- Prompt 14: The Khata request-envelope hardening commit `c5ad5e3b30f750bd6ce75bdef6ab9fc83e92751e` is now verified by website syntax workflow `53269711942` and Supabase Edge Function type-check workflow `53269711948`; both passed. This confirms the 64 KiB body cap, malformed JSON rejection and non-object JSON rejection compile/type-check. It does not close action-by-action validation or database business-rule coverage; Prompt 14 remains Partial.
- Prompt 16: Native supplier-bill validation + regression tests are verified by Android release workflow `53266403748` (Build 1432, success). Both signed APKs were published as release assets. Read-only Storage policy review confirmed server-side bucket size/MIME/admin-access restrictions for the four current buckets; native supplier-bill upload now additionally checks actual JPEG/PNG/WEBP signatures. Existing supplier-bill PDF allowance was intentionally preserved. Remaining browser/legacy upload routes and byte-signature coverage still need inventory, so Prompt 16 remains Partial.
- Prompt 30: The read-only 15-request storefront smoke run `53266801271` passed, but it is not a measured load/capacity test. Keep Partial; do not stress production order/customer/financial paths.
- No production schema, Storage policy/bucket/object, Auth configuration, customer/order/Khata or financial data was changed.

## Execution update — 2027-01-02 (staged CSP)

- Prompt 13: Added a permissive `Content-Security-Policy-Report-Only` header alongside the existing enforced frame/object/base restrictions. The report-only policy allows the current inline scripts/styles and HTTPS/data/blob resources while providing a staged policy surface for browser violation review; it does not block existing storefront/Admin functionality. Added a CI assertion for the exact header; website syntax/feature workflow `53272423062` (run #620) passed. Prompt 13 remains Partial until the deployed Worker response header is confirmed and browser violation reports are reviewed before tightening enforcement.
- No existing enforced CSP directive was removed or broadened; no production data, database, Auth, Storage or order state was changed.

## Execution update — 2027-01-02 (design tokens and retry feedback)

- Prompt 7: Added the same shared design-token contract to customer storefront and Admin web surfaces: primary/strong/accent/surface/text/muted/border colors, control/card radii, spacing, card shadow and focus-ring tokens. Existing legacy variables remain as aliases to avoid a broad visual rewrite. CI workflow `53274612924` passed the contract check for both files. Prompt 7 remains Partial because native Android design-token parity and full component adoption have not been audited.
- Prompt 5: Fixed a real retry defect in storefront initial data loading: the retry listener was one-shot (`{once:true}`), so a second network failure left the retry control inert. It now remains reusable, disables itself while retry is in flight, and restores its label if the retry fails while the control remains mounted. A CI regression assertion was added; workflow `53274632413` is running at tracker update time. Keep Prompt 5 Partial until that workflow passes and high-value flow coverage is audited.
- Prompt 6: Existing button loading/disabled feedback remains present; no broad global handler was added because it could interfere with existing submit and payment flows. Further action-by-action audit remains.
- No production data or backend configuration changed.


### Prompt 6 follow-up — Admin review action feedback and network-failure recovery (2027-01-02)

- Admin product-review Approve/Reject actions now ignore duplicate clicks while a request is active, show a temporary `Saving...` label, and restore the original control state if the update request fails (including a rejected/network-failed request).
- If the status update succeeds but refreshing the review list fails, the UI now reports that the update succeeded and asks the operator to use the existing refresh control, rather than implying the update itself failed.
- Website Admin source commit: `d48251f844ab91bb87d2c51d4124614ac934868f`.
- Storefront/Admin JavaScript workflow run `53274885891` completed successfully; its retry regression, shared design-token, and inline-script parsing steps all passed on the same commit.
- Prompt 6 remains Partial: this is one targeted Admin workflow; the remaining high-value action inventory still needs review. No production records or schema were changed.


### Prompt 11 follow-up — Scroll-anchor regression coverage (2027-01-02)

- Added CI regression assertions for the existing scroll-anchor restoration used by silent My Orders refresh and live catalogue/stock refresh. The checks require the visible order/product card anchor and its prior viewport position to be restored after refreshed content is rendered.
- Workflow file commit: `3dbf6152aeb7c31da3f3ddcd5da91ab451f9682b`; Storefront/Admin JavaScript workflow run `53274950956` completed successfully, including the new assertions and inline-script parsing.
- Prompt 11 remains Partial: this proves the two asynchronous refresh paths only; navigation, filters, dialogs and all native screen transitions have not been exhaustively audited.
- No customer/order/financial data or production schema was changed.


### Prompt 6 follow-up — Admin one-off delivery-slot submission safety (2027-01-02)

- One-off slot creation now blocks repeat submissions while a save is active, shows `Adding...`, restores the button in a `finally` path, and catches authentication/network/database errors instead of leaving an unhandled rejected handler.
- After a successful insert, the form resets and reports the saved state separately; if refreshing the upcoming-slot list fails, the message explicitly says the slot was saved and only the refresh failed, reducing the risk of an operator submitting the same slot again.
- Admin source commit: `4fc6445c92179e2f306e139231d3e513b41d4d7e`.
- CI assertion added and corrected in workflow commit `cfa0b0b4120bc9d1aa5c8f658f055fe2ba355b5f`; check run `164985705843` completed successfully on that exact commit.
- Prompt 6 remains Partial: other Admin actions and customer/native actions still require a systematic duplicate-submit and feedback audit. No production data or schema was changed.


### Prompt 6 follow-up — Admin delivery-slot creation and toggle recovery (2027-01-02)

- One-off slot creation now blocks repeat submits, shows `Adding...`, restores its button in `finally`, catches auth/network/database errors, and distinguishes a successful insert from a later list-refresh failure. Source commit: `4fc6445c92179e2f306e139231d3e513b41d4d7e`.
- Existing slot Activate/Deactivate controls now also ignore duplicate clicks, show `Saving...`, catch rejected requests, restore the control in `finally`, and distinguish a successful status update from a failed list refresh. Source commit: `65a476bdfb30deae795a69a21f988a179342aa7c`.
- CI regression assertions added in workflow commit `cb874d130aa9cfee50a2622212dcfd85e05dd6d9`; check run `164985910725` completed successfully, including required feature assertions and parsing all storefront/Admin inline scripts.
- Prompt 6 remains Partial: this closes two related delivery-slot actions, not the complete Admin/customer/native action inventory. No production records or schema were changed.


### Prompt 6 follow-up — Admin banner submission feedback and duplicate protection (2027-01-02)

- Admin banner creation now blocks repeat submits while image processing/upload and database save are active, shows `Uploading & saving...`, and restores the original button state in `finally` after success or failure.
- The UI distinguishes a successfully saved banner from a later list-refresh failure, so an operator is not prompted to submit the same banner again when only refresh failed.
- Admin source commit: `fea18565fd558768fc34e3b75942d96067d820f8`.
- Added CI regression assertions for duplicate-submit prevention, button restoration and save-versus-refresh messaging in workflow commit `e6cbf43fbfa73afb7c6f07ac78e9c40e73ea3472`. Workflow run `53289909698` completed successfully on the source commit; all configured syntax and regression checks passed.
- Prompt 6 remains Partial: this covers banner creation plus previously hardened product reviews and delivery-slot actions; the broader Admin/customer/native action inventory remains. No production records or database schema were changed.


### Prompt 6 follow-up — Admin category save duplicate protection (2027-01-02)

- Admin Category Save/Update now blocks repeat submissions while a category image is being processed/uploaded and the database write is active. It shows `Saving...` or `Updating...` and always restores the button after success or failure.
- Admin source commit: `e86c4e4c6e3c634d04a7159a64028deda528f3f9`.
- Added a CI regression assertion in workflow commit `2c8b60cb12a92c607d3a180ccfb1102e9ac625ae`; workflow run `53289978383` completed successfully on the source commit, including the complete configured inline-script/module syntax checks and existing regression assertions.
- Prompt 6 remains Partial: banner, category, product-review and delivery-slot paths now have targeted protections, but the wider Admin/customer/native action inventory is not yet complete. No production records or database schema were changed.


### Prompt 6 follow-up — Admin banner deletion and offer deactivation (2027-01-02)

- Admin banner deletion now resolves the clicked action through its button, ignores duplicate clicks, shows `Deleting...`, catches request/network failures and restores the control; a later list-refresh failure is reported separately from a successful deletion.
- Admin offer deactivation now ignores duplicate clicks, shows `Stopping...`, catches request/network failures and restores the control; a later list-refresh failure is reported separately from a successful deactivation.
- Admin source commit: `ac5e006fa76cb911fbf53782244a1c9e01e96a4b` (follow-up source comment: `81a051a034ee33da19f864fe3d3988395d6abf45`).
- Regression assertions added to `.github/workflows/admin-js-check.yml` in workflow commit `017c4cf408c52ffea231cf570fc909abf59c4fe6`; exact source-head workflow run `53297253937` completed successfully. The run passed required feature-control assertions, retry regression, shared design-token checks, service-role-secret guard and all inline-script/module syntax checks.
- Prompt 6 remains Partial: this adds two more Admin actions to the protected set; the wider Admin/customer/native action inventory remains. No production records or database schema were changed.


### Prompt 6 follow-up — Admin delivery and recurring-slot settings (2027-01-02)

- Delivery time-slot scheduling settings now block duplicate submissions, show a saving state, catch auth/network/database failures and restore the submit control. A successful save followed by a failed manager refresh is reported separately.
- Recurring slot-template creation now blocks repeat submits, shows a saving state, catches failures and restores the button. If the template insert succeeded but materialization failed, the UI explicitly warns that the template is already saved and must not be submitted again; refresh the slot manager instead.
- General delivery settings now block duplicate submits, show a saving state, catch network/database failures and restore the button.
- Admin source commit: `7e008494184d3b2424a9bccd5b303dd1749c4021` (source comment/CI trigger: `edc92f9f8440f1169a719ab6995efe005ebe54e2`).
- Regression assertions added in workflow commit `892dc00fa6702cbc451ac67083d632cf875a98d0`; exact source-head run `53297395258` completed successfully. Required feature checks, retry regression, shared design-token checks, service-role-secret guard and all inline-script/module syntax checks passed.
- Prompt 6 remains Partial: several more Admin settings actions are now covered, but the wider Admin/customer/native action inventory is not complete. No production records or database schema were changed.


### Prompt 6 follow-up — Admin theme, UPI and inventory settings (2027-01-02)

- Theme save now blocks duplicate clicks, shows a saving state, catches request/network failures and always restores the button.
- UPI payment settings save now blocks duplicate form submissions, shows a saving state, catches validation/database/network failures and restores the submit control.
- Low-stock alert threshold save now blocks duplicate clicks, shows a saving state, catches database/network failures and restores the button.
- Source commit: `b9a57cf11c42c0b7069103b5cd352dd0a296eeb2` (source comment/CI trigger: `66176088a6802d7a3dbf363219841084ec861aa9`). Regression assertions: `1206084b625bbf1a28636605a560a420174365f3`.
- Exact workflow run `53297595626` completed successfully, including Admin action assertions, storefront retry regression, design-token checks, service-role-key guard and inline-script parsing.
- Prompt 6 remains Partial: more Admin settings paths are covered; bulk actions, product/category actions, order/feedback/complaint actions, counter billing and native APK action inventory remain to audit. No financial/order/customer records or schema were changed.


### Prompt 6 follow-up — Admin feedback and complaint updates (2027-01-02)

- Customer-feedback save now blocks duplicate clicks, displays `Saving...`, restores the control after failures and preserves the successful `Saved` state. Customer push notification failure remains clearly separate from the saved feedback reply.
- Complaint status/reply save now blocks duplicate clicks, displays `Saving...`, catches function/network errors and restores the control if it remains mounted.
- Source commit: `1a1a80eee8a839fd6834217f046d675e7471b8e2` (source comment/CI trigger: `21ee72b0d145907a071347ed2655e2e2759e607f`). Regression assertions: `e11eb0fc0b676fdac70278a9550048883443fdd3`.
- Exact source-head CI run `53297730071` completed successfully; Admin action regression assertions, retry, design-token, service-role guard and all inline-script syntax checks passed.
- Prompt 6 remains Partial: additional Admin actions are covered; bulk product/order, product/category management, festival/offer creation, counter POS, customer-facing actions and native APK inventory remain. No production customer/order/financial data or schema was modified.


### Prompt 6 follow-up — feedback, complaints and festival campaigns (2027-01-02)

- Admin feedback updates now ignore duplicate clicks, show a saving state, preserve the saved result when the optional customer push notification fails, and restore the action after database failure.
- Admin complaint updates now ignore duplicate clicks, show a saving state, catch Edge Function/network errors, and restore the button in a `finally` path.
- Festival campaign create/update now blocks duplicate submits, validates before the RPC, catches request failures, and distinguishes a successful save from a failed list refresh. Festival activate/deactivate now has duplicate-click protection and reliable error/button recovery.
- Source commits: feedback/complaint `1a1a80eee8a839fd6834217f046d675e7471b8e2`; festival `4b774f7fbd490ca35f7159aeb2e84e9f53c81019` (CI trigger `ba4041e9e28360215cebb2f5703b80a3558e0707`).
- Regression workflow runs: `53297699285` (feedback/complaints) and `53297888105` (festival assertions; run started and script checks completed successfully at time of note).
- Prompt 6 remains Partial; the broader Admin/native action inventory is not complete. No customer/order/financial records or database schema were changed.


### Prompt 6 follow-up — Admin bulk order status action (2027-01-02)

- Bulk order status update now blocks repeat taps while processing, shows an in-flight count, and records each order's success/failure separately instead of stopping at the first failed row and hiding earlier successful updates.
- After processing, the UI refreshes the order list and reports updated, failed and invalid-transition-skipped counts. If some rows fail, it identifies failed order numbers and instructs the operator to refresh and retry only those rows, avoiding accidental duplicate processing of already-updated orders.
- Existing lifecycle transition rules, packing verification requirements and delivery completion safeguards are preserved. This is sequential client-side processing, not an atomic multi-order database transaction; no customer/order/financial records were changed during implementation.
- Source commit: `509e515a4bd64013e1bb1e36d8324e728e17393b`; follow-up comment-only source commit: `d78f1b636259ab9480d8b1d32f3cd3428b5c360b`. Regression assertions added in workflow commit `8511bd39dcecbb4f3307e5fc4319c64add294ebd`; run `53298502542` completed successfully. Source-head syntax/regression run `53298460511` also passed; the first assertion workflow attempt failed due to referencing an undefined test variable and was corrected in `8511bd39`.
- Prompt 6 remains Partial; this adds bulk Admin order handling but does not close the remaining Admin/customer/native action inventory.


### Prompt 6 follow-up — Admin notification read/delete actions (2027-01-02)

- Admin notification Mark Read/Delete actions now ignore repeat clicks while active, show `Saving...` or `Deleting...`, catch rejected Edge Function/network requests, and restore the clicked control after failure. The existing Open Order navigation path is unchanged.
- Source commit: `83687a108b0d94cceb13a2bc74a4a472b6e86d97`; workflow regression assertions are in `fecf3c99142ab841e137917969168948327edd70`. Workflow run `53298573679` completed successfully; required feature assertions, reusable retry, shared design-token checks, service-role secret scan and all inline-script/module syntax checks passed.
- Prompt 6 remains Partial; this is another targeted Admin path, not full action-inventory closure. No notification records or other production data were changed during implementation.


### Prompt 21 follow-up — bounded Customer Android startup requests (2027-01-02)

- Customer Android startup still launches product, category, banner, offer and public-settings requests concurrently, preserving parallel loading but now gates actual simultaneous Supabase calls to three using a coroutine Semaphore. This avoids a five-request startup burst on slower/shared mobile connections without serializing the whole load.
- Existing Admin native `loadAll` already uses a four-request gate; storefront refresh paths already have single-flight guards and pause recurring polling while hidden.
- Native Customer source commit: `1350525fc8e26be9f2486bb2f756f9cec799214f`. Native release workflow run `53303709736` completed successfully for this exact source HEAD, including core unit tests and signed Customer/Admin release builds. This confirms compilation and regression checks, not device runtime behavior.
- Prompt 21 remains Partial; this bounds one key burst but does not prove full backpressure across every background task or API consumer.


### Prompt 6 follow-up — Native Admin Khata creation duplicate-submit guard (2027-01-02)

- Native Admin's Create Approved Khata action now has a dedicated in-flight state. A rapid second tap is ignored, the button is disabled while the request runs and displays `Creating Khata…`; the state is released in `finally` on success, failure or missing session.
- Existing account-creation validation, API payload, success message and failure message are preserved. No Khata/customer records were created or modified during implementation.
- Native source commit: `b40adba5b3f18d1fcdfe8400cac80e156e7cde3b`. Regression assertion added to `.github/workflows/android-release.yml` in commit `a45661feb8f10bfc3a27210f89b4a00b958018a3`; exact-source native release workflow run `53304186019` is in progress at tracker update time.
- Prompt 6 remains Partial: this hardens one high-impact Khata action; the remaining native Admin/customer action inventory still needs review.


### Prompt 6 follow-up — Native Admin Khata registration review guard (2027-01-02)

- Pending Khata registration Approve/Reject controls now share a per-customer in-flight key. A second tap on either decision is ignored until the first request completes; both controls show a saving state and recover through `finally`.
- This does not alter the existing approval/rejection API payload or customer records. No production Khata/customer data was changed during implementation.
- Native source commit: `fdd0471b2d3ea566ed0f7e17bc90bef0fcf5430f`. CI regression assertions were extended in `f9872885c1268892cfd35428b0975bc908247957`; exact-source Native Android Release workflow run `53304288437` is queued/pending at this tracker update.
- Prompt 6 remains Partial; this is targeted Khata registration protection, not completion of the remaining native Admin/customer action inventory.


### Prompt 6 follow-up — Native Admin Khata udhaar request decision guard (2027-01-02)

- The financially sensitive pending Khata udhaar request Approve + Add / Reject actions now use a per-request in-flight key. Repeat taps are blocked while the first decision is running, both controls display a saving state, and the key is released in `finally`.
- Existing API decision payloads and ledger processing are unchanged. This is a client-side duplicate-submit safeguard, not a server idempotency guarantee. No live Khata ledger/customer records were changed during implementation.
- Native source commit: `ea897e723075f1dd389afb340768b8b7a619684e`; workflow regression assertions added in `ec3b18350b0122abc313fd618246a619749bc864`. Exact-source Native Android Release run is expected from the latest workflow commit; do not count it as verified until it completes successfully.
- Prompt 6 remains Partial; this protects the high-impact Khata approval path but does not complete the full native action inventory.


### Prompt 6 follow-up — Native Admin Khata ledger and account action guards (2027-01-02)

- Manual Khata Entry now ignores repeat taps while the ledger request and optional receipt/notification sequence is in flight. The button shows `Saving…`; the in-flight key is cleared in `finally`. If the operation reports an error, the message asks the operator to verify the saved status before retrying, since a network error can leave the server-side outcome ambiguous.
- Customer PIN reset and per-customer credit-limit/reminder settings now have per-customer in-flight guards, saving labels, and finally-based recovery.
- These are client-side duplicate-submit controls; they do not replace server idempotency. Existing RPC/Edge Function payloads and business rules are unchanged. No live ledger, customer PIN, credit limit or reminder records were modified.
- Native source commit: `cdbbc281717a7b14a0cd0e7c4142ea97f67941c8`; workflow assertions added in `3474e6d1973ed8e26de03e26bba9286a2d29b5ba`. Exact workflow run `53304942300` passed core unit tests, Khata assertions, Customer/Admin compilation, signed APK build, package/signature/Firebase verification and artifact upload. Its final public-release publication step failed with GitHub API 403 `Resource not accessible by integration`; this is a release-token permission issue after successful APK artifact upload, not a compile/signing failure.
- Prompt 6 remains Partial; remaining native Admin and customer actions still need review.

### Prompt 6 follow-up — Native device approval and name-only Khata creation (2027-01-02)

- Device access Approve/Reject now share a per-request in-flight guard and saving feedback. Name-only Khata creation now ignores repeat submissions and shows a creating state.
- Existing API payloads and approval/account-creation logic remain unchanged; no customer/device/account records were modified.
- Native source and workflow assertions were committed together as `980ffc308833a780f924fe66a2de34240909f69f`. Exact-source Android Release run `53305330661` is queued/pending at tracker update time.
- Prompt 6 remains Partial; this is another targeted action batch, not completion of the full inventory.


### Prompt 14 follow-up — Khata Edge Function identity and PIN validation (2027-01-02)

- Added server-side input checks before the Khata RPC calls for device-access requests (customer name length, normalized 10-digit mobile, 64-hex device-secret hash, platform allowlist and device-label length), device claim hash format, customer registration/login name/mobile/PIN, name-only account creation and Admin PIN reset.
- Existing RPCs, authorization checks, Origin rules, request-size cap, session handling and financial amounts are unchanged. This is request-envelope validation, not a replacement for database constraints or per-RPC business-rule validation.
- Source commit: `824afe35d55ad5ee740bded8df9db830533c3e5b`. Exact-source website JavaScript regression workflow `53305570809` passed; Supabase Edge Function Deno type-check run `53305570822` passed for all repository-managed Edge Functions.
- Source is committed on website `main`; no live Edge Function deployment or production data change was performed. Deployment remains separate from source/CI verification.
- Prompt 14 remains Partial pending audit of remaining mutation routes, RPC constraints and server-side business rules.


### Prompt 14 follow-up — Customer account and PIN-reset validation (2027-01-02)

- Added request-boundary validation before customer account Auth RPCs: normalized 10-digit mobile, six-digit PIN, registration name length 2–120, 12-digit one-time reset code and six-digit replacement PIN. Existing one-time reset RPC, hashing, session creation, ownership checks and response behaviour remain unchanged.
- Source commit: `3e2cf5f81cd67cef164b16560dc71931a36fe861`; website JavaScript regression workflow `53305671580` passed and Deno type-check workflow `53305671585` passed across all repository-managed Edge Functions.
- No production Auth/session/customer records were modified and no Edge Function was deployed. Prompt 14 remains Partial pending remaining server-side business constraints and direct-write validation.

### Prompt 6 follow-up — Native Admin receipt deletion guard (2027-01-02)

- Native Admin receipt-photo deletion now uses a per-ledger-entry in-flight key, disables repeat confirmation taps, displays `Deleting…`, and releases the key in `finally`. The existing confirmation dialog, storage deletion, ledger receipt metadata and optional customer notification flow are preserved.
- Native source and regression assertions were committed together as `2c9438e9bc0327dc909546c873483743a16d01d4`; exact-source Android release workflow `53305437666` is running at tracker update time.
- No receipt photo or ledger record was deleted during implementation. Prompt 6 remains Partial.

### Prompt 6 follow-up — Native Admin product availability and category ordering (2027-01-02)

- Product Hide/Show now blocks repeat taps per product/field, shows `Saving…`, and restores the in-flight guard after success/failure. Category up/down ordering now has a shared lock so rapid or overlapping swaps cannot race; both controls show a saving state.
- Existing API write payloads and ordering logic are unchanged; no product availability or category data was modified.
- Native source and regression assertions are committed together as `d06fdb990b4137b2696c9692d7d19797406d624c`; exact-source Android release workflow is pending.
- Prompt 6 remains Partial; broader native action inventory still needs audit.


### Prompt 14 follow-up — Name-only Khata ledger entry type validation (2027-01-02)

- The Admin name-only ledger endpoint now accepts only the explicit `debit` (Udhaar) or `payment` (Jama) entry types before calling the RPC. Amount bounds, account/request UUID checks and description limits remain in place.
- Source and regression assertion commit: `6488a1b7121f6a5c61463de33d5abb368b2c1ab2`. Exact-source Admin JavaScript regression workflow `53305932303` and Deno type-check workflow `53305932305` both completed successfully.
- No ledger data or database schema was changed. Prompt 14 remains Partial pending broader mutation and database business-rule audit.


### Prompt 6 CI reconciliation — Native Admin Khata action safeguards (2027-01-02)

- Native Admin device-access Approve/Reject and name-only Khata creation guards (`980ffc308833a780f924fe66a2de34240909f69f`) passed core tests, the Khata regression assertion step, Customer/Admin compilation, signed APK build, package/signature/Firebase verification and artifact upload in workflow `53305330661`. The final public GitHub Release publication step failed with HTTP 403 `Resource not accessible by integration`; the APK build/artifact itself succeeded.
- Native Admin receipt-photo deletion guard (`2c9438e9bc0327dc909546c873483743a16d01d4`) passed the same core tests, Khata regression assertions, Customer/Admin compilation, signing, package verification and artifact upload in workflow `53305437666`. Its public Release publication step encountered the same GitHub token permission 403.
- These are client-side safeguards; no live device approval, name-only account, receipt, customer or ledger records were changed. Prompt 6 remains Partial.


### Verification reconciliation — website Admin hardening batch (2027-01-02)

- Final source HEAD: `b6247e6e48f0a6fc07ae955229c030ecaa577e61`.
- Final website JavaScript regression + inline-script parsing workflow: `53308139863` — Success.
- Earlier source-head runs also passed for counter bill history recovery (`53307665795`) and Admin order refresh recovery (`53307807479`). The intermediate customer skip-navigation commit run (`53308024977`) correctly failed because the product-list guard was not present yet; the guard was then added and the complete latest workflow passed.
- This is source/CI verification only, not manual browser/device/end-to-end acceptance. No user testing has been requested.


### Step 2 bulk security batch — bounded Edge Function request bodies (2027-01-02)

- Added shared `supabase/functions/_shared/request-body.ts` with streaming byte limits, Content-Length pre-check, UTF-8 validation, JSON parse validation and object-only JSON bodies. The reader cancels immediately when the actual streamed byte count exceeds the configured maximum.
- Applied a 64 KiB JSON body limit to `store-notifications` and `yaseen-fcm`.
- Applied a 64 KiB JSON limit plus a 6 MiB bounded multipart read to `store-complaints`; the existing 5 MiB image validation and actual JPEG/PNG/WEBP signature check remain intact.
- Replaced the supplier bill-name endpoint's post-allocation text-length check with a streaming 12.5 MB limit, retaining the existing 9 MiB decoded image limit, MIME allowlist and file-signature validation.
- Oversized requests return HTTP 413; malformed/non-object JSON and invalid UTF-8 return HTTP 400. Existing auth, Origin checks, service-role operations, database writes and customer/order/financial logic are unchanged.
- Added CI source assertions and full Deno type-check of all repository-managed Edge Function entrypoints. No function was deployed and no production data or secrets were touched.
- Prompt 14 remains Partial pending remaining endpoint/business-rule/DB constraint audit and deployment/runtime verification. Prompt 16 remains Partial pending full browser/native upload-route inventory.


### Bounded-body CI correction (2027-01-02)

- The first Deno type-check identified a TypeScript BodyInit mismatch when rebuilding the bounded multipart complaint request from a Uint8Array. Converted the bounded bytes into a fresh ArrayBuffer before constructing the Request; this preserves the exact byte-limited payload and avoids unsafe casts.
- The regression/source assertion workflow passed; final Deno type-check is rerunning against the corrected source commit.


### Step 2 follow-up — streaming image-search payload limits (2027-01-02)

- Both public product-photo search Edge Functions now enforce their existing 20 MB maximum while streaming the request body, instead of reading the entire body into memory before checking its byte length.
- Retained the existing 7,000,000-character Base64 cap, JPEG/PNG/WEBP MIME/signature validation, catalogue item cap, Origin/rate-limit behaviour and provider calls.
- Oversized streaming bodies return HTTP 413; malformed UTF-8 returns HTTP 400. The previous declared Content-Length fast-reject is now handled by the shared bounded reader, including malformed Content-Length rejection.
- CI source assertions now cover six Edge Functions using bounded reads; full Deno type-check covers all entrypoints. No image-search provider was called and no production data was changed.


### Step 2 follow-up — unify customer account and Khata bounded JSON parsing (2027-01-02)

- Customer Account and Customer Khata Edge Functions now use the same streaming 64 KiB JSON reader as the other secured endpoints. This replaces duplicated post-buffering length checks and ensures chunked bodies are capped while being read.
- Existing mobile/PIN/device/session validation, Origin checks, RPC calls and customer-account/Khata workflows remain unchanged. Oversized requests return 413; malformed JSON, invalid UTF-8 and non-object JSON return 400.
- Expanded CI assertions to cover eight Edge Functions using the shared bounded reader, then type-check every repository-managed Edge Function.


### Step 2 follow-up — bounded request-body unit tests (2027-01-02)

- Added isolated Deno tests for Content-Length fast rejection, streamed-body overflow rejection, valid object JSON acceptance, malformed JSON rejection, array rejection and invalid UTF-8 rejection.
- Edge Function CI now runs these helper tests before type-checking all deployed entrypoints. This validates the shared request parser without calling Supabase, Firebase, external AI providers or production data.


### Step 1 security regression fix — preserve Khata receipt uploads (2027-01-02)

- Audit found that the shared 64 KiB JSON limit would also reject the existing Admin Khata receipt-photo JSON payload, even though the established endpoint supports up to 4 MiB decoded images in a private bucket.
- Corrected `customer-khata` to stream-limit the full request to 6 MiB, then enforce the original 64 KiB envelope for every action except `admin-upload-receipt`. The receipt action retains its stricter 5.6 MB Base64-character and 4 MiB decoded-byte checks, MIME allowlist, image-signature verification, private bucket upload and 30-day expiry.
- This avoids breaking the existing receipt workflow while retaining bounded reads for every action. CI assertion updated. No receipt was uploaded and no production data was changed.


## Step 2 — Performance follow-up (2027-01-02)

- Re-inspected the current website `main` source. Storefront catalogue boot already loads independent categories/products/banners/offers/pricing/festival data in parallel; delivery settings and shop control also load in parallel.
- Existing storefront single-flight protection covers store load, stock refresh, order refresh and notification refresh; background polling pauses while the tab is hidden. Stock refresh uses a narrow projection and only fetches the full catalogue if product IDs change.
- Existing `_headers` provides one-hour cache with stale-while-revalidate for `/assets/*`, short revalidated CSS/JS caching, and no-store for Admin/bill routes. Live Worker response verification remains pending; no deployment routing config was found at repository root under the usual Wrangler filenames.
- Added progressive browser-native off-screen rendering deferral for storefront product cards using `content-visibility:auto` with an intrinsic-size estimate. This keeps all cards in the DOM and preserves existing search, filtering, cart and accessibility event paths; it is a rendering optimization, not true DOM-windowing virtualization.
- Added a CI regression assertion for the product-card rendering rule. Native apps already use Compose lazy lists; no duplicate virtualization layer was introduced.
- Added a shared in-flight guard around the Admin dashboard's read-only bootstrap load so concurrent dashboard entry/refresh triggers reuse one pending six-query load instead of issuing duplicate catalogue/configuration reads. Mutations are deliberately not deduplicated.
- Step 2 implementation batch is complete at source/CI level: parallel loading, safe read-only in-flight dedupe, native lazy lists, browser-native off-screen catalogue rendering, existing hidden-tab polling controls, and existing cache policies are in place. Live Worker cache-header confirmation and measured browser/device performance remain separate runtime verification items; they are not claimed as complete.
- No production deploy, customer/order/financial data changes, or paid infrastructure added.


## Step 3 — UX reliability and accessibility (started 2027-01-02)

- Added a retry action to Admin notification loading failures. The error remains text-only (safe from HTML injection), retry disables itself while reloading, and the pending label is visible. Existing notification mutation paths remain unchanged.
- Added CI regression assertions for retry availability and pending feedback.
- Continue auditing remaining high-value retry states, keyboard focus order, contrast states and reduced-motion coverage across website and native Compose screens. Manual device/browser verification remains pending.


## Step 2 — Performance consolidation (2027-01-02)

- Re-audited both current `main` branches before editing. Website head before this batch: `172f19c5bdd5e085df83385d78f0c625983238ce`; Native head: `1076693bd0bc7239a224cf1187b0f6bd803b022c`.
- Storefront: independent initial catalogue reads already run in parallel; stock/order/notification refreshes are single-flight; hidden-tab polling pauses; image loading uses lazy loading/async decoding. Product cards already use browser-native `content-visibility:auto` with intrinsic sizing, a lower-risk rendering deferral than DOM virtualization. Removed a redundant duplicate CSS rule rather than adding a second virtualization layer.
- Admin: full catalogue/category/offer/banner/pricing reads already run in parallel and `loadAll()` already shares an in-flight refresh. Added shared in-flight protection for Admin Counter Bill History, Product Reviews and Festival Campaign reads. These are read-only requests; mutation paths are intentionally not deduplicated.
- Native Customer startup already gates parallel calls with `Semaphore(3)`; Native Admin bulk loader gates parallel calls with `Semaphore(4)`; both apps use Compose lazy list primitives. Core StoreApi already retries transient 408/429/5xx and IO failures with bounded exponential backoff and Retry-After support.
- Existing website `_headers` contains short revalidation for HTML/CSS/JS, one-hour asset caching with stale-while-revalidate, and no-store for Admin/bill pages. Live Worker response headers remain an external runtime check and are not claimed verified.
- Added CI assertions for Admin read-only single-flight guards. Step 2 is considered implementation-complete at source level; live Worker header confirmation and real-device performance measurements remain unverified and must be recorded as runtime limitations, not silently treated as passed.
- No production deploy, schema/data changes, customer/order/financial mutations, or paid services.


## Step 3 — UX reliability and accessibility started (2027-01-02)

- Re-audited current website `main` after Step 2 completion. Existing customer/Admin focus-visible outlines, keyboard skip-navigation, WCAG AA muted-text contrast guard, reduced-motion support, and scroll-anchor preservation were present.
- Expanded reduced-motion behavior on both customer storefront and Admin: all CSS animations/transitions now collapse to a near-zero duration, animation iteration is capped, transition delays are removed, and smooth scrolling is disabled. Existing interaction transforms are still suppressed.
- Added CI assertions that both web experiences include the expanded animation and transition suppression.
- Further Step 3 work remains: audit focus order/keyboard operation of interactive overlays and complex forms, verify contrast of key status/button combinations, review native accessibility labels and reduced-motion behavior, and broaden retry/feedback coverage. No claim of full accessibility certification.


- Additional Step 3 accessibility pass: labelled the Admin section navigation landmark, synchronized `aria-current="page"` with active tabs in both the normal router and fallback router, and exposed selected category state with `aria-pressed` on the storefront's keyboard-operable category controls. CI now asserts these accessibility states.


## Step 3 — UX reliability and accessibility (2027-01-02)

- Completed source-level Step 3 batch: expanded reduced-motion handling for customer storefront and Admin; labelled Admin section navigation; synchronized `aria-current="page"` in normal and fallback tab routers; exposed selected state for keyboard-operable storefront category controls.
- Existing keyboard skip links, visible focus outlines, muted-text contrast guard, scroll-anchor preservation, and retry/button pending-state foundations were audited and retained.
- Website CI run `53319984010` passed on commit `1fe662204199b420ba159a7fe1c447c7b7c330f1`.
- Step 3 source-level scope is complete. Full screen-reader/manual keyboard checks and colour sampling across every dynamic state remain unverified; no WCAG certification is claimed.

## Step 4 — Native parity, session security and regression coverage (started 2027-01-02)

- Re-audited native Customer/Admin session handling: Admin Supabase refresh token is stored in Android EncryptedSharedPreferences and the rotated token is synchronously committed; Customer shopping-account and Khata session tokens are stored in separate EncryptedSharedPreferences stores.
- Added a pure validation helper requiring a nonblank rotated refresh token, plus unit tests for valid/missing/blank rotation results.
- Added Android CI source guards for encrypted session storage, refresh-token rotation, bounded Customer/Admin request concurrency, lazy list baselines, and primary Customer toolbar accessibility labels.
- Native CI for the latest Step 4 commits is running; no success claim until the exact latest main commit completes.
- Further Step 4 remains: audit session expiry/logout paths and integration boundaries, add regression guards for remaining parity/security gaps, and inspect customer/admin native workflows together. No live customer/session/order mutation performed.


## Step 4 — Native parity, session security and regression coverage (2027-01-02)

- Audited native Customer/Admin integration against website Edge Function contracts: Customer Account `logout` and Khata `logout` actions are supported server-side and invoked by the corresponding native flows. Account and Khata sessions use separate encrypted preference stores; logout/expiry paths clear local tokens and state.
- Admin Supabase refresh token is held in `admin_secure_session`, rotated on restore and synchronously persisted; invalid/expired refresh clears the local session. Missing/blank rotated token is rejected and covered by a core unit test.
- Added native CI checks for encrypted session storage, refresh rotation, expiry/logout cleanup, account-vs-Khata session isolation, Customer/Admin bounded parallel loading, Compose lazy lists, key toolbar accessibility labels, and existing Khata duplicate-submit protection.
- Native workflow run `53320252791` on `02d894826f8bfb6f9155ad4cb988e3875ad2234a`: core unit tests and session/concurrency/accessibility/Khata source guards passed; release compilation was still in progress at last poll. A final logout-cleanup CI guard was added in commit `13d42633d9e29f0646b50bc7008cf6c6b3c1a276`; its run `53320658898` was queued behind the in-progress native release job.
- Earlier native run `53320124569` on the same app-source changes completed release compilation, signed Customer/Admin APK builds, APK signature/package/version/Firebase verification, and artifact upload successfully. The separate public GitHub Release publishing step failed with HTTP 403 (`Resource not accessible by integration`); this is a repository Actions-token permission limitation, not an APK build failure. No permissions were weakened or secrets changed to bypass it.
- Step 4 source implementation and integration audit are complete. Final queued CI guard and public release publication limitation are explicitly retained for Step 5 release-readiness reconciliation; no live customer, order, Khata or financial records were changed.


## Step 5 — Final 27-prompt audit and release-readiness reconciliation (2027-01-02)

- Re-fetched both repository heads and confirmed work remains on the existing `main` branches: Website `0431079f119f047e5648a7593d6df3c8fb49b497`; Native `13d42633d9e29f0646b50bc7008cf6c6b3c1a276`. No branch was created or switched.
- Reconciled the active shortlist against the 27 numbered rows above. The three paid/scale-dependent items (autoscaling, database read replicas and table partitioning) remain excluded and are not counted as unfinished active prompts.
- Latest Native Step 4 workflow `53320658898` on exact Native main HEAD `13d42633d9e29f0646b50bc7008cf6c6b3c1a276` completed successfully. Core unit regression tests, encrypted-session/refresh-token checks, bounded-loading/accessibility checks, session-expiry/logout cleanup, Admin Khata duplicate-submit checks, Customer/Admin release compilation, signed APK builds, APK signature/package/version/Firebase verification, artifact upload and public APK release all passed. The run produced the unexpired `yaseen-kirana-store-signed-apks` artifact (54,473,279 bytes). Earlier run `53320252791` failed only at public-release publication; it is superseded by the successful exact-HEAD run and is not the current release status.
- Reconciled prompt 27 to Partial: read-only concurrency smoke test `53266801271` passed with 15 storefront GET requests in three batches of five. This is not a stress test, capacity benchmark or measured load baseline.
- Active 27-item status after reconciliation: 6 Verified, 18 Partial, 3 Not applicable, 0 Needs audit, 0 Deferred. Strict Verified coverage is 6/27 (22.2%). A simple half-credit estimate for Partial items is (6 + 18×0.5)/27 = 55.6%; this is a progress estimate, not a claim that 55.6% of prompts are fully verified.
- Step 1–4 source-level implementation batches are complete. Step 5 audit/tracker reconciliation is complete. The 27-prompt implementation roadmap is therefore closed at the current source/CI evidence level, with the 18 explicitly Partial items still carrying their listed coverage/runtime limitations.
- Outstanding evidence/acceptance limits are not hidden: live Cloudflare Worker cache-header confirmation; remaining server-side business-rule and upload-route coverage; full browser/native retry and button-feedback coverage; true web DOM virtualization; complete design-token adoption; full dynamic-state contrast, keyboard and screen-reader checks; browser/device performance measurements; live refresh/revocation behaviour; full backoff coverage outside native; uptime notification delivery; and stress/load testing. No WCAG certification or production runtime guarantee is claimed.
- Manual customer/admin device and browser acceptance testing remains 0% and has not been requested during this roadmap. User testing should happen after this source/CI audit, before treating the changes as accepted in daily production use.
- No production deployment, schema migration, customer/order/Khata/receipt/financial record mutation, secret change, paid infrastructure, or new test project was performed in Step 5.
