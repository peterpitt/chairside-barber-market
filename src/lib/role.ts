// Canonical role values for the whole app: customer | shop | admin.
// The sign-up / "Become a shop" paths only ever write customer | shop;
// admin is promoted later via a one-off migration (M2.1 prereq), never self-served.
export type Role = "customer" | "shop" | "admin";

// Where to send a user after auth, branched on their profiles.role.
export function roleHome(role: string | null | undefined): string {
  if (role === "shop") return "/shop";
  if (role === "admin") return "/admin/payouts";
  return "/barbers";
}
