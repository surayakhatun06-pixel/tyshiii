import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Bookmark,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ImagePlus,
  Loader2,
  LogOut,
  MessageCircle,
  Play,
  Settings2,
  ShieldAlert,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { AnnouncementsPanel } from "@/components/announcements-popover";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useAccountContinueWatching, useProgress, removeProgress } from "@/hooks/use-progress";
import { WATCH_STATUS_LABEL, useWatchlist } from "@/hooks/use-watchlist";
import {
  createAccount,
  saveAccountPreferences,
  saveAccountProfile,
  signInWithEmail,
  signInWithGoogle,
  signOutAccount,
  retryAccountProfile,
  useAccount,
} from "@/lib/account";
import { OPEN_ACCOUNT_EVENT, type AccountSection } from "@/lib/account-events";
import { deleteComment, watchUserComments, type CommentRecord } from "@/lib/comments";
import { accountFirebaseConfigured, describeFirebaseError } from "@/lib/firebase";
import { ConnectionCheck } from "@/components/connection-check";
import { ANNOUNCEMENTS_SEEN_EVENT, ANNOUNCEMENTS_SEEN_KEY, useUnreadAnnouncements } from "@/components/account-trigger";
import { cn } from "@/lib/utils";

const NAV: { id: AccountSection; label: string; icon: typeof UserRound }[] = [
  { id: "profile", label: "Profile", icon: UserRound },
  { id: "continue", label: "Continue watching", icon: Play },
  { id: "watchlist", label: "Watchlist", icon: Bookmark },
  { id: "history", label: "Watch history", icon: Clock3 },
  { id: "comments", label: "My comments", icon: MessageCircle },
  { id: "preferences", label: "Preferences", icon: Settings2 },
  { id: "notifications", label: "Notifications", icon: Bell },
];

const inputClass = "h-11 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none transition placeholder:text-muted-foreground/65 focus-visible:ring-2 focus-visible:ring-primary";

function initials(name: string | null | undefined) {
  return name?.trim().charAt(0).toUpperCase() || "A";
}


type OpenRequest = { section?: AccountSection; menu?: boolean };

function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

/**
 * The account panel. On a PC it is a window with a side menu. On a phone it works like a phone settings screen:
 * a short menu first (who you are + one row per section), and tapping a row opens that section with a Back arrow.
 */
