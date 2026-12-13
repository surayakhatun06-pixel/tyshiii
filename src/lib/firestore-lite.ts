/**
 * A small Firestore client for accounts, comments, watchlist and history.
 *
 * It talks to Firestore's plain HTTPS (REST) API instead of the SDK's long-lived streaming
 * connection, which some browsers/networks/extensions leave hanging forever. It exposes the same
 * function names the account code already used (doc, collection, query, where, limit, getDoc,
 * getDocs, setDoc, addDoc, deleteDoc, writeBatch, onSnapshot, serverTimestamp), so those files only
 * had to change their import. "onSnapshot" here re-reads every few seconds and right after any write
 * made from this page, instead of holding a live stream open.
 */
import { effectiveAccountConfig, getAccountAuthClient } from "@/lib/firebase";

export type LiteDb = { readonly kind: "db" };
export type DocRef = { readonly kind: "doc"; readonly path: string; readonly id: string };
export type CollectionRef = { readonly kind: "collection"; readonly path: string };
type Constraint =
  | { readonly type: "where"; readonly field: string; readonly value: unknown }
  | { readonly type: "limit"; readonly count: number };
export type QueryRef = {
  readonly kind: "query";
  readonly path: string;
  readonly filters: ReadonlyArray<{ field: string; value: unknown }>;
  readonly limitTo: number | null;
};
type Target = DocRef | CollectionRef | QueryRef;

export type DocSnap = { id: string; ref: DocRef; exists: () => boolean; data: () => Record<string, unknown> };
export type QuerySnap = { docs: DocSnap[]; size: number; empty: boolean };

export class FirestoreRestError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "FirestoreRestError";
    this.code = code;
    this.status = status;
  }
}

const SERVER_TIMESTAMP = { __serverTimestamp: true } as const;
const DB: LiteDb = { kind: "db" };
const REQUEST_TIMEOUT_MS = 15_000;
const POLL_MS = 25_000;

export function getAccountDb(): Promise<LiteDb> {
  return Promise.resolve(DB);
}

export function serverTimestamp() {
  return SERVER_TIMESTAMP;
}

export function doc(_db: LiteDb, ...segments: string[]): DocRef {
  const path = segments.join("/");
  return { kind: "doc", path, id: path.slice(path.lastIndexOf("/") + 1) };
}

export function collection(_db: LiteDb, ...segments: string[]): CollectionRef {
  return { kind: "collection", path: segments.join("/") };
}

export function where(field: string, _op: "==", value: unknown): Constraint {
  return { type: "where", field, value };
}

export function limit(count: number): Constraint {
  return { type: "limit", count };
}

export function query(source: CollectionRef, ...constraints: Constraint[]): QueryRef {
  return {
    kind: "query",
    path: source.path,
    filters: constraints.flatMap((item) => (item.type === "where" ? [{ field: item.field, value: item.value }] : [])),
    limitTo: constraints.reduce<number | null>((value, item) => (item.type === "limit" ? item.count : value), null),
  };
}

/* ---------- value conversion ---------- */

class LiteTimestamp {
  // Arrow functions on purpose: callers may take "toMillis" out of the object and call it on its own.
  readonly toMillis: () => number;
  readonly toDate: () => Date;
  constructor(iso: string) {
    const ms = Date.parse(iso);
    this.toMillis = () => ms;
    this.toDate = () => new Date(ms);
  }
}

type FsValue = Record<string, unknown>;

function encodeValue(value: unknown): FsValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === "string") return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === "object") return { mapValue: { fields: encodeFields(value as Record<string, unknown>).fields } };
  return { nullValue: null };
}

function encodeFields(data: Record<string, unknown>) {
  const fields: Record<string, FsValue> = {};
  const transforms: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (value === SERVER_TIMESTAMP) {
      transforms.push(key);
      continue;
    }
    fields[key] = encodeValue(value);
  }
  return { fields, transforms };
}

