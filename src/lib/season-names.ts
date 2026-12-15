/** Names the main entries of one series, in release order. One instance per series. */
export function seasonNamer(firstTitle: string) {
  const clean = (t: string) => t.replace(/\s*\(TV\)/i, "").trim();
  const root = clean(firstTitle).toLowerCase();
  let season = 0;
  let part = 1;
  let lastKey: string | null = null;
  return (title: string): { label: string; season: number | null; part: number | null } | null => {
    const t = clean(title);
    const low = t.toLowerCase();
    if (/final chapters/.test(low)) return null; // keeps its own "Final Chapters" label
    const asked = Number(low.match(/part\s*(\d+)/)?.[1] ?? 0);
    if (/final season/.test(low)) {
      if (lastKey !== "final") season += 1;
      lastKey = "final";
      return { label: asked > 1 ? `Final Season Part ${asked}` : "Final Season", season, part: asked || null };
    }
    // Sequel shows that fans know by name.
    if (/shippu+den|next generations/.test(low) || !low.includes(root)) return { label: t, season: null, part: null };
    const number = Number(low.match(/season\s*(\d+)/)?.[1] ?? low.match(/(\d+)(?:st|nd|rd|th) season/)?.[1] ?? 0);
    const key = low
      .replace(root, "")
      .replace(/\d+(st|nd|rd|th)|\b(season|part|cour|stage)\b|\b(ii|iii|iv)\b/g, "")
      .split(" - ")[0]
      .replace(/[^\p{L}]/gu, "");
    const samePart = lastKey !== null && (number ? number === season : key === lastKey && (key !== "" || asked > 1));
    if (samePart) part = asked > 1 ? asked : part + 1;
    else {
      season = number || season + 1;
      part = asked || 1;
    }
    lastKey = key;
    const split = samePart || asked > 0;
    return { label: split ? `Season ${season} Part ${part}` : `Season ${season}`, season, part: split ? part : null };
  };
}

/** Web releases that continue the story (Stone Ocean, Steel Ball Run), not promos or shorts. */
export const isMainWeb = (format: string | null | undefined, title: string, firstTitle: string) =>
  format === "ONA" &&
  title.toLowerCase().includes(firstTitle.replace(/\s*\(TV\)/i, "").split(":")[0]!.trim().toLowerCase()) &&
  !/\b(pv|mini|chibi|special|recap|theater|break time|petit)\b/i.test(title);
