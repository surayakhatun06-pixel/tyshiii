import {
  parseDubSchedule,
  parseMdlCounts,
  parseMdlIds,
  type DubScheduleEntry,
} from "@/lib/dub-status";

/**
 * Loads the public dub data straight from the browser (these files are served with CORS by raw.githubusercontent.com,
 * so no backend is needed). Every file is remembered in localStorage for a short time so pages open instantly and the
 * sources are not hammered. A source that fails is simply "not loaded": the site then claims nothing about dubs.
 *
 *  - MyDubList (Joelis57/MyDubList), dataset CC BY 4.0: English dubs, keyed by MAL id.
 *      dubs/confidence/normal/dubbed_english.json  -> anime with an English dub (at least 2 sources, or curated)
 *      dubs/counts/dubbed_english.json             -> { "<mal_id>": sources, ..., "partial": [ids] }
 *  - AniSchedule (RockinChaos/AniSchedule), GPL-3.0: raw/v2/dub-schedule.json, the dubs airing now.
 */
export const DUB_SOURCES = {
  mdlTier: "https://raw.githubusercontent.com/Joelis57/MyDubList/main/dubs/confidence/normal/dubbed_english.json",
  mdlCounts: "https://raw.githubusercontent.com/Joelis57/MyDubList/main/dubs/counts/dubbed_english.json",
  schedule: "https://raw.githubusercontent.com/RockinChaos/AniSchedule/master/raw/v2/dub-schedule.json",
} as const;

const MDL_TTL = 30 * 60_000;
const SCHEDULE_TTL = 15 * 60_000;
const MDL_KEY = "tyshi-dub-mdl-v1";
const SCHEDULE_KEY = "tyshi-dub-schedule-v4";

export type MdlData = { dubbed: number[]; partial: number[] };
export type ScheduleData = [number, number | null, [number, number][]][];

const readStore = <T,>(key: string, ttl: number): T | null => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? "null") as { at: number; v: T } | null;
    return raw && Date.now() - raw.at < ttl ? raw.v : null;
  } catch {
    return null;
  }
};
const writeStore = (key: string, v: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), v }));
  } catch {
    /* storage full: not remembered */
  }
};

async function getJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

let mdlJob: Promise<MdlData | null> | null = null;
let scheduleJob: Promise<ScheduleData | null> | null = null;

export function loadMyDubList(): Promise<MdlData | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const cached = readStore<MdlData>(MDL_KEY, MDL_TTL);
  if (cached) return Promise.resolve(cached);
  mdlJob ??= (async () => {
    const [tier, countsJson] = await Promise.all([getJson(DUB_SOURCES.mdlTier), getJson(DUB_SOURCES.mdlCounts)]);
    if (tier === null && countsJson === null) return null;
    const { counts, partial } = parseMdlCounts(countsJson);
    // The tier file already excludes partial dubs; without it, fall back to "2 or more sources" from the counts.
    const dubbed =
      tier !== null
        ? parseMdlIds(tier)
        : new Set([...counts].filter(([id, n]) => n >= 2 && !partial.has(id)).map(([id]) => id));
    const data: MdlData = { dubbed: [...dubbed], partial: [...partial] };
    writeStore(MDL_KEY, data);
    return data;
  })().finally(() => {
    mdlJob = null;
  });
  return mdlJob;
}

export function loadDubSchedule(): Promise<ScheduleData | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const cached = readStore<ScheduleData>(SCHEDULE_KEY, SCHEDULE_TTL);
  if (cached) return Promise.resolve(cached);
  scheduleJob ??= (async () => {
    const json = await getJson(DUB_SOURCES.schedule);
    if (json === null) return null;
    const data: ScheduleData = [...parseDubSchedule(json).values()].map((e: DubScheduleEntry) => [e.id, e.idMal, e.episodes]);
    writeStore(SCHEDULE_KEY, data);
    return data;
  })().finally(() => {
    scheduleJob = null;
  });
  return scheduleJob;
}
