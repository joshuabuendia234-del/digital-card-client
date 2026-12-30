export const SECURITY_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://accounts.google.com; frame-src 'self' https://accounts.google.com https://www.youtube.com https://www.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com https://www.facebook.com; img-src 'self' data: blob: https:; connect-src 'self' https://oauth2.googleapis.com https://www.googleapis.com; style-src 'self' 'unsafe-inline';",
};

export function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

export function htmlResponse(html: string, status = 200, cacheControl = 'no-store'): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      ...SECURITY_HEADERS,
    },
  });
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeExternalUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0'
  );
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeVisitorHash(request: Request, scope: string, deviceHint = ''): Promise<string> {
  const ip = getClientIp(request);
  const ua = request.headers.get('User-Agent') || 'unknown-ua';
  const lang = request.headers.get('Accept-Language') || 'unknown-lang';
  const chUa = request.headers.get('Sec-CH-UA') || '';
  const chPlatform = request.headers.get('Sec-CH-UA-Platform') || '';
  return sha256Hex(`${scope}|${ip}|${ua}|${lang}|${chUa}|${chPlatform}|${deviceHint.slice(0, 64)}`);
}

export interface ValidatedImage {
  mime: 'image/webp' | 'image/jpeg' | 'image/png';
  ext: 'webp' | 'jpg' | 'png';
  bytes: Uint8Array;
}

// Strict < 1 MB limit after client-side Canvas compression (max 1200x1200 px)
const MAX_UPLOAD_BYTES = 1024 * 1024;

export function validateUploadedImage(
  buffer: ArrayBuffer,
  declaredMime: string
): { ok: true; data: ValidatedImage } | { ok: false; error: string } {
  const lowerMime = (declaredMime || '').toLowerCase().trim();
  if (lowerMime.startsWith('video/') || lowerMime === 'application/pdf' || lowerMime.includes('pdf')) {
    return {
      ok: false,
      error: 'No se permiten archivos de video directos ni PDF. Los videos se agregan mediante enlaces externos oficiales.',
    };
  }
  if (lowerMime === 'image/svg+xml') {
    return { ok: false, error: 'Por seguridad anti-XSS solo se admiten imágenes comprimidas WebP, JPEG o PNG.' };
  }
  if (buffer.byteLength === 0) return { ok: false, error: 'El archivo está vacío.' };
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    return { ok: false, error: 'La imagen comprimida supera el límite máximo permitido de 1 MB.' };
  }

  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12) return { ok: false, error: 'Archivo de imagen inválido.' };

  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return { ok: false, error: 'No se permiten archivos PDF en R2.' };
  }
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return { ok: false, error: 'No se permiten archivos de video directos.' };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { ok: false, error: 'No se permiten archivos de video WebM/MKV.' };
  }

  const isWebp =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;

  if (isWebp) return { ok: true, data: { mime: 'image/webp', ext: 'webp', bytes } };
  if (isJpeg) return { ok: true, data: { mime: 'image/jpeg', ext: 'jpg', bytes } };
  if (isPng) return { ok: true, data: { mime: 'image/png', ext: 'png', bytes } };

  return { ok: false, error: 'Formato inválido. Usa una imagen WebP, JPEG o PNG (< 1 MB).' };
}
