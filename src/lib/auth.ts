import type { ClientSessionUser } from "../types";
import { base64UrlDecode, base64UrlEncode, hmacSign, hmacVerify, randomToken, sha256Hex } from "./security";
import { addDaysIso, logStructured, nowIso } from "./utils";

const SESSION_COOKIE_NAME = "dc_sso_session";
const PENDING_GOOGLE_COOKIE = "dc_pending_google";
const OAUTH_STATE_COOKIE = "dc_client_oauth_state";
const SESSION_TTL_DAYS = 14;

export interface PendingGoogleIdentity {
  sub: string;
  email: string;
  name: string;
  exp: number;
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get("Cookie") || "";
  const result: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function buildCookieString(
  name: string,
  value: string,
  requestUrl: URL,
  env: Env,
  maxAgeSeconds: number,
  sharedSso = false
): string {
  const isHttps = requestUrl.protocol === "https:";
  const host = requestUrl.hostname;
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push("Secure");
  if (sharedSso && env.SSO_COOKIE_DOMAIN && host.endsWith(env.SSO_COOKIE_DOMAIN.replace(/^\./, ""))) {
    parts.push(`Domain=${env.SSO_COOKIE_DOMAIN}`);
  }
  return parts.join("; ");
}

export function startClientGoogleOAuth(request: Request, env: Env, returnTo: string): Response {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return new Response("Secretos GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET no configurados en Cloudflare.", {
      status: 500,
    });
  }
  const reqUrl = new URL(request.url);
  const nonce = randomToken(18);
  const safeReturn = returnTo.startsWith("/") ? returnTo : "/panel";
  const statePayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ nonce, returnTo: safeReturn })));
  const redirectUri = `${env.CLIENT_BASE_URL || reqUrl.origin}/auth/google/callback`;

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", statePayload);
  authUrl.searchParams.set("prompt", "select_account");

  const headers = new Headers();
  headers.set("Location", authUrl.toString());
  headers.append("Set-Cookie", buildCookieString(OAUTH_STATE_COOKIE, nonce, reqUrl, env, 600, false));
  return new Response(null, { status: 302, headers });
}

export async function createSessionCookieForUser(
  requestUrl: URL,
  env: Env,
  user: { id: string; email: string; role: string }
): Promise<string> {
  if (!env.SESSION_SECRET) throw new Error("Falta secreto SESSION_SECRET en Cloudflare.");
  const now = nowIso();
  const rawToken = randomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = addDaysIso(now, SESSION_TTL_DAYS);

  await env.digital
    .prepare("INSERT INTO sessions (token_hash, user_id, email, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(tokenHash, user.id, user.email, user.role, expiresAt, now)
    .run();

  const payloadB64 = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        sid: rawToken,
        uid: user.id,
        email: user.email,
        role: user.role,
        exp: Math.floor(new Date(expiresAt).getTime() / 1000),
      })
    )
  );
  const sig = await hmacSign(payloadB64, env.SESSION_SECRET);
  return buildCookieString(SESSION_COOKIE_NAME, `${payloadB64}.${sig}`, requestUrl, env, SESSION_TTL_DAYS * 86400, true);
}

/**
 * Callback OAuth 2.0:
 * - Si el usuario YA existe y completó registro en D1, inicia sesión SSO de inmediato y redirige a /panel (o returnTo).
 * - Si el usuario es NUEVO (no ha pulsado "Aceptar"), NO crea registros en D1 todavía:
 *   emite una cookie temporal firmada `dc_pending_google` (válida 45 min) para que llene sus datos
 *   y marque las 4 casillas legales. Si abandona, D1 queda 100% limpio sin alteraciones ni cargos.
 */
