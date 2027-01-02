import { RequestBodyError, readLimitedBytes, readLimitedJson } from "./request-body.ts";

async function expectBodyError(action: () => Promise<unknown>, status: number): Promise<void> {
  try {
    await action();
  } catch (error) {
    if (!(error instanceof RequestBodyError)) throw error;
    if (error.status !== status) throw new Error(`Expected HTTP ${status}, received ${error.status}.`);
    return;
  }
  throw new Error(`Expected RequestBodyError with HTTP ${status}.`);
}

Deno.test("rejects oversized declared Content-Length before reading", async () => {
  const req = new Request("https://example.test", {
    method: "POST",
    headers: { "content-length": "10" },
    body: "0123456789",
  });
  await expectBodyError(() => readLimitedBytes(req, 9), 413);
});

Deno.test("rejects oversized streamed bodies without Content-Length", async () => {
  const req = new Request("https://example.test", { method: "POST", body: "0123456789" });
  await expectBodyError(() => readLimitedBytes(req, 9), 413);
});

Deno.test("accepts a valid object JSON body within the byte limit", async () => {
  const req = new Request("https://example.test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "list-admin" }),
  });
  const body = await readLimitedJson(req, 128);
  if (body.action !== "list-admin") throw new Error("Valid JSON action was not preserved.");
});

Deno.test("rejects malformed JSON with HTTP 400", async () => {
  const req = new Request("https://example.test", { method: "POST", body: "{bad json" });
  await expectBodyError(() => readLimitedJson(req), 400);
});

Deno.test("rejects array JSON instead of an object with HTTP 400", async () => {
  const req = new Request("https://example.test", { method: "POST", body: "[]" });
  await expectBodyError(() => readLimitedJson(req), 400);
});

Deno.test("rejects invalid UTF-8 with HTTP 400", async () => {
  const bytes = new Uint8Array(1);
  bytes[0] = 0xff;
  const buffer = new ArrayBuffer(1);
  new Uint8Array(buffer).set(bytes);
  const req = new Request("https://example.test", { method: "POST", body: buffer });
  await expectBodyError(() => readLimitedJson(req), 400);
});
