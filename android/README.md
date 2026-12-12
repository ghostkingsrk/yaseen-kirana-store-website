# Yaseen Kirana Store — Native Android

This isolated Android workspace contains two independent native apps:
- Customer: `in.yaseenkirana.customer`
- Admin: `in.yaseenkirana.admin`

Stack: Kotlin, Jetpack Compose, AndroidX, OkHttp, Supabase Auth/PostgREST and Firebase Cloud Messaging.

The website and existing Supabase database remain the source of truth. Android work is isolated on branch `android-native-fcm-foundation`; do not merge it into the website's production branch until reviewed.

## Current foundation
- Shared Supabase REST client and repository for catalog, shop settings and store data.
- Customer app loads active categories and available products from the existing public RLS policies.
- Customer app can retrieve My Orders using the existing `get_customer_store_orders(p_mobile)` RPC and request cancellation through `customer_cancel_store_order(p_order_id,p_mobile)` (the database enforces the 15-minute accepted/processing rule).
- Admin sign-in uses Supabase Auth password login and verifies the user's UUID against `store_admin_users` before showing the dashboard.
- Admin order list uses the existing `admin_list_store_orders()` RPC.
- Both apps register FCM tokens through `yaseen-fcm` with `platform=android`; admin registration requires a valid admin session.
- Native notification channels and order-id extras are implemented. The FCM payload carries the exact order ID for customer and admin order notifications.
- Supabase Edge Function `yaseen-fcm` is now version 4. It keeps web registration/sends working and additionally accepts Android token registration without a browser Origin header. Campaign/order/restock sends target enabled web and Android tokens.

## Firebase setup required
Register two Android apps in Firebase project `yaseen-kirana-store-2ef24`:
- `in.yaseenkirana.customer`
- `in.yaseenkirana.admin`

Download each app's matching `google-services.json` into its respective module directory. Never share Firebase service-account JSON with either APK; it stays in the Supabase Edge Function secret.

## Build prerequisites
- JDK 17
- Android SDK 35
- Gradle build workflow: `.github/workflows/android-native-build.yml`

## Release signing
A new release keystore must be created and stored securely as GitHub Actions secrets. Never commit a keystore, passwords, Firebase service-account private key, or Supabase service-role key. The current workflow builds debug APKs only; do not distribute them as production releases.

## Native Admin barcode billing progress
- Admin app now includes a Google Play services barcode scanner entry point, looks up scanned values in `store_counter_barcode_items`, adds matching products to a counter bill, supports quantity adjustments and payment method selection, and saves the bill through the existing `create_counter_sale_idempotent` RPC.
- This scanner flow currently requires network access for barcode lookup and sale save. A durable offline bill queue and automatic reconnect sync are still pending; do not treat offline sync as complete.

## Remaining implementation
This is not yet feature-complete. Remaining work includes full cart/checkout/payment, complete customer profile/address and order tracking UI, all admin product/category/banner/offer/settings controls, barcode scanning and offline counter billing/sync, delivery GPS/OTP controls, notification history, and end-to-end device tests. Customer order lookup currently follows the website's existing mobile-number RPC model and does not add a new OTP verification layer.
