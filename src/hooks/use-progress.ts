import { useCallback, useEffect, useMemo, useState } from "react";

import { useEpisodeLibrary } from "@/hooks/use-cloud-episodes";
import { orderedEpisodes, type SavedVideo } from "@/hooks/use-videos";
import { isCustomId } from "@/lib/cloud-episodes";
import { accountDocumentId, getAccountSnapshot, useAccount, whenAccountReady } from "@/lib/account";
import { getAccountDb } from "@/lib/firestore-lite";
import { hasUniversalServers, useUniversalSettings } from "@/lib/universal-servers";

/** One record per (anime, episode). Drives Continue Watching, History and resume. */
export type ProgressRecord = {
  key: string;
  animeId: number;
  animeTitle: string;
  animeCover: string | null;
  episodeId: string;
  episode: number | null;
  episodeTitle: string;
  episodeThumb: string | null;
  /** Seconds. Only meaningful when `tracked` is true. */
  position: number;
  /** Seconds, when the player reported it. */
  duration: number | null;
  /** True once the player has reported real playback time (direct video, YouTube, Vimeo). */
  tracked: boolean;
  completed: boolean;
  updatedAt: number;
};

export type ProgressInput = Omit<
  ProgressRecord,
  "key" | "position" | "duration" | "tracked" | "completed" | "updatedAt"
> &
  Partial<Pick<ProgressRecord, "position" | "duration" | "tracked" | "completed">>;

const KEY = "tyshi-progress-v1";
const EVENT = "tyshi-progress-change";
const MAX_RECORDS = 300;
const PAUSE_KEY = "tyshi-history-paused";
const PAUSE_EVENT = "tyshi-history-pause-change";
const cloudProgress = new Map<string, ProgressRecord[]>();

/** While paused, nothing new is recorded (what is already saved stays). */
export function isHistoryPaused() {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PAUSE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setHistoryPaused(paused: boolean) {
  try {
    if (paused) window.localStorage.setItem(PAUSE_KEY, "1");
    else window.localStorage.removeItem(PAUSE_KEY);
    window.dispatchEvent(new Event(PAUSE_EVENT));
  } catch {
    /* ignore: a blocked store just means the switch won't stick */
  }
}

export function useHistoryPaused() {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const sync = () => setPaused(isHistoryPaused());
    sync();
    window.addEventListener(PAUSE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PAUSE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return paused;
}

/** Below this many seconds we just start from the beginning. */
export const MIN_RESUME = 10;

export const progressKey = (animeId: number, episodeId: string) => `${animeId}:${episodeId}`;

/** Essentially finished: past 92% or within 20 seconds of the end. */
export function isFinished(position: number, duration: number | null | undefined) {
  if (!duration || duration <= 0) return false;
  return position >= duration * 0.92 || duration - position < 20;
}

export function percentOf(
  r: Pick<ProgressRecord, "position" | "duration" | "tracked" | "completed">,
) {
  if (r.completed) return 100;
  if (!r.tracked || !r.duration) return null;
  return Math.min(100, Math.max(0, Math.round((r.position / r.duration) * 100)));
}

/** Where playback should start for this record. 0 when finished, untracked or barely started. */
export function resumePosition(r: ProgressRecord | null | undefined) {
  if (!r || r.completed || !r.tracked) return 0;
  if (isFinished(r.position, r.duration)) return 0;
  return r.position >= MIN_RESUME ? Math.floor(r.position) : 0;
}

function normalize(raw: unknown): ProgressRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.animeId !== "number" || typeof r.episodeId !== "string") return null;
  const position = typeof r.position === "number" && r.position >= 0 ? r.position : 0;
  const duration = typeof r.duration === "number" && r.duration > 0 ? r.duration : null;
  return {
    key: progressKey(r.animeId, r.episodeId),
    animeId: r.animeId,
    animeTitle: typeof r.animeTitle === "string" && r.animeTitle ? r.animeTitle : "Untitled",
    animeCover: typeof r.animeCover === "string" ? r.animeCover : null,
    episodeId: r.episodeId,
    episode: typeof r.episode === "number" ? r.episode : null,
    episodeTitle: typeof r.episodeTitle === "string" ? r.episodeTitle : "",
    episodeThumb: typeof r.episodeThumb === "string" && r.episodeThumb ? r.episodeThumb : null,
    position,
    duration,
    tracked: r.tracked === true,
    completed: r.completed === true,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : 0,
  };
}

