import type {
  BankInfo,
  CostItem,
  Env,
  FaqItem,
  LinkItem,
  LogroItem,
  MultimediaJson,
  PerfilRow,
  ProductoTipo,
  PromotionItem,
  SecondaryPhone,
  ThemeName,
  UserRow,
  WeeklySchedule,
} from '../types';
import { getAdminOrigin, getPublicSiteOrigin, getSessionUser } from '../lib/auth';
import { ensureBootstrapped, getConfigGlobal } from '../lib/bootstrap';
import { computeVisitorHash, getClientIp, jsonResponse, sanitizeExternalUrl, sha256Hex, validateUploadedImage } from '../lib/security';
import {
  addDaysIso,
  calculateOneYearExtension,
  cleanDigits,
  evaluateCommercialWindow,
  parseExternalVideoUrl,
  resolveUniqueProductSlug,
  safeJsonParse,
  VALID_THEMES,
} from '../lib/utils';

const GALERIA_MAX: Record<ProductoTipo, number> = {
  digital_card: 10,
  pagina_web: 20,
};
const INSTALACIONES_MAX = 5;

async function requireAuth(request: Request, env: Env): Promise<{ user: UserRow } | { response: Response }> {
  await ensureBootstrapped(env);
  const user = await getSessionUser(request, env);
  if (!user) return { response: jsonResponse({ error: 'Sesión requerida.' }, 401) };
  return { user };
}

function hydratePerfil(p: PerfilRow, publicOrigin: string, config: Awaited<ReturnType<typeof getConfigGlobal>>) {
  const publicUrl = `${publicOrigin}/${p.slug_final}`;
  const multimedia = safeJsonParse<MultimediaJson>(p.multimedia_json, { galeria: [], instalaciones: [], videos: [] });
  return {
    ...p,
    publicUrl,
    fotoPerfilUrl: p.foto_perfil_key ? `/media/${encodeURI(p.foto_perfil_key)}` : null,
    logoUrl: p.logo_key ? `/media/${encodeURI(p.logo_key)}` : null,
    heroUrl: p.hero_key ? `/media/${encodeURI(p.hero_key)}` : null,
    telefonos_secundarios: safeJsonParse<SecondaryPhone[]>(p.telefonos_secundarios_json, []),
    horario: safeJsonParse<Partial<WeeklySchedule>>(p.horario_json, {}),
    costos: safeJsonParse<CostItem[]>(p.costos_json, []),
    promociones: safeJsonParse<PromotionItem[]>(p.promociones_json, []),
    faq: safeJsonParse<FaqItem[]>(p.faq_json, []),
    logros: safeJsonParse<LogroItem[]>(p.logros_json, []),
    enlaces: safeJsonParse<LinkItem[]>(p.enlaces_json, []),
    datos_bancarios: safeJsonParse<BankInfo>(p.datos_bancarios_json, {}),
    multimedia: {
      galeria: (multimedia.galeria || []).map((g) => ({ ...g, url: `/media/${encodeURI(g.key)}` })),
      instalaciones: (multimedia.instalaciones || []).map((g) => ({ ...g, url: `/media/${encodeURI(g.key)}` })),
      videos: multimedia.videos || [],
    },
    galeriaMax: GALERIA_MAX[p.producto],
    instalacionesMax: p.producto === 'pagina_web' ? INSTALACIONES_MAX : 0,
    commercial: evaluateCommercialWindow(p, config, publicUrl),
  };
}

