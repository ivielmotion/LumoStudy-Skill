import type { IncomingMessage, ServerResponse } from "node:http";
import { createLumoStudyApp } from "./lumoStudyApp";
import { checkWebAccess, exchangeOwnerLink } from "./vercelAccess";

const app = createLumoStudyApp();

export default function handler(request: IncomingMessage, response: ServerResponse) {
  response.setHeader("Cache-Control", "private, no-store");
  const origin = request.headers.origin;
  const host = request.headers.host;

  // Vercel can send either the original path or its rewritten destination.
  const url = new URL(request.url || "/", "http://localhost");
  const route = url.searchParams.get("__lumoRoute");
  url.searchParams.delete("__lumoRoute");
  if (url.pathname === "/api/lumostudy" && route) url.pathname = "/api/" + route;

  if (url.pathname === "/api/web-session") {
    if (request.method === "GET") {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.end(JSON.stringify({ authenticated: checkWebAccess(request.headers.cookie) === 200 }));
      return;
    }

    if (request.method !== "POST") {
      response.setHeader("Allow", "GET, POST");
      response.statusCode = 405;
      response.end();
      return;
    }

    const cookie = origin === "https://" + host && exchangeOwnerLink(request.headers.authorization);
    if (!cookie) {
      response.statusCode = 403;
      response.end("El enlace privado no es válido.");
      return;
    }

    response.setHeader("Set-Cookie", cookie);
    response.statusCode = 204;
    response.end();
    return;
  }

  const access = checkWebAccess(request.headers.cookie);
  if (access !== 200) {
    response.statusCode = access;
    response.end(access === 403 ? "Abre LumoStudy desde tu enlace privado." : "LumoStudy Skill está en configuración.");
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD" && origin) {
    if (origin !== "https://" + host && origin !== "http://" + host) {
      response.statusCode = 403;
      response.end("Origen no autorizado.");
      return;
    }
  }

  if (!url.pathname.startsWith("/api/")) {
    response.statusCode = 404;
    response.end("Ruta no encontrada.");
    return;
  }
  request.url = url.pathname + url.search;
  app(request, response);
}
