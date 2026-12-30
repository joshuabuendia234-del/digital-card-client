import type { ConfigGlobal, Env } from '../types';

export const DEFAULT_TEXTO_TERMINOS = `TÉRMINOS Y CONDICIONES — WALTER MEDIA STUDIO (Digital Card y Página Web Express)

1. SERVICIOS INDEPENDIENTES: Digital Card y Página Web Express operan como productos independientes con sus propios enlaces permanentes (sin prefijo "[nombre].com" para Digital Card y con prefijo "www.[nombre].com" para Página Web Express).
2. PRUEBA GRATUITA Y RENOVACIÓN ANUAL: Las nuevas cuentas reciben el periodo de prueba gratuita vigente configurado en D1. Para continuar activo tras la prueba, el titular podrá activar 1 año de vigencia mediante pago aprobado (PayPal, Mercado Pago, Stripe) o NIP oficial.
3. IDENTIDAD Y RESPONSABILIDAD: El acceso queda vinculado a la cuenta de Google elegida. El enlace definitivo es único e inmutable tras su guardado.`;

export const DEFAULT_TEXTO_RETENCION = `POLÍTICA DE RETENCIÓN Y RESPALDO (120 DÍAS Y RESPALDO OCULTO)

1. PAUSA POR FALTA DE RENOVACIÓN: Al vencer la vigencia sin renovación, el perfil público pasa a pantalla de pausa conservando sus datos en Cloudflare D1 y archivos en R2 durante 120 días naturales antes de su purga automática definitiva.
2. RESPALDO OCULTO DE AUDITORÍA (SOFT-DELETE): Si un titular elimina masivamente su contenido, el sistema oculta el perfil de la vista pública y del panel del cliente conservando una copia privada de respaldo para seguridad legal y auditoría administrativa.`;

export const DEFAULT_TEXTO_PRIVACIDAD = `AVISO DE PRIVACIDAD INTEGRAL (LFPDPPP - MÉXICO)

Con fundamento en la LFPDPPP, Walter Media Studio es responsable del resguardo de los datos proporcionados por titulares de Digital Card y Página Web Express (correo Gmail, nombre, teléfono y material gráfico cargado voluntariamente).
Visitantes públicos: no se almacenan datos personales identificables; las visitas y descargas vCard son contadores agregados anónimos, y las calificaciones y denuncias utilizan exclusivamente una huella SHA-256 irreversible.
Periodo de bloqueo: los perfiles vencidos o dados de baja se conservan bloqueados durante 120 días naturales antes de su supresión automática definitiva.`;

export const DEFAULT_TEXTO_USO_LICITO = `USO LÍCITO Y DESLINDE DE RESPONSABILIDAD

El titular declara que toda información, precios, teléfonos, enlaces, fotografías, logotipos y certificaciones publicados son verídicos, lícitos y cuentan con derechos de uso/autoría. Queda prohibido publicar contenido ilícito, fraudulento, sexual explícito o que infrinja derechos de terceros. La administración podrá asignar manualmente hasta 3 strikes graves validados y pausar perfiles ante incumplimiento.`;

