import "server-only";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/types";
import type { createServerSupabaseClient } from "@/lib/supabase/server";

/** Background work can run this long after the request; the token must outlive it. */
const MIN_TOKEN_LIFE_S = 360;

/**
 * A Supabase client for work that carries on after the response is sent
 * (Phase 4.2). It acts as the signed-in user (RLS applies) using their current
 * access token, and never touches cookies, so it can't refresh the session
 * behind the browser's back. A token close to expiry is refreshed first,
 * while the request can still send the new cookies back.
 */
export async function userTokenClient(supabase: ReturnType<typeof createServerSupabaseClient>) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  let {
    data: { session },
  } = await supabase.auth.getSession();
  if (session && (session.expires_at ?? 0) - Date.now() / 1000 < MIN_TOKEN_LIFE_S) {
    ({
      data: { session },
    } = await supabase.auth.refreshSession());
  }
  if (!session?.access_token) return null;
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${session.access_token}` } },
  });
}
