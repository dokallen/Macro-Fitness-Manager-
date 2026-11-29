import { NextResponse } from "next/server";

import { createServerSupabaseClient } from "@/lib/supabase/server";

/** Only same-site paths ("/settings"), never another site ("//evil.com"). */
function safeNext(v: string | null): string {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/";
}

/**
 * Email links land here (Phase 3.11): sign-up confirmation and email change.
 * - ?code=… → exchange for a session, then go to `next` (Home by default).
 * - ?message=… → first of two email-change links accepted; the other address
 *   still needs its link. Back to `next` with a note.
 * - ?error=… → link expired or already used.
 * - nothing → Supabase already confirmed; sign in.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const to = (path: string, params: Record<string, string> = {}) => {
    const u = new URL(path, url.origin);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return NextResponse.redirect(u);
  };

  const code = url.searchParams.get("code");
  if (code) {
    const supabase = createServerSupabaseClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return to(next, next === "/settings" ? { email: "changed" } : {});
  }
  if (url.searchParams.get("message")) return to(next === "/" ? "/login" : next, { email: "half" });
  if (url.searchParams.get("error")) return to("/login", { link: "expired" });
  return to("/login", { confirmed: "1" });
}
