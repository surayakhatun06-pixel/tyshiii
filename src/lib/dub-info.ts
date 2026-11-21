import { useEffect, useState } from "react";

import { firebaseConfigured, getDb } from "@/lib/firebase";

/**
 * Dub information for one anime.
 *  1. A number you set by hand in Admin > Dub episodes always wins (siteConfig/dubOverrides).
 *  2. Otherwise AnimeSchedule, through the Netlify function /api/dub-info (the key stays on Netlify).
 *  3. If neither knows, nothing is shown (no guess).
 * Answers are kept on the device for a while so each page asks at most once.
 */
export type DubInfo = {
  /** Someone knows the answer. When false the site shows no dub information at all. */
  known: boolean;
  hasDub: boolean;
  /** Dubbed episodes out so far. */
  dubCount: number;
  nextDubAt: string | null;
};

const UNKNOWN: DubInfo = { known: false, hasDub: false, dubCount: 0, nextDubAt: null };
const CACHE = "tyshi-dub-v1";
const FRESH_MS = 3 * 3600 * 1000;

type Cached = Record<string, { at: number; info: DubInfo }>;
const readCache = (): Cached => {
  try {
    return JSON.parse(window.localStorage.getItem(CACHE) ?? "{}") as Cached;
  } catch {
    return {};
  }
};

/** The hand-set values: { "<anilist id>": dubbed episodes }. One small document for the whole site. */
let overrides: Promise<Record<string, number>> | null = null;
export function readDubOverrides(): Promise<Record<string, number>> {
  if (!firebaseConfigured) return Promise.resolve({});
  overrides ??= (async () => {
    try {
      const [{ doc, getDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
      const data = (await getDoc(doc(db, "siteConfig", "dubOverrides"))).data()?.counts;
      const out: Record<string, number> = {};
      if (data && typeof data === "object") {
        for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
          if (typeof v === "number" && v >= 0) out[k] = Math.floor(v);
        }
      }
      return out;
    } catch {
      return {};
    }
  })();
  return overrides;
}

export async function saveDubOverrides(counts: Record<string, number>) {
  if (!firebaseConfigured) throw new Error("Firebase isn't configured for this site yet.");
  const [{ doc, setDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
  await setDoc(doc(db, "siteConfig", "dubOverrides"), { counts, updatedAt: Date.now() });
  overrides = Promise.resolve(counts);
}

export async function getDubInfo(anilistId: number): Promise<DubInfo> {
  const hand = (await readDubOverrides())[String(anilistId)];
  if (hand !== undefined) return { known: true, hasDub: hand > 0, dubCount: hand, nextDubAt: null };

  const cache = readCache();
  const hit = cache[anilistId];
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.info;
  try {
    const res = await fetch(`/api/dub-info?anilist=${anilistId}`);
    if (!res.ok) return hit?.info ?? UNKNOWN;
    const body = (await res.json()) as Partial<DubInfo> & { known?: boolean };
    const info: DubInfo = body.known
      ? {
          known: true,
          hasDub: body.hasDub === true,
          dubCount: Math.max(0, Number(body.dubCount) || 0),
          nextDubAt: typeof body.nextDubAt === "string" ? body.nextDubAt : null,
        }
      : UNKNOWN;
    try {
      cache[anilistId] = { at: Date.now(), info };
      window.localStorage.setItem(CACHE, JSON.stringify(cache));
    } catch {
      /* not remembered */
    }
    return info;
  } catch {
    return hit?.info ?? UNKNOWN;
  }
}

/** The dub information for one anime (unknown until the answer arrives). */
export function useDubInfo(anilistId: number | null): DubInfo {
  const [info, setInfo] = useState<DubInfo>(UNKNOWN);
  useEffect(() => {
    setInfo(UNKNOWN);
    // Imported TMDB series and your own series have no AniList id: no dub information.
    if (!anilistId || anilistId >= 900_000_000) return;
    let active = true;
    void getDubInfo(anilistId).then((v) => active && setInfo(v));
    return () => {
      active = false;
    };
  }, [anilistId]);
  return info;
}
