# Anonymous Customer RPC Security Review

**Project:** Yaseen Kirana Store  
**Supabase project ref:** `ijlakzfwilussjrrkpfr`  
**Review date:** 2026-12-26  
**Scope:** Read-only review of anonymous-callable `SECURITY DEFINER` functions in the exposed `public` schema.  
**Change status:** No production permissions, functions, or customer data were changed.

## Executive summary

Supabase Security Advisor currently reports 10 anonymous-callable `SECURITY DEFINER` functions. Public execution is not automatically a vulnerability: checkout, delivery-slot discovery, and customer self-service operations need public entry points. Each function must enforce its own authorization and input limits because it executes with the function owner's privileges.

The review found several intentional protections, but also customer actions that rely on order UUID + mobile number instead of a verified customer session or high-entropy order access credential. These are candidates for hardening. Do not broadly revoke anonymous execution: doing so could break guest checkout, order history, cancellation, slots, feedback, and other storefront flows.


## Fresh production re-check (2026-12-26)

A second read-only check against the live Free project confirmed the following additional details:

- `store_orders.customer_account_id` now exists. The account-based checkout RPC validates a 64-character lowercase SHA-256 session hash against an active, unrevoked, unexpired row in `store_customer_sessions`, then writes the account ID onto the created order.
- The current `submit_store_product_review(...)` function still validates only completed order + normalized mobile + product membership. It does **not** compare `store_orders.customer_account_id` to a validated customer session. The current `submit_store_customer_feedback(...)` function likewise checks only order UUID + normalized mobile when an order is supplied.
- The four reviewed RPCs `bind_customer_order_access`, `submit_store_product_review`, `submit_store_customer_feedback`, and `subscribe_store_restock_alert` are currently executable by both `anon` and `authenticated`. This is an observed grant state, not by itself proof of exploitability. Do not revoke access blindly because guest checkout and customer flows may depend on anonymous access.
- Security Advisor currently reports 10 anonymous-callable `SECURITY DEFINER` functions and a separate warning that leaked-password protection is disabled. Several anonymous functions are intentional customer workflows; review each body and client contract before changing grants. Enabling leaked-password protection is an Auth configuration change and has not been performed.
- All read-only checks completed without changing production data, grants, function definitions, Auth settings, or customer records.

### Updated safe implementation path

1. For account-owned orders (`customer_account_id IS NOT NULL`), require a validated customer session hash and confirm that the session's customer ID matches the order's account ID before allowing review submission or order-linked feedback.
2. For legacy/guest orders, use the existing high-entropy order access key (the `store_customer_order_access.access_key_hash` record) as ownership proof rather than mobile number alone. The client must send the matching key securely; do not log it.
3. Keep general feedback without an order ID available to guests if that is the intended storefront experience.
4. Update website and Customer APK callers together, preserve legacy checkout/history flows, and add negative/positive tests before deploying the database migration.
5. Do not implement a mobile-only compatibility fallback for account-owned orders; that would leave the newly observed account-ownership gap open.

The implementation remains blocked on locating and reviewing the exact website and Customer APK call sites. No production change should be made until that compatibility review and isolated tests are complete.

## Function-by-function findings

| Function | Current observed control | Assessment |
|---|---|---|
| `is_store_admin()` | Returns true only when `auth.uid()` exists and matches `store_admin_users`. | Public call itself is safe; anonymous caller gets false. |
| `get_available_store_slots(...)` | Validates order type and restricts date range to configured advance window. Returns available slot metadata only. | Public read appears intentional. |
| `place_store_order_with_account_and_offer_and_delivery_slot(...)` | Requires a 64-character lowercase hex session hash; joins to an active, unrevoked, unexpired customer session and active account before checkout. | Stronger account-bound path observed. Continue regression testing. |
| `place_store_order_with_offer_and_delivery_slot(...)` | Public guest checkout wrapper; validates order type, packing preference, slot capacity/date and delegates to the base checkout function. | Public guest checkout appears intentional. Review base pricing/stock/offer validation separately; do not revoke without a guest-checkout migration plan. |
| `bind_customer_order_access(...)` | Checks order UUID + normalized mobile, requires a 32-character-or-longer access key, hashes it with SHA-256, locks the order row, and refuses rebinding to a different key. | **Hardening candidate:** the initial bind is based on order UUID + mobile before the client-selected access key is stored. A person who obtains both values may race the legitimate first bind. Prefer a server-minted one-time claim secret or verified account session for new orders; retain a compatibility path only for legacy orders. |
| `get_customer_store_orders_secure(...)` | Requires matching normalized mobile and SHA-256 hash of the supplied access key; returns at most 30 matching orders. | Access-key protected. Ensure keys are generated with cryptographically secure randomness and never logged. |
| `customer_cancel_store_order_secure(...)` | Requires matching mobile + SHA-256 access-key hash; restricts cancellation to accepted/processing orders within 15 minutes. | Access-key protected. |
| `submit_store_customer_feedback(...)` | Validates name, mobile format, feedback type, rating and message length. When an order UUID is supplied, checks that the mobile matches that order. | **Hardening candidate:** order-linked feedback does not require account session or order access key; a known order UUID + mobile may permit impersonated feedback. |
| `submit_store_product_review(...)` | Requires a completed order, matching mobile, product membership in that order, and rating/review length limits. On order/product conflict, updates the existing review. | **Higher-priority hardening candidate:** no customer session/access-key check; someone with order UUID + mobile may submit or overwrite a review. |
| `subscribe_store_restock_alert(...)` | Validates mobile and available product, then upserts one pending subscription per product/mobile. | Public subscription is expected, but no rate limit was visible in the function body. Review abuse throttling and consent/number-verification design. |

