import type { ClientSessionUser, Modality } from "../types";
import {
  clearPendingCookieHeader,
  createSessionCookieForUser,
  getPendingGoogleIdentity,
} from "../lib/auth";
import { generateQrSvg } from "../lib/qr";
import {
  applySecurityHeaders,
  computeDeviceHash,
  generateServiceReviewNip,
  getClientIp,
  isValidGoogleMapsUrl,
  isValidHttpUrl,
  jsonResponse,
  normalizeAllowedVideoEmbed,
  sanitizePlainText,
  sha256Hex,
} from "../lib/security";
import { addDaysIso, daysRemaining, generateUniqueSlug, logStructured, normalizeDigits, nowIso, safeJsonParse } from "../lib/utils";

const MAX_IMAGE_BYTES = 1048576; // Estricto < 1 MB
const ALLOWED_IMAGE_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
const ALLOWED_THEMES = new Set(["corporativo", "minimalista", "creativo", "ejecutivo", "industrial"]);
const ALLOWED_CATEGORIES = new Set(["Artístico y Eventos", "Profesionistas y Oficios", "Otro"]);

interface LegalChecks {
  terms_service: boolean;
  retention_backup: boolean;
  privacy_lfpdppp: boolean;
  lawful_use_disclaimer: boolean;
}

function assertAllFourLegalChecks(legal?: Partial<LegalChecks>): string | null {
  if (
    !legal ||
    !legal.terms_service ||
    !legal.retention_backup ||
    !legal.privacy_lfpdppp ||
    !legal.lawful_use_disclaimer
  ) {
    return "Es obligatorio marcar las 4 casillas legales (Términos, Retención/Respaldo, Aviso de Privacidad LFPDPPP y Uso Lícito / Deslinde Total) antes de continuar.";
  }
  return null;
}

async function checkAntiAbuse(
  env: Env,
  email: string,
  phoneE164: string,
  deviceHash: string,
  checkCourtesyClaims: boolean
): Promise<string | null> {
  const now = nowIso();
  const [emailHash, phoneHash] = await Promise.all([sha256Hex(email.toLowerCase()), sha256Hex(phoneE164)]);

  const blocked = await env.digital
    .prepare(
      "SELECT hash_type FROM deleted_blocks_120d WHERE hash_value IN (?, ?, ?) AND blocked_until > ?"
    )
    .bind(emailHash, phoneHash, deviceHash, now)
    .first<{ hash_type: string }>();

  if (blocked) {
    return "No es posible completar el registro: existe un bloqueo legal vigente de 120 días (LFPDPPP) asociado a estos datos o dispositivo.";
  }

  if (checkCourtesyClaims) {
    const prior = await env.digital
      .prepare(
        "SELECT id FROM courtesy_claims WHERE email = ? OR phone_e164 = ? OR device_hash = ? LIMIT 1"
      )
      .bind(email.toLowerCase(), phoneE164, deviceHash)
      .first<{ id: string }>();
    if (prior) {
      return "Este correo Gmail, número telefónico o dispositivo ya utilizó anteriormente una cortesía gratuita o promoción única.";
    }
  }
  return null;
}

async function recordLegalAcceptance(
  env: Env,
  request: Request,
  userId: string,
  email: string,
  modality: string,
  deviceHash: string
): Promise<void> {
  const ipHash = await sha256Hex(getClientIp(request));
  await env.digital
    .prepare(
      `INSERT INTO legal_acceptances (id, user_id, email, modality, ip_hash, device_hash, accepted_at, legal_version, check_terms_service, check_retention_backup, check_privacy_lfpdppp, check_lawful_use_disclaimer, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, ?)`
    )
    .bind(
      crypto.randomUUID(),
      userId,
      email.toLowerCase(),
      modality,
      ipHash,
      deviceHash,
      nowIso(),
      env.LEGAL_VERSION || "2026.2-LFPDPPP-UNIFIED",
      sanitizePlainText(request.headers.get("User-Agent") || "", 240)
    )
    .run();
}

/**
 * Endpoints públicos de activación (requieren Google OAuth pendiente o sesión + 4 casillas legales):
 * 1) POST /api/client/register (Registro regular con NIP válido)
 * 2) POST /api/client/activate-courtesy (Flujo unificado de cortesía 1 mes 2x1 sin NIP)
 * 3) POST /api/client/claim-keychain (Activación directa de Llavero NFC pregrabado sin NIP inicial)
 */
