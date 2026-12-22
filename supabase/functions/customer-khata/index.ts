import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const SITE_ORIGIN = "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev";
const headersFor = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin || SITE_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: { ...headersFor(origin), "Content-Type": "application/json" } });
const normalizeMobile = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const validUuid = (value: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? ""));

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
  if (req.method === "OPTIONS") return new Response("ok", { headers: headersFor(origin) });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, origin);
  if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, origin);

  try {
    const body = await req.json();
    const action = String(body.action || "");


    if (action === "request-access") {
      const secretHash = String(body.device_secret_hash || "").toLowerCase();
      const { data, error } = await db.rpc("service_customer_khata_request_access", {
        p_customer_name: String(body.customer_name || ""),
        p_customer_mobile: normalizeMobile(body.customer_mobile),
        p_device_secret_hash: secretHash,
        p_platform: String(body.platform || "android"),
        p_device_label: String(body.device_label || ""),
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "claim-access") {
      const deviceSecretHash = String(body.device_secret_hash || "").toLowerCase();
      const sessionToken = String(body.session_token || "");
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
      const { data, error } = await db.rpc("service_customer_khata_register", {
        p_customer_name: String(body.customer_name || ""),
        p_customer_mobile: normalizeMobile(body.customer_mobile),
        p_pin: String(body.pin || ""),
      });
      if (error) throw error;
      return reply(data, 200, origin);
    }

    if (action === "login") {
      const sessionToken = randomToken();
      const sessionHash = await sha256Hex(sessionToken);
      const { data, error } = await db.rpc("service_customer_khata_login", {
        p_customer_mobile: normalizeMobile(body.customer_mobile),
        p_pin: String(body.pin || ""),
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
        const requestId = validUuid(body.client_request_id) ? String(body.client_request_id) : crypto.randomUUID();
        const { data, error } = await db.rpc("service_customer_khata_submit_request", {
          p_session_hash: await sha256Hex(String(body.session_token)),
          p_client_request_id: requestId,
          p_amount: Number(body.amount),
          p_description: String(body.description || "Customer self-entry").slice(0, 160),
        });
        if (error) throw error;
        return reply(data, 200, origin);
      }
      const [{ data: ledger, error: ledgerError }, { data: requests, error: requestsError }] = await Promise.all([
        db.from("store_debtor_ledger").select("id,entry_type,amount,description,balance_after,created_at")
          .eq("customer_mobile", customer.customer_mobile).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100),
        db.from("store_debtor_customer_requests").select("id,amount,description,status,admin_note,created_at,reviewed_at")
          .eq("customer_id", customer.id).order("created_at", { ascending: false }).limit(50),
      ]);
      if (ledgerError) throw ledgerError;
      if (requestsError) throw requestsError;
      const balance = ledger?.[0] ? Number(ledger[0].balance_after || 0) : 0;
      const pendingReservedAmount = (requests || []).filter((row: any) => row.status === "pending").reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
      return reply({ ok: true, customer, balance, pending_reserved_amount: pendingReservedAmount, ledger: ledger || [], requests: requests || [] }, 200, origin);
    }

    if (action === "admin-list") {
      await requireAdmin(req);
      const [{ data: customers, error: customerError }, { data: requests, error: requestError }, { data: accessRequests, error: accessRequestError }] = await Promise.all([
        db.from("store_debtor_customer_accounts")
          .select("id,customer_name,customer_mobile,status,created_at,approved_at,last_login_at,failed_attempts,locked_until,credit_limit,reminder_time,reminder_enabled,last_reminder_sent_at")
          .order("created_at", { ascending: false }).limit(500),
        db.from("store_debtor_customer_requests")
          .select("id,customer_id,amount,description,status,admin_note,created_at,reviewed_at,customer:store_debtor_customer_accounts(customer_name,customer_mobile)")
          .order("created_at", { ascending: false }).limit(500),
        db.from("store_debtor_customer_access_requests")
          .select("id,customer_id,customer_name,customer_mobile,platform,device_label,status,created_at,expires_at,customer:store_debtor_customer_accounts(status)")
          .order("created_at", { ascending: false }).limit(500),
      ]);
      if (customerError) throw customerError;
      if (requestError) throw requestError;
      if (accessRequestError) throw accessRequestError;
      return reply({ ok: true, customers: customers || [], requests: requests || [], access_requests: accessRequests || [] }, 200, origin);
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
    return reply({ error: message }, 400, origin);
  }
});
