import { readLimitedJson, RequestBodyError } from "../_shared/request-body.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FIREBASE_SERVICE_ACCOUNT = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
const SITE_ORIGIN = "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev";
const corsHeaders = {
  "Access-Control-Allow-Origin": SITE_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const enc = new TextEncoder();

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function b64url(bytes: Uint8Array) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function b64urlText(value: string) {
  return b64url(enc.encode(value));
}
function normalizeMobile(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}
function getBearer(req: Request) {
  const value = req.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function requireAdmin(req: Request) {
  const jwt = getBearer(req);
  if (!jwt) throw new Error("Admin login required.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new Error("Admin session invalid. Please sign in again.");
  const { data: admin, error: adminError } = await db
    .from("store_admin_users").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (adminError || !admin) throw new Error("Admin access required.");
  return data.user;
}

async function requireKhataCustomer(sessionTokenValue: unknown) {
  const token = String(sessionTokenValue || "");
  if (token.length < 40 || token.length > 100) throw new Error("Approved Khata session required.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(token)));
  const tokenHash = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
  const { data: session, error: sessionError } = await db.from("store_debtor_customer_sessions")
    .select("customer_id").eq("token_hash", tokenHash).is("revoked_at", null)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (sessionError || !session) throw new Error("Approved Khata session invalid or expired.");
  const { data: customer, error: customerError } = await db.from("store_debtor_customer_accounts")
    .select("id,customer_mobile,status").eq("id", session.customer_id).maybeSingle();
  if (customerError || !customer || customer.status !== "approved") throw new Error("Approved Khata account required.");
  return customer as { id: string; customer_mobile: string; status: string };
}

async function firebaseAccessToken() {
  if (!FIREBASE_SERVICE_ACCOUNT) throw new Error("FIREBASE_SERVICE_ACCOUNT secret is missing.");
  const account = JSON.parse(FIREBASE_SERVICE_ACCOUNT);
  if (!account.client_email || !account.private_key || !account.project_id) {
    throw new Error("Firebase service account secret is incomplete.");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64urlText(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: account.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + "." + claims;
  const pem = String(account.private_key).replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const keyBytes = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8", keyBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(unsigned)));
  const assertion = unsigned + "." + b64url(signature);
  const tokenResponse = await fetch(account.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const tokenBody = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenBody.access_token) {
    throw new Error("Google OAuth token error: " + JSON.stringify(tokenBody).slice(0, 500));
  }
  return { accessToken: tokenBody.access_token as string, projectId: account.project_id as string };
}
async function sendOne(accessToken: string, projectId: string, token: string, platform: string, title: string, body: string, path: string) {
  const safePath = path.startsWith("/") ? path : "/";
  const target = new URL(safePath, SITE_ORIGIN);
  const orderId = target.searchParams.get("order") || "";
  const feedbackId = target.searchParams.get("feedback") || "";
  const productId = target.searchParams.get("product") || "";
  const message: Record<string, unknown> = {
    token,
    data: { url: safePath, order_id: orderId, feedback_id: feedbackId, product_id: productId, khata_entry_id: target.searchParams.get("entry") || "", platform, title, body },
  };
  // Android uses high-priority data-only delivery so the app service can
  // render a native notification with the exact order deep link on tap.
  if (platform !== "android") message.notification = { title, body };
  if (platform === "web") {
    message.webpush = { fcmOptions: { link: SITE_ORIGIN + safePath } };
  } else if (platform === "android") {
    message.android = { priority: "HIGH", ttl: "3600s" };
  }
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: "POST",
    headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, payload };
}
async function sendToRows(rows: Array<{ id: string; token: string; platform: string }>, title: string, body: string, path: string) {
  if (!rows.length) return { sent: 0, failed: 0, failures: [] };
  const { accessToken, projectId } = await firebaseAccessToken();
  let sent = 0, failed = 0;
  const failures: Array<{ token_id: string; platform: string; error_code: string; message: string }> = [];
  for (let i = 0; i < rows.length; i += 10) {
    const batch = rows.slice(i, i + 10);
    await Promise.all(batch.map(async row => {
      let result: { ok: boolean; status: number; payload: any } | null = null;
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await sendOne(accessToken, projectId, row.token, row.platform, title, body, path);
          if (result.ok || ![429, 500, 502, 503, 504].includes(result.status) || attempt === 2) break;
        } catch (error) {
          lastError = error;
          if (attempt === 2) break;
        }
        await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
      }
      if (result?.ok) { sent++; return; }
      failed++;
      const firebaseError = result?.payload?.error || {};
      const errorText = JSON.stringify(result?.payload || {});
      const errorCode = String(firebaseError.status || (lastError ? "NETWORK_ERROR" : "HTTP_" + (result?.status || "UNKNOWN")));
      const errorMessage = String(firebaseError.message || (lastError instanceof Error ? lastError.message : errorText)).slice(0, 240);
      failures.push({ token_id: row.id, platform: row.platform, error_code: errorCode, message: errorMessage });
      if (/UNREGISTERED|registration-token-not-registered/i.test(errorText)) {
        await db.from("store_fcm_tokens").update({ is_enabled: false, updated_at: new Date().toISOString() }).eq("id", row.id);
      }
    }));
  }
  return { sent, failed, failures };
}
async function getRows(query: { role: string; platform?: string; customer_mobile?: string; activeCustomerSessionOnly?: boolean }) {
  let q = db.from("store_fcm_tokens").select("id,token,platform,customer_session_id")
    .eq("role", query.role).eq("is_enabled", true).limit(1000);
  if (query.platform) q = q.eq("platform", query.platform);
  if (query.customer_mobile) q = q.eq("customer_mobile", query.customer_mobile);
  if (query.activeCustomerSessionOnly) q = q.not("customer_session_id", "is", null);
  const { data, error } = await q;
  if (error) throw error;
  const rows = (data || []) as Array<{ id: string; token: string; platform: string; customer_session_id: string | null }>;
  if (!query.activeCustomerSessionOnly || rows.length === 0) return rows;

  const sessionIds = [...new Set(rows.map(row => row.customer_session_id).filter((id): id is string => !!id))];
  if (!sessionIds.length) return [];
  const { data: sessions, error: sessionError } = await db.from("store_customer_sessions")
    .select("id,customer_id").in("id", sessionIds).is("revoked_at", null)
    .gt("expires_at", new Date().toISOString());
  if (sessionError) throw sessionError;
  const activeSessionRows = (sessions || []) as Array<{ id: string; customer_id: string }>;
  if (!activeSessionRows.length) return [];
  const customerIds = [...new Set(activeSessionRows.map(session => session.customer_id))];
  const { data: accounts, error: accountError } = await db.from("store_customer_accounts")
    .select("id").in("id", customerIds).eq("status", "active");
  if (accountError) throw accountError;
  const activeCustomerIds = new Set((accounts || []).map((account: { id: string }) => account.id));
  const activeSessionIds = new Set(activeSessionRows
    .filter(session => activeCustomerIds.has(session.customer_id)).map(session => session.id));
  return rows.filter(row => !!row.customer_session_id && activeSessionIds.has(row.customer_session_id));
}
async function claimEvent(eventKey: string, eventType: string, orderId: string | null) {
  const { error } = await db.from("store_fcm_events").insert({
    event_key: eventKey, event_type: eventType, order_id: orderId, status: "processing",
  });
  if (!error) return true;
  if (error.code !== "23505") throw error;
  const { data, error: readError } = await db.from("store_fcm_events")
    .select("status").eq("event_key", eventKey).maybeSingle();
  if (readError) throw readError;
  if (data?.status === "sent" || data?.status === "processing") return false;
  const { error: updateError } = await db.from("store_fcm_events")
    .update({ status: "processing", error_message: null, updated_at: new Date().toISOString() })
    .eq("event_key", eventKey);
  if (updateError) throw updateError;
  return true;
}
async function finishEvent(eventKey: string, counts: { sent: number; failed: number; failures?: Array<{ token_id: string; platform: string; error_code: string; message: string }> }, errorMessage: string | null = null) {
  const hasFailures = counts.failed > 0;
  // A zero-success attempt must remain retryable. Previously it was marked
  // "sent" even when no recipient token accepted the push, permanently
  // suppressing the next attempt for the same feedback event.
  const diagnostic = errorMessage ||
    (hasFailures ? JSON.stringify((counts.failures || []).slice(0, 8)) :
      counts.sent === 0 ? "No active recipient token accepted this notification." : null);
  await db.from("store_fcm_events").update({
    status: counts.sent === 0 ? "failed" : "sent",
    sent_count: counts.sent,
    failed_count: counts.failed,
    error_message: diagnostic,
    updated_at: new Date().toISOString(),
  }).eq("event_key", eventKey);
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (origin && origin !== SITE_ORIGIN) return json({ error: "Origin not allowed." }, 403);
  try {
    const input = await readLimitedJson(req);
    const action = String(input.action || "");

    if (action === "register") {
      const role = input.role === "admin" ? "admin" : "customer";
      const platform = input.platform === undefined ? "web" : String(input.platform);
      if (!["web", "android"].includes(platform)) return json({ error: "Unsupported notification platform." }, 400);
      const token = String(input.token || "");
      if (token.length < 50 || token.length > 4096 || /\s/.test(token)) return json({ error: "Invalid FCM token." }, 400);
      if (role === "admin") await requireAdmin(req);

      let mobile = role === "customer" ? normalizeMobile(input.customer_mobile) : null;
      let customerSessionId: string | null = null;
      if (role === "customer" && input.customer_account_session_token) {
        const sessionToken = String(input.customer_account_session_token || "");
        if (sessionToken.length < 40 || sessionToken.length > 100) {
          return json({ error: "Customer account session invalid. Dobara login karein." }, 403);
        }
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(sessionToken)));
        const tokenHash = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
        const { data: customer, error: customerError } = await db.rpc("service_store_customer_validate_session", {
          p_session_hash: tokenHash,
        });
        if (customerError) throw customerError;
        if (!customer?.ok || !customer.customer_id || !normalizeMobile(customer.customer_mobile)) {
          return json({ error: customer?.error || "Customer account session invalid. Dobara login karein." }, 403);
        }
        const { data: session, error: sessionError } = await db.from("store_customer_sessions")
          .select("id,customer_id").eq("token_hash", tokenHash).is("revoked_at", null)
          .gt("expires_at", new Date().toISOString()).maybeSingle();
        if (sessionError) throw sessionError;
        if (!session || session.customer_id !== customer.customer_id) {
          return json({ error: "Customer account session expire ya revoke ho gaya." }, 403);
        }
        const verifiedMobile = normalizeMobile(customer.customer_mobile);
        if (mobile && mobile !== verifiedMobile) {
          return json({ error: "Customer account mobile mismatch. Device link nahi hua." }, 403);
        }
        mobile = verifiedMobile;
        customerSessionId = session.id;
      } else if (role === "customer" && input.khata_session_token) {
        const customer = await requireKhataCustomer(input.khata_session_token);
        if (mobile && mobile !== normalizeMobile(customer.customer_mobile)) {
          return json({ error: "Khata session mobile mismatch. Device link nahi hua." }, 403);
        }
        mobile = normalizeMobile(customer.customer_mobile);
      } else if (role === "customer" && platform === "android" && mobile) {
        // Legacy proof may retain a mobile link for non-order account notices,
        // but it never authorizes order-status pushes without an active login session.
        const orderId = String(input.order_id || "");
        const accessKey = String(input.access_key || "");
        let verified = false;
        if (/^[0-9a-f-]{36}$/i.test(orderId) && accessKey.length >= 32 && accessKey.length <= 256) {
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(accessKey)));
          const accessHash = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
          const { data: proof, error: proofError } = await db.from("store_customer_order_access")
            .select("order_id").eq("order_id", orderId).eq("customer_mobile", mobile)
            .eq("access_key_hash", accessHash).maybeSingle();
          if (proofError) throw proofError;
          verified = !!proof;
        }
        if (!verified) {
          const feedbackId = String(input.feedback_id || "");
          if (!/^[0-9a-f-]{36}$/i.test(feedbackId)) {
            return json({ error: "Customer order or recent feedback verification is required before linking this Android device." }, 403);
          }
          const { data: feedback, error: feedbackError } = await db.from("store_customer_feedback")
            .select("id,created_at").eq("id", feedbackId).eq("customer_mobile", mobile).maybeSingle();
          if (feedbackError) throw feedbackError;
          verified = !!feedback && new Date(feedback.created_at).getTime() >= Date.now() - 15 * 60 * 1000;
        }
        if (!verified) return json({ error: "Customer verification failed. Submit feedback again or open My Orders." }, 403);
      }

      // An anonymous customer token is valid for store-wide promotions only.
      // Only a verified shopping-account session binds this device to order updates.
      const now = new Date().toISOString();
      const { error } = await db.from("store_fcm_tokens").upsert({
        token, role, platform, customer_mobile: mobile, customer_session_id: customerSessionId,
        is_enabled: true, last_seen_at: now, updated_at: now,
      }, { onConflict: "token,role,platform" });
      if (error) throw error;
      return json({ ok: true, role, linkedMobile: !!mobile, orderNotificationsEnabled: !!customerSessionId });
    }


    if (action === "khata-entry") {
      await requireAdmin(req);
      const requestId = String(input.client_request_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(requestId)) return json({ error: "Invalid Khata entry reference." }, 400);
      const { data: entry, error: entryError } = await db.from("store_debtor_ledger")
        .select("id,customer_mobile,entry_type,amount,created_at")
        .eq("client_request_id", requestId).maybeSingle();
      if (entryError) throw entryError;
      if (!entry) return json({ error: "Saved Khata entry nahi mili." }, 404);
      const mobile = normalizeMobile(entry.customer_mobile);
      if (!mobile) return json({ ok: true, skipped: true, reason: "Customer mobile unavailable." });
      const eventKey = "khata-entry:" + entry.id;
      if (!await claimEvent(eventKey, "khata_entry", null)) return json({ ok: true, duplicate: true });
      try {
        const rows = await getRows({ role: "customer", customer_mobile: mobile, activeCustomerSessionOnly: true });
        const isPayment = ["payment", "credit", "jama"].includes(String(entry.entry_type).toLowerCase());
        const label = isPayment ? "Jama" : "Udhar";
        const counts = await sendToRows(rows, "Yaseen Kirana Store · Khata Update",
          "Aapke Khata mein nayi " + label + " entry hui hai. Details dekhne ke liye tap karein.",
          "/?open=khata&entry=" + entry.id);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed, failures: (counts.failures || []).slice(0, 20) });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "khata-receipt-deleted") {
      await requireAdmin(req);
      const entryId = String(input.entry_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(entryId)) return json({ error: "Invalid Khata entry reference." }, 400);
      const { data: entry, error: entryError } = await db.from("store_debtor_ledger")
        .select("id,customer_mobile,customer_name,amount,receipt_deleted_at")
        .eq("id", entryId).maybeSingle();
      if (entryError) throw entryError;
      if (!entry || !entry.receipt_deleted_at) return json({ error: "Deleted receipt record nahi mila." }, 404);
      const mobile = normalizeMobile(entry.customer_mobile);
      if (!mobile) return json({ ok: true, skipped: true, reason: "Name-only Khata account has no linked mobile device." });
      const eventKey = "khata-receipt-deleted:" + entry.id + ":" + entry.receipt_deleted_at;
      if (!await claimEvent(eventKey, "khata_receipt_deleted", null)) return json({ ok: true, duplicate: true });
      try {
        const rows = await getRows({ role: "customer", customer_mobile: mobile, activeCustomerSessionOnly: true });
        const counts = await sendToRows(rows, "Yaseen Kirana Store · Khata Receipt",
          "Shopkeeper ne aapki ₹" + Number(entry.amount).toFixed(2) + " wali Khata entry ki receipt photo delete ki hai. Aapka balance aur hisaab bilkul unchanged hai.",
          "/?open=khata&entry=" + entry.id);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed, failures: (counts.failures || []).slice(0, 20) });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "feedback-created") {
      const feedbackId = String(input.feedback_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(feedbackId)) return json({ error: "Invalid feedback ID." }, 400);
      const { data: feedback, error } = await db.from("store_customer_feedback")
        .select("id,customer_name,feedback_type,rating,message,created_at")
        .eq("id", feedbackId).maybeSingle();
      if (error) throw error;
      if (!feedback || new Date(feedback.created_at).getTime() < Date.now() - 10 * 60 * 1000) {
        return json({ error: "Recent feedback not found." }, 404);
      }
      const eventKey = "feedback-created:" + feedbackId;
      if (!await claimEvent(eventKey, "feedback_created", null)) return json({ ok: true, duplicate: true });
      try {
        const rows = await getRows({ role: "admin" });
        const summary = String(feedback.message || "").trim().slice(0, 160);
        const counts = await sendToRows(rows, "New customer feedback · " + feedback.rating + "/5",
          feedback.customer_name + " · " + String(feedback.feedback_type).replace("_", " ") + ": " + summary,
          "/admin/?feedback=" + feedbackId);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed, failures: (counts.failures || []).slice(0, 20) });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "feedback-reply") {
      await requireAdmin(req);
      const feedbackId = String(input.feedback_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(feedbackId)) return json({ error: "Invalid feedback ID." }, 400);
      const { data: feedback, error } = await db.from("store_customer_feedback")
        .select("id,customer_name,customer_mobile,admin_reply,updated_at")
        .eq("id", feedbackId).maybeSingle();
      if (error) throw error;
      if (!feedback) return json({ error: "Feedback not found." }, 404);
      const mobile = normalizeMobile(feedback.customer_mobile);
      const reply = String(feedback.admin_reply || "").trim();
      if (!mobile || !reply) return json({ ok: true, sent: 0, skipped: true, reason: "No verified customer mobile or admin reply." });
      const eventKey = "feedback-reply:" + feedbackId + ":" + String(feedback.updated_at || "");
      if (!await claimEvent(eventKey, "feedback_reply", null)) return json({ ok: true, duplicate: true });
      try {
        const rows = await getRows({ role: "customer", customer_mobile: mobile });
        const counts = await sendToRows(rows, "Yaseen Kirana Store · Feedback reply",
          "Aapke feedback ka jawab: " + reply.slice(0, 180), "/?open=feedback&feedback=" + feedbackId);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed, failures: (counts.failures || []).slice(0, 20) });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "campaign") {
      await requireAdmin(req);
      const title = String(input.title || "").trim().slice(0, 90);
      const body = String(input.body || "").trim().slice(0, 220);
      if (!title || !body) return json({ error: "Title aur message dono zaroori hain." }, 400);
      const rows = await getRows({ role: "customer" });
      const counts = await sendToRows(rows, title, body, "/");
      return json({ ok: true, audience: rows.length, sent: counts.sent, failed: counts.failed, failures: (counts.failures || []).slice(0, 20) });
    }

    if (action === "order-created") {
      const orderId = String(input.order_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Invalid order ID." }, 400);
      const { data: order, error } = await db.from("store_orders")
        .select("id,order_number,customer_name,customer_mobile,total,created_at")
        .eq("id", orderId).maybeSingle();
      if (error) throw error;
      if (!order || new Date(order.created_at).getTime() < Date.now() - 10 * 60 * 1000) {
        return json({ error: "Recent order not found." }, 404);
      }
      const eventKey = "order-created:" + orderId;
      if (!await claimEvent(eventKey, "order_created", orderId)) return json({ ok: true, duplicate: true });
      try {
        // New-order alerts go to Admin only. Customer notifications are sent
        // after an Admin changes the order status, per the store's notification policy.
        const adminRows = await getRows({ role: "admin" });
        const counts = await sendToRows(adminRows, "New Order #" + order.order_number, order.customer_name + " · ₹" + Number(order.total).toFixed(2), "/admin/?order=" + orderId);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "order-status") {
      await requireAdmin(req);
      const orderId = String(input.order_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Invalid order ID." }, 400);
      const { data: order, error } = await db.from("store_orders")
        .select("id,order_number,customer_mobile,order_status").eq("id", orderId).maybeSingle();
      if (error) throw error;
      if (!order) return json({ error: "Order not found." }, 404);
      const allowedCustomerNoticeStatuses = new Set(["accepted", "processing", "out_for_delivery", "completed", "cancelled", "rejected"]);
      if (!allowedCustomerNoticeStatuses.has(order.order_status)) {
        return json({ ok: true, skipped: true, reason: "No customer notification is sent for the initial received state." });
      }
      const eventKey = "order-status:" + orderId + ":" + order.order_status;
      if (!await claimEvent(eventKey, "order_status", orderId)) return json({ ok: true, duplicate: true });
      try {
        const rows = await getRows({ role: "customer", customer_mobile: normalizeMobile(order.customer_mobile) || "", activeCustomerSessionOnly: true });
        const labels: Record<string, string> = {
          accepted: "Order accepted", processing: "Order is being prepared",
          out_for_delivery: "Order is out for delivery", completed: "Order completed", cancelled: "Order cancelled", rejected: "Order rejected",
        };
        const label = labels[order.order_status] || "Order updated";
        const counts = await sendToRows(rows, "Yaseen Kirana Store", "Aapka order #" + order.order_number + ": " + label + ".", "/?open=my-orders&order=" + orderId);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed, failures: (counts.failures || []).slice(0, 20) });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "bill-revised") {
      await requireAdmin(req);
      const orderId = String(input.order_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Invalid order ID." }, 400);
      const { data: order, error } = await db.from("store_orders")
        .select("id,order_number,customer_mobile").eq("id", orderId).maybeSingle();
      if (error) throw error;
      if (!order) return json({ error: "Order not found." }, 404);
      const { data: audit, error: auditError } = await db.from("store_order_bill_audit")
        .select("reason,created_at").eq("order_id", orderId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (auditError) throw auditError;
      const eventKey = "bill-revised:" + orderId + ":" + String(audit?.created_at || new Date().toISOString());
      if (!await claimEvent(eventKey, "bill_revised", orderId)) return json({ ok: true, duplicate: true });
      try {
        const rows = await getRows({ role: "customer", customer_mobile: normalizeMobile(order.customer_mobile) || "", activeCustomerSessionOnly: true });
        const reason = String(audit?.reason || "").trim();
        const body = "Aapka order #" + order.order_number + " ka bill update hua hai." +
          (reason ? " Reason: " + reason.slice(0, 180) : "");
        const counts = await sendToRows(rows, "Yaseen Kirana Store · Bill revised", body,
          "/?open=my-orders&order=" + orderId);
        await finishEvent(eventKey, counts);
        return json({ ok: true, sent: counts.sent, failed: counts.failed,
          failures: (counts.failures || []).slice(0, 20) });
      } catch (e) {
        await finishEvent(eventKey, { sent: 0, failed: 0, failures: [] }, String(e instanceof Error ? e.message : e));
        throw e;
      }
    }

    if (action === "restock-notify") {
      await requireAdmin(req);
      const productId = String(input.product_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(productId)) return json({ error: "Invalid product ID." }, 400);
      const { data: product, error: productError } = await db.from("store_products")
        .select("id,name_en,name_hi,stock_qty,is_available").eq("id", productId).maybeSingle();
      if (productError) throw productError;
      if (!product || !product.is_available || Number(product.stock_qty) <= 0) {
        return json({ ok: true, sent: 0, message: "Product abhi stock mein nahi hai." });
      }
      const { data: alerts, error: alertError } = await db.from("store_restock_alerts")
        .select("id,customer_mobile").eq("product_id", productId).eq("status", "pending").limit(500);
      if (alertError) throw alertError;
      let sent = 0, failed = 0;
      const failures: Array<{ token_id: string; platform: string; error_code: string; message: string }> = [];
      for (const alert of alerts || []) {
        const rows = await getRows({ role: "customer", customer_mobile: normalizeMobile(alert.customer_mobile) || "" });
        if (!rows.length) continue;
        const counts = await sendToRows(rows, "Product back in stock", (product.name_hi || product.name_en) + " ab Yaseen Kirana Store par available hai.", "/?open=product&product=" + productId);
        sent += counts.sent; failed += counts.failed; failures.push(...(counts.failures || []));
        if (counts.sent > 0) {
          const { error: updateError } = await db.from("store_restock_alerts")
            .update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", alert.id);
          if (updateError) throw updateError;
        }
      }
      return json({ ok: true, audience: (alerts || []).length, sent, failed, failures: failures.slice(0, 20) });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Notification request failed." }, error instanceof RequestBodyError ? error.status : 500);
  }
});
