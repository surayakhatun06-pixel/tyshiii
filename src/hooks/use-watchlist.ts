import { useCallback, useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";

import type { MediaCard } from "@/lib/anilist";
import { useAccount, whenAccountReady } from "@/lib/account";
import { getAccountDb } from "@/lib/firestore-lite";

export type WatchStatus = "WATCHING" | "PLANNED" | "COMPLETED";

export type WatchlistEntry = {
  id: number;
  status: WatchStatus;
  addedAt: number;
  title: string;
  cover: string | null;
  format: string | null;
  episodes: number | null;
  averageScore: number | null;
  seasonYear: number | null;
};

export const WATCH_STATUS_LABEL: Record<WatchStatus, string> = {
  WATCHING: "Watching",
  PLANNED: "Plan to watch",
  COMPLETED: "Completed",
};

/* ---------------------------------------------------------------------------------------------------------------
 * How this works
 * - Signed out: the list lives in this browser (localStorage), like before.
 * - Signed in: the list lives in the account. A change shows up on screen INSTANTLY (an "overlay" on top of the
 *   last list from the server) and is saved in the background with a few automatic retries. Only if every retry
 *   fails is the change taken back and a message shown.
 * - One shared copy serves every poster card, so 40 cards on a page do not mean 40 requests.
 * ------------------------------------------------------------------------------------------------------------- */

const LOCAL_KEY = "kuro-watchlist-v1";
const LOCAL_EVENT = "kuro-watchlist-change";
const cacheKey = (uid: string) => `tz-watchlist-cache-v1:${uid}`;

type Overlay = { entry: WatchlistEntry | null; settled: boolean };

const store = {
  uid: null as string | null,
  server: [] as WatchlistEntry[],
  overlay: new Map<number, Overlay>(),
  view: [] as WatchlistEntry[],
  listeners: new Set<() => void>(),
  users: 0,
  stop: null as (() => void) | null,
};
const EMPTY: WatchlistEntry[] = [];

function recompute() {
  const merged = new Map<number, WatchlistEntry>();
  store.server.forEach((entry) => merged.set(entry.id, entry));
  store.overlay.forEach((overlay, id) => {
    if (overlay.entry) merged.set(id, overlay.entry);
    else merged.delete(id);
  });
  store.view = [...merged.values()].sort((a, b) => b.addedAt - a.addedAt);
  store.listeners.forEach((listener) => listener());
}

function readLocal(): WatchlistEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as WatchlistEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(entries: WatchlistEntry[]) {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(LOCAL_EVENT));
  } catch {
    toast.error("This browser could not save your watchlist.", { id: "watchlist-local" });
  }
}

function readCache(uid: string): WatchlistEntry[] {
  try {
    const raw = window.localStorage.getItem(cacheKey(uid));
    return raw ? (JSON.parse(raw) as WatchlistEntry[]) : [];
  } catch {
    return [];
  }
}

function writeCache(uid: string, entries: WatchlistEntry[]) {
  try {
    window.localStorage.setItem(cacheKey(uid), JSON.stringify(entries));
  } catch {
    /* the cache is only a speed-up */
  }
}

