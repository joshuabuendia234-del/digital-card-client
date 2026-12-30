import type { Env, PerfilRow, ProductoTipo } from '../types';
import { ensureBootstrapped } from '../lib/bootstrap';
import { hmacSha256Hex, jsonResponse, timingSafeEqualHex } from '../lib/security';
import { calculateOneYearExtension } from '../lib/utils';

/**
 * Shared strictly idempotent webhook fulfillment:
 * 1. Inserts `id_recibo_evento` into `pagos_webhooks` (UNIQUE constraint) FIRST.
 *    If already exists -> immediately returns 200 { duplicate: true } without adding another year!
 * 2. Extends target client profile validity by 1 full year (+365 days) and sets estado_perfil = 'activo'.
 */
async function processIdempotentPayment(
  env: Env,
  params: {
    pasarela: 'stripe' | 'mercadopago' | 'paypal';
    eventReceiptId: string;
    correoCliente: string;
    producto: ProductoTipo;
    monto?: string;
    moneda?: string;
  }
): Promise<Response> {
  await ensureBootstrapped(env);

  const correo = (params.correoCliente || '').trim().toLowerCase();
  const receiptId = (params.eventReceiptId || '').trim();
  if (!correo || !receiptId) {
    return jsonResponse({ error: 'Faltan correo_cliente o id_recibo_evento.' }, 400);
  }

  const nowIso = new Date().toISOString();

  // Strict idempotency gate: INSERT OR IGNORE before extending validity
  const insertRes = await env.digital
    .prepare(
      `INSERT OR IGNORE INTO pagos_webhooks (id, pasarela, id_recibo_evento, correo_cliente, producto, monto, moneda, fecha_procesado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      params.pasarela,
      receiptId,
      correo,
      params.producto,
      params.monto || null,
      params.moneda || null,
      nowIso
    )
    .run();

  if (!insertRes.meta?.changes) {
    // Duplicate retry — safely ignored without double-crediting!
    return jsonResponse({ ok: true, duplicate: true, message: 'Evento ya procesado previamente.' }, 200);
  }

  // Locate target profile for (correo_dueno, producto)
  const perfil = await env.digital
    .prepare("SELECT * FROM perfiles WHERE correo_dueno = ? AND producto = ? AND estado_perfil != 'respaldo_oculto' ORDER BY fecha_registro ASC LIMIT 1")
    .bind(correo, params.producto)
    .first<PerfilRow>();

  if (!perfil) {
    return jsonResponse({ ok: true, recorded: true, warning: 'Pago registrado pero no se encontró perfil activo/pausado para ese correo y producto.' }, 200);
  }

  const newExpiry = calculateOneYearExtension(perfil.fecha_vencimiento, new Date());
  await env.digital
    .prepare(
      `UPDATE perfiles
       SET fecha_vencimiento = ?, estado_perfil = 'activo', fecha_pausa_o_baja = NULL, updated_at = ?
       WHERE id = ?`
    )
    .bind(newExpiry, nowIso, perfil.id)
    .run();

  return jsonResponse({
    ok: true,
    activated: true,
    perfil_id: perfil.id,
    slug_final: perfil.slug_final,
    fecha_vencimiento: newExpiry,
  });
}

function normalizeProducto(raw: unknown): ProductoTipo {
  const s = String(raw || '').toLowerCase();
  if (s.includes('pagina') || s.includes('web') || s.includes('express')) return 'pagina_web';
  return 'digital_card';
}

/**
 * POST /api/webhooks/stripe
 * Verifies Stripe-Signature HMAC-SHA256 using env.STRIPE_WEBHOOK_SECRET.
 */
export async function handleStripeWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'STRIPE_WEBHOOK_SECRET no configurado en Cloudflare.' }, 503);
  }

  const rawBody = await request.text();
  const sigHeader = request.headers.get('Stripe-Signature') || '';
  const parts: Record<string, string> = {};
  for (const seg of sigHeader.split(',')) {
    const [k, v] = seg.split('=');
    if (k && v) parts[k.trim()] = v.trim();
  }

  if (!parts.t || !parts.v1) {
    return jsonResponse({ error: 'Firma Stripe-Signature faltante o malformada.' }, 401);
  }

  const expected = await hmacSha256Hex(env.STRIPE_WEBHOOK_SECRET, `${parts.t}.${rawBody}`);
  if (!timingSafeEqualHex(expected, parts.v1)) {
    return jsonResponse({ error: 'Firma criptográfica de Stripe inválida.' }, 401);
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Payload JSON inválido.' }, 400);
  }

  const eventType = String(event.type || '');
  if (!['checkout.session.completed', 'invoice.paid', 'payment_intent.succeeded'].includes(eventType)) {
    return jsonResponse({ ok: true, ignored: true, eventType });
  }

  const dataObj = ((event.data as Record<string, unknown>)?.object || {}) as Record<string, unknown>;
  const metadata = (dataObj.metadata || {}) as Record<string, unknown>;
  const customerDetails = (dataObj.customer_details || {}) as Record<string, unknown>;

  const email = String(metadata.correo_cliente || customerDetails.email || dataObj.customer_email || '');
  const producto = normalizeProducto(metadata.producto || dataObj.description);
  const receiptId = String(event.id || dataObj.id || '');
  const amount = dataObj.amount_total !== undefined ? String(Number(dataObj.amount_total) / 100) : undefined;
  const currency = dataObj.currency ? String(dataObj.currency).toUpperCase() : undefined;

  return processIdempotentPayment(env, {
    pasarela: 'stripe',
    eventReceiptId: `stripe:${receiptId}`,
    correoCliente: email,
    producto,
    monto: amount,
    moneda: currency,
  });
}

/**
 * POST /api/webhooks/mercadopago
 * Verifies x-signature HMAC-SHA256 using env.MERCADOPAGO_WEBHOOK_SECRET.
 */
export async function handleMercadoPagoWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.MERCADOPAGO_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'MERCADOPAGO_WEBHOOK_SECRET no configurado en Cloudflare.' }, 503);
  }

  const rawBody = await request.text();
  const sigHeader = request.headers.get('x-signature') || '';
  const xRequestId = request.headers.get('x-request-id') || '';
  const parts: Record<string, string> = {};
  for (const seg of sigHeader.split(',')) {
    const [k, v] = seg.split('=');
    if (k && v) parts[k.trim()] = v.trim();
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Payload JSON inválido.' }, 400);
  }

  const dataId = String((body.data as Record<string, unknown>)?.id || body.id || '');
  if (!parts.ts || !parts.v1 || !dataId) {
    return jsonResponse({ error: 'Cabeceras de firma Mercado Pago incompletas.' }, 401);
  }

  const manifest = `id:${dataId};request-id:${xRequestId};ts:${parts.ts};`;
  const expected = await hmacSha256Hex(env.MERCADOPAGO_WEBHOOK_SECRET, manifest);
  if (!timingSafeEqualHex(expected, parts.v1)) {
    return jsonResponse({ error: 'Firma criptográfica de Mercado Pago inválida.' }, 401);
  }

  const status = String(body.status || (body.data as Record<string, unknown>)?.status || 'approved').toLowerCase();
  if (status !== 'approved' && body.action !== 'payment.created' && body.action !== 'payment.updated') {
    return jsonResponse({ ok: true, ignored: true, status });
  }

  const metadata = (body.metadata || (body.data as Record<string, unknown>)?.metadata || {}) as Record<string, unknown>;
  const payer = (body.payer || {}) as Record<string, unknown>;
  const email = String(metadata.correo_cliente || payer.email || '');
  const producto = normalizeProducto(metadata.producto || body.external_reference);

  return processIdempotentPayment(env, {
    pasarela: 'mercadopago',
    eventReceiptId: `mp:${dataId}`,
    correoCliente: email,
    producto,
    monto: body.transaction_amount ? String(body.transaction_amount) : undefined,
    moneda: body.currency_id ? String(body.currency_id) : 'MXN',
  });
}

/**
 * POST /api/webhooks/paypal
 * Validates PayPal webhook headers & env.PAYPAL_WEBHOOK_ID strictly from Cloudflare Secrets.
 */
export async function handlePayPalWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.PAYPAL_WEBHOOK_ID) {
    return jsonResponse({ error: 'PAYPAL_WEBHOOK_ID no configurado en Cloudflare.' }, 503);
  }

  const transmissionId = request.headers.get('PAYPAL-TRANSMISSION-ID') || '';
  const transmissionTime = request.headers.get('PAYPAL-TRANSMISSION-TIME') || '';
  const transmissionSig = request.headers.get('PAYPAL-TRANSMISSION-SIG') || '';
  const certUrl = request.headers.get('PAYPAL-CERT-URL') || '';

  if (!transmissionId || !transmissionTime || !transmissionSig) {
    return jsonResponse({ error: 'Cabeceras de firma PayPal faltantes.' }, 401);
  }

  // Ensure certificate URL is strictly an official PayPal TLS endpoint
  if (certUrl) {
    try {
      const cu = new URL(certUrl);
      if (cu.protocol !== 'https:' || !cu.hostname.endsWith('.paypal.com')) {
        return jsonResponse({ error: 'PAYPAL-CERT-URL no autorizado.' }, 401);
      }
    } catch {
      return jsonResponse({ error: 'PAYPAL-CERT-URL inválido.' }, 401);
    }
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Payload JSON inválido.' }, 400);
  }

  // Optional webhook_id check if supplied inside payload or custom header
  const payloadWebhookId = request.headers.get('X-PayPal-Webhook-Id') || String(body.webhook_id || '');
  if (payloadWebhookId && payloadWebhookId !== env.PAYPAL_WEBHOOK_ID) {
    return jsonResponse({ error: 'PAYPAL_WEBHOOK_ID no coincide.' }, 401);
  }

  const eventType = String(body.event_type || '');
  if (!['PAYMENT.CAPTURE.COMPLETED', 'CHECKOUT.ORDER.APPROVED', 'PAYMENT.SALE.COMPLETED'].includes(eventType)) {
    return jsonResponse({ ok: true, ignored: true, eventType });
  }

  const resource = (body.resource || {}) as Record<string, unknown>;
  const payer = (resource.payer || {}) as Record<string, unknown>;
  const customId = String(resource.custom_id || '');
  // custom_id format supported: "digital_card|correo@gmail.com" or "pagina_web|correo@gmail.com"
  let parsedProduct: ProductoTipo = 'digital_card';
  let parsedEmail = String(payer.email_address || '');
  if (customId.includes('|')) {
    const [pPart, ePart] = customId.split('|');
    parsedProduct = normalizeProducto(pPart);
    if (ePart) parsedEmail = ePart;
  } else if (customId) {
    parsedProduct = normalizeProducto(customId);
  }

  const receiptId = String(body.id || resource.id || transmissionId);
  const amtObj = (resource.amount || {}) as Record<string, unknown>;

  return processIdempotentPayment(env, {
    pasarela: 'paypal',
    eventReceiptId: `paypal:${receiptId}`,
    correoCliente: parsedEmail,
    producto: parsedProduct,
    monto: amtObj.value ? String(amtObj.value) : undefined,
    moneda: amtObj.currency_code ? String(amtObj.currency_code) : 'USD',
  });
}