export function AccountModal({ initial }: { initial?: OpenRequest }) {
  const account = useAccount();
  const phone = usePhone();
  const unread = useUnreadAnnouncements();
  const [open, setOpen] = useState(Boolean(initial));
  const [section, setSection] = useState<AccountSection>(initial?.section ?? "profile");
  // Phone only: "menu" = the list of sections, "section" = one section opened.
  const [phoneView, setPhoneView] = useState<"menu" | "section">(initial?.section && !initial.menu ? "section" : "menu");
  const [profileWaitExpired, setProfileWaitExpired] = useState(false);

  useEffect(() => {
    if (!account.user || !account.profileLoading) {
      setProfileWaitExpired(false);
      return;
    }
    const timer = window.setTimeout(() => setProfileWaitExpired(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [account.profileLoading, account.user?.uid]);

  useEffect(() => {
    if (!open || section !== "notifications" || (phone && phoneView !== "section")) return;
    try {
      window.localStorage.setItem(ANNOUNCEMENTS_SEEN_KEY, String(Date.now()));
    } catch {
      /* the list still opens without local storage */
    }
    window.dispatchEvent(new Event(ANNOUNCEMENTS_SEEN_EVENT));
  }, [open, section, phone, phoneView]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = ((event as CustomEvent<OpenRequest>).detail ?? {}) as OpenRequest;
      setSection(detail.section ?? "profile");
      setPhoneView(detail.section && !detail.menu ? "section" : "menu");
      setOpen(true);
    };
    window.addEventListener(OPEN_ACCOUNT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ACCOUNT_EVENT, onOpen);
  }, []);

  const signedIn = Boolean(account.user);
  const body = section === "notifications" && account.user ? (
    <AnnouncementsPanel />
  ) : account.authLoading ? (
    <div role="status" className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Connecting to your account…</div>
  ) : !account.user ? (
    <AuthPanel />
  ) : account.profileLoading && !profileWaitExpired ? (
    <div role="status" aria-busy="true" className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading your saved account…</div>
  ) : account.error || profileWaitExpired ? (
    <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
      <p>{account.error || "Your profile is taking too long to load. Check that Firestore is enabled in the account Firebase project and the account rules are published."}</p>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Check that Firestore is enabled in the account Firebase project and that <code>firestore.account.rules</code> has been published there.</p>
      <ConnectionCheck auto />
      <button type="button" onClick={retryAccountProfile} className="mt-3 min-h-10 rounded-lg border border-destructive/30 px-3 text-xs font-semibold transition hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Retry account connection</button>
    </div>
  ) : (
    <AccountPanel section={section} />
  );

  const sectionTitle = section === "notifications" ? "Notifications" : signedIn ? NAV.find((item) => item.id === section)?.label : "Sign in";
  const name = account.profile?.displayName || account.user?.displayName || account.user?.email || "";

  // Rows of the phone menu: signed in = every section; signed out = sign in + notifications.
  const menuRows = signedIn
    ? NAV
    : [{ id: "profile" as AccountSection, label: "Sign in or create an account", icon: UserRound }, NAV[NAV.length - 1]];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!account.user && !account.authLoading ? (
        <DialogContent className="max-h-[85dvh] w-[min(400px,92vw)] overflow-y-auto rounded-2xl border-border/80 bg-background p-4 pt-10">
          <DialogTitle className="sr-only">Create an account</DialogTitle>
          <DialogDescription className="sr-only">Sign up or sign in.</DialogDescription>
          {body}
        </DialogContent>
      ) : (
      <DialogContent className="h-[min(640px,88dvh)] w-[min(860px,94vw)] max-w-none grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl border-border/80 bg-background p-0 shadow-2xl max-md:fixed max-md:inset-x-0 max-md:left-0 max-md:top-[calc(env(safe-area-inset-top)+3.25rem)] max-md:flex max-md:h-auto max-md:max-h-[80dvh] max-md:flex-col max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-[22px] [&>button]:max-md:right-3 [&>button]:max-md:top-3">
        <DialogTitle className="sr-only">Account and settings</DialogTitle>
        <DialogDescription className="sr-only">Manage your profile, playback preferences, watchlist and comments.</DialogDescription>

        {phone ? (
          <div className="flex min-h-0 flex-col md:h-full pb-[env(safe-area-inset-bottom)]">
            <div aria-hidden="true" className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-white/20" />
            {phoneView === "menu" ? (
              <>
                <div className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-3 pr-14">
                  {signedIn ? (
                    <>
                      <Avatar photo={account.profile?.photoURL} name={name} className="size-12 text-base" />
                      <span className="min-w-0">
                        <span className="block truncate text-base font-semibold leading-tight">{name}</span>
                        <span className="block truncate text-[13px] text-muted-foreground">{account.user?.email}</span>
                      </span>
                    </>
                  ) : (
                    <span className="min-w-0">
                      <span className="block text-lg font-bold leading-tight">Your account</span>
                      <span className="block text-[13px] text-muted-foreground">Sign in to keep your list and history on every device.</span>
                    </span>
                  )}
                </div>
                <nav aria-label="Account" className="scroll-slim min-h-0 flex-1 overflow-y-auto px-3 pb-2">
                  <ul className="overflow-hidden rounded-2xl border border-border/70 bg-surface/50">
                    {menuRows.map((item, index) => {
                      const Icon = item.icon;
                      return (
                        <li key={item.id} className={cn(index > 0 && "border-t border-border/60")}>
                          <button
                            type="button"
                            onClick={() => {
                              setSection(item.id);
                              setPhoneView("section");
                            }}
                            className="flex min-h-[54px] w-full items-center gap-3 px-3.5 text-left transition active:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                          >
                            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-foreground/85"><Icon className="size-[17px]" /></span>
                            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{item.label}</span>
                            {item.id === "notifications" && unread && <span aria-label="New" className="size-2.5 rounded-full bg-primary" />}
                            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
                {signedIn && (
                  <div className="shrink-0 px-3 pb-3 pt-1">
                    <SignOutButton className="min-h-12 w-full justify-center rounded-2xl border border-border/70 text-[15px]" />
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 pb-2 pt-1.5 pr-14">
                  <button
                    type="button"
                    onClick={() => setPhoneView("menu")}
                    aria-label="Back to account menu"
                    className="grid size-11 shrink-0 place-items-center rounded-full text-foreground transition active:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <ChevronLeft className="size-6" />
                  </button>
                  <h2 className="min-w-0 truncate text-[17px] font-bold tracking-tight">{sectionTitle}</h2>
                </div>
                <div className="scroll-slim min-h-0 flex-1 overflow-y-auto px-3.5 py-3">{body}</div>
              </>
            )}
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-row">
            {account.user && (
              <aside className="flex w-52 shrink-0 flex-col border-r border-border/70 bg-surface/45 p-3">
                <div className="mb-5 flex items-center gap-3 px-1 pt-1">
                  <Avatar photo={account.profile?.photoURL} name={account.profile?.displayName || account.user.displayName} className="size-11" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{account.profile?.displayName || account.user.email}</span>
                    <span className="block truncate text-xs text-muted-foreground">{account.user.email}</span>
                  </span>
                </div>
                <nav aria-label="Account sections" className="space-y-1">
                  {NAV.map((item) => <NavButton key={item.id} item={item} active={section === item.id} onClick={() => setSection(item.id)} />)}
                </nav>
                <div className="mt-auto border-t border-border/60 pt-3">
                  <SignOutButton className="w-full justify-start" />
                </div>
              </aside>
            )}

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <header className="shrink-0 border-b border-border/70 px-5 pb-3 pr-14 pt-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">TYSHI ZONE</p>
                <h2 className="mt-1 text-xl font-bold tracking-tight">{section === "notifications" ? "Notifications" : account.user ? NAV.find((item) => item.id === section)?.label : "Your account"}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {section === "notifications" ? "Announcements and updates from TYSHI ZONE." : account.user ? "Your profile and anime activity are saved to your account." : "Sign in to keep your profile and anime activity with you."}
                </p>
              </header>
              {!account.user && (
                <nav aria-label="Account sections" className="flex shrink-0 gap-1 border-b border-border/60 px-3 py-1.5">
                  {NAV.filter((item) => item.id === "notifications" || item.id === "profile").map((item) => (
                    <NavButton key={item.id} item={{ ...item, label: item.id === "profile" ? "Sign in" : item.label }} active={section === item.id} onClick={() => setSection(item.id)} compact />
                  ))}
                </nav>
              )}
              <div className="scroll-slim min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">{body}</div>
            </div>
          </div>
        )}
      </DialogContent>
      )}
    </Dialog>
  );
}

function NavButton({ item, active, onClick, compact = false }: {
  item: (typeof NAV)[number]; active: boolean; onClick: () => void; compact?: boolean;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "flex min-h-10 items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        compact ? "min-h-9 w-auto shrink-0 whitespace-nowrap px-2.5 text-xs" : "w-full",
        active ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />{item.label}
    </button>
  );
}

function Avatar({ photo, name, className }: { photo?: string | null; name?: string | null; className?: string }) {
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface-2 text-sm font-bold text-foreground/80", className)}>
      {photo ? <img src={photo} alt="" className="size-full object-cover" /> : initials(name)}
    </span>
  );
}

function SignOutButton({ className }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void signOutAccount().then(() => toast.success("Signed out.")).catch((error) => toast.error(describeFirebaseError(error))).finally(() => setBusy(false));
      }}
      className={cn("inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-muted-foreground transition hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60", className)}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />} Sign out
    </button>
  );
}

