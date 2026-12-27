import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const MAX_REQUEST_BYTES = 20_000_000;
const MAX_IMAGE_BASE64_CHARS = 7_000_000;
const enc = new TextEncoder();
function matchesImageSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mime === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
}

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
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64) || imageBase64.length % 4 !== 0) {
      return json(400, { error: "Image data invalid hai." });
    }
    const searchImageBytes = Uint8Array.from(atob(imageBase64), char => char.charCodeAt(0));
    if (!matchesImageSignature(searchImageBytes, mimeType)) {
      return json(400, { error: "Photo ka actual format selected JPG/PNG/WEBP format se match nahi karta." });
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
      image_base64: String(p.image_base64 || ""),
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
    const geminiApiKey = apiKey;

    // Product images are resized/compressed by the website and Android clients
    // before upload. This keeps large originals out of Edge memory and Gemini payloads.
    const productsWithImages = catalogue.filter((p: any) => p.image_url);
    if (!productsWithImages.length) {
      return json(422, { error: "Catalogue mein matching ke liye product photos nahi hain." });
    }
    const projectOrigin = new URL(Deno.env.get("SUPABASE_URL")!).origin;
    for (const product of productsWithImages) {
      let imageUrl: URL;
      try {
        imageUrl = new URL(product.image_url);
      } catch {
        return json(400, { error: "Catalogue product photo URL invalid hai." });
      }
      if (imageUrl.origin !== projectOrigin ||
          !imageUrl.pathname.startsWith("/storage/v1/object/public/product-images/")) {
        return json(400, { error: "Catalogue product photo approved store bucket se nahi hai." });
      }
      if (!product.image_base64 ||
          product.image_base64.length > 80_000 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(product.image_base64)) {
        return json(400, { error: "Catalogue product photo compress nahi hui. App refresh karke dobara try karein." });
      }
    }

    const BATCH_SIZE = 12;
    const MAX_CONCURRENT_BATCHES = 2;
    const MIN_CONFIDENCE = 0.72;
    const batches: any[][] = [];
    for (let i = 0; i < productsWithImages.length; i += BATCH_SIZE) {
      batches.push(productsWithImages.slice(i, i + BATCH_SIZE));
    }

    async function compareBatch(batch: any[]) {
      const imageParts = batch.flatMap((product: any) => [
        {
          text: "STORE CATALOGUE PRODUCT PHOTO. Exact product ID: " + product.id +
            ". Listed name: " + product.name_en + " / " + product.name_hi +
            ". Brand: " + product.brand + ". Category: " + product.category,
        },
        { inlineData: { mimeType: "image/jpeg", data: product.image_base64 } },
      ]);

      const batchPrompt = [
        "You are matching a customer's grocery photo against this batch of store catalogue products.",
        "The FIRST image is the CUSTOMER PHOTO. Later images are labelled STORE CATALOGUE PRODUCT PHOTOS.",
        "Compare actual visible packaging, item, shape, color and brand between the customer photo and EACH catalogue product photo.",
        "VISUAL EVIDENCE IS PRIMARY. Product names, categories and keywords are secondary hints only. If a catalogue item is named Aata but its actual product photo visibly shows Suji, identify it by the photo as Suji and do not reject it merely because its name is Aata.",
        "Only return exact IDs in this batch whose actual product photo visually matches the customer photo. Never invent IDs. If no photo is a convincing match, return an empty matches array.",
        "Do not return products solely because their names sound similar. Do not list every catalogue product.",
        "Return strict JSON only: {\"identified_terms\":[\"short terms\"],\"matches\":[{\"product_id\":\"exact catalogue id\",\"confidence\":0.0,\"reason\":\"short visual explanation\"}]}",
        "Return only strong visual matches, maximum 6, highest confidence first. Confidence must reflect visual similarity, not name similarity.",
        "Batch catalogue metadata:",
        JSON.stringify(batch.map(({ image_url, image_base64, ...p }: any) => p)),
        "Actual catalogue photos supplied: " + imageParts.length,
      ].join("\n");

      const requestBody = {
        contents: [{ role: "user", parts: [
          { text: batchPrompt },
          { inlineData: { mimeType, data: imageBase64 } },
          ...imageParts.flat(),
        ] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.05, maxOutputTokens: 900 },
      };

      // Gemini 3.6 Flash can temporarily return 503 during demand spikes.
      // Fall back to the high-throughput multimodal 3.5 Flash-Lite model rather
      // than failing the whole photo search. Reduce parallel batches to avoid
      // amplifying upstream throttling.
      const models = ["gemini-3.6-flash", "gemini-3.5-flash-lite"];
      let response: Response | null = null;
      for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
        const model = models[modelIndex];
        let candidate: Response;
        try {
          candidate = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
            {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": geminiApiKey },
              body: JSON.stringify(requestBody),
              signal: AbortSignal.timeout(22000),
            },
          );
        } catch (requestError) {
          console.warn("Gemini photo-search model request failed:", model, requestError);
          if (modelIndex === 0) continue;
          throw new Error("Photo matching service abhi busy hai. Thodi der baad dobara try karein.");
        }

        if (candidate.ok) {
          response = candidate;
          if (modelIndex > 0) console.warn("Photo search completed using fallback model:", model);
          break;
        }

        const detail = await candidate.text();
        console.error("Gemini photo-search model failed:", model, candidate.status, detail.slice(0, 500));
        const transient = [429, 500, 502, 503, 504].includes(candidate.status);
        if (modelIndex === 0 && transient) continue;
        throw new Error("Photo matching service abhi response nahi de raha. Thodi der baad dobara try karein.");
      }

      if (!response) throw new Error("Photo matching service abhi busy hai. Dobara try karein.");
      const result = await response.json();
      const output = result?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
      let parsed: any;
      try {
        parsed = JSON.parse(output);
      } catch {
        const jsonStart = output.indexOf("{");
        const jsonEnd = output.lastIndexOf("}");
        if (jsonStart < 0 || jsonEnd <= jsonStart) throw new Error("Photo matching response format invalid hai.");
        parsed = JSON.parse(output.slice(jsonStart, jsonEnd + 1));
      }

      const batchIds = new Set(batch.map((p: any) => p.id));
      const matches = (Array.isArray(parsed?.matches) ? parsed.matches : [])
        .filter((match: any) => batchIds.has(String(match.product_id || "")))
        .map((match: any) => ({
          product_id: String(match.product_id),
          confidence: Math.max(0, Math.min(1, Number(match.confidence) || 0)),
          reason: String(match.reason || "").slice(0, 160),
        }))
        .filter((match: any) => match.confidence >= MIN_CONFIDENCE);
      return {
        identified_terms: Array.isArray(parsed?.identified_terms)
          ? parsed.identified_terms.slice(0, 6).map((value: unknown) => String(value).slice(0, 50))
          : [],
        matches,
      };
    }

    const batchResults: any[] = new Array(batches.length);
    let nextBatch = 0;
    async function batchWorker() {
      while (true) {
        const index = nextBatch++;
        if (index >= batches.length) return;
        batchResults[index] = await compareBatch(batches[index]);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENT_BATCHES, batches.length) }, () => batchWorker()),
    );

    const bestMatches = new Map<string, any>();
    for (const batchResult of batchResults) {
      for (const match of batchResult.matches) {
        const previous = bestMatches.get(match.product_id);
        if (!previous || match.confidence > previous.confidence) bestMatches.set(match.product_id, match);
      }
    }
    const matches = Array.from(bestMatches.values())
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 6);
    const identifiedTerms = Array.from(new Set(
      batchResults.flatMap(result => result.identified_terms),
    )).slice(0, 6);

    return json(200, { identified_terms: identifiedTerms, matches });
  } catch (error) {
    console.error("Photo search error:", error);
    return json(503, { error: "Photo search temporarily unavailable. Dobara try karein." });
  }
});
