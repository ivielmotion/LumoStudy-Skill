import type { IncomingMessage, ServerResponse } from "node:http";
import { createLumoStudyApp } from "../server/http/lumoStudyApp";
import { checkWebAccess, webAccessChallenge } from "../server/http/vercelAccess";

const app = createLumoStudyApp();

export default function handler(request: IncomingMessage, response: ServerResponse) {
  response.setHeader("Cache-Control", "private, no-store");
  const access = checkWebAccess(request.headers.authorization);
  if (access !== 200) {
    response.statusCode = access;
    if (access === 401) response.setHeader("WWW-Authenticate", webAccessChallenge);
    response.end(access === 401 ? "Acceso requerido." : "LumoStudy Skill está en configuración.");
    return;
  }

  const origin = request.headers.origin;
  if (request.method !== "GET" && request.method !== "HEAD" && origin) {
    const base = request.headers.host;
    if (origin !== "https://" + base && origin !== "http://" + base) {
      response.statusCode = 403;
      response.end("Origen no autorizado.");
      return;
    }
  }

  // Vercel can send either the original path or its rewritten destination.
  const url = new URL(request.url || "/", "http://localhost");
  const route = url.searchParams.get("__lumoRoute");
  url.searchParams.delete("__lumoRoute");
  if (url.pathname === "/api/lumostudy" && route) url.pathname = "/api/" + route;
  if (!url.pathname.startsWith("/api/")) {
    response.statusCode = 404;
    response.end("Ruta no encontrada.");
    return;
  }
  request.url = url.pathname + url.search;
  app(request, response);
}
