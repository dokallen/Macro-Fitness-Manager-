"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  readVideoChannels,
  SUGGESTED_VIDEO_CHANNELS,
  VIDEO_CHANNELS_KEY,
  writeVideoChannels,
  type CardioVideo,
} from "@/lib/workouts/cardio";
import { embedUrl } from "@/lib/workouts/youtube";

/**
 * "<Part> on YouTube" (Phase 4.4): follow-along videos for one option of a
 * cardio day, the user's favorite creators first. Favorites are managed here
 * (suggestions are only taps to add). Tap a video to play it; "Do this one"
 * picks it for logging. Takes the whole screen.
 */
export function CardioYouTube({
  open,
  title,
  optionLabel,
  query,
  minutes,
  lastVideoId,
  userId,
  onClose,
  onPick,
}: {
  open: boolean;
  title: string;
  optionLabel: string;
  query: string;
  minutes: number | null;
  lastVideoId: string | null;
  userId: string;
  onClose: () => void;
  onPick: (v: CardioVideo) => void;
}) {
  const supabase = useMemo(() => createBrowserSupabaseClient(), []);
  const [favorites, setFavorites] = useState<string[]>([]);
  /** Favorites are read on their own first, so a failed video search can't hide (and then overwrite) them. */
  const [favoritesLoaded, setFavoritesLoaded] = useState(false);
  const [filter, setFilter] = useState<string>("");
  const [videos, setVideos] = useState<CardioVideo[] | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState<CardioVideo | null>(null);
  const [editing, setEditing] = useState(false);
  const [newName, setNewName] = useState("");
  const [reload, setReload] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = () => {
    setFilter("");
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    setPlaying(null);
    setEditing(false);
    setFavoritesLoaded(false);
    void supabase
      .from("user_preferences")
      .select("key, value")
      .eq("user_id", userId)
      .eq("key", VIDEO_CHANNELS_KEY)
      .then(({ data, error: e }) => {
        if (e) return;
        setFavorites(readVideoChannels(data ?? []));
        setFavoritesLoaded(true);
      });
    const opener = document.activeElement as HTMLElement | null;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
      // Keep Tab inside the page.
      if (e.key === "Tab" && boxRef.current) {
        const items = Array.from(boxRef.current.querySelectorAll<HTMLElement>("input, button:not([disabled]), iframe"));
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      opener?.focus?.();
    };
  }, [open, supabase, userId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setVideos(null);
    setError("");
    const p = new URLSearchParams({ q: query });
    if (minutes) p.set("minutes", String(minutes));
    if (filter) p.set("channel", filter);
    if (lastVideoId) p.set("last", lastVideoId);
    void fetch(`/api/cardio-videos?${p.toString()}`, { cache: "no-store" })
      .then(async (r) => {
        const b = (await r.json().catch(() => ({}))) as { videos?: CardioVideo[]; favorites?: string[]; error?: string };
        if (!live) return;
        if (!r.ok) {
          setVideos([]);
          setError(b.error ?? "Couldn't load videos.");
          return;
        }
        setVideos(b.videos ?? []);
      })
      .catch(() => {
        if (live) {
          setVideos([]);
          setError("Couldn't load videos.");
        }
      });
    return () => {
      live = false;
    };
  }, [open, query, minutes, filter, lastVideoId, reload]);

  if (!open) return null;

  /** Leaving the page: start from "All" next time (so reopening doesn't search twice). */
  const close = () => {
    setFilter("");
    onClose();
  };

  async function saveFavorites(next: string[]) {
    if (!favoritesLoaded) return;
    const value = writeVideoChannels(next);
    const { error: e } = await supabase
      .from("user_preferences")
      .upsert(
        { user_id: userId, key: VIDEO_CHANNELS_KEY, value, updated_by: "user" as const, updated_at: new Date().toISOString() },
        { onConflict: "user_id,key" }
      );
    if (e) return void toast.error(e.message);
    setFavorites(JSON.parse(value) as string[]);
    if (filter && !next.includes(filter)) setFilter("");
    setReload((n) => n + 1);
  }

  const suggestions = SUGGESTED_VIDEO_CHANNELS.filter((c) => !favorites.some((f) => f.toLowerCase() === c.toLowerCase()));
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1 text-xs ${on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-border text-foreground"}`;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="yt-title" className="fixed inset-0 z-[400] flex justify-center bg-[var(--bg)]">
      <div ref={boxRef} tabIndex={-1} className="flex h-full w-full max-w-md flex-col outline-none">
        <div className="flex items-center gap-2 border-b border-border p-3">
          <Button type="button" variant="ghost" size="sm" onClick={close} aria-label="Back">
            ‹
          </Button>
          <h2 id="yt-title" className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
            {title}
          </h2>
          <span className="text-xs text-muted-foreground">{optionLabel}</span>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {playing ? (
            <div className="space-y-2">
              <div className="relative w-full overflow-hidden rounded-lg" style={{ paddingTop: "56.25%" }}>
                <iframe
                  className="absolute inset-0 h-full w-full"
                  src={embedUrl(playing.videoId)}
                  title={playing.title}
                  allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {playing.title}
                {playing.channel ? ` · ${playing.channel}` : ""}
              </p>
              <Button
                type="button"
                className="w-full"
                onClick={() => {
                  setFilter("");
                  onPick(playing);
                }}
              >
                Do this one
              </Button>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Your favorite creators</p>
              <button type="button" className="text-xs text-[var(--accent)] disabled:opacity-40" disabled={!favoritesLoaded} onClick={() => setEditing((e) => !e)}>
                {editing ? "Done" : "Edit"}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {favorites.length ? (
                <button type="button" className={chip(filter === "")} aria-pressed={filter === ""} onClick={() => setFilter("")}>
                  All
                </button>
              ) : null}
              {favorites.map((f) => (
                <span key={f} className="flex items-center gap-1">
                  <button type="button" className={chip(filter === f)} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {f}
                  </button>
                  {editing ? (
                    <button
                      type="button"
                      aria-label={`Remove ${f} from favorites`}
                      className="text-xs text-muted-foreground"
                      onClick={() => void saveFavorites(favorites.filter((x) => x !== f))}
                    >
                      ✕
                    </button>
                  ) : null}
                </span>
              ))}
              {favoritesLoaded && !favorites.length && !editing ? <p className="text-xs text-muted-foreground">None yet. Tap Edit to add your own.</p> : null}
            </div>
            {favoritesLoaded && (editing || !favorites.length) ? (
              <div className="space-y-2">
                {editing ? (
                  <div className="flex gap-2">
                    <input
                      className="h-9 min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 text-sm text-foreground"
                      placeholder="Channel name"
                      aria-label="Channel name"
                      maxLength={60}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={!newName.trim()}
                      onClick={() => {
                        void saveFavorites([...favorites, newName.trim()]);
                        setNewName("");
                      }}
                    >
                      Add
                    </Button>
                  </div>
                ) : null}
                {suggestions.length ? (
                  <div className="flex flex-wrap gap-2">
                    <span className="w-full text-xs text-muted-foreground">Suggestions</span>
                    {suggestions.map((c) => (
                      <button key={c} type="button" className={chip(false)} onClick={() => void saveFavorites([...favorites, c])}>
                        + {c}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            {videos === null ? <p className="text-sm text-muted-foreground">Finding videos…</p> : null}
            {error ? <p className="text-sm text-muted-foreground">{error}</p> : null}
            {videos && !videos.length && !error ? <p className="text-sm text-muted-foreground">No videos found. Try All, or another creator.</p> : null}
            {(videos ?? []).map((v) => (
              <button
                key={v.videoId}
                type="button"
                className="flex w-full gap-3 border-t border-border py-3 text-left first:border-t-0"
                onClick={() => {
                  setPlaying(v);
                  boxRef.current?.querySelector(".overflow-y-auto")?.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`}
                  alt=""
                  className="h-12 w-20 shrink-0 rounded-md bg-[var(--surface2)] object-cover"
                  loading="lazy"
                />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 block text-sm text-foreground">{v.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[v.channel, v.minutes ? `${v.minutes} min` : null, v.videoId === lastVideoId ? "Did this last time" : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
