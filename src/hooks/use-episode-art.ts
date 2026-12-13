import { useCallback, useMemo } from "react";

import type { MediaDetail } from "@/lib/anilist";
import { parseStreamingEpisodes } from "@/lib/anilist";
import { isDefaultEpisodeTitle, minutesFromSeconds } from "@/lib/format";
import { useJikanTitles } from "@/lib/jikan";
import { useFeature } from "@/lib/site-features";
import { useTmdbEpisodes } from "@/lib/tmdb-episodes";
import type { SavedVideo } from "@/hooks/use-videos";

/**
 * Episode titles, pictures and durations for an anime. ONE hook for the details page and the player page, so an
 * episode has the same title, still and length on both.
 *  - title:    one you saved by hand > TMDB > AniList > MyAnimeList > "Episode N"
 *  - picture:  one you saved by hand > TMDB's still of that episode > AniList's > (the caller's artwork)
 *  - duration: TMDB's runtime for that very episode > AniList's usual episode length > nothing shown
 */
export function useEpisodeArt(media: MediaDetail) {
  // AniList thumbnails only count when they can be matched to an episode NUMBER (never by list order).
  const publicEpisodeThumbs = useMemo(() => {
    const entries = media.streamingEpisodes ?? [];
    const thumbs = new Map<number, string>();
    for (const entry of entries) {
      if (!entry.thumbnail) continue;
      const match =
        entry.title?.match(/(?:episode|ep\.?|#)\s*0*(\d+)/i) ?? entry.title?.match(/^\s*0*(\d+)\b/);
      if (match) thumbs.set(Number(match[1]), entry.thumbnail);
    }
    if (media.episodes && entries.length === media.episodes) {
      entries.forEach((entry, index) => {
        if (entry.thumbnail && !thumbs.has(index + 1)) thumbs.set(index + 1, entry.thumbnail);
      });
    }
    return thumbs;
  }, [media.streamingEpisodes, media.episodes]);
  const aniTitlesOn = useFeature("episodeTitles");
  const aniTitles = useMemo(
    () => (aniTitlesOn ? parseStreamingEpisodes(media.streamingEpisodes, media.episodes).titles : new Map<number, string>()),
    [aniTitlesOn, media.streamingEpisodes, media.episodes],
  );
  // TMDB is the main source: the right season of the series is found by air date.
  const { eps: tmdbEps, done: tmdbDone } = useTmdbEpisodes(media, aniTitlesOn);
  const tmdbTitleCount = useMemo(() => [...tmdbEps.values()].filter((e) => e.title).length, [tmdbEps]);
  // MyAnimeList fills what is still missing (only asked for after TMDB has answered).
  const knownEpisodes = Math.max(media.episodes ?? 0, media.nextAiringEpisode ? media.nextAiringEpisode.episode - 1 : 0);
  const missingTitles = aniTitlesOn && tmdbDone && knownEpisodes > Math.max(aniTitles.size, tmdbTitleCount);
  const malTitles = useJikanTitles(media.idMal, missingTitles && !(media.format === "MOVIE"));

  const titleFor = useCallback(
    (episode: SavedVideo) => {
      const n = episode.episode;
      if (episode.cloud && !isDefaultEpisodeTitle(episode.title, n)) return episode.title;
      if (n !== undefined) {
        const found = tmdbEps.get(n)?.title ?? aniTitles.get(n) ?? malTitles.get(n);
        if (found) return found;
      }
      if (!isDefaultEpisodeTitle(episode.title, n)) return episode.title;
      return n !== undefined ? `Episode ${n}` : "Extra";
    },
    [tmdbEps, aniTitles, malTitles],
  );
  const thumbnailFor = useCallback(
    (episode: SavedVideo) => {
      const n = episode.episode;
      return (
        (episode.cloud ? episode.thumbnail : undefined) ??
        (n !== undefined ? (tmdbEps.get(n)?.still ?? undefined) : undefined) ??
        episode.thumbnail ??
        (n === undefined ? undefined : publicEpisodeThumbs.get(n))
      );
    },
    [tmdbEps, publicEpisodeThumbs],
  );
  // Length: what the player itself reported for an episode you have played (exact) > TMDB's runtime for that very
  // episode > AniList's usual length. Nothing is shown when none of them knows.
  const minutesFor = useCallback(
    (episode: SavedVideo, playedSeconds?: number | null): number | null =>
      minutesFromSeconds(playedSeconds) ??
      (episode.episode !== undefined ? tmdbEps.get(episode.episode)?.runtime : null) ??
      media.duration ??
      null,
    [tmdbEps, media.duration],
  );
  return { titleFor, thumbnailFor, minutesFor, tmdbEps };
}
