"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { embedUrl } from "@/lib/workouts/youtube";

type Video = {
  videoId: string;
  title: string;
  channel: string;
  source: string;
  candidates: { videoId: string; title: string; channel: string }[];
};

/**
 * Exercise name as a link: one tap opens its form video in the app. The same
 * saved video plays every time. "Wrong video?" offers other results, a pasted
 * link, or a fresh search.
 */
export function ExerciseVideoLink({ name, className }: { name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [video, setVideo] = useState<Video | null>(null);
  const [loading, setLoading] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [link, setLink] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`/api/exercise-video?name=${encodeURIComponent(name)}`);
      const body = (await res.json().catch(() => ({}))) as Partial<Video> & { error?: string };
      if (!res.ok) {
        toast.error(body.error ?? "Couldn't load the video.");
        setOpen(false);
        return;
      }
      if (!body.videoId) {
        toast.error("Couldn't load the video.");
        setOpen(false);
        return;
      }
      setVideo(body as Video);
    } finally {
      setLoading(false);
    }
  }

  async function change(payload: Record<string, unknown>) {
    const res = await fetch("/api/exercise-video", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, ...payload }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.error(body.error ?? "Couldn't change the video.");
      return false;
    }
    return true;
  }

  async function pick(c: { videoId: string; title: string; channel: string }) {
    if (await change({ action: "set", link: c.videoId, title: c.title, channel: c.channel })) {
      setFixing(false);
      await load();
      toast.success("Video updated.");
    }
  }

  async function paste() {
    if (await change({ action: "set", link })) {
      setLink("");
      setFixing(false);
      await load();
      toast.success("Video updated.");
    }
  }

  async function searchAgain() {
    if (await change({ action: "reset" })) {
      setFixing(false);
      setVideo(null);
      await load();
    }
  }

  return (
    <>
      <button
        type="button"
        className={className ?? "text-left font-semibold underline decoration-dotted underline-offset-4"}
        onClick={() => {
          setOpen(true);
          if (!video) void load();
        }}
        aria-label={`Watch how to do ${name}`}
      >
        {name} ▶
      </button>
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${name} video`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3"
          onClick={() => setOpen(false)}
        >
          <div className="w-full max-w-xl rounded-xl bg-surface-2 p-3" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">{name}</p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
            </div>
            {loading || !video ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Loading video…</p>
            ) : (
              <>
                <div className="relative w-full overflow-hidden rounded-lg" style={{ paddingTop: "56.25%" }}>
                  <iframe
                    className="absolute inset-0 h-full w-full"
                    src={embedUrl(video.videoId)}
                    title={video.title || `${name} form video`}
                    allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {video.title}
                  {video.channel ? ` · ${video.channel}` : ""}
                </p>
                {!fixing ? (
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setFixing(true)}>
                    Wrong video?
                  </Button>
                ) : (
                  <div className="mt-2 space-y-2">
                    {video.candidates.length ? (
                      <div className="space-y-1">
                        <p className="text-xs text-muted-foreground">Other results:</p>
                        {video.candidates.map((c) => (
                          <button
                            key={c.videoId}
                            type="button"
                            className="block w-full rounded-md border border-border p-2 text-left text-xs text-foreground"
                            onClick={() => void pick(c)}
                          >
                            {c.title}
                            {c.channel ? ` · ${c.channel}` : ""}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <div className="flex gap-2">
                      <input
                        className="h-9 min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 text-sm text-foreground"
                        placeholder="Paste a YouTube link"
                        aria-label="YouTube link"
                        value={link}
                        onChange={(e) => setLink(e.target.value)}
                      />
                      <Button type="button" size="sm" disabled={!link.trim()} onClick={() => void paste()}>
                        Use link
                      </Button>
                    </div>
                    <Button type="button" size="sm" variant="ghost" onClick={() => void searchAgain()}>
                      Search again
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
