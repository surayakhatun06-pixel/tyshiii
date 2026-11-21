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

export default async (req: Request) => {
  const id = Number(new URL(req.url).searchParams.get("anilist"));
  if (!Number.isInteger(id) || id <= 0) return json({ known: false }, 60);
  if (!TOKEN) return json({ known: false, reason: "no-token" }, 60);

  let show: Show | undefined;
  try {
    const res = await fetch(`https://animeschedule.net/api/v3/anime?anilist-ids=${id}`, {
      headers: { authorization: `Bearer ${TOKEN}`, accept: "application/json" },
    });
    if (!res.ok) return json({ known: false, reason: `status-${res.status}` }, 300);
    const body = (await res.json()) as { anime?: Show[] } | Show[];
    show = Array.isArray(body) ? body[0] : body.anime?.[0];
  } catch {
    return json({ known: false, reason: "network" }, 120);
  }
  if (!show) return json({ known: false, reason: "not-found" }, 3600);

  const total = show.episodes && show.episodes > 0 ? show.episodes : null;
  const hasDub = !Number.isNaN(valid(show.dubPremier)) || Boolean(show.dubTime && !show.dubTime.startsWith("0001") && !show.dubTime.includes("T00:00:00"));
  if (!hasDub) return json({ known: true, hasDub: false, dubCount: 0, total, status: show.status ?? null });

  // A delay pauses the count at the day the delay began.
  let at = Date.now();
  const from = valid(show.dubDelayedFrom);
  const until = valid(show.dubDelayedUntil);
  if (!Number.isNaN(from) && !Number.isNaN(until) && from <= at && at < until) at = from;

  let dubCount = countAt(show, at);
  if (total !== null) dubCount = Math.min(dubCount, total);
  const nextAt =
    total !== null && dubCount >= total
      ? null
      : (() => {
          const premier = valid(show.dubPremier);
          if (Number.isNaN(premier)) return null;
          const days = show.dubDays ? Object.values(show.dubDays).filter(Boolean).length : 0;
          const step = days > 1 ? WEEK / days : WEEK;
          return new Date(premier + Math.max(0, dubCount) * step).toISOString();
        })();
  return json({ known: true, hasDub: true, dubCount, total, nextDubAt: nextAt, status: show.status ?? null }, 1800);
};

export const config = { path: "/api/dub-info" };
