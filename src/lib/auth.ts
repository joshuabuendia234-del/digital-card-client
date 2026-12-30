import type { Env, ProductoTipo, UserRow } from '../types';
import { hmacSha256Hex, sha256Hex, timingSafeEqualHex } from './security';

// Exact shared SSO cookie across .waltermediastudio.com (90 days persistent)
const SESSION_COOKIE_NAME = 'dc_sso_session';
const OAUTH_STATE_COOKIE = 'dc_oauth_state';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90;

function b64uEncode(str: string): string {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(b64u: string): string | null {
  try {
    return atob(b64u.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie') || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function buildSsoCookie(name: string, value: string, maxAgeSeconds: number, requestUrl: string, env: Env, sharedDomain = true): string {
  const u = new URL(requestUrl);
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (u.protocol === 'https:') parts.push('Secure');
  if (sharedDomain && env.SSO_COOKIE_DOMAIN && u.hostname.endsWith(env.SSO_COOKIE_DOMAIN.replace(/^\./, ''))) {
    parts.push(`Domain=${env.SSO_COOKIE_DOMAIN}`);
  }
  return parts.join('; ');
}

export function getClientOrigin(request: Request, env: Env): string {
  const u = new URL(request.url);
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return u.origin;
  return (env.CLIENT_BASE_URL || env.CLIENT_PANEL_URL || u.origin).replace(/\/+$/, '');
}

export function getAdminOrigin(request: Request, env: Env): string {
  const u = new URL(request.url);
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return u.origin;
  return (env.ADMIN_BASE_URL || u.origin).replace(/\/+$/, '');
}

export function getPublicSiteOrigin(request: Request, env: Env): string {
  if (env.PUBLIC_SITE_URL && env.PUBLIC_SITE_URL.trim()) return env.PUBLIC_SITE_URL.trim().replace(/\/+$/, '');
  return new URL(request.url).origin;
}

export async function isAuthorizedAdminEmail(env: Env, email: string): Promise<boolean> {
  const norm = (email || '').trim().toLowerCase();
  if (!norm) return false;
  // 1. Check ADMIN_EMAILS secret/var if configured
  const envAdmins = (env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (envAdmins.includes(norm)) return true;

  // 2. Check existing production `first_admin_email` in platform_settings
  try {
    const row = await env.digital
      .prepare("SELECT value FROM platform_settings WHERE key = 'first_admin_email' LIMIT 1")
      .first<{ value: string }>();
    if (row?.value && row.value.trim().toLowerCase() === norm) return true;
  } catch {
    // ignore if table empty
  }
  return false;
}

function resolveOAuthClient(
  request: Request,
  env: Env,
  mode: 'digital_card' | 'pagina_web' | 'admin'
): { clientId: string; clientSecret: string; redirectUri: string; signKey: string } | null {
  if (mode === 'admin') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
    // EXACT existing Admin OAuth callback URL (UNCHANGED)
    return {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: `${getAdminOrigin(request, env)}/auth/google/callback`,
      signKey: env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET,
    };
  }

  if (mode === 'pagina_web' && env.GOOGLE_CLIENT_ID_PAGINAWEB && env.GOOGLE_CLIENT_SECRET_PAGINAWEB) {
    const pwOrigin = (env.PAGINAWEB_BASE_URL || getClientOrigin(request, env)).replace(/\/+$/, '');
    return {
      clientId: env.GOOGLE_CLIENT_ID_PAGINAWEB,
      clientSecret: env.GOOGLE_CLIENT_SECRET_PAGINAWEB,
      redirectUri: `${pwOrigin}/auth/google/paginaweb/callback`,
      signKey: env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET_PAGINAWEB,
    };
  }

  // EXACT existing Digital Card OAuth callback URL (UNCHANGED)
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: `${getClientOrigin(request, env)}/auth/google/callback`,
    signKey: env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET,
  };
}

export async function startGoogleOAuth(request: Request, env: Env, mode: 'digital_card' | 'pagina_web' | 'admin'): Promise<Response> {
  const cfg = resolveOAuthClient(request, env, mode);
  if (!cfg) {
    return new Response('Faltan secretos GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en Cloudflare.', { status: 503 });
  }

  const nonceBytes = new Uint8Array(20);
  crypto.getRandomValues(nonceBytes);
  const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const stateB64 = b64uEncode(JSON.stringify({ nonce, mode }));
  const sig = (await hmacSha256Hex(cfg.signKey, stateB64)).slice(0, 24);
  const state = `${stateB64}.${sig}`;

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', cfg.clientId);
  authUrl.searchParams.set('redirect_uri', cfg.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  // Always open Google account selector so multi-Gmail users choose which account to use
  authUrl.searchParams.set('prompt', 'select_account');
  authUrl.searchParams.set('state', state);

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': buildSsoCookie(OAUTH_STATE_COOKIE, state, 600, request.url, env, false),
      'Cache-Control': 'no-store',
    },
  });
}

