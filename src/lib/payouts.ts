import type { Database, Tables } from "@/integrations/supabase/types";

export type Payout = Tables<"payouts">;

// Postgres views are typed as all-nullable; these columns can never be null in owed_bookings.
type OwedRow = Database["public"]["Views"]["owed_bookings"]["Row"];
type OwedRequired =
  | "booking_id"
  | "price"
  | "paid_at"
  | "customer_id"
  | "service_name"
  | "shop_id"
  | "barber_id"
  | "barber_name"
  | "platform_pct"
  | "platform_cut"
  | "shop_cut";
export type OwedBooking = {
  [K in keyof OwedRow]: K extends OwedRequired ? NonNullable<OwedRow[K]> : OwedRow[K];
};

export const PAYOUT_STATUS: Record<string, { label: string; cls: string }> = {
  pending_transfer: { label: "待轉帳 / Pending", cls: "bg-accent/60 text-accent-foreground" },
  transferred: { label: "已轉帳 / Transferred", cls: "bg-cream text-foreground" },
  cancelled: { label: "已取消 / Cancelled", cls: "bg-secondary text-muted-foreground" },
};

export type Split = { count: number; gross: number; platform: number; shop: number };

export function sumOwed(rows: Pick<OwedBooking, "price" | "platform_cut" | "shop_cut">[]): Split {
  return rows.reduce<Split>(
    (t, r) => ({
      count: t.count + 1,
      gross: t.gross + r.price,
      platform: t.platform + r.platform_cut,
      shop: t.shop + r.shop_cut,
    }),
    { count: 0, gross: 0, platform: 0, shop: 0 },
  );
}
