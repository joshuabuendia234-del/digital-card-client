// Generado/sincronizado con wrangler.jsonc — ejecutar `npm run types` tras cambiar bindings.
interface Env {
  digital: D1Database;
  card: R2Bucket;
  ASSETS: Fetcher;
  CLIENT_BASE_URL: string;
  PUBLIC_SITE_URL: string;
  RED_CAMPAIGNS_URL: string;
  SSO_COOKIE_DOMAIN: string;
  DEFAULT_TIMEZONE: string;
  LEGAL_VERSION: string;
  // Secretos de Cloudflare (configurar exclusivamente con `wrangler secret put`)
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  RESEND_API_KEY?: string;
  MERCADOPAGO_ACCESS_TOKEN?: string;
  STRIPE_SECRET_KEY?: string;
}
