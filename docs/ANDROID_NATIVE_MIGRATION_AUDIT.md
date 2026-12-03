# Native Android + FCM migration audit

Audit date: 2026-12-03
Target repository: `ghostkingsrk/yaseen-kirana-store-website`
Base branch: `main`
Implementation branch: `android-native-fcm-foundation`

## Safety rules
- Do not edit or deploy the website `main` branch as part of Android work.
- Do not change production Supabase schema, RLS, Edge Functions, or secrets until the Android integration is implemented and reviewed.
- Do not generate a replacement release keystore. Release signing must reuse the user's existing signing identity.
- Do not copy the legacy Android app source into this project. Legacy artifacts may be inspected only to identify the established application IDs and signing-certificate continuity.
- Keep customer and admin apps as separate native Kotlin/Jetpack Compose applications; no WebView wrapper.

## Repository baseline (verified)
- Default branch: `main`.
- Latest inspected commit: `996038c3d06e62c34522b909fc1f7eee2be3e1bb`.
- Website files: `index.html`, `admin/index.html`, `bill.html`, `theme.js`, `fcm-client.js`, `firebase-messaging-sw.js`, and brand assets.
- No Android Gradle project or GitHub Actions workflow was present in the inspected recursive tree.

## Feature areas to carry into native apps
### Customer
Catalog/categories, search (including multi-term search), product details, pack/weight pricing and MRP comparisons, offers, cart, checkout, UPI payment handoff/QR, saved addresses, location selection, My Orders, status tracking, delivery OTP/live location, customer notifications, monthly ration list, reviews, restock alerts, complaints/support, shop open/closed and delivery/pickup controls, theme/banner content.

### Admin
Authentication/admin authorization, dashboard, categories/products/pricing/stock, images, banners/offers/theme, order queue and status actions, customer notifications, delivery controls/location, shop schedule/holiday/busy mode, payment settings, reviews/complaints, inventory/low-stock, barcode catalogue, camera barcode scanning, offline counter cart/custom items, queued offline bills and idempotent sync, receipts and sales history.

## Supabase/FCM baseline (verified read-only)
- Supabase project ref: `ijlakzfwilussjrrkpfr`.
- `store_fcm_tokens` supports roles `customer|admin` and platforms `web|android|ios`.
- Current token rows inspected: one customer web token and one admin web token; no Android token was evidenced.
- Active Edge Functions: `yaseen-fcm` (v2), `store-notifications` (v3), `store-complaints` (v2).
- `yaseen-fcm` currently hard-codes `platform = "web"` during registration, requires the website Origin for every POST, and targets only web tokens for campaigns, order-created, order-status and restock notifications.
- `yaseen-fcm` uses the server-side `FIREBASE_SERVICE_ACCOUNT` secret for Firebase HTTP v1. Never put that service-account private key in either APK.
- The current website FCM client invokes `yaseen-fcm`; preserve the existing web registration and notification behavior while adding Android support.

## Required native FCM behavior
1. Register Android Firebase app entries for the confirmed customer and admin application IDs; each needs its own `google-services.json`.
2. Use Firebase Messaging SDK in both native apps and handle token refresh.
3. Register tokens through `yaseen-fcm` with `platform=android`, role-scoped identity, and a customer mobile association where applicable.
4. Admin token registration and admin notification actions must require a valid Supabase admin session.
5. Send relevant events to both web and Android token audiences; deduplicate tokens and disable invalid/unregistered tokens.
6. Handle foreground, background and killed-app notification taps, routing to the correct order/notification detail (not merely opening the home screen).
7. Keep Firebase service-account credentials only in Supabase Edge Function secrets.

## Release/signing blockers
- Confirm the existing package/application IDs from the established signed APK/repository before choosing IDs for the new native modules.
- Confirm that the current repository's GitHub Actions signing secrets are available by secret *name* (secret values are not readable through GitHub APIs).
- Verify the existing keystore's certificate fingerprint and use the same keystore/alias/password secrets for both release apps only if that signing identity and package-ID lineage are compatible.
- Never commit keystore files, passwords, service-account JSON, or private keys.

## Next implementation gates
- Complete legacy package/signing identity inspection without importing legacy application code.
- Confirm Firebase Android app registrations and obtain each `google-services.json` through a secure route (do not paste service-account private keys in chat).
- Implement Android source and CI on this isolated branch.
- Prepare a reviewed, backward-compatible Edge Function update; deploy only after local/build checks and a clear rollback copy exist.
- Run end-to-end tests for both roles and verify actual Android tokens/events before declaring FCM working.
