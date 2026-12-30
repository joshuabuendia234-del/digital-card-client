import type { ConfigGlobal, PerfilRow, ProductoTipo, SecondaryPhone, ThemeName, WeeklySchedule } from '../types';

export const VALID_THEMES: readonly ThemeName[] = [
  'corporativo',
  'minimalista',
  'creativo',
  'ejecutivo',
  'industrial',
] as const;

// Exact fixed reserved system routes list specified in Prompt #6
export const RESERVED_BASE_NAMES = new Set([
  'admin',
  'api',
  'login',
  'panel',
  'digitalcard',
  'paginaweb',
  'ver',
  'webhooks',
  'static',
]);

/**
 * Normalizes the user's base link name: lowercase, stripped accents, NO spaces, NO symbols, NO leading www. or trailing .com
 */
export function sanitizeBaseName(raw: string): string {
  let clean = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  clean = clean.replace(/^www\./, '').replace(/\.com$/, '');
  clean = clean.replace(/[^a-z0-9]/g, '').slice(0, 48);
  return clean;
}

export function isReservedBaseName(rawOrClean: string): boolean {
  const base = sanitizeBaseName(rawOrClean);
  return !base || RESERVED_BASE_NAMES.has(base);
}

/**
 * Builds the final public slug for Digital Card ([nombre].com) or Página Web Express (www.[nombre].com).
 * - If base matches RESERVED_BASE_NAMES -> returns { ok: false, error: 'Este nombre no está disponible, elige otro' }
 * - If already registered in D1 perfiles -> NEVER blocks; automatically assigns next consecutive integer
 *   (e.g. payasito1.com, payasito2.com or www.payasito1.com, www.payasito2.com).
 */
export async function resolveUniqueProductSlug(
  db: D1Database,
  rawBase: string,
  producto: ProductoTipo
): Promise<{ ok: true; slug_final: string; prefijo: '' | 'www.'; baseUsed: string; autoNumbered: boolean } | { ok: false; error: string }> {
  const base = sanitizeBaseName(rawBase);
  if (!base || base.length < 2) {
    return { ok: false, error: 'Escribe un nombre base válido (mínimo 2 letras o números, sin espacios).' };
  }
  if (RESERVED_BASE_NAMES.has(base)) {
    return { ok: false, error: 'Este nombre no está disponible, elige otro' };
  }

  const prefijo: '' | 'www.' = producto === 'pagina_web' ? 'www.' : '';
  let candidateBase = base;
  let candidateSlug = `${prefijo}${candidateBase}.com`;
  let counter = 0;

  while (counter < 1000) {
    const exists = await db
      .prepare('SELECT 1 FROM perfiles WHERE slug_final = ? LIMIT 1')
      .bind(candidateSlug)
      .first();
    if (!exists) {
      return {
        ok: true,
        slug_final: candidateSlug,
        prefijo,
        baseUsed: candidateBase,
        autoNumbered: counter > 0,
      };
    }
    counter += 1;
    candidateBase = `${base}${counter}`;
    candidateSlug = `${prefijo}${candidateBase}.com`;
  }

  const fallbackBase = `${base}${Date.now().toString().slice(-4)}`;
  return {
    ok: true,
    slug_final: `${prefijo}${fallbackBase}.com`,
    prefijo,
    baseUsed: fallbackBase,
    autoNumbered: true,
  };
}

export function addDaysIso(fromDate: Date, days: number): string {
  return new Date(fromDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function calculateOneYearExtension(currentExpiryIso: string | null | undefined, nowDate = new Date()): string {
  const nowMs = nowDate.getTime();
  const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
  if (currentExpiryIso) {
    const curMs = Date.parse(currentExpiryIso);
    if (!Number.isNaN(curMs) && curMs > nowMs) {
      return new Date(curMs + YEAR_MS).toISOString();
    }
  }
  return new Date(nowMs + YEAR_MS).toISOString();
}

export function cleanDigits(val: string | null | undefined): string {
  return String(val || '').replace(/\D+/g, '');
}

export function formatE164(countryCode: string | null | undefined, number: string | null | undefined): string {
  const cc = cleanDigits(countryCode || '52').slice(0, 4);
  const num = cleanDigits(number).slice(0, 15);
  if (!num) return '';
  return `+${cc}${num}`;
}

export function buildWhatsAppUrl(countryCode: string | null | undefined, number: string | null | undefined, message: string): string {
  const cc = cleanDigits(countryCode || '');
  const num = cleanDigits(number || '');
  const full = `${cc}${num}`;
  if (!full) return '';
  return `https://wa.me/${full}?text=${encodeURIComponent(message || '')}`;
}

export function generateNipCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = new Uint8Array(8);
  crypto.getRandomValues(rand);
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 4; i++) {
    p1 += alphabet[rand[i] % alphabet.length];
    p2 += alphabet[rand[i + 4] % alphabet.length];
  }
  return `WMS-${p1}-${p2}`;
}