export async function handleGoogleOAuthCallback(request: Request, env: Env, fallbackMode: 'digital_card' | 'pagina_web' | 'admin'): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const oauthErr = url.searchParams.get('error');

  const clientOrigin = getClientOrigin(request, env);
  const adminOrigin = getAdminOrigin(request, env);
  const errBase = fallbackMode === 'admin' ? `${adminOrigin}/` : fallbackMode === 'pagina_web' ? `${clientOrigin}/paginaweb` : `${clientOrigin}/`;

  if (oauthErr || !code || !state) return Response.redirect(`${errBase}?auth_error=cancelled`, 302);

  const cookies = parseCookies(request);
  if (!cookies[OAUTH_STATE_COOKIE] || cookies[OAUTH_STATE_COOKIE] !== state) {
    return Response.redirect(`${errBase}?auth_error=invalid_state`, 302);
  }

  const [stateB64, sig] = state.split('.');
  let parsed: { mode?: 'digital_card' | 'pagina_web' | 'admin' } = {};
  try {
    parsed = JSON.parse(b64uDecode(stateB64) || '{}');
  } catch {
    parsed = {};
  }
  const mode = parsed.mode || fallbackMode;
  const cfg = resolveOAuthClient(request, env, mode);
  if (!cfg) return Response.redirect(`${errBase}?auth_error=oauth_not_configured`, 302);

  const expectedSig = (await hmacSha256Hex(cfg.signKey, stateB64)).slice(0, 24);
  if (!sig || !timingSafeEqualHex(expectedSig, sig)) {
    return Response.redirect(`${errBase}?auth_error=state_tampered`, 302);
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) return Response.redirect(`${errBase}?auth_error=token_exchange_failed`, 302);

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) return Response.redirect(`${errBase}?auth_error=no_access_token`, 302);

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userRes.ok) return Response.redirect(`${errBase}?auth_error=userinfo_failed`, 302);

  const gUser = (await userRes.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
  if (!gUser.sub || !gUser.email || !gUser.email_verified) {
    return Response.redirect(`${errBase}?auth_error=unverified_email`, 302);
  }

  const email = gUser.email.trim().toLowerCase();
  const nowIso = new Date().toISOString();

  // Preserve production Master Admin rule: if logging into Admin Panel and no first_admin_email exists yet, lock it!
  let isAdmin = await isAuthorizedAdminEmail(env, email);
  if (mode === 'admin' && !isAdmin) {
    const firstRow = await env.digital
      .prepare("SELECT value FROM platform_settings WHERE key = 'first_admin_email' LIMIT 1")
      .first<{ value: string }>();
    if (!firstRow?.value) {
      await env.digital
        .prepare("INSERT OR REPLACE INTO platform_settings (key, value, updated_at) VALUES ('first_admin_email', ?, ?)")
        .bind(email, nowIso)
        .run();
      isAdmin = true;
    } else {
      return Response.redirect(`${adminOrigin}/?auth_error=not_admin`, 302);
    }
  }

  let user = await env.digital.prepare('SELECT * FROM users WHERE email = ? LIMIT 1').bind(email).first<UserRow>();
  if (!user) {
    const uid = crypto.randomUUID();
    await env.digital
      .prepare(
        `INSERT INTO users (id, google_sub, email, role, legal_full_name, legal_accepted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(uid, gUser.sub, email, isAdmin ? 'admin' : 'client', gUser.name || null, isAdmin ? 1 : 0, nowIso, nowIso)
      .run();
    user = await env.digital.prepare('SELECT * FROM users WHERE id = ?').bind(uid).first<UserRow>();
  } else {
    const updates = ['updated_at = ?'];
    const binds: unknown[] = [nowIso];
    if (!user.google_sub) {
      updates.push('google_sub = ?');
      binds.push(gUser.sub);
    }
    if (isAdmin && user.role !== 'admin') {
      updates.push("role = 'admin'", 'legal_accepted = 1');
    }
    binds.push(user.id);
    await env.digital.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).bind(...binds).run();
    user = await env.digital.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first<UserRow>();
  }

  if (!user) return Response.redirect(`${errBase}?auth_error=user_creation_failed`, 302);

  // Create shared persistent 90-day SSO session across .waltermediastudio.com
  const rawBytes = new Uint8Array(32);
  crypto.getRandomValues(rawBytes);
  const rawToken = Array.from(rawBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

  await env.digital
    .prepare('INSERT INTO sessions (token_hash, user_id, email, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(tokenHash, user.id, user.email, user.role, expiresAt, nowIso)
    .run();

  const signSecret = env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET || 'wms-sso-secret';
  const payloadB64 = b64uEncode(
    JSON.stringify({
      sid: rawToken,
      uid: user.id,
      email: user.email,
      role: user.role,
      exp: Math.floor(Date.parse(expiresAt) / 1000),
    })
  );
  const cookieSig = await hmacSha256Hex(signSecret, payloadB64);
  const cookieVal = `${payloadB64}.${cookieSig}`;

  const dest =
    mode === 'admin'
      ? `${adminOrigin}/`
      : mode === 'pagina_web'
        ? `${clientOrigin}/paginaweb/panel`
        : `${clientOrigin}/panel`;

  const headers = new Headers();
  headers.set('Location', dest);
  headers.append('Set-Cookie', buildSsoCookie(SESSION_COOKIE_NAME, cookieVal, SESSION_TTL_SECONDS, request.url, env, true));
  headers.append('Set-Cookie', buildSsoCookie(OAUTH_STATE_COOKIE, '', 0, request.url, env, false));
  headers.set('Cache-Control', 'no-store');
  return new Response(null, { status: 302, headers });
}

export async function getSessionUser(request: Request, env: Env): Promise<UserRow | null> {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || !token.includes('.')) return null;

  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;

  const signSecret = env.SESSION_SECRET || env.GOOGLE_CLIENT_SECRET || 'wms-sso-secret';
  const expectedSig = await hmacSha256Hex(signSecret, payloadB64);
  if (!timingSafeEqualHex(expectedSig, sig)) return null;

  const decoded = b64uDecode(payloadB64);
  if (!decoded) return null;
  let parsed: { sid?: string; uid?: string; exp?: number };
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (!parsed.sid || !parsed.exp || parsed.exp * 1000 < Date.now()) return null;

  const tokenHash = await sha256Hex(parsed.sid);
  const nowIso = new Date().toISOString();
  const sess = await env.digital
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1')
    .bind(tokenHash, nowIso)
    .first<{ user_id: string; expires_at: string }>();
  if (!sess) return null;

  const user = await env.digital.prepare('SELECT * FROM users WHERE id = ? LIMIT 1').bind(sess.user_id).first<UserRow>();
  if (!user) return null;

  // Ensure legal_accepted recognizes both new column and legacy registration_completed
  if (!user.legal_accepted && user.registration_completed) {
    user.legal_accepted = 1;
  }
  return user;
}

export async function logoutSession(request: Request, env: Env): Promise<Response> {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (token && token.includes('.')) {
    const decoded = b64uDecode(token.split('.')[0]);
    if (decoded) {
      try {
        const parsed = JSON.parse(decoded) as { sid?: string };
        if (parsed.sid) {
          await env.digital.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(parsed.sid)).run();
        }
      } catch {
        // ignore
      }
    }
  }
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  headers.append('Set-Cookie', buildSsoCookie(SESSION_COOKIE_NAME, '', 0, request.url, env, true));
  headers.append('Set-Cookie', buildSsoCookie(SESSION_COOKIE_NAME, '', 0, request.url, env, false));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