function decodeValue(value: FsValue | undefined): unknown {
  if (!value) return null;
  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return Number(value.doubleValue);
  if ("booleanValue" in value) return value.booleanValue;
  if ("timestampValue" in value) return new LiteTimestamp(String(value.timestampValue));
  if ("arrayValue" in value) {
    const values = (value.arrayValue as { values?: FsValue[] }).values ?? [];
    return values.map(decodeValue);
  }
  if ("mapValue" in value) return decodeFields((value.mapValue as { fields?: Record<string, FsValue> }).fields);
  return null;
}

function decodeFields(fields: Record<string, FsValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields ?? {})) out[key] = decodeValue(value);
  return out;
}

/* ---------- HTTP ---------- */

function base() {
  return `https://firestore.googleapis.com/v1/projects/${effectiveAccountConfig.projectId}/databases/(default)/documents`;
}

function docName(path: string) {
  return `projects/${effectiveAccountConfig.projectId}/databases/(default)/documents/${path}`;
}

function keyParam(first = true) {
  return `${first ? "?" : "&"}key=${encodeURIComponent(effectiveAccountConfig.apiKey ?? "")}`;
}

async function authHeader(): Promise<Record<string, string>> {
  try {
    const auth = await getAccountAuthClient();
    const user = auth.currentUser;
    if (!user) return {};
    const token = await Promise.race([
      user.getIdToken(),
      new Promise<string | undefined>((resolve) => window.setTimeout(() => resolve(undefined), 8_000)),
    ]);
    return token ? { authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function toCode(status: number, apiStatus: unknown) {
  if (typeof apiStatus === "string" && apiStatus) return apiStatus.toLowerCase().replace(/_/g, "-");
  if (status === 401) return "unauthenticated";
  if (status === 403) return "permission-denied";
  if (status === 404) return "not-found";
  if (status === 429) return "resource-exhausted";
  return "unavailable";
}

async function call(method: "GET" | "POST", url: string, body?: unknown, allowMissing = false): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { ...(await authHeader()) };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await response.json().catch(() => null);
    if (!response.ok && !(allowMissing && response.status === 404)) {
      const detail = (Array.isArray(json) ? json[0] : json) as { error?: { message?: string; status?: string } } | null;
      throw new FirestoreRestError(
        toCode(response.status, detail?.error?.status),
        response.status,
        detail?.error?.message ?? `Firestore answered ${response.status}`,
      );
    }
    return { status: response.status, json };
  } catch (error) {
    if (error instanceof FirestoreRestError) throw error;
    throw new FirestoreRestError("unavailable", 0, "Couldn't reach the database.");
  } finally {
    window.clearTimeout(timer);
  }
}

type RawDoc = { name: string; fields?: Record<string, FsValue> };

function makeSnap(raw: RawDoc): DocSnap {
  const path = raw.name.split("/documents/")[1] ?? "";
  const ref = doc(DB, path);
  return { id: ref.id, ref, exists: () => true, data: () => decodeFields(raw.fields) };
}

function missingSnap(ref: DocRef): DocSnap {
  return { id: ref.id, ref, exists: () => false, data: () => ({}) };
}

/* ---------- reads ---------- */

export async function getDoc(ref: DocRef): Promise<DocSnap> {
  const { status, json } = await call("GET", `${base()}/${ref.path}${keyParam()}`, undefined, true);
  if (status === 404 || !json) return missingSnap(ref);
  return makeSnap(json as RawDoc);
}

function buildStructuredQuery(target: QueryRef | CollectionRef) {
  const parts = target.path.split("/");
  const collectionId = parts[parts.length - 1];
  const parent = parts.slice(0, -1).join("/");
  const filters = target.kind === "query" ? target.filters : [];
  const where =
    filters.length === 0
      ? undefined
      : filters.length === 1
        ? { fieldFilter: { field: { fieldPath: filters[0].field }, op: "EQUAL", value: encodeValue(filters[0].value) } }
        : {
            compositeFilter: {
              op: "AND",
              filters: filters.map((item) => ({
                fieldFilter: { field: { fieldPath: item.field }, op: "EQUAL", value: encodeValue(item.value) },
              })),
            },
          };
  const limitTo = target.kind === "query" ? target.limitTo : null;
  return {
    url: `${base()}${parent ? `/${parent}` : ""}:runQuery${keyParam()}`,
    body: {
      structuredQuery: {
        from: [{ collectionId }],
        ...(where ? { where } : {}),
        ...(limitTo ? { limit: limitTo } : {}),
      },
    },
  };
}

export async function getDocs(target: QueryRef | CollectionRef): Promise<QuerySnap> {
  const docs: DocSnap[] = [];
  if (target.kind === "collection") {
    let pageToken = "";
    for (let page = 0; page < 8; page += 1) {
      const { json } = await call("GET", `${base()}/${target.path}?pageSize=300${pageToken}${keyParam(false)}`);
      const body = (json ?? {}) as { documents?: RawDoc[]; nextPageToken?: string };
      (body.documents ?? []).forEach((raw) => docs.push(makeSnap(raw)));
      if (!body.nextPageToken) break;
      pageToken = `&pageToken=${encodeURIComponent(body.nextPageToken)}`;
    }
  } else {
    const built = buildStructuredQuery(target);
    const { json } = await call("POST", built.url, built.body);
    (Array.isArray(json) ? (json as Array<{ document?: RawDoc }>) : []).forEach((row) => {
      if (row.document) docs.push(makeSnap(row.document));
    });
  }
  return { docs, size: docs.length, empty: docs.length === 0 };
}

/* ---------- writes ---------- */

type WriteOp =
  | { kind: "set"; path: string; data: Record<string, unknown>; merge: boolean; mustBeNew?: boolean; mustExist?: boolean }
  | { kind: "delete"; path: string };

const writeListeners = new Set<(path: string) => void>();

function notifyWrite(path: string) {
  writeListeners.forEach((listener) => listener(path));
}

function fieldPathOf(key: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : `\`${key.replace(/`/g, "\\`")}\``;
}