export interface CommercialWindowState {
  productoLabel: string;
  pruebaActiva: boolean;
  diasPrueba: number;
  descuentoActivo: boolean;
  diasDescuentoInicial: number;
  porcentajeDescuento: number;
  diasAvisoVencimiento: number;
  precioNacional: number;
  precioInternacional: number;
  precioNacionalDescuento: number;
  precioInternacionalDescuento: number;
  elapsedDays: number;
  remainingDays: number;
  discountDaysLeft: number;
  isExpired: boolean;
  stage: 'discount' | 'middle' | 'expiry_warning' | 'expired' | 'paid_active';
  waClientHref: string;
  waClientMessage: string;
  waAdminReminderMessage: string;
  adminGateways: {
    whatsapp: string;
    paypal: string;
    mercadopago: string;
    stripe: string;
  };
}

/**
 * 100% Dynamic commercial visibility & WhatsApp pre-filled messages computed from D1 config_global.
 * ZERO hardcoded trial days, discount days, percentages, or expiry warning days!
 */
export function evaluateCommercialWindow(
  perfil: Pick<PerfilRow, 'producto' | 'correo_dueno' | 'slug_final' | 'fecha_registro' | 'fecha_vencimiento' | 'es_cuenta_admin'>,
  config: ConfigGlobal,
  publicUrl: string,
  nowDate = new Date()
): CommercialWindowState {
  const isWeb = perfil.producto === 'pagina_web';
  const productoLabel = isWeb ? 'Página Web Express' : 'Digital Card';

  const pruebaActiva = isWeb ? config.pw_prueba_activa : config.dc_prueba_activa;
  const diasPrueba = Math.max(0, isWeb ? config.pw_dias_prueba : config.dc_dias_prueba);
  const descuentoActivo = isWeb ? config.pw_descuento_activo : config.dc_descuento_activo;
  const diasDescuentoInicial = Math.max(0, isWeb ? config.pw_dias_descuento_inicial : config.dc_dias_descuento_inicial);
  const porcentajeDescuento = Math.max(0, Math.min(95, isWeb ? config.pw_porcentaje_descuento : config.dc_porcentaje_descuento));
  const diasAvisoVencimiento = Math.max(0, isWeb ? config.pw_dias_aviso_vencimiento : config.dc_dias_aviso_vencimiento);
  const precioNacional = isWeb ? config.pw_precio_nacional : config.dc_precio_nacional;
  const precioInternacional = isWeb ? config.pw_precio_internacional : config.dc_precio_internacional;

  const factor = 1 - porcentajeDescuento / 100;
  const precioNacionalDescuento = Math.round(precioNacional * factor);
  const precioInternacionalDescuento = Math.round(precioInternacional * factor);

  const DAY_MS = 24 * 60 * 60 * 1000;
  const nowMs = nowDate.getTime();
  const regMs = Date.parse(perfil.fecha_registro) || nowMs;
  const expMs = Date.parse(perfil.fecha_vencimiento) || nowMs;

  const elapsedDays = Math.max(0, Math.floor((nowMs - regMs) / DAY_MS));
  const remainingDays = Math.ceil((expMs - nowMs) / DAY_MS);
  const isExpired = perfil.es_cuenta_admin !== 1 && remainingDays <= 0;

  // Determine whether profile already paid (expiry > diasPrueba + 15 days)
  const isPaidLongTerm = remainingDays > diasPrueba + 15;
  const discountDaysLeft = Math.max(0, diasDescuentoInicial - elapsedDays);

  let stage: CommercialWindowState['stage'] = 'middle';
  if (isExpired) {
    stage = 'expired';
  } else if (isPaidLongTerm || perfil.es_cuenta_admin === 1) {
    stage = 'paid_active';
  } else if (descuentoActivo && diasDescuentoInicial > 0 && elapsedDays < diasDescuentoInicial) {
    stage = 'discount';
  } else if (remainingDays <= diasAvisoVencimiento) {
    stage = 'expiry_warning';
  } else {
    stage = 'middle';
  }

  // Exact dynamic pre-filled client WhatsApp messages from Prompt #6
  const waClientMessage =
    stage === 'discount'
      ? `Hola, quiero contratar mi ${productoLabel} con el ${porcentajeDescuento}% de descuento por pago anticipado. Correo: ${perfil.correo_dueno}. Enlace: ${publicUrl}`
      : `Hola, quiero contratar mi ${productoLabel} a precio regular. Correo: ${perfil.correo_dueno}. Enlace: ${publicUrl}`;

  // Exact dynamic pre-filled admin reminder WhatsApp messages from Prompt #6
  const waAdminReminderMessage =
    stage === 'discount'
      ? `Hola, te recordamos que tienes tu ${porcentajeDescuento}% de descuento para activar tu ${productoLabel}`
      : `Hola, tu prueba gratuita está por terminar, activa tu ${productoLabel} para que no pierdas tu enlace`;

  const waClientHref = config.admin_whatsapp
    ? buildWhatsAppUrl('', config.admin_whatsapp, waClientMessage)
    : '';

  return {
    productoLabel,
    pruebaActiva,
    diasPrueba,
    descuentoActivo,
    diasDescuentoInicial,
    porcentajeDescuento,
    diasAvisoVencimiento,
    precioNacional,
    precioInternacional,
    precioNacionalDescuento,
    precioInternacionalDescuento,
    elapsedDays,
    remainingDays,
    discountDaysLeft,
    isExpired,
    stage,
    waClientHref,
    waClientMessage,
    waAdminReminderMessage,
    adminGateways: {
      whatsapp: config.admin_whatsapp,
      paypal: config.admin_paypal_url,
      mercadopago: config.admin_mercadopago_url,
      stripe: config.admin_stripe_url,
    },
  };
}

