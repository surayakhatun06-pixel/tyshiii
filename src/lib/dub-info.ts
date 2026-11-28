import { useEffect, useSyncExternalStore } from "react";

import { firebaseConfigured, getDb } from "@/lib/firebase";
import { useFeature } from "@/lib/site-features";

/**
 * Dub information for anime.
 *  1. A number you set by hand in Admin > More > "Dub episodes" always wins (siteConfig/dubOverrides).
 *  2. Otherwise AnimeSchedule, through the Netlify function /api/dub-info (the key stays on Netlify).
 *  3. If neither knows, nothing is shown (no guess).
 *
 * Many cards on one page are asked for in ONE request (up to 54 anime), and every answer is kept on the device
 * for 24 hours, then asked for again.
 */
export type DubInfo = {
  /** Someone knows the answer. When false the site shows no dub information at all. */
  known: boolean;
  hasDub: boolean;
  /** Dubbed episodes out so far. */
  dubCount: number;
  nextDubAt: string | null;
};

export const UNKNOWN_DUB: DubInfo = { known: false, hasDub: false, dubCount: 0, nextDubAt: null };
const CACHE = "tyshi-dub-v2";
const FRESH_MS = 24 * 3600 * 1000;
const BATCH = 54;

type Cached = Record<string, { at: number; info: DubInfo }>;
const readCache = (): Cached => {
  try {
    return JSON.parse(window.localStorage.getItem(CACHE) ?? "{}") as Cached;
  } catch {
    return {};
  }
};
const writeCache = (cache: Cached) => {
  try {
    window.localStorage.setItem(CACHE, JSON.stringify(cache));
  } catch {
    /* not remembered */
  }
};

/* ----------------------------------------------------------- hand-set numbers */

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
  // Hand-set numbers apply straight away on this device.
  for (const id of Object.keys(counts)) known.delete(Number(id));
  version += 1;
  listeners.forEach((l) => l());
}

/* --------------------------------------------------------- the shared answers */

const known = new Map<number, DubInfo>();
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const publish = () => {
  version += 1;
  listeners.forEach((l) => l());
};

const pending = new Set<number>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** Ask for these anime. Anything fresh on the device is used; the rest goes out in one request. */
export function requestDub(ids: number[]) {
  if (typeof window === "undefined") return;
  let added = false;
  for (const id of ids) {
    if (id > 0 && id < 900_000_000 && !known.has(id) && !pending.has(id)) {
      pending.add(id);
      added = true;
    }
  }
  if (added && !timer) timer = setTimeout(flush, 150); // wait a moment so a whole row is sent together
}

async function flush() {
  timer = null;
  const ids = [...pending];
  pending.clear();
  if (!ids.length) return;
  const hand = await readDubOverrides();
  const cache = readCache();
  const ask: number[] = [];
  let changed = false;
  for (const id of ids) {
    const h = hand[String(id)];
    if (h !== undefined) {
      known.set(id, { known: true, hasDub: h > 0, dubCount: h, nextDubAt: null });
      changed = true;
      continue;
    }
    const hit = cache[id];
    if (hit && Date.now() - hit.at < FRESH_MS) {
      known.set(id, hit.info);
      changed = true;
    } else ask.push(id);
  }
  if (changed) publish();

  ask.sort((a, b) => a - b);
  for (let i = 0; i < ask.length; i += BATCH) {
    const part = ask.slice(i, i + BATCH);
    let results: Record<string, Partial<DubInfo> & { known?: boolean }> | null = null;
    try {
      const res = await fetch(`/api/dub-info?ids=${part.join(",")}`);
      if (res.ok) results = ((await res.json()) as { results?: typeof results }).results ?? {};
    } catch {
      /* offline or the function is not deployed: unknown */
    }
    for (const id of part) {
      const r = results?.[String(id)];
      const info: DubInfo = r?.known
        ? { known: true, hasDub: r.hasDub === true, dubCount: Math.max(0, Number(r.dubCount) || 0), nextDubAt: typeof r.nextDubAt === "string" ? r.nextDubAt : null }
        : UNKNOWN_DUB;
      known.set(id, info);
      // Only a real answer (or a clear "not listed") is remembered for the day; a failed request is retried next time.
      if (results) cache[id] = { at: Date.now(), info };
    }
    writeCache(cache);
    publish();
  }
}

/** The dub information for one anime (unknown until the answer arrives). */
export function useDubInfo(anilistId: number | null): DubInfo {
  const on = useFeature("dubInfo"); // Admin > Features
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  useEffect(() => {
    if (on && anilistId) requestDub([anilistId]);
  }, [on, anilistId]);
  if (!on || !anilistId) return UNKNOWN_DUB;
  return known.get(anilistId) ?? UNKNOWN_DUB;
}

/** The dub numbers for a whole row of cards at once. */
export function useDubBadges(ids: number[]): (id: number) => DubInfo {
  const on = useFeature("dubInfo");
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  const key = ids.join(",");
  useEffect(() => {
    if (on && ids.length) requestDub(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key]);
  return (id: number) => (on ? (known.get(id) ?? UNKNOWN_DUB) : UNKNOWN_DUB);
}
