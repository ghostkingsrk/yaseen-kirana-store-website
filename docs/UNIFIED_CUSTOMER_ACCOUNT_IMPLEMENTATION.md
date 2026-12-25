# Unified Customer Account — Implementation Blueprint

**Status:** The three additive account migrations are applied to Production and `customer-account` Edge Function is ACTIVE (v1). Admin Account Center is integrated in the Admin APK. Customer APK account login/register/PIN recovery, session-backed checkout, and automatic account-based My Orders are now committed to native `main`; latest native commit is `606f38b22418d1d589ddeccf9aca8e93a5b91152`; Native Android Release Build #1262 passed all compile, signing, package ID, Firebase service, artifact upload, and public release checks.
**Target:** Website + Customer APK + Admin APK.
**Branch policy:** Existing `main` branches only.

## Confirmed current architecture

- Shopping order history currently uses `store_customer_order_access` with `order_id`, `customer_mobile`, and `access_key_hash`.
- `store_orders` stores the customer mobile and a unique numeric `order_number`; the order number remains an Admin operational identifier.
- Khata currently has its own `store_debtor_customer_accounts`, `store_debtor_customer_sessions`, and `store_debtor_customer_access_requests` structures. Khata accounts include a PIN hash, lockout counters, approval state, and credit/reminder settings.
- FCM tokens and notifications currently include `customer_mobile` routing fields.
- Existing customer shopping access and Khata identity are therefore separate today. Do not describe them as already unified.

## Target identity model

Introduce one canonical shopping identity with:
- immutable customer UUID;
- normalized unique mobile number;
- display name;
- server-side PIN hash (never plaintext PIN);
- account status and lockout metadata;
- timestamps.

Use opaque, random, revocable server sessions. Store only a cryptographic hash of each session token in the database. Sessions must be scoped to a device/platform, expire, support last-seen tracking, and be individually/all revocable.

Khata must remain a permission attached to the canonical customer identity, not a prerequisite for shopping registration. Existing Khata approval remains Admin-controlled. Existing Khata ledger/account data must be preserved and linked only after a verified identity match; never merge accounts merely because mobile strings happen to match.

## Order ownership

Add a nullable canonical customer UUID reference to orders during a compatibility period. New authenticated checkouts must set this reference server-side from the validated session, never from a client-supplied customer ID. The customer order-history RPC must accept/validate the opaque session and return only rows owned by that identity. Admin continues using the existing unique `order_number`.

Historical orders must not be automatically attached to a new account using mobile number alone. They remain unclaimed until verified or are retained as legacy records. Any cleanup requires a verified backup, dependency review, and explicit approval.

## Guest and checkout flow

1. Guests can browse catalog and add items to a persistent cart.
2. Checkout prompts Create Account / Login.
3. Registration collects name, mobile, six-digit PIN and confirmation.
4. Duplicate mobile directs to login/recovery; it never creates a second identity.
5. Successful authentication preserves the cart and resumes checkout.
6. Order placement requires a valid server session.
7. My Orders loads automatically from the authenticated identity; no mobile or order-number input is shown to customers.

Website and Customer APK must use the same API contract and ownership rules.

## Admin Account Center

Add a dedicated, isolated Admin feature module/screen rather than rewriting the large existing Admin MainActivity. It should expose only Admin-authorized operations:
- customer lookup/list;
- pending PIN recovery requests and in-person verification;
- PIN reset approval and session revocation;
- Khata approval/rejection;
- device/session list and revocation;
- account activity/audit history.

A PIN reset must invalidate previous sessions. No paid SMS OTP or WhatsApp API is assumed for initial release.

## Notification and adjacent feature ownership

Migrate customer FCM registration and notification delivery to authenticated customer identity/device sessions. A mobile number supplied by a client is not proof of account ownership. Apply the same ownership check to order-linked complaints, feedback/reviews, and other customer-private data where applicable.

## Rollout sequence and safety gates

