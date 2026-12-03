# Android FCM implementation checklist

This checklist is based on the live Supabase Edge Function source and the website's current FCM client. It is a design/implementation record only; production Edge Functions and secrets have not been changed.

## Current production behavior observed
- Function `yaseen-fcm` is ACTIVE at version 2, with `verify_jwt=false` and its own admin JWT verification for admin actions.
- The function reads the Firebase service account from the Supabase secret `FIREBASE_SERVICE_ACCOUNT` and sends via Firebase HTTP v1.
- Registration currently forces `platform = "web"`; it does not accept Android as a platform.
- Every POST currently requires the exact website Origin, which native Android requests will not send.
- Campaign, order-created, order-status, and restock paths query only `platform = "web"`.
- The website's `fcm-client.js` registers customer/admin browser tokens and calls the same function.
- Database schema already allows `platform = "android"`; no schema migration is needed just to store native tokens.

## Backward-compatible changes required
1. Accept only the explicit platform enum `web|android` for registration (do not silently coerce unknown values to web).
2. Keep the existing website Origin requirement for browser requests. Permit origin-less requests only for the native registration path, and keep admin registration protected by `requireAdmin`.
3. Upsert Android tokens using the existing unique conflict key `token,role,platform`; normalize and attach customer mobile to customer tokens.
4. For notification sends, query enabled tokens across both `web` and `android` platforms, while retaining role and customer-mobile filters. Do not send admin campaign payloads to admin devices.
5. Keep existing webpush link payloads for web tokens; include a stable app route and relevant order/notification identifiers in FCM data for native clients.
6. Keep invalid-token disable logic and event idempotency; report per-platform counts in function responses for diagnostics.
7. Ensure an Android notification tap routes to the exact order or notification detail. A tap opening only the app home screen is not an acceptable pass.

## Firebase and signing prerequisites
- The current web client identifies Firebase project `yaseen-kirana-store-2ef24`.
- Register two Android apps in that Firebase project only after final application IDs are confirmed.
- Download the matching `google-services.json` for each app. These files are app configuration, not service-account private keys; still keep them out of public commits if project policy requires.
- The existing legacy GitHub Actions workflow references these four signing secret names: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- The legacy workflow has successful signed release runs (latest inspected success: run 45029710668, 2026-11-22). This confirms a previous successful signing pipeline, not that the secrets are present in the new website repository.
- GitHub APIs do not reveal secret values. The same existing secret values must be securely configured in the new repository's Actions secrets before a signed build can run.
- Existing package IDs and certificate fingerprint still need to be read from the previous Android package/APK; do not guess package IDs.

## Acceptance tests
- New customer and admin tokens appear in `store_fcm_tokens` with `platform='android'` and correct roles.
- Customer campaign arrives only on customer devices.
- New order event reaches admin app; customer receives order receipt/status notification on the matching mobile.
- Status updates and restock events reach Android and web without duplicate sends.
- Foreground, background, and terminated app notification taps open the exact order/detail screen.
- Invalid tokens are disabled, event rows show accurate sent/failed counts, and existing website browser FCM continues working.
- Release APKs verify with `apksigner`; upgrade install succeeds over the established app package where update compatibility is required.
