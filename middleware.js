import { createHash } from "node:crypto";
import { next } from "@vercel/functions";
import access from "./server/vercel-runtime/vercel-access.cjs";

export const config = { runtime: "nodejs", matcher: ["/", "/index.html", "/activar"] };

const activate = `(async () => {
  const token = new URLSearchParams(location.hash.slice(1)).get("acceso");
  if (!token) return;
  history.replaceState(null, "", location.pathname);
  const status = document.getElementById("status");
  status.textContent = "Abriendo tus cursos…";
  try {
    const result = await fetch("/api/web-session", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
    });
    if (!result.ok) throw new Error();
    location.replace("/");
  } catch {
    status.textContent = "El acceso no se pudo activar. Abre de nuevo tu enlace privado.";
  }
})();`;

const scriptHash = createHash("sha256").update(activate).digest("base64");
const page = `<!doctype html>
<html lang="es">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LumoStudy Skill</title>
<main>
  <h1>LumoStudy Skill</h1>
  <p id="status" role="status">Abre tu enlace privado para acceder a tus cursos.</p>
</main>
<script>${activate}</script>
</html>`;

export default function middleware(request) {
  const activationPage = new URL(request.url).pathname === "/activar";
  if (!activationPage && access.checkWebAccess(request.headers.get("Cookie")) === 200) return next();
  return new Response(page, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; script-src 'sha256-" + scriptHash + "'; connect-src 'self'; frame-ancestors 'none'",
    },
  });
}
