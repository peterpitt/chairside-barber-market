import type { VercelRequest, VercelResponse } from "@vercel/node";
// NOTE the .js extension: "type": "module" + per-file transpile on Vercel needs it.
import { getSupabaseAdmin } from "../_supabaseAdmin.js";
import { getStripe, toStripeAmount } from "../_stripe.js";

type BookingForCheckout = {
  id: string;
  customer_id: string;
  status: string;
  price: number;
  services: { name: string; barber_id: string; barbers: { name: string } | null } | null;
  booking_slots: { bookable_slots: { starts_at: string } | null }[];
};

// POST /api/bookings/checkout  { booking_id }  + Authorization: Bearer <supabase access token>
// Creates a Stripe Checkout Session for the caller's own pending_payment booking.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "method not allowed" });

  try {
    const bookingId = (req.body as { booking_id?: unknown } | undefined)?.booking_id;
    if (typeof bookingId !== "string" || !bookingId) {
      return res.status(400).json({ error: "booking_id is required" });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // This client bypasses RLS, so ownership is checked here, explicitly.
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ error: "請先登入 / Please log in" });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !auth.user) return res.status(401).json({ error: "請先登入 / Please log in" });

    // The price is the SNAPSHOT stored on the booking — never a value from the client.
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .select(
        "id, customer_id, status, price, services(name, barber_id, barbers(name)), booking_slots(bookable_slots(starts_at))",
      )
      .eq("id", bookingId)
      .maybeSingle();
    if (error) throw error;
    const booking = data as unknown as BookingForCheckout | null;

    if (!booking || booking.customer_id !== auth.user.id) {
      return res.status(404).json({ error: "找不到這筆預約 / Booking not found" });
    }
    if (booking.status !== "pending_payment" || !booking.services || booking.price <= 0) {
      return res.status(409).json({ error: "這筆預約目前不能付款 / Booking is not payable" });
    }

    const starts = booking.booking_slots.map((s) => Date.parse(s.bookable_slots?.starts_at ?? ""));
    if (starts.length === 0 || !(Math.min(...starts) > Date.now())) {
      return res
        .status(409)
        .json({ error: "預約時間已過，請重新預約 / This time has passed, please book again" });
    }

    const { data: settings, error: settingsError } = await supabaseAdmin
      .from("platform_settings")
      .select("currency")
      .single();
    if (settingsError) throw settingsError;
    const currency = String(settings.currency).toLowerCase();

    // Built from the request's own host, not the caller-supplied Origin header.
    const host = req.headers["x-forwarded-host"] ?? req.headers.host;
    const proto = req.headers["x-forwarded-proto"] ?? "https";
    const origin = `${proto}://${host}`;

    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency,
            product_data: {
              name: `${booking.services.name} @ ${booking.services.barbers?.name ?? "Barberly"}`,
            },
            unit_amount: toStripeAmount(booking.price, currency),
          },
          quantity: 1,
        },
      ],
      // booking_id is the only join key the webhook needs.
      metadata: { booking_id: booking.id, customer_id: booking.customer_id },
      client_reference_id: booking.id,
      // Stripe's minimum is 30 minutes; one extra minute avoids clock-skew rejections.
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      success_url: `${origin}/bookings/success?booking_id=${booking.id}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/bookings`,
    });

    return res.status(200).json({ url: session.url });
  } catch (err) {
    console.error("[checkout]", err);
    return res.status(500).json({ error: "無法建立付款頁，請稍後再試 / Could not start checkout" });
  }
}
