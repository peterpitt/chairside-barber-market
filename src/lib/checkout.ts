import { supabase } from "@/integrations/supabase/client";

// Asks our server for a Stripe Checkout Session for one pending_payment booking and
// returns the hosted payment page URL. The server re-checks ownership and price.
export async function createCheckoutUrl(bookingId: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("請先登入 / Please log in");

  const res = await fetch("/api/bookings/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ booking_id: bookingId }),
  });
  const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !body?.url) {
    throw new Error(body?.error ?? "無法建立付款頁，請稍後再試 / Could not start checkout");
  }
  return body.url;
}
