import type { FirebaseApp } from "firebase/app";
import type { Auth } from "firebase/auth";
import type { Firestore } from "firebase/firestore";

/**
 * Public Firebase web config. These values identify the project; they are not
 * secrets. Access is controlled by Firebase Authentication + Firestore rules.
 */
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as
    string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as
    string | undefined,
};

// Accounts, comments and personal activity live in the account project when ALL of the
// VITE_ACCOUNT_FIREBASE_* basics are set. Otherwise they use the main (original) project, whose
// firestore.rules already contain the users/ and comments/ rules. The account code always runs in its
// own named Firebase app, so its sign-in session never mixes with the site's anonymous visitor sign-in.
const separateAccountConfig = {
  apiKey: import.meta.env.VITE_ACCOUNT_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_ACCOUNT_FIREBASE_AUTH_DOMAIN as
    string | undefined,
  projectId: import.meta.env.VITE_ACCOUNT_FIREBASE_PROJECT_ID as
    string | undefined,
  appId: import.meta.env.VITE_ACCOUNT_FIREBASE_APP_ID as string | undefined,
  storageBucket: import.meta.env.VITE_ACCOUNT_FIREBASE_STORAGE_BUCKET as
    string | undefined,
  messagingSenderId: import.meta.env.VITE_ACCOUNT_FIREBASE_MESSAGING_SENDER_ID as
    string | undefined,
  measurementId: import.meta.env.VITE_ACCOUNT_FIREBASE_MEASUREMENT_ID as
    string | undefined,
};
const hasSeparateAccountProject = Boolean(
  separateAccountConfig.apiKey?.trim() &&
    separateAccountConfig.authDomain?.trim() &&
    separateAccountConfig.projectId?.trim() &&
    separateAccountConfig.appId?.trim(),
);
/** True when accounts/comments use a different project from the catalog/admin project. */
export const accountUsesSeparateProject = hasSeparateAccountProject;
const accountConfig = hasSeparateAccountProject ? separateAccountConfig : config;

/** Local development only: talk to the Firebase emulators instead of the real project. */
const useEmulator = import.meta.env.VITE_FIREBASE_USE_EMULATOR === "true";
const useAccountEmulator = hasSeparateAccountProject
  ? import.meta.env.VITE_ACCOUNT_FIREBASE_USE_EMULATOR === "true"
  : useEmulator;

export const firebaseConfigured = Boolean(
  config.apiKey && config.authDomain && config.projectId && config.appId,
);
export const accountFirebaseConfigured = Boolean(
  accountConfig.apiKey &&
    accountConfig.authDomain &&
    accountConfig.projectId &&
    accountConfig.appId,
);

/** The Firebase web config the account/comment code is really using (for the connection check). */
export const effectiveAccountConfig = { projectId: accountConfig.projectId, apiKey: accountConfig.apiKey, authDomain: accountConfig.authDomain, appId: accountConfig.appId };

export class FirebaseUnavailableError extends Error {
  constructor(message = "Firebase isn't configured for this site yet.") {
    super(message);
    this.name = "FirebaseUnavailableError";
  }
}

let appPromise: Promise<FirebaseApp> | undefined;
let dbPromise: Promise<Firestore> | undefined;
let authPromise: Promise<Auth> | undefined;
let accountAppPromise: Promise<FirebaseApp> | undefined;
let accountDbPromise: Promise<Firestore> | undefined;
let accountAuthPromise: Promise<Auth> | undefined;

/** Firebase is only started in the browser, and only loaded when a page needs it. */
function getApp(): Promise<FirebaseApp> {
  if (typeof window === "undefined")
    return Promise.reject(
      new FirebaseUnavailableError("Firebase runs in the browser only."),
    );
  if (!firebaseConfigured)
    return Promise.reject(new FirebaseUnavailableError());
  appPromise ??= import("firebase/app").then(({ initializeApp, getApps }) => {
    const existing = getApps().find((app) => app.name === "[DEFAULT]");
    return existing ?? initializeApp(config);
  });
  return appPromise;
}

