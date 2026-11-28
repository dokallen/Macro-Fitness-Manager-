"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { getCoach } from "@/components/coach/CoachChooser";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  askCoachDraft,
  TOUR_SEEN_PREFIX,
  TOUR_WHISTLE_INTRO_KEY,
  TOURS,
  tourHiddenOn,
  tourKeyFor,
  tourSeenKey,
  type Tour,
} from "@/lib/tour/tours";

/** Whistle sits just above the Coach button (52px at right 18, bottom 90). */
const WHISTLE = { size: 44, right: 22, bottom: 154 };
/** Wait this long for a page's first target to render before starting anyway. */
const START_WAIT_MS = 3000;
const MARGIN = 12;

// `_` is a LIKE wildcard; escape it so only tour keys match.
const TOUR_KEYS_LIKE = "tour\\_%";
const TOUR_SEEN_LIKE = `${TOUR_SEEN_PREFIX.replace(/_/g, "\\_")}%`;

function WhistleIcon({ size = 22 }: { size?: number }) {
  // A coach's whistle: round body, mouthpiece, lanyard ring.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="9" cy="14" r="6" fill="currentColor" />
      <circle cx="9" cy="14" r="2" fill="var(--bg, #0b1220)" />
      <path d="M12 8.5h9.5a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H14" fill="currentColor" />
      <circle cx="5" cy="6" r="2.2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M6.6 7.6 8 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** The first visible element marked data-tour=target, if any. */
function findTarget(target: string | undefined): HTMLElement | null {
  if (!target) return null;
  const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`));
  return (
    els.find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }) ?? null
  );
}

/** True when the nearest scroll container can't be scrolled by the user (Home). */
function scrollParentLocked(el: HTMLElement): boolean {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === "hidden") return true;
    if (oy === "auto" || oy === "scroll") return false;
  }
  return false;
}

/** Where the user is typing: tour keys and focus leave these alone. */
const TYPING_SELECTOR = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

const reducedMotion = () =>
  typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/**
 * Coach walkthroughs (Phase 3.9). The first time the user opens a main page,
 * the Coach shows a few tips, pointing at each button. Skip or Done marks the
 * page seen. The first time a tour ends, the Coach bubble flies into the
 * whistle so the user learns where help lives. The whistle offers a quick tour
 * of this page, or opens the Coach with a question about it (sent only when the
 * user taps send).
 */
export function CoachTour({ userId }: { userId: string }) {
  const pathname = usePathname() ?? "/";
  const supabase = useMemo(() => createBrowserSupabaseClient(), []);
  const [flags, setFlags] = useState<Set<string> | null>(null);
  const [active, setActive] = useState<{ tour: Tour; i: number } | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [bubbleH, setBubbleH] = useState(180);
  const [menu, setMenu] = useState(false);
  const [fly, setFly] = useState<{ from: DOMRect; to: { x: number; y: number }; go: boolean } | null>(null);
  const [pulse, setPulse] = useState(false);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const whistleRef = useRef<HTMLButtonElement>(null);

  const hidden = tourHiddenOn(pathname);
  const pageKey = tourKeyFor(pathname);

  // Which tours this user has seen.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase
        .from("user_preferences")
        .select("key")
        .eq("user_id", userId)
        .like("key", TOUR_KEYS_LIKE);
      if (cancelled) return;
      // If the read fails, don't pop tours at someone who may have seen them.
      setFlags(error ? null : new Set((data ?? []).map((r) => r.key)));
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, userId]);

  // Settings "Replay tips" clears the seen flags.
  useEffect(() => {
    const onReset = () =>
      setFlags((f) => (f ? new Set(Array.from(f).filter((k) => !k.startsWith(TOUR_SEEN_PREFIX))) : f));
    window.addEventListener("mf-tours-reset", onReset);
    return () => window.removeEventListener("mf-tours-reset", onReset);
  }, []);

  // The Coach panel opening (from its button or the whistle) closes the help menu.
  useEffect(() => {
    const close = () => setMenu(false);
    window.addEventListener("mf-open-coach-fab", close);
    return () => window.removeEventListener("mf-open-coach-fab", close);
  }, []);

  // Page change: drop another page's tour; on a first visit, start this page's
  // tour once its first target has rendered (or after a short wait).
  useEffect(() => {
    setMenu(false);
    setActive((a) => {
      if (a && a.tour.page !== pageKey) {
        // Left mid-tour: count it as seen so it doesn't pop up again (the whistle replays it).
        void saveFlags([tourSeenKey(a.tour.page)]);
        setFlags((f) => new Set([...Array.from(f ?? []), tourSeenKey(a.tour.page)]));
        return null;
      }
      return a;
    });
    if (hidden || !flags || !pageKey || flags.has(tourSeenKey(pageKey))) return;
    const tour = TOURS[pageKey]!;
    const firstTarget = tour.steps[0]?.target;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const tryStart = () => {
      if (!firstTarget || findTarget(firstTarget) || Date.now() - startedAt > START_WAIT_MS) {
        setActive((a) => a ?? { tour, i: 0 });
        return;
      }
      timer = setTimeout(tryStart, 250);
    };
    timer = setTimeout(tryStart, 500);
    return () => clearTimeout(timer);
    // Only on page change / once flags load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, flags]);

  // Point at the current step's element. Retries briefly (content may still be
  // loading) and follows scrolling (inner containers too) and resizing.
  const measure = useCallback((): boolean => {
    if (!active) {
      setRect(null);
      return true;
    }
    const target = active.tour.steps[active.i]?.target;
    const el = findTarget(target);
    setRect(el ? el.getBoundingClientRect() : null);
    return Boolean(el) || !target;
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const el = findTarget(active.tour.steps[active.i]?.target);
    if (el && !scrollParentLocked(el)) {
      const tall = el.getBoundingClientRect().height > window.innerHeight * 0.6;
      el.scrollIntoView({ block: tall ? "start" : "center", behavior: reducedMotion() ? "auto" : "smooth" });
    }
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const found = measure();
      if (tries++ < 12) timer = setTimeout(tick, found ? 400 : 250);
    };
    tick();
    let raf = 0;
    const onMove = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => measure());
    };
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onMove) : null;
    ro?.observe(document.body);
    if (el) ro?.observe(el);
    return () => {
      ro?.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [active, measure]);

  // Track the bubble's height so it can be kept fully on screen.
  useLayoutEffect(() => {
    if (!active) return;
    const h = bubbleRef.current?.getBoundingClientRect().height;
    if (h && Math.abs(h - bubbleH) > 1) setBubbleH(h);
  }, [active, rect, bubbleH]);

  // Keyboard focus moves to Next/Done on each step.
  useEffect(() => {
    const typing = document.activeElement?.matches?.(TYPING_SELECTOR);
    if (active && !typing) nextRef.current?.focus({ preventScroll: true });
  }, [active]);

  const saveFlags = useCallback(
    async (keys: string[]) => {
      const now = new Date().toISOString();
      const { error } = await supabase.from("user_preferences").upsert(
        keys.map((key) => ({ user_id: userId, key, value: "true", updated_by: "user" as const, updated_at: now })),
        { onConflict: "user_id,key" }
      );
      if (error) toast.error("Couldn't save that you've seen this tour.");
    },
    [supabase, userId]
  );

  const end = useCallback(() => {
    if (!active) return;
    const firstTime = !flags?.has(TOUR_WHISTLE_INTRO_KEY);
    const keys = [tourSeenKey(active.tour.page), ...(firstTime ? [TOUR_WHISTLE_INTRO_KEY] : [])];
    setFlags((f) => new Set([...Array.from(f ?? []), ...keys]));
    void saveFlags(keys);
    const from = bubbleRef.current?.getBoundingClientRect() ?? null;
    const w = whistleRef.current?.getBoundingClientRect() ?? null;
    setActive(null);
    setRect(null);
    if (!firstTime) return;
    const startPulse = () => {
      setPulse(true);
      setTimeout(() => setPulse(false), 4500);
    };
    if (from && w && !reducedMotion()) {
      // Fly the Coach bubble into the whistle, then pulse it.
      const to = { x: w.left + w.width / 2, y: w.top + w.height / 2 };
      setFly({ from, to, go: false });
      requestAnimationFrame(() => requestAnimationFrame(() => setFly({ from, to, go: true })));
      setTimeout(() => {
        setFly(null);
        startPulse();
      }, 750);
    } else startPulse();
  }, [active, flags, saveFlags]);

  // Escape skips the tour, or closes the menu.
  useEffect(() => {
    if (!active && !menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.matches?.(TYPING_SELECTOR)) return;
      if (active) end();
      else setMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, menu, end]);

  function startTour() {
    setMenu(false);
    if (pageKey) setActive({ tour: TOURS[pageKey]!, i: 0 });
  }

  function askCoach() {
    setMenu(false);
    window.dispatchEvent(new CustomEvent("mf-open-coach-fab", { detail: { draft: askCoachDraft(pathname) } }));
  }

  if (hidden) return null;

  const coach = getCoach();
  const step = active ? active.tour.steps[active.i] : null;
  const vw = typeof window !== "undefined" ? window.innerWidth : 400;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const bubbleW = Math.min(340, vw - 2 * MARGIN);
  // Below the target if it fits, else above, else pinned near the bottom.
  // Always clamped fully on screen so Next/Skip stay reachable.
  let bubbleTop: number;
  if (rect) {
    const below = rect.bottom + 14;
    const above = rect.top - 14 - bubbleH;
    if (below + bubbleH <= vh - MARGIN) bubbleTop = below;
    else if (above >= MARGIN) bubbleTop = above;
    else bubbleTop = vh - bubbleH - MARGIN;
  } else bubbleTop = vh / 2 - bubbleH / 2;
  bubbleTop = Math.max(MARGIN, Math.min(vh - bubbleH - MARGIN, bubbleTop));
  const bubbleLeft = rect
    ? Math.max(MARGIN, Math.min(vw - bubbleW - MARGIN, rect.left + rect.width / 2 - bubbleW / 2))
    : (vw - bubbleW) / 2;

  return (
    <>
      {/* Whistle: help on any page. */}
      <button
        ref={whistleRef}
        type="button"
        aria-label="Coach help for this page"
        aria-haspopup="true"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
        className={pulse ? "motion-safe:animate-pulse" : undefined}
        style={{
          position: "fixed",
          right: WHISTLE.right,
          bottom: `calc(${WHISTLE.bottom}px + env(safe-area-inset-bottom, 0px))`,
          width: WHISTLE.size,
          height: WHISTLE.size,
          borderRadius: "50%",
          border: "1px solid var(--border)",
          background: "var(--surface)",
          color: "var(--accent3, #f59e0b)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 149,
          boxShadow: pulse ? "0 0 0 6px rgba(245,158,11,0.35)" : "0 2px 8px rgba(0,0,0,0.35)",
          transition: "box-shadow 300ms",
        }}
      >
        <WhistleIcon />
      </button>

      {pulse ? (
        <div
          role="status"
          style={{
            position: "fixed",
            right: WHISTLE.right + WHISTLE.size + 10,
            bottom: `calc(${WHISTLE.bottom + 6}px + env(safe-area-inset-bottom, 0px))`,
            maxWidth: 220,
            zIndex: 149,
          }}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text)] shadow-lg"
        >
          Blow the whistle any time: I&apos;ll show you around or answer questions about the page.
        </div>
      ) : null}

      {menu ? (
        <>
          {/* Above the Coach button (z 150) so a tap outside only closes the menu. */}
          <button
            type="button"
            aria-label="Close help menu"
            onClick={() => setMenu(false)}
            style={{ position: "fixed", inset: 0, zIndex: 151, background: "transparent", border: "none" }}
          />
          <div
            aria-label="Coach help"
            style={{
              position: "fixed",
              right: WHISTLE.right,
              bottom: `calc(${WHISTLE.bottom + WHISTLE.size + 10}px + env(safe-area-inset-bottom, 0px))`,
              zIndex: 152,
              width: 230,
            }}
            className="space-y-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-xl"
          >
            {pageKey ? (
              <button
                type="button"
                autoFocus
                className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--text)] hover:bg-white/5"
                onClick={startTour}
              >
                🧭 Quick tour of this page
              </button>
            ) : null}
            <button
              type="button"
              autoFocus={!pageKey}
              className="w-full rounded-lg px-3 py-2 text-left text-sm text-[var(--text)] hover:bg-white/5"
              onClick={askCoach}
            >
              {coach.icon} Ask Coach about this page
            </button>
          </div>
        </>
      ) : null}

      {active && step ? (
        // Non-blocking: the page stays usable (tap, type, scroll) while the tips show.
        // Only the tip box takes taps.
        <div
          role="dialog"
          aria-label={`${active.tour.label} tour`}
          style={{ position: "fixed", inset: 0, zIndex: 600, pointerEvents: "none" }}
        >
          {rect ? (
            <div
              aria-hidden
              style={{
                position: "fixed",
                left: rect.left - 6,
                top: rect.top - 6,
                width: rect.width + 12,
                height: rect.height + 12,
                borderRadius: 12,
                boxShadow: "0 0 0 9999px rgba(0,0,0,0.45)",
                border: "2px solid var(--accent, #3b82f6)",
                transition: reducedMotion() ? undefined : "all 250ms ease",
                pointerEvents: "none",
              }}
            />
          ) : (
            <div aria-hidden style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", pointerEvents: "none" }} />
          )}
          <div
            ref={bubbleRef}
            style={{
              position: "fixed",
              width: bubbleW,
              left: bubbleLeft,
              top: bubbleTop,
              maxHeight: vh - 2 * MARGIN,
              overflowY: "auto",
              pointerEvents: "auto",
            }}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl"
          >
            <div className="mb-1 flex items-center gap-2">
              <span aria-hidden className="text-xl">
                {coach.icon}
              </span>
              <p className="text-sm font-semibold text-[var(--text)]">{step.title}</p>
              <span className="ml-auto text-[11px] text-[var(--text3)]">
                {active.i + 1}/{active.tour.steps.length}
              </span>
            </div>
            <p className="text-sm text-[var(--text2)]">{step.text}</p>
            <div className="mt-3 flex items-center gap-2">
              <button type="button" className="text-xs text-[var(--text3)] underline" onClick={end}>
                Skip
              </button>
              <div className="ml-auto flex gap-2">
                {active.i > 0 ? (
                  <button
                    type="button"
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--text)]"
                    onClick={() => setActive({ ...active, i: active.i - 1 })}
                  >
                    Back
                  </button>
                ) : null}
                <button
                  ref={nextRef}
                  type="button"
                  className="rounded-lg bg-[var(--accent,#3b82f6)] px-3 py-1.5 text-sm font-semibold text-white"
                  onClick={() =>
                    active.i + 1 < active.tour.steps.length ? setActive({ ...active, i: active.i + 1 }) : end()
                  }
                >
                  {active.i + 1 < active.tour.steps.length ? "Next" : "Done"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {fly ? (
        <div
          aria-hidden
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
          style={{
            position: "fixed",
            left: fly.from.left,
            top: fly.from.top,
            width: fly.from.width,
            height: fly.from.height,
            zIndex: 600,
            transformOrigin: "center",
            transition: "transform 700ms cubic-bezier(.5,0,.2,1), opacity 700ms",
            transform: fly.go
              ? `translate(${fly.to.x - (fly.from.left + fly.from.width / 2)}px, ${
                  fly.to.y - (fly.from.top + fly.from.height / 2)
                }px) scale(0.08)`
              : "none",
            opacity: fly.go ? 0.2 : 1,
            pointerEvents: "none",
          }}
        />
      ) : null}
    </>
  );
}

/** Settings: show every page's tour again on the next visit. */
export async function resetTours(userId: string): Promise<boolean> {
  const { error } = await createBrowserSupabaseClient()
    .from("user_preferences")
    .delete()
    .eq("user_id", userId)
    .like("key", TOUR_SEEN_LIKE);
  if (!error) window.dispatchEvent(new Event("mf-tours-reset"));
  return !error;
}
