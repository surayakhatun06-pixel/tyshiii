/**
 * 100-episode ranges for long-running series (1–100, 101–200, ... ending at the last real episode).
 * Pure functions, no React. The player's episode list shows only the selected range, so a 1,000+ episode series
 * never renders thousands of rows.
 */
export const RANGE_SIZE = 100;

export type EpisodeRange = {
  /** Position in the range list (0 = first). Also the key the selector uses. */
  index: number;
  /** First and last episode NUMBER inside this range (the last range ends at the real last episode). */
  start: number;
  end: number;
  /** "1–100", "1101–1162" */
  label: string;
};

// Plain digits (1101, not 1,101): the numbers are episode numbers, not amounts.
const fmt = (n: number) => String(n);

export const rangeLabel = (start: number, end: number) => `${fmt(start)}\u2013${fmt(end)}`;

/** Which 100-block an episode number falls in: 1-100 -> 0, 101-200 -> 1. Episode numbers below 1 count as block 0. */
export const blockOf = (episode: number, size = RANGE_SIZE) => Math.max(0, Math.floor((Math.max(1, episode) - 1) / size));

/** A list needs a range selector only when it has MORE than 100 episodes. */
export const needsRanges = (episodeCount: number, size = RANGE_SIZE) => episodeCount > size;

/**
 * The ranges for these episode numbers. A block with no episode in it is left out, so every range in the list
 * has something to show; the last range ends at the highest episode number that exists.
 */
export function buildRanges(numbers: readonly number[], size = RANGE_SIZE): EpisodeRange[] {
  const highest = new Map<number, number>();
  for (const n of numbers) {
    if (!Number.isFinite(n)) continue;
    const block = blockOf(n, size);
    highest.set(block, Math.max(highest.get(block) ?? 0, n));
  }
  const blocks = [...highest.keys()].sort((a, b) => a - b);
  const last = blocks[blocks.length - 1];
  return blocks.map((block, index) => {
    const start = block * size + 1;
    // Every range but the last is a full block; the last one stops at the real last episode.
    const end = block === last ? (highest.get(block) as number) : (block + 1) * size;
    return { index, start, end, label: rangeLabel(start, end) };
  });
}

/** The index (in `ranges`) of the range that holds this episode, or -1 (no episode, or no such range). */
export function rangeIndexOf(ranges: readonly EpisodeRange[], episode: number | undefined | null): number {
  if (episode === undefined || episode === null) return -1;
  return ranges.findIndex((r) => episode >= r.start && episode <= r.end);
}

/**
 * The items of one range. Numbered episodes go to the range that contains their number; episodes with no number
 * (extras) are kept in the LAST range so they are never lost.
 */
export function itemsInRange<T extends { episode?: number }>(
  items: readonly T[],
  ranges: readonly EpisodeRange[],
  index: number,
): T[] {
  const range = ranges[Math.min(Math.max(0, index), ranges.length - 1)];
  if (!range) return [...items];
  const isLast = range.index === ranges.length - 1;
  return items.filter((item) =>
    item.episode === undefined ? isLast : item.episode >= range.start && item.episode <= range.end,
  );
}
