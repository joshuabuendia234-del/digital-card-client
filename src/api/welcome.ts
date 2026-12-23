import type { Modality } from "../types";
import { getAuthenticatedClient, getPendingGoogleIdentity } from "../lib/auth";
import { generatePayPalEmailLink, getGatewayConfig, getPlatformPrices } from "../lib/payments";
import { jsonResponse, sanitizePlainText } from "../lib/security";
import { nowIso, safeJsonParse } from "../lib/utils";

export async function handleWelcomeApi(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/welcome/config" && method === "GET") {
    const [prices, gateways, sessionUser, pendingGoogle] = await Promise.all([
      getPlatformPrices(env.digital),
      getGatewayConfig(env.digital),
      getAuthenticatedClient(request, env),
      getPendingGoogleIdentity(request, env),
    ]);

    const settingsRows = await env.digital
      .prepare(
        "SELECT key, value FROM platform_settings WHERE key IN ('official_logo_key','fallback_banner_key','platform_socials_json','legal_texts_json','faq_json','demos_json','default_courtesy_code')"
      )
      .all<{ key: string; value: string }>();
    const map: Record<string, string> = {};
    for (const r of settingsRows.results || []) map[r.key] = r.value;

    const adsRows = await env.digital
      .prepare(
        "SELECT slot_id, placement, target_url, image_r2_key, active, expires_at FROM ad_slots WHERE slot_id IN ('home_header','home_footer')"
      )
      .all<Record<string, unknown>>();

    const now = nowIso();
    const banners: Record<string, unknown> = {};
    for (const slot of adsRows.results || []) {
      const isLive = Number(slot.active) === 1 && (!slot.expires_at || String(slot.expires_at) > now) && Boolean(slot.image_r2_key);
      banners[String(slot.slot_id)] = isLive
        ? { active: true, image_url: `/media/${encodeURIComponent(String(slot.image_r2_key))}`, target_url: slot.target_url }
        : {
            active: false,
            image_url: map.fallback_banner_key ? `/media/${encodeURIComponent(map.fallback_banner_key)}` : null,
            target_url: env.CLIENT_BASE_URL,
          };
    }

    const socials = safeJsonParse<Record<string, string>>(map.platform_socials_json, {});
    const waActive = Boolean(socials.whatsapp && String(socials.whatsapp).replace(/\D/g, "").length >= 7);

    // Visibilidad condicional estricta: solo reportar activas las pasarelas configuradas y habilitadas en Admin
    const activeMethods = {
      whatsapp: waActive,
      paypal: Boolean(gateways.paypal_active && gateways.paypal_me_handle),
      mercadopago: Boolean(gateways.mercadopago_enabled && gateways.mercadopago_link),
      stripe: Boolean(gateways.stripe_enabled && gateways.stripe_link),
    };

    return jsonResponse({
      authenticated: Boolean(sessionUser),
      user: sessionUser,
      pending_google: pendingGoogle ? { email: pendingGoogle.email, name: pendingGoogle.name } : null,
      official_logo_url: map.official_logo_key ? `/media/${encodeURIComponent(map.official_logo_key)}` : null,
      public_site_url: env.PUBLIC_SITE_URL,
      campaigns_sso_url: env.RED_CAMPAIGNS_URL,
      default_courtesy_code: map.default_courtesy_code || "CORTESIA-2X1-MES",
      prices,
      gateways,
      active_methods: activeMethods,
      socials,
      legal_texts: safeJsonParse(map.legal_texts_json, {}),
      faq: safeJsonParse(map.faq_json, []),
      demos: safeJsonParse(map.demos_json, []),
      banners,
    });
  }

  // Verificar código de invitación de cortesía / prueba gratuita de 40 días
  const cortCheck = path.match(/^\/api\/welcome\/courtesy\/([^/]+)$/);
  if (cortCheck && method === "GET") {
    const code = sanitizePlainText(cortCheck[1], 64);
    const inv = await env.digital
      .prepare("SELECT code, label, days_valid, status, max_uses, uses_count FROM courtesy_invites WHERE code = ?")
      .bind(code)
      .first<Record<string, unknown>>();
    if (!inv || inv.status !== "active") {
      return jsonResponse({ error: "Invitación de prueba gratuita no válida o inactiva." }, 404);
    }
    return jsonResponse({ invite: { ...inv, days_valid: Number(inv.days_valid || 40) } });
  }

  // Enlace PayPal — requiere las 4 casillas legales marcadas y PayPal activo
  if (path === "/api/welcome/paypal-link" && method === "POST") {
    const body = (await request.json()) as {
      modality: Modality;
      email: string;
      legal?: Record<string, boolean>;
    };
    const l = body.legal || {};
    if (!l.terms_service || !l.retention_backup || !l.privacy_lfpdppp || !l.lawful_use_disclaimer) {
      return jsonResponse(
        { error: "Debes marcar obligatoriamente las 4 casillas legales antes de generar cualquier enlace de pago." },
        400
      );
    }
    const email = sanitizePlainText(body.email, 160).toLowerCase();
    if (!email || !email.includes("@")) {
      return jsonResponse({ error: "Ingresa un correo electrónico válido para recibir el enlace de cobro PayPal." }, 400);
    }
    const result = await generatePayPalEmailLink(env, body.modality || "virtual", email);
    return jsonResponse({ ok: true, ...result });
  }

  return jsonResponse({ error: "Endpoint de bienvenida no encontrado." }, 404);
}
