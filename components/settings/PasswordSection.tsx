"use client";

import { useState } from "react";
import { toast } from "sonner";

import { resetPasswordSchema } from "@/lib/validations";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

/** Settings: change the password while signed in (Phase 3.11). Same rules as sign-up. */
export function PasswordSection({ email }: { email: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const parsed = resetPasswordSchema.safeParse({ password, confirmPassword: confirm });
    if (!parsed.success) return toast.error(parsed.error.issues[0]?.message ?? "Check your password.");
    setBusy(true);
    const { error } = await createBrowserSupabaseClient().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      const friendly: Record<string, string> = {
        // Supabase may require a recent sign-in before a password change.
        reauthentication_needed: "For security, sign out and back in, then change your password.",
        same_password: "That's your current password. Choose a new one.",
        weak_password: "That password is too weak. Try a longer one.",
      };
      toast.error((error.code && friendly[error.code]) || error.message);
      return;
    }
    setPassword("");
    setConfirm("");
    toast.success("Password changed.");
  }

  const field = "h-10 w-full rounded-md border border-[var(--border)] bg-transparent px-3 text-sm text-[var(--text)]";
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
        <span aria-hidden="true">🔒 </span>PASSWORD
      </h2>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {/* Lets password managers update the right saved login. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <input
          type="password"
          autoComplete="new-password"
          aria-label="New password"
          placeholder="New password (8+ characters)"
          className={field}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <input
          type="password"
          autoComplete="new-password"
          aria-label="Confirm new password"
          placeholder="Confirm new password"
          className={field}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <button type="submit" className="cbtn yes" disabled={busy || !password || !confirm}>
          {busy ? "Saving…" : "Change password"}
        </button>
      </form>
    </div>
  );
}