async function commit(ops: WriteOp[]) {
  const writes = ops.map((op) => {
    if (op.kind === "delete") return { delete: docName(op.path) };
    const { fields, transforms } = encodeFields(op.data);
    return {
      update: { name: docName(op.path), fields },
      ...(op.merge ? { updateMask: { fieldPaths: Object.keys(fields).map(fieldPathOf) } } : {}),
      ...(transforms.length
        ? { updateTransforms: transforms.map((key) => ({ fieldPath: fieldPathOf(key), setToServerValue: "REQUEST_TIME" })) }
        : {}),
      ...(op.mustBeNew ? { currentDocument: { exists: false } } : {}),
      ...(op.mustExist ? { currentDocument: { exists: true } } : {}),
    };
  });
  await call("POST", `${base()}:commit${keyParam()}`, { writes });
  ops.forEach((op) => notifyWrite(op.path));
}

export async function setDoc(ref: DocRef, data: Record<string, unknown>, options?: { merge?: boolean }) {
  await commit([{ kind: "set", path: ref.path, data, merge: Boolean(options?.merge) }]);
}

function newId() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

export async function addDoc(target: CollectionRef, data: Record<string, unknown>) {
  const ref = doc(DB, target.path, newId());
  await commit([{ kind: "set", path: ref.path, data, merge: false, mustBeNew: true }]);
  return ref;
}

export async function deleteDoc(ref: DocRef) {
  await commit([{ kind: "delete", path: ref.path }]);
}

export function writeBatch(_db: LiteDb) {
  const ops: WriteOp[] = [];
  return {
    delete(ref: DocRef) {
      ops.push({ kind: "delete", path: ref.path });
    },
    set(ref: DocRef, data: Record<string, unknown>, options?: { merge?: boolean }) {
      ops.push({ kind: "set", path: ref.path, data, merge: Boolean(options?.merge) });
    },
    update(ref: DocRef, data: Record<string, unknown>) {
      ops.push({ kind: "set", path: ref.path, data, merge: true, mustExist: true });
    },
    async commit() {
      for (let offset = 0; offset < ops.length; offset += 400) await commit(ops.slice(offset, offset + 400));
    },
  };
}

