import { NextResponse } from "next/server";

import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * Email confirmation link lands here (Phase 3.11): exchange the one-time code
 * for a session, then go Home (onboarding runs from there). On any failure,
 * send the user to log in; their email is already confirmed by Supabase.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (code) {
    const supabase = createServerSupabaseClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/", url.origin));
  }
  // Expired or used link (Supabase adds ?error=…): say so. Otherwise the email
  // is confirmed (Supabase did that before redirecting); just sign in.
  const login = new URL("/login", url.origin);
  login.searchParams.set(url.searchParams.get("error") ? "link" : "confirmed", url.searchParams.get("error") ? "expired" : "1");
  return NextResponse.redirect(login);
}
