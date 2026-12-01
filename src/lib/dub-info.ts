import { useEffect, useMemo, useSyncExternalStore } from "react";

import { loadDubSchedule, loadMyDubList } from "@/lib/dub-data";
import { DUB_OVERRIDES } from "@/lib/dub-overrides";
import { EMPTY_DUB_DATA, resolveDub, type DubData, type DubMedia, type DubStatus } from "@/lib/dub-status";
import { firebaseConfigured, getDb } from "@/lib/firebase";
import { useFeature } from "@/lib/site-features";

/**
 * Dub information for the pages. Where it comes from and the order of trust is documented in dub-status.ts:
 * hand-set count > AniSchedule dub feed (airing dubs) > MyDubList (finished / available dubs) > Sub only.
 * The data is loaded once per visit (and remembered for 15-30 minutes), only by pages that show dub information:
 * the home page and its cards never load or scan anything.
 */

/* ------------------------------------------------------------ the shared store */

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

/* ----------------------------------------------------------- hand-set numbers */

export type DubOverrides = Readonly<Record<string, number>>;
const NO_OVERRIDES: DubOverrides = Object.freeze({});

let overrideMap: DubOverrides | null = null;
let overrideLoad: Promise<DubOverrides> | null = null;

export function readDubOverrides(): Promise<Record<string, number>> {
  if (!firebaseConfigured) {
    overrideMap ??= NO_OVERRIDES;
    return Promise.resolve({ ...overrideMap });
  }
  overrideLoad ??= (async () => {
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
      return {} as Record<string, number>;
    }
  })().then((out) => {
    overrideMap = out;
    publish();
    return out;
  });
  return overrideLoad.then((o) => ({ ...o }));
}

export async function saveDubOverrides(counts: Record<string, number>) {
  if (!firebaseConfigured) throw new Error("Firebase isn't configured for this site yet.");
  const [{ doc, setDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
  await setDoc(doc(db, "siteConfig", "dubOverrides"), { counts, updatedAt: Date.now() });
  overrideMap = { ...counts };
  overrideLoad = Promise.resolve(overrideMap);
  // Hand-set numbers apply straight away on this device.
  publish();
}

/* ------------------------------------------------------- the public data store */

type External = Pick<DubData, "mdlLoaded" | "dubbed" | "partial" | "scheduleLoaded" | "schedule">;
let external: External = { mdlLoaded: false, dubbed: new Set(), partial: new Set(), scheduleLoaded: false, schedule: new Map() };
let externalStarted = false;

function startExternal() {
  if (externalStarted || typeof window === "undefined") return;
  externalStarted = true;
  void loadMyDubList().then((mdl) => {
    if (!mdl) return;
    external = { ...external, mdlLoaded: true, dubbed: new Set(mdl.dubbed), partial: new Set(mdl.partial) };
    publish();
  });
  void loadDubSchedule().then((rows) => {
    if (!rows) return;
    external = {
      ...external,
      scheduleLoaded: true,
      schedule: new Map(rows.map(([id, idMal, episodes]) => [id, { id, idMal, episodes }])),
    };
    publish();
  });
}

/** Everything the resolver needs. `enabled` false loads nothing. */
export function useDubData(enabled: boolean): DubData {
  useEffect(() => {
    if (!enabled) return;
    startExternal();
    if (overrideMap === null) void readDubOverrides();
  }, [enabled]);
  const ext = useSyncExternalStore(subscribe, () => external, () => external);
  const hand = useSyncExternalStore(subscribe, () => overrideMap ?? NO_OVERRIDES, () => NO_OVERRIDES);
  return useMemo(
    () => ({ ...EMPTY_DUB_DATA, ...ext, overrides: { ...DUB_OVERRIDES, ...hand } as Record<string, number> }),
    [ext, hand],
  );
}

/** The dub status of one anime (details page, player page). */
export function useDubStatus(media: DubMedia | null | undefined): DubStatus {
  const on = useFeature("dubInfo"); // Admin > Features
  const data = useDubData(on && Boolean(media));
  const m = media;
  const id = m?.id ?? 0;
  const idMal = m?.idMal ?? null;
  const status = m?.status ?? null;
  const format = m?.format ?? null;
  const episodes = m?.episodes ?? null;
  const nextEp = m?.nextAiringEpisode?.episode ?? null;
  const nextAt = m?.nextAiringEpisode?.airingAt;
  return useMemo(
    () =>
      resolveDub(
        {
          id,
          idMal,
          status,
          format,
          episodes,
          nextAiringEpisode: nextEp === null ? null : { episode: nextEp, airingAt: nextAt },
        },
        data,
        on,
      ),
    [id, idMal, status, format, episodes, nextEp, nextAt, data, on],
  );
}

/** For lists (the Dub tab of New Releases): the same answer for many anime. Loads the data only when `enabled`. */
export function useDubResolver(enabled: boolean): (media: DubMedia) => DubStatus {
  const on = useFeature("dubInfo");
  const data = useDubData(enabled && on);
  return useMemo(() => (media) => resolveDub(media, data, on), [data, on]);
}