/* ---------- "live" reads ---------- */

type Subscriber = {
  next: (snapshot: never) => void;
  error?: (error: unknown) => void;
};

type SharedWatch = {
  target: Target;
  subscribers: Set<Subscriber>;
  last: DocSnap | QuerySnap | null;
  running: boolean;
  again: boolean;
  timers: { interval: number; debounce?: number };
  stop: () => void;
};

// Many components ask for the same list at once (every poster card asks for the watchlist). They all share ONE
// request and one refresh loop per list; late subscribers get the last answer immediately.
const watches = new Map<string, SharedWatch>();

function watchKey(target: Target) {
  return target.kind === "query"
    ? JSON.stringify([target.path, target.filters, target.limitTo])
    : JSON.stringify([target.kind, target.path]);
}

function startWatch(key: string, target: Target): SharedWatch {
  const watch: SharedWatch = {
    target,
    subscribers: new Set(),
    last: null,
    running: false,
    again: false,
    timers: { interval: 0 },
    stop: () => {},
  };

  const run = async () => {
    if (!watches.has(key)) return;
    if (watch.running) {
      watch.again = true;
      return;
    }
    watch.running = true;
    try {
      const snapshot = target.kind === "doc" ? await getDoc(target) : await getDocs(target);
      if (watches.get(key) === watch) {
        watch.last = snapshot;
        watch.subscribers.forEach((subscriber) => (subscriber.next as (value: DocSnap | QuerySnap) => void)(snapshot));
      }
    } catch (failure) {
      // Only report a failure while nothing has loaded yet; later refresh hiccups keep the last good list.
      if (watches.get(key) === watch && !watch.last) watch.subscribers.forEach((subscriber) => subscriber.error?.(failure));
    } finally {
      watch.running = false;
      if (watch.again && watches.get(key) === watch) {
        watch.again = false;
        void run();
      }
    }
  };

  const onVisible = () => {
    if (document.visibilityState === "visible") void run();
  };
  const onWrite = (path: string) => {
    const touches = target.kind === "doc" ? path === target.path : path.startsWith(`${target.path}/`);
    if (!touches) return;
    window.clearTimeout(watch.timers.debounce);
    watch.timers.debounce = window.setTimeout(() => void run(), 150);
  };

  watch.timers.interval = window.setInterval(() => {
    if (document.visibilityState === "visible") void run();
  }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  writeListeners.add(onWrite);
  watch.stop = () => {
    window.clearInterval(watch.timers.interval);
    window.clearTimeout(watch.timers.debounce);
    document.removeEventListener("visibilitychange", onVisible);
    writeListeners.delete(onWrite);
  };
  watches.set(key, watch);
  void run();
  return watch;
}

export function onSnapshot(
  target: DocRef,
  next: (snapshot: DocSnap) => void,
  error?: (error: unknown) => void,
): () => void;
export function onSnapshot(
  target: QueryRef | CollectionRef,
  next: (snapshot: QuerySnap) => void,
  error?: (error: unknown) => void,
): () => void;
export function onSnapshot(
  target: Target,
  next: (snapshot: never) => void,
  error?: (error: unknown) => void,
): () => void {
  const key = watchKey(target);
  const watch = watches.get(key) ?? startWatch(key, target);
  const subscriber: Subscriber = { next, error };
  watch.subscribers.add(subscriber);
  const last = watch.last;
  if (last) {
    queueMicrotask(() => {
      if (watch.subscribers.has(subscriber)) (next as (value: DocSnap | QuerySnap) => void)(last);
    });
  }
  return () => {
    watch.subscribers.delete(subscriber);
    if (watch.subscribers.size === 0 && watches.get(key) === watch) {
      watch.stop();
      watches.delete(key);
    }
  };
}
