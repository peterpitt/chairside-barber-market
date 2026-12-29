import type Stripe from "stripe";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getSupabaseAdmin } from "../_supabaseAdmin.js";
import { getStripe } from "../_stripe.js";

// The signature is an HMAC over the exact bytes Stripe sent, so the body must not be parsed.
export const config = { api: { bodyParser: false } };

async function rawBody(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks);
}

// POST /api/stripe/webhook — the ONLY place a booking becomes `paid`.
// It records status + paid_at + the PaymentIntent id. No split, no payout_id (that is M2.2).
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "method not allowed" });

  const secret = process.env["STRIPE_WEBHOOK_SECRET"]?.trim();
  if (!secret) {
    console.error("[webhook] Missing server env: STRIPE_WEBHOOK_SECRET");
    return res.status(500).json({ error: "webhook not configured" });
  }
  const signature = req.headers["stripe-signature"];
  if (typeof signature !== "string") {
    return res.status(400).json({ error: "missing stripe-signature" });
  }

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(await rawBody(req), signature, secret);
  } catch (err) {
    console.error("[webhook] signature verification failed", err);
    return res.status(400).json({ error: "signature verification failed" });
  }

  if (event.type !== "checkout.session.completed") return res.status(200).json({ received: true });
  const session = event.data.object;
  if (session.payment_status !== "paid") return res.status(200).json({ received: true });

  const bookingId = session.metadata?.["booking_id"];
  if (!bookingId) {
    console.error("[webhook] missing booking_id metadata", session.id);
    return res.status(400).json({ error: "missing booking_id metadata" });
  }
  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);

  try {
    const supabaseAdmin = getSupabaseAdmin();
    // The status guard makes a re-delivered event match zero rows.
    const { data: flipped, error } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "paid",
        paid_at: new Date().toISOString(),
        stripe_payment_intent_id: paymentIntentId,
      })
      .eq("id", bookingId)
      .eq("status", "pending_payment")
      .select("id");
    if (error) throw error;

    if (!flipped?.length) {
      const { data: current, error: readError } = await supabaseAdmin
        .from("bookings")
        .select("status, stripe_payment_intent_id")
        .eq("id", bookingId)
        .maybeSingle();
      if (readError) throw readError;
      if (current?.stripe_payment_intent_id !== paymentIntentId) {
        // Money arrived for a booking that is cancelled, deleted or already paid by another payment.
        console.error("[webhook] NEEDS MANUAL REFUND", {
          bookingId,
          paymentIntentId,
          status: current?.status ?? "missing",
        });
      }
    }
    return res.status(200).json({ received: true });
  } catch (err) {
    // A non-2xx makes Stripe retry, so a database outage does not lose a payment.
    console.error("[webhook] database update failed", err);
    return res.status(500).json({ error: "temporary failure" });
  }
}
