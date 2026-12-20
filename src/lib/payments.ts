import type { Modality, PaymentGatewayConfig, PlatformPrices } from "../types";
import { nowIso, safeJsonParse } from "./utils";

export const DEFAULT_PRICES: PlatformPrices = {
  virtual_mxn: 70,
  virtual_usd: 5,
  nfc_mxn: 250,
  nfc_usd: 15,
  llavero_mxn: 150,
  llavero_usd: 9,
  web_mxn: 150,
  web_usd: 10,
  bundle_2x1_mxn: 100,
  bundle_2x1_usd: 7,
  promo_2x1_exclusive: true,
  promo_2x1_active: true,
  promo_2x1_valid_until: "2029-12-31",
};

export const DEFAULT_GATEWAYS: PaymentGatewayConfig = {
  paypal_active: true,
  paypal_me_handle: "waltermediastudio",
  paypal_business_email: "pagos@waltermediastudio.com",
  paypal_currency_note:
    "Los pagos internacionales se procesan en USD a través de PayPal. La conversión desde tu moneda local es aplicada automáticamente por PayPal o tu banco emisor.",
  mercadopago_enabled: false,
  mercadopago_status: "future_ready",
  stripe_enabled: false,
  stripe_status: "future_ready",
};

export async function getPlatformPrices(db: D1Database): Promise<PlatformPrices> {
  const row = await db.prepare("SELECT value FROM platform_settings WHERE key = 'prices_json'").first<{ value: string }>();
  return { ...DEFAULT_PRICES, ...safeJsonParse<Partial<PlatformPrices>>(row?.value, {}) };
}

export async function getGatewayConfig(db: D1Database): Promise<PaymentGatewayConfig> {
  const row = await db
    .prepare("SELECT value FROM platform_settings WHERE key = 'payment_gateways_json'")
    .first<{ value: string }>();
  return { ...DEFAULT_GATEWAYS, ...safeJsonParse<Partial<PaymentGatewayConfig>>(row?.value, {}) };
}

export function resolvePriceForModality(prices: PlatformPrices, modality: Modality): { mxn: number; usd: number; label: string } {
  switch (modality) {
    case "virtual":
      return { mxn: prices.virtual_mxn, usd: prices.virtual_usd, label: "Tarjeta Virtual (365 días)" };
    case "nfc":
      return { mxn: prices.nfc_mxn, usd: prices.nfc_usd, label: "Tarjeta NFC Física + Digital (365 días)" };
    case "llavero":
    case "llavero_renewal":
      return { mxn: prices.llavero_mxn, usd: prices.llavero_usd, label: "Llavero NFC (365 días)" };
    case "web":
      return { mxn: prices.web_mxn, usd: prices.web_usd, label: "Página Web / Mini Sitio Web (365 días)" };
    case "bundle_2x1_virtual":
    case "bundle_2x1_nfc":
      return {
        mxn: prices.bundle_2x1_mxn,
        usd: prices.bundle_2x1_usd,
        label: "Paquete Integral 2x1 (Página Web 365d + Tarjeta 395d)",
      };
    default:
      return { mxn: 0, usd: 0, label: "Cortesía Gratuita 30 días" };
  }
}

export async function generatePayPalEmailLink(
  env: Env,
  modality: Modality,
  customerEmail: string
): Promise<{ payment_url: string; amount_usd: number; amount_mxn: number; email_sent: boolean; note: string }> {
  const prices = await getPlatformPrices(env.digital);
  const cfg = await getGatewayConfig(env.digital);
  const info = resolvePriceForModality(prices, modality);

  const handle = (cfg.paypal_me_handle || "waltermediastudio").replace(/[^a-zA-Z0-9._-]/g, "");
  const paymentUrl = `https://www.paypal.com/paypalme/${handle}/${info.usd.toFixed(2)}USD`;

  await env.digital
    .prepare(
      `INSERT INTO payment_links (id, gateway, modality, customer_email, amount_mxn, amount_usd, currency, payment_url, status, created_by, created_at)
       VALUES (?, 'paypal', ?, ?, ?, ?, 'USD', ?, 'sent', 'client_self_checkout', ?)`
    )
    .bind(
      crypto.randomUUID(),
      modality,
      customerEmail.trim().toLowerCase(),
      info.mxn,
      info.usd,
      paymentUrl,
      nowIso()
    )
    .run();

  let emailSent = false;
  if (env.RESEND_API_KEY) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: "DIGITAL CARD <pagos@waltermediastudio.com>",
          to: [customerEmail.trim().toLowerCase()],
          subject: `Tu enlace de pago PayPal — ${info.label}`,
          text: `Hola, completa tu pago internacional de DIGITAL CARD (${info.label}) por $${info.usd.toFixed(2)} USD aquí: ${paymentUrl}\n\n${cfg.paypal_currency_note}`,
        }),
      });
      emailSent = res.ok;
    } catch {
      emailSent = false;
    }
  }

  return {
    payment_url: paymentUrl,
    amount_usd: info.usd,
    amount_mxn: info.mxn,
    email_sent: emailSent,
    note: cfg.paypal_currency_note,
  };
}
