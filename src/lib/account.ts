import { useEffect, useSyncExternalStore } from "react";
import type { User } from "firebase/auth";

import { describeFirebaseError, getAccountAuthClient } from "@/lib/firebase";
import { getAccountDb } from "@/lib/firestore-lite";

export type AccountPreferences = {
  defaultAudio: "sub" | "dub";
  autoNextEpisode: boolean;
  hideSpoilers: boolean;
};

export type AccountProfile = {
  displayName: string;
  photoURL: string;
  bio: string;
  createdAt: number | null;
  preferences: AccountPreferences;
};

export type AccountState = {
  user: User | null;
  profile: AccountProfile | null;
  authLoading: boolean;
  profileLoading: boolean;
  error: string | null;
};

const DEFAULT_PREFERENCES: AccountPreferences = {
  defaultAudio: "sub",
  autoNextEpisode: true,
  hideSpoilers: true,
};

const EMPTY_STATE: AccountState = {
  user: null,
  profile: null,
  authLoading: true,
  profileLoading: true,
  error: null,
};

const PROFILE_LOAD_TIMEOUT_MS = 12_000;

let state = EMPTY_STATE;
let started = false;
let resolveReady: (user: User | null) => void = () => undefined;
const readyPromise = new Promise<User | null>((resolve) => {
  resolveReady = resolve;
});
let stopAuth: (() => void) | undefined;
let stopProfile: (() => void) | undefined;
let profileTimer: number | undefined;
let profileGeneration = 0;
const listeners = new Set<() => void>();

function publish(next: AccountState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function timestampMillis(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value) {
    const toMillis = (value as { toMillis?: () => number }).toMillis;
    if (typeof toMillis === "function") return toMillis();
  }
  return null;
}

function normalizeProfile(raw: unknown): AccountProfile {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawPreferences = value.preferences && typeof value.preferences === "object"
    ? (value.preferences as Record<string, unknown>)
    : {};
  return {
    displayName: typeof value.displayName === "string" ? value.displayName : "Anime fan",
    photoURL: typeof value.photoURL === "string" ? value.photoURL : "",
    bio: typeof value.bio === "string" ? value.bio : "",
    createdAt: timestampMillis(value.createdAt),
    preferences: {
      defaultAudio: rawPreferences.defaultAudio === "dub" ? "dub" : "sub",
      autoNextEpisode: rawPreferences.autoNextEpisode !== false,
      hideSpoilers: rawPreferences.hideSpoilers !== false,
    },
  };
}

/** Firestore rules require 2-40 characters, so an e-mail prefix like "a" or a long name must be fixed up. */
function safeDisplayName(raw: string) {
  const name = raw.trim().slice(0, 40);
  return name.length >= 2 ? name : "Anime fan";
}

function defaultProfile(user: User) {
  return {
    displayName: safeDisplayName(user.displayName?.trim() || user.email?.split("@")[0] || ""),
    photoURL: user.photoURL || "",
    bio: "",
    createdAt: new Date(),
    preferences: DEFAULT_PREFERENCES,
  };
}

function clearProfileTimer() {
  if (profileTimer !== undefined && typeof window !== "undefined") {
    window.clearTimeout(profileTimer);
    profileTimer = undefined;
  }
}

function watchAccountProfile(user: User) {
  const generation = ++profileGeneration;
  clearProfileTimer();
  stopProfile?.();
  stopProfile = undefined;
  publish({ ...state, user, profile: null, profileLoading: true, error: null });

  profileTimer = window.setTimeout(() => {
    if (generation !== profileGeneration || state.user?.uid !== user.uid || !state.profileLoading) return;
    publish({
      ...state,
      profileLoading: false,
      error: "Account data did not respond. Check your internet connection and that Firestore is created and the rules are published in the Firebase project used for accounts (run the connection check below).",
    });
  }, PROFILE_LOAD_TIMEOUT_MS);

  // If the first answer is slow, still open the account with the default profile; the saved one replaces it when it arrives.
  window.setTimeout(() => {
    if (generation !== profileGeneration || state.user?.uid !== user.uid || !state.profileLoading) return;
    console.warn("[account] profile is slow to load; showing defaults until Firestore answers");
    publish({ ...state, profile: normalizeProfile(defaultProfile(user)), profileLoading: false, error: null });
  }, 4_000);

  void Promise.all([import("@/lib/firestore-lite"), getAccountDb()])
    .then(([fs, db]) => {
      if (generation !== profileGeneration || state.user?.uid !== user.uid) return;
      const profileRef = fs.doc(db, "users", user.uid);
      let createdProfile = false;
      stopProfile = fs.onSnapshot(
        profileRef,
        (snapshot) => {
          if (generation !== profileGeneration || state.user?.uid !== user.uid) return;
          if (!snapshot.exists()) {
            // First sign-in: open the account immediately with the default profile, then save it.
            // (A plain merge write, no transaction: transactions need an extra request type that can hang.)
            clearProfileTimer();
            publish({ ...state, profile: normalizeProfile(defaultProfile(user)), profileLoading: false, error: null });
            if (!createdProfile) {
              createdProfile = true;
              void fs.setDoc(profileRef, { ...defaultProfile(user), createdAt: fs.serverTimestamp() }, { merge: true })
                .catch((error: unknown) => {
                  if (generation !== profileGeneration) return;
                  publish({ ...state, profileLoading: false, error: describeFirebaseError(error) });
                });
            }
            return;
          }
          clearProfileTimer();
          publish({ ...state, profile: normalizeProfile(snapshot.data()), profileLoading: false, error: null });
        },
        (error) => {
          if (generation !== profileGeneration) return;
          clearProfileTimer();
          publish({ ...state, profileLoading: false, error: describeFirebaseError(error) });
        },
      );
    })
    .catch((error: unknown) => {
      if (generation !== profileGeneration) return;
      clearProfileTimer();
      publish({ ...state, profileLoading: false, error: describeFirebaseError(error) });
    });
}

