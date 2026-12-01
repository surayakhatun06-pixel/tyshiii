import { memo, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { DragScroller } from "@/components/drag-scroller";
import { EpisodeThumb, ProgressBar } from "@/components/episode-thumb";
import { percentOf, type ProgressRecord } from "@/hooks/use-progress";
import type { SavedVideo } from "@/hooks/use-videos";
import { episodeNumberLabel, formatDuration, isDefaultEpisodeTitle } from "@/lib/format";
import { cn } from "@/lib/utils";

export const EPISODES_PER_PAGE = 50;

type CardProps = {
  animeId: number;
  episode: SavedVideo;
  title: string;
  thumb: string | undefined;
  minutes: number | null;
  fallbackArt: string | null;
  caption: string;
  percent: number;
  done: boolean;
  priority: boolean;
};

/** One episode card of the carousel: 16:9 picture, the duration in its bottom-right corner, then title and caption. */
const Card = memo(function Card({ animeId, episode, title, thumb, minutes, fallbackArt, caption, percent, done, priority }: CardProps) {
  const heading = isDefaultEpisodeTitle(title, episode.episode) ? episodeNumberLabel(episode.episode) : title;
  return (
    <Link
      to="/anime/$id/watch"
      params={{ id: String(animeId) }}
      search={{ ep: episode.id }}
      draggable={false}
      className="group w-[250px] shrink-0 md:w-[270px]"
    >
      <EpisodeThumb
        src={thumb}
        fallback={fallbackArt}
        priority={priority}
        className="rounded-xl ring-1 ring-border transition group-hover:ring-foreground/40"
      >
        <span className="absolute left-2 top-2 rounded-md bg-black/75 px-2 py-1 text-[10px] font-bold text-white">
          {episode.episode !== undefined ? `EP ${episode.episode}` : "EXTRA"}
        </span>
        {minutes ? (
          <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-2 py-1 text-[10px] font-bold tabular-nums text-white">
            {formatDuration(minutes, true)}
          </span>
        ) : null}
        {!done && percent > 0 ? <ProgressBar value={percent} /> : null}
      </EpisodeThumb>
      <p className="mt-2 line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-snug">{heading}</p>
      <p className="text-xs text-muted-foreground">{caption}</p>
    </Link>
  );
});

/**
 * The details page's Episodes row: 50 episodes per page, with arrow buttons (and the left / right keys) to move between
 * pages. Only the 50 cards of the current page exist in the page, however long the series is.
 */
export function PagedEpisodes({
  animeId,
  episodes,
  progressById,
  titleFor,
  thumbnailFor,
  minutesFor,
  fallbackArt,
  seasonCaption,
}: {
  animeId: number;
  episodes: SavedVideo[];
  progressById: ReadonlyMap<string, ProgressRecord>;
  titleFor: (e: SavedVideo) => string;
  thumbnailFor: (e: SavedVideo) => string | undefined;
  minutesFor: (e: SavedVideo, playedSeconds?: number | null) => number | null;
  fallbackArt: string | null;
  seasonCaption: string;
}) {
  const pages = Math.max(1, Math.ceil(episodes.length / EPISODES_PER_PAGE));
  const [page, setPage] = useState(0);
  const safe = Math.min(page, pages - 1);
  const scroller = useRef<HTMLDivElement>(null);
  const first = safe * EPISODES_PER_PAGE;
  const slice = episodes.slice(first, first + EPISODES_PER_PAGE);

  // A new page starts at its first episode.
  useEffect(() => {
    scroller.current?.scrollTo({ left: 0 });
  }, [safe]);

  const go = (to: number) => setPage(Math.min(pages - 1, Math.max(0, to)));
  const arrow =
    "grid size-9 place-items-center rounded-full border border-border bg-surface/70 text-foreground transition hover:border-foreground/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-35";

  return (
    <div
      role="region"
      aria-label="Episodes"
      onKeyDown={(e) => {
        if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
        if (e.key === "ArrowLeft" && safe > 0) go(safe - 1);
        if (e.key === "ArrowRight" && safe < pages - 1) go(safe + 1);
      }}
    >
      {pages > 1 && (
        <div className="mb-1 flex items-center justify-end gap-3 px-3 md:px-0">
          <span className="text-xs font-semibold tabular-nums text-muted-foreground" aria-live="polite">
            {(first + 1)}–{Math.min(first + EPISODES_PER_PAGE, episodes.length)}
            <span className="font-normal"> of {episodes.length}</span>
          </span>
          <div className="flex items-center gap-1.5">
            <button type="button" aria-label="Previous 50 episodes" title="Previous 50" disabled={safe === 0} onClick={() => go(safe - 1)} className={arrow}>
              <ChevronLeft className="size-4" />
            </button>
            <button type="button" aria-label="Next 50 episodes" title="Next 50" disabled={safe >= pages - 1} onClick={() => go(safe + 1)} className={arrow}>
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
      )}
      <DragScroller ref={scroller} className={cn("gap-4 px-3 py-4 md:px-0")}>
        {slice.map((e, i) => {
          const rec = progressById.get(e.id);
          return (
            <Card
              key={e.id}
              animeId={animeId}
              episode={e}
              title={titleFor(e)}
              thumb={thumbnailFor(e)}
              minutes={minutesFor(e, rec?.tracked ? rec.duration : null)}
              fallbackArt={fallbackArt}
              caption={rec?.completed ? "Watched" : rec ? "In progress" : seasonCaption || " "}
              percent={rec && !rec.completed ? (percentOf(rec) ?? 0) : 0}
              done={Boolean(rec?.completed)}
              priority={i < 5}
            />
          );
        })}
      </DragScroller>
    </div>
  );
}
