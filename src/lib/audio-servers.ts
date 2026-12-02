import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { Source } from "@/lib/cloud-episodes";
import { firebaseConfigured, getDb } from "@/lib/firebase";

/**
 * AUDIO SERVERS: some video players let the viewer switch the language inside the player (a gear menu, an audio-track
 * button) and cannot be told "sub" or "dub" from outside. For such a server there is no SUB / DUB choice on the site.
 * Instead the server offers ONE link, labelled "Audio", and shows the instructions you wrote for how to change the audio.
 *
 * It is a property of the server's NAME (the button name), kept in one small document, `siteConfig/audioServers`, so it
 * works the same for the Universal Servers, for links saved on an episode and for Bulk / TMDB imports, and older saved
 * data needs no change:  { servers: [{ name: "Server 2", note: "Click the gear, then Audio, then English." }] }
 */
export type AudioServer = { name: string; note: string };

const PATH = ["siteConfig", "audioServers"] as const;
const MAX_SERVERS = 40;
const MAX_NAME = 60;
export const MAX_AUDIO_NOTE = 400;

export const audioKey = (name: string) => name.trim().toLowerCase();

/** Whatever Firestore returned, as a clean list. Never throws. */
export function parseAudioServers(data: unknown): AudioServer[] {
  const list = (data as { servers?: unknown } | null | undefined)?.servers;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: AudioServer[] = [];
  for (const raw of list.slice(0, MAX_SERVERS)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.trim().slice(0, MAX_NAME) : "";
    if (!name || seen.has(audioKey(name))) continue;
    seen.add(audioKey(name));
    out.push({ name, note: typeof r.note === "string" ? r.note.trim().slice(0, MAX_AUDIO_NOTE) : "" });
  }
  return out;
}

/**
 * Turn each audio server's links into ONE "Audio" source that carries the instructions. The link is the SUB link (or the
 * DUB link when only that one is filled in). A server that is not an audio server is left exactly as it is.
 */
export function applyAudioServers(sources: Source[], audio: ReadonlyMap<string, string>): Source[] {
  if (!audio.size) return sources;
  const done = new Set<string>();
  const out: Source[] = [];
  for (const s of sources) {
    const key = audioKey(s.server);
    if (s.provider || !audio.has(key)) {
      out.push(s);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    const pick = sources.find((x) => audioKey(x.server) === key && x.lang === "sub") ?? s;
    // lang stays "sub": it is the one link, so the Sub/Dub rules (dub data, saved preference) never hide it.
    out.push({ ...pick, lang: "sub", audio: audio.get(key) ?? "" });
  }
  return out;
}

/* -------------------------------------------------------------------- store */

type State = { saved: AudioServer[]; draft: AudioServer[]; ready: boolean };
let state: State = { saved: [], draft: [], ready: false };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const CACHE = "tyshi-audio-servers-v1";

function readCache(): AudioServer[] | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(CACHE) ?? "null");
    return Array.isArray(v) ? parseAudioServers({ servers: v }) : null;
  } catch {
    return null;
  }
}

if (typeof window !== "undefined") {
  const cached = readCache();
  if (cached) state = { saved: cached, draft: cached, ready: false };
}

/** Read the document once per visit (the device copy shows at once, the fresh answer replaces it). */
export function loadAudioServers(force = false): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (loading && !force) return loading;
  loading = (async () => {
    let list: AudioServer[] | null = null;
    try {
      if (firebaseConfigured) {
        const [fs, db] = await Promise.all([import("firebase/firestore"), getDb()]);
        const snap = await fs.getDoc(fs.doc(db, ...PATH));
        list = parseAudioServers(snap.data());
        try {
          window.localStorage.setItem(CACHE, JSON.stringify(list));
        } catch {
          /* not remembered */
        }
      }
    } catch {
      /* offline: keep what this device remembers */
    }
    state = { saved: list ?? state.saved, draft: list ?? state.draft, ready: true };
    emit();
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** For the player: server name (lower case) -> instructions. Loads the small document once. */
export function useAudioServers(): ReadonlyMap<string, string> {
  useEffect(() => {
    if (!state.ready) void loadAudioServers();
  }, []);
  const saved = useSyncExternalStore(
    subscribe,
    () => state.saved,
    () => state.saved,
  );
  return useMemo(() => new Map(saved.map((s) => [audioKey(s.name), s.note])), [saved]);
}

/* ------------------------------------------------------------ admin editing */

/** Admin: the working copy, with the helpers the two editors share. */
export function useAudioDraft() {
  useEffect(() => {
    void loadAudioServers(true);
  }, []);
  const s = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  const dirty = JSON.stringify(s.saved) !== JSON.stringify(s.draft);
  return {
    ready: s.ready,
    dirty,
    get: (name: string): AudioServer | undefined => s.draft.find((x) => audioKey(x.name) === audioKey(name)),
    set(name: string, patch: { enabled?: boolean; note?: string }) {
      const key = audioKey(name);
      if (!key) return;
      const rest = state.draft.filter((x) => audioKey(x.name) !== key);
      const current = state.draft.find((x) => audioKey(x.name) === key);
      const enabled = patch.enabled ?? Boolean(current);
      const note = (patch.note ?? current?.note ?? "").slice(0, MAX_AUDIO_NOTE);
      state = { ...state, draft: enabled ? [...rest, { name: name.trim().slice(0, MAX_NAME), note }] : rest };
      emit();
    },
  };
}

export async function saveAudioDraft(): Promise<void> {
  if (!firebaseConfigured) throw new Error("Firebase isn't configured for this site yet.");
  const clean = parseAudioServers({ servers: state.draft });
  const [fs, db] = await Promise.all([import("firebase/firestore"), getDb()]);
  await fs.setDoc(fs.doc(db, ...PATH), { servers: clean, updatedAt: fs.serverTimestamp() });
  state = { saved: clean, draft: clean, ready: true };
  try {
    window.localStorage.setItem(CACHE, JSON.stringify(clean));
  } catch {
    /* not remembered */
  }
  emit();
}
