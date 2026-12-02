import { memo, type Ref } from "react";
import { Captions, Check, Languages, Mic } from "lucide-react";

import { EpisodeThumb, ProgressBar } from "@/components/episode-thumb";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Everything one row needs, as plain values. Rows compare these with ===, so a row re-renders only when ITS
 * numbers change (not when the playing episode moves elsewhere, a progress tick arrives for another episode,
 * or the page re-renders for an unrelated reason).
 */
export type EpisodeRowData = {
  id: string;
  episode: number | undefined;
  title: string;
  /** True when the title is a real name, so the grid can show it as a tooltip. */
  named: boolean;
  thumb: string | undefined;
  /** Minutes, from TMDB for that episode or AniList's typical length. null = unknown (nothing is shown). */
  minutes: number | null;
  hasSub: boolean;
  hasDub: boolean;
  /** The server plays ONE audio chosen inside the player (no separate Sub / Dub). */
  hasAudio?: boolean;
  watched: boolean;
  /** 0-100 for an episode that is started but not finished. */
  percent: number;
};

/** Same values, even if the object is a fresh one: the row can skip its render. */
const sameRow = (a: EpisodeRowData, b: EpisodeRowData) =>
  a === b ||
  (a.id === b.id &&
    a.episode === b.episode &&
    a.title === b.title &&
    a.named === b.named &&
    a.thumb === b.thumb &&
    a.minutes === b.minutes &&
    a.hasSub === b.hasSub &&
    a.hasAudio === b.hasAudio &&
    a.hasDub === b.hasDub &&
    a.watched === b.watched &&
    a.percent === b.percent);

const sameProps = (a: RowProps, b: RowProps) =>
  a.current === b.current && a.fallbackArt === b.fallbackArt && a.onPick === b.onPick && sameRow(a.row, b.row);
const sameCell = (a: Omit<RowProps, "fallbackArt"> & { label: number }, b: typeof a) =>
  a.label === b.label && a.current === b.current && a.onPick === b.onPick && sameRow(a.row, b.row);

type RowProps = {
  row: EpisodeRowData;
  current: boolean;
  fallbackArt: string | null;
  onPick: (id: string) => void;
};

/** One row of the list view: thumbnail, title (wraps), and a footer line with the language marks and the duration. */
const EpisodeRow = memo(function EpisodeRow({ row, current, fallbackArt, onPick }: RowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(row.id)}
        aria-current={current ? "true" : undefined}
        // No scale on hover: a scaled row was cut off by the edges of the scrolling list. The row stays put and
        // only its colours change.
        className={cn(
          "group relative flex w-full items-stretch gap-3 overflow-hidden rounded-xl border p-0 text-left will-change-transform transition-[transform,background-color,border-color,box-shadow] duration-200 ease-out hover:z-10 hover:scale-[1.025] hover:shadow-lg hover:shadow-black/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none motion-reduce:hover:scale-100",
          current
            ? "border-primary bg-primary text-primary-foreground"
            : "border-white/10 bg-white/[0.045] hover:border-white/25 hover:bg-white/[0.09]",
        )}
      >
        <EpisodeThumb src={row.thumb} fallback={fallbackArt} className="w-[42%] shrink-0 rounded-none sm:w-[38%]">
          <span
            className={cn(
              "absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold",
              current ? "bg-black/70 text-white" : "bg-black/75 text-white",
            )}
          >
            {row.episode !== undefined ? `EP ${row.episode}` : "EXTRA"}
          </span>
          {row.percent > 0 ? <ProgressBar value={row.percent} /> : null}
        </EpisodeThumb>
        <span className="flex min-w-0 flex-1 flex-col gap-2 py-3 pr-3 sm:py-2.5">
          <span className="line-clamp-3 break-words text-[14px] font-semibold leading-snug sm:text-sm">{row.title}</span>
          {/* Footer: language marks on the left, the duration in the bottom-right corner. */}
          <span className="mt-auto flex items-center justify-between gap-2">
            <span className={cn("flex items-center gap-1.5", current ? "text-primary-foreground/85" : "text-muted-foreground")}>
              {row.hasSub && <Captions className="size-3.5" aria-label="Sub" />}
              {row.hasDub && <Mic className="size-3.5" aria-label="Dub" />}
              {row.hasAudio && <Languages className="size-3.5" aria-label="Audio" />}
              {row.watched && !current && <Check className="size-3.5" aria-label="Watched" />}
            </span>
            {row.minutes ? (
              <span className={cn("shrink-0 text-[11px] tabular-nums leading-none", current ? "text-primary-foreground/85" : "text-muted-foreground")}>{formatDuration(row.minutes)}</span>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  );
}, sameProps);

/** One numbered cell of the grid view. */
const EpisodeCell = memo(function EpisodeCell({
  row,
  label,
  current,
  onPick,
}: Omit<RowProps, "fallbackArt"> & { label: number }) {
  return (
    <button
      type="button"
      onClick={() => onPick(row.id)}
      aria-current={current ? "true" : undefined}
      aria-label={row.episode === undefined ? `Play ${row.title}` : `Play episode ${row.episode}`}
      title={row.named ? row.title : undefined}
      className={cn(
        "grid h-10 min-w-0 place-items-center rounded-lg border text-sm font-semibold tabular-nums leading-none transition hover:border-foreground/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        current
          ? "border-primary bg-primary text-primary-foreground"
          : row.watched
            ? "border-border bg-surface text-muted-foreground"
            : "border-border bg-surface-2/80 text-foreground",
      )}
    >
      {label}
    </button>
  );
}, sameCell);

/**
 * The episode list of the player page. It only ever receives ONE range (at most 100 rows), the rows are memoized
 * and images load lazily, so a 1,000+ episode series stays smooth. It keeps the player's existing own scroll area.
 */
export function EpisodeList({
  rows,
  grid,
  currentId,
  fallbackArt,
  onPick,
  listRef,
}: {
  rows: EpisodeRowData[];
  grid: boolean;
  currentId: string;
  fallbackArt: string | null;
  onPick: (id: string) => void;
  listRef: Ref<HTMLDivElement>;
}) {
  const numbered = rows.some((r) => r.episode !== undefined);
  return (
    <div
      ref={listRef}
      role="region"
      aria-label="Episode list"
      tabIndex={0}
      className={cn(
        "mt-2 min-w-0",
        // Grid view has no scroll bar: the page scrolls. List view gets its own thin, theme-coloured bar;
        // at its ends the page scrolls on.
        !grid && "scroll-theme max-h-[40rem] overflow-y-auto overflow-x-hidden px-2 py-1.5",
      )}
    >
      {rows.length === 0 ? (
        <div className="empty-box">
          <Captions className="size-5 opacity-60" />
          No episodes to show.
        </div>
      ) : grid ? (
        <div className="grid grid-cols-5 gap-1.5">
          {(numbered ? rows.filter((r) => r.episode !== undefined) : rows).map((row, position) => (
            <EpisodeCell
              key={row.id}
              row={row}
              label={row.episode ?? position + 1}
              current={row.id === currentId}
              onPick={onPick}
            />
          ))}
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((row) => (
            <EpisodeRow key={row.id} row={row} current={row.id === currentId} fallbackArt={fallbackArt} onPick={onPick} />
          ))}
        </ul>
      )}
    </div>
  );
}
