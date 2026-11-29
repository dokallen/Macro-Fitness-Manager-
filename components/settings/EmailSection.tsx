"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Note after an email-change link (from /auth/callback). */
function ChangeNote() {
  const p = useSearchParams().get("email");
  if (p === "changed") return <p style={{ fontSize: 12, color: "var(--accent2)", marginBottom: 8 }}>Email changed.</p>;
  if (p === "half")
    return (
      <p style={{ fontSize: 12, color: "var(--text2)", marginBottom: 8 }}>
        One link confirmed. Tap the link in your other inbox to finish.
      </p>
    );
  return null;
}

/**
 * Settings: change the sign-in email (Phase 3.11). Supabase emails a
 * confirmation link (to both the current and new address when the project
 * requires both); the change applies once confirmed.
 */
export function EmailSection({ email, pendingEmail }: { email: string; pendingEmail: string | null }) {
  const [pending, setPending] = useState<string | null>(pendingEmail);
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const v = next.trim().toLowerCase();
    if (!EMAIL_RE.test(v)) return toast.error("Enter a valid email address.");
    if (v === email.toLowerCase()) return toast.error("That's already your email.");
    setBusy(true);
    const { error } = await createBrowserSupabaseClient().auth.updateUser(
      { email: v },
      { emailRedirectTo: `${window.location.origin}/auth/callback?next=/settings` }
    );
    setBusy(false);
    if (error) return toast.error(error.message);
    setPending(v);
    setNext("");
    toast.success("Check your email and tap the confirmation link to finish.");
  }

  return (
    <div className="supp-card" style={{ marginTop: 20 }}>
      <h2
        style={{
          fontFamily: "var(--fd)",
          fontSize: 13,
          letterSpacing: 2,
          color: "var(--accent3)",
          textTransform: "uppercase",
          marginBottom: 12,
        }}
      >
        <span aria-hidden="true">✉️ </span>EMAIL
      </h2>
      <Suspense fallback={null}>
        <ChangeNote />
      </Suspense>
      <p style={{ fontSize: 13, color: "var(--text2)", marginBottom: 8 }}>
        Signed in as <strong style={{ color: "var(--text)" }}>{email || "—"}</strong>
      </p>
      {pending ? (
        <p style={{ fontSize: 12, color: "var(--text2)", marginBottom: 8 }}>
          Changing to <strong>{pending}</strong>: tap the confirmation link we emailed. If a link also went to your
          current address, tap that one too.
        </p>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label htmlFor="new-email" className="sr-only">
          New email
        </label>
        <input
          id="new-email"
          type="email"
          inputMode="email"
          autoComplete="off"
          placeholder="New email"
          className="h-10 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-transparent px-3 text-sm text-[var(--text)]"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <button type="submit" className="cbtn yes" disabled={busy || !next.trim()}>
          {busy ? "Sending…" : "Change"}
        </button>
      </form>
    </div>
  );
}
