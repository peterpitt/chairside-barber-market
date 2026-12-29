import { useEffect, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { SiteHeader } from "@/components/SiteHeader";
import { useProfile } from "@/hooks/useProfile";

// Route guard for /admin/*. This is UX only: the real control is RLS plus the
// is_admin() check inside every payout RPC.
export function AdminLayout({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { user, profile, loading } = useProfile();
  const isAdmin = profile?.role === "admin";

  useEffect(() => {
    if (loading || isAdmin) return;
    navigate(user ? "/barbers" : "/login", { replace: true });
  }, [loading, isAdmin, user, navigate]);

  if (loading || !isAdmin) return null;

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader active="payouts" />
      <main className="mx-auto max-w-7xl px-5 py-10 md:px-8">{children}</main>
    </div>
  );
}