function getAccountApp(): Promise<FirebaseApp> {
  if (typeof window === "undefined")
    return Promise.reject(
      new FirebaseUnavailableError("Account Firebase runs in the browser only."),
    );
  if (!accountFirebaseConfigured)
    return Promise.reject(
      new FirebaseUnavailableError(
        "Firebase isn't configured. Add the VITE_FIREBASE_* web config (or the VITE_ACCOUNT_FIREBASE_* config for a separate account project).",
      ),
    );
  accountAppPromise ??= import("firebase/app").then(({ initializeApp, getApps }) => {
    const existing = getApps().find((app) => app.name === "tyshi-account");
    return existing ?? initializeApp(accountConfig, "tyshi-account");
  });
  return accountAppPromise;
}

export function getDb(): Promise<Firestore> {
  dbPromise ??= getApp().then(async (app) => {
    const {
      getFirestore,
      initializeFirestore,
      persistentLocalCache,
      persistentMultipleTabManager,
      connectFirestoreEmulator,
    } = await import("firebase/firestore");
    let db: Firestore;
    try {
      // Keep a copy of what was read on this device (IndexedDB). The next visit shows the library from the device and
      // only downloads what changed, instead of downloading every title again. Reads and writes behave as before.
      db = useEmulator
        ? getFirestore(app)
        : initializeFirestore(app, {
            localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
          });
    } catch {
      // No IndexedDB (private mode, an old browser) or already started: the normal in-memory database.
      db = getFirestore(app);
    }
    if (useEmulator) connectFirestoreEmulator(db, "127.0.0.1", 8080);
    return db;
  });
  dbPromise.catch(() => {
    dbPromise = undefined;
  });
  return dbPromise;
}

export function getAuthClient(): Promise<Auth> {
  authPromise ??= getApp().then(async (app) => {
    const { getAuth, connectAuthEmulator } = await import("firebase/auth");
    const auth = getAuth(app);
    if (useEmulator)
      connectAuthEmulator(auth, "http://127.0.0.1:9099", {
        disableWarnings: true,
      });
    return auth;
  });
  authPromise.catch(() => {
    authPromise = undefined;
  });
  return authPromise;
}

export function getAccountDb(): Promise<Firestore> {
  accountDbPromise ??= getAccountApp().then(async (app) => {
    const { getFirestore, connectFirestoreEmulator } =
      await import("firebase/firestore");
    // Same transport as the main project's Firestore (known to work in this browser/network).
    // Forced long-polling used to be set here and made the profile/comment listeners hang.
    const db: Firestore = getFirestore(app);
    if (useAccountEmulator)
      connectFirestoreEmulator(db, "127.0.0.1", 8080);
    return db;
  });
  accountDbPromise.catch(() => {
    accountDbPromise = undefined;
  });
  return accountDbPromise;
}

export function getAccountAuthClient(): Promise<Auth> {
  accountAuthPromise ??= getAccountApp().then(async (app) => {
    const { getAuth, connectAuthEmulator } = await import("firebase/auth");
    const auth = getAuth(app);
    if (useAccountEmulator)
      connectAuthEmulator(auth, "http://127.0.0.1:9099", {
        disableWarnings: true,
      });
    return auth;
  });
  accountAuthPromise.catch(() => {
    accountAuthPromise = undefined;
  });
  return accountAuthPromise;
}

/** Turns Firebase error codes into short, readable messages. */
export function describeFirebaseError(error: unknown): string {
  if (error instanceof FirebaseUnavailableError) return error.message;
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  switch (code) {
    case "permission-denied":
      return "Firestore refused this change. Check that the rules for the connected Firebase project are published and allow this action.";
    case "unavailable":
      return "Couldn't reach the database. Check your internet connection and try again.";
    case "resource-exhausted":
      return "The Firebase daily quota has been reached. Try again later.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
    case "auth/invalid-email":
      return "Email or password is incorrect.";
    case "auth/email-already-in-use":
      return "An account already uses this email. Sign in instead or choose another email.";
    case "auth/weak-password":
      return "Choose a stronger password with at least 6 characters.";
    case "auth/popup-blocked":
      return "Your browser blocked the Google sign-in window. Allow popups for this site and try again.";
    case "auth/popup-closed-by-user":
      return "Google sign-in was closed before it finished.";
    case "auth/unauthorized-domain":
      return "This website domain isn't allowed in your Firebase Authentication settings.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "Email/password sign-in isn't enabled in Firebase Authentication.";
  }
  return error instanceof Error && error.message
    ? error.message
    : "Something went wrong.";
}
