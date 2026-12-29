import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// SERVER-ONLY service-role client: it bypasses RLS. Files starting with "_" are not
// exposed as routes by Vercel. Never import this from src/ and never give the key a
// VITE_ prefix (Vite would inline it into the browser bundle).
let client: SupabaseClient | undefined;

export function getSupabaseAdmin(): SupabaseClient {
  if (client) return client;

  // The URL is public, so the VITE_ copy that is already in Vercel is reused.
  const url = (process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"])?.trim();
  const key = process.env["SUPABASE_SECRET_KEY"]?.trim();
  if (!url || !key) {
    throw new Error(
      `Missing server env: ${!url ? "VITE_SUPABASE_URL " : ""}${!key ? "SUPABASE_SECRET_KEY" : ""}`,
    );
  }

  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      // sb_secret_… keys are opaque strings, not JWTs: send them only as `apikey`.
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
  return client;
}