export function normalizeForProfanity(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function checkBlacklist(db: D1Database, ...fields: Array<string | null | undefined>): Promise<{ clean: boolean; matched?: string }> {
  const combined = normalizeForProfanity(fields.filter(Boolean).join(' '));
  if (!combined) return { clean: true };

  const tokens = new Set(combined.split(' ').filter(Boolean));
  const compact = combined.replace(/\s+/g, '');

  const rows = await db.prepare('SELECT palabra FROM lista_negra').all<{ palabra: string }>();
  for (const row of rows.results || []) {
    const w = normalizeForProfanity(row.palabra);
    if (!w) continue;
    if (w.includes(' ')) {
      if (combined.includes(w)) return { clean: false, matched: row.palabra };
    } else if (tokens.has(w) || (w.length >= 5 && compact.includes(w))) {
      return { clean: false, matched: row.palabra };
    }
  }
  return { clean: true };
}

export interface ParsedVideoEmbed {
  provider: 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'external';
  originalUrl: string;
  embedUrl: string | null;
}

export function parseExternalVideoUrl(rawUrl: string): ParsedVideoEmbed | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  let u: URL;
  try {
    u = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;

  const host = u.hostname.toLowerCase().replace(/^www\./, '');

  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    let videoId = '';
    if (host === 'youtu.be') videoId = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    else if (u.pathname.startsWith('/shorts/')) videoId = u.pathname.split('/')[2] || '';
    else if (u.pathname.startsWith('/embed/')) videoId = u.pathname.split('/')[2] || '';
    else videoId = u.searchParams.get('v') || '';
    if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return { provider: 'youtube', originalUrl: u.toString(), embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}` };
    }
  }

  if (host === 'tiktok.com' || host === 'm.tiktok.com' || host === 'vm.tiktok.com') {
    const match = u.pathname.match(/\/video\/(\d+)/);
    return { provider: 'tiktok', originalUrl: u.toString(), embedUrl: match ? `https://www.tiktok.com/embed/v2/${match[1]}` : null };
  }

  if (host === 'instagram.com') {
    const match = u.pathname.match(/\/(reel|p|tv)\/([A-Za-z0-9_-]+)/);
    return { provider: 'instagram', originalUrl: u.toString(), embedUrl: match ? `https://www.instagram.com/${match[1]}/${match[2]}/embed` : null };
  }

  if (host === 'facebook.com' || host === 'fb.watch' || host === 'm.facebook.com') {
    return { provider: 'facebook', originalUrl: u.toString(), embedUrl: null };
  }

  return { provider: 'external', originalUrl: u.toString(), embedUrl: null };
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function evaluateScheduleStatus(schedule: Partial<WeeklySchedule>, timezone = 'America/Mexico_City', nowDate = new Date()): {
  hasSchedule: boolean;
  isOpen: boolean;
  todayKey: keyof WeeklySchedule;
  todayHours: string;
} {
  const days: Array<keyof WeeklySchedule> = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const hasAny = days.some((d) => schedule[d]?.enabled && schedule[d]?.open && schedule[d]?.close);
  if (!hasAny) return { hasSchedule: false, isOpen: false, todayKey: 'monday', todayHours: '' };

  let weekdayShort = 'Mon';
  let hour = 0;
  let minute = 0;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(nowDate);
    weekdayShort = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    hour = Number(parts.find((p) => p.type === 'hour')?.value || '0') % 24;
    minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  } catch {
    weekdayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][nowDate.getUTCDay()];
    hour = nowDate.getUTCHours();
    minute = nowDate.getUTCMinutes();
  }

  const map: Record<string, keyof WeeklySchedule> = {
    Sun: 'sunday', Mon: 'monday', Tue: 'tuesday', Wed: 'wednesday', Thu: 'thursday', Fri: 'friday', Sat: 'saturday',
  };
  const todayKey = map[weekdayShort] || 'monday';
  const entry = schedule[todayKey];
  if (!entry || !entry.enabled || !entry.open || !entry.close) {
    return { hasSchedule: true, isOpen: false, todayKey, todayHours: 'Cerrado hoy' };
  }

  const parseMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const nowMin = hour * 60 + minute;
  const openMin = parseMin(entry.open);
  const closeMin = parseMin(entry.close);
  const isOpen = closeMin >= openMin ? nowMin >= openMin && nowMin < closeMin : nowMin >= openMin || nowMin < closeMin;

  return { hasSchedule: true, isOpen, todayKey, todayHours: `${entry.open} - ${entry.close}` };
}

