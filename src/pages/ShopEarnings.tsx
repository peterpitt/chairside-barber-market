import { useEffect, useState } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ShopLayout } from "@/components/ShopLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errMessage } from "@/lib/errors";
import { money } from "@/lib/money";
import { PAYOUT_STATUS, sumOwed, type OwedBooking, type Payout } from "@/lib/payouts";
import { cn } from "@/lib/utils";

type PaidBooking = {
  id: string;
  price: number;
  paid_at: string | null;
  payout_id: string | null;
  services: { name: string; barbers: { name: string } | null } | null;
};

const day = (iso: string) => format(new Date(iso), "yyyy-MM-dd");

export default function ShopEarnings() {
  useDocumentTitle("收入 — Barberly");
  return <ShopLayout>{({ userId }) => <EarningsBody shopId={userId} />}</ShopLayout>;
}

// Read-only mirror of the admin's numbers, limited to this shop by RLS and by shop_id.
function EarningsBody({ shopId }: { shopId: string }) {
  const [owed, setOwed] = useState<OwedBooking[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [settled, setSettled] = useState<PaidBooking[]>([]);
  const [currency, setCurrency] = useState("twd");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      const [owedRes, payoutsRes, bookingsRes, settingsRes] = await Promise.all([
        supabase
          .from("owed_bookings")
          .select("*")
          .eq("shop_id", shopId)
          .order("paid_at", { ascending: false }),
        // A cancelled payout's bookings are already back in the owed list.
        supabase
          .from("payouts")
          .select("*")
          .eq("shop_id", shopId)
          .neq("status", "cancelled")
          .order("created_at", { ascending: false }),
        supabase
          .from("bookings")
          .select(
            "id, price, paid_at, payout_id, services!inner(name, barbers!inner(name, shop_id))",
          )
          .eq("services.barbers.shop_id", shopId)
          .eq("status", "paid")
          .not("payout_id", "is", null)
          .order("paid_at", { ascending: false }),
        supabase.from("platform_settings").select("currency").limit(1).maybeSingle(),
      ]);
      const error = owedRes.error ?? payoutsRes.error ?? bookingsRes.error;
      if (error) toast.error("讀取收入失敗 / Could not load", { description: errMessage(error) });
      setOwed((owedRes.data ?? []) as OwedBooking[]);
      setPayouts(payoutsRes.data ?? []);
      setSettled((bookingsRes.data ?? []) as unknown as PaidBooking[]);
      if (settingsRes.data?.currency) setCurrency(settingsRes.data.currency);
      setLoading(false);
    })();
  }, [shopId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> 讀取中…
      </div>
    );
  }

  const owedTotal = sumOwed(owed);
  const sum = (k: "gross" | "platform_cut" | "shop_cut" | "bookings_count") =>
    payouts.reduce((t, p) => t + p[k], 0);
  const received = payouts
    .filter((p) => p.status === "transferred")
    .reduce((t, p) => t + p.shop_cut, 0);
  const month = format(new Date(), "yyyy-MM");
  const thisMonth = [...owed, ...settled].filter(
    (b) => b.paid_at && day(b.paid_at).startsWith(month),
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-serif text-4xl">收入 / Earnings</h1>
        <p className="mt-2 text-muted-foreground">
          平台會分批結算並撥款給你 / We settle and pay out your earnings in batches.
        </p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="累計你的收入 / Your earnings"
          value={money(owedTotal.shop + sum("shop_cut"), currency)}
          hint={`總額 ${money(owedTotal.gross + sum("gross"), currency)}，平台抽成 ${money(owedTotal.platform + sum("platform_cut"), currency)}`}
        />
        <Stat
          label="尚未撥款 / Owed"
          value={money(owedTotal.shop, currency)}
          hint={`${owedTotal.count} 筆預約`}
        />
        <Stat label="已收到 / Received" value={money(received, currency)} hint="平台已完成轉帳" />
        <Stat
          label="本月已付款預約 / This month"
          value={`${thisMonth.length} 筆`}
          hint={`總額 ${money(
            thisMonth.reduce((t, b) => t + b.price, 0),
            currency,
          )}`}
        />
      </dl>

      <Card>
        <CardHeader>
          <CardTitle>尚未撥款 / Owed</CardTitle>
          <CardDescription>客人已付款，平台還沒排入撥款。</CardDescription>
        </CardHeader>
        <CardContent>
          {owed.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">目前沒有尚未撥款的預約。</p>
          ) : (
            <ul className="divide-y rounded-2xl border">
              {owed.map((r) => (
                <li
                  key={r.booking_id}
                  className="flex flex-wrap items-center gap-x-4 px-4 py-3 text-sm"
                >
                  <span className="font-medium">{r.barber_name}</span>
                  <span className="text-muted-foreground">
                    {r.service_name} · {day(r.paid_at)}
                  </span>
                  <span className="ml-auto text-muted-foreground">
                    {money(r.price, currency)} − 抽成 {money(r.platform_cut, currency)}
                  </span>
                  <span className="font-medium">{money(r.shop_cut, currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>已納入撥款 / In a payout</CardTitle>
          <CardDescription>「待轉帳」表示平台已結算，但款項還沒轉出。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {payouts.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">還沒有撥款紀錄。</p>
          ) : (
            payouts.map((p) => {
              const status = PAYOUT_STATUS[p.status];
              return (
                <div key={p.id} className="rounded-2xl border p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", status?.cls)}
                    >
                      {status?.label ?? p.status}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {p.marked_transferred_at
                        ? `轉帳日 ${day(p.marked_transferred_at)}`
                        : `建立日 ${day(p.created_at)}`}
                      {p.note ? ` · ${p.note}` : ""}
                    </span>
                    <span className="ml-auto font-serif text-xl">
                      {money(p.shop_cut, currency)}
                    </span>
                  </div>
                  <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
                    {settled
                      .filter((b) => b.payout_id === p.id)
                      .map((b) => (
                        <li key={b.id} className="flex justify-between gap-4">
                          <span>
                            {b.services?.barbers?.name} · {b.services?.name}
                            {b.paid_at ? ` · ${day(b.paid_at)}` : ""}
                          </span>
                          <span>{money(b.price, currency)}</span>
                        </li>
                      ))}
                  </ul>
                  <p className="mt-3 border-t pt-2 text-right text-xs text-muted-foreground">
                    總額 {money(p.gross, currency)} − 平台抽成 {money(p.platform_cut, currency)}
                  </p>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-2xl bg-cream p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-serif text-2xl">{value}</dd>
      <dd className="mt-1 text-xs text-muted-foreground">{hint}</dd>
    </div>
  );
}