## Recommended implementation order

1. **Product reviews:** require a verified account session for account-owned orders, or the existing high-entropy order access credential for legacy orders. Do not accept mobile number alone as proof of ownership. Preserve the one-review-per-order/product rule and pending moderation state.
2. **Order-linked feedback:** apply the same ownership verification when an order UUID is supplied. Keep general non-order feedback available as a guest workflow if desired.
3. **Initial order-access binding:** use a server-generated one-time claim token or account session for newly placed orders. Keep old-order compatibility explicit and time-bounded; do not break Customer APK retry behavior.
4. **Restock alerts:** add per-IP/device/mobile/product throttling at a trusted server boundary, and consider verification/consent before sending messages.
5. **Guest checkout:** separately inspect the base `place_store_order_with_offer` function for server-side price, stock, offer, quantity, and idempotency enforcement before modifying any checkout permissions.

## Required tests before deployment

- Customer A cannot create or overwrite Customer B's review using only B's order UUID and mobile number.
- Customer A cannot submit order-linked feedback as Customer B.
- A valid account session can submit a review/feedback for its own order.
- Legacy access-key flows still work for eligible legacy orders.
- First-bind race: only the legitimate one-time claim token/session can bind the order.
- Anonymous slot lookup and guest checkout still work.
- Customer order history and 15-minute cancellation rules remain unchanged.
- Rate limits reject repeated restock subscriptions without blocking legitimate customers.
- Admin moderation and existing review/feedback screens continue to work.

## Safety boundary

No function grants were changed, no customer RPC was revoked, no production migration was applied, and no real customer order was used for testing. These changes require a source/client compatibility review and isolated tests before any production deployment.

## Related documentation

- [Supabase database linter: anonymous SECURITY DEFINER functions](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable)
- [Supabase Auth password security](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)
- [Production Backup & Recovery Runbook](PRODUCTION_BACKUP_RECOVERY_RUNBOOK.md)


## Client call-site discovery update — 2026-12-26

The exact website call sites are now located on the current `main` tree (commit `136c4a4b6615e8dfcb5d1a6d81b87e8063987a43`):

- `index.html` invokes `submit_store_product_review` with only `p_order_id`, `p_product_id`, `p_mobile`, `p_rating`, and `p_review`. The client reads the mobile number from `localStorage` and does not pass a customer-account session proof to this RPC.
- `index.html` invokes `subscribe_store_restock_alert` with `p_product_id` and `p_mobile`; this remains a public opt-in stock-alert flow, separate from order ownership.
- `index.html` invokes `submit_store_customer_feedback` with feedback fields and optional `p_order_id`; it does not pass a session/access-key proof. When an order is selected, the UI asks for mobile digits, but the RPC currently relies on order UUID + mobile match.
- The native Customer APK repository's current `customer/src/main/java/in/yaseenkirana/customer/MainActivity.kt` contains no calls to these three RPCs, so the website is the presently identified client surface for this review. This does not rule out a future native feature.
- The account-checkout migration links new account checkout orders to `store_orders.customer_account_id`, while legacy guest orders intentionally remain nullable/unclaimed. This gives the server a useful split for a compatibility-safe authorization patch.

### Implementation status after locating clients

The earlier “client call sites not found” blocker is resolved for the website. The next safe implementation step is to design and test a new migration plus website client change together: account-owned orders should require a valid matching customer session; legacy/guest orders should require the existing high-entropy order access key rather than mobile alone. Feedback without an order ID can remain a general guest feedback path if intended. Before writing the migration, inspect how the website stores and refreshes account session tokens and how order access keys are generated/persisted, then build isolated tests for both account and legacy paths. No source, migration, grants, or production settings have been changed in this discovery update.


### Ownership proof mechanics confirmed in website source

- Website account sessions are exposed through `window.yaseenCustomerAccount.getSessionToken()`; checkout hashes the raw session token using `hashSession()` before calling the account-checkout RPC. This is a viable client-side pattern to reuse, while the database must validate the hash against active/unexpired session rows and account ownership.
- Website guest/legacy order access key is generated from 32 random bytes via `crypto.getRandomValues`, persisted in `localStorage` as `yaseen_customer_order_access_key_v1`, and bound to orders through `bind_customer_order_access`. The server stores its SHA-256 hash. A hardening RPC can accept this existing 64-hex key and compare its digest to the order's access record without sending the raw key to storage.
- Account checkout currently also attempts this legacy access-key binding after order creation. A future migration should avoid making that bind the only review/feedback authorization for account-owned orders, and should not remove the existing binding because legacy order history and claim flows depend on it.
- These mechanics were inspected from source only; no live customer session, order, key, or production data was used.
