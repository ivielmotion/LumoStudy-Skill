import { next } from "@vercel/functions";
import access from "./server/vercel-runtime/vercel-access.cjs";

export const config = { runtime: "nodejs", matcher: ["/", "/index.html"] };

export default function middleware(request) {
  const status = access.checkWebAccess(request.headers.get("Authorization"));
  if (status === 200) return next();
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (status === 401) headers.set("WWW-Authenticate", access.webAccessChallenge);
  return new Response(
    status === 401 ? "Inicia sesión para abrir LumoStudy Skill." : "LumoStudy Skill está en configuración.",
    { status, headers },
  );
}
