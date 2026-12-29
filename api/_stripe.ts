import Stripe from "stripe";

let client: Stripe | undefined;

export function getStripe(): Stripe {
  if (client) return client;
  const key = process.env["STRIPE_SECRET_KEY"]?.trim();
  if (!key) throw new Error("Missing server env: STRIPE_SECRET_KEY");
  client = new Stripe(key);
  return client;
}

// Stripe's zero-decimal currencies. TWD is NOT one of them: it is 2-decimal in Stripe,
// so NT$300 must be sent as 30000. platform_settings.currency_minor_units is for DISPLAY
// only and must not be used for this.
const ZERO_DECIMAL = new Set([
  "bif",
  "clp",
  "djf",
  "gnf",
  "jpy",
  "kmf",
  "krw",
  "mga",
  "pyg",
  "rwf",
  "vnd",
  "vuv",
  "xaf",
  "xof",
  "xpf",
]);

export function toStripeAmount(price: number, currency: string): number {
  return price * (ZERO_DECIMAL.has(currency.toLowerCase()) ? 1 : 100);
}
