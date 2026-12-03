import { useCallback, useEffect, useState } from "react";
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

const KEY = "kuro-watchlist-v1";
const EVENT = "kuro-watchlist-change";

function read(): WatchlistEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as WatchlistEntry[]) : [];
  } catch {
    return [];
  }
}

function write(entries: WatchlistEntry[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    toast.error("This browser could not save your watchlist.");
  }
}

function toEntry(media: MediaCard, status: WatchStatus): WatchlistEntry {
  return {
    id: media.id,
    status,
    addedAt: Date.now(),
    title: media.title.english || media.title.romaji || "Untitled",
    cover: media.coverImage?.extraLarge ?? media.coverImage?.large ?? null,
    format: media.format,
    episodes: media.episodes,
    averageScore: media.averageScore,
    seasonYear: media.seasonYear,
  };
}

async function saveEntry(entry: WatchlistEntry) {
  const [{ doc, setDoc }, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  const user = await whenAccountReady();
  if (!user) return false;
  await setDoc(doc(db, "users", user.uid, "watchlist", String(entry.id)), entry);
  return true;
}

async function deleteEntry(id: number) {
  const [{ deleteDoc, doc }, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  const user = await whenAccountReady();
  if (!user) return false;
  await deleteDoc(doc(db, "users", user.uid, "watchlist", String(id)));
  return true;
}

export const WATCH_STATUS_LABEL: Record<WatchStatus, string> = {
  WATCHING: "Watching",
  PLANNED: "Plan to watch",
  COMPLETED: "Completed",
};

export function useWatchlist() {
  const { user, authLoading } = useAccount();
  const uid = user?.uid;
  const [entries, setEntries] = useState<WatchlistEntry[]>([]);

  useEffect(() => {
    if (authLoading) {
      setEntries([]);
      return;
    }
    if (!uid) {
      const sync = () => setEntries(read());
      sync();
      window.addEventListener(EVENT, sync);
      window.addEventListener("storage", sync);
      return () => {
        window.removeEventListener(EVENT, sync);
        window.removeEventListener("storage", sync);
      };
    }

    let active = true;
    let stop: (() => void) | undefined;
    setEntries([]);
    void Promise.all([import("@/lib/firestore-lite"), getAccountDb()])
      .then(([fs, db]) => {
        if (!active) return;
        stop = fs.onSnapshot(
          fs.collection(db, "users", uid, "watchlist"),
          (snapshot) => {
            const next = snapshot.docs
              .map((item) => item.data() as WatchlistEntry)
              .sort((a, b) => b.addedAt - a.addedAt);
            setEntries(next);
          },
          () => toast.error("Couldn't sync your watchlist from your account."),
        );
      })
      .catch(() => toast.error("Couldn't connect to your account watchlist."));
    return () => {
      active = false;
      stop?.();
    };
  }, [authLoading, uid]);

  const has = useCallback((id: number) => entries.some((entry) => entry.id === id), [entries]);

  const statusOf = useCallback(
    (id: number) => entries.find((entry) => entry.id === id)?.status ?? null,
    [entries],
  );

  const add = useCallback((media: MediaCard, status: WatchStatus = "PLANNED") => {
    const entry = toEntry(media, status);
    void whenAccountReady()
      .then((user) => {
        if (user) return saveEntry(entry);
        write([entry, ...read().filter((item) => item.id !== entry.id)]);
        return true;
      })
      .catch(() => toast.error("Couldn't save this show to your account."));
  }, []);

  const remove = useCallback((id: number) => {
    void whenAccountReady()
      .then((user) => {
        if (user) return deleteEntry(id);
        write(read().filter((entry) => entry.id !== id));
        return true;
      })
      .catch(() => toast.error("Couldn't remove this show from your account."));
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

  const setStatus = useCallback(
    (id: number, status: WatchStatus) => {
      const existing = entries.find((entry) => entry.id === id);
      if (!existing) return;
      const updated = { ...existing, status };
      void whenAccountReady()
        .then((user) => {
          if (user) return saveEntry(updated);
          write(read().map((entry) => (entry.id === id ? updated : entry)));
          return true;
        })
        .catch(() => toast.error("Couldn't update your watchlist."));
    },
    [entries],
  );

  return { entries, has, statusOf, add, remove, toggle, setStatus };
}