export const DEFAULT_BLACKLIST: string[] = [
  'pendejo', 'pendeja', 'pendejos', 'cabron', 'cabrona', 'chingar', 'chingada', 'chingado',
  'chinga tu madre', 'pinche', 'culero', 'culera', 'puto', 'puta', 'putos', 'putas', 'puta madre',
  'verga', 'alv', 'a la verga', 'mamon', 'mamona', 'mamada', 'joto', 'maricon', 'imbecil',
  'estupido', 'idiota', 'mierda', 'cagada', 'huevon', 'ojete', 'malparido', 'bastardo', 'zorra', 'perra',
  'porno', 'pornografia', 'xxx', 'sexo', 'sexual', 'pene', 'vagina', 'panocha', 'pito', 'nalgas',
  'tetas', 'chichis', 'coger', 'follar', 'prostituta', 'prostitucion', 'escort', 'orgia',
  'masturbar', 'masturbacion', 'eyacular', 'semen', 'erotico', 'desnudo', 'nudes', 'onlyfans', 'pedofilo', 'violador',
];

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS config_global (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, google_sub TEXT UNIQUE, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL DEFAULT 'client', legal_full_name TEXT, legal_accepted INTEGER NOT NULL DEFAULT 0, legal_accepted_at TEXT, legal_ip TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'client', expires_at TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS perfiles (id TEXT PRIMARY KEY, producto TEXT NOT NULL CHECK(producto IN ('digital_card', 'pagina_web')), correo_dueno TEXT NOT NULL, slug_final TEXT UNIQUE NOT NULL, prefijo TEXT NOT NULL DEFAULT '' CHECK(prefijo IN ('', 'www.')), nombre_publico TEXT NOT NULL, nombre_legal TEXT, profesion_categoria TEXT, eslogan TEXT, tema TEXT NOT NULL DEFAULT 'corporativo', codigo_pais TEXT NOT NULL DEFAULT '52', telefono_principal TEXT NOT NULL, telefonos_secundarios_json TEXT NOT NULL DEFAULT '[]', correo_publico TEXT, estado_ubicacion TEXT, municipio_ciudad TEXT, cobertura_estados TEXT, domicilio_fisico TEXT, maps_url TEXT, timezone TEXT NOT NULL DEFAULT 'America/Mexico_City', quienes_somos TEXT, horario_json TEXT NOT NULL DEFAULT '{}', costos_json TEXT NOT NULL DEFAULT '[]', promociones_json TEXT NOT NULL DEFAULT '[]', faq_json TEXT NOT NULL DEFAULT '[]', logros_json TEXT NOT NULL DEFAULT '[]', enlaces_json TEXT NOT NULL DEFAULT '[]', datos_bancarios_json TEXT NOT NULL DEFAULT '{}', foto_perfil_key TEXT, logo_key TEXT, hero_key TEXT, multimedia_json TEXT NOT NULL DEFAULT '{"galeria":[],"instalaciones":[],"videos":[]}', paypal_url TEXT, mercadopago_url TEXT, stripe_url TEXT, estado_perfil TEXT NOT NULL DEFAULT 'activo' CHECK(estado_perfil IN ('activo', 'pausado', 'respaldo_oculto')), es_cuenta_admin INTEGER NOT NULL DEFAULT 0, es_cuenta_promocion INTEGER NOT NULL DEFAULT 0, datos_completados INTEGER NOT NULL DEFAULT 0, fecha_registro TEXT NOT NULL, fecha_vencimiento TEXT NOT NULL, fecha_pausa_o_baja TEXT, visitas INTEGER NOT NULL DEFAULT 0, descargas_vcard INTEGER NOT NULL DEFAULT 0, strikes INTEGER NOT NULL DEFAULT 0, strikes_notas_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS nips (code TEXT PRIMARY KEY, modality TEXT NOT NULL DEFAULT 'digital_card', status TEXT NOT NULL DEFAULT 'available', created_by_email TEXT NOT NULL DEFAULT 'admin', created_at TEXT NOT NULL DEFAULT '', id TEXT, codigo_nip TEXT, producto TEXT, correo_asignado TEXT, estado TEXT DEFAULT 'disponible', fecha_creacion TEXT, fecha_activacion TEXT, fecha_vencimiento TEXT, notes TEXT)`,
  `CREATE TABLE IF NOT EXISTS pagos_webhooks (id TEXT PRIMARY KEY, pasarela TEXT NOT NULL CHECK(pasarela IN ('stripe', 'mercadopago', 'paypal')), id_recibo_evento TEXT UNIQUE NOT NULL, correo_cliente TEXT NOT NULL, producto TEXT NOT NULL CHECK(producto IN ('digital_card', 'pagina_web')), monto TEXT, moneda TEXT, fecha_procesado TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS resenas (id TEXT PRIMARY KEY, perfil_id TEXT NOT NULL, huella_sha256 TEXT NOT NULL, autor TEXT NOT NULL, calificacion INTEGER NOT NULL CHECK(calificacion >= 1 AND calificacion <= 5), comentario TEXT, fecha TEXT NOT NULL, UNIQUE(perfil_id, huella_sha256))`,
  `CREATE TABLE IF NOT EXISTS denuncias (id TEXT PRIMARY KEY, perfil_id TEXT NOT NULL, huella_sha256 TEXT NOT NULL, motivo TEXT NOT NULL, detalles TEXT, fecha TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'abierta', notas_admin TEXT, UNIQUE(perfil_id, huella_sha256))`,
  `CREATE TABLE IF NOT EXISTS lista_negra (id TEXT PRIMARY KEY, palabra TEXT UNIQUE NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cron_logs (id TEXT PRIMARY KEY, run_at TEXT NOT NULL, purged_blocks_120d INTEGER NOT NULL DEFAULT 0, paused_profiles INTEGER NOT NULL DEFAULT 0, deleted_r2_orphans INTEGER NOT NULL DEFAULT 0, backup_r2_key TEXT, summary_json TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_perfiles_correo ON perfiles(correo_dueno, producto)`,
  `CREATE INDEX IF NOT EXISTS idx_perfiles_slug ON perfiles(slug_final)`,
  `CREATE INDEX IF NOT EXISTS idx_perfiles_estado ON perfiles(estado_perfil, producto)`,
  `CREATE INDEX IF NOT EXISTS idx_resenas_perfil ON resenas(perfil_id, fecha DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_denuncias_estado ON denuncias(estado, fecha DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
];

// Safe backward-compatible column additions for existing live D1 tables
const SAFE_ALTERS: string[] = [
  'ALTER TABLE users ADD COLUMN legal_accepted INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN legal_accepted_at TEXT',
  'ALTER TABLE users ADD COLUMN legal_ip TEXT',
  'ALTER TABLE nips ADD COLUMN id TEXT',
  'ALTER TABLE nips ADD COLUMN codigo_nip TEXT',
  'ALTER TABLE nips ADD COLUMN producto TEXT',
  'ALTER TABLE nips ADD COLUMN correo_asignado TEXT',
  "ALTER TABLE nips ADD COLUMN estado TEXT DEFAULT 'disponible'",
  'ALTER TABLE nips ADD COLUMN fecha_creacion TEXT',
  'ALTER TABLE nips ADD COLUMN fecha_activacion TEXT',
  'ALTER TABLE nips ADD COLUMN fecha_vencimiento TEXT',
];

let bootstrappedInIsolate = false;

export async function initializeCloudflareInfrastructure(env: Env, verifyR2 = true): Promise<{
  ok: boolean;
  tablesVerified: number;
  configSeeded: number;
  blacklistSeeded: number;
  r2Connected: boolean;
  r2Prefixes: string[];
}> {
  await env.digital.batch(SCHEMA_STATEMENTS.map((sql) => env.digital.prepare(sql)));

  // Safely upgrade existing live tables without losing any existing rows
  for (const alterSql of SAFE_ALTERS) {
    try {
      await env.digital.prepare(alterSql).run();
    } catch {
      // Column already exists — safe to ignore
    }
  }

  const defaultConfigs: Array<[string, string]> = [
    ['dc_prueba_activa', '1'],
    ['dc_dias_prueba', '40'],
    ['dc_descuento_activo', '1'],
    ['dc_dias_descuento_inicial', '5'],
    ['dc_porcentaje_descuento', '20'],
    ['dc_dias_aviso_vencimiento', '5'],
    ['dc_precio_nacional', '150'],
    ['dc_precio_internacional', '190'],
    ['dc_promo_activa', '0'],

    ['pw_prueba_activa', '1'],
    ['pw_dias_prueba', '40'],
    ['pw_descuento_activo', '1'],
    ['pw_dias_descuento_inicial', '5'],
    ['pw_porcentaje_descuento', '20'],
    ['pw_dias_aviso_vencimiento', '5'],
    ['pw_precio_nacional', '300'],
    ['pw_precio_internacional', '360'],
    ['pw_promo_activa', '0'],

    ['admin_whatsapp', ''],
    ['admin_paypal_url', ''],
    ['admin_mercadopago_url', ''],
    ['admin_stripe_url', ''],

    ['reset_inicial_ejecutado', '0'],

    ['legal_version', env.LEGAL_VERSION || '2026.2-WMS'],
    ['texto_terminos', DEFAULT_TEXTO_TERMINOS],
    ['texto_retencion', DEFAULT_TEXTO_RETENCION],
    ['texto_privacidad', DEFAULT_TEXTO_PRIVACIDAD],
    ['texto_uso_licito', DEFAULT_TEXTO_USO_LICITO],
  ];

  const cfgRes = await env.digital.batch(
    defaultConfigs.map(([clave, valor]) =>
      env.digital.prepare('INSERT OR IGNORE INTO config_global (clave, valor) VALUES (?, ?)').bind(clave, valor)
    )
  );
  const configSeeded = cfgRes.reduce((sum, r) => sum + (r.meta?.changes || 0), 0);

  const blRes = await env.digital.batch(
    DEFAULT_BLACKLIST.map((palabra) =>
      env.digital.prepare('INSERT OR IGNORE INTO lista_negra (id, palabra) VALUES (?, ?)').bind(`bl-${palabra.replace(/\s+/g, '-')}`, palabra)
    )
  );
  const blacklistSeeded = blRes.reduce((sum, r) => sum + (r.meta?.changes || 0), 0);

  const r2Prefixes = ['perfiles/', 'respaldos/', 'backups/'];
  let r2Connected = false;
  if (verifyR2 && env.card) {
    for (const prefix of r2Prefixes) {
      const marker = `${prefix}.keep`;
      const existing = await env.card.head(marker);
      if (!existing) {
        await env.card.put(marker, 'wms-r2-prefix', { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
      }
    }
    r2Connected = true;
  }

  bootstrappedInIsolate = true;
  return { ok: true, tablesVerified: 11, configSeeded, blacklistSeeded, r2Connected, r2Prefixes: r2Connected ? r2Prefixes : [] };
}

export async function ensureBootstrapped(env: Env): Promise<void> {
  if (bootstrappedInIsolate) return;
  try {
    await initializeCloudflareInfrastructure(env, false);
  } catch (err) {
    console.error('Bootstrap failed:', err);
  }
}

export async function getConfigGlobal(env: Env): Promise<ConfigGlobal> {
  await ensureBootstrapped(env);
  const rows = await env.digital.prepare('SELECT clave, valor FROM config_global').all<{ clave: string; valor: string }>();
  const m: Record<string, string> = {};
  for (const r of rows.results || []) m[r.clave] = r.valor;

  const num = (k: string, fb: number) => {
    const v = Number(m[k]);
    return Number.isFinite(v) ? v : fb;
  };

  return {
    dc_prueba_activa: m.dc_prueba_activa !== '0',
    dc_dias_prueba: num('dc_dias_prueba', 40),
    dc_descuento_activo: m.dc_descuento_activo !== '0',
    dc_dias_descuento_inicial: num('dc_dias_descuento_inicial', 5),
    dc_porcentaje_descuento: num('dc_porcentaje_descuento', 20),
    dc_dias_aviso_vencimiento: num('dc_dias_aviso_vencimiento', 5),
    dc_precio_nacional: num('dc_precio_nacional', 150),
    dc_precio_internacional: num('dc_precio_internacional', 190),
    dc_promo_activa: m.dc_promo_activa === '1',

    pw_prueba_activa: m.pw_prueba_activa !== '0',
    pw_dias_prueba: num('pw_dias_prueba', 40),
    pw_descuento_activo: m.pw_descuento_activo !== '0',
    pw_dias_descuento_inicial: num('pw_dias_descuento_inicial', 5),
    pw_porcentaje_descuento: num('pw_porcentaje_descuento', 20),
    pw_dias_aviso_vencimiento: num('pw_dias_aviso_vencimiento', 5),
    pw_precio_nacional: num('pw_precio_nacional', 300),
    pw_precio_internacional: num('pw_precio_internacional', 360),
    pw_promo_activa: m.pw_promo_activa === '1',

    admin_whatsapp: m.admin_whatsapp || '',
    admin_paypal_url: m.admin_paypal_url || '',
    admin_mercadopago_url: m.admin_mercadopago_url || '',
    admin_stripe_url: m.admin_stripe_url || '',

    reset_inicial_ejecutado: m.reset_inicial_ejecutado === '1',

    legal_version: m.legal_version || env.LEGAL_VERSION || '2026.2-WMS',
    texto_terminos: m.texto_terminos || DEFAULT_TEXTO_TERMINOS,
    texto_retencion: m.texto_retencion || DEFAULT_TEXTO_RETENCION,
    texto_privacidad: m.texto_privacidad || DEFAULT_TEXTO_PRIVACIDAD,
    texto_uso_licito: m.texto_uso_licito || DEFAULT_TEXTO_USO_LICITO,
  };
}

export async function setConfigValue(env: Env, clave: string, valor: string): Promise<void> {
  await env.digital
    .prepare('INSERT INTO config_global (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor')
    .bind(clave, valor)
    .run();
}
