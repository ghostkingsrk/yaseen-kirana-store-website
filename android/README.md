# Yaseen Kirana Store — Native Android

This isolated Android workspace contains two independent native apps:
- Customer: `in.yaseenkirana.customer`
- Admin: `in.yaseenkirana.admin`

Stack: Kotlin, Jetpack Compose, AndroidX Navigation, Firebase Cloud Messaging.
The website remains the source of truth for customer/admin features and Supabase data.

## Build prerequisites
- JDK 17
- Android SDK 35
- Add the Firebase Android configuration files:
  - `customer/google-services.json` registered for `in.yaseenkirana.customer`
  - `admin/google-services.json` registered for `in.yaseenkirana.admin`

No production website, Supabase schema, or Edge Function is changed by this scaffold.
