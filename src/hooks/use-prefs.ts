import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { saveAccountPreferences, useAccount, whenAccountReady } from "@/lib/account";

const KEY = "tyshi-prefs-v1";
const EVENT = "tyshi-prefs-change";

type Prefs = { autoNext: boolean; lang: "sub" | "dub"; server: string };
type AccountPrefs = Pick<Prefs, "autoNext" | "lang">;
type PendingAccountPrefs = { uid: string; values: Partial<AccountPrefs> };
const DEFAULTS: Prefs = { autoNext: true, lang: "sub", server: "" };

function read(): Prefs {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(KEY);
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return DEFAULTS;
  }
}

function write(prefs: Prefs) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* The viewer still works when this device cannot store a server choice. */
  }
}

/** Server choice stays on this device; account audio and autoplay preferences sync through Firestore. */
export function usePrefs() {
  const { user, profile } = useAccount();
  const [localPrefs, setLocalPrefs] = useState<Prefs>(DEFAULTS);
  const [pendingAccountPrefs, setPendingAccountPrefs] =
    useState<PendingAccountPrefs | null>(null);
  const lastSavedPrefs = useRef("");
  const accountOverrides =
    user && pendingAccountPrefs?.uid === user.uid
      ? pendingAccountPrefs.values
      : {};

  useEffect(() => {
    const sync = () => setLocalPrefs(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const prefs = useMemo(
    () =>
      user && profile
        ? {
            ...localPrefs,
            autoNext:
              accountOverrides.autoNext ?? profile.preferences.autoNextEpisode,
            lang: accountOverrides.lang ?? profile.preferences.defaultAudio,
          }
        : user
          ? { ...localPrefs, ...accountOverrides }
          : localPrefs,
    [accountOverrides, localPrefs, profile, user?.uid],
  );

  useEffect(() => {
    if (pendingAccountPrefs && user && pendingAccountPrefs.uid !== user.uid) {
      setPendingAccountPrefs(null);
      lastSavedPrefs.current = "";
      return;
    }
    if (!user || !profile || !pendingAccountPrefs) {
      if (!user) lastSavedPrefs.current = "";
      return;
    }
    const patch = { ...pendingAccountPrefs.values };
    if (Object.keys(patch).length === 0) return;
    const saveKey = `${user.uid}:${JSON.stringify(patch)}`;
    if (lastSavedPrefs.current === saveKey) return;
    lastSavedPrefs.current = saveKey;
    void saveAccountPreferences({
      ...(patch.lang !== undefined ? { defaultAudio: patch.lang } : {}),
      ...(patch.autoNext !== undefined ? { autoNextEpisode: patch.autoNext } : {}),
    })
      .then(() => {
        lastSavedPrefs.current = "";
        setPendingAccountPrefs((current) => {
          if (!current || current.uid !== user.uid) return current;
          const next = { ...current.values };
          if (patch.lang !== undefined && next.lang === patch.lang)
            delete next.lang;
          if (patch.autoNext !== undefined && next.autoNext === patch.autoNext)
            delete next.autoNext;
          return Object.keys(next).length
            ? { uid: current.uid, values: next }
            : null;
        });
      })
      .catch(() => {
        lastSavedPrefs.current = "";
      });
  }, [pendingAccountPrefs, profile, user?.uid]);

  const set = useCallback(
    (patch: Partial<Prefs>) => {
      const apply = (resolvedUser: Awaited<ReturnType<typeof whenAccountReady>>) => {
        const signedIn = Boolean(resolvedUser);
        const current = read();
        const nextLocal = { ...current, ...patch };
        // A signed-in viewer's audio/autoplay source is the profile document, never localStorage.
        if (signedIn) {
          const localOnly = { server: patch.server ?? current.server };
          const persisted = { ...current, ...localOnly };
          write(persisted);
          // Keep audio responsive while Firestore profile data is still syncing;
          // queued profile values are written once the document becomes available.
          setLocalPrefs(nextLocal);
          const remote: Partial<AccountPrefs> = {};
          if (patch.lang !== undefined) remote.lang = patch.lang;
          if (patch.autoNext !== undefined) remote.autoNext = patch.autoNext;
          if (Object.keys(remote).length)
            setPendingAccountPrefs((currentPending) => ({
              uid: resolvedUser?.uid ?? "",
              values: {
                ...(currentPending?.uid === resolvedUser?.uid
                  ? currentPending.values
                  : {}),
                ...remote,
              },
            }));
          return;
        }
        write(nextLocal);
        setLocalPrefs(nextLocal);
      };

      const account = user;
      if (account) apply(account);
      else {
        void whenAccountReady().then(apply);
      }
    },
    [user?.uid],
  );

  return { prefs, set };
}
