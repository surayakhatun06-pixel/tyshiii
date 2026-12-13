import { getAccountSnapshot } from "@/lib/account";
import { getAccountAuthClient } from "@/lib/firebase";
import { getAccountDb, type QuerySnap } from "@/lib/firestore-lite";

export type CommentScope = "anime" | "episode";

export type CommentRecord = {
  id: string;
  animeId: string;
  scope: CommentScope;
  episodeId: string;
  episode: number | null;
  uid: string;
  parentId: string | null;
  authorName: string;
  authorAvatar: string;
  text: string;
  spoiler: boolean;
  createdAt: number;
};

function millis(value: unknown) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toMillis" in value) {
    const stamp = value as { toMillis?: () => number };
    if (typeof stamp.toMillis === "function") return stamp.toMillis();
  }
  return 0;
}

/** One key per discussion: anime id + episode id (or "anime" for the whole-title thread). */
export function commentThreadId(animeId: number | string, scope: CommentScope, episodeId?: string) {
  return `${animeId}::${scope === "episode" ? (episodeId ?? "") : "anime"}`;
}

// Comments this visitor just posted. They are shown at once and dropped when the server list contains them.
const localComments = new Map<string, CommentRecord & { threadId: string }>();
const localBus = new Set<() => void>();
const pingLocal = () => localBus.forEach((fn) => fn());

export function normalizeComment(id: string, raw: unknown): CommentRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.animeId !== "string" ||
    (value.scope !== "anime" && value.scope !== "episode") ||
    typeof value.uid !== "string" ||
    typeof value.text !== "string"
  ) return null;
  return {
    id,
    animeId: value.animeId,
    scope: value.scope,
    episodeId: typeof value.episodeId === "string" ? value.episodeId : "",
    episode: typeof value.episode === "number" ? value.episode : null,
    uid: value.uid,
    parentId: typeof value.parentId === "string" && value.parentId ? value.parentId : null,
    authorName: typeof value.authorName === "string" ? value.authorName : "Anime fan",
    authorAvatar: typeof value.authorAvatar === "string" ? value.authorAvatar : "",
    text: value.text,
    spoiler: value.spoiler === true,
    createdAt: millis(value.createdAt),
  };
}

export async function createComment(input: {
  animeId: number | string;
  scope: CommentScope;
  episodeId?: string;
  episode?: number | null;
  parentId?: string | null;
  text: string;
  spoiler: boolean;
}) {
  const profile = getAccountSnapshot().profile;
  const [{ addDoc, collection, getDoc, serverTimestamp }, db, auth] = await Promise.all([
    import("@/lib/firestore-lite"),
    getAccountDb(),
    getAccountAuthClient(),
  ]);
  const user = auth.currentUser;
  if (!user || !profile) throw new Error("Sign in and finish loading your profile to comment.");
  const text = input.text.trim();
  if (!text || text.length > 1000) throw new Error("Comments must be between 1 and 1,000 characters.");
  if (input.scope === "episode" && !input.episodeId) throw new Error("This episode doesn't have a comment thread yet.");
  const threadId = commentThreadId(input.animeId, input.scope, input.episodeId);
  const fields = {
    animeId: String(input.animeId),
    scope: input.scope,
    episodeId: input.scope === "episode" ? (input.episodeId ?? "") : "",
    episode: input.scope === "episode" ? (input.episode ?? null) : null,
    threadId,
    parentId: input.parentId ?? null,
    uid: user.uid,
    authorName: profile.displayName,
    authorAvatar: profile.photoURL,
    text,
    spoiler: input.spoiler,
  };
  const ref = await addDoc(collection(db, "comments"), { ...fields, createdAt: serverTimestamp() });
  // Make sure the database really kept it (a silent failure must never look like success).
  const saved = await getDoc(ref);
  if (!saved.exists()) {
    throw new Error("The comment was sent but the database did not keep it. Check the comments-and-accounts project and its published rules.");
  }
  const record = normalizeComment(ref.id, { ...saved.data() });
  if (record) {
    localComments.set(ref.id, { ...record, threadId });
    pingLocal();
  }
}

export async function deleteComment(id: string) {
  const [{ deleteDoc, doc }, db, auth] = await Promise.all([
    import("@/lib/firestore-lite"),
    getAccountDb(),
    getAccountAuthClient(),
  ]);
  if (!auth.currentUser) throw new Error("Sign in to manage your comments.");
  await deleteDoc(doc(db, "comments", id));
  localComments.delete(id);
  pingLocal();
}

export async function watchAnimeComments(
  animeId: number | string,
  scope: CommentScope,
  episodeId: string | undefined,
  listener: (items: CommentRecord[]) => void,
  onError: (error?: unknown) => void,
) {
  const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  let active = true;
  const thread = commentThreadId(animeId, scope, episodeId);
  let fromServer: CommentRecord[] = [];
  const emit = () => {
    if (!active) return;
    const known = new Set(fromServer.map((item) => item.id));
    const echoes: CommentRecord[] = [];
    localComments.forEach((item, id) => {
      if (known.has(id)) localComments.delete(id);
      else if (item.threadId === thread) echoes.push(item);
    });
    listener([...fromServer, ...echoes].sort((a, b) => b.createdAt - a.createdAt));
  };
  const publishSnapshot = (snapshot: QuerySnap) => {
    fromServer = snapshot.docs
      .map((item) => normalizeComment(item.id, item.data()))
      .filter((item): item is CommentRecord => item !== null)
      .filter((item) => item.scope === scope && item.episodeId === (scope === "episode" ? (episodeId ?? "") : ""));
    emit();
  };
  localBus.add(emit);
  const stop = fs.onSnapshot(
    fs.query(fs.collection(db, "comments"), fs.where("threadId", "==", thread), fs.limit(500)),
    publishSnapshot,
    (error) => {
      if (active) onError(error);
    },
  );
  return () => {
    active = false;
    localBus.delete(emit);
    stop();
  };
}

export async function watchUserComments(
  uid: string,
  listener: (items: CommentRecord[]) => void,
  onError: () => void,
) {
  const [fs, db] = await Promise.all([import("@/lib/firestore-lite"), getAccountDb()]);
  return fs.onSnapshot(
    fs.query(
      fs.collection(db, "comments"),
      fs.where("uid", "==", uid),
      fs.limit(500),
    ),
    (snapshot) => {
      listener(
        snapshot.docs
          .map((item) => normalizeComment(item.id, item.data()))
          .filter((item): item is CommentRecord => item !== null)
          .sort((a, b) => b.createdAt - a.createdAt),
      );
    },
    onError,
  );
}
