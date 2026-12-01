import { useEffect, useState } from "react";

import { parseSeasonTitle } from "@/lib/season-titles";
import { tmdbCall } from "@/lib/tmdb";

/**
 * Real episode titles and pictures from TMDB for an AniList anime (doc: "each series has 4 seasons but TMDB has
 * one id: for each season use that season's titles and thumbnails").
 *
 * How the right TMDB episodes are found, without guessing:
 *  1. TMDB is searched by the anime's name (without "Season 2", "Part 2"...), a few candidates at most.
 *  2. For a candidate, ALL its seasons are read and laid end to end as one list of episodes with their air dates.
 *  3. The AniList entry's start date finds where it begins in that list (a 2nd season, a "Part 2" cour, or the first
 *     episode of a show that runs for 1,000 episodes all begin where TMDB's air dates say they do).
 *  4. The entry's episode N is then the Nth episode from there. The match is only accepted when the date of the
 *     last episode also fits AniList's end date. If anything does not fit, NO TMDB data is used (never a wrong title).
 */
export type TmdbEp = { title: string | null; still: string | null; /** Minutes, as TMDB lists them for this episode. */ runtime: number | null };
type Flat = { s: number; e: number; name: string; still: string | null; air: string | null; rt: number | null };

const STILL = "https://image.tmdb.org/t/p/w300";
const DAY = 86_400_000;
const TTL = 7 * DAY;
const SERIES_CACHE = "tyshi-tmdbseries-v2";
const MAP_CACHE = "tyshi-tmdbmap-v2";

type SeriesCache = Record<string, { at: number; eps: Flat[] }>;
type MapCache = Record<string, { at: number; v: [number, string | null, string | null, number | null][] | null }>;

const read = <T,>(key: string): T => {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "{}") as T;
  } catch {
    return {} as T;
  }
};
const write = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full: not remembered */
  }
};
/** Keep only the newest few entries so the browser's storage never fills up. */
const prune = <V extends { at: number }>(cache: Record<string, V>, keep: number) => {
  const keys = Object.keys(cache).sort((a, b) => cache[b].at - cache[a].at);
  for (const k of keys.slice(keep)) delete cache[k];
};

/* -------------------------------------------------------------- TMDB reading */

async function readSeries(tvId: number): Promise<Flat[]> {
  const cache = read<SeriesCache>(SERIES_CACHE);
  const hit = cache[tvId];
  if (hit && Date.now() - hit.at < TTL) return hit.eps;

  const show = await tmdbCall<{ seasons?: { season_number: number; episode_count: number }[] }>(`/tv/${tvId}`);
  const seasons = (show.seasons ?? []).filter((s) => s.season_number >= 1 && s.episode_count > 0).map((s) => s.season_number);
  const flat: Flat[] = [];
  // Read the seasons a few at a time (TMDB is happy with this and it stays quick for 20+ seasons).
  for (let i = 0; i < seasons.length; i += 5) {
    const part = await Promise.all(
      seasons.slice(i, i + 5).map((n) =>
        tmdbCall<{ episodes?: { episode_number: number; name?: string; still_path?: string | null; air_date?: string | null; runtime?: number | null }[] }>(
          `/tv/${tvId}/season/${n}`,
        ),
      ),
    );
    part.forEach((p, k) => {
      for (const e of p.episodes ?? []) {
        flat.push({
          s: seasons[i + k],
          e: e.episode_number,
          name: e.name?.trim() ?? "",
          still: e.still_path ? STILL + e.still_path : null,
          air: e.air_date || null,
          rt: typeof e.runtime === "number" && e.runtime > 0 ? Math.round(e.runtime) : null,
        });
      }
    });
  }
  flat.sort((a, b) => a.s - b.s || a.e - b.e);
  const fresh = read<SeriesCache>(SERIES_CACHE);
  fresh[tvId] = { at: Date.now(), eps: flat };
  prune(fresh, 6);
  write(SERIES_CACHE, fresh);
  return flat;
}

/* --------------------------------------------------------------- the matching */

type FuzzyDate = { year: number | null; month: number | null; day: number | null } | null | undefined;
const toMs = (d: FuzzyDate, fallbackDay: number): number | null =>
  d?.year ? Date.UTC(d.year, (d.month ?? 7) - 1, d.day ?? fallbackDay) : null;
const dateMs = (air: string | null) => (air ? Date.parse(`${air}T00:00:00Z`) : NaN);

export type EpisodeMedia = {
  id: number;
  format?: string | null;
  episodes?: number | null;
  title: { romaji?: string | null; english?: string | null; native?: string | null };
  startDate?: FuzzyDate;
  endDate?: FuzzyDate;
  nextAiringEpisode?: { episode: number } | null;
};

