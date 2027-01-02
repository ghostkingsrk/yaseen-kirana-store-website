import { readLimitedJson, RequestBodyError } from "../_shared/request-body.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const SITE_ORIGIN = "https://yaseen-kirana-store-website.shahrukhkhan16805.workers.dev";
const cors = (_origin: string | null) => ({
  "Access-Control-Allow-Origin": SITE_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const reply = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });
function matchesImageSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mime === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") {
    if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, null);
    return new Response("ok", { headers: cors(null) });
  }
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405, origin);
  if (origin && origin !== SITE_ORIGIN) return reply({ error: "Origin not allowed." }, 403, origin);
  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token || token.length < 20) return reply({ error: "Admin login required." }, 401, origin);
    const { data: authData, error: authError } = await db.auth.getUser(token);
    if (authError || !authData.user) return reply({ error: "Admin session invalid." }, 401, origin);
    const { data: admin, error: adminError } = await db.from("store_admin_users")
      .select("user_id").eq("user_id", authData.user.id).maybeSingle();
    if (adminError || !admin) return reply({ error: "Admin access required." }, 403, origin);

    const body = await readLimitedJson(req, 12_500_000);
    const imageBase64 = String(body.image_base64 || "");
    const mimeType = String(body.mime_type || "").toLowerCase();
    if (!imageBase64 || imageBase64.length > 12_000_000 || !["image/jpeg","image/png","image/webp"].includes(mimeType)) {
      return reply({ error: "JPG, PNG ya WebP bill photo required hai." }, 400, origin);
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64) || imageBase64.length % 4 !== 0) {
      return reply({ error: "Bill photo data invalid hai." }, 400, origin);
    }
    const imageBytes = Uint8Array.from(atob(imageBase64), char => char.charCodeAt(0));
    if (imageBytes.length === 0 || imageBytes.length > 9 * 1024 * 1024 || !matchesImageSignature(imageBytes, mimeType)) {
      return reply({ error: "Bill photo ka actual format ya size valid nahi hai." }, 400, origin);
    }
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) return reply({ error: "Gemini AI key configured nahi hai. Supabase secret check karein." }, 503, origin);

    const prompt = [
      "You are reading ONE Indian wholesale supplier invoice or cash memo.",
      "Identify ONLY the name of the supplier / issuing shop printed in the bill header.",
      "Do not return the buyer, delivery address, customer, GSTIN holder if it is clearly the buyer, or Yaseen Kirana Store unless it is actually the issuer.",
      "Read English or Hindi/Devanagari. Preserve the supplier's printed spelling as closely as possible.",
      "If multiple business names appear and the issuer cannot be determined confidently, return an empty supplier_name.",
      "Return strict JSON only with exactly two keys: supplier_name (string) and confidence (number). No other fields or explanation.",
    ].join("\n");
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType, data: imageBase64 } }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.05, maxOutputTokens: 180 },
      }),
      signal: AbortSignal.timeout(35000),
    });
    if (!response.ok) {
      console.error("Supplier bill Gemini error:", response.status, (await response.text()).slice(0, 400));
      return reply({ error: "AI supplier name read nahi kar paaya. Naam manually enter kar sakte hain." }, 502, origin);
    }
    const result = await response.json();
    const output = result?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
    let parsed: any;
    try { parsed = JSON.parse(output); }
    catch { return reply({ error: "AI response samajh nahi aaya. Naam manually enter karein." }, 502, origin); }
    const supplierName = String(parsed?.supplier_name || "").trim().slice(0, 160);
    const confidence = Math.max(0, Math.min(1, Number(parsed?.confidence) || 0));
    return reply({ ok: true, supplier_name: supplierName, confidence }, 200, origin);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return reply({ error: error.message }, error.status, origin);
    }
    console.error("Supplier bill name extraction failed:", error);
    return reply({ error: "Supplier name scan abhi fail hua. Dobara try karein." }, 503, origin);
  }
});
