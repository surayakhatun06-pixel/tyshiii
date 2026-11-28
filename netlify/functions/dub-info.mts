/**
 * Dub information for one anime, from AnimeSchedule (v3 API). Runs on Netlify, never in the browser,
 * so the AnimeSchedule key stays secret. The key lives ONLY in Netlify's environment:
 *   ANIMESCHEDULE_TOKEN   (Site configuration > Environment variables)
 *
 * GET /api/dub-info?anilist=<AniList id>
 * Answers: { known, hasDub, dubCount, total, nextDubAt, status }
 *   known=false  -> AnimeSchedule has no data (or no key is set): the site shows no dub information.
 *   hasDub=false -> AnimeSchedule knows the anime and says it has no dub.
 *   dubCount     -> dubbed episodes out so far, worked out from the dub premiere date, the dub air days,
 *                   the dub episode overrides and any delay. Never more than the total episode count.
 */
const TOKEN = process.env.ANIMESCHEDULE_TOKEN ?? "";
const WEEK = 7 * 24 * 3600 * 1000;

type Override = { overrideDate?: string; overrideEpisode?: number; episodesAired?: number; overrideWeek?: boolean };
type Days = Record<string, boolean | undefined> | null | undefined;
type Show = {
  status?: string;
  episodes?: number;
  dubPremier?: string | null;
  dubTime?: string | null;
  dubDays?: Days;
  dubEpisodeOverrides?: Override[] | null;
  dubDelayedFrom?: string | null;
  dubDelayedUntil?: string | null;
};

const json = (body: unknown, maxAge = 3600) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${maxAge}` },
  });

const valid = (d?: string | null) => (d && !d.startsWith("0001") ? Date.parse(d) : NaN);

/** Dubbed episodes out at `at` (ms). Weekly from the premiere, re-anchored by non-one-off overrides. */
function countAt(show: Show, at: number): number {
  const premier = valid(show.dubPremier);
  if (Number.isNaN(premier) || at < premier) return 0;
  const days = show.dubDays ? Object.values(show.dubDays).filter(Boolean).length : 0;
  const perWeek = days > 1 ? days : 1;
  type Anchor = { at: number; episodesOut: number };
  const anchors: Anchor[] = [{ at: premier, episodesOut: 1 }];
  for (const o of show.dubEpisodeOverrides ?? []) {
    const when = valid(o.overrideDate);
    if (Number.isNaN(when) || o.overrideWeek === true || !o.overrideEpisode) continue;
    anchors.push({ at: when, episodesOut: o.overrideEpisode + (o.episodesAired ?? 0) });
  }
  anchors.sort((a, b) => a.at - b.at);
  const anchor = [...anchors].reverse().find((a) => a.at <= at) ?? anchors[0];
  const weeks = Math.floor((at - anchor.at) / WEEK);
  // The first week after the anchor already counts the anchor's own episode(s).
  return anchor.episodesOut + weeks * perWeek;
}

type Info = { known: boolean; hasDub: boolean; dubCount: number; total: number | null; nextDubAt: string | null; status: string | null };

function describe(show: Show): Info {
  const total = show.episodes && show.episodes > 0 ? show.episodes : null;
  const hasDub =
    !Number.isNaN(valid(show.dubPremier)) ||
    Boolean(show.dubTime && !show.dubTime.startsWith("0001") && !show.dubTime.includes("T00:00:00"));
  if (!hasDub) return { known: true, hasDub: false, dubCount: 0, total, nextDubAt: null, status: show.status ?? null };

  // A delay pauses the count at the day the delay began.
  let at = Date.now();
  const from = valid(show.dubDelayedFrom);
  const until = valid(show.dubDelayedUntil);
  if (!Number.isNaN(from) && !Number.isNaN(until) && from <= at && at < until) at = from;

  let dubCount = countAt(show, at);
  if (total !== null) dubCount = Math.min(dubCount, total);
  let nextDubAt: string | null = null;
  const premier = valid(show.dubPremier);
  if (!(total !== null && dubCount >= total) && !Number.isNaN(premier)) {
    const days = show.dubDays ? Object.values(show.dubDays).filter(Boolean).length : 0;
    const step = days > 1 ? WEEK / days : WEEK;
    nextDubAt = new Date(premier + Math.max(0, dubCount) * step).toISOString();
  }
  return { known: true, hasDub: true, dubCount, total, nextDubAt, status: show.status ?? null };
}

/** AnimeSchedule's anime object carries its AniList address (websites.aniList); the id is the number in it. */
const anilistIdOf = (show: Show & { websites?: { aniList?: string | null } }): number | null => {
  const m = show.websites?.aniList?.match(/anime\/(\d+)/);
  return m ? Number(m[1]) : null;
};

/** One request for up to 18 AniList ids (that is one page of the AnimeSchedule API). */
async function fetchChunk(ids: number[]): Promise<Map<number, Show>> {
  const out = new Map<number, Show>();
  const query = ids.map((id) => `anilist-ids=${id}`).join("&");
  const res = await fetch(`https://animeschedule.net/api/v3/anime?${query}`, {
    headers: { authorization: `Bearer ${TOKEN}`, accept: "application/json" },
  });
  if (!res.ok) throw new Error(`status-${res.status}`);
  const body = (await res.json()) as { anime?: Show[] } | Show[];
  const list = (Array.isArray(body) ? body : body.anime) ?? [];
  for (const show of list) {
    const id = anilistIdOf(show as Show & { websites?: { aniList?: string | null } });
    if (id !== null) out.set(id, show);
  }
  // One id asked and one anime answered: it is that one even if the link is missing.
  if (ids.length === 1 && list.length === 1 && out.size === 0) out.set(ids[0], list[0]);
  return out;
}

/** The answer is good for a day: the browser keeps it 1 hour, Netlify's network keeps it 24 hours. */
const cached = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=3600",
      "netlify-cdn-cache-control": "public, max-age=86400, stale-while-revalidate=3600",
    },
  });

/**
 * GET /api/dub-info?ids=1,2,3        many anime at once (up to 54): { results: { "<id>": Info } }
 * GET /api/dub-info?anilist=<id>      one anime: Info
 * An anime AnimeSchedule does not list is simply missing from `results` (unknown), never guessed.
 */
export default async (req: Request) => {
  const url = new URL(req.url);
  const many = url.searchParams.get("ids");
  const single = Number(url.searchParams.get("anilist"));
  const ids = [
    ...new Set(
      (many ? many.split(",") : Number.isInteger(single) && single > 0 ? [String(single)] : [])
        .map((x) => Number(x))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ]
    .sort((a, b) => a - b)
    .slice(0, 54);
  if (!ids.length) return json({ known: false }, 60);
  if (!TOKEN) return json(many ? { results: {}, reason: "no-token" } : { known: false, reason: "no-token" }, 60);

  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += 18) chunks.push(ids.slice(i, i + 18));
  const found = new Map<number, Show>();
  try {
    for (const part of await Promise.all(chunks.map(fetchChunk))) for (const [id, show] of part) found.set(id, show);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "network";
    return json(many ? { results: {}, reason } : { known: false, reason }, 120);
  }

  if (!many) {
    const show = found.get(ids[0]);
    return show ? cached(describe(show)) : cached({ known: false, reason: "not-found" });
  }
  const results: Record<string, Info> = {};
  for (const [id, show] of found) results[String(id)] = describe(show);
  return cached({ results });
};

export const config = { path: "/api/dub-info" };