/** Newest first. */
export function readProgress(): ProgressRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalize)
      .filter((r): r is ProgressRecord => r !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function write(list: ProgressRecord[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_RECORDS)));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* storage full or blocked: progress is a nicety, never break playback */
  }
}

function historyPath(uid: string, key: string) {
  return ["users", uid, "history", accountDocumentId(key)] as const;
}

function continuePath(uid: string, key: string) {
  return ["users", uid, "continueWatching", accountDocumentId(key)] as const;
}

async function saveCloudProgress(uid: string, record: ProgressRecord, preservePlayback: boolean) {
  const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  const historyRef = fs.doc(db, ...historyPath(uid, record.key));
  let next = record;
  if (preservePlayback) {
    const saved = await fs.getDoc(historyRef);
    const existing = saved.exists() ? normalize(saved.data()) : null;
    if (existing) {
      next = {
        ...existing,
        animeTitle: record.animeTitle,
        animeCover: record.animeCover,
        episode: record.episode,
        episodeTitle: record.episodeTitle,
        episodeThumb: record.episodeThumb,
        updatedAt: record.updatedAt,
      };
    }
  }
  await fs.setDoc(historyRef, next);
  const continueRef = fs.doc(db, ...continuePath(uid, next.key));
  if (next.completed) await fs.deleteDoc(continueRef);
  else await fs.setDoc(continueRef, next);
  cloudProgress.set(uid, [next, ...(cloudProgress.get(uid) ?? []).filter((item) => item.key !== next.key)]);
}

async function deleteCloudProgress(uid: string, key: string) {
  const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  await Promise.all([
    fs.deleteDoc(fs.doc(db, ...historyPath(uid, key))),
    fs.deleteDoc(fs.doc(db, ...continuePath(uid, key))),
  ]);
}

export function getProgress(animeId: number, episodeId: string) {
  const key = progressKey(animeId, episodeId);
  const account = getAccountSnapshot();
  if (account.user) return (cloudProgress.get(account.user.uid) ?? []).find((r) => r.key === key) ?? null;
  if (account.authLoading) return null;
  return readProgress().find((r) => r.key === key) ?? null;
}

/**
 * Create or update a record. With no `position` it only refreshes metadata and the
 * "last watched" time, keeping any saved position (so merely re-opening an episode
 * never loses your place).
 */
export function upsertProgress(input: ProgressInput) {
  const key = progressKey(input.animeId, input.episodeId);
  const account = getAccountSnapshot();
  const all = account.user ? (cloudProgress.get(account.user.uid) ?? []) : account.authLoading ? [] : readProgress();
  const prev = all.find((r) => r.key === key) ?? null;
  const rest = all.filter((r) => r.key !== key);

  const hasPosition = input.position !== undefined;
  const position = hasPosition && Number.isFinite(input.position) ? Math.max(0, input.position!) : (prev?.position ?? 0);
  const duration = typeof input.duration === "number" && input.duration > 0 ? input.duration : (prev?.duration ?? null);
  const tracked = input.tracked ?? prev?.tracked ?? false;
  const completed = hasPosition
    ? (input.completed ?? (tracked && isFinished(position, duration)))
    : (input.completed ?? prev?.completed ?? false);

  const next: ProgressRecord = {
    key,
    animeId: input.animeId,
    animeTitle: input.animeTitle,
    animeCover: input.animeCover,
    episodeId: input.episodeId,
    episode: input.episode,
    episodeTitle: input.episodeTitle,
    episodeThumb: input.episodeThumb,
    position,
    duration,
    tracked,
    completed,
    updatedAt: Date.now(),
  };
  if (!isHistoryPaused()) {
    if (account.authLoading) {
      void whenAccountReady()
        .then((user) => {
          if (user) return saveCloudProgress(user.uid, next, !hasPosition);
          write([next, ...readProgress().filter((record) => record.key !== key)]);
          return undefined;
        })
        .catch(() => undefined);
    } else if (account.user) {
      void saveCloudProgress(account.user.uid, next, !hasPosition).catch(() => undefined);
    } else {
      write([next, ...rest]);
    }
  }
  return next;
}

