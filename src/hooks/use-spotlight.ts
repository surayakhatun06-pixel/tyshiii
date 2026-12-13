import { useSyncExternalStore } from "react";

import { firebaseConfigured, getDb } from "@/lib/firebase";
import { parseSpotlight, SITE_CONFIG, SPOTLIGHT_DOC, type SpotlightSlide } from "@/lib/spotlight";
import { isStoredImage, peekStoredImage, resolveStoredImage } from "@/lib/spotlight-images";

/**
 * The Spotlight list chosen in /admin, loaded with ONE request.
 *  - The last list is kept in the browser, so the next visit paints your slides at once (no waiting, no flash).
 *  - The request starts the moment this file loads, before the home page has even drawn.
 *  - `ready` turns true once the answer is in (or the cache already had one), so the home page never shows
 *    AniList's own list first and then swaps to yours.
 */
const CACHE_KEY = "tyshi-spotlight-v1";
const GIVE_UP_MS = 4000;

type State = { slides: SpotlightSlide[]; ready: boolean };
const SERVER: State = { slides: [], ready: false };

function readCache(): SpotlightSlide[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return parseSpotlight({ slides: JSON.parse(raw) });
  } catch {
    return null;
  }
}

/** Swap uploaded-picture references for the pictures themselves (from this device when it already has them). */
function materializeNow(raw: SpotlightSlide[]): { slides: SpotlightSlide[]; complete: boolean } {
  let complete = true;
  const slides = raw
    .map((s) => {
      if (!isStoredImage(s.banner)) return s;
      const url = peekStoredImage(s.banner);
      if (!url) complete = false;
      return { ...s, banner: url ?? "" };
    })
    .filter((s) => s.banner);
  return { slides, complete };
}
async function materialize(raw: SpotlightSlide[]): Promise<SpotlightSlide[]> {
  const out = await Promise.all(
    raw.map(async (s) => (isStoredImage(s.banner) ? { ...s, banner: (await resolveStoredImage(s.banner)) ?? "" } : s)),
  );
  return out.filter((s) => s.banner);
}

const cachedRaw = readCache();
const cachedNow = cachedRaw ? materializeNow(cachedRaw) : null;
const cached = cachedNow?.complete ? cachedNow.slides : null;
let state: State = cached ? { slides: cached, ready: true } : { slides: [], ready: !firebaseConfigured && typeof window !== "undefined" };
let started = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function finish(raw: SpotlightSlide[] | null) {
  if (raw === null) return apply(null);
  // Keep the short list (links and picture references) on this device; uploaded pictures have their own copy.
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(raw));
  } catch {
    /* not remembered */
  }
  const now = materializeNow(raw);
  if (now.complete) apply(now.slides);
  else void materialize(raw).then(apply);
}

function apply(slides: SpotlightSlide[] | null) {
  const next = slides ?? state.slides;
  const same = JSON.stringify(next) === JSON.stringify(state.slides);
  if (state.ready && same) return;
  state = { slides: same ? state.slides : next, ready: true };
  emit();
}

function load() {
  if (started || typeof window === "undefined" || !firebaseConfigured) return;
  started = true;
  // Start fetching the first banner while the list is still being read.
  if (cached?.[0] && !cached[0].banner.startsWith("data:")) {
    const img = new Image();
    img.src = cached[0].banner;
  }
  // Pictures uploaded from a computer that this device has not seen yet: start reading them at once.
  if (cachedRaw) for (const s of cachedRaw) if (isStoredImage(s.banner)) void resolveStoredImage(s.banner);
  const giveUp = window.setTimeout(() => finish(null), GIVE_UP_MS);
  Promise.all([getDb(), import("firebase/firestore")])
    .then(async ([db, fs]) => {
      const snap = await fs.getDoc(fs.doc(db, SITE_CONFIG, SPOTLIGHT_DOC));
      finish(parseSpotlight(snap.data()));
    })
    .catch((error) => {
      console.error(error);
      finish(null);
    })
    .finally(() => window.clearTimeout(giveUp));
}

// Begin as early as possible: when the module loads, not when the hero mounts.
load();

function subscribe(cb: () => void) {
  listeners.add(cb);
  load();
  return () => void listeners.delete(cb);
}

export function useSpotlightState(): State {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

export function useSpotlight(): SpotlightSlide[] {
  return useSpotlightState().slides;
}
