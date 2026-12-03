import { useSyncExternalStore } from "react";

import { firebaseConfigured, getDb } from "@/lib/firebase";

/**
 * Site features the admin can turn on or off for everyone (Admin > Features).
 * Stored in one small document: siteConfig/features. Every feature is ON until the admin turns it off.
 * The last answer is kept on the device, so there is no flash when a page opens.
 */
export const FEATURES = [
  { key: "floatingPlayer", label: "Floating mini player", hint: "PC only. When you leave a watch page, a small player floats at the bottom right and continues the episode." },
  { key: "theaterMode", label: "Theater mode", hint: "PC only. The Theater button on the watch page: big centred player, episode grid below." },
  { key: "dubInfo", label: "Dub information", hint: "Sub and dub counts on the details page, the dub icons in the episode list and the greyed-out Dub menu. Data from MyDubList and AniSchedule." },
  { key: "sameNameOnSite", label: "Also on this site", hint: "A box that lists your own series and imported series with the same name." },
  { key: "hoverCards", label: "Poster hover cards", hint: "The pop-out card with title and info when you hover a poster." },
  { key: "episodeTitles", label: "Real episode titles and pictures", hint: "Titles and thumbnails from TMDB (the right season is found by air date), then AniList and MyAnimeList." },
  { key: "accounts", label: "Accounts", hint: "Sign in / sign up, the profile button in the header, and syncing the watchlist, history and preferences to an account. Off hides the account button for everyone." },
  { key: "comments", label: "Anime comments", hint: "Let signed-in visitors comment and reply on the watch page. Off hides the comment section." },
  { key: "anilistPosters", label: "AniList posters everywhere", hint: "On: every poster (cards, search, details page, player) is the AniList poster. Off: the details and watch pages use the TMDB poster instead, which can look different from the cards." },
] as const;

export type FeatureKey = (typeof FEATURES)[number]["key"];
export type FeatureFlags = Record<FeatureKey, boolean>;

const CACHE = "tyshi-features-v1";
const ALL_ON = Object.fromEntries(FEATURES.map((f) => [f.key, true])) as FeatureFlags;

let flags: FeatureFlags = ALL_ON;
let loaded = false;
let fetched = false;
let version = 0;
const listeners = new Set<() => void>();

const clean = (raw: unknown): FeatureFlags => {
  const out = { ...ALL_ON };
  if (raw && typeof raw === "object") {
    for (const f of FEATURES) {
      const v = (raw as Record<string, unknown>)[f.key];
      if (typeof v === "boolean") out[f.key] = v;
    }
  }
  return out;
};

function applyDom() {
  if (typeof document === "undefined") return;
  // CSS follows the poster hover card switch.
  document.documentElement.dataset.hovercards = flags.hoverCards ? "on" : "off";
}

function publish(next: FeatureFlags) {
  flags = next;
  version += 1;
  applyDom();
  listeners.forEach((l) => l());
}

export async function readSiteFeatures(): Promise<FeatureFlags | null> {
  if (!firebaseConfigured) return null;
  const [{ doc, getDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
  const data = (await getDoc(doc(db, "siteConfig", "features"))).data();
  return data ? clean(data.flags) : null;
}

export async function saveSiteFeatures(next: FeatureFlags) {
  if (!firebaseConfigured) throw new Error("Firebase isn't configured for this site yet.");
  const [{ doc, setDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
  await setDoc(doc(db, "siteConfig", "features"), { flags: next, updatedAt: Date.now() });
  try {
    window.localStorage.setItem(CACHE, JSON.stringify(next));
  } catch {
    /* not remembered */
  }
  publish(next);
}

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(CACHE);
    if (raw) flags = clean(JSON.parse(raw));
  } catch {
    /* all on */
  }
  applyDom();
  // One small read per visit.
  if (!fetched && firebaseConfigured) {
    fetched = true;
    void readSiteFeatures()
      .then((remote) => {
        if (!remote) return;
        try {
          window.localStorage.setItem(CACHE, JSON.stringify(remote));
        } catch {
          /* not remembered */
        }
        publish(remote);
      })
      .catch(() => undefined);
  }
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** Is this feature turned on? (All features are on until the admin turns one off.) */
export function useFeature(key: FeatureKey): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      ensureLoaded();
      return flags[key];
    },
    () => true,
  );
}

/** The same answer without a hook (for code that is not a component). */
export function getFeature(key: FeatureKey): boolean {
  ensureLoaded();
  return flags[key];
}
export const featureVersion = () => version;
