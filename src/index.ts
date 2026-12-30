import type { Env } from './types';
import { getClientOrigin, getPublicSiteOrigin, getSessionUser, handleGoogleOAuthCallback, logoutSession, startGoogleOAuth } from './lib/auth';
import { ensureBootstrapped } from './lib/bootstrap';
import { jsonResponse, SECURITY_HEADERS, withSecurityHeaders } from './lib/security';
import { handlePublicConfig, handleServeR2Media } from './api/config';
import {
  handleAcceptLegal,
  handleAddVideoUrl,
  handleClientSoftDelete,
  handleCreateProfile,
  handleDeleteLogo,
  handleDeleteMediaItem,
  handleGetMe,
  handleRedeemNip,
  handleUpdateProfile,
  handleUploadPhoto,
} from './api/client';
import { handleMercadoPagoWebhook, handlePayPalWebhook, handleStripeWebhook } from './api/webhooks';

async function serveAsset(request: Request, env: Env, assetPath: string): Promise<Response> {
  if (!env.ASSETS) return new Response('Static assets binding not available.', { status: 404, headers: SECURITY_HEADERS });
  const url = new URL(request.url);
  url.pathname = assetPath;
  const res = await env.ASSETS.fetch(new Request(url.toString(), { method: 'GET' }));
  return withSecurityHeaders(res);
}