function AuthPanel() {
  const account = useAccount();
  const [mode, setMode] = useState<"signin" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "signup") await createAccount(email, password, displayName);
      else await signInWithEmail(email, password);
      toast.success(mode === "signup" ? "Your account is ready." : "Welcome back.");
    } catch (cause) {
      setError(describeFirebaseError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError("");
    setBusy(true);
    try {
      await signInWithGoogle();
      toast.success("Signed in with Google.");
    } catch (cause) {
      setError(describeFirebaseError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md py-2 sm:py-5">
      <div className="rounded-2xl border border-border/80 bg-surface/45 p-4 sm:p-6">
        <div className="mb-5">
          <p className="text-sm font-semibold">{mode === "signup" ? "Create your account" : "Sign in to TYSHI ZONE"}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Your comments, profile and watch progress follow your Firebase account across devices.</p>
        </div>
        {!accountFirebaseConfigured && (
          <div role="alert" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] p-3 text-xs leading-relaxed text-amber-200">
            Account Firebase is not configured yet. Add the VITE_ACCOUNT_FIREBASE_* web config and enable Email/Password or Google sign-in in that project's Authentication settings.
          </div>
        )}
        {account.error && <p role="alert" className="mb-3 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">{account.error}</p>}
        {(!accountFirebaseConfigured || account.error) && <div className="mb-4"><ConnectionCheck /></div>}
        {error && <p role="alert" className="mb-3 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">{error}</p>}
        <form onSubmit={(event) => void submit(event)} className="space-y-3">
          {mode === "signup" && (
            <label className="block text-xs font-medium text-muted-foreground">
              Display name
              <input required minLength={2} maxLength={40} value={displayName} onChange={(event) => setDisplayName(event.target.value)} className={cn(inputClass, "mt-1.5")} autoComplete="nickname" />
            </label>
          )}
          <label className="block text-xs font-medium text-muted-foreground">
            Email
            <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={cn(inputClass, "mt-1.5")} />
          </label>
          <label className="block text-xs font-medium text-muted-foreground">
            Password
            <input required type="password" minLength={6} autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} className={cn(inputClass, "mt-1.5")} />
          </label>
          <button type="submit" disabled={busy || !accountFirebaseConfigured} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50">
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}{mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>
        <div className="my-4 flex items-center gap-3 text-[10px] uppercase tracking-widest text-muted-foreground"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
        <button type="button" onClick={() => void google()} disabled={busy || !accountFirebaseConfigured} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-background text-sm font-semibold transition hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">
          <GoogleMark /> Continue with Google
        </button>
        <p className="mt-4 text-center text-xs text-muted-foreground">
          {mode === "signup" ? "Already have an account?" : "New to TYSHI ZONE?"}{" "}
          <button type="button" onClick={() => { setMode(mode === "signup" ? "signin" : "signup"); setError(""); }} className="min-h-8 font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            {mode === "signup" ? "Sign in" : "Create an account"}
          </button>
        </p>
      </div>
    </div>
  );
}

