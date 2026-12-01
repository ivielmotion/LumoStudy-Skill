import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import handler from "../http/vercelHandler";

const testSecret = "test-only-signing-key-at-least-24-characters";
process.env.LUMOSTUDY_WEB_PASSWORD = testSecret;

const server = createServer(handler);
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as AddressInfo;
const host = "127.0.0.1:" + port;
const url = "http://" + host;

try {
  const health = url + "/api/health";
  const anonymous = await fetch(health);
  assert.equal(anonymous.headers.has("www-authenticate"), false, "A guest must not receive a browser password prompt");
  assert.equal(anonymous.status, 403);

  const sessionUrl = url + "/api/lumostudy?__lumoRoute=web-session";
  const guestSession = await fetch(sessionUrl);
  assert.equal(guestSession.status, 200);
  assert.deepEqual(await guestSession.json(), { authenticated: false });

  const token = createHmac("sha256", testSecret).update("lumostudy:owner-link:v1").digest("base64url");
  const denied = await fetch(sessionUrl, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, Origin: "https://other.example" }
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.has("set-cookie"), false);

  const exchange = await fetch(sessionUrl, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, Origin: "https://" + host }
  });
  assert.equal(exchange.status, 204);
  const cookie = exchange.headers.get("set-cookie") ?? "";
  assert.match(cookie, /^__Host-lumostudy-session=/);
  assert.match(cookie, /; Secure; HttpOnly; SameSite=Strict/i);

  const savedSession = cookie.split(";")[0];
  assert.equal((await fetch(health, { headers: { Cookie: savedSession } })).status, 200);
  const ownerSession = await fetch(sessionUrl, { headers: { Cookie: savedSession } });
  assert.equal(ownerSession.status, 200);
  assert.deepEqual(await ownerSession.json(), { authenticated: true });
  assert.equal((await fetch(health, { headers: { Cookie: savedSession + "x" } })).status, 403);
  assert.equal((await fetch(health, { headers: { Authorization: "Basic " + Buffer.from("ivan:" + testSecret).toString("base64") } })).status, 403);
  console.log("Acceso web: visitante, enlace privado, sesión y rechazo de la contraseña anterior verificados.");
} finally {
  server.close();
}
