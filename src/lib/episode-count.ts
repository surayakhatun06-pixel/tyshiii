/**
 * Total episode count: how many episodes exist right now, from AniList. This is the ONE definition shared by the
 * cards, the details page, the player and the dub logic. (It is never a dub number.)
 */
export type CountInput = {
  episodes: number | null;
  status: string | null;
  format: string | null;
  nextAiringEpisode: { episode: number } | null;
};

/**
 * How many episodes are available right now, from AniList: finished shows use the full total;
 * running shows only what has aired; nothing known gives 0 (so no wrong number is ever shown).
 */
export function guessEpisodeCount(m: CountInput): number {
  const cap = (n: number) => Math.max(0, Math.min(3000, Math.floor(n)));
  // A movie is always one title, however many "episodes" (chapters, segments) AniList lists for it.
  if (m.format === "MOVIE") return m.status === "NOT_YET_RELEASED" ? 0 : 1;
  if (m.status === "RELEASING") {
    const aired = m.nextAiringEpisode ? m.nextAiringEpisode.episode - 1 : (m.episodes ?? 0);
    return cap(m.episodes ? Math.min(m.episodes, aired) : aired);
  }
  if (m.status === "NOT_YET_RELEASED") return 0;
  if (!m.episodes) return m.format === "MOVIE" && m.status === "FINISHED" ? 1 : 0;
  return cap(m.episodes);
}
