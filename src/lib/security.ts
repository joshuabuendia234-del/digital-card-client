export const CSP_HEADER_VALUE =
  "default-src 'self'; script-src 'self' https://accounts.google.com; frame-src 'self' https://accounts.google.com https://www.youtube.com https://www.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com https://www.facebook.com; img-src 'self' data: https:; connect-src 'self' https://oauth2.googleapis.com https://www.googleapis.com; style-src 'self' 'unsafe-inline';";

export function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", CSP_HEADER_VALUE);
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return applySecurityHeaders(new Response(JSON.stringify(data), { status, headers }));
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export async function hmacSign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return base64UrlEncode(new Uint8Array(sig));
}

export async function hmacVerify(payload: string, signature: string, secret: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const sigBytes = base64UrlDecode(signature);
  if (!sigBytes) return false;
  return crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(payload));
}

export function randomToken(bytesLength = 24): string {
  const buf = new Uint8Array(bytesLength);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

export function generateServiceReviewNip(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
  return `SRV-${out}`;
}

export function sanitizePlainText(input: unknown, maxLength = 2000): string {
  if (typeof input !== "string") return "";
  return input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, maxLength);
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Valida exclusivamente URLs oficiales de Google Maps (sin mapas incrustados ni llaves API)
 */
export function isValidGoogleMapsUrl(raw: string): boolean {
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "maps.app.goo.gl") return true;
    if ((host === "www.google.com" || host === "google.com") && parsed.pathname.startsWith("/maps")) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Valida y transforma exclusivamente URLs oficiales de video externo permitidas por CSP:
 * youtube.com, youtu.be, tiktok.com, instagram.com, facebook.com
 */
export function normalizeAllowedVideoEmbed(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");

    if (host === "youtu.be") {
      const id = url.pathname.replace(/^\/+/, "").split("/")[0];
      if (!/^[a-zA-Z0-9_-]{6,20}$/.test(id)) return null;
      return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      let id = url.searchParams.get("v") || "";
      if (!id && url.pathname.startsWith("/shorts/")) id = url.pathname.split("/")[2] || "";
      if (!id && url.pathname.startsWith("/embed/")) id = url.pathname.split("/")[2] || "";
      if (!/^[a-zA-Z0-9_-]{6,20}$/.test(id)) return null;
      return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    if (host === "tiktok.com" || host === "m.tiktok.com") {
      const match = url.pathname.match(/\/video\/(\d+)/);
      if (match) return `https://www.tiktok.com/embed/v2/${match[1]}`;
      return null;
    }
    if (host === "instagram.com") {
      const match = url.pathname.match(/^\/(p|reel|tv)\/([a-zA-Z0-9_-]+)/);
      if (match) return `https://www.instagram.com/${match[1]}/${match[2]}/embed`;
      return null;
    }
    if (host === "facebook.com" || host === "m.facebook.com" || host === "fb.watch") {
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url.toString())}&show_text=false`;
    }
    return null;
  } catch {
    return null;
  }
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "0.0.0.0"
  );
}

export async function computeDeviceHash(request: Request): Promise<string> {
  const ip = getClientIp(request);
  const ua = request.headers.get("User-Agent") || "unknown";
  const lang = request.headers.get("Accept-Language") || "";
  return sha256Hex(`${ip}|${ua}|${lang}`);
}
