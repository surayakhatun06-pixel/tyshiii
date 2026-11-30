/**
 * Dub status for one anime, resolved from public data (no backend). Pure functions, no React, no network.
 *
 * Data sources (loaded by dub-data.ts):
 *   - AniList: id, idMal, status, episodes, nextAiringEpisode (the media record the pages already have).
 *   - MyDubList (Joelis57/MyDubList): which anime have an English dub. KEYED BY MAL ID, with a separate "partial" list.
 *   - AniSchedule (RockinChaos/AniSchedule), Dub Schedule v2: dub episodes that are airing now and when.
 *   - DUB_OVERRIDES (dub-overrides.ts) and the admin's hand-set numbers: exact counts that always win.
 *
 * Priority, first match wins:
 *   1. A hand-set override                      -> exactly that many dubbed episodes (0 = no dub).
 *   2. In the AniSchedule dub feed (airing dub) -> dubbed = (next dub episode - 1), plus the next dub air time.
 *   3. FINISHED + in MyDubList                  -> every episode (the anime's total). A PARTIAL dub is NOT counted as
 *                                                  complete: it is "Partial dub" with no invented number.
 *   4. Still airing + in MyDubList (not in the weekly feed) -> "Dub Available" (a dub exists, no count).
 *   5. Anything else                            -> Sub only.
 * When the data could not be loaded the answer is "unknown": no dub is claimed and nothing is shown.
 */

export type DubMedia = {
  id: number;
  idMal?: number | null;
  status: string | null;
  format: string | null;
  episodes: number | null;
  nextAiringEpisode: { episode: number; airingAt?: number } | null;
};

/** Dub episodes of one anime from the schedule feed: [episode number, air time in unix seconds]. */
export type DubScheduleEntry = { id: number; idMal: number | null; episodes: [number, number][] };

export type DubData = {
  /** MyDubList answered. */
  mdlLoaded: boolean;
  /** MAL ids with an English dub (complete or not). */
  dubbed: ReadonlySet<number>;
  /** MAL ids MyDubList marks as only partially dubbed. */
  partial: ReadonlySet<number>;
  /** The schedule feed answered. */
  scheduleLoaded: boolean;
  /** By AniList id. */
  schedule: ReadonlyMap<number, DubScheduleEntry>;
  /** Hand-set exact counts by AniList id (local DUB_OVERRIDES merged with the admin's numbers). */
  overrides: Readonly<Record<string, number>>;
};

export const EMPTY_DUB_DATA: DubData = {
  mdlLoaded: false,
  dubbed: new Set(),
  partial: new Set(),
  scheduleLoaded: false,
  schedule: new Map(),
  overrides: {},
};

export type DubState =
  /** Dubbed; `dubCount` says how many episodes (null: a dub exists but the count is not known). */
  | "dubbed"
  /** MyDubList says the dub is only partial; no count is invented. */
  | "partial"
  /** Sub only. */
  | "none"
  /** The data is not available (yet): nothing is claimed. */
  | "unknown";

export type DubSource = "override" | "schedule" | "mydublist" | "none";

export type DubStatus = {
  state: DubState;
  source: DubSource;
  /** Sub episodes out so far (AniList). */
  subCount: number;
  /** Dubbed episodes: exact when known, null when a dub exists but nobody knows how many. */
  dubCount: number | null;
  /** The next dub episode and its air time (unix seconds), from the schedule feed. */
  nextDub: { episode: number; at: number } | null;
  /** The next sub episode and its air time (unix seconds), from AniList. */
  nextSub: { episode: number; at: number } | null;
  /** True for a show whose dub is airing week by week. */
  airing: boolean;
  /** Admin switched "Dub information" off: nothing is shown and nothing is blocked. */
  enabled: boolean;
  /** This episode is known to have a dub (count known and the episode is within it). */
  isDubbed: (episode: number | undefined | null) => boolean;
  /** The Dub choice may be offered for this episode. */
  canTryDub: (episode: number | undefined | null) => boolean;
};