function startObserver() {
  if (started || typeof window === "undefined") return;
  started = true;
  void Promise.all([import("firebase/auth"), getAccountAuthClient()])
    .then(([authModule, auth]) => {
      stopAuth = authModule.onAuthStateChanged(auth, (user) => {
        profileGeneration += 1;
        clearProfileTimer();
        stopProfile?.();
        stopProfile = undefined;
        resolveReady(user);
        publish({
          user,
          profile: null,
          authLoading: false,
          profileLoading: Boolean(user),
          error: null,
        });
        if (!user) return;
        watchAccountProfile(user);
      });
    })
    .catch((error: unknown) => {
      profileGeneration += 1;
      clearProfileTimer();
      resolveReady(null);
      publish({ ...state, authLoading: false, profileLoading: false, error: describeFirebaseError(error) });
    });
}

export function useAccount(): AccountState {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => EMPTY_STATE,
  );
  useEffect(startObserver, []);
  return current;
}

export function getAccountSnapshot() {
  startObserver();
  return state;
}

export function retryAccountProfile() {
  if (state.user && typeof window !== "undefined") watchAccountProfile(state.user);
}

export function whenAccountReady() {
  startObserver();
  return state.authLoading ? readyPromise : Promise.resolve(state.user);
}

function waitForProfile(uid: string) {
  if (state.user?.uid === uid && state.profile) return Promise.resolve(state.profile);
  return new Promise<AccountProfile>((resolve, reject) => {
    const check = () => {
      if (state.user?.uid !== uid) {
        listeners.delete(check);
        reject(new Error("Sign in again to update your account."));
      } else if (state.profile) {
        listeners.delete(check);
        resolve(state.profile);
      } else if (state.error) {
        listeners.delete(check);
        reject(new Error(state.error));
      }
    };
    listeners.add(check);
    check();
  });
}

export async function signInWithEmail(email: string, password: string) {
  const [{ signInWithEmailAndPassword }, auth] = await Promise.all([
    import("firebase/auth"),
    getAccountAuthClient(),
  ]);
  await signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function createAccount(email: string, password: string, displayName: string) {
  const [{ createUserWithEmailAndPassword, updateProfile }, auth] = await Promise.all([
    import("firebase/auth"),
    getAccountAuthClient(),
  ]);
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const name = safeDisplayName(displayName);
  await updateProfile(credential.user, { displayName: name });
  const fs = await import("@/lib/firestore-lite");
  const db = await getAccountDb();
  // The auth listener may be creating the profile at the same moment; merging only the name is safe either way.
  await fs.setDoc(fs.doc(db, "users", credential.user.uid), { displayName: name }, { merge: true });
}

export async function signInWithGoogle() {
  const [{ GoogleAuthProvider, signInWithPopup }, auth] = await Promise.all([
    import("firebase/auth"),
    getAccountAuthClient(),
  ]);
  await signInWithPopup(auth, new GoogleAuthProvider());
}

export async function signOutAccount() {
  const { signOut } = await import("firebase/auth");
  await signOut(await getAccountAuthClient());
}

export async function saveAccountProfile(patch: { displayName: string; bio: string; photoURL?: string }) {
  const [{ updateProfile }, fs, auth, db] = await Promise.all([
    import("firebase/auth"),
    import("@/lib/firestore-lite"),
    getAccountAuthClient(),
    getAccountDb(),
  ]);
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to update your profile.");
  await waitForProfile(user.uid);
  await updateProfile(user, { displayName: patch.displayName });
  await fs.setDoc(
    fs.doc(db, "users", user.uid),
    {
      displayName: patch.displayName.trim(),
      bio: patch.bio.trim(),
      ...(patch.photoURL !== undefined ? { photoURL: patch.photoURL } : {}),
    },
    { merge: true },
  );
  if (state.user?.uid === user.uid && state.profile) {
    publish({
      ...state,
      profile: {
        ...state.profile,
        displayName: patch.displayName.trim(),
        bio: patch.bio.trim(),
        ...(patch.photoURL !== undefined ? { photoURL: patch.photoURL } : {}),
      },
    });
  }
  try {
    const comments = await fs.getDocs(
      fs.query(fs.collection(db, "comments"), fs.where("uid", "==", user.uid)),
    );
    for (let offset = 0; offset < comments.docs.length; offset += 450) {
      const batch = fs.writeBatch(db);
      comments.docs.slice(offset, offset + 450).forEach((comment) => {
        batch.update(comment.ref, {
          authorName: patch.displayName.trim(),
          authorAvatar: patch.photoURL ?? state.profile?.photoURL ?? user.photoURL ?? "",
        });
      });
      await batch.commit();
    }
    return { commentsSynced: true };
  } catch {
    return { commentsSynced: false };
  }
}

export async function saveAccountPreferences(patch: Partial<AccountPreferences>) {
  const [{ doc, setDoc }, db, auth] = await Promise.all([
    import("@/lib/firestore-lite"),
    getAccountDb(),
    getAccountAuthClient(),
  ]);
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to save preferences.");
  const profile = await waitForProfile(user.uid);
  const current = profile.preferences;
  await setDoc(
    doc(db, "users", user.uid),
    { preferences: { ...current, ...patch } },
    { merge: true },
  );
  if (state.user?.uid === user.uid && state.profile) {
    publish({ ...state, profile: { ...state.profile, preferences: { ...current, ...patch } } });
  }
}

export function accountUser() {
  return state.user;
}

export const accountDocumentId = (key: string) => encodeURIComponent(key);
