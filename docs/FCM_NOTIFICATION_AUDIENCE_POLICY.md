# Customer FCM audience policy and rollout

## Product policy

- **Order-flow push** (order status and revised bill): only the exact shopping-account session currently linked to the device may receive it.
- **Store-wide push** (offers, festivals, campaigns, announcements): every enabled customer device token may receive it, whether the customer is logged in or logged out.
- Anonymous Android installs may register a device token for store-wide campaigns without supplying a mobile number.
- Logout revokes the shopping-account session and clears that session's FCM association. It does not disable the device token, so store-wide campaigns continue.
- An expired/revoked session is excluded at send time even if a stale token association remains.
- Guest orders do not create an order-push entitlement. The order remains in My Orders/guest access flows as currently supported.

## Implementation

- `store_fcm_tokens.customer_session_id` binds an order-push recipient to one row in `store_customer_sessions`.
- `yaseen-fcm/register` accepts anonymous customer device tokens for campaigns; when a shopping-account session token is supplied, the Edge Function validates it server-side and binds its session ID.
- `order-status` and `bill-revised` send only to tokens whose linked session is unrevoked, unexpired, and belongs to an active customer account.
- `customer-account/logout` revokes the session and unlinks the matching device token. The device token itself remains enabled.
- Campaign audience selection continues to use all enabled customer tokens and intentionally does not filter by login state.
- Existing persistent in-app order history/notifications are not deleted by logout.

## Production rollout order — do not reorder

1. Apply `20261226180000_customer_fcm_session_scoped_order_notifications.sql` to the existing production project.
2. Deploy the updated `yaseen-fcm` and `customer-account` Edge Functions together.
3. Update website `fcm-client.js` / `customer-account.js` to register anonymous device tokens and bind/unbind shopping-account sessions.
4. Update Customer APK token registration and account login/logout integration; publish the next signed Customer/Admin release.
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

The migration and Edge Function source changes are committed on `main`, but the migration has **not** been applied and production Edge Functions have **not** been deployed. No production customer/order records or FCM token rows were modified during this preparation.
