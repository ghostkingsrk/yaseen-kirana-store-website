import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const SITE_ORIGIN = "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const cors = (_origin: string | null) => ({
  "Access-Control-Allow-Origin": SITE_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin",
});
const reply = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });
const mobile = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const validMobile = (v: unknown) => /^\d{10}$/.test(mobile(v));
const validPin = (v: unknown) => /^\d{6}$/.test(String(v ?? ""));
const validResetCode = (v: unknown) => /^\d{12}$/.test(String(v ?? ""));
const uuid = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v ?? ""));
async function hash(v: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}
function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function resetCode() {
  // Reject the top six byte values so every decimal digit has equal probability.
  // 250 is divisible by 10; modulo reduction is therefore unbiased.
  const digits: string[] = [];
  while (digits.length < 12) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    for (const byte of bytes) {
      if (byte >= 250) continue;
      digits.push(String(byte % 10));
      if (digits.length === 12) break;
    }
  }
  return digits.join("");
}
async function requireAdmin(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new Error("Admin login required.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Error("Admin session invalid.");
  const { data: admin, error: e } = await db.from("store_admin_users").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (e || !admin) throw new Error("Admin access required.");
  return data.user.id;
}
async function requireCustomer(raw: unknown) {
  const sessionToken = String(raw ?? "");
  if (sessionToken.length < 40 || sessionToken.length > 100) throw new Error("Customer session invalid. Dobara login karein.");
  const tokenHash = await hash(sessionToken);
  const { data, error } = await db.rpc("service_store_customer_validate_session", { p_session_hash: tokenHash });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.error || "Customer session invalid.");
  return { tokenHash, customer: data };
}
function platform(v: unknown) { return v === "android" ? "android" : "web"; }
async function writeAdminAudit(adminId: string, customerId: string | null, action: string, details: Record<string, unknown> = {}) {
  const { error } = await db.from("store_customer_account_audit_logs").insert({
    actor_admin_id: adminId, customer_account_id: customerId, action, details,
  });
  if (error) { console.error("Customer account audit log insert failed:", error.message); return false; }
  return true;
}

