import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { CornerDownRight, Loader2, MessageCircle, Send, ShieldAlert, Trash2, UserRound, X } from "lucide-react";
import { toast } from "sonner";

import { retryAccountProfile, useAccount } from "@/lib/account";
import { ConnectionCheck } from "@/components/connection-check";
import { openAccount } from "@/lib/account-events";
import { createComment, deleteComment, watchAnimeComments, type CommentRecord, type CommentScope } from "@/lib/comments";
import { describeFirebaseError } from "@/lib/firebase";
import { useFeature } from "@/lib/site-features";
import { cn } from "@/lib/utils";

export function CommentSection({
  animeId,
  scope,
  episodeId,
  episode,
}: {
  animeId: number | string;
  scope: CommentScope;
  episodeId?: string;
  episode?: number | null;
}) {
  const enabled = useFeature("comments");
  const account = useAccount();
  const [profileWaitExpired, setProfileWaitExpired] = useState(false);
  const [items, setItems] = useState<CommentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadErrorMessage, setLoadErrorMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [text, setText] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState("");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!account.user || !account.profileLoading) {
      setProfileWaitExpired(false);
      return;
    }
    const timer = window.setTimeout(() => setProfileWaitExpired(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [account.profileLoading, account.user?.uid]);

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      setLoading(false);
      return;
    }
    let active = true;
    let stop: (() => void) | undefined;
    const loadTimer = window.setTimeout(() => {
      if (!active) return;
      setLoading(false);
      setLoadError(true);
      setLoadErrorMessage(
        "The comment database did not answer in time. Check your connection or browser privacy/VPN extensions, then try again.",
      );
    }, 20_000);
    setLoading(true);
    setLoadError(false);
    setLoadErrorMessage("");
    void watchAnimeComments(
      animeId,
      scope,
      episodeId,
      (next) => {
        if (!active) return;
        window.clearTimeout(loadTimer);
        setItems(next.filter((item) =>
          item.scope === scope &&
          (scope === "anime" || item.episodeId === (episodeId ?? "")),
        ));
        setLoading(false);
      },
      (error) => {
        if (!active) return;
        window.clearTimeout(loadTimer);
        setLoading(false);
        setLoadError(true);
        setLoadErrorMessage(firebaseErrorMessage(error));
      },
    )
      .then((unsubscribe) => {
        if (active) stop = unsubscribe;
        else unsubscribe();
      })
      .catch((error: unknown) => {
        if (active) {
          window.clearTimeout(loadTimer);
          setLoading(false);
          setLoadError(true);
          setLoadErrorMessage(firebaseErrorMessage(error));
        }
      });
    return () => {
      active = false;
      window.clearTimeout(loadTimer);
      stop?.();
    };
  }, [animeId, enabled, episodeId, reload, scope]);

  const hideSpoilers = account.profile?.preferences.hideSpoilers ?? true;
  const thread = useMemo(() => {
    const ids = new Set(items.map((item) => item.id));
    const children = new Map<string, CommentRecord[]>();
    const roots: CommentRecord[] = [];
    const orphans: CommentRecord[] = [];
    for (const item of items) {
      if (!item.parentId) roots.push(item);
      else if (!ids.has(item.parentId)) orphans.push(item);
      else {
        const list = children.get(item.parentId) ?? [];
        list.push(item);
        children.set(item.parentId, list);
      }
    }
    for (const list of children.values()) list.sort((x, y) => x.createdAt - y.createdAt);
    return { roots, children, orphans };
  }, [items]);

  if (!enabled) return null;

  function enterToPost(event: KeyboardEvent<HTMLTextAreaElement>, value: string, parentId: string | null) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (value.trim() && !posting) void publish(value, parentId);
  }

  async function publish(value: string, parentId: string | null) {
    if (!account.user) return;
    setPostError("");
    setPosting(true);
    try {
      await createComment({ animeId, scope, episodeId, episode, parentId, text: value, spoiler: parentId ? false : spoiler });
      if (parentId) {
        setReplyText("");
        setReplyToId(null);
      } else {
        setText("");
        setSpoiler(false);
      }
      toast.success(parentId ? "Reply added." : "Comment added.");
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      const message = code === "permission-denied"
        ? "Firebase rejected this action. Publish the latest firestore.account.rules in the comments-and-accounts project, then try again."
        : error instanceof Error ? describeFirebaseError(error) : "Couldn't add your comment.";
      setPostError(message);
      toast.error(message);
    } finally {
      setPosting(false);
    }
  }

  async function submitTopLevel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await publish(text, null);
  }

  async function submitReply(event: FormEvent<HTMLFormElement>, parentId: string) {
    event.preventDefault();
    await publish(replyText, parentId);
  }

  async function remove(item: CommentRecord) {
    try {
      await deleteComment(item.id);
      toast.success("Comment deleted.");
    } catch (error) {
      toast.error(error instanceof Error ? describeFirebaseError(error) : "Couldn't delete this comment.");
    }
  }

  // One comment, its reply box (when open) and its replies. Replies can be replied to again; each reply says who it answers.
  const renderNode = (item: CommentRecord, depth: number, parentName: string | null): ReactNode => {
    const kids = thread.children.get(item.id) ?? [];
    return (
      <div key={item.id}>
        {depth > 0 && parentName && (
          <p className="mb-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
            <CornerDownRight aria-hidden="true" className="size-3.5 shrink-0 text-primary/80" />
            Replying to <span className="font-semibold text-foreground/80">{parentName}</span>
          </p>
        )}
        <CommentCard
          item={item}
          viewerUid={account.user?.uid}
          hideSpoilers={hideSpoilers}
          revealed={Boolean(revealed[item.id])}
          onReveal={() => setRevealed((current) => ({ ...current, [item.id]: true }))}
          onDelete={() => void remove(item)}
          onReply={() => {
            if (!account.user) {
              openAccount("profile");
              return;
            }
            setReplyToId(item.id);
            setReplyText("");
          }}
        />
        {replyToId === item.id && account.user && (
          <form onSubmit={(event) => void submitReply(event, item.id)} className="mt-2 flex items-start gap-2.5 pl-1">
            <CommentAvatar photo={account.profile?.photoURL || account.user.photoURL} name={account.profile?.displayName || account.user.displayName} small />
            <div className="min-w-0 flex-1">
              <label htmlFor={`reply-${item.id}`} className="sr-only">Reply to {item.authorName}</label>
              <textarea id={`reply-${item.id}`} rows={1} value={replyText} onChange={(event) => setReplyText(event.target.value.slice(0, 1000))} onKeyDown={(event) => enterToPost(event, replyText, item.id)} maxLength={1000} autoFocus placeholder={`Reply to ${item.authorName}…`} disabled={posting} className="min-h-10 w-full resize-y rounded-xl border border-border bg-background/60 px-3 py-2 text-sm outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:bg-background focus:ring-2 focus:ring-primary/30 disabled:opacity-60" />
              <div className="flex items-center justify-between gap-2 pt-2">
                <span className="text-[10px] text-muted-foreground">Enter to reply · Shift+Enter for a new line</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => { setReplyToId(null); setReplyText(""); }} aria-label="Cancel reply" className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><X className="size-4" /></button>
                  <button type="submit" disabled={!replyText.trim() || posting} className="min-h-9 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">Reply</button>
                </div>
              </div>
            </div>
          </form>
        )}
        {kids.length > 0 && (
          <div className={cn("mt-3 space-y-4", depth < 3 && "ml-4 border-l border-border/70 pl-3 sm:ml-5 sm:pl-4")}>
            {kids.map((kid) => renderNode(kid, depth + 1, item.authorName))}
          </div>
        )}
      </div>
    );
  };

  const heading = scope === "episode" && episode !== null && episode !== undefined ? `Episode ${episode} comments` : "Comments";
  const commentLabel = items.length === 1 ? "1 comment" : `${items.length} comments`;

  return (
    <section className="mt-5 overflow-hidden rounded-2xl border border-border/70 bg-surface/45 shadow-sm" aria-label={heading}>
      <header className="flex items-center gap-3 border-b border-border/60 px-4 py-3.5 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary"><MessageCircle className="size-4" /></span>
        <span className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{heading}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{loading ? "Loading comments…" : commentLabel}</p>
        </span>
      </header>

      <div className="px-4 py-4 sm:px-5 sm:py-5">
        {account.user ? account.profileLoading && !profileWaitExpired ? (
          <div role="status" aria-busy="true" className="mb-5 flex min-h-12 items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading your account…</div>
        ) : account.error || profileWaitExpired ? (
          <div role="alert" className="mb-5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            <p>{account.error || "Your profile is taking too long to load. Check the account Firestore connection and published rules, then retry."}</p>
            <button type="button" onClick={retryAccountProfile} className="mt-2 min-h-9 rounded-full border border-destructive/30 px-3 text-xs font-semibold hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Retry account connection</button>
          </div>
        ) : (
          <form onSubmit={(event) => void submitTopLevel(event)} className="mb-5 flex items-start gap-3">
            <CommentAvatar photo={account.profile?.photoURL || account.user.photoURL} name={account.profile?.displayName || account.user.displayName} />
            <div className="min-w-0 flex-1">
              <label htmlFor={`comment-${scope}-${animeId}-${episodeId ?? "anime"}`} className="sr-only">Add a comment</label>
              <textarea
                id={`comment-${scope}-${animeId}-${episodeId ?? "anime"}`}
                value={text}
                onChange={(event) => setText(event.target.value.slice(0, 1000))}
                onKeyDown={(event) => enterToPost(event, text, null)}
                maxLength={1000}
                rows={2}
                placeholder="Add a comment…"
                disabled={posting}
                className="min-h-[3.25rem] w-full resize-y rounded-xl border border-border bg-background/60 px-3.5 py-2.5 text-sm leading-relaxed text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:bg-background focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={spoiler} onChange={(event) => setSpoiler(event.target.checked)} className="size-4 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" />
                  Spoiler
                </label>
                <div className="ml-auto flex items-center gap-3">
                  <span className="text-[11px] tabular-nums text-muted-foreground">{text.length}/1000 · Shift+Enter for a new line</span>
                  <button type="submit" disabled={!text.trim() || posting} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50">
                    {posting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-3.5" />} Comment
                  </button>
                </div>
              </div>
            </div>
          </form>
        ) : account.authLoading ? (
          <div role="status" className="mb-5 flex min-h-12 items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Checking your account…</div>
        ) : (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/[0.06] px-4 py-3">
            <div className="min-w-0"><p className="text-sm font-semibold">Join the conversation</p><p className="mt-0.5 text-xs text-muted-foreground">Sign in to leave a comment or reply.</p></div>
            <button type="button" onClick={() => openAccount("profile")} className="min-h-10 shrink-0 rounded-full border border-border bg-surface px-4 text-sm font-semibold transition hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Sign in / Create account</button>
          </div>
        )}

        {postError && <p role="alert" className="mb-4 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">{postError}</p>}
        {loadError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-xs text-amber-100"><span className="min-w-0 flex-1">Comments couldn’t load. {loadErrorMessage}</span><button type="button" onClick={() => setReload((value) => value + 1)} className="min-h-9 rounded-full border border-amber-200/20 px-3 font-semibold hover:bg-amber-100/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Try again</button></div>}
        {loadError && <div className="mb-4"><ConnectionCheck auto /></div>}

        {loading ? (
          <div role="status" className="flex min-h-20 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading comments…</div>
        ) : items.length === 0 && !loadError ? (
          <p className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">No comments yet. Start the conversation.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {thread.roots.map((item) => (
              <li key={item.id} className="py-4 first:pt-1 last:pb-1">{renderNode(item, 0, null)}</li>
            ))}
            {thread.orphans.map((reply) => (
              <li key={reply.id} className="py-4 first:pt-1 last:pb-1">{renderNode(reply, 1, "a removed comment")}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function CommentCard({
  item,
  viewerUid,
  hideSpoilers,
  revealed,
  onReveal,
  onDelete,
  onReply,
}: {
  item: CommentRecord;
  viewerUid?: string;
  hideSpoilers: boolean;
  revealed: boolean;
  onReveal: () => void;
  onDelete: () => void;
  onReply?: () => void;
}) {
  const masked = item.spoiler && hideSpoilers && !revealed;
  return (
    <div className="flex gap-3">
      <CommentAvatar photo={item.authorAvatar} name={item.authorName} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="max-w-[70%] truncate text-sm font-semibold">{item.authorName || "Anime fan"}</span>
          <time className="text-[11px] text-muted-foreground" dateTime={item.createdAt ? new Date(item.createdAt).toISOString() : undefined}>{item.createdAt ? new Date(item.createdAt).toLocaleString() : "Just now"}</time>
          {item.spoiler && <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"><ShieldAlert className="size-3" /> Spoiler</span>}
          {viewerUid === item.uid && <button type="button" aria-label="Delete your comment" title="Delete your comment" onClick={onDelete} className="ml-auto grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Trash2 className="size-4" /></button>}
        </div>
        {masked ? (
          <button type="button" onClick={onReveal} className="mt-2 min-h-10 rounded-lg border border-amber-500/20 bg-amber-500/[0.06] px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Reveal spoiler comment</button>
        ) : (
          <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90">{item.text}</p>
        )}
        {onReply && <button type="button" onClick={onReply} className="mt-1.5 inline-flex min-h-9 items-center gap-1.5 rounded-full px-2 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><MessageCircle className="size-3.5" /> Reply</button>}
      </div>
    </div>
  );
}

function CommentAvatar({ photo, name, small = false }: { photo?: string | null; name?: string | null; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const size = small ? "size-8" : "size-9";
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface-2 text-xs font-semibold text-foreground/80", size)}>
      {photo && !failed ? <img src={photo} alt="" onError={() => setFailed(true)} className="size-full object-cover" /> : name?.trim() ? name.trim().charAt(0).toUpperCase() : <UserRound className="size-4" />}
    </span>
  );
}

function firebaseErrorMessage(error: unknown) {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  const message = describeFirebaseError(error);
  return code ? `${code}: ${message}` : message;
}
