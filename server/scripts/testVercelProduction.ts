
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const password = "a-production-test-password-with-32-characters";
process.env.LUMOSTUDY_WEB_PASSWORD = password;
process.env.LUMOSTUDY_PERSISTENCE_MODE = "supabase";
process.env.SUPABASE_URL = "http://127.0.0.1:1";
process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-key";

const { default: handler } = await import("../../api/lumostudy.js");
const { default: middleware } = await import("../../middleware.js");
const auth = "Basic " + Buffer.from("ivan:" + password).toString("base64");
const server = createServer(handler);
try {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const page = new Request(base);
  assert.equal(middleware(page)?.status, 401);
  assert.ok(middleware(new Request(base, { headers: { Authorization: auth } })).headers.has("x-middleware-next"));
  const rewrite = base + "/api/lumostudy?__lumoRoute=health";
  assert.equal((await fetch(rewrite)).status, 401);
  assert.equal((await fetch(rewrite, { headers: { Authorization: "Basic bad" } })).status, 401);
  const response = await fetch(rewrite, { headers: { Authorization: auth } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ok");
  assert.match(response.headers.get("Cache-Control") ?? "", /no-store/);
  const crossOrigin = await fetch(base + "/api/lumostudy?__lumoRoute=courses", {
    method: "POST",
    headers: { Authorization: auth, Origin: "https://unknown.invalid" }
  });
  assert.equal(crossOrigin.status, 403);
  delete process.env.LUMOSTUDY_WEB_PASSWORD;
  assert.equal((await fetch(rewrite, { headers: { Authorization: auth } })).status, 503);
  console.log("Vercel: acceso privado, ruta reescrita, respuesta de salud, caché y protección de escritura comprobados.");
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
