import { useEffect, useSyncExternalStore } from "react";

import { watchCatalog, type CloudAnime } from "@/lib/cloud-episodes";
import { firebaseConfigured } from "@/lib/firebase";

/**
 * One shared live subscription to the Firestore catalog, so the search bar, home
 * page and search page don't each open their own listener.
 */
let data: CloudAnime[] = [];
/** The same list keyed by id, rebuilt only when the catalog changes (cards look themselves up here in O(1)). */
let index: ReadonlyMap<number, CloudAnime> = new Map();
let ready = false;
let stop: (() => void) | null = null;
let stopTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const EMPTY: CloudAnime[] = [];

const emit = () => listeners.forEach((l) => l());

/** Same document as before for everything a card shows? Then keep the old object so its card does not re-render. */
const sameDoc = (a: CloudAnime, b: CloudAnime) =>
  a.updatedAt === b.updatedAt &&
  a.title === b.title &&
  a.poster === b.poster &&
  a.banner === b.banner &&
  a.edited === b.edited &&
  a.subCount === b.subCount &&
  a.dubCount === b.dubCount &&
  a.episodeCount === b.episodeCount;

function reindex(list: CloudAnime[]): ReadonlyMap<number, CloudAnime> {
  const next = new Map<number, CloudAnime>();
  for (const anime of list) {
    const before = index.get(anime.anilistId);
    next.set(anime.anilistId, before && sameDoc(before, anime) ? before : anime);
  }
  return next;
}

function start() {
  if (stop || !firebaseConfigured || typeof window === "undefined") return;
  stop = watchCatalog(
    (list) => {
      data = list;
      index = reindex(list);
      ready = true;
      emit();
    },
    (error) => {
      console.error(error);
      ready = true;
      emit();
    },
    200,
  );
}

/**
 * WHEN the library is loaded. Each title's episodes live inside its own Firestore document, so loading the library
 * downloads a lot. It therefore never starts on its own:
 *   "now":  a page that needs it right away (search, admin lists);
 *   "idle": the browser is idle (cards, the home page: they only use it for small extras, never to paint);
 *   "off":  not needed yet (the header search, until you type).
 */
export type CatalogMode = "now" | "idle" | "off";
let idleScheduled = false;
function startWhenIdle() {
  if (stop || idleScheduled || typeof window === "undefined") return;
  idleScheduled = true;
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  const go = () => {
    idleScheduled = false;
    start();
  };
  if (w.requestIdleCallback) w.requestIdleCallback(go, { timeout: 4000 });
  else window.setTimeout(go, 1500);
}
function useCatalogStart(mode: CatalogMode) {
  useEffect(() => {
    if (mode === "now") start();
    else if (mode === "idle") startWhenIdle();
  }, [mode]);
}

function subscribe(cb: () => void) {
  clearTimeout(stopTimer);
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (!listeners.size) {
      stopTimer = setTimeout(() => {
        stop?.();
        stop = null;
      }, 30_000);
    }
  };
}

/** Titles stored in Firestore (your own series plus every title with episodes). */
export function useCatalog(mode: CatalogMode = "now"): { catalog: CloudAnime[]; ready: boolean } {
  useCatalogStart(mode);
  const catalog = useSyncExternalStore(subscribe, () => data, () => EMPTY);
  const isReady = useSyncExternalStore(subscribe, () => ready, () => false);
  return { catalog, ready: isReady };
}

const NO_DOC = null;

/**
 * One catalog entry by id, without scanning the list. The object is reused while nothing a card shows has
 * changed, so a card re-renders only when ITS entry changes.
 */
export function useCatalogDoc(id: number | null | undefined): CloudAnime | null {
  useCatalogStart("idle");
  return useSyncExternalStore(
    subscribe,
    () => (id == null ? NO_DOC : (index.get(id) ?? NO_DOC)),
    () => NO_DOC,
  );
}

/** The whole catalog keyed by id (for code that has to look up many titles in one render). */
export function useCatalogIndex(): ReadonlyMap<number, CloudAnime> {
  useCatalogStart("now");
  return useSyncExternalStore(
    subscribe,
    () => index,
    () => EMPTY_INDEX,
  );
}
const EMPTY_INDEX: ReadonlyMap<number, CloudAnime> = new Map();
