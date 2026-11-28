"use client";

import { useState } from "react";
import { toast } from "sonner";

import { resetTours } from "@/components/tour/CoachTour";

/** Settings: replay the Coach's page walkthroughs (Phase 3.9). */
export function TipsSection({ userId }: { userId: string }) {
  const [busy, setBusy] = useState(false);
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
        🧭 APP TIPS
      </h2>
      <p style={{ fontSize: 12, color: "var(--text2)", marginBottom: 10 }}>
        The Coach&apos;s quick tour shows again the next time you open each page. You can also tap the whistle on any
        page.
      </p>
      <button
        type="button"
        className="cbtn yes"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const ok = await resetTours(userId);
          setBusy(false);
          if (ok) toast.success("Tips will show again on each page.");
          else toast.error("Couldn't reset the tips. Try again.");
        }}
      >
        {busy ? "Resetting…" : "Replay tips"}
      </button>
    </div>
  );
}
