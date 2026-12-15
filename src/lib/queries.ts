import { queryOptions, type QueryClient } from "@tanstack/react-query";

import {
  browseMedia,
  currentSeason,
  getMedia,
  nextSeason,
  recentlyAired,
  type BrowseVars,
  type MediaCard,
} from "./anilist";
import { withIdentity } from "./anime-identity";
import { getAnimeDoc, isCustomId } from "./cloud-episodes";
import { firebaseConfigured } from "./firebase";
import { getFeature } from "./site-features";
import { getCustomMedia } from "./custom-series";

const HOUR = 1000 * 60 * 60;

export function browseQuery(vars: BrowseVars) {
  return queryOptions({
    queryKey: ["anilist", "browse", vars],
    queryFn: () => browseMedia(vars),
    staleTime: HOUR,
  });
}

export function mediaQuery(id: number) {
  const custom = isCustomId(id);
  return queryOptions({
    queryKey: ["anilist", "media", id],
    // AniList's record comes back with its TMDB identity (title, poster, backdrop) already applied, so the page paints
    // the final title and picture on its first frame instead of AniList's and then swapping them.
    queryFn: async () => {
      if (custom) return getCustomMedia(id);
      const anilist = await getMedia(id);
      const withTmdb = await withIdentity(anilist);
      // Admin > Features > "AniList posters everywhere": keep AniList's poster so every page shows the same picture.
      return getFeature("anilistPosters") ? { ...withTmdb, coverImage: anilist.coverImage } : withTmdb;
    },
    // Custom series come from Firestore, so always re-check them when a page opens.
    // A running show is re-checked every 5 minutes, and again right after its next episode's air time (1.6).
    // A finished show keeps the one-hour cache, so AniList is not called more than needed.
    staleTime: custom ? 0 : (query) => (query.state.data?.nextAiringEpisode ? 1000 * 60 * 5 : HOUR),
    refetchInterval: custom
      ? false
      : (query) => {
          const next = (query.state.data as { nextAiringEpisode?: { timeUntilAiring: number } | null } | undefined)?.nextAiringEpisode;
          if (!next) return false;
          // Never faster than every 5 minutes, but wake up just after the air time passes.
          const untilAir = Math.max(30_000, (next.timeUntilAiring + 90) * 1000);
          return Math.min(1000 * 60 * 5, untilAir);
        },
  });
}

/** The admin's hand edits of an anime (title, poster, about...). Fetched together with the page, never after it. */
export const animeDocQuery = (id: number) =>
  queryOptions({
    queryKey: ["anime-doc", id],
    queryFn: () => getAnimeDoc(id),
    staleTime: 60_000,
  });

/** Used by the route loaders: loads the edit document in parallel with AniList (browser only, never fails the page). */
export function prefetchAnimeDoc(client: QueryClient, id: number): Promise<unknown> {
  if (typeof window === "undefined" || !firebaseConfigured || isCustomId(id)) return Promise.resolve();
  return client.ensureQueryData(animeDocQuery(id)).catch(() => undefined);
}

export const trendingQuery = () => browseQuery({ sort: ["TRENDING_DESC"], perPage: 20 });

export const thisSeasonQuery = () => {
  const { season, year } = currentSeason();
  return browseQuery({ season, seasonYear: year, sort: ["POPULARITY_DESC"], perPage: 20 });
};

/**
 * "Coming next season": the titles AniList files under the next season, plus (when that
 * list is still thin because studios haven't announced everything) the most anticipated
 * not-yet-released titles. Music videos and one-off specials are left out, and anything
 * that is already finished or cancelled never shows.
 */
export const nextSeasonQuery = () => {
  const { season, year } = nextSeason();
  return queryOptions({
    queryKey: ["anilist", "next-season", season, year],
    queryFn: async () => {
      const [bySeason, soon] = await Promise.all([
        browseMedia({ season, seasonYear: year, sort: ["POPULARITY_DESC"], perPage: 30 }),
        browseMedia({ status: "NOT_YET_RELEASED", sort: ["POPULARITY_DESC"], perPage: 30 }),
      ]);
      const keep = (m: MediaCard) =>
        m.format !== "MUSIC" && m.format !== "SPECIAL" && m.status !== "FINISHED" && m.status !== "CANCELLED";
      const seen = new Set<number>();
      const merged: MediaCard[] = [];
      for (const m of bySeason.media.filter(keep)) {
        seen.add(m.id);
        merged.push(m);
      }
      if (merged.length < 14) {
        for (const m of soon.media.filter(keep)) {
          if (seen.has(m.id) || merged.length >= 20) continue;
          seen.add(m.id);
          merged.push(m);
        }
      }
      return { ...bySeason, media: merged.slice(0, 20) };
    },
    staleTime: HOUR,
  });
};

export const allTimePopularQuery = () => browseQuery({ sort: ["POPULARITY_DESC"], perPage: 20 });

export const topRatedQuery = () => browseQuery({ sort: ["SCORE_DESC"], perPage: 20 });

export const topAiringQuery = () =>
  browseQuery({ status: "RELEASING", sort: ["TRENDING_DESC"], perPage: 10 });

export const recentlyAiredQuery = () =>
  queryOptions({
    queryKey: ["anilist", "recently-aired"],
    queryFn: () => recentlyAired(100),
    staleTime: 1000 * 60 * 5,
    refetchInterval: 1000 * 60 * 5,
  });
