// @vitest-environment node
import { Readable } from "node:stream";
import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "whsec_test_only";
const state = vi.hoisted(() => ({
  booking: null as Record<string, unknown> | null,
  userId: "cust-1" as string | null,
  dbError: null as Error | null,
  sessionArgs: null as Record<string, unknown> | null,
}));

// A tiny stand-in for the two query shapes the handlers use.
vi.mock("../../api/_supabaseAdmin.js", () => ({
  getSupabaseAdmin: () => ({
    auth: {
      getUser: async () => ({
        data: { user: state.userId ? { id: state.userId } : null },
        error: null,
      }),
    },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => ((patch = p), q),
        eq: (k: string, v: unknown) => ((filters[k] = v), q),
        single: async () => ({ data: { currency: "twd" }, error: null }),
        maybeSingle: async () => ({ data: state.booking, error: state.dbError }),
        then: (resolve: (r: unknown) => void) => {
          if (state.dbError) return resolve({ data: null, error: state.dbError });
          const hit =
            table === "bookings" && state.booking && state.booking["status"] === filters["status"];
          if (hit && patch) Object.assign(state.booking!, patch);
          resolve({ data: hit ? [{ id: state.booking!["id"] }] : [], error: null });
        },
      };
      return q;
    },
  }),
}));
vi.mock("../../api/_stripe.js", async (original) => {
  const real = await original<typeof import("../../api/_stripe")>();
  const stripe = new Stripe("sk_test_unit");
  stripe.checkout.sessions.create = (async (args: Record<string, unknown>) => {
    state.sessionArgs = args;
    return { url: "https://checkout.stripe.com/x" };
  }) as unknown as typeof stripe.checkout.sessions.create;
  return { ...real, getStripe: () => stripe };
});

import checkout from "../../api/bookings/checkout";
import webhook from "../../api/stripe/webhook";
import { toStripeAmount } from "../../api/_stripe";

function response() {
  const r = {
    code: 0,
    body: null as unknown,
    status: (c: number) => ((r.code = c), r),
    json: (b: unknown) => ((r.body = b), r),
  };
  return r;
}
async function callCheckout(body: unknown, token = "t") {
  const res = response();
  const headers = { host: "app.test", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  await checkout({ method: "POST", headers, body } as never, res as never);
  return res;
}
async function callWebhook(object: Record<string, unknown>, { badSignature = false } = {}) {
  const payload = JSON.stringify({
    id: "evt_1",
    object: "event",
    type: "checkout.session.completed",
    data: { object },
  });
  const sig = new Stripe("sk_test_unit").webhooks.generateTestHeaderString({
    payload,
    secret: badSignature ? "whsec_wrong" : SECRET,
  });
  const req = Object.assign(Readable.from([Buffer.from(payload)]), {
    method: "POST",
    headers: { "stripe-signature": sig },
  });
  const res = response();
  await webhook(req as never, res as never);
  return res;
}
const slotAt = (ms: number) => [
  { bookable_slots: { starts_at: new Date(Date.now() + ms).toISOString() } },
];
const paid = {
  id: "cs_1",
  payment_status: "paid",
  payment_intent: "pi_1",
  metadata: { booking_id: "b1" },
};

beforeEach(() => {
  process.env["STRIPE_WEBHOOK_SECRET"] = SECRET;
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(state, {
    booking: {
      id: "b1",
      customer_id: "cust-1",
      status: "pending_payment",
      price: 300,
      services: { name: "剪髮", barber_id: "x", barbers: { name: "Alex" } },
      booking_slots: slotAt(3_600_000),
    },
    userId: "cust-1",
    dbError: null,
    sessionArgs: null,
  });
});

describe("checkout", () => {
  it("bills NT$300 as 30000 because TWD is 2-decimal in Stripe", async () => {
    const res = await callCheckout({ booking_id: "b1" });
    expect(res.code).toBe(200);
    const args = state.sessionArgs as unknown as Stripe.Checkout.SessionCreateParams;
    expect(args.line_items![0]!.price_data!.unit_amount).toBe(30000);
    expect(args.metadata).toEqual({ booking_id: "b1", customer_id: "cust-1" });
    expect(args.success_url).toContain("https://app.test/bookings/success?booking_id=b1");
    expect(toStripeAmount(300, "JPY")).toBe(300);
  });
  it("refuses signed-out callers, other people's bookings, paid, unpriced and past bookings", async () => {
    expect((await callCheckout({ booking_id: "b1" }, "")).code).toBe(401);
    state.userId = "someone-else";
    expect((await callCheckout({ booking_id: "b1" })).code).toBe(404);
    state.userId = "cust-1";
    state.booking!["status"] = "paid";
    expect((await callCheckout({ booking_id: "b1" })).code).toBe(409);
    Object.assign(state.booking!, { status: "pending_payment", price: 0 });
    expect((await callCheckout({ booking_id: "b1" })).code).toBe(409);
    Object.assign(state.booking!, { price: 300, booking_slots: slotAt(-3_600_000) });
    expect((await callCheckout({ booking_id: "b1" })).code).toBe(409);
    expect(state.sessionArgs).toBeNull();
  });
});

describe("webhook", () => {
  it("marks the booking paid once and ignores a redelivery", async () => {
    expect((await callWebhook(paid)).code).toBe(200);
    expect(state.booking).toMatchObject({ status: "paid", stripe_payment_intent_id: "pi_1" });
    const paidAt = state.booking!["paid_at"];
    expect((await callWebhook(paid)).code).toBe(200);
    expect(state.booking!["paid_at"]).toBe(paidAt);
    expect(console.error).not.toHaveBeenCalled();
  });
  it("rejects a forged signature", async () => {
    expect((await callWebhook(paid, { badSignature: true })).code).toBe(400);
    expect(state.booking!["status"]).toBe("pending_payment");
  });
  it("ignores an unpaid session", async () => {
    expect((await callWebhook({ ...paid, payment_status: "unpaid" })).code).toBe(200);
    expect(state.booking!["status"]).toBe("pending_payment");
  });
  it("flags money received for a cancelled booking", async () => {
    state.booking!["status"] = "cancelled";
    expect((await callWebhook(paid)).code).toBe(200);
    expect(console.error).toHaveBeenCalledWith("[webhook] NEEDS MANUAL REFUND", expect.anything());
  });
  it("returns 500 on a database error so Stripe retries", async () => {
    state.dbError = new Error("down");
    expect((await callWebhook(paid)).code).toBe(500);
  });
});
