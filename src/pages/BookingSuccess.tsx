import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SiteHeader } from "@/components/SiteHeader";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";

const POLL_MS = 1500;
const MAX_POLLS = 40; // about one minute

type View = "waiting" | "paid" | "cancelled" | "slow" | "missing";

// Stripe redirects here after payment. This page only READS the booking: the webhook is
// the single writer of `paid`, because a customer can close the tab before returning.
export default function BookingSuccess() {
  useDocumentTitle("付款結果 — Barberly");
  const [params] = useSearchParams();
  const bookingId = params.get("booking_id");
  const [view, setView] = useState<View>(bookingId ? "waiting" : "missing");

  useEffect(() => {
    if (!bookingId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;

    async function poll() {
      const { data } = await supabase
        .from("bookings")
        .select("status")
        .eq("id", bookingId!)
        .maybeSingle();
      if (stopped) return;
      if (data?.status === "paid") return setView("paid");
      if (data?.status === "cancelled") return setView("cancelled");
      polls += 1;
      if (polls >= MAX_POLLS) return setView("slow");
      timer = setTimeout(() => void poll(), POLL_MS);
    }

    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [bookingId]);

  const content = {
    waiting: {
      icon: <Loader2 className="h-12 w-12 animate-spin text-muted-foreground" />,
      title: "付款處理中…",
      body: "正在等待付款確認，通常幾秒內就會完成。/ Confirming your payment…",
    },
    paid: {
      icon: <CheckCircle2 className="h-12 w-12 text-gold" />,
      title: "預約成功！",
      body: "付款已確認，時段已為你保留。/ Payment confirmed — you're booked.",
    },
    cancelled: {
      icon: <XCircle className="h-12 w-12 text-destructive" />,
      title: "這筆預約已取消",
      body: "如果你已經付款，請聯絡平台處理退款。/ This booking was cancelled.",
    },
    slow: {
      icon: <Clock className="h-12 w-12 text-muted-foreground" />,
      title: "還在確認付款",
      body: "確認時間比平常久。請不要重複付款，稍後到「我的預約」查看狀態。/ Still confirming — please don't pay again.",
    },
    missing: {
      icon: <XCircle className="h-12 w-12 text-muted-foreground" />,
      title: "找不到預約資訊",
      body: "請到「我的預約」查看狀態。/ No booking to show.",
    },
  }[view];

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader active="bookings" />
      <main className="mx-auto max-w-xl px-5 py-24 text-center">
        <div className="flex justify-center">{content.icon}</div>
        <h1 className="mt-6 font-serif text-4xl">{content.title}</h1>
        <p className="mt-3 text-muted-foreground">{content.body}</p>
        <Button asChild variant="pill" className="mt-8 px-6">
          <Link to="/bookings">我的預約 / My bookings</Link>
        </Button>
      </main>
    </div>
  );
}