export async function handleGetMe(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const { user } = auth;

  const url = new URL(request.url);
  const producto: ProductoTipo = url.searchParams.get('producto') === 'pagina_web' ? 'pagina_web' : 'digital_card';
  const requestedPerfilId = url.searchParams.get('perfilId') || '';

  const config = await getConfigGlobal(env);
  const publicOrigin = getPublicSiteOrigin(request, env);

  // Fetch all non-soft-deleted profiles owned by this email across BOTH products
  const allRowsRes = await env.digital
    .prepare(
      "SELECT * FROM perfiles WHERE correo_dueno = ? AND estado_perfil != 'respaldo_oculto' ORDER BY fecha_registro DESC"
    )
    .bind(user.email)
    .all<PerfilRow>();

  const allProfiles = (allRowsRes.results || []).map((p) => hydratePerfil(p, publicOrigin, config));
  const productProfiles = allProfiles.filter((p) => p.producto === producto);
  const otherProduct: ProductoTipo = producto === 'digital_card' ? 'pagina_web' : 'digital_card';
  const otherProfiles = allProfiles.filter((p) => p.producto === otherProduct);

  // Select active profile (either requested by id or latest for this product)
  let activeProfile = requestedPerfilId
    ? allProfiles.find((p) => p.id === requestedPerfilId) || productProfiles[0] || null
    : productProfiles[0] || null;

  // Admin can also inspect/edit ANY admin-created profile by id
  if (!activeProfile && user.role === 'admin' && requestedPerfilId) {
    const anyProf = await env.digital
      .prepare("SELECT * FROM perfiles WHERE id = ? AND estado_perfil != 'respaldo_oculto' LIMIT 1")
      .bind(requestedPerfilId)
      .first<PerfilRow>();
    if (anyProf) activeProfile = hydratePerfil(anyProf, publicOrigin, config);
  }

  // Dynamic trial summary for the requested product (100% read from D1 config_global)
  const isWeb = producto === 'pagina_web';
  const trialConfig = {
    pruebaActiva: isWeb ? config.pw_prueba_activa : config.dc_prueba_activa,
    diasPrueba: isWeb ? config.pw_dias_prueba : config.dc_dias_prueba,
    descuentoActivo: isWeb ? config.pw_descuento_activo : config.dc_descuento_activo,
    diasDescuentoInicial: isWeb ? config.pw_dias_descuento_inicial : config.dc_dias_descuento_inicial,
    porcentajeDescuento: isWeb ? config.pw_porcentaje_descuento : config.dc_porcentaje_descuento,
    diasAvisoVencimiento: isWeb ? config.pw_dias_aviso_vencimiento : config.dc_dias_aviso_vencimiento,
    precioNacional: isWeb ? config.pw_precio_nacional : config.dc_precio_nacional,
    precioInternacional: isWeb ? config.pw_precio_internacional : config.dc_precio_internacional,
  };

  return jsonResponse({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      legal_accepted: Boolean(user.legal_accepted),
    },
    producto,
    publicSiteUrl: publicOrigin,
    adminBaseUrl: getAdminOrigin(request, env),
    activeProfile,
    hasBothProducts: productProfiles.length > 0 && otherProfiles.length > 0,
    otherProduct,
    otherProductFirstProfile: otherProfiles[0] ? { id: otherProfiles[0].id, slug_final: otherProfiles[0].slug_final } : null,
    // For admin multi-account selector & client quick switcher
    allOwnedProfiles: allProfiles.map((p) => ({
      id: p.id,
      producto: p.producto,
      slug_final: p.slug_final,
      nombre_publico: p.nombre_publico,
      estado_perfil: p.estado_perfil,
      publicUrl: p.publicUrl,
    })),
    // Prefill source when clicking "Crear ahora" cross-sell to create the other product
    prefillSource: !activeProfile && otherProfiles[0] ? otherProfiles[0] : null,
    trialConfig,
    legalDocs: {
      version: config.legal_version,
      terminos: config.texto_terminos,
      retencion: config.texto_retencion,
      privacidad: config.texto_privacidad,
      usoLicito: config.texto_uso_licito,
    },
  });
}

export async function handleAcceptLegal(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const { user } = auth;

  let body: {
    producto?: string;
    checkTerminos?: boolean;
    checkRetencion?: boolean;
    checkPrivacidad?: boolean;
    checkUsoLicito?: boolean;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }

  if (!body.checkTerminos || !body.checkRetencion || !body.checkPrivacidad || !body.checkUsoLicito) {
    return jsonResponse({ error: 'Debes marcar las 4 casillas legales obligatorias para continuar.' }, 400);
  }

  const producto: ProductoTipo = body.producto === 'pagina_web' ? 'pagina_web' : 'digital_card';
  const config = await getConfigGlobal(env);
  const nowIso = new Date().toISOString();
  const ip = getClientIp(request);
  const ua = request.headers.get('User-Agent') || '';

  const ipHash = await sha256Hex(ip);
  const devHash = await computeVisitorHash(request, 'legal');
  try {
    await env.digital
      .prepare(
        `INSERT INTO legal_acceptances
          (id, user_id, email, modality, ip_hash, device_hash, accepted_at, legal_version, check_terms_service, check_retention_backup, check_privacy_lfpdppp, check_lawful_use_disclaimer, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, ?)`
      )
      .bind(crypto.randomUUID(), user.id, user.email, producto, ipHash, devHash, nowIso, config.legal_version, ua.slice(0, 250))
      .run();
  } catch {
    // Fallback if legal_acceptances table has alternate schema
  }

  await env.digital
    .prepare('UPDATE users SET legal_accepted = 1, legal_accepted_at = ?, legal_ip = ?, updated_at = ? WHERE id = ?')
    .bind(nowIso, ip, nowIso, user.id)
    .run();

  return jsonResponse({ ok: true });
}

