# Unified Customer Account — Implementation Blueprint

**Status:** Design baseline only; no production schema or customer data changed.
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

## Current change boundary

This document is a design artifact only. It does not create tables, alter functions, deploy Edge Functions, change app code, migrate historical orders, or delete customer/Khata data.
