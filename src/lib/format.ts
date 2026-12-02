export function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** 1112 -> "18:32", 3725 -> "1:02:05" */
export function formatClock(totalSeconds: number) {
  const s = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(sec)}` : `${m}:${pad2(sec)}`;
}

/** 754 -> "13m left", 4000 -> "1h 7m left", 20 -> "<1m left" */
export function formatRemaining(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return "<1m left";
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h > 0) return m ? `${h}h ${m}m left` : `${h}h left`;
  return `${m}m left`;
}

/** Episode 7 -> "07"; extras (no number) -> "Extra". */
export function episodeNumberLabel(episode: number | undefined | null) {
  return episode === undefined || episode === null ? "Extra" : pad2(episode);
}

/** True when a title is just the auto-generated "Episode 7" placeholder. */
export function isDefaultEpisodeTitle(title: string, episode: number | undefined | null) {
  const t = title.trim().toLowerCase();
  if (!t) return true;
  if (episode === undefined || episode === null) return false;
  return new RegExp(`^(episode|ep\\.?)\\s*0*${episode}$`, "i").test(t);
}

/**
 * A length in minutes as people read it: "24 min." for an episode, "1:39h" once it passes an hour (a movie).
 * The short form ("24m" / "1:39h") is for small labels on pictures.
 */
export function formatDuration(minutes: number, short = false): string {
  const m = Math.max(0, Math.round(minutes));
  if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}h`;
  return short ? `${m}m` : `${m} min.`;
}

/** Minutes from a length the player reported in seconds (only when it is a believable episode/movie length). */
export function minutesFromSeconds(seconds: number | null | undefined): number | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 120 || seconds > 6 * 3600) return null;
  return Math.round(seconds / 60);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * What to tell someone who opens an anime that has nothing to watch yet:
 *  - not out yet and the date is known:   "Releases on March 5, 2027" (or "Releases in March 2027" / "Expected in 2027"
 *    when AniList only knows the month or the year);
 *  - not out yet and no date announced:   "Not released yet";
 *  - already out (just no episodes here): "Nothing to watch yet".
 */
export function releaseMessage(m: {
  status: string | null;
  startDate: { year?: number | null; month?: number | null; day?: number | null } | null | undefined;
}): { title: string; detail: string } {
  const notOut = m.status === "NOT_YET_RELEASED";
  if (!notOut) return { title: "Nothing to watch yet", detail: "No episodes are available yet. Check back soon." };
  const { year, month, day } = m.startDate ?? {};
  if (year && month && day) {
    const date = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
    return { title: "Not released yet", detail: `Releases on ${date}.` };
  }
  if (year && month) return { title: "Not released yet", detail: `Releases in ${MONTHS[month - 1]} ${year}.` };
  if (year) return { title: "Not released yet", detail: `Expected in ${year}.` };
  return { title: "Not released yet", detail: "No release date has been announced." };
}
