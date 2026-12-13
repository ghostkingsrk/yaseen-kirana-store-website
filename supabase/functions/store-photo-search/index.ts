import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const MAX_REQUEST_BYTES = 7_500_000;
const MAX_IMAGE_BASE64_CHARS = 7_000_000;
const enc = new TextEncoder();

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

async function consumeSharedRateLimit(req: Request): Promise<boolean> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Photo search rate limiter is not configured.");
  }

  // Supabase's gateway appends the connecting address to X-Forwarded-For.
  // Use the final hop and store only its SHA-256 digest, never the raw IP.
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",").map(value => value.trim()).filter(Boolean).at(-1)
    || req.headers.get("cf-connecting-ip")?.trim()
    || "unknown";
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(ip)));
  const ipHash = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");

  const response = await fetch(
    supabaseUrl.replace(/\/$/, "") + "/rest/v1/rpc/consume_store_photo_search_rate_limit",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceRoleKey,
        Authorization: "Bearer " + serviceRoleKey,
      },
      body: JSON.stringify({ p_ip_hash: ipHash }),
    },
  );
  if (!response.ok) {
    console.error("Shared photo-search rate limiter failed:", response.status);
    throw new Error("Photo search is temporarily unavailable.");
  }
  return response.json() as Promise<boolean>;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });

  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_REQUEST_BYTES) {
    return json(413, { error: "Image size bahut badi hai. Chhoti photo try karein." });
  }

  try {
    const rawBody = await req.text();
    if (enc.encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return json(413, { error: "Image size bahut badi hai. Chhoti photo try karein." });
    }

    let body: any;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json(400, { error: "Request format invalid hai." });
    }

    const imageBase64 = String(body?.image_base64 || "");
    const mimeType = String(body?.mime_type || "");
    const products = Array.isArray(body?.products) ? body.products : [];

    if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
      return json(400, { error: "JPG, PNG ya WebP image select karein." });
    }
    if (!imageBase64 || imageBase64.length > MAX_IMAGE_BASE64_CHARS) {
      return json(413, { error: "Image size bahut badi hai. Chhoti photo try karein." });
    }
    if (!products.length || products.length > 250) {
      return json(400, { error: "Product catalogue incomplete hai. Store refresh karke dobara try karein." });
    }

    const catalogue = products.map((p: any) => ({
      id: String(p.id || ""),
      name_en: String(p.name_en || "").slice(0, 100),
      name_hi: String(p.name_hi || "").slice(0, 100),
      brand: String(p.brand || "").slice(0, 80),
      category: String(p.category || "").slice(0, 80),
      keywords: Array.isArray(p.keywords)
        ? p.keywords.slice(0, 12).map((x: unknown) => String(x).slice(0, 40))
        : [],
      image_url: String(p.image_url || "").slice(0, 2048),
    })).filter((p: any) => p.id && (p.name_en || p.name_hi));

    if (!catalogue.length) {
      return json(400, { error: "Product catalogue incomplete hai. Store refresh karke dobara try karein." });
    }

    // Shared database-backed rate limiting works across Edge Function isolates.
    // Fail closed: do not spend Gemini quota if the limiter cannot be reached.
    if (!await consumeSharedRateLimit(req)) {
      return json(429, { error: "Thoda ruk kar dobara photo search karein." });
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return json(503, {
        error: "Photo search is not configured yet. Add GEMINI_API_KEY to Supabase Edge Function secrets.",
        code: "PHOTO_SEARCH_NOT_CONFIGURED",
      });
    }

    // Compare the customer's photo against the actual product photos stored in this
    // project's public product-images bucket. Never fetch arbitrary external URLs.
    const productsWithImages = catalogue.filter((p: any) => p.image_url);
    if (productsWithImages.length > 12) {
      return json(422, { error: "Store catalogue mein 12 se zyada product photos hain. Visual matching ko scalable mode mein upgrade karna hoga; abhi incomplete comparison karke galat result nahi dikhayenge." });
    }
    const projectOrigin = new URL(Deno.env.get("SUPABASE_URL")!).origin;
    const imageParts: any[] = [];
    for (const product of productsWithImages) {
      try {
        const imageUrl = new URL(product.image_url);
        if (imageUrl.origin !== projectOrigin || !imageUrl.pathname.startsWith("/storage/v1/object/public/product-images/")) {
          console.warn("Skipped product image outside approved product-images bucket:", product.id);
          continue;
        }
        const imageResponse = await fetch(imageUrl, { signal: AbortSignal.timeout(8000) });
        if (!imageResponse.ok) continue;
        const contentType = (imageResponse.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) continue;
        const bytes = new Uint8Array(await imageResponse.arrayBuffer());
        if (bytes.length === 0 || bytes.length > 1_200_000) continue;
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
        }
        imageParts.push({
          text: "STORE CATALOGUE PRODUCT PHOTO. Exact product ID: " + product.id +
            ". Listed name: " + product.name_en + " / " + product.name_hi +
            ". Brand: " + product.brand + ". Category: " + product.category,
        });
        imageParts.push({ inlineData: { mimeType: contentType, data: btoa(binary) } });
      } catch (imageError) {
        console.warn("Could not load catalogue product image:", product.id, imageError);
      }
    }

    const prompt = [
      "You are matching a customer's grocery photo against a small store catalogue.",
      "The FIRST image is the CUSTOMER PHOTO. Later images are labelled STORE CATALOGUE PRODUCT PHOTOS.",
      "Compare the actual visible packaging, item, shape, color and brand between the customer photo and EACH catalogue product photo.",
      "VISUAL EVIDENCE IS PRIMARY. Product names, categories and keywords are secondary hints only. If a catalogue item is named Aata but its actual product photo visibly shows Suji, identify it by the photo as Suji and do not reject it merely because its name is Aata.",
      "Only return exact IDs belonging to catalogue entries whose actual product photo visually matches the customer photo. Never invent IDs. If no photo is a convincing match, return an empty matches array.",
      "Do not return products solely because their names sound similar. Do not list every catalogue product.",
      "Return strict JSON only: {\"identified_terms\":[\"short terms\"],\"matches\":[{\"product_id\":\"exact catalogue id\",\"confidence\":0.0,\"reason\":\"short visual explanation\"}]}",
      "Return only strong visual matches, maximum 6, highest confidence first. Confidence must reflect visual similarity, not name similarity.",
      "Catalogue metadata:",
      JSON.stringify(catalogue.map(({ image_url, ...p }: any) => p)),
      "Number of actual catalogue photos supplied: " + imageParts.filter((part: any) => part.inlineData).length,
    ].join("\n");

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [
            { text: prompt },
            { inlineData: { mimeType, data: imageBase64 } },
            ...imageParts,
          ] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.05, maxOutputTokens: 900 },
        }),
        signal: AbortSignal.timeout(45000),
      },
    );

    if (!response.ok) {
      const detail = await response.text();
      console.error("Gemini photo search failed:", response.status, detail.slice(0, 500));
      return json(502, { error: "Photo search service abhi response nahi de raha. Thodi der baad try karein." });
    }

    const result = await response.json();
    const output = result?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
    let parsed: any;
    try {
      parsed = JSON.parse(output);
    } catch {
      const start = output.indexOf("{");
      const end = output.lastIndexOf("}");
      if (start < 0 || end <= start) throw new Error("Model response JSON format mein nahi tha.");
      parsed = JSON.parse(output.slice(start, end + 1));
    }

    const validIds = new Set(catalogue.map((p: any) => p.id));
    const matches = (Array.isArray(parsed?.matches) ? parsed.matches : [])
      .filter((match: any) => validIds.has(String(match.product_id || "")))
      .map((match: any) => ({
        product_id: String(match.product_id),
        confidence: Math.max(0, Math.min(1, Number(match.confidence) || 0)),
        reason: String(match.reason || "").slice(0, 160),
      }))
      .sort((a: any, b: any) => b.confidence - a.confidence)
      .slice(0, 6);

    return json(200, {
      identified_terms: Array.isArray(parsed?.identified_terms)
        ? parsed.identified_terms.slice(0, 6).map((value: unknown) => String(value).slice(0, 50))
        : [],
      matches,
    });
  } catch (error) {
    console.error("Photo search error:", error);
    return json(503, { error: "Photo search temporarily unavailable. Dobara try karein." });
  }
});
