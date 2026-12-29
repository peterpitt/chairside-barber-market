import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AdminLayout } from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errMessage } from "@/lib/errors";
import { money } from "@/lib/money";
import { PAYOUT_STATUS, sumOwed, type OwedBooking, type Payout } from "@/lib/payouts";
import { cn } from "@/lib/utils";

type Bank = { name: string | null; number: string | null };

const ALL = "all";
const day = (iso: string) => format(new Date(iso), "yyyy-MM-dd");

export default function AdminPayouts() {
  useDocumentTitle("撥款管理 — Barberly");
  return (
    <AdminLayout>
      <PayoutsBody />
    </AdminLayout>
  );
}

function PayoutsBody() {
  const [owed, setOwed] = useState<OwedBooking[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [banks, setBanks] = useState<Map<string, Bank>>(new Map());
  const [currency, setCurrency] = useState("twd");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [shop, setShop] = useState(ALL);
  const [customer, setCustomer] = useState(ALL);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    const [owedRes, payoutsRes, settingsRes] = await Promise.all([
      supabase.from("owed_bookings").select("*").order("paid_at", { ascending: false }),
      supabase.from("payouts").select("*").order("created_at", { ascending: false }),
      supabase.from("platform_settings").select("currency").limit(1).maybeSingle(),
    ]);
    const error = owedRes.error ?? payoutsRes.error;
    if (error) toast.error("讀取失敗 / Could not load", { description: errMessage(error) });

    const owedRows = (owedRes.data ?? []) as OwedBooking[];
    const payoutRows = payoutsRes.data ?? [];
    setOwed(owedRows);
    setPayouts(payoutRows);
    setChecked(new Set());
    if (settingsRes.data?.currency) setCurrency(settingsRes.data.currency);

    const shopIds = [...new Set(payoutRows.map((p) => p.shop_id))];
    if (shopIds.length > 0) {
      const { data } = await supabase
        .from("profiles")
        .select("id, bank_account_name, bank_account_number")
        .in("id", shopIds);
      setBanks(
        new Map(
          (data ?? []).map((p) => [
            p.id,
            { name: p.bank_account_name, number: p.bank_account_number },
          ]),
        ),
      );
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shops = useMemo(
    () => [...new Map(owed.map((r) => [r.shop_id, r.shop_name || "（未填店名）"]))],
    [owed],
  );
  const customers = useMemo(
    () => [...new Map(owed.map((r) => [r.customer_id, r.customer_email || r.customer_id]))],
    [owed],
  );
  const visible = useMemo(
    () =>
      owed.filter(
        (r) =>
          (shop === ALL || r.shop_id === shop) &&
          (customer === ALL || r.customer_id === customer) &&
          (!from || day(r.paid_at) >= from) &&
          (!to || day(r.paid_at) <= to),
      ),
    [owed, shop, customer, from, to],
  );

  // Only visible rows count, so a filter can never leave a hidden booking in the batch.
  const selected = visible.filter((r) => checked.has(r.booking_id));
  const selectedShop = selected[0]?.shop_id;
  const total = sumOwed(selected);

  function toggle(id: string, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectShopThisMonth() {
    const month = format(new Date(), "yyyy-MM");
    const rows = visible.filter((r) => r.shop_id === shop && day(r.paid_at).startsWith(month));
    setChecked(new Set(rows.map((r) => r.booking_id)));
    if (rows.length === 0) toast.info("這間店本月沒有待撥款項 / Nothing owed this month");
  }

  async function run(
    action: () => PromiseLike<{ error: { message: string } | null }>,
    success: string,
  ) {
    setBusy(true);
    const { error } = await action();
    setBusy(false);
    if (error) toast.error("操作失敗 / Failed", { description: errMessage(error) });
    else toast.success(success);
    await load();
    return !error;
  }

  async function build() {
    const ok = await run(
      () =>
        supabase.rpc("build_payout", {
          p_booking_ids: selected.map((r) => r.booking_id),
          ...(note.trim() ? { p_note: note.trim() } : {}),
        }),
      "已建立撥款 / Payout created",
    );
    if (ok) setNote("");
  }

  async function markTransferred(p: Payout) {
    const ref = window.prompt(
      `確認你已經在銀行轉帳 ${money(p.shop_cut, currency)} 給「${p.shop_name ?? "店家"}」。\n標記後不能取消。可填銀行交易序號（選填）：`,
      "",
    );
    if (ref === null) return;
    await run(
      () =>
        supabase.rpc("mark_payout_transferred", {
          p_payout_id: p.id,
          ...(ref.trim() ? { p_bank_reference: ref.trim() } : {}),
        }),
      "已標記為已轉帳 / Marked as transferred",
    );
  }

  async function cancel(p: Payout) {
    if (!window.confirm("取消這筆撥款？裡面的預約會回到待撥款清單。")) return;
    await run(
      () => supabase.rpc("cancel_payout", { p_payout_id: p.id }),
      "已取消撥款 / Payout cancelled",
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-20 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> 讀取中…
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-serif text-4xl">撥款管理 / Payouts</h1>
        <p className="mt-2 text-muted-foreground">
          勾選同一間店的待撥款預約，建立撥款；到銀行轉帳後，回來標記為已轉帳。這裡只做紀錄，不會真的轉錢。
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>待撥款 / Owed bookings</CardTitle>
          <CardDescription>客人已付款、還沒撥給店家的預約。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-secondary/40 p-3">
            <Filter label="店家 Shop" value={shop} onChange={setShop} options={shops} />
            <Filter
              label="客人 Customer"
              value={customer}
              onChange={setCustomer}
              options={customers}
            />
            <div className="space-y-1.5">
              <Label htmlFor="from" className="text-xs">
                付款日起 From
              </Label>
              <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="to" className="text-xs">
                付款日迄 To
              </Label>
              <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <Button
              variant="pillOutline"
              size="sm"
              className="px-4"
              onClick={selectShopThisMonth}
              disabled={shop === ALL}
              title={shop === ALL ? "先選一間店" : undefined}
            >
              全選此店本月欠款
            </Button>
          </div>

          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {owed.length === 0
                ? "目前沒有待撥款的預約。"
                : "沒有符合篩選條件的預約，請放寬條件。"}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>店家 Shop</TableHead>
                  <TableHead>理髮師 / 服務</TableHead>
                  <TableHead>客人 Customer</TableHead>
                  <TableHead>付款日 Paid</TableHead>
                  <TableHead className="text-right">金額 Price</TableHead>
                  <TableHead className="text-right">平台抽成</TableHead>
                  <TableHead className="text-right">店家應得</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((r) => {
                  // A payout is one bank transfer to one shop.
                  const otherShop = selectedShop !== undefined && r.shop_id !== selectedShop;
                  return (
                    <TableRow key={r.booking_id} className={cn(otherShop && "opacity-40")}>
                      <TableCell>
                        <Checkbox
                          aria-label={`選取 ${r.shop_name ?? ""} ${r.service_name}`}
                          checked={checked.has(r.booking_id)}
                          disabled={otherShop || busy}
                          onCheckedChange={(v) => toggle(r.booking_id, v === true)}
                        />
                      </TableCell>
                      <TableCell>{r.shop_name || "（未填店名）"}</TableCell>
                      <TableCell>
                        {r.barber_name}
                        <span className="block text-xs text-muted-foreground">
                          {r.service_name}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-48 truncate">{r.customer_email}</TableCell>
                      <TableCell>{day(r.paid_at)}</TableCell>
                      <TableCell className="text-right">{money(r.price, currency)}</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {money(r.platform_cut, currency)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {money(r.shop_cut, currency)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          <div className="flex flex-wrap items-end gap-4 rounded-2xl bg-cream px-4 py-3">
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <Total label="已選" value={`${total.count} 筆`} />
              <Total label="總額" value={money(total.gross, currency)} />
              <Total label="平台抽成" value={money(total.platform, currency)} />
              <Total label="店家應得" value={money(total.shop, currency)} strong />
            </dl>
            <Input
              aria-label="備註 Note"
              placeholder="備註（選填），例如：12 月撥款"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="ml-auto w-64 bg-card"
            />
            <Button
              variant="pill"
              className="px-6"
              onClick={build}
              disabled={busy || selected.length === 0}
            >
              建立撥款 / Build payout
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>撥款紀錄 / Payout ledger</CardTitle>
          <CardDescription>一筆撥款對應一次銀行轉帳。已轉帳的紀錄不能再更改。</CardDescription>
        </CardHeader>
        <CardContent>
          {payouts.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">還沒有撥款紀錄。</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>店家 Shop</TableHead>
                  <TableHead>匯款帳戶 Bank account</TableHead>
                  <TableHead>建立日 Created</TableHead>
                  <TableHead className="text-right">筆數</TableHead>
                  <TableHead className="text-right">總額</TableHead>
                  <TableHead className="text-right">平台抽成</TableHead>
                  <TableHead className="text-right">應轉帳</TableHead>
                  <TableHead>狀態 Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {payouts.map((p) => {
                  const bank = banks.get(p.shop_id);
                  const status = PAYOUT_STATUS[p.status];
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        {p.shop_name || "（未填店名）"}
                        {p.note && (
                          <span className="block text-xs text-muted-foreground">{p.note}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {bank?.number ? (
                          <>
                            {bank.name}
                            <span className="block text-xs text-muted-foreground">
                              {bank.number}
                            </span>
                          </>
                        ) : (
                          <span className="text-destructive">店家未填帳號</span>
                        )}
                      </TableCell>
                      <TableCell>{day(p.created_at)}</TableCell>
                      <TableCell className="text-right">{p.bookings_count}</TableCell>
                      <TableCell className="text-right">{money(p.gross, currency)}</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {money(p.platform_cut, currency)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {money(p.shop_cut, currency)}
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium",
                            status?.cls,
                          )}
                        >
                          {status?.label ?? p.status}
                        </span>
                        {p.marked_transferred_at && (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {day(p.marked_transferred_at)}
                            {p.bank_reference ? ` · ${p.bank_reference}` : ""}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {p.status === "pending_transfer" && (
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="pill"
                              size="sm"
                              className="px-4"
                              onClick={() => markTransferred(p)}
                              disabled={busy}
                            >
                              標記為已轉帳
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive"
                              onClick={() => cancel(p)}
                              disabled={busy}
                            >
                              取消
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-52 bg-card" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>全部 / All</SelectItem>
          {options.map(([id, name]) => (
            <SelectItem key={id} value={id}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn(strong && "font-semibold")}>{value}</dd>
    </div>
  );
}