const NEVER = () => false;

const aired = (m: DubMedia): number => {
  if (m.format === "MOVIE") return m.status === "NOT_YET_RELEASED" ? 0 : 1;
  if (m.status === "NOT_YET_RELEASED") return 0;
  if (m.nextAiringEpisode) return Math.max(0, m.nextAiringEpisode.episode - 1);
  return Math.max(0, m.episodes ?? 0);
};

const wholeEp = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;

export function resolveDub(m: DubMedia, data: DubData, enabled = true, nowSec = Math.floor(Date.now() / 1000)): DubStatus {
  const subCount = aired(m);
  const nextSub =
    m.nextAiringEpisode && typeof m.nextAiringEpisode.airingAt === "number"
      ? { episode: m.nextAiringEpisode.episode, at: m.nextAiringEpisode.airingAt }
      : null;
  const base = { subCount, nextSub, enabled, nextDub: null as DubStatus["nextDub"], airing: false };
  const make = (state: DubState, source: DubSource, dubCount: number | null, extra: Partial<DubStatus> = {}): DubStatus => ({
    ...base,
    state,
    source,
    dubCount,
    isDubbed: dubCount !== null ? (ep) => wholeEp(ep) && ep <= dubCount : NEVER,
    canTryDub:
      dubCount !== null
        ? (ep) => wholeEp(ep) && ep <= dubCount
        : state === "dubbed" || state === "partial"
          ? () => true
          : NEVER,
    ...extra,
  });

  if (!enabled) {
    return { ...make("unknown", "none", null), canTryDub: () => true };
  }

  // 1. Hand-set exact count.
  const hand = data.overrides[String(m.id)];
  if (typeof hand === "number" && hand >= 0) {
    const n = Math.floor(hand);
    return n === 0 ? make("none", "override", 0) : make("dubbed", "override", n);
  }

  // 2. Airing dub in the schedule feed.
  const entry = data.schedule.get(m.id);
  if (entry && entry.episodes.length) {
    const future = entry.episodes.filter(([, at]) => at > nowSec).sort((a, b) => a[0] - b[0]);
    const past = entry.episodes.filter(([, at]) => at <= nowSec);
    const next = future[0];
    const dubCount = next ? Math.max(0, next[0] - 1) : past.length ? Math.max(...past.map(([n]) => n)) : 0;
    const nextDub = next ? { episode: next[0], at: next[1] } : null;
    if (dubCount > 0 || nextDub) {
      return make(dubCount > 0 ? "dubbed" : "none", "schedule", dubCount, { nextDub, airing: true });
    }
  }

  // 3-5 need MyDubList (keyed by MAL id).
  if (!data.mdlLoaded) return make("unknown", "none", null);
  const mal = m.idMal ?? null;
  const inList = mal !== null && data.dubbed.has(mal);
  const isPartial = mal !== null && data.partial.has(mal);
  const finished = m.status === "FINISHED" || m.status === "CANCELLED";
  const running = m.status === "RELEASING" || m.status === "HIATUS";
  if (inList || isPartial) {
    if (isPartial) return make("partial", "mydublist", null);
    if (finished) {
      const total = m.format === "MOVIE" ? 1 : m.episodes;
      return make("dubbed", "mydublist", total && total > 0 ? total : null);
    }
    if (running) return make("dubbed", "mydublist", null);
  }
  return make("none", "none", 0);
}

/** Text for a dub chip: the number when it is known, otherwise a plain word. Null when there is no dub to show. */
export function dubChipText(s: Pick<DubStatus, "state" | "dubCount">): string | null {
  if (s.state === "partial") return "Partial";
  if (s.state !== "dubbed") return null;
  return s.dubCount !== null && s.dubCount > 0 ? String(s.dubCount) : "Available";
}