function GoogleMark() {
  return <span aria-hidden="true" className="grid size-5 place-items-center rounded-full border border-border text-[11px] font-bold text-foreground">G</span>;
}

function AccountPanel({ section }: { section: AccountSection }) {
  switch (section) {
    case "notifications": return <AnnouncementsPanel />;
    case "continue": return <ContinuePanel />;
    case "watchlist": return <WatchlistPanel />;
    case "history": return <HistoryPanel />;
    case "comments": return <MyCommentsPanel />;
    case "preferences": return <PreferencesPanel />;
    default: return <ProfilePanel />;
  }
}

function ProfilePanel() {
  const { user, profile } = useAccount();
  const [name, setName] = useState(profile?.displayName ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setName(profile?.displayName ?? "");
    setBio(profile?.bio ?? "");
  }, [profile?.displayName, profile?.bio]);

  async function save(photoURL?: string) {
    const normalizedName = name.trim();
    if (normalizedName.length < 2) {
      toast.error("Choose a display name with at least 2 characters.");
      return;
    }
    setBusy(true);
    try {
      const result = await saveAccountProfile({ displayName: normalizedName, bio, ...(photoURL !== undefined ? { photoURL } : {}) });
      if (result.commentsSynced) toast.success(photoURL ? "Profile picture updated." : "Profile saved.");
      else toast.warning("Profile saved, but older comments couldn't refresh. Try saving again.");
    } catch (error) {
      toast.error(describeFirebaseError(error));
    } finally {
      setBusy(false);
    }
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const photoURL = await compressImage(file);
      await save(photoURL);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't process this image.");
    }
  }

  const createdAt = profile?.createdAt ? new Date(profile.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "Recently";
  return (
    <div className="space-y-4">
      <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar photo={profile?.photoURL} name={profile?.displayName} className="size-16 text-lg" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Profile picture</p>
            <p className="mt-1 text-xs text-muted-foreground">A square image is resized before it is saved to your account.</p>
          </div>
          <input ref={fileRef} type="file" accept="image/*" onChange={(event) => void onFile(event)} className="sr-only" />
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-medium transition hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />} Upload picture
          </button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Member since {createdAt}</p>
      </section>

      <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs font-medium text-muted-foreground sm:col-span-2">
            Username / display name
            <input value={name} onChange={(event) => setName(event.target.value.slice(0, 40))} maxLength={40} className={cn(inputClass, "mt-1.5")} />
          </label>
          <label className="block text-xs font-medium text-muted-foreground sm:col-span-2">
            Profile description <span className="font-normal">(optional)</span>
            <textarea value={bio} onChange={(event) => setBio(event.target.value.slice(0, 200))} maxLength={200} rows={3} placeholder="A little about what you like to watch…" className="mt-1.5 min-h-24 w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/65 focus-visible:ring-2 focus-visible:ring-primary" />
            <span className="mt-1 block text-right text-[10px] tabular-nums">{bio.length}/200</span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
            <span className="truncate text-xs text-muted-foreground">{user?.email}</span>
            <button type="button" disabled={busy} onClick={() => void save()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save profile
            </button>
          </div>
        </div>
      </section>
      <div className="md:hidden"><SignOutButton /></div>
    </div>
  );
}