export async function handleCreateProfile(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const { user } = auth;

  if (!user.legal_accepted && user.role !== 'admin') {
    return jsonResponse({ error: 'Primero debes aceptar las 4 casillas legales.' }, 403);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }

  const producto: ProductoTipo = body.producto === 'pagina_web' ? 'pagina_web' : 'digital_card';

  // Regular external users have 1 profile per product (admin can create unlimited!)
  if (user.role !== 'admin') {
    const existing = await env.digital
      .prepare("SELECT id FROM perfiles WHERE correo_dueno = ? AND producto = ? AND estado_perfil != 'respaldo_oculto' LIMIT 1")
      .bind(user.email, producto)
      .first();
    if (existing) {
      return jsonResponse({ error: 'Ya cuentas con un perfil creado en este producto.' }, 409);
    }
  }

  const nombrePublico = String(body.nombre_publico || '').trim().slice(0, 100);
  const nombreLegal = String(body.nombre_legal || '').trim().slice(0, 120);
  const codigoPais = cleanDigits(String(body.codigo_pais || '52')).slice(0, 4) || '52';
  const telefonoPrincipal = cleanDigits(String(body.telefono_principal || '')).slice(0, 15);
  const rawBaseSlug = String(body.base_slug || nombrePublico || '');

  if (nombrePublico.length < 2) {
    return jsonResponse({ error: 'Ingresa tu nombre público o comercial.' }, 400);
  }
  if (telefonoPrincipal.length < 7) {
    return jsonResponse({ error: 'El número telefónico principal es obligatorio desde el registro inicial.' }, 400);
  }

  // Validate reserved system words & auto-number consecutive collisions (payasito1.com / www.payasito1.com)
  const slugResult = await resolveUniqueProductSlug(env.digital, rawBaseSlug, producto);
  if (!slugResult.ok) {
    return jsonResponse({ error: slugResult.error }, 400);
  }

  const config = await getConfigGlobal(env);
  const now = new Date();
  const nowIso = now.toISOString();
  const diasPrueba = producto === 'pagina_web'
    ? (config.pw_prueba_activa ? config.pw_dias_prueba : 0)
    : (config.dc_prueba_activa ? config.dc_dias_prueba : 0);

  // Admin accounts never expire by default (+10 years); external accounts get dynamic [dias_prueba] from config_global
  const fechaVencimiento = user.role === 'admin'
    ? addDaysIso(now, 3650)
    : addDaysIso(now, Math.max(1, diasPrueba));

  const id = crypto.randomUUID();
  const themeRaw = String(body.tema || 'corporativo') as ThemeName;
  const tema: ThemeName = VALID_THEMES.includes(themeRaw) ? themeRaw : 'corporativo';

  await env.digital
    .prepare(
      `INSERT INTO perfiles (
        id, producto, correo_dueno, slug_final, prefijo, nombre_publico, nombre_legal,
        profesion_categoria, eslogan, tema, codigo_pais, telefono_principal,
        telefonos_secundarios_json, correo_publico, estado_ubicacion, municipio_ciudad,
        cobertura_estados, domicilio_fisico, maps_url, timezone, quienes_somos,
        horario_json, costos_json, promociones_json, faq_json, logros_json, enlaces_json,
        datos_bancarios_json, foto_perfil_key, logo_key, hero_key, multimedia_json,
        paypal_url, mercadopago_url, stripe_url, estado_perfil, es_cuenta_admin,
        datos_completados, fecha_registro, fecha_vencimiento, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, 'activo', ?,
        1, ?, ?, ?
      )`
    )
    .bind(
      id,
      producto,
      user.email,
      slugResult.slug_final,
      slugResult.prefijo,
      nombrePublico,
      nombreLegal || null,
      String(body.profesion_categoria || '').trim().slice(0, 90) || null,
      String(body.eslogan || '').trim().slice(0, 180) || null,
      tema,
      codigoPais,
      telefonoPrincipal,
      JSON.stringify(Array.isArray(body.telefonos_secundarios) ? body.telefonos_secundarios : []),
      String(body.correo_publico || '').trim().slice(0, 120) || null,
      String(body.estado_ubicacion || '').trim().slice(0, 80) || null,
      String(body.municipio_ciudad || '').trim().slice(0, 80) || null,
      String(body.cobertura_estados || '').trim().slice(0, 240) || null,
      String(body.domicilio_fisico || '').trim().slice(0, 240) || null,
      sanitizeExternalUrl(body.maps_url) || null,
      String(body.timezone || env.DEFAULT_TIMEZONE || 'America/Mexico_City').slice(0, 60),
      String(body.quienes_somos || '').trim().slice(0, 3000) || null,
      JSON.stringify(body.horario && typeof body.horario === 'object' ? body.horario : {}),
      JSON.stringify(Array.isArray(body.costos) ? body.costos : []),
      JSON.stringify(Array.isArray(body.promociones) ? body.promociones : []),
      JSON.stringify(Array.isArray(body.faq) ? body.faq : []),
      JSON.stringify(Array.isArray(body.logros) ? body.logros : []),
      JSON.stringify(Array.isArray(body.enlaces) ? body.enlaces : []),
      JSON.stringify(body.datos_bancarios && typeof body.datos_bancarios === 'object' ? body.datos_bancarios : {}),
      typeof body.foto_perfil_key === 'string' ? body.foto_perfil_key : null,
      typeof body.logo_key === 'string' ? body.logo_key : null,
      typeof body.hero_key === 'string' ? body.hero_key : null,
      JSON.stringify(body.multimedia_json_obj || { galeria: [], instalaciones: [], videos: [] }),
      sanitizeExternalUrl(body.paypal_url) || null,
      sanitizeExternalUrl(body.mercadopago_url) || null,
      sanitizeExternalUrl(body.stripe_url) || null,
      user.role === 'admin' ? 1 : 0,
      nowIso,
      fechaVencimiento,
      nowIso
    )
    .run();

  const created = await env.digital.prepare('SELECT * FROM perfiles WHERE id = ?').bind(id).first<PerfilRow>();
  const publicOrigin = getPublicSiteOrigin(request, env);

  return jsonResponse(
    {
      ok: true,
      autoNumbered: slugResult.autoNumbered,
      profile: created ? hydratePerfil(created, publicOrigin, config) : null,
      message: slugResult.autoNumbered
        ? `Tu perfil fue guardado con el enlace consecutivo disponible: ${slugResult.slug_final}`
        : `¡Perfil guardado! Tu enlace definitivo es ${slugResult.slug_final}`,
    },
    201
  );
}

