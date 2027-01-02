import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { readLimitedText, RequestBodyError } from "../_shared/request-body.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const SITE_ORIGIN = "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev";
const headersFor = (_origin: string | null) => ({
  "Access-Control-Allow-Origin": SITE_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-khata-cleanup-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: { ...headersFor(origin), "Content-Type": "application/json" } });
const normalizeMobile = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const validMobile = (value: unknown) => /^\d{10}$/.test(normalizeMobile(value));
const validPin = (value: unknown) => /^\d{6}$/.test(String(value ?? ""));
const validUuid = (value: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? ""));
function matchesImageSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mime === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function requireAdmin(req: Request): Promise<string> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Admin login required.");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Admin session invalid.");
  const { data: admin, error: adminError } = await db.from("store_admin_users")
    .select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (adminError || !admin) throw new Error("Admin access required.");
  return data.user.id;
}
 
// Admin-only RPCs that check auth.uid() must run with the caller's JWT,
// not the service-role client (where auth.uid() is null).
function adminUserDb(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!token || !anonKey) throw new Error("Admin session context unavailable.");
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    anonKey,
    { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } },
  );
}

async function requireCustomer(sessionToken: unknown) {
  const token = String(sessionToken ?? "");
  if (token.length < 40 || token.length > 100) throw new Error("Customer session invalid. Khata access dobara activate karein.");
  const tokenHash = await sha256Hex(token);
  const { data: session, error } = await db.from("store_debtor_customer_sessions")
    .select("id,customer_id,expires_at,revoked_at")
    .eq("token_hash", tokenHash).is("revoked_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error || !session) throw new Error("Session expire ho gaya. Khata access dobara activate karein.");
  const { data: customer, error: customerError } = await db.from("store_debtor_customer_accounts")
    .select("id,customer_name,customer_mobile,status,credit_limit,reminder_time,reminder_enabled,last_reminder_sent_at").eq("id", session.customer_id).maybeSingle();
  if (customerError || !customer || customer.status !== "approved") throw new Error("Khata account active nahi hai.");
  await db.from("store_debtor_customer_sessions").update({ last_seen_at: new Date().toISOString() }).eq("id", session.id);
  return { session, customer };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, null);
    return new Response("ok", { headers: headersFor(null) });
  }
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, origin);
  if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, origin);

  try {
    // Receipt photos are Base64 JSON (up to 4 MiB decoded); all other Khata
    // actions retain the smaller 64 KiB request envelope.
    const rawBody = await readLimitedText(req, 6 * 1024 * 1024);
    let parsedBody: unknown;
    try { parsedBody = JSON.parse(rawBody); }
    catch { throw new RequestBodyError("Request JSON is invalid.", 400); }
    if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
      throw new RequestBodyError("Request JSON must be an object.", 400);
    }
    const body = parsedBody as Record<string, unknown>;
    const action = String(body.action || "");
    if (action !== "admin-upload-receipt" && new TextEncoder().encode(rawBody).byteLength > 64 * 1024) {
      throw new RequestBodyError("Khata request body is too large.", 413);
    }


    if (action === "request-access") {
      const customerName = String(body.customer_name || "").trim();
      const customerMobile = normalizeMobile(body.customer_mobile);
      const secretHash = String(body.device_secret_hash || "").toLowerCase();
      const platform = String(body.platform || "android");
      const deviceLabel = String(body.device_label || "");
      if (customerName.length < 2 || customerName.length > 120 || !validMobile(customerMobile) ||
          !/^[0-9a-f]{64}$/.test(secretHash) || !["android", "web"].includes(platform) || deviceLabel.length > 120) {
        return reply({ error: "Khata name, 10-digit mobile aur device details check karein." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_customer_khata_request_access", {
        p_customer_name: customerName,
        p_customer_mobile: customerMobile,
        p_device_secret_hash: secretHash,
        p_platform: platform,
        p_device_label: deviceLabel,
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "claim-access") {
      const deviceSecretHash = String(body.device_secret_hash || "").toLowerCase();
      const sessionToken = String(body.session_token || "");
      if (!/^[0-9a-f]{64}$/.test(deviceSecretHash)) {
        return reply({ ok: false, status: "invalid", error: "Device verification invalid hai. Dobara request bhejein." }, 400, origin);
      }
      if (sessionToken.length < 40 || sessionToken.length > 100) {
        return reply({ ok: false, status: "invalid", error: "Device session invalid hai. Dobara request bhejein." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_customer_khata_claim_access", {
        p_device_secret_hash: deviceSecretHash,
        p_session_hash: await sha256Hex(sessionToken),
      });
      if (error) throw error;
      return reply(data?.ok && data.status === "approved" ? { ...data, session_token: sessionToken } : data, 200, origin);
    }

    if (action === "admin-review-access") {
      const adminId = await requireAdmin(req);
      if (!validUuid(body.request_id) || !["approve", "reject"].includes(String(body.decision))) {
        return reply({ error: "Invalid Khata access request." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_customer_khata_review_access_request", {
        p_request_id: body.request_id,
        p_admin_user_id: adminId,
        p_decision: body.decision,
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "register") {
      const customerName = String(body.customer_name || "").trim();
      const customerMobile = normalizeMobile(body.customer_mobile);
      if (customerName.length < 2 || customerName.length > 120 || !validMobile(customerMobile) || !validPin(body.pin)) {
        return reply({ error: "Customer name, 10-digit mobile aur 6-digit PIN check karein." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_customer_khata_register", {
        p_customer_name: customerName,
        p_customer_mobile: customerMobile,
        p_pin: String(body.pin),
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "login") {
      const customerMobile = normalizeMobile(body.customer_mobile);
      if (!validMobile(customerMobile) || !validPin(body.pin)) {
        return reply({ error: "10-digit mobile aur 6-digit PIN check karein." }, 400, origin);
      }
      const sessionToken = randomToken();
      const sessionHash = await sha256Hex(sessionToken);
      const { data, error } = await db.rpc("service_customer_khata_login", {
        p_customer_mobile: customerMobile,
        p_pin: String(body.pin),
        p_session_hash: sessionHash,
      });
      if (error) throw error;
      return reply(data?.ok ? { ...data, session_token: sessionToken } : data, 200, origin);
    }

    if (action === "me" || action === "submit-request" || action === "logout") {
      const { session, customer } = await requireCustomer(body.session_token);
      if (action === "logout") {
        const { error } = await db.from("store_debtor_customer_sessions")
          .update({ revoked_at: new Date().toISOString() }).eq("id", session.id);
        if (error) throw error;
        return reply({ ok: true }, 200, origin);
      }
      if (action === "submit-request") {
        const amount = Number(body.amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
          return reply({ error: "Amount ₹0 se zyada aur ₹10,00,000 se kam ya barabar hona chahiye." }, 400, origin);
        }
        const requestId = validUuid(body.client_request_id) ? String(body.client_request_id) : crypto.randomUUID();
        const { data, error } = await db.rpc("service_customer_khata_submit_request", {
          p_session_hash: await sha256Hex(String(body.session_token)),
          p_client_request_id: requestId,
          p_amount: amount,
          p_description: String(body.description || "Customer self-entry").slice(0, 160),
        });
        if (error) throw error;
        return reply(data, 200, origin);
      }
      const [{ data: ledger, error: ledgerError }, { data: requests, error: requestsError }] = await Promise.all([
        db.from("store_debtor_ledger").select("id,entry_type,amount,description,balance_after,created_at,receipt_storage_path,receipt_uploaded_at,receipt_expires_at,receipt_deleted_at")
          .eq("customer_mobile", customer.customer_mobile).is("manual_account_id", null)
          .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100),
        db.from("store_debtor_customer_requests").select("id,amount,description,status,admin_note,created_at,reviewed_at")
          .eq("customer_id", customer.id).order("created_at", { ascending: false }).limit(50),
      ]);
      if (ledgerError) throw ledgerError;
      if (requestsError) throw requestsError;
      const nowMs = Date.now();
      const ledgerWithReceipts = await Promise.all((ledger || []).map(async (row: any) => {
        const expiryMs = row.receipt_expires_at ? Date.parse(row.receipt_expires_at) : 0;
        if (!row.receipt_storage_path || !Number.isFinite(expiryMs) || expiryMs <= nowMs) {
          return { ...row, receipt_url: null };
        }
        const expiresIn = Math.min(300, Math.max(1, Math.floor((expiryMs - nowMs) / 1000)));
        const { data: signed, error: signError } = await db.storage.from("khata-receipts")
          .createSignedUrl(row.receipt_storage_path, expiresIn);
        return { ...row, receipt_url: signError ? null : signed?.signedUrl || null };
      }));
      const balance = ledger?.[0] ? Number(ledger[0].balance_after || 0) : 0;
      const pendingReservedAmount = (requests || []).filter((row: any) => row.status === "pending").reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
      return reply({ ok: true, customer, balance, pending_reserved_amount: pendingReservedAmount, ledger: ledgerWithReceipts, requests: requests || [] }, 200, origin);
    }

    if (action === "admin-list") {
      await requireAdmin(req);
      const [
        { data: customers, error: customerError },
        { data: requests, error: requestError },
        { data: accessRequests, error: accessRequestError },
        { data: nameAccounts, error: nameAccountsError },
        { data: ledgerEntries, error: ledgerEntriesError },
      ] = await Promise.all([
        db.from("store_debtor_customer_accounts")
          .select("id,customer_name,customer_mobile,status,created_at,approved_at,last_login_at,failed_attempts,locked_until,credit_limit,reminder_time,reminder_enabled,last_reminder_sent_at")
          .order("created_at", { ascending: false }).limit(500),
        db.from("store_debtor_customer_requests")
          .select("id,customer_id,amount,description,status,admin_note,created_at,reviewed_at,customer:store_debtor_customer_accounts(customer_name,customer_mobile)")
          .order("created_at", { ascending: false }).limit(500),
        db.from("store_debtor_customer_access_requests")
          .select("id,customer_id,customer_name,customer_mobile,platform,device_label,status,created_at,expires_at,customer:store_debtor_customer_accounts(status)")
          .order("created_at", { ascending: false }).limit(500),
        db.from("store_debtor_name_accounts").select("id,customer_name,created_at").order("created_at", { ascending: false }).limit(500),
        db.from("store_debtor_ledger")
          .select("id,customer_name,customer_mobile,manual_account_id,entry_type,amount,description,balance_after,created_at,receipt_storage_path,receipt_uploaded_at,receipt_expires_at,receipt_deleted_at")
          .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(500),
      ]);
      if (customerError) throw customerError;
      if (requestError) throw requestError;
      if (accessRequestError) throw accessRequestError;
      if (nameAccountsError) throw nameAccountsError;
      if (ledgerEntriesError) throw ledgerEntriesError;
      return reply({
        ok: true, customers: customers || [], requests: requests || [],
        access_requests: accessRequests || [], name_accounts: nameAccounts || [],
        ledger_entries: ledgerEntries || [],
      }, 200, origin);
    }

    if (action === "admin-create-name-account") {
      await requireAdmin(req);
      const customerName = String(body.customer_name || "").trim();
      if (customerName.length < 2 || customerName.length > 120) {
        return reply({ error: "Customer name 2 se 120 characters ke beech hona chahiye." }, 400, origin);
      }
      const callerDb = adminUserDb(req);
      const { data, error } = await callerDb.rpc("admin_create_name_only_debtor_account", {
        p_customer_name: customerName,
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "admin-add-name-entry") {
      await requireAdmin(req);
      if (!validUuid(body.account_id) || !validUuid(body.client_request_id)) {
        return reply({ error: "Name-only Khata account ya request ID invalid hai." }, 400, origin);
      }
      const entryType = String(body.entry_type || "");
      if (!["debit", "payment"].includes(entryType)) {
        return reply({ error: "Khata entry type Udhaar ya Jama hona chahiye." }, 400, origin);
      }
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        return reply({ error: "Amount ₹0 se zyada aur ₹10,00,000 se kam ya barabar hona chahiye." }, 400, origin);
      }
      const callerDb = adminUserDb(req);
      const { data, error } = await callerDb.rpc("admin_add_name_only_debtor_ledger_entry", {
        p_client_request_id: body.client_request_id,
        p_account_id: body.account_id,
        p_entry_type: entryType,
        p_amount: amount,
        p_description: String(body.description || "Shopkeeper entry").slice(0, 240),
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "admin-upload-receipt") {
      await requireAdmin(req);
      if (!validUuid(body.entry_id)) return reply({ error: "Ledger entry invalid hai." }, 400, origin);
      const mime = String(body.mime_type || "").toLowerCase();
      if (!["image/jpeg","image/png","image/webp"].includes(mime)) {
        return reply({ error: "Sirf JPG, PNG ya WEBP receipt photo upload karein." }, 400, origin);
      }
      const encoded = String(body.image_base64 || "").replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
      if (!encoded || encoded.length > 5600000) return reply({ error: "Receipt photo 4 MB se chhoti honi chahiye." }, 400, origin);
      let bytes: Uint8Array;
      try {
        const binary = atob(encoded);
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      } catch { return reply({ error: "Receipt image data invalid hai." }, 400, origin); }
      if (bytes.length === 0 || bytes.length > 4194304) return reply({ error: "Receipt photo 4 MB se chhoti honi chahiye." }, 400, origin);
      if (!matchesImageSignature(bytes, mime)) return reply({ error: "Photo ka actual format selected JPG/PNG/WEBP format se match nahi karta." }, 400, origin);
      const { data: entry, error: entryError } = await db.from("store_debtor_ledger")
        .select("id,receipt_storage_path").eq("id", body.entry_id).maybeSingle();
      if (entryError) throw entryError;
      if (!entry) return reply({ error: "Khata ledger entry nahi mili." }, 404, origin);
      const storagePath = `ledger/${entry.id}/${crypto.randomUUID()}.${mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp"}`;
      const { error: uploadError } = await db.storage.from("khata-receipts").upload(storagePath, bytes, {
        contentType: mime, upsert: false, cacheControl: "0",
      });
      if (uploadError) throw uploadError;
      const uploadedAt = new Date();
      const expiresAt = new Date(uploadedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
      const { data: updated, error: updateError } = await db.from("store_debtor_ledger").update({
        receipt_storage_path: storagePath,
        receipt_uploaded_at: uploadedAt.toISOString(),
        receipt_expires_at: expiresAt.toISOString(),
        receipt_deleted_at: null,
        receipt_deleted_by: null,
      }).eq("id", entry.id).select("id,receipt_uploaded_at,receipt_expires_at").maybeSingle();
      if (updateError || !updated) {
        await db.storage.from("khata-receipts").remove([storagePath]);
        if (updateError) throw updateError;
        throw new Error("Receipt metadata save nahi hua.");
      }
      if (entry.receipt_storage_path && entry.receipt_storage_path !== storagePath) {
        const { error: oldRemoveError } = await db.storage.from("khata-receipts").remove([entry.receipt_storage_path]);
        if (oldRemoveError) console.error("Previous Khata receipt cleanup failed", entry.id, oldRemoveError.message);
      }
      const { data: signed, error: signError } = await db.storage.from("khata-receipts").createSignedUrl(storagePath, 300);
      if (signError) throw signError;
      return reply({ ok: true, entry: updated, receipt_url: signed.signedUrl }, 200, origin);
    }

    if (action === "admin-view-receipt") {
      await requireAdmin(req);
      if (!validUuid(body.entry_id)) return reply({ error: "Ledger entry invalid hai." }, 400, origin);
      const { data: entry, error } = await db.from("store_debtor_ledger")
        .select("receipt_storage_path,receipt_expires_at").eq("id", body.entry_id).maybeSingle();
      if (error) throw error;
      if (!entry?.receipt_storage_path || !entry.receipt_expires_at || Date.parse(entry.receipt_expires_at) <= Date.now()) {
        return reply({ error: "Receipt ki 30 din ki availability khatam ho chuki hai." }, 404, origin);
      }
      const expiresIn = Math.min(300, Math.max(1, Math.floor((Date.parse(entry.receipt_expires_at) - Date.now()) / 1000)));
      const { data: signed, error: signError } = await db.storage.from("khata-receipts").createSignedUrl(entry.receipt_storage_path, expiresIn);
      if (signError) throw signError;
      return reply({ ok: true, receipt_url: signed.signedUrl }, 200, origin);
    }

    if (action === "admin-delete-receipt") {
      const adminId = await requireAdmin(req);
      if (!validUuid(body.entry_id)) return reply({ error: "Ledger entry invalid hai." }, 400, origin);
      const { data: entry, error } = await db.from("store_debtor_ledger")
        .select("id,receipt_storage_path").eq("id", body.entry_id).maybeSingle();
      if (error) throw error;
      if (!entry) return reply({ error: "Khata ledger entry nahi mili." }, 404, origin);
      const storagePath = String(entry.receipt_storage_path || "").trim();
      if (!storagePath) return reply({ error: "Is Khata entry mein receipt photo attached nahi hai." }, 404, origin);
      const deletedAt = new Date().toISOString();
      const { error: removeError } = await db.storage.from("khata-receipts").remove([storagePath]);
      if (removeError) throw removeError;
      const { data: updated, error: updateError } = await db.from("store_debtor_ledger").update({
        receipt_storage_path: null, receipt_uploaded_at: null, receipt_expires_at: null,
        receipt_deleted_at: deletedAt, receipt_deleted_by: adminId,
      }).eq("id", entry.id).eq("receipt_storage_path", storagePath)
        .select("id,receipt_deleted_at").maybeSingle();
      if (updateError) throw updateError;
      if (!updated) throw new Error("Receipt state badal gaya. Khata refresh karke dobara check karein.");
      return reply({ ok: true, entry: updated }, 200, origin);
    }

    if (action === "cleanup-expired-receipts") {
      const cleanupToken = String(req.headers.get("x-khata-cleanup-token") || "");
      if (!cleanupToken) return reply({ error: "Cleanup authorization missing." }, 401, origin);
      const { data: tokenValid, error: tokenError } = await db.rpc("verify_khata_receipt_cleanup_token", { p_token: cleanupToken });
      if (tokenError || tokenValid !== true) return reply({ error: "Cleanup authorization invalid." }, 403, origin);
      const now = new Date().toISOString();
      const { data: expired, error: expiredError } = await db.from("store_debtor_ledger")
        .select("id,receipt_storage_path").not("receipt_storage_path", "is", null)
        .lte("receipt_expires_at", now).order("receipt_expires_at", { ascending: true }).limit(100);
      if (expiredError) throw expiredError;
      let deleted = 0;
      for (const row of expired || []) {
        const { error: removeError } = await db.storage.from("khata-receipts").remove([row.receipt_storage_path]);
        if (removeError) {
          console.error("Expired Khata receipt removal failed", row.id, removeError.message);
          continue;
        }
        const { error: clearError } = await db.from("store_debtor_ledger").update({
          receipt_storage_path: null, receipt_uploaded_at: null, receipt_expires_at: null,
        }).eq("id", row.id).eq("receipt_storage_path", row.receipt_storage_path);
        if (clearError) {
          console.error("Expired Khata receipt metadata cleanup failed", row.id, clearError.message);
          continue;
        }
        deleted++;
      }
      return reply({ ok: true, scanned: expired?.length || 0, deleted }, 200, origin);
    }

    if (action === "admin-update-customer-settings") {
      await requireAdmin(req);
      if (!validUuid(body.customer_id)) return reply({ error: "Invalid customer." }, 400, origin);
      const creditLimit = Number(body.credit_limit);
      const reminderTime = String(body.reminder_time || "");
      const reminderEnabled = body.reminder_enabled === true;
      if (!Number.isFinite(creditLimit) || creditLimit < 0 || creditLimit > 100000) {
        return reply({ error: "Credit limit ₹0 se ₹1,00,000 ke beech honi chahiye." }, 400, origin);
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) {
        return reply({ error: "Reminder time valid HH:MM format mein set karein." }, 400, origin);
      }
      const { data, error } = await db.from("store_debtor_customer_accounts")
        .update({ credit_limit: Math.round(creditLimit * 100) / 100, reminder_time: reminderTime, reminder_enabled: reminderEnabled, updated_at: new Date().toISOString() })
        .eq("id", body.customer_id).select("id,credit_limit,reminder_time,reminder_enabled").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Customer account nahi mila." }, 404, origin);
      return reply({ ok: true, customer: data }, 200, origin);
    }

    if (action === "admin-mark-reminder-sent") {
      await requireAdmin(req);
      if (!validUuid(body.customer_id)) return reply({ error: "Invalid customer." }, 400, origin);
      const { data, error } = await db.from("store_debtor_customer_accounts")
        .update({ last_reminder_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", body.customer_id).eq("status", "approved")
        .select("id,last_reminder_sent_at").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Approved customer account nahi mila." }, 404, origin);
      return reply({ ok: true, customer: data }, 200, origin);
    }

    if (action === "admin-create-customer") {
      const adminId = await requireAdmin(req);
      const name = String(body.customer_name || "").trim();
      const mobile = normalizeMobile(body.customer_mobile);
      const pin = String(body.pin || "");
      if (name.length < 2 || name.length > 120 || !/^\d{10}$/.test(mobile) || !/^\d{6}$/.test(pin)) {
        return reply({ error: "Customer name, 10-digit mobile aur 6-digit PIN check karein." }, 400, origin);
      }
      const { data: registration, error: registrationError } = await db.rpc("service_customer_khata_register", {
        p_customer_name: name, p_customer_mobile: mobile, p_pin: pin,
      });
      if (registrationError) throw registrationError;
      if (!registration?.ok) return reply(registration, 200, origin);
      const { data: customer, error: customerError } = await db.from("store_debtor_customer_accounts")
        .update({ status: "approved", approved_by: adminId, approved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("customer_mobile", mobile).eq("status", "pending")
        .select("id,customer_name,customer_mobile,status").maybeSingle();
      if (customerError) throw customerError;
      if (!customer) throw new Error("Customer account create hua, lekin approval confirm nahi hua. Refresh karke account check karein.");
      return reply({ ok: true, customer }, 200, origin);
    }

    if (action === "admin-customer-status") {
      const adminId = await requireAdmin(req);
      if (!validUuid(body.customer_id) || !["approved", "rejected"].includes(String(body.status))) {
        return reply({ error: "Invalid customer approval request." }, 400, origin);
      }
      const update = {
        status: String(body.status),
        approved_by: body.status === "approved" ? adminId : null,
        approved_at: body.status === "approved" ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await db.from("store_debtor_customer_accounts").update(update)
        .eq("id", body.customer_id).eq("status", "pending")
        .select("id,status").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Pending customer registration nahi mili." }, 404, origin);
      return reply({ ok: true, customer: data }, 200, origin);
    }

    if (action === "admin-review-request") {
      const adminId = await requireAdmin(req);
      if (!validUuid(body.request_id) || !["approve", "reject"].includes(String(body.decision))) {
        return reply({ error: "Invalid Khata request." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_review_customer_khata_request", {
        p_request_id: body.request_id,
        p_admin_user_id: adminId,
        p_decision: body.decision,
        p_admin_note: String(body.admin_note || "").slice(0, 160),
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "admin-reset-pin") {
      const adminId = await requireAdmin(req);
      if (!validUuid(body.customer_id)) return reply({ error: "Invalid customer." }, 400, origin);
      if (!validPin(body.new_pin)) return reply({ error: "Naya PIN exactly 6 digits ka hona chahiye." }, 400, origin);
      const { data, error } = await db.rpc("service_customer_khata_reset_pin", {
        p_customer_id: body.customer_id,
        p_new_pin: String(body.new_pin || ""),
        p_admin_user_id: adminId,
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    return reply({ error: "Unknown Khata action." }, 400, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Khata request failed.";
    return reply({ error: message }, error instanceof RequestBodyError ? error.status : 400, origin);
  }
});
