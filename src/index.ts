import { handleClientApi, handleRegistrationFlows } from "./api/client";
import { handleWelcomeApi } from "./api/welcome";
import {
  getAuthenticatedClient,
  handleClientGoogleCallback,
  logoutClient,
  startClientGoogleOAuth,
} from "./lib/auth";
import { applySecurityHeaders, jsonResponse } from "./lib/security";
import { logStructured } from "./lib/utils";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    void ctx;
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/auth/google/start" && request.method === "GET") {
        const returnTo = url.searchParams.get("return_to") || "/panel";
        return startClientGoogleOAuth(request, env, returnTo);
      }

      if (path === "/auth/google/callback" && request.method === "GET") {
        return handleClientGoogleCallback(request, env);
      }

      if (path === "/auth/logout") {
        return logoutClient(request, env);
      }

      if (path.startsWith("/media/")) {
        const key = decodeURIComponent(path.slice("/media/".length));
        if (!key || key.includes("..") || key.startsWith("backups/")) {
          return applySecurityHeaders(new Response("Not Found", { status: 404 }));
        }
        const obj = await env.card.get(key);
        if (!obj) return applySecurityHeaders(new Response("Not Found", { status: 404 }));
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set("ETag", obj.httpEtag);
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
        return applySecurityHeaders(new Response(obj.body, { status: 200, headers }));
      }

      // Redirigir /directorio en el subdominio de cliente hacia el módulo independiente público /directorio
      if (path === "/directorio" || path === "/directorio/") {
        return Response.redirect(`${env.PUBLIC_SITE_URL}/directorio${url.search}`, 302);
      }

      if (path.startsWith("/api/welcome/")) {
        return handleWelcomeApi(request, env, url);
      }

      if (path === "/api/client/register" || path === "/api/client/activate-courtesy") {
        const sessionUser = await getAuthenticatedClient(request, env);
        return handleRegistrationFlows(request, env, sessionUser, url);
      }

      if (path.startsWith("/api/client/")) {
        const sessionUser = await getAuthenticatedClient(request, env);
        if (!sessionUser) {
          return jsonResponse({ error: "Debes iniciar sesión con tu cuenta de Gmail registrada." }, 401);
        }
        return handleClientApi(request, env, sessionUser, url);
      }

      // Ruta limpia SPA para Cortesía / Prueba Gratuita 40 días (/cortesia/:code)
      if (path.startsWith("/cortesia/")) {
        const indexReq = new Request(new URL("/", url.origin), { method: "GET", headers: request.headers });
        const res = await env.ASSETS.fetch(indexReq);
        return applySecurityHeaders(res);
      }

      // Ruta limpia del Panel de Autogestión (/panel) sin 307
      if (path === "/panel" || path === "/panel/") {
        const panelReq = new Request(new URL("/panel", url.origin), { method: "GET", headers: request.headers });
        const res = await env.ASSETS.fetch(panelReq);
        return applySecurityHeaders(res);
      }

      const assetRes = await env.ASSETS.fetch(request);
      return applySecurityHeaders(assetRes);
    } catch (err) {
      logStructured("error", "Unhandled fetch error in client worker", {
        path,
        error: err instanceof Error ? err.message : String(err),
      });
      return jsonResponse({ error: "Error en el Panel del Cliente." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