async function loadOwnedPerfil(perfilId: string, user: UserRow, env: Env): Promise<PerfilRow | null> {
  const row = await env.digital
    .prepare("SELECT * FROM perfiles WHERE id = ? AND estado_perfil != 'respaldo_oculto' LIMIT 1")
    .bind(perfilId)
    .first<PerfilRow>();
  if (!row) return null;
  if (user.role !== 'admin' && row.correo_dueno.toLowerCase() !== user.email.toLowerCase()) return null;
  return row;
}

export async function handleUpdateProfile(perfilId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const { user } = auth;

  const perfil = await loadOwnedPerfil(perfilId, user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado o sin permisos.' }, 404);

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }

  // slug_final and prefijo are STRICTLY IMMUTABLE after first save!
  const nombrePublico = body.nombre_publico !== undefined ? String(body.nombre_publico || '').trim().slice(0, 100) : perfil.nombre_publico;
  const telefonoPrincipal = body.telefono_principal !== undefined ? cleanDigits(String(body.telefono_principal)).slice(0, 15) : perfil.telefono_principal;
  if (!nombrePublico || nombrePublico.length < 2) {
    return jsonResponse({ error: 'El nombre público es obligatorio.' }, 400);
  }
  if (!telefonoPrincipal || telefonoPrincipal.length < 7) {
    return jsonResponse({ error: 'El número telefónico principal es obligatorio.' }, 400);
  }

  const themeRaw = String(body.tema || perfil.tema) as ThemeName;
  const tema: ThemeName = VALID_THEMES.includes(themeRaw) ? themeRaw : perfil.tema;

  let telefonosSecJson = perfil.telefonos_secundarios_json;
  if (Array.isArray(body.telefonos_secundarios)) {
    const clean = body.telefonos_secundarios
      .slice(0, 10)
      .map((x: unknown) => {
        const o = (x || {}) as Record<string, unknown>;
        return {
          label: String(o.label || 'Teléfono').trim().slice(0, 40),
          countryCode: cleanDigits(String(o.countryCode || '52')).slice(0, 4) || '52',
          number: cleanDigits(String(o.number || '')).slice(0, 15),
        };
      })
      .filter((x) => x.number.length >= 6);
    telefonosSecJson = JSON.stringify(clean);
  }

  let horarioJson = perfil.horario_json;
  if (body.horario && typeof body.horario === 'object') {
    const raw = body.horario as Record<string, Record<string, unknown>>;
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const clean: Record<string, { enabled: boolean; open: string; close: string }> = {};
    for (const d of days) {
      const e = raw[d] || {};
      clean[d] = { enabled: Boolean(e.enabled), open: String(e.open || '').slice(0, 5), close: String(e.close || '').slice(0, 5) };
    }
    horarioJson = JSON.stringify(clean);
  }

  let costosJson = perfil.costos_json;
  if (Array.isArray(body.costos)) {
    const clean: CostItem[] = body.costos
      .slice(0, 100)
      .map((x: unknown) => {
        const o = (x || {}) as Record<string, unknown>;
        return {
          id: String(o.id || crypto.randomUUID()).slice(0, 50),
          title: String(o.title || '').trim().slice(0, 120),
          description: String(o.description || '').trim().slice(0, 400),
          price: Math.max(0, Number(o.price) || 0),
          currency: String(o.currency || 'MXN').trim().slice(0, 8).toUpperCase() || 'MXN',
          quantityLabel: String(o.quantityLabel || '').trim().slice(0, 40),
          photoKey: typeof o.photoKey === 'string' ? o.photoKey : undefined,
        };
      })
      .filter((c) => c.title.length > 0);
    costosJson = JSON.stringify(clean);
  }

  let promosJson = perfil.promociones_json;
  if (Array.isArray(body.promociones)) {
    const clean: PromotionItem[] = body.promociones
      .slice(0, 30)
      .map((x: unknown) => {
        const o = (x || {}) as Record<string, unknown>;
        return {
          id: String(o.id || crypto.randomUUID()).slice(0, 50),
          title: String(o.title || '').trim().slice(0, 120),
          description: String(o.description || '').trim().slice(0, 400),
          validUntil: String(o.validUntil || '').trim().slice(0, 20),
        };
      })
      .filter((p) => p.title.length > 0);
    promosJson = JSON.stringify(clean);
  }

  let faqJson = perfil.faq_json;
  if (Array.isArray(body.faq)) {
    const clean: FaqItem[] = body.faq
      .slice(0, 30)
      .map((x: unknown) => {
        const o = (x || {}) as Record<string, unknown>;
        return { q: String(o.q || '').trim().slice(0, 200), a: String(o.a || '').trim().slice(0, 600) };
      })
      .filter((f) => f.q && f.a);
    faqJson = JSON.stringify(clean);
  }

  let logrosJson = perfil.logros_json;
  if (Array.isArray(body.logros)) {
    const clean: LogroItem[] = body.logros
      .slice(0, 30)
      .map((x: unknown) => {
        const o = (x || {}) as Record<string, unknown>;
        return {
          id: String(o.id || crypto.randomUUID()).slice(0, 50),
          title: String(o.title || '').trim().slice(0, 120),
          issuer: String(o.issuer || '').trim().slice(0, 120),
          year: String(o.year || '').trim().slice(0, 12),
          photoKey: typeof o.photoKey === 'string' ? o.photoKey : undefined,
        };
      })
      .filter((l) => l.title.length > 0);
    logrosJson = JSON.stringify(clean);
  }

  // Unlimited links (TikTok, Facebook, YouTube, Instagram, X, LinkedIn, WhatsApp, custom URLs)
  let enlacesJson = perfil.enlaces_json;
  if (Array.isArray(body.enlaces)) {
    const clean: LinkItem[] = body.enlaces
      .map((x: unknown) => {
        const o = (x || {}) as Record<string, unknown>;
        const plat = String(o.platform || 'otro').trim().toLowerCase().slice(0, 30);
        const rawUrl = String(o.url || '').trim();
        const url = plat === 'whatsapp' && /^\+?\d+$/.test(rawUrl.replace(/\s+/g, ''))
          ? `https://wa.me/${cleanDigits(rawUrl)}`
          : sanitizeExternalUrl(rawUrl);
        return {
          id: String(o.id || crypto.randomUUID()).slice(0, 50),
          platform: plat,
          label: String(o.label || plat).trim().slice(0, 60),
          url,
        };
      })
      .filter((l) => Boolean(l.url));
    enlacesJson = JSON.stringify(clean);
  }

  let bankJson = perfil.datos_bancarios_json;
  if (body.datos_bancarios && typeof body.datos_bancarios === 'object') {
    const b = body.datos_bancarios as Record<string, unknown>;
    bankJson = JSON.stringify({
      bankName: String(b.bankName || '').trim().slice(0, 80),
      holder: String(b.holder || '').trim().slice(0, 120),
      clabe: cleanDigits(String(b.clabe || '')).slice(0, 22),
      accountNumber: cleanDigits(String(b.accountNumber || '')).slice(0, 22),
      notes: String(b.notes || '').trim().slice(0, 240),
    });
  }

  const nowIso = new Date().toISOString();
  await env.digital
    .prepare(
      `UPDATE perfiles SET
        nombre_publico = ?, nombre_legal = ?, profesion_categoria = ?, eslogan = ?, tema = ?,
        codigo_pais = ?, telefono_principal = ?, telefonos_secundarios_json = ?, correo_publico = ?,
        estado_ubicacion = ?, municipio_ciudad = ?, cobertura_estados = ?, domicilio_fisico = ?,
        maps_url = ?, timezone = ?, quienes_somos = ?, horario_json = ?, costos_json = ?,
        promociones_json = ?, faq_json = ?, logros_json = ?, enlaces_json = ?, datos_bancarios_json = ?,
        paypal_url = ?, mercadopago_url = ?, stripe_url = ?, datos_completados = 1, updated_at = ?
       WHERE id = ?`
    )
    .bind(
      nombrePublico,
      body.nombre_legal !== undefined ? String(body.nombre_legal || '').trim().slice(0, 120) || null : perfil.nombre_legal,
      body.profesion_categoria !== undefined ? String(body.profesion_categoria || '').trim().slice(0, 90) || null : perfil.profesion_categoria,
      body.eslogan !== undefined ? String(body.eslogan || '').trim().slice(0, 180) || null : perfil.eslogan,
      tema,
      body.codigo_pais !== undefined ? cleanDigits(String(body.codigo_pais)).slice(0, 4) || '52' : perfil.codigo_pais,
      telefonoPrincipal,
      telefonosSecJson,
      body.correo_publico !== undefined ? String(body.correo_publico || '').trim().slice(0, 120) || null : perfil.correo_publico,
      body.estado_ubicacion !== undefined ? String(body.estado_ubicacion || '').trim().slice(0, 80) || null : perfil.estado_ubicacion,
      body.municipio_ciudad !== undefined ? String(body.municipio_ciudad || '').trim().slice(0, 80) || null : perfil.municipio_ciudad,
      body.cobertura_estados !== undefined ? String(body.cobertura_estados || '').trim().slice(0, 240) || null : perfil.cobertura_estados,
      body.domicilio_fisico !== undefined ? String(body.domicilio_fisico || '').trim().slice(0, 240) || null : perfil.domicilio_fisico,
      body.maps_url !== undefined ? sanitizeExternalUrl(body.maps_url) || null : perfil.maps_url,
      body.timezone !== undefined ? String(body.timezone || 'America/Mexico_City').slice(0, 60) : perfil.timezone,
      body.quienes_somos !== undefined ? String(body.quienes_somos || '').trim().slice(0, 3000) || null : perfil.quienes_somos,
      horarioJson,
      costosJson,
      promosJson,
      faqJson,
      logrosJson,
      enlacesJson,
      bankJson,
      body.paypal_url !== undefined ? sanitizeExternalUrl(body.paypal_url) || null : perfil.paypal_url,
      body.mercadopago_url !== undefined ? sanitizeExternalUrl(body.mercadopago_url) || null : perfil.mercadopago_url,
      body.stripe_url !== undefined ? sanitizeExternalUrl(body.stripe_url) || null : perfil.stripe_url,
      nowIso,
      perfil.id
    )
    .run();

  return jsonResponse({ ok: true, message: 'Cambios guardados correctamente.' });
}

