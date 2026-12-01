import { next } from "@vercel/functions";
import { checkWebAccess, webAccessChallenge } from "./server/http/vercelAccess";

export const config = { runtime: "nodejs", matcher: ["/", "/index.html"] };

export default function middleware(request: Request) {
  const status = checkWebAccess(request.headers.get("Authorization"));
  if (status === 200) return next();
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (status === 401) headers.set("WWW-Authenticate", webAccessChallenge);
  return new Response(
    status === 401 ? "Inicia sesión para abrir LumoStudy Skill." : "LumoStudy Skill está en configuración.",
    { status, headers }
  );
}
