export type Modality =
  | "virtual"
  | "nfc"
  | "web"
  | "bundle_2x1_virtual"
  | "bundle_2x1_nfc"
  | "llavero"
  | "llavero_renewal"
  | "courtesy_2x1";

export type ThemeName = "corporativo" | "minimalista" | "creativo" | "ejecutivo" | "industrial";

export interface ClientSessionUser {
  id: string;
  email: string;
  role: string;
  google_sub: string | null;
  legal_full_name: string | null;
  phone_country_code: string | null;
  phone_number: string | null;
  account_plan: string | null;
  is_courtesy: number;
  registration_completed: number;
  status: string;
  vencimiento_web: string | null;
  vencimiento_tarjeta: string | null;
  vencimiento_nfc: string | null;
  vencimiento_llavero: string | null;
}

export interface PlatformPrices {
  virtual_mxn: number;
  virtual_usd: number;
  nfc_mxn: number;
  nfc_usd: number;
  llavero_mxn: number;
  llavero_usd: number;
  web_mxn: number;
  web_usd: number;
  bundle_2x1_mxn: number;
  bundle_2x1_usd: number;
  promo_2x1_exclusive: boolean;
  promo_2x1_active: boolean;
  promo_2x1_valid_until: string;
}

export interface PaymentGatewayConfig {
  paypal_active: boolean;
  paypal_me_handle: string;
  paypal_business_email: string;
  paypal_currency_note: string;
  mercadopago_enabled: boolean;
  mercadopago_status: "future_ready" | "active";
  stripe_enabled: boolean;
  stripe_status: "future_ready" | "active";
}
