import { useEffect, useState } from "react";

/**
 * Episode titles from MyAnimeList through Jikan (free, no key). Used only for episodes AniList has no title for.
 * Titles are kept on the device for a day, so a show is looked up at most once per day. Jikan allows about
 * 3 requests a second, so pages (100 episodes each) are read one after another and never block playback.
 */
const CACHE = "tyshi-jikan-v1";
const FRESH_MS = 24 * 3600 * 1000;
const MAX_PAGES = 30; // 3,000 episodes is more than any show

type Cached = Record<string, { at: number; titles: Record<string, string> }>;
const readCache = (): Cached => {
  try {
    return JSON.parse(window.localStorage.getItem(CACHE) ?? "{}") as Cached;
  } catch {
    return {};
  }
};

const inflight = new Map<number, Promise<Map<number, string>>>();

export function loadJikanTitles(malId: number, onPage?: (partial: Map<number, string>) => void): Promise<Map<number, string>> {
  const hit = readCache()[malId];
  if (hit && Date.now() - hit.at < FRESH_MS) {
    return Promise.resolve(new Map(Object.entries(hit.titles).map(([k, v]) => [Number(k), v])));
  }
  let p = inflight.get(malId);
  if (!p) {
    p = (async () => {
      const titles = new Map<number, string>();
      for (let page = 1; page <= MAX_PAGES; page++) {
        try {
          const res = await fetch(`https://api.jikan.moe/v4/anime/${malId}/episodes?page=${page}`);
          if (res.status === 429) {
            await new Promise((r) => setTimeout(r, 1200)); // slow down, then retry this page
            page -= 1;
            continue;
          }
          if (!res.ok) break;
          const body = (await res.json()) as {
            data?: { mal_id: number; title?: string | null }[];
            pagination?: { has_next_page?: boolean };
          };
          for (const e of body.data ?? []) {
            const t = e.title?.trim();
            if (t && e.mal_id > 0) titles.set(e.mal_id, t);
          }
          onPage?.(new Map(titles));
          if (!body.pagination?.has_next_page) break;
          await new Promise((r) => setTimeout(r, 400));
        } catch {
          break;
        }
      }
      if (titles.size) {
        try {
          const cache = readCache();
          cache[malId] = { at: Date.now(), titles: Object.fromEntries(titles) };
          window.localStorage.setItem(CACHE, JSON.stringify(cache));
        } catch {
          /* not remembered */
        }
      }
      inflight.delete(malId);
      return titles;
    })();
    inflight.set(malId, p);
  }
  return p;
}

/** MyAnimeList episode titles for one anime, only when `needed` (some episodes have no title yet). */
export function useJikanTitles(malId: number | null | undefined, needed: boolean): Map<number, string> {
  const [titles, setTitles] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    setTitles(new Map());
    if (!malId || !needed) return;
    let active = true;
    void loadJikanTitles(malId, (partial) => active && setTitles(partial)).then((full) => active && setTitles(full));
    return () => {
      active = false;
    };
  }, [malId, needed]);
  return titles;
}