export function buildVCard(perfil: PerfilRow, publicUrl: string): string {
  const esc = (s: string) => (s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
  const displayName = (perfil.nombre_publico || perfil.nombre_legal || perfil.slug_final).trim();
  const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${esc(displayName)}`, `N:${esc(displayName)};;;;`];

  if (perfil.profesion_categoria) lines.push(`TITLE:${esc(perfil.profesion_categoria)}`);
  const primary = formatE164(perfil.codigo_pais, perfil.telefono_principal);
  if (primary) lines.push(`TEL;TYPE=CELL,VOICE:${primary}`);

  for (const sp of safeJsonParse<SecondaryPhone[]>(perfil.telefonos_secundarios_json, [])) {
    const fmt = formatE164(sp.countryCode, sp.number);
    if (fmt) lines.push(`TEL;TYPE=WORK,VOICE:${fmt}`);
  }
  if (perfil.correo_publico) lines.push(`EMAIL;TYPE=INTERNET:${esc(perfil.correo_publico)}`);
  const loc = [perfil.domicilio_fisico, perfil.municipio_ciudad, perfil.estado_ubicacion].filter(Boolean).join(', ');
  if (loc) lines.push(`ADR;TYPE=WORK:;;${esc(loc)};;;;`);
  lines.push(`URL:${publicUrl}`);
  if (perfil.quienes_somos) lines.push(`NOTE:${esc(perfil.quienes_somos.slice(0, 260))}`);
  lines.push('END:VCARD');
  return lines.join('\r\n') + '\r\n';
}
