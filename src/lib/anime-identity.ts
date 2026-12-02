import type { MediaDetail } from "@/lib/anilist";
import { isCustomId } from "@/lib/cloud-episodes";
import { guessEpisodeCount } from "@/lib/episode-count";
import { parseBestTitle } from "@/lib/season-titles";

/**
 * ANIME IDENTITY: which anime this is, what it is called and what it looks like, resolved ONCE and shared by the
 * details page and the player page (both read it through useMedia, which gets it from the page's query), so neither
 * page ever shows AniList artwork first and then swaps it, and navigating between the pages changes nothing.
 *
 * The page's query waits for this (the route shows its skeleton meanwhile) and TMDB's title and picture are what
 * paint first. AniList is used only when there is NO confident TMDB match (or TMDB did not answer within a short
 * time), and then it is AniList from the very first paint, never swapped afterwards.
 *
 * How a TMDB match is accepted (never by a loose name):
 *   1. the admin's confirmed match (Admin > TMDB) when there is one (0 = "no match"), else
 *   2. a TMDB search by the anime's titles; only a result whose name EQUALS one of the titles is considered, and
 *   3. its seasons are read once (/tv/{id}); the entry must start within ~75 days of a TMDB season's air date.
 * What is taken from the match:
 *   - poster: that season's poster (an entry that spans several TMDB seasons, like a 1,000-episode run, gets the
 *     series poster); backdrop: the series backdrop;
 *   - title: TMDB's series name when the entry is the series itself (TMDB season 1, or a run spanning seasons).
 *     A later season keeps its AniList title, because TMDB's series name cannot tell Season 2 from Season 1.
 */

export type TmdbIdentity = {
  tmdbId: number;
  /** The TMDB season this entry begins in. */
  season: number | null;
  /** TMDB's series name when it should be shown as the title, else null. */
  name: string | null;
  poster: string | null;
  backdrop: string | null;
};

const IMG = "https://image.tmdb.org/t/p/";
const POSTER_SIZE = "w500";
const BACKDROP_SIZE = "w1280";
const DAY = 86_400_000;

/* ------------------------------------------------------------------ pure merge */

/** Layer a TMDB identity onto the anime record. No identity changes nothing but records where the artwork came from. */
export function applyIdentity(media: MediaDetail, id: TmdbIdentity | null): MediaDetail {
  const posterFallback = media.coverImage.extraLarge ?? media.coverImage.large ?? null;
  const bannerFallback = media.bannerImage ?? null;
  if (!id || (!id.poster && !id.backdrop && !id.name)) {
    return { ...media, artwork: { source: "anilist", tmdbId: id?.tmdbId ?? null, posterFallback, bannerFallback } };
  }
  return {
    ...media,
    title: id.name ? { ...media.title, english: id.name } : media.title,
    coverImage: id.poster ? { ...media.coverImage, extraLarge: id.poster, large: id.poster } : media.coverImage,
    bannerImage: id.backdrop ?? media.bannerImage,
    artwork: { source: "tmdb", tmdbId: id.tmdbId, posterFallback, bannerFallback },
  };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, "");

type RawSeason = { season_number: number; episode_count?: number; air_date?: string | null; poster_path?: string | null };
export type RawShow = {
  name?: string;
  original_name?: string;
  first_air_date?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  seasons?: RawSeason[];
};

const dateMs = (d: { year?: number | null; month?: number | null; day?: number | null } | null | undefined) =>
  d?.year ? Date.UTC(d.year, (d.month ?? 6) - 1, d.day ?? 15) : null;

/** Pure: decide from a TMDB show and the AniList entry whether they are the same thing, and what to take. */
export function matchShow(
  tmdbId: number,
  show: RawShow,
  entry: { startMs: number | null; episodes: number; trusted: boolean },
): TmdbIdentity | null {
  const seasons = (show.seasons ?? []).filter((s) => s.season_number >= 1);
  const dated = seasons
    .map((s) => ({ s, at: s.air_date ? Date.parse(s.air_date) : NaN }))
    .filter((x) => !Number.isNaN(x.at));
  let mapped: RawSeason | null = null;
  if (entry.startMs !== null) {
    const best = dated
      .map((x) => ({ ...x, d: Math.abs(x.at - (entry.startMs as number)) }))
      .sort((a, b) => a.d - b.d)[0];
    if (best && best.d <= 75 * DAY) mapped = best.s;
  }
  if (!mapped && !entry.trusted) return null; // the dates do not line up: not the same thing
  const seriesPoster = show.poster_path ? `${IMG}${POSTER_SIZE}${show.poster_path}` : null;
  const backdrop = show.backdrop_path ? `${IMG}${BACKDROP_SIZE}${show.backdrop_path}` : null;
  const later = mapped ? seasons.filter((s) => s.season_number > (mapped as RawSeason).season_number).length : 0;
  // One AniList entry that covers several TMDB seasons (a long-running show): the series art represents all of it.
  const spanning = Boolean(mapped) && later > 0 && entry.episodes > (mapped?.episode_count ?? 0) + 6;
  const seasonNo = mapped?.season_number ?? null;
  const isSeries = spanning || seasonNo === 1 || seasonNo === null;
  const seasonPoster = mapped?.poster_path ? `${IMG}${POSTER_SIZE}${mapped.poster_path}` : null;
  const poster = spanning ? seriesPoster : (seasonPoster ?? (seasonNo === 1 || seasonNo === null ? seriesPoster : null));
  return { tmdbId, season: seasonNo, name: isSeries ? (show.name ?? null) : null, poster, backdrop };
}

