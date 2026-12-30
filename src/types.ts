export interface Env {
  digital: D1Database;
  card: R2Bucket;
  ASSETS?: Fetcher;
  // Existing OAuth credentials (UNCHANGED for Digital Card & Admin Panel)
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  // Dedicated OAuth license/client for Página Web Express
  GOOGLE_CLIENT_ID_PAGINAWEB?: string;
  GOOGLE_CLIENT_SECRET_PAGINAWEB?: string;
  SESSION_SECRET?: string;
  ADMIN_EMAILS?: string;
  // Existing Production URLs (UNCHANGED)
  CLIENT_BASE_URL?: string;
  CLIENT_PANEL_URL?: string;
  ADMIN_BASE_URL?: string;
  PUBLIC_SITE_URL?: string;
  PAGINAWEB_BASE_URL?: string;
  SSO_COOKIE_DOMAIN?: string;
  DEFAULT_TIMEZONE?: string;
  LEGAL_VERSION?: string;
  // Payment Webhook Secrets (strictly from Cloudflare Environment Secrets)
  STRIPE_WEBHOOK_SECRET?: string;
  MERCADOPAGO_WEBHOOK_SECRET?: string;
  PAYPAL_WEBHOOK_ID?: string;
}

export type ProductoTipo = 'digital_card' | 'pagina_web';
export type ThemeName = 'corporativo' | 'minimalista' | 'creativo' | 'ejecutivo' | 'industrial';
export type EstadoPerfil = 'activo' | 'pausado' | 'respaldo_oculto';

export interface UserRow {
  id: string;
  google_sub: string | null;
  email: string;
  role: 'client' | 'admin';
  legal_accepted?: number;
  registration_completed?: number;
  legal_accepted_at?: string | null;
  legal_ip?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SecondaryPhone { label: string; countryCode: string; number: string; }
export interface DaySchedule { enabled: boolean; open: string; close: string; }
export type WeeklySchedule = Record<'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday', DaySchedule>;
export interface CostItem { id: string; title: string; description: string; price: number; currency: string; quantityLabel?: string; photoKey?: string; }
export interface PromotionItem { id: string; title: string; description: string; validUntil?: string; }
export interface FaqItem { q: string; a: string; }
export interface LogroItem { id: string; title: string; issuer?: string; year?: string; photoKey?: string; }
export interface LinkItem { id: string; platform: string; label: string; url: string; }
export interface MultimediaJson {
  galeria: Array<{ id: string; key: string; caption?: string }>;
  instalaciones: Array<{ id: string; key: string; caption?: string }>;
  videos: Array<{ id: string; url: string; caption?: string }>;
}
export interface BankInfo { bankName?: string; holder?: string; clabe?: string; accountNumber?: string; notes?: string; }

export interface PerfilRow {
  id: string;
  producto: ProductoTipo;
  correo_dueno: string;
  slug_final: string;
  prefijo: '' | 'www.';
  nombre_publico: string;
  nombre_legal: string | null;
  profesion_categoria: string | null;
  eslogan: string | null;
  tema: ThemeName;
  codigo_pais: string;
  telefono_principal: string;
  telefonos_secundarios_json: string;
  correo_publico: string | null;
  estado_ubicacion: string | null;
  municipio_ciudad: string | null;
  cobertura_estados: string | null;
  domicilio_fisico: string | null;
  maps_url: string | null;
  timezone: string;
  quienes_somos: string | null;
  horario_json: string;
  costos_json: string;
  promociones_json: string;
  faq_json: string;
  logros_json: string;
  enlaces_json: string;
  datos_bancarios_json: string;
  foto_perfil_key: string | null;
  logo_key: string | null;
  hero_key: string | null;
  multimedia_json: string;
  paypal_url: string | null;
  mercadopago_url: string | null;
  stripe_url: string | null;
  estado_perfil: EstadoPerfil;
  es_cuenta_admin: number;
  es_cuenta_promocion: number;
  datos_completados: number;
  fecha_registro: string;
  fecha_vencimiento: string;
  fecha_pausa_o_baja: string | null;
  visitas: number;
  descargas_vcard: number;
  strikes: number;
  strikes_notas_json: string;
  updated_at: string;
}

export interface ResenaRow {
  id: string;
  perfil_id: string;
  huella_sha256: string;
  autor: string;
  calificacion: number;
  comentario: string | null;
  fecha: string;
}

export interface ConfigGlobal {
  dc_prueba_activa: boolean;
  dc_dias_prueba: number;
  dc_descuento_activo: boolean;
  dc_dias_descuento_inicial: number;
  dc_porcentaje_descuento: number;
  dc_dias_aviso_vencimiento: number;
  dc_precio_nacional: number;
  dc_precio_internacional: number;
  dc_promo_activa: boolean;

  pw_prueba_activa: boolean;
  pw_dias_prueba: number;
  pw_descuento_activo: boolean;
  pw_dias_descuento_inicial: number;
  pw_porcentaje_descuento: number;
  pw_dias_aviso_vencimiento: number;
  pw_precio_nacional: number;
  pw_precio_internacional: number;
  pw_promo_activa: boolean;

  admin_whatsapp: string;
  admin_paypal_url: string;
  admin_mercadopago_url: string;
  admin_stripe_url: string;

  reset_inicial_ejecutado: boolean;

  legal_version: string;
  texto_terminos: string;
  texto_retencion: string;
  texto_privacidad: string;
  texto_uso_licito: string;
}