export async function handleClientGoogleCallback(request: Request, env: Env): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SESSION_SECRET) {
    return new Response("Secretos OAuth/SESSION no configurados.", { status: 500 });
  }
  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get("code");
  const stateParam = reqUrl.searchParams.get("state");
  const cookies = parseCookies(request);

  if (!code || !stateParam || !cookies[OAUTH_STATE_COOKIE]) {
    return new Response("Estado OAuth inválido o expirado.", { status: 400 });
  }

  const decodedStateBytes = base64UrlDecode(stateParam);
  if (!decodedStateBytes) return new Response("Estado OAuth corrupto.", { status: 400 });
  let stateObj: { nonce: string; returnTo: string };
  try {
    stateObj = JSON.parse(new TextDecoder().decode(decodedStateBytes));
  } catch {
    return new Response("Estado OAuth inválido.", { status: 400 });
  }

  if (stateObj.nonce !== cookies[OAUTH_STATE_COOKIE]) {
    return new Response("Validación CSRF OAuth fallida.", { status: 403 });
  }

  const redirectUri = `${env.CLIENT_BASE_URL || reqUrl.origin}/auth/google/callback`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) {
    logStructured("error", "Client Google OAuth token failed", { status: tokenRes.status });
    return new Response("No se pudo autenticar con Google.", { status: 401 });
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userRes.ok) return new Response("No se pudo leer perfil Google.", { status: 401 });

  const gProfile = (await userRes.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (!gProfile.sub || !gProfile.email || !gProfile.email_verified) {
    return new Response("Se requiere una cuenta de Google con correo verificado.", { status: 403 });
  }

  const email = gProfile.email.trim().toLowerCase();

  // Verificar bloqueo LFPDPPP de 120 días tras baja definitiva
  const emailHash = await sha256Hex(email);
  const blocked = await env.digital
    .prepare("SELECT blocked_until FROM deleted_blocks_120d WHERE hash_value = ? AND blocked_until > ?")
    .bind(emailHash, nowIso())
    .first<{ blocked_until: string }>();
  if (blocked) {
    return new Response(
      "Esta cuenta se encuentra en periodo de retención y bloqueo legal de 120 días (LFPDPPP).",
      { status: 403 }
    );
  }

  // Buscar usuario ya registrado
  const existing = await env.digital
    .prepare("SELECT id, email, role, registration_completed, status FROM users WHERE email = ? OR google_sub = ?")
    .bind(email, gProfile.sub)
    .first<{ id: string; email: string; role: string; registration_completed: number; status: string }>();

  const headers = new Headers();
  headers.append("Set-Cookie", buildCookieString(OAUTH_STATE_COOKIE, "", reqUrl, env, 0, false));

  if (existing && existing.registration_completed === 1) {
    // Vincular google_sub si fue creado por admin como Tarjeta Propia
    await env.digital
      .prepare("UPDATE users SET google_sub = COALESCE(google_sub, ?), updated_at = ? WHERE id = ?")
      .bind(gProfile.sub, nowIso(), existing.id)
      .run();

    const ssoCookie = await createSessionCookieForUser(reqUrl, env, existing);
    headers.append("Set-Cookie", ssoCookie);
    headers.append("Set-Cookie", buildCookieString(PENDING_GOOGLE_COOKIE, "", reqUrl, env, 0, false));
    const dest =
      stateObj.returnTo && (stateObj.returnTo.startsWith("/activar-llavero/") || stateObj.returnTo.startsWith("/cortesia/"))
        ? stateObj.returnTo
        : "/panel";
    headers.set("Location", `${env.CLIENT_BASE_URL || reqUrl.origin}${dest}`);
    return new Response(null, { status: 302, headers });
  }

  // Usuario aún no registrado: NO tocar D1 hasta que pulse "Aceptar" con las 4 casillas legales.
  const pendingPayload = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        sub: gProfile.sub,
        email,
        name: gProfile.name || "",
        exp: Math.floor(Date.now() / 1000) + 45 * 60,
      } satisfies PendingGoogleIdentity)
    )
  );
  const sig = await hmacSign(pendingPayload, env.SESSION_SECRET);
  headers.append("Set-Cookie", buildCookieString(PENDING_GOOGLE_COOKIE, `${pendingPayload}.${sig}`, reqUrl, env, 45 * 60, false));

  const target =
    stateObj.returnTo && (stateObj.returnTo.startsWith("/activar-llavero/") || stateObj.returnTo.startsWith("/cortesia/"))
      ? stateObj.returnTo
      : "/?tab=register";
  headers.set("Location", `${env.CLIENT_BASE_URL || reqUrl.origin}${target}`);
  return new Response(null, { status: 302, headers });
}

export async function getPendingGoogleIdentity(request: Request, env: Env): Promise<PendingGoogleIdentity | null> {
  if (!env.SESSION_SECRET) return null;
  const cookies = parseCookies(request);
  const raw = cookies[PENDING_GOOGLE_COOKIE];
  if (!raw || !raw.includes(".")) return null;
  const [payloadB64, sig] = raw.split(".");
  if (!payloadB64 || !sig) return null;
  if (!(await hmacVerify(payloadB64, sig, env.SESSION_SECRET))) return null;
  const bytes = base64UrlDecode(payloadB64);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as PendingGoogleIdentity;
    if (!parsed.email || !parsed.sub || parsed.exp * 1000 < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getAuthenticatedClient(request: Request, env: Env): Promise<ClientSessionUser | null> {
  if (!env.SESSION_SECRET) return null;
  const cookies = parseCookies(request);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw || !raw.includes(".")) return null;
  const [payloadB64, sig] = raw.split(".");
  if (!payloadB64 || !sig) return null;
  if (!(await hmacVerify(payloadB64, sig, env.SESSION_SECRET))) return null;
  const bytes = base64UrlDecode(payloadB64);
  if (!bytes) return null;

  let parsed: { sid: string; uid: string; exp: number };
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!parsed.sid || !parsed.exp || parsed.exp * 1000 < Date.now()) return null;

  const tokenHash = await sha256Hex(parsed.sid);
  const row = await env.digital
    .prepare(
      `SELECT u.id, u.email, u.role, u.google_sub, u.legal_full_name, u.phone_country_code, u.phone_number,
              u.account_plan, u.is_courtesy, u.registration_completed, u.status,
              u.vencimiento_web, u.vencimiento_tarjeta, u.vencimiento_nfc, u.vencimiento_llavero, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .bind(tokenHash, nowIso())
    .first<ClientSessionUser>();

  return row || null;
}

export async function logoutClient(request: Request, env: Env): Promise<Response> {
  const reqUrl = new URL(request.url);
  const cookies = parseCookies(request);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (raw && raw.includes(".")) {
    const bytes = base64UrlDecode(raw.split(".")[0]);
    if (bytes) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { sid?: string };
        if (parsed.sid) {
          const hash = await sha256Hex(parsed.sid);
          await env.digital.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
        }
      } catch {
        // ignore
      }
    }
  }
  const headers = new Headers();
  headers.set("Location", `${env.CLIENT_BASE_URL || reqUrl.origin}/`);
  headers.append("Set-Cookie", buildCookieString(SESSION_COOKIE_NAME, "", reqUrl, env, 0, true));
  headers.append("Set-Cookie", buildCookieString(PENDING_GOOGLE_COOKIE, "", reqUrl, env, 0, false));
  return new Response(null, { status: 302, headers });
}

export function clearPendingCookieHeader(requestUrl: URL, env: Env): string {
  return buildCookieString(PENDING_GOOGLE_COOKIE, "", requestUrl, env, 0, false);
}
