import { Layers, Play } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { EpisodeRange } from "@/lib/episode-ranges";
import { cn } from "@/lib/utils";

/**
 * Range picker for series with more than 100 episodes, as an icon button that sits in the list header with the sort,
 * hide-watched and grid buttons. It opens a small panel of range chips (1-100, 101-200 ...). The chip of the range
 * that holds the playing episode is marked, so the shown range and the current episode are easy to relate.
 * Mouse, touch and keyboard: every chip is a real button (Tab / Enter / Space), Esc closes the panel.
 */
export function EpisodeRangeButton({
  ranges,
  value,
  playingRange,
  total,
  onChange,
  className,
}: {
  ranges: EpisodeRange[];
  value: number;
  /** Index of the range that contains the playing episode, or -1. */
  playingRange: number;
  total: number;
  onChange: (index: number) => void;
  className?: string;
}) {
  const safe = Math.min(Math.max(0, value), ranges.length - 1);
  const label = `Episode range, showing ${ranges[safe]?.label ?? ""} of ${total.toLocaleString("en-US")}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} title="Episode range" className={cn(className, "relative")}>
          <Layers className="size-4" />
          {/* A small dot says the list is showing a slice of the series. */}
          <span className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(20rem,calc(100vw-2rem))] p-3">
        <p className="px-1 pb-2 text-xs font-semibold text-muted-foreground">
          Episodes · {total.toLocaleString("en-US")} total
        </p>
        <div className="scroll-theme grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
          {ranges.map((r) => {
            const selected = r.index === safe;
            return (
              <button
                key={r.index}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(r.index)}
                className={cn(
                  "flex h-10 items-center justify-between gap-2 rounded-lg border px-3 text-sm font-semibold tabular-nums transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-surface-2/60 hover:border-foreground/40",
                )}
              >
                {r.label}
                {r.index === playingRange && (
                  <Play
                    className={cn("size-3 shrink-0 fill-current", selected ? "text-primary-foreground" : "text-primary")}
                    aria-label="Playing"
                  />
                )}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