/** Where does this AniList entry begin inside TMDB's end-to-end list, and does the whole entry fit? */
function align(media: EpisodeMedia, list: Flat[]): number | null {
  const exact = Boolean(media.startDate?.day);
  const start = toMs(media.startDate, 15);
  if (start === null) return null;
  // AniList and TMDB agree to within a day or two (time zones). Anything a week earlier is the PREVIOUS episode.
  // A missing day means "somewhere in that month", so the window is wider.
  const slack = exact ? 3 * DAY : 24 * DAY;
  const i0 = list.findIndex((x) => {
    const t = dateMs(x.air);
    return !Number.isNaN(t) && t >= start - slack;
  });
  if (i0 < 0) return null;
  const first = dateMs(list[i0].air);
  if (first > start + slack + 10 * DAY) return null; // the next TMDB episode is much later: not this entry

  const aired = media.nextAiringEpisode ? media.nextAiringEpisode.episode - 1 : (media.episodes ?? 0);
  if (aired > 0) {
    const last = list[i0 + aired - 1];
    if (!last) {
      // TMDB is shorter than AniList. Fine only for a show still airing (TMDB lags a little behind).
      if (!media.nextAiringEpisode || list.length - i0 < aired - 3) return null;
    } else if (!media.nextAiringEpisode) {
      // A finished entry: its last episode must fall near AniList's end date.
      const end = toMs(media.endDate, 28);
      const t = dateMs(last.air);
      if (end !== null && !Number.isNaN(t) && Math.abs(t - end) > 50 * DAY) return null;
    }
  }
  return i0;
}

const isRealName = (name: string) => name.length > 0 && !/^(?:episode|ep\.?)\s*\d+$/i.test(name);

export async function loadTmdbEpisodes(media: EpisodeMedia): Promise<Map<number, TmdbEp>> {
  const out = new Map<number, TmdbEp>();
  if (!["TV", "TV_SHORT", "ONA", "OVA"].includes(media.format ?? "") || !media.startDate?.year) return out;

  const cache = read<MapCache>(MAP_CACHE);
  const hit = cache[media.id];
  const ttl = media.nextAiringEpisode ? DAY / 2 : TTL; // a running show is looked at again every 12 hours
  if (hit && Date.now() - hit.at < (hit.v ? ttl : 2 * DAY)) {
    for (const [n, title, still, runtime] of hit.v ?? []) out.set(n, { title, still, runtime: runtime ?? null });
    return out;
  }

  // Candidate names without "Season 2" / "Part 2" (the series name is what TMDB knows).
  const names = [media.title.english, media.title.romaji]
    .filter((t): t is string => Boolean(t))
    .map((t) => parseSeasonTitle(t).base.trim() || t)
    .filter((t, i, all) => all.indexOf(t) === i)
    .slice(0, 2);

  const tried = new Set<number>();
  let found: [number, string | null, string | null, number | null][] | null = null;
  try {
    for (const name of names) {
      const res = await tmdbCall<{ results?: { id: number }[] }>("/search/tv", { query: name, include_adult: "false" });
      for (const candidate of (res.results ?? []).slice(0, 5)) {
        if (tried.has(candidate.id) || tried.size >= 6) continue;
        tried.add(candidate.id);
        const list = await readSeries(candidate.id);
        const i0 = align(media, list);
        if (i0 === null) continue;
        const total = media.nextAiringEpisode ? media.nextAiringEpisode.episode - 1 : (media.episodes ?? list.length - i0);
        const rows: [number, string | null, string | null, number | null][] = [];
        for (let n = 1; n <= total && i0 + n - 1 < list.length; n++) {
          const ep = list[i0 + n - 1];
          rows.push([n, isRealName(ep.name) ? ep.name : null, ep.still, ep.rt]);
        }
        if (rows.length) {
          found = rows;
          break;
        }
      }
      if (found) break;
    }
  } catch {
    return out; // TMDB unreachable: nothing is remembered, try again next time
  }

  const fresh = read<MapCache>(MAP_CACHE);
  fresh[media.id] = { at: Date.now(), v: found };
  prune(fresh, 30);
  write(MAP_CACHE, fresh);
  for (const [n, title, still, runtime] of found ?? []) out.set(n, { title, still, runtime });
  return out;
}

/** TMDB titles and pictures for one anime, by episode number. `done` becomes true once TMDB has answered (match or not). */
export function useTmdbEpisodes(media: EpisodeMedia | null, enabled: boolean): { eps: Map<number, TmdbEp>; done: boolean } {
  const [state, setState] = useState<{ eps: Map<number, TmdbEp>; done: boolean }>({ eps: new Map(), done: false });
  const id = media?.id ?? null;
  useEffect(() => {
    setState({ eps: new Map(), done: false });
    if (!enabled || !media || id === null || id >= 900_000_000) {
      setState({ eps: new Map(), done: true });
      return;
    }
    let active = true;
    void loadTmdbEpisodes(media).then((m) => active && setState({ eps: m, done: true }));
    return () => {
      active = false;
    };
    // The entry itself decides what is loaded; its id and airing state are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, enabled, media?.nextAiringEpisode?.episode]);
  return state;
}