/** Used when the viewer moves on to the next episode of a player we can't time. */
export function markCompleted(animeId: number, episodeId: string) {
  if (isHistoryPaused()) return;
  const key = progressKey(animeId, episodeId);
  const account = getAccountSnapshot();
  const prev = account.user
    ? (cloudProgress.get(account.user.uid) ?? []).find((record) => record.key === key) ?? null
    : account.authLoading
      ? null
      : readProgress().find((record) => record.key === key) ?? null;
  const complete = (record: ProgressRecord | null, uid?: string | null) => {
    if (!record || record.completed) return;
    const next = { ...record, completed: true, position: record.duration ?? record.position, updatedAt: Date.now() };
    if (uid) void saveCloudProgress(uid, next, false).catch(() => undefined);
    else write([next, ...readProgress().filter((item) => item.key !== next.key)]);
  };
  if (account.authLoading) {
    void whenAccountReady().then(async (user) => {
      if (!user) {
        complete(readProgress().find((record) => record.key === key) ?? null);
        return;
      }
      const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
      const snapshot = await fs.getDoc(fs.doc(db, ...historyPath(user.uid, key)));
      complete(snapshot.exists() ? normalize(snapshot.data()) : null, user.uid);
    });
    return;
  }
  if (!prev && account.user) {
    void Promise.all([import("@/lib/firestore-lite"), getAccountDb()]).then(([fs, db]) =>
      fs.getDoc(fs.doc(db, ...historyPath(account.user!.uid, key))).then((snapshot) => {
        complete(snapshot.exists() ? normalize(snapshot.data()) : null, account.user!.uid);
      }),
    );
    return;
  }
  complete(prev, account.user?.uid);
}

export function removeProgress(key: string) {
  const account = getAccountSnapshot();
  if (account.authLoading) {
    void whenAccountReady().then((user) => {
      if (user) void deleteCloudProgress(user.uid, key).catch(() => undefined);
      else write(readProgress().filter((record) => record.key !== key));
    });
  } else if (account.user) {
    void deleteCloudProgress(account.user.uid, key).catch(() => undefined);
  } else {
    write(readProgress().filter((record) => record.key !== key));
  }
}

export function removeEpisodeProgress(episodeId: string) {
  const account = getAccountSnapshot();
  if (account.authLoading) {
    void whenAccountReady().then((user) => {
      if (user) void removeEpisodeCloudProgress(user.uid, episodeId).catch(() => undefined);
      else write(readProgress().filter((record) => record.episodeId !== episodeId));
    });
  } else if (account.user) {
    void removeEpisodeCloudProgress(account.user.uid, episodeId).catch(() => undefined);
  } else {
    write(readProgress().filter((record) => record.episodeId !== episodeId));
  }
}

export function clearProgress(): Promise<void> {
  const account = getAccountSnapshot();
  if (account.authLoading) {
    return whenAccountReady().then((user) => {
      if (user) return clearCloudProgress(user.uid);
      write([]);
    });
  }
  if (account.user) return clearCloudProgress(account.user.uid);
  else {
    write([]);
    return Promise.resolve();
  }
}

async function removeEpisodeCloudProgress(uid: string, episodeId: string) {
  const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  const records = await fs.getDocs(
    fs.query(fs.collection(db, "users", uid, "history"), fs.where("episodeId", "==", episodeId)),
  );
  await Promise.all(records.docs.map((item) => deleteCloudProgress(uid, String(item.data().key ?? ""))));
}

