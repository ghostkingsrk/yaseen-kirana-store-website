import { readLimitedJson, RequestBodyError } from "../_shared/request-body.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const ORIGIN = "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const normalizeMobile = (value: unknown) => String(value ?? "").replace(/\D/g, "");

async function requireAdmin(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Admin login required.");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Admin session invalid.");
  const { data: admin, error: adminError } = await db
    .from("store_admin_users").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (adminError || !admin) throw new Error("Admin access required.");
  return data.user.id;
}

async function requireCustomerOrderIds(
  mobileValue: unknown,
  accessKeyValue: unknown,
  sessionTokenValue: unknown,
): Promise<string[]> {
  const mobile = normalizeMobile(mobileValue);
  const accessKey = String(accessKeyValue ?? "");
  const sessionToken = String(sessionTokenValue ?? "");
  if (mobile.length < 10 || mobile.length > 15 || !/^[0-9a-f]{64}$/i.test(accessKey) ||
      sessionToken.length < 40 || sessionToken.length > 100) {
    throw new Error("Shopping account login aur saved device access required.");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sessionToken)));
  const sessionHash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const { data: customer, error: sessionError } = await db.rpc("service_store_customer_validate_session", {
    p_session_hash: sessionHash,
  });
  if (sessionError || !customer?.ok) throw new Error("Shopping account session expire ya revoke ho gaya. Dobara login karein.");
  if (normalizeMobile(customer.customer_mobile) !== mobile) {
    throw new Error("Shopping account aur saved order mobile match nahi hua.");
  }
  const { data, error } = await db.rpc("get_customer_store_orders_secure", {
    p_mobile: mobile,
    p_access_key: accessKey,
  });
  if (error) throw new Error("Customer device access verification failed.");
  const ids = [...new Set((Array.isArray(data) ? data : [])
    .map((order: Record<string, unknown>) => String(order.id || ""))
    .filter((id: string) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (!ids.length) throw new Error("No saved orders are linked to this device.");
  return ids;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  if (req.headers.get("Origin") !== ORIGIN) return reply({ error: "Origin not allowed." }, 403);

  try {
    const body = await readLimitedJson(req);
    const action = String(body.action || "");

    if (action === "list-admin") {
      const uid = await requireAdmin(req);
      const { data, error } = await db.from("store_notifications").select("*")
        .eq("audience_role", "admin").eq("admin_user_id", uid)
        .order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const rows = data || [];
      return reply({ notifications: rows, unread: rows.filter(row => !row.is_read).length });
    }

    if (action === "list-customer") {
      const mobile = normalizeMobile(body.mobile);
      const ids = await requireCustomerOrderIds(mobile, body.access_key, body.customer_session_token);
      const { data, error } = await db.from("store_notifications")
        .select("id,audience_role,order_id,title,body,target_url,is_read,created_at")
        .eq("audience_role", "customer").eq("customer_mobile", mobile)
        .in("order_id", ids).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const rows = data || [];
      return reply({ notifications: rows, unread: rows.filter(row => !row.is_read).length });
    }

    if (action === "mark-read" || action === "delete") {
      const id = String(body.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "Invalid notification id." }, 400);

      if (body.role === "admin") {
        const uid = await requireAdmin(req);
        const query = action === "delete"
          ? db.from("store_notifications").delete()
          : db.from("store_notifications").update({ is_read: true });
        const { error } = await query.eq("id", id).eq("audience_role", "admin").eq("admin_user_id", uid);
        if (error) throw error;
      } else {
        const mobile = normalizeMobile(body.mobile);
        const ids = await requireCustomerOrderIds(mobile, body.access_key, body.customer_session_token);
        const query = action === "delete"
          ? db.from("store_notifications").delete()
          : db.from("store_notifications").update({ is_read: true });
        const { error } = await query.eq("id", id).eq("audience_role", "customer")
          .eq("customer_mobile", mobile).in("order_id", ids);
        if (error) throw error;
      }
      return reply({ ok: true });
    }

    return reply({ error: "Unknown action." }, 400);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "Notification request failed." }, error instanceof RequestBodyError ? error.status : 401);
  }
});