async function compressImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose an image smaller than 12 MB.");
  const bitmap = await createImageBitmap(file);
  const size = 256;
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser couldn't resize the image.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.78));
  if (!blob) throw new Error("This browser couldn't encode the image.");
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("This browser couldn't read the image."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

function ContinuePanel() {
  const { items: inProgress, ready } = useAccountContinueWatching(30);
  return (
    <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
      <PanelHeading title="Continue watching" detail="Pick up where you left off on any device." />
      {!ready ? <LoadingLine label="Loading your progress…" /> : inProgress.length === 0 ? <EmptyState title="Nothing in progress" detail="Start an episode and it will appear here." /> : (
        <ul className="mt-4 space-y-2.5">
          {inProgress.map((item) => (
            <li key={item.key} className="flex gap-3 rounded-xl border border-border/70 bg-background/50 p-2.5 sm:p-3">
              <Poster src={item.animeCover} title={item.animeTitle} />
              <div className="min-w-0 flex-1 self-center">
                <p className="truncate text-sm font-semibold">{item.animeTitle}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">Episode {item.episode ?? "?"}{item.episodeTitle ? ` · ${item.episodeTitle}` : ""}</p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-label={`${item.percent ?? 0}% watched`}>
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${item.percent ?? 0}%` }} />
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">Updated {new Date(item.updatedAt).toLocaleString()}</p>
              </div>
              <div className="flex shrink-0 flex-col justify-center gap-1">
                <Link to="/anime/$id/watch" params={{ id: String(item.animeId) }} search={{ ep: item.episodeId }} className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Play className="size-3.5" /> Resume</Link>
                <button type="button" onClick={() => removeProgress(item.key)} className="min-h-9 rounded-lg px-2 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WatchlistPanel() {
  const { entries, remove } = useWatchlist();
  return (
    <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
      <PanelHeading title="Watchlist" detail="Shows saved to your account." />
      {entries.length === 0 ? <EmptyState title="Your watchlist is empty" detail="Save a show to keep it here." /> : (
        <ul className="mt-4 divide-y divide-border/60">
          {entries.map((entry) => (
            <li key={entry.id} className="flex min-w-0 items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <Poster src={entry.cover} title={entry.title} />
              <div className="min-w-0 flex-1">
                <Link to="/anime/$id" params={{ id: String(entry.id) }} className="block truncate text-sm font-semibold hover:text-primary">{entry.title}</Link>
                <p className="mt-0.5 text-xs text-muted-foreground">{WATCH_STATUS_LABEL[entry.status]}{entry.seasonYear ? ` · ${entry.seasonYear}` : ""}</p>
              </div>
              <button type="button" aria-label={`Remove ${entry.title} from watchlist`} onClick={() => remove(entry.id)} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Trash2 className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HistoryPanel() {
  const { records, ready, remove, clear } = useProgress();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const recent = records.filter((r) => !hidden.has(r.key)).slice(0, 100);
  const hide = (keys: string[]) => setHidden((old) => new Set([...old, ...keys]));
  return (
    <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <PanelHeading title="Watch history" detail="Recently opened episodes saved to your account." />
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button type="button" disabled={!recent.length} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-xs font-semibold text-muted-foreground transition hover:border-destructive/50 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"><Trash2 className="size-3.5" /> Clear history</button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Clear your watch history?</AlertDialogTitle>
              <AlertDialogDescription>This removes saved episode progress from your account. Your profile, watchlist and comments stay untouched.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep history</AlertDialogCancel>
              <AlertDialogAction onClick={() => { hide(records.map((r) => r.key)); void clear().then(() => toast.success("Watch history cleared.")).catch((error) => { setHidden(new Set()); toast.error(describeFirebaseError(error)); }); }}>Clear history</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {!ready ? <LoadingLine label="Loading watch history…" /> : recent.length === 0 ? <EmptyState title="No episodes watched yet" detail="Episodes you open will appear here." /> : (
        <ul className="mt-4 divide-y divide-border/60">
          {recent.map((record) => (
            <li key={record.key} className="flex min-w-0 items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <Poster src={record.animeCover} title={record.animeTitle} />
              <div className="min-w-0 flex-1">
                <Link to="/anime/$id/watch" params={{ id: String(record.animeId) }} search={{ ep: record.episodeId }} className="block truncate text-sm font-semibold hover:text-primary">{record.animeTitle}</Link>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">Episode {record.episode ?? "?"}{record.episodeTitle ? ` · ${record.episodeTitle}` : ""} · {new Date(record.updatedAt).toLocaleString()}</p>
              </div>
              <button type="button" aria-label="Remove episode from history" onClick={() => { hide([record.key]); remove(record.key); }} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Trash2 className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MyCommentsPanel() {
  const { user } = useAccount();
  const uid = user?.uid;
  const [items, setItems] = useState<CommentRecord[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!uid) return;
    let active = true;
    let stop: (() => void) | undefined;
    void watchUserComments(uid, (next) => { if (active) { setItems(next); setReady(true); } }, () => { if (active) setReady(true); })
      .then((unsubscribe) => { if (active) stop = unsubscribe; else unsubscribe(); })
      .catch(() => { if (active) setReady(true); });
    return () => { active = false; stop?.(); };
  }, [uid]);

  async function remove(item: CommentRecord) {
    try {
      await deleteComment(item.id);
      toast.success("Comment deleted.");
    } catch (error) {
      toast.error(describeFirebaseError(error));
    }
  }

  return (
    <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
      <PanelHeading title="My comments" detail="Your comments across anime and episode pages." />
      {!ready ? <LoadingLine label="Loading your comments…" /> : items.length === 0 ? <EmptyState title="No comments yet" detail="Comments you post will be collected here." /> : (
        <ul className="mt-4 divide-y divide-border/60">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              <MessageCircle className="mt-1 size-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                {item.scope === "episode" ? (
                  <Link to="/anime/$id/watch" params={{ id: item.animeId }} search={{ ep: item.episodeId }} className="text-xs font-semibold text-muted-foreground hover:text-primary">Episode {item.episode ?? ""} discussion</Link>
                ) : (
                  <Link to="/anime/$id" params={{ id: item.animeId }} className="text-xs font-semibold text-muted-foreground hover:text-primary">Anime discussion</Link>
                )}
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{item.text}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">{item.createdAt ? new Date(item.createdAt).toLocaleString() : "Just now"}{item.spoiler ? " · Spoiler" : ""}</p>
              </div>
              <button type="button" aria-label="Delete your comment" onClick={() => void remove(item)} className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Trash2 className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PreferencesPanel() {
  const { profile } = useAccount();
  const [busy, setBusy] = useState(false);
  const preferences = profile?.preferences;
  async function update(patch: { defaultAudio?: "sub" | "dub"; autoNextEpisode?: boolean; hideSpoilers?: boolean }) {
    setBusy(true);
    try {
      await saveAccountPreferences(patch);
      toast.success("Preference saved.");
    } catch (error) {
      toast.error(describeFirebaseError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
        <PanelHeading title="Playback" detail="Applied to your account whenever you watch." />
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/45 px-3 py-3">
            <div><p className="text-sm font-medium">Default audio</p><p className="mt-0.5 text-xs text-muted-foreground">Choose your preferred track when an episode opens.</p></div>
            <div role="group" aria-label="Default audio" className="flex rounded-lg border border-border bg-surface p-1">
              {(["sub", "dub"] as const).map((audio) => <button key={audio} type="button" disabled={busy} aria-pressed={preferences?.defaultAudio === audio} onClick={() => void update({ defaultAudio: audio })} className={cn("min-h-9 min-w-14 rounded-md px-3 text-xs font-semibold uppercase transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", preferences?.defaultAudio === audio ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{audio}</button>)}
            </div>
          </div>
          <PreferenceSwitch title="Auto-play next episode" detail="Move on when the current episode finishes." checked={preferences?.autoNextEpisode ?? true} disabled={busy} onChange={(value) => void update({ autoNextEpisode: value })} />
        </div>
      </section>
      <section className="w-full min-w-0 max-w-full rounded-2xl border border-border/80 bg-surface/45 p-3.5 sm:p-5">
        <PanelHeading title="Comments" detail="Choose how spoiler comments appear to you." />
        <div className="mt-4"><PreferenceSwitch title="Hide spoiler comments" detail="Mask comments marked as spoilers until you reveal them." icon={<ShieldAlert className="size-4 text-amber-300" />} checked={preferences?.hideSpoilers ?? true} disabled={busy} onChange={(value) => void update({ hideSpoilers: value })} /></div>
      </section>
    </div>
  );
}

function PreferenceSwitch({ title, detail, checked, disabled, onChange, icon }: { title: string; detail: string; checked: boolean; disabled: boolean; onChange: (value: boolean) => void; icon?: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="flex min-h-[68px] w-full items-center gap-3 rounded-xl border border-border/70 bg-background/45 px-3 py-3 text-left transition hover:bg-surface-2/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60">
      {icon}
      <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{title}</span><span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span></span>
      <span aria-hidden="true" className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", checked ? "bg-primary" : "bg-surface-2")}><span className={cn("absolute top-1 size-4 rounded-full bg-white shadow transition-all", checked ? "left-6" : "left-1")} /></span>
    </button>
  );
}

function PanelHeading({ title, detail }: { title: string; detail: string }) {
  return <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{title}</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{detail}</p></div>;
}

function LoadingLine({ label }: { label: string }) {
  return <div role="status" className="mt-4 flex min-h-20 items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{label}</div>;
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="mt-4 rounded-xl border border-dashed border-border/70 px-4 py-7 text-center"><p className="text-sm font-medium">{title}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div>;
}

function Poster({ src, title }: { src: string | null; title: string }) {
  return <span className="grid h-16 w-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2 text-[10px] text-muted-foreground">{src ? <img src={src} alt="" loading="lazy" className="size-full object-cover" /> : <span>{initials(title)}</span>}</span>;
}