1. Reconfirm both `main` SHAs and CI status before each batch.
2. Additive schema and RPC foundation; no destructive cleanup.
3. Unit/integration tests for duplicate mobile, invalid PIN, lockout, session expiry/revocation, and cross-customer access denial.
4. Website guest/cart/checkout integration.
5. Customer APK integration, keeping Admin code untouched.
6. Admin Account Center in isolated components; preserve current Khata screens.
7. FCM and adjacent feature ownership migration.
8. Regression tests on both APKs and website; inspect Admin launch/navigation and existing features.
9. Only after verified migration and backup may legacy data cleanup be considered.

## Mandatory release gates

- Website JavaScript checks pass.
- Native Android CI build passes.
- Admin APK opens and existing Admin navigation/Khata workflows are regression-tested.
- Customer APK builds and guest/cart/login/checkout/My Orders flows are tested.
- RLS/RPC checks prove Customer A cannot read or mutate Customer B's data.
- No production destructive SQL without a separately reviewed backup and explicit approval.

## Implementation progress — 2026-12-25

### Production backend
- Production project `ijlakzfwilussjrrkpfr` has all three additive migrations applied:
  - `20261225100000_unified_customer_identity_foundation.sql`
  - `20261225110000_customer_account_checkout_and_recovery.sql`
  - `20261225120000_customer_account_admin_audit_log.sql`
- Edge Function `customer-account` is deployed and ACTIVE (v1), with `verify_jwt=false` because it validates custom customer session hashes and independently verifies Admin JWTs for Admin actions.
- Read-only Admin Account Center refresh was observed in production logs. All six backing PostgREST reads returned HTTP 200: shopping accounts, PIN reset requests, sessions, Khata links, approved Khata accounts, and audit history.
- Production counts at deployment verification: 38 existing orders, 32 legacy order-access rows, 2 existing Khata accounts, 0 new shopping accounts, 0 shopping sessions, and 0 audit rows. Existing order and Khata records were not changed.
- Security Advisor still reports pre-existing/broader SECURITY DEFINER and leaked-password-protection warnings. No broad privilege changes were made; a separate focused security review remains required.
- Additional read-only production privilege audit confirms RLS is enabled on all five new account tables, with zero anon/authenticated policies and table grants only to `service_role`; direct client table access remains denied.

### Admin APK
- Dedicated Customer Account Center is integrated without replacing legacy Customers or Khata Management.
- Includes account list, pending PIN recovery queue, session list/revocation, explicit approved-Khata linking with duplicate protection, and activity history.
- Native release Build #1257 passed and signed Customer/Admin APKs were published.
- User confirmed the Admin Customer Accounts screen now opens without the previous Store API 400 error. The read-only list refresh is verified; no real reset, session revoke, or Khata link action has been performed.

### Website account flow audit
- Existing `customer-account.js` already provides shared register/login/PIN recovery, secure-session API calls, checkout gating, profile fill, session validation, logout, and device-key-bound legacy order claim.
- Existing `index.html` order loader switches to `customer-account/orders` when a shopping-account session exists; it no longer depends on the old mobile/order-number form for authenticated account orders.
- My Orders page copy now clearly describes cross-platform account history and removes duplicate device-only wording; website JS syntax workflow #456 passed. Website account status/logout control is committed in `customer-account.js`; syntax workflow #457 passed. A module-scope handoff issue was found during audit: the My Orders opener was not exposed on `window`, so login-resume could not open the panel from a closed state. It is now explicitly exposed in commit `b9f330a88c0e040c37bfa48ee99ee836dd4f6946`; website syntax workflow #458 passed. Session-expiry handling now also clears stale signed-in profile display and unlocks checkout fields in commit `a83f9221bcdb204168e8837a453ce9ff9a16e6b6`; website syntax workflow #459 passed.
- Website checkout already calls `place_store_order_with_account_and_offer_and_delivery_slot` using the SHA-256 hash of the opaque session token, and retains the device access-key binding as a compatibility layer for cancellation/complaints.
- Source audit confirms both website and Customer APK use the same production Edge Function actions and the same account-bound checkout RPC. No new website code change was needed in this audit.