async function clearCloudProgress(uid: string) {
  const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  const [history, continuing] = await Promise.all([
    fs.getDocs(fs.collection(db, "users", uid, "history")),
    fs.getDocs(fs.collection(db, "users", uid, "continueWatching")),
  ]);
  const refs = [...history.docs, ...continuing.docs].map((item) => item.ref);
  for (let offset = 0; offset < refs.length; offset += 450) {
    const batch = fs.writeBatch(db);
    refs.slice(offset, offset + 450).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  cloudProgress.set(uid, []);
}

/** Which episode to open when the viewer hits Watch Now without picking one. */
export function pickDefaultEpisode(
  eps: SavedVideo[],
  records: ProgressRecord[],
  animeId: number,
): SavedVideo | null {
  if (!eps.length) return null;
  for (const r of records) {
    if (r.animeId !== animeId) continue;
    const i = eps.findIndex((e) => e.id === r.episodeId);
    if (i < 0) continue;
    return r.completed ? (eps[i + 1] ?? eps[i]) : eps[i];
  }
  return eps[0];
}

export function useProgress() {
  const { user, authLoading } = useAccount();
  const uid = user?.uid;
  const [records, setRecords] = useState<ProgressRecord[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (authLoading) {
      setRecords([]);
      setReady(false);
      return;
    }
    if (uid) {
      let active = true;
      let stop: (() => void) | undefined;
      setRecords([]);
      void Promise.all([import("@/lib/firestore-lite"), getAccountDb()])
        .then(([fs, db]) => {
          if (!active) return;
          stop = fs.onSnapshot(
            fs.collection(db, "users", uid, "history"),
            (snapshot) => {
              const next = snapshot.docs
                .map((item) => normalize(item.data()))
                .filter((item): item is ProgressRecord => item !== null)
                .sort((a, b) => b.updatedAt - a.updatedAt);
              cloudProgress.set(uid, next);
              setRecords(next);
              setReady(true);
            },
            () => {
              setRecords([]);
              setReady(true);
            },
          );
        })
        .catch(() => {
          if (active) {
            setRecords([]);
            setReady(true);
          }
        });
      return () => {
        active = false;
        stop?.();
      };
    }
    const sync = () => {
      setRecords(readProgress());
      setReady(true);
    };
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [authLoading, uid]);

  const remove = useCallback((key: string) => removeProgress(key), []);
  const clear = useCallback(() => clearProgress(), []);

  return { records, ready, remove, clear };
}

export type ContinueItem = {
  key: string;
  animeId: number;
  animeTitle: string;
  animeCover: string | null;
  episodeId: string;
  episode: number | null;
  episodeTitle: string;
  thumb: string | null;
  position: number;
  duration: number | null;
  percent: number | null;
  tracked: boolean;
  /** "resume" = unfinished episode, "next" = last one was finished so this is up next. */
  kind: "resume" | "next";
  updatedAt: number;
};

/** Most recent unfinished episode per anime, or the next episode if the last one was finished. */
export function useContinueWatching(limit = 20) {
  const { records, ready: progressReady } = useProgress();
  const recentAnimeIds = useMemo(
    () => [...new Set(records.map((r) => r.animeId))].slice(0, limit),
    [records, limit],
  );
  const { videos, ready: videosReady } = useEpisodeLibrary(recentAnimeIds);
  const universal = useUniversalSettings();
  const universalOn = hasUniversalServers(universal.settings);

  const items = useMemo(() => {
    const out: ContinueItem[] = [];
    const seen = new Set<number>();
    for (const r of records) {
      if (seen.has(r.animeId)) continue;
      seen.add(r.animeId);

      const eps = orderedEpisodes(videos, r.animeId);
      const i = eps.findIndex((e) => e.id === r.episodeId);
      if (i < 0) {
        // Not saved in Firebase. If it was played through a Universal Server, keep offering to resume it.
        if (
          universalOn &&
          !r.completed &&
          r.episode !== null &&
          /^ep-\d+$/.test(r.episodeId) &&
          !isCustomId(r.animeId)
        ) {
          out.push({
            key: r.key,
            animeId: r.animeId,
            animeTitle: r.animeTitle,
            animeCover: r.animeCover,
            episodeId: r.episodeId,
            episode: r.episode,
            episodeTitle: r.episodeTitle,
            thumb: r.episodeThumb,
            position: resumePosition(r),
            duration: r.duration,
            percent: percentOf(r),
            tracked: r.tracked,
            kind: "resume",
            updatedAt: r.updatedAt,
          });
          if (out.length >= limit) break;
        }
        continue; // otherwise the episode was deleted
      }

      if (!r.completed) {
        const ep = eps[i];
        out.push({
          key: r.key,
          animeId: r.animeId,
          animeTitle: r.animeTitle,
          animeCover: r.animeCover,
          episodeId: ep.id,
          episode: ep.episode ?? null,
          episodeTitle: ep.title,
          thumb: ep.thumbnail ?? r.episodeThumb,
          position: resumePosition(r),
          duration: r.duration,
          percent: percentOf(r),
          tracked: r.tracked,
          kind: "resume",
          updatedAt: r.updatedAt,
        });
      } else if (eps[i + 1]) {
        const ep = eps[i + 1];
        out.push({
          key: `${r.animeId}:${ep.id}:next`,
          animeId: r.animeId,
          animeTitle: r.animeTitle,
          animeCover: r.animeCover,
          episodeId: ep.id,
          episode: ep.episode ?? null,
          episodeTitle: ep.title,
          thumb: ep.thumbnail ?? r.episodeThumb,
          position: 0,
          duration: null,
          percent: null,
          tracked: false,
          kind: "next",
          updatedAt: r.updatedAt,
        });
      }
      if (out.length >= limit) break;
    }
    return out;
  }, [records, videos, limit, universalOn]);

  return { items, ready: progressReady && videosReady };
}

/** Account-only Continue Watching view backed directly by users/{uid}/continueWatching. */
export function useAccountContinueWatching(limit = 30) {
  const { user, authLoading } = useAccount();
  const uid = user?.uid;
  const [records, setRecords] = useState<ProgressRecord[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (authLoading) {
      setRecords([]);
      setReady(false);
      return;
    }
    if (!uid) {
      setRecords([]);
      setReady(true);
      return;
    }
    let active = true;
    let stop: (() => void) | undefined;
    setRecords([]);
    setReady(false);
    void Promise.all([import("@/lib/firestore-lite"), getAccountDb()])
      .then(([fs, db]) => {
        if (!active) return;
        stop = fs.onSnapshot(
          fs.collection(db, "users", uid, "continueWatching"),
          (snapshot) => {
            setRecords(
              snapshot.docs
                .map((item) => normalize(item.data()))
                .filter((item): item is ProgressRecord => item !== null)
                .sort((a, b) => b.updatedAt - a.updatedAt),
            );
            setReady(true);
          },
          () => setReady(true),
        );
      })
      .catch(() => setReady(true));
    return () => {
      active = false;
      stop?.();
    };
  }, [authLoading, uid]);

  const items = useMemo<ContinueItem[]>(
    () => records.slice(0, limit).map((record) => ({
      key: record.key,
      animeId: record.animeId,
      animeTitle: record.animeTitle,
      animeCover: record.animeCover,
      episodeId: record.episodeId,
      episode: record.episode,
      episodeTitle: record.episodeTitle,
      thumb: record.episodeThumb,
      position: resumePosition(record),
      duration: record.duration,
      percent: percentOf(record),
      tracked: record.tracked,
      kind: "resume",
      updatedAt: record.updatedAt,
    })),
    [records, limit],
  );
  return { items, ready };
}