export async function handleRegistrationFlows(
  request: Request,
  env: Env,
  sessionUser: ClientSessionUser | null,
  url: URL
): Promise<Response> {
  const path = url.pathname;
  const reqUrl = new URL(request.url);
  const pending = await getPendingGoogleIdentity(request, env);

  const identity = sessionUser
    ? { sub: sessionUser.google_sub || "", email: sessionUser.email, existingUserId: sessionUser.id }
    : pending
    ? { sub: pending.sub, email: pending.email, existingUserId: null }
    : null;

  if (!identity) {
    return jsonResponse(
      { error: "Primero debes autenticar tu cuenta de Gmail con Google OAuth 2.0." },
      401
    );
  }

  const deviceHash = await computeDeviceHash(request);
  const now = nowIso();

  // 1) REGISTRO REGULAR CON NIP
  if (path === "/api/client/register" && request.method === "POST") {
    const body = (await request.json()) as {
      legal_full_name: string;
      public_alias?: string;
      phone_country_code?: string;
      phone_number: string;
      modality: Modality;
      nip_code: string;
      legal: Partial<LegalChecks>;
    };

    const legalErr = assertAllFourLegalChecks(body.legal);
    if (legalErr) return jsonResponse({ error: legalErr }, 400);

    const legalName = sanitizePlainText(body.legal_full_name, 160);
    const alias = sanitizePlainText(body.public_alias, 160);
    const cc = normalizeDigits(body.phone_country_code || "52", 4) || "52";
    const phone = normalizeDigits(body.phone_number, 15);
    const nipCode = sanitizePlainText(body.nip_code, 40).toUpperCase();

    if (!legalName || phone.length < 7 || !nipCode) {
      return jsonResponse({ error: "Nombre legal completo, teléfono E.164 y NIP de activación son obligatorios." }, 400);
    }

    const abuseErr = await checkAntiAbuse(env, identity.email, `+${cc}${phone}`, deviceHash, false);
    if (abuseErr) return jsonResponse({ error: abuseErr }, 403);

    const nip = await env.digital
      .prepare("SELECT * FROM nips WHERE code = ? AND status = 'available'")
      .bind(nipCode)
      .first<{ code: string; modality: Modality; days_granted: number }>();

    if (!nip) {
      return jsonResponse({ error: "El NIP ingresado no existe, ya fue usado o fue revocado." }, 400);
    }

    const modality = nip.modality;
    const days = nip.days_granted || 365;
    let userId = identity.existingUserId || crypto.randomUUID();

    if (!identity.existingUserId) {
      await env.digital
        .prepare(
          `INSERT INTO users (id, google_sub, email, role, legal_full_name, phone_country_code, phone_number, account_plan, is_courtesy, registration_completed, status, device_hash, created_at, updated_at)
           VALUES (?, ?, ?, 'client', ?, ?, ?, ?, 0, 1, 'active', ?, ?, ?)`
        )
        .bind(userId, identity.sub, identity.email, legalName, cc, phone, modality, deviceHash, now, now)
        .run();
    } else {
      await env.digital
        .prepare(
          "UPDATE users SET legal_full_name = ?, phone_country_code = ?, phone_number = ?, account_plan = ?, registration_completed = 1, status = 'active', updated_at = ? WHERE id = ?"
        )
        .bind(legalName, cc, phone, modality, now, userId)
        .run();
    }

    await recordLegalAcceptance(env, request, userId, identity.email, modality, deviceHash);

    // Consumir NIP
    await env.digital
      .prepare("UPDATE nips SET status = 'used', used_by_user_id = ?, used_by_email = ?, used_at = ? WHERE code = ?")
      .bind(userId, identity.email, now, nip.code)
      .run();

    const baseName = alias || legalName;
    const createProfile = async (
      pType: "virtual" | "nfc" | "web",
      expIso: string,
      bundleId: string | null,
      synced: number
    ) => {
      const pid = crypto.randomUUID();
      const slug = await generateUniqueSlug(env.digital, pType === "web" ? `${baseName}-web` : baseName);
      await env.digital
        .prepare(
          `INSERT INTO profiles (id, user_id, profile_type, bundle_group_id, slug, theme, status, public_alias, phone_country_code, phone_number, whatsapp_country_code, whatsapp_number, synced_from_web, is_courtesy, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'corporativo', 'active', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .bind(pid, userId, pType, bundleId, slug, alias || null, cc, phone, cc, phone, synced, expIso, now, now)
        .run();
      await env.digital.prepare("INSERT OR IGNORE INTO profile_metrics (profile_id, updated_at) VALUES (?, ?)").bind(pid, now).run();
    };

    if (modality === "bundle_2x1_virtual" || modality === "bundle_2x1_nfc") {
      const bundleId = crypto.randomUUID();
      const cardType = modality === "bundle_2x1_nfc" ? "nfc" : "virtual";
      const expWeb = addDaysIso(now, days);
      const expCard = addDaysIso(now, days + 30); // 365 + 30 días de regalo adicionales
      await createProfile("web", expWeb, bundleId, 0);
      await createProfile(cardType, expCard, bundleId, 1);

      const cardCol = cardType === "nfc" ? "vencimiento_nfc" : "vencimiento_tarjeta";
      await env.digital
        .prepare(`UPDATE users SET vencimiento_web = ?, ${cardCol} = ?, updated_at = ? WHERE id = ?`)
        .bind(expWeb, expCard, now, userId)
        .run();
    } else {
      const pType: "virtual" | "nfc" | "web" =
        modality === "web" ? "web" : modality === "nfc" ? "nfc" : "virtual";
      const exp = addDaysIso(now, days);
      await createProfile(pType, exp, null, 0);
      const col = pType === "web" ? "vencimiento_web" : pType === "nfc" ? "vencimiento_nfc" : "vencimiento_tarjeta";
      await env.digital.prepare(`UPDATE users SET ${col} = ?, updated_at = ? WHERE id = ?`).bind(exp, now, userId).run();
    }

    const ssoCookie = await createSessionCookieForUser(reqUrl, env, { id: userId, email: identity.email, role: "client" });
    const headers = new Headers();
    headers.append("Set-Cookie", ssoCookie);
    headers.append("Set-Cookie", clearPendingCookieHeader(reqUrl, env));
    return jsonResponse({ ok: true, redirect: "/panel" }, 200, headers);
  }

  // 2) FLUJO UNIFICADO DE CORTESÍA GRATUITA 1 MES (PAQUETE 2x1 SIN NIP)
  if (path === "/api/client/activate-courtesy" && request.method === "POST") {
    const body = (await request.json()) as {
      invite_code: string;
      legal_full_name: string;
      public_alias?: string;
      phone_country_code?: string;
      phone_number: string;
      legal: Partial<LegalChecks>;
    };

    const legalErr = assertAllFourLegalChecks(body.legal);
    if (legalErr) return jsonResponse({ error: legalErr }, 400);

    const code = sanitizePlainText(body.invite_code, 60);
    const legalName = sanitizePlainText(body.legal_full_name, 160);
    const alias = sanitizePlainText(body.public_alias, 160);
    const cc = normalizeDigits(body.phone_country_code || "52", 4) || "52";
    const phone = normalizeDigits(body.phone_number, 15);
    if (!legalName || phone.length < 7) {
      return jsonResponse({ error: "Nombre legal completo y teléfono E.164 obligatorios." }, 400);
    }

    const inv = await env.digital
      .prepare("SELECT * FROM courtesy_invites WHERE code = ? AND status = 'active'")
      .bind(code)
      .first<{ code: string; days_valid: number; max_uses: number | null; uses_count: number }>();
    if (!inv || (inv.max_uses !== null && inv.uses_count >= inv.max_uses)) {
      return jsonResponse({ error: "El enlace de cortesía expiró o alcanzó su límite de usos." }, 400);
    }

    const phoneE164 = `+${cc}${phone}`;
    const abuseErr = await checkAntiAbuse(env, identity.email, phoneE164, deviceHash, true);
    if (abuseErr) return jsonResponse({ error: abuseErr }, 403);

    const userId = identity.existingUserId || crypto.randomUUID();
    const exp = addDaysIso(now, inv.days_valid || 30);

    if (!identity.existingUserId) {
      await env.digital
        .prepare(
          `INSERT INTO users (id, google_sub, email, role, legal_full_name, phone_country_code, phone_number, account_plan, is_courtesy, registration_completed, vencimiento_web, vencimiento_tarjeta, status, device_hash, created_at, updated_at)
           VALUES (?, ?, ?, 'client', ?, ?, ?, 'courtesy_2x1', 1, 1, ?, ?, 'active', ?, ?, ?)`
        )
        .bind(userId, identity.sub, identity.email, legalName, cc, phone, exp, exp, deviceHash, now, now)
        .run();
    } else {
      await env.digital
        .prepare(
          "UPDATE users SET legal_full_name = ?, phone_country_code = ?, phone_number = ?, account_plan = 'courtesy_2x1', is_courtesy = 1, registration_completed = 1, vencimiento_web = ?, vencimiento_tarjeta = ?, status = 'active', updated_at = ? WHERE id = ?"
        )
        .bind(legalName, cc, phone, exp, exp, now, userId)
        .run();
    }

    await recordLegalAcceptance(env, request, userId, identity.email, "courtesy_2x1", deviceHash);

    await env.digital
      .prepare(
        `INSERT INTO courtesy_claims (id, invite_code, claim_type, email, phone_e164, device_hash, user_id, created_at, expires_at)
         VALUES (?, ?, 'courtesy_2x1', ?, ?, ?, ?, ?, ?)`
      )
      .bind(crypto.randomUUID(), inv.code, identity.email, phoneE164, deviceHash, userId, now, exp)
      .run();

    await env.digital
      .prepare("UPDATE courtesy_invites SET uses_count = uses_count + 1 WHERE code = ?")
      .bind(inv.code)
      .run();

    const bundleId = crypto.randomUUID();
    const baseName = alias || legalName;
    const webSlug = await generateUniqueSlug(env.digital, `${baseName}-web`);
    const cardSlug = await generateUniqueSlug(env.digital, baseName);
    const webId = crypto.randomUUID();
    const cardId = crypto.randomUUID();

    await env.digital
      .prepare(
        `INSERT INTO profiles (id, user_id, profile_type, bundle_group_id, slug, theme, status, public_alias, phone_country_code, phone_number, whatsapp_country_code, whatsapp_number, synced_from_web, is_courtesy, expires_at, created_at, updated_at)
         VALUES (?, ?, 'web', ?, ?, 'corporativo', 'active', ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`
      )
      .bind(webId, userId, bundleId, webSlug, alias || null, cc, phone, cc, phone, exp, now, now)
      .run();

    await env.digital
      .prepare(
        `INSERT INTO profiles (id, user_id, profile_type, bundle_group_id, slug, theme, status, public_alias, phone_country_code, phone_number, whatsapp_country_code, whatsapp_number, synced_from_web, is_courtesy, expires_at, created_at, updated_at)
         VALUES (?, ?, 'virtual', ?, ?, 'corporativo', 'active', ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
      )
      .bind(cardId, userId, bundleId, cardSlug, alias || null, cc, phone, cc, phone, exp, now, now)
      .run();

    await env.digital.prepare("INSERT OR IGNORE INTO profile_metrics (profile_id, updated_at) VALUES (?, ?)").bind(webId, now).run();
    await env.digital.prepare("INSERT OR IGNORE INTO profile_metrics (profile_id, updated_at) VALUES (?, ?)").bind(cardId, now).run();

    const ssoCookie = await createSessionCookieForUser(reqUrl, env, { id: userId, email: identity.email, role: "client" });
    const headers = new Headers();
    headers.append("Set-Cookie", ssoCookie);
    headers.append("Set-Cookie", clearPendingCookieHeader(reqUrl, env));
    return jsonResponse({ ok: true, redirect: "/panel" }, 200, headers);
  }

  // 3) ACTIVACIÓN DE LLAVERO NFC PREGRABADO (Sin NIP inicial — reclama definitivamente solo al pulsar "Aceptar")
  if (path === "/api/client/claim-keychain" && request.method === "POST") {
    const body = (await request.json()) as {
      token: string;
      legal_full_name: string;
      public_alias?: string;
      profession_or_category?: string;
      phone_country_code?: string;
      phone_number: string;
      about_text?: string;
      address_text?: string;
      maps_url?: string;
      theme?: string;
      legal: Partial<LegalChecks>;
    };

    const legalErr = assertAllFourLegalChecks(body.legal);
    if (legalErr) return jsonResponse({ error: legalErr }, 400);

    const token = sanitizePlainText(body.token, 64);
    const legalName = sanitizePlainText(body.legal_full_name, 160);
    const alias = sanitizePlainText(body.public_alias, 160);
    const cc = normalizeDigits(body.phone_country_code || "52", 4) || "52";
    const phone = normalizeDigits(body.phone_number, 15);
    const mapsUrl = sanitizePlainText(body.maps_url || "", 400);

    if (!legalName || phone.length < 7) {
      return jsonResponse({ error: "Nombre legal completo y teléfono E.164 son obligatorios." }, 400);
    }
    if (mapsUrl && !isValidGoogleMapsUrl(mapsUrl)) {
      return jsonResponse({ error: "Solo se permiten enlaces oficiales de Google Maps (https://www.google.com/maps... o https://maps.app.goo.gl/...)." }, 400);
    }

    const kc = await env.digital
      .prepare("SELECT * FROM nfc_keychains WHERE token = ?")
      .bind(token)
      .first<{ token: string; status: string }>();

    if (!kc || kc.status !== "disponible") {
      return jsonResponse({ error: "Este Llavero NFC ya fue reclamado o no está disponible." }, 409);
    }

    const phoneE164 = `+${cc}${phone}`;
    const abuseErr = await checkAntiAbuse(env, identity.email, phoneE164, deviceHash, false);
    if (abuseErr) return jsonResponse({ error: abuseErr }, 403);

    const exp365 = addDaysIso(now, 365);
    const userId = identity.existingUserId || crypto.randomUUID();

    if (!identity.existingUserId) {
      await env.digital
        .prepare(
          `INSERT INTO users (id, google_sub, email, role, legal_full_name, phone_country_code, phone_number, account_plan, is_courtesy, registration_completed, vencimiento_llavero, status, device_hash, created_at, updated_at)
           VALUES (?, ?, ?, 'client', ?, ?, ?, 'llavero', 0, 1, ?, 'active', ?, ?, ?)`
        )
        .bind(userId, identity.sub, identity.email, legalName, cc, phone, exp365, deviceHash, now, now)
        .run();
    } else {
      await env.digital
        .prepare(
          "UPDATE users SET legal_full_name = COALESCE(legal_full_name, ?), phone_country_code = ?, phone_number = ?, vencimiento_llavero = ?, registration_completed = 1, status = 'active', updated_at = ? WHERE id = ?"
        )
        .bind(legalName, cc, phone, exp365, now, userId)
        .run();
    }

    await recordLegalAcceptance(env, request, userId, identity.email, "llavero", deviceHash);

    const profileId = crypto.randomUUID();
    const slug = await generateUniqueSlug(env.digital, alias || legalName);
    const theme = ALLOWED_THEMES.has(body.theme || "") ? body.theme! : "corporativo";

    await env.digital
      .prepare(
        `INSERT INTO profiles (id, user_id, profile_type, slug, keychain_token, theme, status, public_alias, profession_or_category, phone_country_code, phone_number, whatsapp_country_code, whatsapp_number, address_text, maps_url, about_text, is_courtesy, expires_at, created_at, updated_at)
         VALUES (?, ?, 'llavero', ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .bind(
        profileId,
        userId,
        slug,
        token,
        theme,
        alias || null,
        sanitizePlainText(body.profession_or_category || "", 120),
        cc,
        phone,
        cc,
        phone,
        sanitizePlainText(body.address_text || "", 260),
        mapsUrl || null,
        sanitizePlainText(body.about_text || "", 2000),
        exp365,
        now,
        now
      )
      .run();

    await env.digital.prepare("INSERT OR IGNORE INTO profile_metrics (profile_id, updated_at) VALUES (?, ?)").bind(profileId, now).run();

    // Reclamar atómicamente el llavero en D1 solo si aún sigue 'disponible'
    const claimRes = await env.digital
      .prepare(
        `UPDATE nfc_keychains
         SET status = 'activado', claimed_by_user_id = ?, profile_id = ?, activated_at = ?, vencimiento_llavero = ?, updated_at = ?
         WHERE token = ? AND status = 'disponible'`
      )
      .bind(userId, profileId, now, exp365, now, token)
      .run();

    if (!claimRes.meta?.changes) {
      await env.digital.prepare("DELETE FROM profiles WHERE id = ?").bind(profileId).run();
      return jsonResponse({ error: "El llavero acaba de ser reclamado por otro usuario." }, 409);
    }

    const ssoCookie = await createSessionCookieForUser(reqUrl, env, { id: userId, email: identity.email, role: "client" });
    const headers = new Headers();
    headers.append("Set-Cookie", ssoCookie);
    headers.append("Set-Cookie", clearPendingCookieHeader(reqUrl, env));

    return jsonResponse(
      {
        ok: true,
        redirect_public_url: `${env.PUBLIC_SITE_URL}/llavero/${token}`,
        panel_url: "/panel",
      },
      200,
      headers
    );
  }

  return jsonResponse({ error: "Ruta de registro no encontrada." }, 404);
}

/**
 * API autenticada de Autogestión del Cliente (/api/client/*)
 */
export async function handleClientApi(
  request: Request,
  env: Env,
  user: ClientSessionUser,
  url: URL
): Promise<Response> {
  const path = url.pathname;
  const method = request.method;

  try {
    // 1. Dashboard unificado con reordenamiento automático 2x1 (365/395 días) y alertas de vencimiento
    if (path === "/api/client/dashboard" && method === "GET") {
      const profilesRes = await env.digital
        .prepare(
          `SELECT p.*,
                  COALESCE(m.visits, 0) AS visits_link_qr,
                  COALESCE(m.nfc_taps, 0) AS nfc_taps,
                  COALESCE(m.vcard_downloads, 0) AS vcard_downloads,
                  COALESCE(m.whatsapp_clicks, 0) AS whatsapp_clicks
           FROM profiles p
           LEFT JOIN profile_metrics m ON m.profile_id = p.id
           WHERE p.user_id = ?
           ORDER BY p.created_at ASC`
        )
        .bind(user.id)
        .all<Record<string, unknown>>();

      const rawProfiles = profilesRes.results || [];
      const mediaRes = await env.digital
        .prepare(
          `SELECT pm.*
           FROM profile_media pm
           JOIN profiles p ON p.id = pm.profile_id
           WHERE p.user_id = ? AND pm.is_deleted = 0
           ORDER BY pm.sort_order ASC, pm.created_at ASC`
        )
        .bind(user.id)
        .all<Record<string, unknown>>();

      const mediaByProfile = new Map<string, Array<Record<string, unknown>>>();
      for (const m of mediaRes.results || []) {
        const pid = String(m.profile_id);
        if (!mediaByProfile.has(pid)) mediaByProfile.set(pid, []);
        mediaByProfile.get(pid)!.push({
          ...m,
          image_url: m.r2_key ? `/media/${encodeURIComponent(String(m.r2_key))}` : null,
        });
      }

      const serviceNipsRes = await env.digital
        .prepare("SELECT code, profile_id, status, created_at FROM service_review_nips WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT 40")
        .bind(user.id)
        .all();

      const settingsRows = await env.digital
        .prepare("SELECT key, value FROM platform_settings WHERE key IN ('official_logo_key','platform_socials_json','legal_texts_json')")
        .all<{ key: string; value: string }>();
      const sMap: Record<string, string> = {};
      for (const r of settingsRows.results || []) sMap[r.key] = r.value;
      const platformSocials = safeJsonParse<Record<string, string>>(sMap.platform_socials_json, {});

      const adSlotsRes = await env.digital.prepare("SELECT slot_id, placement, active, expires_at FROM ad_slots ORDER BY slot_id ASC").all();

      // Enriquecer cada perfil + evaluar estado de vencimiento y etiquetas 2x1
      const nowMs = Date.now();
      const enriched = rawProfiles.map((p) => {
        const expIso = p.expires_at ? String(p.expires_at) : null;
        const dLeft = daysRemaining(expIso);
        const isExpired = expIso ? new Date(expIso).getTime() < nowMs : false;
        const effectiveStatus = isExpired && p.status === "active" ? "paused" : String(p.status);
        const pType = String(p.profile_type);
        const publicUrl =
          pType === "llavero" && p.keychain_token
            ? `${env.PUBLIC_SITE_URL}/llavero/${p.keychain_token}`
            : `${env.PUBLIC_SITE_URL}/${p.slug}`;

        // Ventanas de cuenta regresiva diaria según modalidad
        let countdownBanner: string | null = null;
        if (effectiveStatus === "paused" || isExpired) {
          countdownBanner =
            pType === "llavero"
              ? "Tu Llavero NFC venció (En Pausa). Ingresa un NIP de renovación de Llavero para reactivar 365 días."
              : "Tu servicio se encuentra En Pausa. Renueva con un NIP válido para reactivarlo conservando todos tus datos.";
        } else if (dLeft !== null) {
          if (Number(p.is_courtesy) === 1 && dLeft <= 10) {
            countdownBanner = `Cortesía gratuita: quedan ${dLeft} día(s). Renueva con NIP regular para migrar sin perder nada.`;
          } else if (pType === "llavero" && dLeft <= 30) {
            countdownBanner = `Llavero NFC: quedan ${dLeft} día(s) de vigencia. Renueva por 365 días adicionales.`;
          } else if (dLeft <= 15) {
            countdownBanner = `Quedan ${dLeft} día(s) de vigencia. Renueva anticipadamente para acumular 365 días sobre tu vencimiento actual.`;
          }
        }

        return {
          ...p,
          effective_status: effectiveStatus,
          days_remaining: dLeft,
          countdown_banner: countdownBanner,
          public_url: publicUrl,
          qr_svg_url: `/api/client/qr?url=${encodeURIComponent(publicUrl)}`,
          media: mediaByProfile.get(String(p.id)) || [],
          bundle_badge: null as string | null,
          sync_frozen: false,
          display_order: 10,
        };
      });

      // Reordenamiento dinámico 2x1 (365 / 395 días):
      // - Si Web y Tarjeta están vigentes: Web arriba (order 1), Tarjeta abajo (order 2, sincronizando).
      // - Si Web expiró (En Pausa) y Tarjeta sigue vigente: Tarjeta sube arriba con "30 días extra gratis" (autónoma),
      //   Web baja abajo deshabilitada con "El año gratuito ya terminó".
      const webInBundle = enriched.find((p) => p.bundle_group_id && p.profile_type === "web");
      const cardInBundle = enriched.find((p) => p.bundle_group_id && (p.profile_type === "virtual" || p.profile_type === "nfc"));

      let bundleMode: "none" | "both_active" | "card_extra_30_days" = "none";
      if (webInBundle && cardInBundle) {
        if (webInBundle.effective_status === "active" && cardInBundle.effective_status === "active") {
          bundleMode = "both_active";
          webInBundle.display_order = 1;
          cardInBundle.display_order = 2;
        } else if (webInBundle.effective_status !== "active" && cardInBundle.effective_status === "active") {
          bundleMode = "card_extra_30_days";
          cardInBundle.display_order = 1;
          cardInBundle.bundle_badge = "30 días extra gratis";
          cardInBundle.sync_frozen = true;
          webInBundle.display_order = 2;
          webInBundle.bundle_badge = "El año gratuito ya terminó";
          webInBundle.sync_frozen = true;
        }
      }

      enriched.sort((a, b) => a.display_order - b.display_order);

      return jsonResponse({
        user,
        bundle_mode: bundleMode,
        official_logo_url: sMap.official_logo_key ? `/media/${encodeURIComponent(sMap.official_logo_key)}` : null,
        official_whatsapp: platformSocials.whatsapp || "525500000000",
        campaigns_sso_url: env.RED_CAMPAIGNS_URL,
        public_site_url: env.PUBLIC_SITE_URL,
        legal_texts: safeJsonParse(sMap.legal_texts_json, {}),
        profiles: enriched,
        service_review_nips: serviceNipsRes.results || [],
        ad_slots: adSlotsRes.results || [],
      });
    }

    // 2. Actualizar perfil (con validación estricta Web >= 1 foto/video, Google Maps oficial, cero CLABE, detección soft-delete masivo)
    const updateMatch = path.match(/^\/api\/client\/profiles\/([^/]+)$/);
    if (updateMatch && method === "PUT") {
      const profileId = updateMatch[1];
      const existing = await env.digital
        .prepare("SELECT * FROM profiles WHERE id = ? AND user_id = ?")
        .bind(profileId, user.id)
        .first<Record<string, unknown>>();
      if (!existing) return jsonResponse({ error: "Perfil no encontrado." }, 404);
      if (existing.status === "suspended") {
        return jsonResponse({ error: "Este perfil está suspendido por el administrador." }, 403);
      }

      const body = (await request.json()) as Record<string, unknown>;
      const theme = ALLOWED_THEMES.has(String(body.theme || "")) ? String(body.theme) : String(existing.theme);
      const dirCat = ALLOWED_CATEGORIES.has(String(body.directory_category || ""))
        ? String(body.directory_category)
        : String(existing.directory_category || "Profesionistas y Oficios");

      const mapsUrl = sanitizePlainText(body.maps_url ?? existing.maps_url ?? "", 400);
      if (mapsUrl && !isValidGoogleMapsUrl(mapsUrl)) {
        return jsonResponse(
          { error: "Enlace de Google Maps inválido. Usa exclusivamente https://www.google.com/maps... o https://maps.app.goo.gl/..." },
          400
        );
      }

      // Regla multimedia estricta: Página Web exige >= 1 foto en galería O >= 1 video externo
      if (existing.profile_type === "web") {
        const mediaCount = await env.digital
          .prepare(
            "SELECT COUNT(*) AS cnt FROM profile_media WHERE profile_id = ? AND is_deleted = 0 AND media_type IN ('gallery', 'video')"
          )
          .bind(profileId)
          .first<{ cnt: number }>();
        if (!mediaCount || mediaCount.cnt < 1) {
          return jsonResponse(
            {
              error:
                "Requisito obligatorio de Página Web: debes tener al menos 1 fotografía en Galería o 1 enlace de video externo permitido antes de guardar.",
            },
            400
          );
        }
      }

      const newAbout = sanitizePlainText(body.about_text ?? existing.about_text ?? "", 3000);
      const newCosts = JSON.stringify(Array.isArray(body.costs) ? body.costs.slice(0, 40) : safeJsonParse(String(existing.costs_json || "[]"), []));
      const newPromos = JSON.stringify(Array.isArray(body.promotions) ? body.promotions.slice(0, 20) : safeJsonParse(String(existing.promotions_json || "[]"), []));
      const newFaq = JSON.stringify(Array.isArray(body.faq) ? body.faq.slice(0, 25) : safeJsonParse(String(existing.faq_json || "[]"), []));
      const newSchedule = JSON.stringify(typeof body.schedule === "object" && body.schedule ? body.schedule : safeJsonParse(String(existing.schedule_json || "{}"), {}));
      const newSecondaryPhones = JSON.stringify(Array.isArray(body.secondary_phones) ? body.secondary_phones.slice(0, 5) : safeJsonParse(String(existing.secondary_phones_json || "[]"), []));
      const newCoverage = JSON.stringify(Array.isArray(body.coverage_states) ? body.coverage_states.slice(0, 32) : safeJsonParse(String(existing.coverage_states_json || "[]"), []));

      const rawSocials = (typeof body.socials === "object" && body.socials ? body.socials : {}) as Record<string, string>;
      const cleanSocials = {
        facebook: sanitizePlainText(rawSocials.facebook || "", 300),
        tiktok: sanitizePlainText(rawSocials.tiktok || "", 300),
        youtube: sanitizePlainText(rawSocials.youtube || "", 300),
        instagram: sanitizePlainText(rawSocials.instagram || "", 300),
        x: sanitizePlainText(rawSocials.x || "", 300),
        linkedin: sanitizePlainText(rawSocials.linkedin || "", 300),
        whatsapp: normalizeDigits(rawSocials.whatsapp || "", 18),
      };

      // Detección de borrado masivo de datos clave -> Respaldo Soft-Delete oculto para Admin
      let softDeleteNotice: string | null = null;
      const hadSubstantialData =
        String(existing.about_text || "").length > 40 &&
        safeJsonParse<unknown[]>(String(existing.costs_json || "[]"), []).length > 0;
      const wipedData = newAbout.length === 0 && safeJsonParse<unknown[]>(newCosts, []).length === 0;
      if (hadSubstantialData && wipedData) {
        await env.digital
          .prepare(
            "INSERT INTO soft_delete_backups (id, user_id, profile_id, backup_reason, snapshot_json, r2_keys_json, created_at) VALUES (?, ?, ?, 'data_wipe', ?, '[]', ?)"
          )
          .bind(crypto.randomUUID(), user.id, profileId, JSON.stringify(existing), nowIso())
          .run();
        softDeleteNotice =
          "Se ha detectado la eliminación de tu contenido; por seguridad legal y auditoría, la plataforma conserva una copia de respaldo privada";
      }

      const reviewsEnabled = body.reviews_enabled ? 1 : 0;
      const reviewsAcceptedAt =
        reviewsEnabled === 1 ? String(existing.reviews_lfpdppp_accepted_at || nowIso()) : existing.reviews_lfpdppp_accepted_at || null;

      const now = nowIso();
      await env.digital
        .prepare(
          `UPDATE profiles
           SET theme = ?, public_alias = ?, profession_or_category = ?, directory_category = ?,
               state_name = ?, municipality_name = ?, coverage_states_json = ?, tagline = ?,
               hero_cta_text = ?, hero_cta_url = ?, phone_country_code = ?, phone_number = ?,
               whatsapp_country_code = ?, whatsapp_number = ?, secondary_phones_json = ?,
               email_public = ?, address_text = ?, maps_url = ?, about_text = ?,
               schedule_json = ?, costs_json = ?, promotions_json = ?, faq_json = ?,
               socials_json = ?, show_visit_counter = ?, show_floating_whatsapp = ?,
               reviews_enabled = ?, reviews_lfpdppp_accepted_at = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          theme,
          sanitizePlainText(body.public_alias ?? existing.public_alias ?? "", 160) || null,
          sanitizePlainText(body.profession_or_category ?? existing.profession_or_category ?? "", 120),
          dirCat,
          sanitizePlainText(body.state_name ?? existing.state_name ?? "", 80),
          sanitizePlainText(body.municipality_name ?? existing.municipality_name ?? "", 80),
          newCoverage,
          sanitizePlainText(body.tagline ?? existing.tagline ?? "", 220),
          sanitizePlainText(body.hero_cta_text ?? existing.hero_cta_text ?? "", 80),
          isValidHttpUrl(String(body.hero_cta_url || "")) ? String(body.hero_cta_url) : "",
          normalizeDigits(body.phone_country_code ?? existing.phone_country_code ?? "52", 4) || "52",
          normalizeDigits(body.phone_number ?? existing.phone_number ?? "", 15),
          normalizeDigits(body.whatsapp_country_code ?? existing.whatsapp_country_code ?? "52", 4) || "52",
          normalizeDigits(body.whatsapp_number ?? existing.whatsapp_number ?? "", 15),
          newSecondaryPhones,
          sanitizePlainText(body.email_public ?? existing.email_public ?? "", 160),
          sanitizePlainText(body.address_text ?? existing.address_text ?? "", 260),
          mapsUrl || null,
          newAbout,
          newSchedule,
          newCosts,
          newPromos,
          newFaq,
          JSON.stringify(cleanSocials),
          body.show_visit_counter ? 1 : 0,
          body.show_floating_whatsapp === false ? 0 : 1,
          reviewsEnabled,
          reviewsAcceptedAt,
          now,
          profileId,
          user.id
        )
        .run();

      return jsonResponse({ ok: true, soft_delete_notice: softDeleteNotice });
    }

    // 3. Subida de imágenes comprimidas (<1 MB) a Cloudflare R2 (env.card) con cuotas por modalidad y sincronización 2x1
    const uploadMatch = path.match(/^\/api\/client\/profiles\/([^/]+)\/upload$/);
    if (uploadMatch && method === "POST") {
      const profileId = uploadMatch[1];
      const profile = await env.digital
        .prepare("SELECT * FROM profiles WHERE id = ? AND user_id = ?")
        .bind(profileId, user.id)
        .first<Record<string, unknown>>();
      if (!profile) return jsonResponse({ error: "Perfil no encontrado." }, 404);

      const formData = await request.formData();
      const slot = sanitizePlainText(formData.get("slot"), 40); // 'profile_photo' | 'logo' | 'hero_image' | 'gallery' | 'facilities' | 'certifications'
      const caption = sanitizePlainText(formData.get("caption"), 180);
      const file = formData.get("file");

      if (!(file instanceof File)) return jsonResponse({ error: "Imagen requerida." }, 400);
      if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
        return jsonResponse({ error: "Prohibido subir videos directos o PDF. Solo imágenes WebP, JPEG o PNG." }, 400);
      }
      if (file.size >= MAX_IMAGE_BYTES) {
        return jsonResponse({ error: "La imagen supera el límite estricto de 1 MB (1048576 bytes)." }, 400);
      }

      const pType = String(profile.profile_type);
      if ((slot === "facilities" || slot === "hero_image") && pType !== "web") {
        return jsonResponse({ error: "Esta sección es exclusiva de Página Web / Mini Sitio Web." }, 400);
      }

      // Verificar cuotas R2
      if (slot === "gallery" || slot === "facilities" || slot === "certifications") {
        const maxQuota =
          slot === "gallery" ? (pType === "web" ? 15 : 5) : slot === "facilities" ? 5 : 10;
        const cntRow = await env.digital
          .prepare("SELECT COUNT(*) AS cnt FROM profile_media WHERE profile_id = ? AND media_type = ? AND is_deleted = 0")
          .bind(profileId, slot)
          .first<{ cnt: number }>();
        if ((cntRow?.cnt || 0) >= maxQuota) {
          return jsonResponse({ error: `Cuota máxima alcanzada para ${slot} (${maxQuota} imágenes).` }, 400);
        }
      }

      const ext = file.type === "image/webp" ? "webp" : file.type === "image/png" ? "png" : "jpg";
      const r2Key = `profiles/${profileId}/${slot}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${ext}`;
      await env.card.put(r2Key, file.stream(), {
        httpMetadata: { contentType: file.type, cacheControl: "public, max-age=31536000, immutable" },
      });

      const now = nowIso();
      if (slot === "profile_photo" || slot === "logo" || slot === "hero_image") {
        const col = slot === "profile_photo" ? "profile_photo_key" : slot === "logo" ? "logo_key" : "hero_image_key";
        await env.digital.prepare(`UPDATE profiles SET ${col} = ?, updated_at = ? WHERE id = ?`).bind(r2Key, now, profileId).run();
        return jsonResponse({ ok: true, key: r2Key, image_url: `/media/${encodeURIComponent(r2Key)}` });
      }

      const mediaId = crypto.randomUUID();
      const sharedId = crypto.randomUUID();
      await env.digital
        .prepare(
          `INSERT INTO profile_media (id, profile_id, bundle_group_id, shared_resource_id, media_type, r2_key, caption, sort_order, is_deleted, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
        )
        .bind(mediaId, profileId, profile.bundle_group_id || null, sharedId, slot, r2Key, caption, now)
        .run();

      // Sincronización 2x1: Si Web está activa y sube a gallery (hasta 5) o certifications, refleja en la Tarjeta pareada
      if (pType === "web" && profile.bundle_group_id && (slot === "gallery" || slot === "certifications")) {
        const peer = await env.digital
          .prepare("SELECT id, status FROM profiles WHERE bundle_group_id = ? AND id != ? AND status = 'active'")
          .bind(profile.bundle_group_id, profileId)
          .first<{ id: string; status: string }>();
        if (peer) {
          const peerCnt = await env.digital
            .prepare("SELECT COUNT(*) AS cnt FROM profile_media WHERE profile_id = ? AND media_type = ? AND is_deleted = 0")
            .bind(peer.id, slot)
            .first<{ cnt: number }>();
          const peerMax = slot === "gallery" ? 5 : 10;
          if ((peerCnt?.cnt || 0) < peerMax) {
            await env.digital
              .prepare(
                `INSERT INTO profile_media (id, profile_id, bundle_group_id, shared_resource_id, media_type, r2_key, caption, sort_order, is_deleted, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
              )
              .bind(crypto.randomUUID(), peer.id, profile.bundle_group_id, sharedId, slot, r2Key, caption, now)
              .run();
          }
        }
      }

      return jsonResponse({ ok: true, id: mediaId, key: r2Key, image_url: `/media/${encodeURIComponent(r2Key)}` });
    }

    // 4. Eliminar logotipo del perfil (tras confirmación modal en el cliente)
    const delLogoMatch = path.match(/^\/api\/client\/profiles\/([^/]+)\/logo$/);
    if (delLogoMatch && method === "DELETE") {
      const profileId = delLogoMatch[1];
      const existing = await env.digital
        .prepare("SELECT logo_key FROM profiles WHERE id = ? AND user_id = ?")
        .bind(profileId, user.id)
        .first<{ logo_key: string | null }>();
      if (!existing) return jsonResponse({ error: "Perfil no encontrado." }, 404);
      // Soft-delete: se quita de la vista del cliente pero se registra en backup para auditoría
      if (existing.logo_key) {
        await env.digital
          .prepare("INSERT INTO soft_delete_backups (id, user_id, profile_id, backup_reason, snapshot_json, r2_keys_json, created_at) VALUES (?, ?, ?, 'logo_delete', ?, ?, ?)")
          .bind(crypto.randomUUID(), user.id, profileId, JSON.stringify({ logo_key: existing.logo_key }), JSON.stringify([existing.logo_key]), nowIso())
          .run();
      }
      await env.digital.prepare("UPDATE profiles SET logo_key = NULL, updated_at = ? WHERE id = ?").bind(nowIso(), profileId).run();
      return jsonResponse({ ok: true });
    }

    // 5. Agregar video externo permitido (YouTube, TikTok, Instagram, Facebook) -> formato embed CSP
    const videoMatch = path.match(/^\/api\/client\/profiles\/([^/]+)\/video$/);
    if (videoMatch && method === "POST") {
      const profileId = videoMatch[1];
      const profile = await env.digital
        .prepare("SELECT id, bundle_group_id, profile_type FROM profiles WHERE id = ? AND user_id = ?")
        .bind(profileId, user.id)
        .first<{ id: string; bundle_group_id: string | null; profile_type: string }>();
      if (!profile) return jsonResponse({ error: "Perfil no encontrado." }, 404);

      const body = (await request.json()) as { url: string; caption?: string };
      const embedUrl = normalizeAllowedVideoEmbed(body.url || "");
      if (!embedUrl) {
        return jsonResponse(
          { error: "URL de video no permitida. Solo se aceptan enlaces oficiales de YouTube, TikTok, Instagram o Facebook." },
          400
        );
      }

      const id = crypto.randomUUID();
      const sharedId = crypto.randomUUID();
      const now = nowIso();
      await env.digital
        .prepare(
          `INSERT INTO profile_media (id, profile_id, bundle_group_id, shared_resource_id, media_type, external_url, caption, sort_order, is_deleted, created_at)
           VALUES (?, ?, ?, ?, 'video', ?, ?, 0, 0, ?)`
        )
        .bind(id, profileId, profile.bundle_group_id, sharedId, embedUrl, sanitizePlainText(body.caption || "", 160), now)
        .run();

      if (profile.profile_type === "web" && profile.bundle_group_id) {
        const peer = await env.digital
          .prepare("SELECT id FROM profiles WHERE bundle_group_id = ? AND id != ? AND status = 'active'")
          .bind(profile.bundle_group_id, profileId)
          .first<{ id: string }>();
        if (peer) {
          await env.digital
            .prepare(
              `INSERT INTO profile_media (id, profile_id, bundle_group_id, shared_resource_id, media_type, external_url, caption, sort_order, is_deleted, created_at)
               VALUES (?, ?, ?, ?, 'video', ?, ?, 0, 0, ?)`
            )
            .bind(crypto.randomUUID(), peer.id, profile.bundle_group_id, sharedId, embedUrl, sanitizePlainText(body.caption || "", 160), now)
            .run();
        }
      }

      return jsonResponse({ ok: true, id, embed_url: embedUrl });
    }

    // 6. Soft-Delete de multimedia (retención legal + copia privada en R2/D1 para el Admin)
    const delMediaMatch = path.match(/^\/api\/client\/profiles\/([^/]+)\/media\/([^/]+)$/);
    if (delMediaMatch && method === "DELETE") {
      const [, profileId, mediaId] = delMediaMatch;
      const item = await env.digital
        .prepare(
          `SELECT pm.* FROM profile_media pm
           JOIN profiles p ON p.id = pm.profile_id
           WHERE pm.id = ? AND pm.profile_id = ? AND p.user_id = ? AND pm.is_deleted = 0`
        )
        .bind(mediaId, profileId, user.id)
        .first<Record<string, unknown>>();
      if (!item) return jsonResponse({ error: "Elemento multimedia no encontrado." }, 404);

      const now = nowIso();
      await env.digital
        .prepare("UPDATE profile_media SET is_deleted = 1, deleted_at = ? WHERE id = ?")
        .bind(now, mediaId)
        .run();

      // Registrar copia de respaldo legal en D1 (sin borrar archivo físico en R2!)
      const r2Keys = item.r2_key ? [String(item.r2_key)] : [];
      await env.digital
        .prepare(
          "INSERT INTO soft_delete_backups (id, user_id, profile_id, backup_reason, snapshot_json, r2_keys_json, created_at) VALUES (?, ?, ?, 'media_delete', ?, ?, ?)"
        )
        .bind(crypto.randomUUID(), user.id, profileId, JSON.stringify(item), JSON.stringify(r2Keys), now)
        .run();

      // Si borró >= 2 elementos en los últimos 15 minutos, mostrar alerta modal de borrado masivo
      const recentDeletes = await env.digital
        .prepare(
          "SELECT COUNT(*) AS cnt FROM soft_delete_backups WHERE profile_id = ? AND created_at > ?"
        )
        .bind(profileId, new Date(Date.now() - 15 * 60 * 1000).toISOString())
        .first<{ cnt: number }>();

      return jsonResponse({
        ok: true,
        soft_delete_notice:
          (recentDeletes?.cnt || 0) >= 2
            ? "Se ha detectado la eliminación de tu contenido; por seguridad legal y auditoría, la plataforma conserva una copia de respaldo privada"
            : null,
      });
    }

    // 7. Generador de NIPs de Servicio Contratado (votos 2× "Cliente con NIP")
    const serviceNipMatch = path.match(/^\/api\/client\/profiles\/([^/]+)\/service-nip$/);
    if (serviceNipMatch && method === "POST") {
      const profileId = serviceNipMatch[1];
      const profile = await env.digital
        .prepare("SELECT id, slug, public_alias, keychain_token, profile_type FROM profiles WHERE id = ? AND user_id = ?")
        .bind(profileId, user.id)
        .first<Record<string, string | null>>();
      if (!profile) return jsonResponse({ error: "Perfil no encontrado." }, 404);

      const code = generateServiceReviewNip();
      await env.digital
        .prepare(
          "INSERT INTO service_review_nips (code, profile_id, owner_user_id, status, created_at) VALUES (?, ?, ?, 'available', ?)"
        )
        .bind(code, profileId, user.id, nowIso())
        .run();

      const publicUrl =
        profile.profile_type === "llavero" && profile.keychain_token
          ? `${env.PUBLIC_SITE_URL}/llavero/${profile.keychain_token}`
          : `${env.PUBLIC_SITE_URL}/${profile.slug}`;

      const msg = `Hola, gracias por contratar mi servicio con ${profile.public_alias || user.legal_full_name || "nosotros"}. Te comparto tu NIP único de calificación (valor doble): ${code}. Califícanos aquí: ${publicUrl}#opiniones`;
      return jsonResponse({
        ok: true,
        code,
        whatsapp_share_url: `https://wa.me/?text=${encodeURIComponent(msg)}`,
      });
    }

    // 8. Renovación con NIP válido (incluye migración de cortesía a regular y renovación de Llavero +365 días)
    if (path === "/api/client/renew" && method === "POST") {
      const body = (await request.json()) as { nip_code: string; profile_id?: string };
      const code = sanitizePlainText(body.nip_code, 40).toUpperCase();
      const nip = await env.digital
        .prepare("SELECT * FROM nips WHERE code = ? AND status = 'available'")
        .bind(code)
        .first<{ code: string; modality: Modality; days_granted: number }>();
      if (!nip) return jsonResponse({ error: "NIP de renovación inválido o ya utilizado." }, 400);

      const now = nowIso();
      const days = nip.days_granted || 365;

      await env.digital
        .prepare("UPDATE nips SET status = 'used', used_by_user_id = ?, used_by_email = ?, used_at = ? WHERE code = ?")
        .bind(user.id, user.email, now, nip.code)
        .run();

      if (nip.modality === "llavero_renewal") {
        const exp = addDaysIso(user.vencimiento_llavero, days);
        await env.digital
          .prepare("UPDATE users SET vencimiento_llavero = ?, is_courtesy = 0, status = 'active', updated_at = ? WHERE id = ?")
          .bind(exp, now, user.id)
          .run();
        await env.digital
          .prepare("UPDATE profiles SET status = 'active', expires_at = ?, is_courtesy = 0, updated_at = ? WHERE user_id = ? AND profile_type = 'llavero'")
          .bind(exp, now, user.id)
          .run();
        await env.digital
          .prepare("UPDATE nfc_keychains SET status = 'activado', vencimiento_llavero = ?, updated_at = ? WHERE claimed_by_user_id = ?")
          .bind(exp, now, user.id)
          .run();
        return jsonResponse({ ok: true, new_expiration: exp });
      }

      if (nip.modality === "bundle_2x1_virtual" || nip.modality === "bundle_2x1_nfc") {
        const expWeb = addDaysIso(user.vencimiento_web, days);
        const cardType = nip.modality === "bundle_2x1_nfc" ? "nfc" : "virtual";
        const expCard = addDaysIso(cardType === "nfc" ? user.vencimiento_nfc : user.vencimiento_tarjeta, days + 30);
        const col = cardType === "nfc" ? "vencimiento_nfc" : "vencimiento_tarjeta";

        await env.digital
          .prepare(`UPDATE users SET vencimiento_web = ?, ${col} = ?, is_courtesy = 0, status = 'active', updated_at = ? WHERE id = ?`)
          .bind(expWeb, expCard, now, user.id)
          .run();
        await env.digital
          .prepare("UPDATE profiles SET status = 'active', expires_at = ?, is_courtesy = 0, updated_at = ? WHERE user_id = ? AND profile_type = 'web'")
          .bind(expWeb, now, user.id)
          .run();
        await env.digital
          .prepare("UPDATE profiles SET status = 'active', expires_at = ?, is_courtesy = 0, updated_at = ? WHERE user_id = ? AND profile_type IN ('virtual','nfc')")
          .bind(expCard, now, user.id)
          .run();
        return jsonResponse({ ok: true, web_expiration: expWeb, card_expiration: expCard });
      }

      // Renovación individual (web, virtual o nfc)
      const pType = nip.modality === "web" ? "web" : nip.modality === "nfc" ? "nfc" : "virtual";
      const currentExp =
        pType === "web" ? user.vencimiento_web : pType === "nfc" ? user.vencimiento_nfc : user.vencimiento_tarjeta;
      const newExp = addDaysIso(currentExp, days);
      const col = pType === "web" ? "vencimiento_web" : pType === "nfc" ? "vencimiento_nfc" : "vencimiento_tarjeta";

      await env.digital
        .prepare(`UPDATE users SET ${col} = ?, is_courtesy = 0, status = 'active', updated_at = ? WHERE id = ?`)
        .bind(newExp, now, user.id)
        .run();
      await env.digital
        .prepare("UPDATE profiles SET status = 'active', expires_at = ?, is_courtesy = 0, updated_at = ? WHERE user_id = ? AND profile_type = ?")
        .bind(newExp, now, user.id, pType)
        .run();

      return jsonResponse({ ok: true, new_expiration: newExp });
    }

    // 9. Pestaña "Contrata tu anuncio" (4 espacios 800×200 px, paquetes 1, 3, 6 meses y 1 año)
    if (path === "/api/client/ads/request" && method === "POST") {
      const formData = await request.formData();
      const termsAccepted = formData.get("terms_accepted") === "true";
      if (!termsAccepted) {
        return jsonResponse({ error: "Debes aceptar los Términos y Condiciones de Publicidad." }, 400);
      }
      const slotId = sanitizePlainText(formData.get("slot_id"), 40);
      const packageMonths = Number(formData.get("package_months") || 1);
      const startMonthYear = sanitizePlainText(formData.get("start_month_year"), 40);
      const targetUrl = sanitizePlainText(formData.get("target_url"), 400);
      const file = formData.get("file");

      if (!["home_header", "home_footer", "directory_header", "directory_footer"].includes(slotId)) {
        return jsonResponse({ error: "Espacio publicitario inválido." }, 400);
      }
      if (![1, 3, 6, 12].includes(packageMonths) || !startMonthYear || !isValidHttpUrl(targetUrl)) {
        return jsonResponse({ error: "Completa paquete (1/3/6/12 meses), mes/año y URL destino válida." }, 400);
      }

      let bannerKey: string | null = null;
      if (file instanceof File && file.size > 0) {
        if (!ALLOWED_IMAGE_TYPES.has(file.type) || file.size >= MAX_IMAGE_BYTES) {
          return jsonResponse({ error: "Banner inválido o superior a 1 MB (recomendado 800×200 px)." }, 400);
        }
        const ext = file.type === "image/webp" ? "webp" : file.type === "image/png" ? "png" : "jpg";
        bannerKey = `ads/req-${user.id.slice(0, 8)}-${Date.now()}.${ext}`;
        await env.card.put(bannerKey, file.stream(), {
          httpMetadata: { contentType: file.type, cacheControl: "public, max-age=31536000, immutable" },
        });
      }

      await env.digital
        .prepare(
          `INSERT INTO ad_requests (id, user_id, email, slot_id, package_months, start_month_year, target_url, banner_r2_key, terms_accepted, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'pending', ?)`
        )
        .bind(crypto.randomUUID(), user.id, user.email, slotId, packageMonths, startMonthYear, targetUrl, bannerKey, nowIso())
        .run();

      return jsonResponse({ ok: true });
    }

    // 10. Descarga de Código QR de respaldo en SVG de alta resolución
    if (path === "/api/client/qr" && method === "GET") {
      const targetUrl = url.searchParams.get("url") || "";
      if (!isValidHttpUrl(targetUrl)) return jsonResponse({ error: "URL inválida." }, 400);
      const svg = generateQrSvg(targetUrl, 800);
      return applySecurityHeaders(
        new Response(svg, {
          status: 200,
          headers: {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "public, max-age=86400",
          },
        })
      );
    }

    return jsonResponse({ error: "Ruta de panel del cliente no encontrada." }, 404);
  } catch (err) {
    logStructured("error", "Client API error", { path, error: err instanceof Error ? err.message : String(err) });
    return jsonResponse({ error: err instanceof Error ? err.message : "Error interno." }, 500);
  }
}