### Customer APK — current batch
- Added `CustomerAccountDialog.kt` for registration, login, generic PIN-reset request, and Admin-issued 12-digit reset-code completion.
- Shopping-account session token is stored in EncryptedSharedPreferences, separate from the Khata session.
- Checkout now requires a valid shopping-account session and uses the account-bound checkout RPC. Customer name/mobile are filled from the authenticated profile.
- My Orders now loads by authenticated account session without asking the customer to re-enter mobile or order number. Existing device-bound orders are claimed only when the saved device access key matches; no mobile-only historical linking is performed.
- Existing device access-key binding is retained after new account checkout to preserve legacy complaint/review/cancellation compatibility during rollout.
- If that compatibility binding fails transiently after checkout, the pending order ID/mobile are already saved locally; Customer APK now retries the same idempotent device-key binding on next app launch and clears the pending marker only after success (native commit `1394380b03448e39bc10184fabf530005291a738`).
- Account integration source commit: `227f2476ffd9bb84714157ea3616e41725709b3b`; duplicate My Orders refresh action removed in follow-up native commit `9a1d21bce96b309b3f32d68d90646d4acc8ae682` (native `main`).
- Native Build #1260 failed at Customer Kotlin compilation because `CustomerAccountDialog.kt` was missing the Compose `dp` import; Admin Kotlin compilation itself passed. The missing import was added in commit `4eb17279049764ba5c4d44295f2696e96232bdcc`; PIN masking and scroll support were added in `606f38b22418d1d589ddeccf9aca8e93a5b91152`. Build #1262 (run `51794715447`) passed all 23 job steps, including Customer/Admin release compilation, signing, package IDs, Firebase service, artifact upload, and public release publishing. Release tag: `android-v1.3.1-build-1262`. A small UI cleanup removed the duplicate My Orders refresh action in commit `9a1d21bce96b309b3f32d68d90646d4acc8ae682`; Build #1263 (run `51800626895`) passed all compile, signing, package ID, Firebase, artifact, and publish steps. A further safe reliability fix adds a next-launch retry for a failed device-access binding in native commit `1394380b03448e39bc10184fabf530005291a738`; Build #1264 (run `51800873759`) passed end-to-end, including compilation, signing, package/Firebase verification, artifact upload, and public APK publishing. Release tag: `android-v1.3.1-build-1264`.

## Next steps and safety gates
1. Verify Build #1260 compile, signed APK creation, package IDs, and Firebase service checks. Keep Admin crash risk as the top release gate.
2. Install the new Customer APK and manually test login, registration, duplicate-mobile handling, session persistence, logout, PIN recovery request, and checkout cart preservation.
3. Do not create a real production test customer account until the user explicitly approves a named test identity/mobile/PIN; current production shopping-account count remains zero.
4. Test account-bound order creation only after a controlled test account is approved. Verify My Orders ownership and that Customer A cannot access Customer B's orders.
5. Complete website and Customer APK parity, then test account session revocation and PIN reset with a controlled test account.
6. Cross-device limitation to close: account-based My Orders visibility works across sessions, but legacy cancellation, complaint, and some review/FCM actions still use the original device access key. Migrate those actions to account-session ownership checks in a separate reviewed batch before claiming full cross-device action parity.
7. Keep historical order claiming device-key-bound only. Never bulk-attach by mobile number or merge Khata records based on mobile string alone.
8. Keep all work on existing `main` branches. Do not perform destructive cleanup or broad privilege changes without separate review and explicit approval.

## Current change boundary

The database migration and Edge Function are source-controlled foundations only. Production schema and function deployment remain blocked until the migration is reviewed/tested and all client integrations are ready. Website checkout/My Orders UI, Customer APK integration, Admin Account Center, FCM ownership migration, and end-to-end regression remain pending.