/* ------------------------------------------------------------------ parsing */

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** Tolerant: `{ "dubbed": [ids] }`, a bare array of ids, or an object keyed by id. */
export function parseMdlIds(json: unknown): Set<number> {
  const out = new Set<number>();
  const add = (v: unknown) => {
    const n = num(v);
    if (n !== null && Number.isSafeInteger(n) && n > 0) out.add(n);
  };
  if (Array.isArray(json)) json.forEach(add);
  else if (json && typeof json === "object") {
    const obj = json as Record<string, unknown>;
    if (Array.isArray(obj.dubbed)) obj.dubbed.forEach(add);
    else for (const k of Object.keys(obj)) if (/^\d+$/.test(k)) add(k);
  }
  return out;
}

/** `dubs/counts/dubbed_<lang>.json`: `{ "<mal_id>": <num_sources>, ..., "partial": [ids] }`. */
export function parseMdlCounts(json: unknown): { counts: Map<number, number>; partial: Set<number> } {
  const counts = new Map<number, number>();
  const partial = new Set<number>();
  if (json && typeof json === "object" && !Array.isArray(json)) {
    const obj = json as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if (/^\d+$/.test(k)) {
        const n = num(v);
        if (n !== null) counts.set(Number(k), n);
      }
    }
    if (Array.isArray(obj.partial)) {
      for (const v of obj.partial) {
        const n = num(v);
        if (n !== null) partial.add(n);
      }
    }
  }
  return { counts, partial };
}

/** A time as unix seconds: seconds, milliseconds or an ISO date string. */
const toSeconds = (v: unknown): number | null => {
  if (typeof v === "string" && Number.isNaN(Number(v))) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : Math.floor(t / 1000);
  }
  const n = num(v);
  if (n === null || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
};

/**
 * Dub Schedule v2 of RockinChaos/AniSchedule. The file is a list of anime (AniList-style `id` / `idMal`) each with
 * `airingSchedule.nodes` of `{ episode, airingAt }`. Reading is tolerant of that shape and of a flat list of
 * `{ mediaId, episodeNumber, episodeDate }` entries, so a small change in the feed does not break dub info.
 */
export function parseDubSchedule(json: unknown): Map<number, DubScheduleEntry> {
  const out = new Map<number, DubScheduleEntry>();
  const list: unknown[] = Array.isArray(json)
    ? json
    : json && typeof json === "object"
      ? (((["data", "media", "anime", "schedule", "entries"] as const)
          .map((k) => (json as Record<string, unknown>)[k])
          .find((v) => Array.isArray(v)) as unknown[] | undefined) ?? [])
      : [];
  const put = (id: number, idMal: number | null, episode: unknown, time: unknown) => {
    const ep = num(episode);
    const at = toSeconds(time);
    if (ep === null || at === null || !wholeEp(ep)) return;
    const hit = out.get(id) ?? { id, idMal, episodes: [] };
    if (idMal && !hit.idMal) hit.idMal = idMal;
    if (!hit.episodes.some(([n]) => n === ep)) hit.episodes.push([ep, at]);
    out.set(id, hit);
  };
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    const media = (e.media && typeof e.media === "object" ? e.media : e) as Record<string, unknown>;
    const id = num(media.id ?? media.mediaId ?? e.mediaId);
    if (id === null || id < 1) continue;
    const idMal = num(media.idMal ?? e.idMal);
    const sched = media.airingSchedule ?? e.airingSchedule;
    const nodes: unknown[] = Array.isArray(sched)
      ? sched
      : sched && typeof sched === "object" && Array.isArray((sched as { nodes?: unknown }).nodes)
        ? (sched as { nodes: unknown[] }).nodes
        : [];
    if (nodes.length) {
      for (const n of nodes) {
        if (n && typeof n === "object") {
          const o = n as Record<string, unknown>;
          put(id, idMal, o.episode ?? o.episodeNumber, o.airingAt ?? o.episodeDate ?? o.date);
        }
      }
    } else {
      put(id, idMal, e.episodeNumber ?? e.episode, e.episodeDate ?? e.airingAt);
    }
  }
  return out;
}