export async function handleUploadPhoto(perfilId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const { user } = auth;

  const perfil = await loadOwnedPerfil(perfilId, user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado.' }, 404);

  let fd: FormData;
  try {
    fd = await request.formData();
  } catch {
    return jsonResponse({ error: 'Se requiere multipart/form-data.' }, 400);
  }

  const slot = String(fd.get('slot') || 'galeria');
  const caption = String(fd.get('caption') || '').trim().slice(0, 140);
  const fileEntry = fd.get('file');
  if (!fileEntry || typeof fileEntry === 'string') {
    return jsonResponse({ error: 'Selecciona una imagen para subir.' }, 400);
  }
  const file = fileEntry as File;
  const validated = validateUploadedImage(await file.arrayBuffer(), file.type);
  if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

  const multimedia = safeJsonParse<MultimediaJson>(perfil.multimedia_json, { galeria: [], instalaciones: [], videos: [] });
  if (slot === 'galeria') {
    const maxAllowed = GALERIA_MAX[perfil.producto];
    if ((multimedia.galeria || []).length >= maxAllowed) {
      return jsonResponse({ error: `Límite máximo alcanzado: ${maxAllowed} fotos en galería.` }, 400);
    }
  }
  if (slot === 'instalaciones') {
    if (perfil.producto !== 'pagina_web') {
      return jsonResponse({ error: 'La sección Nuestras instalaciones es exclusiva de Página Web Express.' }, 400);
    }
    if ((multimedia.instalaciones || []).length >= INSTALACIONES_MAX) {
      return jsonResponse({ error: `Límite máximo alcanzado: ${INSTALACIONES_MAX} fotos en Nuestras instalaciones.` }, 400);
    }
  }

  const key = `perfiles/${perfil.id}/${slot}/${crypto.randomUUID()}.${validated.data.ext}`;
  await env.card.put(key, validated.data.bytes, {
    httpMetadata: { contentType: validated.data.mime, cacheControl: 'public, max-age=31536000, immutable' },
  });

  const nowIso = new Date().toISOString();

  if (slot === 'foto_perfil') {
    if (perfil.foto_perfil_key) await env.card.delete(perfil.foto_perfil_key);
    await env.digital.prepare('UPDATE perfiles SET foto_perfil_key = ?, updated_at = ? WHERE id = ?').bind(key, nowIso, perfil.id).run();
    return jsonResponse({ ok: true, slot, key, url: `/media/${encodeURI(key)}` });
  }
  if (slot === 'logo') {
    if (perfil.logo_key) await env.card.delete(perfil.logo_key);
    await env.digital.prepare('UPDATE perfiles SET logo_key = ?, updated_at = ? WHERE id = ?').bind(key, nowIso, perfil.id).run();
    return jsonResponse({ ok: true, slot, key, url: `/media/${encodeURI(key)}` });
  }
  if (slot === 'hero') {
    if (perfil.hero_key) await env.card.delete(perfil.hero_key);
    await env.digital.prepare('UPDATE perfiles SET hero_key = ?, updated_at = ? WHERE id = ?').bind(key, nowIso, perfil.id).run();
    return jsonResponse({ ok: true, slot, key, url: `/media/${encodeURI(key)}` });
  }
  if (slot === 'cost' || slot === 'logro') {
    return jsonResponse({ ok: true, slot, key, url: `/media/${encodeURI(key)}` });
  }

  const itemId = crypto.randomUUID();
  if (slot === 'instalaciones') {
    multimedia.instalaciones = [...(multimedia.instalaciones || []), { id: itemId, key, caption: caption || undefined }];
  } else {
    multimedia.galeria = [...(multimedia.galeria || []), { id: itemId, key, caption: caption || undefined }];
  }

  await env.digital
    .prepare('UPDATE perfiles SET multimedia_json = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(multimedia), nowIso, perfil.id)
    .run();

  return jsonResponse({ ok: true, slot, item: { id: itemId, key, url: `/media/${encodeURI(key)}`, caption } });
}

export async function handleDeleteLogo(perfilId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const perfil = await loadOwnedPerfil(perfilId, auth.user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado.' }, 404);

  if (perfil.logo_key) await env.card.delete(perfil.logo_key);
  await env.digital.prepare('UPDATE perfiles SET logo_key = NULL, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), perfil.id).run();
  return jsonResponse({ ok: true });
}

export async function handleAddVideoUrl(perfilId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const perfil = await loadOwnedPerfil(perfilId, auth.user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado.' }, 404);

  let body: { url?: string; caption?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }
  const parsed = parseExternalVideoUrl(String(body.url || ''));
  if (!parsed) return jsonResponse({ error: 'Enlace de video externo inválido.' }, 400);

  const multimedia = safeJsonParse<MultimediaJson>(perfil.multimedia_json, { galeria: [], instalaciones: [], videos: [] });
  const item = { id: crypto.randomUUID(), url: parsed.originalUrl, caption: String(body.caption || '').trim().slice(0, 140) || undefined };
  multimedia.videos = [...(multimedia.videos || []), item];

  await env.digital
    .prepare('UPDATE perfiles SET multimedia_json = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(multimedia), new Date().toISOString(), perfil.id)
    .run();

  return jsonResponse({ ok: true, item });
}

export async function handleDeleteMediaItem(perfilId: string, slot: string, itemId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const perfil = await loadOwnedPerfil(perfilId, auth.user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado.' }, 404);

  const multimedia = safeJsonParse<MultimediaJson>(perfil.multimedia_json, { galeria: [], instalaciones: [], videos: [] });
  if (slot === 'videos') {
    multimedia.videos = (multimedia.videos || []).filter((v) => v.id !== itemId);
  } else if (slot === 'instalaciones') {
    const found = (multimedia.instalaciones || []).find((x) => x.id === itemId);
    if (found?.key) await env.card.delete(found.key);
    multimedia.instalaciones = (multimedia.instalaciones || []).filter((x) => x.id !== itemId);
  } else {
    const found = (multimedia.galeria || []).find((x) => x.id === itemId);
    if (found?.key) await env.card.delete(found.key);
    multimedia.galeria = (multimedia.galeria || []).filter((x) => x.id !== itemId);
  }

  await env.digital
    .prepare('UPDATE perfiles SET multimedia_json = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(multimedia), new Date().toISOString(), perfil.id)
    .run();

  return jsonResponse({ ok: true });
}

export async function handleRedeemNip(perfilId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const perfil = await loadOwnedPerfil(perfilId, auth.user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado.' }, 404);

  let body: { codigo_nip?: string } = {};
  try {
    body = (await request.json()) as { codigo_nip?: string };
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }

  const code = String(body.codigo_nip || '').trim().toUpperCase();
  if (!code) return jsonResponse({ error: 'Ingresa tu código NIP.' }, 400);

  const nip = await env.digital
    .prepare('SELECT * FROM nips WHERE codigo_nip = ? OR code = ? LIMIT 1')
    .bind(code, code)
    .first<{ id?: string; code?: string; codigo_nip?: string; producto?: ProductoTipo; modality?: string; estado?: string; status?: string }>();

  const nipStatus = nip?.estado || (nip?.status === 'available' ? 'disponible' : nip?.status);
  const nipProd = nip?.producto || (nip?.modality === 'pagina_web' || nip?.modality === 'web' ? 'pagina_web' : 'digital_card');
  if (!nip || nipStatus !== 'disponible') {
    return jsonResponse({ error: 'El NIP ingresado no existe, ya fue usado o está revocado.' }, 400);
  }
  if (nipProd !== perfil.producto) {
    return jsonResponse(
      { error: `Este NIP pertenece a ${nipProd === 'pagina_web' ? 'Página Web Express' : 'Digital Card'}, no a este producto.` },
      400
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const newExpiry = calculateOneYearExtension(perfil.fecha_vencimiento, now);

  const upd = await env.digital
    .prepare(
      `UPDATE nips
       SET estado = 'usado', status = 'used', correo_asignado = ?, used_by_email = ?,
           fecha_activacion = ?, used_at = ?, fecha_vencimiento = ?
       WHERE (codigo_nip = ? OR code = ?) AND (estado = 'disponible' OR status = 'available')`
    )
    .bind(perfil.correo_dueno, perfil.correo_dueno, nowIso, nowIso, newExpiry, code, code)
    .run();

  if (!upd.meta?.changes) {
    return jsonResponse({ error: 'Este NIP acaba de ser utilizado.' }, 409);
  }

  await env.digital
    .prepare("UPDATE perfiles SET fecha_vencimiento = ?, estado_perfil = 'activo', fecha_pausa_o_baja = NULL, updated_at = ? WHERE id = ?")
    .bind(newExpiry, nowIso, perfil.id)
    .run();

  return jsonResponse({
    ok: true,
    fecha_vencimiento: newExpiry,
    message: '¡NIP activado! Se ha asignado 1 año completo de vigencia a tu cuenta.',
  });
}

/**
 * Soft-Delete (Respaldo Oculto) for external clients deleting content massively:
 * Hides profile from client panel & public view while keeping full private audit copy in D1 + R2 for Admin only.
 */
export async function handleClientSoftDelete(perfilId: string, request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  if ('response' in auth) return auth.response;
  const perfil = await loadOwnedPerfil(perfilId, auth.user, env);
  if (!perfil) return jsonResponse({ error: 'Perfil no encontrado.' }, 404);

  const nowIso = new Date().toISOString();
  await env.digital
    .prepare("UPDATE perfiles SET estado_perfil = 'respaldo_oculto', fecha_pausa_o_baja = ?, updated_at = ? WHERE id = ?")
    .bind(nowIso, nowIso, perfil.id)
    .run();

  // Save private JSON snapshot into R2 respaldos/ for legal audit
  await env.card.put(`respaldos/soft-delete-${perfil.id}-${nowIso.slice(0, 10)}.json`, JSON.stringify(perfil), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });

  return jsonResponse({
    ok: true,
    message:
      'Se ha detectado la eliminación de tu contenido; por seguridad legal y auditoría, la plataforma conserva una copia de respaldo privada',
  });
}