Deno.serve(async req => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, null);
    return new Response("ok", { headers: cors(null) });
  }
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, origin);
  if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, origin);
  try {
    const declaredLength = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > 64 * 1024) {
      return reply({ error: "Customer account request body is too large." }, 413, origin);
    }
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > 64 * 1024) {
      return reply({ error: "Customer account request body is too large." }, 413, origin);
    }
    let parsedBody: unknown;
    try { parsedBody = JSON.parse(rawBody); }
    catch { return reply({ error: "Invalid JSON request body." }, 400, origin); }
    if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
      return reply({ error: "Invalid customer account request." }, 400, origin);
    }
    const body = parsedBody as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "register" || action === "login") {
      const customerMobile = mobile(body.customer_mobile);
      const customerPin = String(body.pin || "");
      const customerName = String(body.customer_name || "").trim();
      if (!validMobile(customerMobile) || !validPin(customerPin) ||
          (action === "register" && (customerName.length < 2 || customerName.length > 120))) {
        return reply({ error: "Customer name (registration), 10-digit mobile aur 6-digit PIN check karein." }, 400, origin);
      }
      const sessionToken = token(), clientPlatform = platform(body.platform);
      const args = action === "register" ? {
        p_customer_name: customerName,
        p_customer_mobile: customerMobile, p_pin: customerPin,
        p_session_hash: await hash(sessionToken), p_platform: clientPlatform,
        p_device_label: String(body.device_label || (clientPlatform === "web" ? "Customer Website" : "Customer Android")).slice(0, 120),
      } : {
        p_customer_mobile: customerMobile, p_pin: customerPin,
        p_session_hash: await hash(sessionToken), p_platform: clientPlatform,
        p_device_label: String(body.device_label || (clientPlatform === "web" ? "Customer Website" : "Customer Android")).slice(0, 120),
      };
      const { data, error } = await db.rpc(action === "register" ? "service_store_customer_register" : "service_store_customer_login", args);
      if (error) throw error;
      return reply(data?.ok ? { ...data, session_token: sessionToken } : data, 200, origin);
    }

    if (action === "request-pin-reset") {
      const customerMobile = mobile(body.customer_mobile);
      if (!validMobile(customerMobile)) return reply({ error: "10-digit mobile number check karein." }, 400, origin);
      const { data, error } = await db.rpc("service_store_customer_request_pin_reset", {
        p_customer_mobile: customerMobile,
        p_request_channel: body.channel === "website" ? "website" : "customer_app",
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "complete-pin-reset") {
      const customerMobile = mobile(body.customer_mobile);
      const resetValue = String(body.reset_code || "");
      const newPin = String(body.new_pin || "");
      if (!validMobile(customerMobile) || !validResetCode(resetValue) || !validPin(newPin)) {
        return reply({ error: "10-digit mobile, 12-digit reset code aur 6-digit naya PIN check karein." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_store_customer_complete_pin_reset", {
        p_customer_mobile: customerMobile,
        p_reset_token_hash: await hash(resetValue),
        p_new_pin: newPin,
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "claim-legacy-orders") {
      const { tokenHash } = await requireCustomer(body.session_token);
      const accessKey = String(body.access_key || "");
      if (!/^[0-9a-f]{64}$/i.test(accessKey)) {
        return reply({ ok: false, error: "Purane orders verify nahi ho paye. Is device ka saved access key nahi mila." }, 400, origin);
      }
      const { data, error } = await db.rpc("service_store_customer_claim_legacy_orders", {
        p_session_hash: tokenHash,
        p_access_key: accessKey.toLowerCase(),
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "me" || action === "orders" || action === "logout") {
      const { tokenHash, customer } = await requireCustomer(body.session_token);
      if (action === "me") return reply({ ok: true, customer }, 200, origin);
      if (action === "logout") {
        const { data: session, error: sessionError } = await db.from("store_customer_sessions")
          .select("id").eq("token_hash", tokenHash).maybeSingle();
        if (sessionError) throw sessionError;
        if (!session) throw new Error("Customer session record nahi mila.");
        const { data, error } = await db.rpc("service_store_customer_revoke_session", { p_session_hash: tokenHash });
        if (error) throw error;
        // Revocation is the security boundary. Clearing the token link is cleanup;
        // even if cleanup fails, order sends re-check the revoked/expired session.
        const { error: detachError } = await db.from("store_fcm_tokens")
          .update({ customer_session_id: null, updated_at: new Date().toISOString() })
          .eq("customer_session_id", session.id);
        if (detachError) console.error("FCM order-session unlink failed after customer logout:", detachError.message);
        return reply({ ...(data || {}), order_notifications_unlinked: !detachError }, 200, origin);
      }
      const { data: orders, error } = await db.from("store_orders")
        .select("id,order_number,customer_name,order_type,delivery_address,pickup_time,delivery_slot_label,payment_method,payment_status,order_status,subtotal,delivery_charge,total,customer_note,created_at,delivery_otp,customer_latitude,customer_longitude")
        .eq("customer_account_id", customer.customer_id).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const ids = (orders || []).map((o: any) => o.id);
      if (!ids.length) return reply({ ok: true, customer, orders: [] }, 200, origin);
      const [items, history, tracking, bills] = await Promise.all([
        db.from("store_order_items").select("order_id,product_id,product_name,unit,quantity,unit_price,line_total").in("order_id", ids).order("id"),
        db.from("store_order_status_history").select("order_id,new_status,changed_at").in("order_id", ids).order("changed_at"),
        db.from("store_delivery_tracking").select("order_id,latitude,longitude,updated_at").in("order_id", ids),
        db.from("store_order_bill_audit").select("order_id,reason,created_at").in("order_id", ids).order("created_at", { ascending: false }),
      ]);
      for (const result of [items, history, tracking, bills]) if (result.error) throw result.error;
      const group = (rows: any[]) => {
        const map = new Map<string, any[]>();
        for (const row of rows || []) map.set(row.order_id, [...(map.get(row.order_id) || []), row]);
        return map;
      };
      const itemMap = group(items.data || []), historyMap = group(history.data || []), billMap = group(bills.data || []);
      const trackingMap = new Map((tracking.data || []).map((r: any) => [r.order_id, r]));
      const result = (orders || []).map((o: any) => ({
        ...o, delivery_otp: o.order_status === "completed" ? null : o.delivery_otp,
        items: (itemMap.get(o.id) || []).map(({ order_id: _id, ...item }: any) => item),
        status_history: (historyMap.get(o.id) || []).map((h: any) => ({ status: h.new_status, changed_at: h.changed_at })),
        delivery_location: trackingMap.get(o.id) || null,
        bill_revision_note: billMap.get(o.id)?.[0]?.reason || null,
      }));
      return reply({ ok: true, customer, orders: result }, 200, origin);
    }

    if (action === "admin-list") {
      await requireAdmin(req);
      const [customers, requests, sessions, links, khataAccounts, auditLogs] = await Promise.all([
        db.from("store_customer_accounts").select("id,customer_name,customer_mobile,status,failed_attempts,locked_until,created_at,last_login_at").order("created_at", { ascending: false }).limit(500),
        db.from("store_customer_pin_reset_requests").select("id,customer_id,status,request_channel,admin_note,created_at,reviewed_at,customer:store_customer_accounts(customer_name,customer_mobile)").order("created_at", { ascending: false }).limit(500),
        db.from("store_customer_sessions").select("id,customer_id,platform,device_label,expires_at,revoked_at,created_at,last_seen_at").order("created_at", { ascending: false }).limit(1000),
        db.from("store_customer_khata_links").select("id,customer_account_id,khata_account_id,status,requested_at,reviewed_at,admin_note,customer:store_customer_accounts(customer_name,customer_mobile),khata:store_debtor_customer_accounts(customer_name,customer_mobile,status)").order("requested_at", { ascending: false }).limit(500),
        db.from("store_debtor_customer_accounts").select("id,customer_name,customer_mobile,status").eq("status", "approved").order("customer_name").limit(500),
        db.from("store_customer_account_audit_logs").select("id,actor_admin_id,customer_account_id,action,details,created_at,customer:store_customer_accounts(customer_name,customer_mobile)").order("created_at", { ascending: false }).limit(200),
      ]);
      for (const result of [customers, requests, sessions, links, khataAccounts, auditLogs]) if (result.error) throw result.error;
      return reply({ ok: true, customers: customers.data || [], reset_requests: requests.data || [],
        sessions: sessions.data || [], khata_links: links.data || [], khata_accounts: khataAccounts.data || [], audit_logs: auditLogs.data || [] }, 200, origin);
    }

    if (action === "admin-issue-pin-reset") {
      const adminId = await requireAdmin(req);
      if (!uuid(body.request_id)) return reply({ error: "PIN reset request invalid hai." }, 400, origin);
      const { data: requestRow, error: requestError } = await db.from("store_customer_pin_reset_requests").select("customer_id").eq("id", body.request_id).eq("status", "pending").maybeSingle();
      if (requestError) throw requestError;
      if (!requestRow) return reply({ error: "Pending reset request nahi mili." }, 404, origin);
      const code = resetCode();
      const { data, error } = await db.rpc("service_store_customer_issue_pin_reset", {
        p_request_id: body.request_id, p_admin_user_id: adminId, p_reset_token_hash: await hash(code),
      });
      if (error) throw error;
      const auditLogged = await writeAdminAudit(adminId, requestRow.customer_id, "pin_reset_issued", { request_id: body.request_id });
      return reply({ ...data, reset_code: code, audit_logged: auditLogged }, 200, origin);
    }

    if (action === "admin-reject-pin-reset") {
      const adminId = await requireAdmin(req);
      if (!uuid(body.request_id)) return reply({ error: "PIN reset request invalid hai." }, 400, origin);
      const { data, error } = await db.from("store_customer_pin_reset_requests")
        .update({ status: "rejected", reviewed_by: adminId, reviewed_at: new Date().toISOString(), admin_note: String(body.admin_note || "").slice(0, 240) })
        .eq("id", body.request_id).eq("status", "pending").select("id,status,customer_id").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Pending reset request nahi mili." }, 404, origin);
      const auditLogged = await writeAdminAudit(adminId, data.customer_id, "pin_reset_rejected", { request_id: data.id });
      return reply({ ok: true, request: data, audit_logged: auditLogged }, 200, origin);
    }

    if (action === "admin-revoke-session") {
      const adminId = await requireAdmin(req);
      if (!uuid(body.session_id)) return reply({ error: "Session ID invalid hai." }, 400, origin);
      const { data, error } = await db.from("store_customer_sessions").update({ revoked_at: new Date().toISOString() })
        .eq("id", body.session_id).is("revoked_at", null).select("id,customer_id,revoked_at").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Active session nahi mila." }, 404, origin);
      const auditLogged = await writeAdminAudit(adminId, data.customer_id, "session_revoked", { session_id: data.id });
      return reply({ ok: true, session: data, audit_logged: auditLogged }, 200, origin);
    }

    if (action === "admin-link-khata") {
      const adminId = await requireAdmin(req);
      if (!uuid(body.customer_account_id) || !uuid(body.khata_account_id)) return reply({ error: "Account ID invalid hai." }, 400, origin);
      const [customer, khata] = await Promise.all([
        db.from("store_customer_accounts").select("id,status").eq("id", body.customer_account_id).maybeSingle(),
        db.from("store_debtor_customer_accounts").select("id,status").eq("id", body.khata_account_id).maybeSingle(),
      ]);
      if (customer.error) throw customer.error;
      if (khata.error) throw khata.error;
      if (!customer.data || customer.data.status !== "active" || !khata.data || khata.data.status !== "approved") return reply({ error: "Active shopping aur approved Khata account required." }, 400, origin);
      const { data, error } = await db.from("store_customer_khata_links").insert({
        customer_account_id: customer.data.id, khata_account_id: khata.data.id, status: "approved",
        reviewed_by: adminId, reviewed_at: new Date().toISOString(),
      }).select("id,customer_account_id,khata_account_id,status,reviewed_at").single();
      if (error) {
        if (error.code === "23505") return reply({ error: "Ye account pehle se link hai." }, 409, origin);
        throw error;
      }
      const auditLogged = await writeAdminAudit(adminId, data.customer_account_id, "khata_link_created", { link_id: data.id, khata_account_id: data.khata_account_id });
      return reply({ ok: true, link: data, audit_logged: auditLogged }, 200, origin);
    }

    return reply({ error: "Unknown customer account action." }, 400, origin);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "Customer account request failed." }, 400, origin);
  }
});
