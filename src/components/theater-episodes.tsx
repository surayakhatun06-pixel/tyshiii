import { formatDuration } from "@/lib/format";
import { useEffect, useState } from "react";
import { Captions, Check, ChevronLeft, ChevronRight, Clock3, Mic, Play } from "lucide-react";

import { EpisodeThumb } from "@/components/episode-thumb";
import { percentOf, type ProgressRecord } from "@/hooks/use-progress";
import type { SavedVideo } from "@/hooks/use-videos";
import { cn } from "@/lib/utils";

const PER_PAGE = 12;

/** Page numbers like: ‹ 1 … 92 93 94 95 › (always the first page, the pages around the current one, and the last). */
function pageList(current: number, total: number): (number | "gap")[] {
  const keep = new Set<number>([0, total - 1, current - 1, current, current + 1]);
  const out: (number | "gap")[] = [];
  let last = -1;
  [...keep]
    .filter((n) => n >= 0 && n < total)
    .sort((a, b) => a - b)
    .forEach((n) => {
      if (n - last > 1) out.push("gap");
      out.push(n);
      last = n;
    });
  return out;
}

/**
 * Theater mode (PC only): the episodes as a card grid under the big player.
 * Every card has the SAME height whatever the title length: a 16:9 picture on the left, and on the right the episode
 * number, the title (two lines at most), then the SUB / DUB marks and the length. The playing episode is highlighted.
 */
export function TheaterEpisodes({
  episodes,
  currentId,
  progress,
  thumbnailFor,
  titleFor,
  fallbackArt,
  minutes,
  isDubbed,
  onPick,
}: {
  episodes: SavedVideo[];
  currentId: string | undefined;
  progress: Map<string, ProgressRecord>;
  thumbnailFor: (e: SavedVideo) => string | undefined;
  titleFor: (e: SavedVideo) => string;
  fallbackArt: string | null;
  /** Episode length in minutes when AniList knows it. */
  minutes: number | null;
  /** True when this episode is known to have a dub. Left out when dub data is off or unknown. */
  isDubbed?: (episode: number | undefined) => boolean;
  onPick: (e: SavedVideo) => void;
}) {
  const pages = Math.max(1, Math.ceil(episodes.length / PER_PAGE));
  const [page, setPage] = useState(0);
  // Open on the page that holds the playing episode (this also follows auto-play to the next episode).
  useEffect(() => {
    const at = episodes.findIndex((e) => e.id === currentId);
    if (at >= 0) setPage(Math.floor(at / PER_PAGE));
  }, [currentId, episodes]);
  const safe = Math.min(page, pages - 1);
  const slice = episodes.slice(safe * PER_PAGE, safe * PER_PAGE + PER_PAGE);

  return (
    <section aria-label="Episodes" className="section-box p-3 sm:p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-base font-bold tracking-tight">Episodes</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{episodes.length} in total</span>
      </div>
      <ul className="grid grid-cols-2 gap-3 xl:grid-cols-3 min-[1800px]:grid-cols-4">
        {slice.map((e) => {
          const playing = e.id === currentId;
          const rec = progress.get(e.id);
          const shown = titleFor(e);
          const percent = rec && !rec.completed ? (percentOf(rec) ?? 0) : 0;
          const dubbed = Boolean(isDubbed?.(e.episode));
          return (
            <li key={e.id} className="min-w-0">
              <button
                type="button"
                onClick={() => onPick(e)}
                aria-current={playing ? "true" : undefined}
                title={shown}
                className={cn(
                  "group flex h-[112px] w-full items-stretch gap-3 overflow-hidden rounded-2xl border p-2 text-left transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  playing
                    ? "border-primary bg-primary/15 ring-1 ring-primary/60"
                    : "border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]",
                )}
              >
                <EpisodeThumb src={thumbnailFor(e)} fallback={fallbackArt} className="h-full w-auto shrink-0 rounded-xl">
                  {playing ? (
                    <span className="absolute inset-0 grid place-items-center bg-black/45">
                      <span className="grid size-9 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg"><Play className="size-4 translate-x-px fill-current" /></span>
                    </span>
                  ) : (
                    <span className="absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100">
                      <span className="grid size-9 place-items-center rounded-full bg-white/90 text-black"><Play className="size-4 translate-x-px fill-current" /></span>
                    </span>
                  )}
                  {percent > 0 && (
                    <span className="absolute inset-x-0 bottom-0 h-1 bg-black/60">
                      <span className="block h-full bg-primary" style={{ width: `${Math.min(100, percent)}%` }} />
                    </span>
                  )}
                </EpisodeThumb>

                <span className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                  <span className="flex items-center justify-between gap-2">
                    <span className={cn("text-[11px] font-bold uppercase tracking-[0.12em]", playing ? "text-primary" : "text-muted-foreground")}>
                      {playing ? "Now playing" : e.episode !== undefined ? `Episode ${e.episode}` : "Extra"}
                    </span>
                    {rec?.completed && !playing && <Check className="size-4 shrink-0 text-muted-foreground" aria-label="Watched" />}
                  </span>

                  <span className="line-clamp-2 break-words text-[15px] font-bold leading-snug">{shown}</span>

                  <span className="flex items-center gap-1.5">
                    <Captions className="size-3.5" aria-label="Sub" />
                    {dubbed && <Mic className="size-3.5" aria-label="Dub" />}
                    {minutes ? (
                      <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-muted-foreground">
                        <Clock3 className="size-3" aria-hidden="true" />
                        {formatDuration(minutes, true)}
                      </span>
                    ) : null}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <nav aria-label="Episode pages" className="mt-4 flex items-center justify-center gap-1.5">
          <button type="button" aria-label="Previous page" disabled={safe === 0} onClick={() => setPage(safe - 1)} className="grid size-9 place-items-center rounded-lg border border-white/10 disabled:opacity-40">
            <ChevronLeft className="size-4" />
          </button>
          {pageList(safe, pages).map((p, i) =>
            p === "gap" ? (
              <span key={`g${i}`} className="px-1 text-muted-foreground">…</span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => setPage(p)}
                aria-current={p === safe ? "page" : undefined}
                className={cn("h-9 min-w-9 rounded-lg border px-2 text-sm font-semibold", p === safe ? "border-primary bg-primary text-primary-foreground" : "border-white/10 hover:bg-white/10")}
              >
                {p + 1}
              </button>
            ),
          )}
          <button type="button" aria-label="Next page" disabled={safe >= pages - 1} onClick={() => setPage(safe + 1)} className="grid size-9 place-items-center rounded-lg border border-white/10 disabled:opacity-40">
            <ChevronRight className="size-4" />
          </button>
        </nav>
      )}
    </section>
  );
}
