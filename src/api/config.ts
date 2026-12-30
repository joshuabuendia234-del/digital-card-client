import type { Env } from '../types';
import { getPublicSiteOrigin } from '../lib/auth';
import { getConfigGlobal } from '../lib/bootstrap';
import { jsonResponse } from '../lib/security';

export async function handlePublicConfig(request: Request, env: Env): Promise<Response> {
  const config = await getConfigGlobal(env);
  return jsonResponse({
    publicSiteUrl: getPublicSiteOrigin(request, env),
    oauthDigitalCardConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    oauthPaginaWebConfigured: Boolean(
      (env.GOOGLE_CLIENT_ID_PAGINAWEB && env.GOOGLE_CLIENT_SECRET_PAGINAWEB) ||
        (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
    ),
    legalVersion: config.legal_version,
  });
}

export async function handleServeR2Media(key: string, env: Env): Promise<Response> {
  const cleanKey = decodeURIComponent(key).replace(/^\/+/, '');
  if (
    !cleanKey ||
    cleanKey.includes('..') ||
    cleanKey.startsWith('backups/') ||
    cleanKey.startsWith('respaldos/') ||
    cleanKey.endsWith('.keep')
  ) {
    return new Response('Forbidden', { status: 403 });
  }
  const obj = await env.card.get(cleanKey);
  if (!obj) return new Response('Not Found', { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(obj.body, { status: 200, headers });
}
