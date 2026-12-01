import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const secret = "a-production-test-signing-key-with-32-characters";
process.env.LUMOSTUDY_WEB_PASSWORD = secret;
process.env.LUMOSTUDY_PERSISTENCE_MODE = "supabase";
process.env.SUPABASE_URL = "http://127.0.0.1:1";
process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-key";

const { default: handler } = await import("../../api/lumostudy.js");
const { config, default: middleware } = await import("../../middleware.js");
const server = createServer(handler);
try {
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const host = "127.0.0.1:" + (server.address() as AddressInfo).port;
  const base = "http://" + host;
  assert.deepEqual(config.matcher, ["/activar"]);
  assert.equal(middleware().headers.has("www-authenticate"), false);

  const rewrite = base + "/api/lumostudy?__lumoRoute=health";
  assert.equal((await fetch(rewrite)).status, 403);
  const token = createHmac("sha256", secret).update("lumostudy:owner-link:v1").digest("base64url");
  const session = await fetch(base + "/api/lumostudy?__lumoRoute=web-session", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, Origin: "https://" + host }
  });
  assert.equal(session.status, 204);
  const cookie = session.headers.get("set-cookie")!.split(";")[0];

  const response = await fetch(rewrite, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ok");
  assert.match(response.headers.get("Cache-Control") ?? "", /no-store/);
  const crossOrigin = await fetch(base + "/api/lumostudy?__lumoRoute=courses", {
    method: "POST",
    headers: { Cookie: cookie, Origin: "https://unknown.invalid" }
  });
  assert.equal(crossOrigin.status, 403);
  delete process.env.LUMOSTUDY_WEB_PASSWORD;
  assert.equal((await fetch(rewrite, { headers: { Cookie: cookie } })).status, 503);
  console.log("Vercel: activación, servidor empaquetado y protección de cursos verificados.");
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
