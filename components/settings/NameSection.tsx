"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";

/** Settings: the name the app and Coach use (Phase 3.11). Set at sign-up; change it here. */
export function NameSection({ userId }: { userId: string }) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error: err } = await createBrowserSupabaseClient()
        .from("users")
        .select("display_name")
        .eq("id", userId)
        .maybeSingle();
      if (cancelled) return;
      if (err) return setError(err.message);
      setName(data?.display_name ?? "");
      setSaved(data?.display_name ?? "");
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  async function save() {
    const v = name.trim();
    if (!v) return toast.error("Enter a name.");
    if (v.length > 60) return toast.error("Keep it under 60 characters.");
    setBusy(true);
    const { error: err } = await createBrowserSupabaseClient().from("users").update({ display_name: v }).eq("id", userId);
    setBusy(false);
    if (err) return toast.error(err.message);
    setSaved(v);
    setName(v);
    toast.success("Name saved.");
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
        👤 YOUR NAME
      </h2>
      {error ? <p style={{ fontSize: 14, color: "var(--text2)" }}>Could not load your name: {error}</p> : null}
      <div className="flex gap-2">
        <input
          aria-label="Your name"
          className="h-10 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-transparent px-3 text-sm text-[var(--text)]"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="button" className="cbtn yes" disabled={busy || !name.trim() || name.trim() === saved} onClick={() => void save()}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