function buildPwaManifest(product: 'digital_card' | 'pagina_web'): Response {
  const isWeb = product === 'pagina_web';
  return new Response(
    JSON.stringify({
      name: isWeb ? 'Página Web Express — Walter Media Studio' : 'Digital Card — Walter Media Studio',
      short_name: isWeb ? 'Web Express' : 'Digital Card',
      start_url: isWeb ? '/paginaweb/panel' : '/panel',
      scope: '/',
      display: 'standalone',
      background_color: '#000000',
      theme_color: '#000000',
      icons: [
        { src: '/icon-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any maskable' },
        { src: '/icon-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } }
  );
}

function buildAdaptiveIconSvg(size: number): Response {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#b8860b"/><stop offset="50%" stop-color="#fcf6ba"/><stop offset="100%" stop-color="#aa771c"/></linearGradient></defs>
  <rect width="512" height="512" rx="96" fill="#000000"/>
  <rect x="28" y="28" width="456" height="456" rx="76" fill="none" stroke="url(#g)" stroke-width="14"/>
  <text x="256" y="295" font-family="Georgia, serif" font-size="180" font-weight="900" text-anchor="middle" fill="url(#g)">DC</text>
</svg>`;
  return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const rawPath = url.pathname.replace(/\/+$/, '') || '/';
    const pathname = rawPath.toLowerCase();
    const method = request.method.toUpperCase();
    const isRead = method === 'GET' || method === 'HEAD';

    try {
      if ((pathname.startsWith('/css/') || pathname.startsWith('/js/') || pathname === '/favicon.ico') && isRead) {
        return serveAsset(request, env, rawPath);
      }
      if (pathname === '/manifest-digitalcard.webmanifest' && isRead) return buildPwaManifest('digital_card');
      if (pathname === '/manifest-paginaweb.webmanifest' && isRead) return buildPwaManifest('pagina_web');
      if (pathname === '/icon-192.svg' && isRead) return buildAdaptiveIconSvg(192);
      if (pathname === '/icon-512.svg' && isRead) return buildAdaptiveIconSvg(512);
      if (pathname === '/health' && isRead) return jsonResponse({ ok: true, service: 'digital-card-client' });

      if (pathname.startsWith('/media/') && isRead) {
        return handleServeR2Media(rawPath.slice('/media/'.length), env);
      }

      // Promo share card redirect if opened on client domain
      if ((pathname === '/compartir' || pathname === '/compartir.html') && isRead) {
        return Response.redirect(`${getPublicSiteOrigin(request, env)}/compartir`, 302);
      }

      // Google OAuth 2.0 (preserving existing /auth/google/callback for Digital Card + adding /auth/google/paginaweb/callback)
      if (pathname === '/auth/google' && isRead) return startGoogleOAuth(request, env, 'digital_card');
      if (pathname === '/auth/google/callback' && isRead) {
        await ensureBootstrapped(env);
        return handleGoogleOAuthCallback(request, env, 'digital_card');
      }
      if (pathname === '/auth/google/paginaweb' && isRead) return startGoogleOAuth(request, env, 'pagina_web');
      if (pathname === '/auth/google/paginaweb/callback' && isRead) {
        await ensureBootstrapped(env);
        return handleGoogleOAuthCallback(request, env, 'pagina_web');
      }
      if (pathname === '/api/auth/logout' && method === 'POST') return logoutSession(request, env);

      // Clean Landings with Mandatory Persistent Session Auto-Redirect
      if ((pathname === '/' || pathname === '/index.html' || pathname === '/digitalcard') && isRead) {
        await ensureBootstrapped(env);
        const user = await getSessionUser(request, env);
        if (user) return Response.redirect(`${getClientOrigin(request, env)}/panel`, 302);
        return serveAsset(request, env, '/index.html');
      }
      if ((pathname === '/paginaweb' || pathname === '/paginaweb.html') && isRead) {
        await ensureBootstrapped(env);
        const user = await getSessionUser(request, env);
        if (user) return Response.redirect(`${getClientOrigin(request, env)}/paginaweb/panel`, 302);
        return serveAsset(request, env, '/paginaweb.html');
      }

      // Separate Private Product Panels
      if ((pathname === '/panel' || pathname === '/panel.html' || pathname === '/digitalcard/panel') && isRead) return serveAsset(request, env, '/panel.html');
      if ((pathname === '/paginaweb/panel' || pathname === '/paginaweb-panel.html') && isRead) return serveAsset(request, env, '/paginaweb-panel.html');

      // Payment Webhooks (Stripe, Mercado Pago, PayPal — strictly idempotent)
      if (pathname === '/api/webhooks/stripe' && method === 'POST') return handleStripeWebhook(request, env);
      if (pathname === '/api/webhooks/mercadopago' && method === 'POST') return handleMercadoPagoWebhook(request, env);
      if (pathname === '/api/webhooks/paypal' && method === 'POST') return handlePayPalWebhook(request, env);

      // Config & Client Panel APIs
      if (pathname === '/api/public/config' && method === 'GET') return handlePublicConfig(request, env);
      if (pathname === '/api/me' && method === 'GET') return handleGetMe(request, env);
      if (pathname === '/api/client/accept-legal' && method === 'POST') return handleAcceptLegal(request, env);
      if (pathname === '/api/client/profile/create' && method === 'POST') return handleCreateProfile(request, env);

      const pUpd = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)$/);
      if (pUpd && method === 'PUT') return handleUpdateProfile(pUpd[1], request, env);
      const pPhoto = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)\/media\/photo$/);
      if (pPhoto && method === 'POST') return handleUploadPhoto(pPhoto[1], request, env);
      const pLogo = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)\/logo$/);
      if (pLogo && method === 'DELETE') return handleDeleteLogo(pLogo[1], request, env);
      const pVid = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)\/video$/);
      if (pVid && method === 'POST') return handleAddVideoUrl(pVid[1], request, env);
      const pDelMedia = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)\/media\/([a-z]+)\/([a-zA-Z0-9-]+)$/);
      if (pDelMedia && method === 'DELETE') return handleDeleteMediaItem(pDelMedia[1], pDelMedia[2], pDelMedia[3], request, env);
      const pNip = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)\/nip$/);
      if (pNip && method === 'POST') return handleRedeemNip(pNip[1], request, env);
      const pSoft = pathname.match(/^\/api\/client\/profile\/([a-zA-Z0-9-]+)\/soft-delete$/);
      if (pSoft && method === 'POST') return handleClientSoftDelete(pSoft[1], request, env);

      // If someone accidentally opens a public client link (e.g. /payasito.com or /www.payasito.com) on the client subdomain, redirect cleanly to public site!
      if (isRead && /^\/(www\.)?[a-z0-9-]+\.com$/.test(pathname)) {
        return Response.redirect(`${getPublicSiteOrigin(request, env)}${pathname}`, 302);
      }

      return jsonResponse({ error: 'Ruta no encontrada.' }, 404);
    } catch (err) {
      console.error('Client Worker error:', err);
      return jsonResponse({ error: 'Error interno.' }, 500);
    }
  },
};
