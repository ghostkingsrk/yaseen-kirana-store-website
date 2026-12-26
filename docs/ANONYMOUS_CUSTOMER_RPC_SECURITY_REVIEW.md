# Anonymous Customer RPC Security Review

**Project:** Yaseen Kirana Store  
**Supabase project ref:** `ijlakzfwilussjrrkpfr`  
**Review date:** 2026-12-26  
**Scope:** Read-only review of anonymous-callable `SECURITY DEFINER` functions in the exposed `public` schema.  
**Change status:** No production permissions, functions, or customer data were changed.

## Executive summary

Supabase Security Advisor currently reports 10 anonymous-callable `SECURITY DEFINER` functions. Public execution is not automatically a vulnerability: checkout, delivery-slot discovery, and customer self-service operations need public entry points. Each function must enforce its own authorization and input limits because it executes with the function owner's privileges.

The review found several intentional protections, but also customer actions that rely on order UUID + mobile number instead of a verified customer session or high-entropy order access credential. These are candidates for hardening. Do not broadly revoke anonymous execution: doing so could break guest checkout, order history, cancellation, slots, feedback, and other storefront flows.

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
