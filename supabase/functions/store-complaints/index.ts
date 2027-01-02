import { readLimitedBytes, readLimitedJson, RequestBodyError } from "../_shared/request-body.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const cors = {
  "Access-Control-Allow-Origin": "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const adminClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const normalize = (value: unknown) => String(value ?? "").replace(/\D/g, "");
function matchesImageSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mime === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
}

async function requireAdmin(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Admin login required.");
  const anon = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
  const { data: { user }, error } = await anon.auth.getUser(token);
  if (error || !user) throw new Error("Admin session invalid. Please login again.");
  const { data, error: adminError } = await adminClient.from("store_admin_users")
    .select("user_id").eq("user_id", user.id).maybeSingle();
  if (adminError || !data) throw new Error("Admin access required.");
  return user;
}

async function requireCustomerOrder(
  mobileValue: unknown,
  accessKeyValue: unknown,
  orderId: string | null,
  orderNumber: number,
) {
  const mobile = normalize(mobileValue);
  const accessKey = String(accessKeyValue ?? "");
  if (mobile.length < 10 || mobile.length > 15 || accessKey.length < 32 ||
      !Number.isSafeInteger(orderNumber) || orderNumber < 1) {
    throw new Error("Customer device access verification required.");
  }
  const { data, error } = await adminClient.rpc("get_customer_store_orders_secure", {
    p_mobile: mobile,
    p_access_key: accessKey,
  });
  if (error) throw new Error("Customer device access verification failed.");
  const order = (Array.isArray(data) ? data : []).find((row: Record<string, unknown>) =>
    Number(row.order_number) === orderNumber && (!orderId || row.id === orderId));
  if (!order) throw new Error("Order device access verification failed. My Orders se order dobara select karein.");
  return { mobile, order };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const origin = req.headers.get("Origin");
  if (origin && origin !== "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev") {
    return json({ error: "Origin not allowed." }, 403);
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formBytes = await readLimitedBytes(req, 6 * 1024 * 1024);
      const formBuffer = new ArrayBuffer(formBytes.byteLength);
      new Uint8Array(formBuffer).set(formBytes);
      const boundedRequest = new Request(req.url, { method: req.method, headers: req.headers, body: formBuffer });
      const form = await boundedRequest.formData();
      const orderId = String(form.get("order_id") || "");
      const orderNumberText = String(form.get("order_number") || "");
      const itemName = String(form.get("item_name") || "").trim().slice(0, 160);
      const complaintType = String(form.get("complaint_type") || "");
      const description = String(form.get("description") || "").trim().slice(0, 1500);
      const file = form.get("photo");
      if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^\d{1,18}$/.test(orderNumberText) ||
          !itemName || description.length < 5) {
        return json({ error: "Order, item aur complaint details check karein." }, 400);
      }
      if (!["damaged", "wrong_item", "missing_item", "quality", "expiry", "other"].includes(complaintType)) {
        return json({ error: "Complaint type invalid." }, 400);
      }

      const { mobile, order } = await requireCustomerOrder(
        form.get("mobile"), form.get("access_key"), orderId, Number(orderNumberText),
      );
      const items = Array.isArray(order.items) ? order.items as Array<Record<string, unknown>> : [];
      if (!items.some(item => String(item.product_name || "") === itemName)) {
        return json({ error: "Selected item is not part of this order." }, 400);
      }
      const { count, error: countError } = await adminClient.from("store_complaints")
        .select("id", { count: "exact", head: true }).eq("order_id", orderId);
      if (countError) throw countError;
      if ((count || 0) >= 5) {
        return json({ error: "Is order ke liye complaint limit reach ho gayi hai. WhatsApp Support se sampark karein." }, 429);
      }

      let photoPath: string | null = null;
      if (file instanceof File && file.size > 0) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
          return json({ error: "Photo JPG, PNG ya WEBP ho aur 5 MB se chhoti ho." }, 400);
        }
        const photoBytes = new Uint8Array(await file.arrayBuffer());
        if (!matchesImageSignature(photoBytes, file.type)) {
          return json({ error: "Photo ka actual format selected JPG/PNG/WEBP format se match nahi karta." }, 400);
        }
        const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
        photoPath = orderId + "/" + crypto.randomUUID() + "." + ext;
        const { error: uploadError } = await adminClient.storage.from("store-complaint-photos")
          .upload(photoPath, photoBytes, { contentType: file.type, upsert: false });
        if (uploadError) return json({ error: "Photo upload nahi hui: " + uploadError.message }, 500);
      }

      const { data: complaint, error } = await adminClient.from("store_complaints").insert({
        order_id: orderId,
        order_number: Number(orderNumberText),
        customer_name: String(order.customer_name || ""),
        customer_mobile: mobile,
        item_name: itemName,
        complaint_type: complaintType,
        description,
        photo_path: photoPath,
      }).select("complaint_number,status").single();
      if (error) {
        if (photoPath) await adminClient.storage.from("store-complaint-photos").remove([photoPath]);
        return json({ error: error.message }, 500);
      }
      return json({ ok: true, complaint });
    }

    const body = await readLimitedJson(req);
    if (body.action === "admin-list") {
      await requireAdmin(req);
      const { data, error } = await adminClient.from("store_complaints").select("*")
        .order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const rows = await Promise.all((data || []).map(async (row: Record<string, unknown>) => {
        let photo_url: string | null = null;
        if (row.photo_path) {
          const { data: signed } = await adminClient.storage.from("store-complaint-photos")
            .createSignedUrl(String(row.photo_path), 300);
          photo_url = signed?.signedUrl || null;
        }
        return { ...row, photo_url };
      }));
      return json({ complaints: rows });
    }

    if (body.action === "admin-update") {
      await requireAdmin(req);
      const id = String(body.id || "");
      const status = String(body.status || "");
      const note = String(body.admin_note || "").trim().slice(0, 1000);
      if (!/^[0-9a-f-]{36}$/i.test(id) || !["received", "under_review", "resolved", "rejected"].includes(status)) {
        return json({ error: "Invalid complaint update." }, 400);
      }
      const { error } = await adminClient.from("store_complaints")
        .update({ status, admin_note: note || null, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      return json({ ok: true });
    }

    if (body.action === "customer-list") {
      const orderNumber = Number(body.order_number);
      const { mobile, order } = await requireCustomerOrder(
        body.mobile, body.access_key, null, orderNumber,
      );
      const { data, error } = await adminClient.from("store_complaints")
        .select("complaint_number,status,item_name,complaint_type,description,admin_note,created_at,updated_at")
        .eq("order_id", order.id).eq("customer_mobile", mobile)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return json({ complaints: data || [] });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Request failed." }, error instanceof RequestBodyError ? error.status : 401);
  }
});