/* ----------------------------------------------------------------- the cache */

const CACHE = "tyshi-identity-v2:";
const FRESH = 14 * DAY;
const NONE_FRESH = 2 * DAY;
type Stored = { at: number; v: TmdbIdentity | null };
const mem = new Map<number, Stored>();

const fresh = (s: Stored | undefined) => Boolean(s) && Date.now() - (s as Stored).at < (s?.v ? FRESH : NONE_FRESH);

function peek(id: number): Stored | undefined {
  const hit = mem.get(id);
  if (hit) return hit;
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(CACHE + id);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as Stored;
    if (v && typeof v.at === "number") {
      mem.set(id, v);
      return v;
    }
  } catch {
    /* unreadable: look it up again */
  }
  return undefined;
}

function remember(id: number, v: TmdbIdentity | null) {
  const stored: Stored = { at: Date.now(), v };
  mem.set(id, stored);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE + id, JSON.stringify(stored));
  } catch {
    /* not remembered */
  }
}

/* ------------------------------------------------------------------ the lookup */

const inflight = new Map<number, Promise<TmdbIdentity | null>>();

async function lookup(media: MediaDetail): Promise<TmdbIdentity | null> {
  const { tmdbCall, searchTmdb } = await import("@/lib/tmdb");
  const entry = {
    startMs: dateMs(media.startDate),
    episodes: Math.max(media.episodes ?? 0, guessEpisodeCount(media)),
    trusted: false,
  };

  // 1. The admin's confirmed match (browser only: it lives in Firestore).
  let forced: number | undefined;
  if (typeof window !== "undefined") {
    try {
      const { loadTmdbMatches } = await import("@/lib/universal-servers");
      forced = (await loadTmdbMatches())[String(media.id)]?.tmdbId;
    } catch {
      /* no admin match available */
    }
  }
  if (forced === 0) return null;
  if (forced && forced > 0) {
    const show = await tmdbCall<RawShow>(`/tv/${forced}`);
    return matchShow(forced, show, { ...entry, trusted: true });
  }

  // 2. Search by the entry's own titles (without "Season 2" / "Part 2"); only an EXACT name is considered.
  const names = new Set<string>();
  for (const t of [media.title.english, media.title.romaji]) {
    if (!t) continue;
    const base = parseBestTitle(media.title, t).base || t;
    names.add(base);
    names.add(t);
  }
  const wanted = [...names].slice(0, 4);
  const seen = new Set<number>();
  for (const q of wanted.slice(0, 2)) {
    let hits: Awaited<ReturnType<typeof searchTmdb>> = [];
    try {
      hits = await searchTmdb(q);
    } catch {
      continue;
    }
    const exact = hits
      .filter((h) => !seen.has(h.id) && [h.name, h.originalName].some((n) => wanted.some((w) => norm(w) === norm(n))))
      .sort((a, b) => b.popularity - a.popularity)
      .slice(0, 2);
    for (const h of exact) {
      seen.add(h.id);
      const show = await tmdbCall<RawShow>(`/tv/${h.id}`);
      const found = matchShow(h.id, show, entry);
      if (found) return found;
    }
  }
  return null;
}

/** The identity for an anime: remembered, or looked up once. A failed lookup is not remembered (tried again next time). */
export function resolveIdentity(media: MediaDetail): Promise<TmdbIdentity | null> {
  const stored = peek(media.id);
  if (fresh(stored)) return Promise.resolve((stored as Stored).v);
  let job = inflight.get(media.id);
  if (!job) {
    job = lookup(media)
      .then((v) => {
        remember(media.id, v);
        return v;
      })
      .finally(() => inflight.delete(media.id));
    inflight.set(media.id, job);
  }
  return job;
}

const TMDB_FORMATS = new Set(["TV", "TV_SHORT", "ONA"]);

/**
 * The anime record with its identity applied, ready for the first paint. Waits up to `ms` for TMDB; after that the
 * page uses AniList for this visit while the lookup finishes in the background for the next one.
 */
export async function withIdentity(media: MediaDetail, ms = 2500): Promise<MediaDetail> {
  if (isCustomId(media.id) || !TMDB_FORMATS.has(media.format ?? "") || guessEpisodeCount(media) < 1) {
    return applyIdentity(media, null);
  }
  const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), ms));
  const result = await Promise.race([resolveIdentity(media).catch(() => null), timeout]);
  return applyIdentity(media, result === "timeout" ? null : result);
}
