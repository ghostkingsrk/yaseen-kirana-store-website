# Customer FCM audience policy and rollout

## Product policy

- **Personal account push** (order status, revised bill, Khata ledger entry, and Khata receipt-deletion notice): only a device linked to the exact active shopping-account session may receive it. Khata login alone does not grant push eligibility; shopping-account login is required.
- **Store-wide push** (offers, festivals, campaigns, announcements): every enabled customer device token may receive it, whether the customer is logged in or logged out.
- Anonymous Android installs may register a device token for store-wide campaigns without supplying a mobile number.
- Logout revokes the shopping-account session and clears that session's FCM association. It does not disable the device token, so store-wide campaigns continue.
- An expired/revoked session is excluded at send time even if a stale token association remains.
- Guest orders do not create an order-push entitlement. The order remains in My Orders/guest access flows as currently supported.

## Implementation

- `store_fcm_tokens.customer_session_id` binds an order-push recipient to one row in `store_customer_sessions`.
- `yaseen-fcm/register` accepts anonymous customer device tokens for campaigns; when a shopping-account session token is supplied, the Edge Function validates it server-side and binds its session ID.
- `order-status`, `bill-revised`, `khata-entry`, and `khata-receipt-deleted` send only to tokens whose linked shopping-account session is unrevoked, unexpired, and belongs to an active customer account.
- `customer-account/logout` revokes the session and unlinks the matching device token. The device token itself remains enabled.
- Campaign audience selection continues to use all enabled customer tokens and intentionally does not filter by login state.
- Existing persistent in-app order history/notifications are not deleted by logout.

## Production rollout order — do not reorder

1. **Done:** Apply the session-reference schema migration to the existing production project.
2. **Done:** Deploy `yaseen-fcm` v24 (now includes shopping-login gating for Khata pushes) and `customer-account` v2, preserving their existing `verify_jwt=false` setting.
3. **Source committed:** Update website `fcm-client.js` / `customer-account.js` to register anonymous device tokens and bind/unbind shopping-account sessions; Cloudflare Worker deployment remains pending.
4. **Source committed:** Update Customer APK token registration, account login/logout, and FCM token-rotation integration; signed release build 1298 remains pending.
5. Verify web and Android independently before considering rollout complete.

**Compatibility note:** Old APKs do not send the shopping-account session token. Once the new Edge Function is live, their old mobile-only token associations must not be treated as valid order-push subscriptions. Those devices will continue to receive store-wide campaigns, but need the updated app and a fresh login to resume order pushes.

## Acceptance matrix

| Scenario | Order-flow push | Campaign/festival push |
|---|---|---|
| Fresh install, never logged in | No | Yes, after notification permission/token registration |
| Logged-in customer | Yes, for this device's active session | Yes |
| Customer logs out | No | Yes |
| Customer session expires/revoked | No | Yes |
| Customer logs in again | Yes, for the new active session | Yes |
| Guest checkout without login | No | Yes |
| Another customer logs in on same device | Only that new session's orders | Yes |

## Safety boundary

The migration has been applied to the existing production Supabase project and the `yaseen-fcm` (version 23) and `customer-account` (version 2) Edge Functions are deployed. The schema change adds only a nullable session-reference column, its FK, and a partial index; no customer/order rows or existing FCM token rows were modified by the migration. Website JavaScript source and native Android source are committed on `main`; the Cloudflare Worker website bundle and signed Android release are still pending their respective deployment/build verification.
