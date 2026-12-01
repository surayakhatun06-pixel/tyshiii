/**
 * An EXPLICIT "episode changed / next episode" message from the player frame, with the episode number it moved to.
 * Only messages whose name says so count (not progress or time messages that merely carry an episode number).
 * Accepted shapes, plain or as a JSON string:  { type|event|eventName|action|name: "episodechange", episode: 5 }
 * (the number may also sit under `data`). Returns null for everything else.
 */
export function parseEpisodeChange(raw: unknown): number | null {
  let data = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  const name = [obj.type, obj.event, obj.eventName, obj.action, obj.name].find((v) => typeof v === "string") as string | undefined;
  if (!name || !/^(next|next[-_ ]?episode|episode[-_ ]?(change|changed|switch|switched|select|selected)|episodechange)$/i.test(name.trim())) return null;
  const nested = obj.data && typeof obj.data === "object" ? (obj.data as Record<string, unknown>) : {};
  for (const source of [obj, nested]) {
    for (const key of ["episode", "ep", "episodeNumber", "episode_number", "epNum", "number"]) {
      const v = source[key];
      const n = typeof v === "string" ? Number(v) : v;
      if (typeof n === "number" && Number.isSafeInteger(n) && n >= 1) return n;
    }
  }
  return null;
}