function toEntry(media: MediaCard, status: WatchStatus): WatchlistEntry {
  return {
    id: media.id,
    status,
    addedAt: Date.now(),
    title: media.title.english || media.title.romaji || "Untitled",
    cover: media.coverImage?.extraLarge ?? media.coverImage?.large ?? null,
    format: media.format ?? null,
    episodes: media.episodes ?? null,
    averageScore: media.averageScore ?? null,
    seasonYear: media.seasonYear ?? null,
  };
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function isTemporary(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  return !["permission-denied", "unauthenticated", "invalid-argument", "failed-precondition"].includes(code);
}

/** Runs a save with a few quick retries, so a slow or briefly dropped connection does not lose the change. */
async function withRetries(job: () => Promise<void>) {
  const waits = [0, 1200, 3500];
  let failure: unknown;
  for (const wait of waits) {
    if (wait) await sleep(wait);
    try {
      await job();
      return;
    } catch (error) {
      failure = error;
      if (!isTemporary(error)) break;
    }
  }
  throw failure;
}

async function saveRemote(uid: string, entry: WatchlistEntry) {
  const [{ doc, setDoc }, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  await setDoc(doc(db, "users", uid, "watchlist", String(entry.id)), entry);
}

async function deleteRemote(uid: string, id: number) {
  const [{ deleteDoc, doc }, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  await deleteDoc(doc(db, "users", uid, "watchlist", String(id)));
}

function finishOverlay(id: number, ok: boolean) {
  const overlay = store.overlay.get(id);
  if (!overlay) return;
  if (ok) {
    overlay.settled = true; // dropped as soon as the next list from the server arrives
    window.setTimeout(() => {
      if (store.overlay.get(id) === overlay && overlay.settled) {
        store.overlay.delete(id);
        recompute();
      }
    }, 10_000);
  } else {
    store.overlay.delete(id);
    recompute();
  }
}

/** Shows the change at once, then saves it. The "Try again" button repeats exactly this change. */
function applyChange(id: number, title: string, next: WatchlistEntry | null) {
  const uid = store.uid;
  if (!uid) return;
  store.overlay.set(id, { entry: next, settled: false });
  recompute();
  void withRetries(() => (next ? saveRemote(uid, next) : deleteRemote(uid, id)))
    .then(() => finishOverlay(id, true))
    .catch(() => {
      finishOverlay(id, false);
      toast.error(next ? `Couldn't save “${title}” to your list.` : `Couldn't remove “${title}” from your list.`, {
        id: `watchlist-${id}`,
        description: "Check your connection, then try again.",
        action: { label: "Try again", onClick: () => applyChange(id, title, next) },
      });
    });
}

function startWatching(uid: string) {
  store.uid = uid;
  store.server = readCache(uid);
  store.overlay.clear();
  recompute();
  void Promise.all([import("@/lib/firestore-lite"), getAccountDb()])
    .then(([fs, db]) => {
      if (store.uid !== uid) return;
      store.stop = fs.onSnapshot(
        fs.collection(db, "users", uid, "watchlist"),
        (snapshot) => {
          if (store.uid !== uid) return;
          const next = snapshot.docs.map((item) => item.data() as WatchlistEntry);
          store.server = next;
          writeCache(uid, next);
          store.overlay.forEach((overlay, id) => {
            if (overlay.settled) store.overlay.delete(id);
          });
          recompute();
        },
        () => {
          // Stay quiet when the saved copy can still be shown.
          if (!readCache(uid).length) toast.error("Couldn't load your watchlist from your account.", { id: "watchlist-sync" });
        },
      );
    })
    .catch(() => toast.error("Couldn't connect to your account watchlist.", { id: "watchlist-sync" }));
}

function stopWatching() {
  store.stop?.();
  store.stop = null;
  store.uid = null;
  store.server = [];
  store.overlay.clear();
  recompute();
}

function subscribe(listener: () => void) {
  store.listeners.add(listener);
  return () => {
    store.listeners.delete(listener);
  };
}

export function useWatchlist() {
  const { user, authLoading } = useAccount();
  const uid = user?.uid ?? null;
  const entries = useSyncExternalStore(subscribe, () => store.view, () => EMPTY);

  useEffect(() => {
    if (authLoading) return;
    store.users += 1;
    if (uid) {
      if (store.uid !== uid) {
        store.stop?.();
        startWatching(uid);
      }
    } else {
      if (store.uid) stopWatching();
      const sync = () => {
        store.server = readLocal();
        recompute();
      };
      sync();
      window.addEventListener(LOCAL_EVENT, sync);
      window.addEventListener("storage", sync);
      return () => {
        window.removeEventListener(LOCAL_EVENT, sync);
        window.removeEventListener("storage", sync);
        store.users -= 1;
      };
    }
    return () => {
      store.users -= 1;
      if (store.users <= 0) {
        store.users = 0;
        store.stop?.();
        store.stop = null;
        store.uid = null;
      }
    };
  }, [authLoading, uid]);

  const has = useCallback((id: number) => entries.some((entry) => entry.id === id), [entries]);

  const statusOf = useCallback(
    (id: number) => entries.find((entry) => entry.id === id)?.status ?? null,
    [entries],
  );

  const add = useCallback((media: MediaCard, status: WatchStatus = "PLANNED") => {
    const entry = toEntry(media, status);
    if (store.uid) {
      applyChange(entry.id, entry.title, entry);
      return;
    }
    // Signed out, or the account is still connecting.
    void whenAccountReady().then((account) => {
      if (account) {
        store.uid = account.uid;
        applyChange(entry.id, entry.title, entry);
      } else {
        writeLocal([entry, ...readLocal().filter((item) => item.id !== entry.id)]);
      }
    });
  }, []);

  const remove = useCallback((id: number) => {
    if (store.uid) {
      const title = store.view.find((entry) => entry.id === id)?.title ?? "this show";
      applyChange(id, title, null);
      return;
    }
    writeLocal(readLocal().filter((entry) => entry.id !== id));
  }, []);

  const toggle = useCallback(
    (media: MediaCard) => {
      const wasSaved = entries.some((entry) => entry.id === media.id);
      if (wasSaved) remove(media.id);
      else add(media);
      return !wasSaved;
    },
    [add, entries, remove],
  );

  const setStatus = useCallback((id: number, status: WatchStatus) => {
    const existing = store.view.find((entry) => entry.id === id);
    if (!existing) return;
    const updated = { ...existing, status };
    if (store.uid) {
      applyChange(id, existing.title, updated);
      return;
    }
    writeLocal(readLocal().map((entry) => (entry.id === id ? updated : entry)));
  }, []);

  return { entries, has, statusOf, add, remove, toggle, setStatus };
}
