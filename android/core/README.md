# Shared Supabase backend

Both Android apps use this module to access the existing Supabase project.

- Project URL: configured in `SupabaseConfig.kt`
- Client credential: publishable key only (safe to ship in client apps)
- Authorization: pass the current Supabase Auth access token to `SupabaseRestClient`
- Database row-level security and server-side admin membership checks remain authoritative.

Never add a service-role key, database password, Firebase service-account JSON, or private signing key to this module or APK.

The existing production schema and Edge Functions are reused. This Android foundation does not alter production schema, policies, or deployed functions. Customer identity/mobile OTP and Admin Supabase Auth session flows must be connected before protected operations are enabled.
