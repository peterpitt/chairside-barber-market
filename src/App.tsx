import { useEffect } from "react";
import { Routes, Route, Link } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Toaster } from "@/components/ui/sonner";
import Index from "@/pages/Index";
import Login from "@/pages/Login";
import Barbers from "@/pages/Barbers";
import BarberDetail from "@/pages/BarberDetail";
import MyBookings from "@/pages/MyBookings";
import BookingSuccess from "@/pages/BookingSuccess";
import ShopOnboarding from "@/pages/ShopOnboarding";
import ShopBookings from "@/pages/ShopBookings";
import ShopEarnings from "@/pages/ShopEarnings";
import AdminPayouts from "@/pages/AdminPayouts";

const queryClient = new QueryClient();

function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      if (event !== "SIGNED_OUT") queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <Routes>
        <Route path="/" element={<Index />} />
        <Route path="/login" element={<Login />} />
        <Route path="/barbers" element={<Barbers />} />
        <Route path="/barbers/:id" element={<BarberDetail />} />
        <Route path="/bookings" element={<MyBookings />} />
        <Route path="/bookings/success" element={<BookingSuccess />} />
        <Route path="/shop" element={<ShopOnboarding />} />
        <Route path="/shop/bookings" element={<ShopBookings />} />
        <Route path="/shop/earnings" element={<ShopEarnings />} />
        <Route path="/admin/payouts" element={<AdminPayouts />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <Toaster />
    </QueryClientProvider>
  );
}
