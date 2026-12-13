import { useEffect, useState } from "react";
import { Loader2, UserRound } from "lucide-react";

import { useAccount } from "@/lib/account";
import { OPEN_ACCOUNT_EVENT } from "@/lib/account-events";
import { subscribeAnnouncements } from "@/lib/site-announcements";

function initials(name: string | null | undefined) {
  return name?.trim().charAt(0).toUpperCase() || "A";
}

export const ANNOUNCEMENTS_SEEN_KEY = "tyshi-announcements-seen-v1";
export const ANNOUNCEMENTS_SEEN_EVENT = "tyshi-announcements-seen";

/** True while there is an announcement newer than the last one this visitor opened (shown as a dot on phones). */
export function useUnreadAnnouncements() {
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    let newest = 0;
    const refresh = () => {
      let seen = 0;
      try {
        seen = Number(window.localStorage.getItem(ANNOUNCEMENTS_SEEN_KEY)) || 0;
      } catch {
        seen = 0;
      }
      setUnread(newest > seen);
    };
    const stop = subscribeAnnouncements((items) => {
      newest = items[0]?.createdAt ?? 0;
      refresh();
    }, () => {});
    window.addEventListener(ANNOUNCEMENTS_SEEN_EVENT, refresh);
    return () => {
      stop();
      window.removeEventListener(ANNOUNCEMENTS_SEEN_EVENT, refresh);
    };
  }, []);
  return unread;
}

export function AccountTrigger() {
  const { user, profile, authLoading } = useAccount();
  const photoURL = profile?.photoURL || user?.photoURL || "";
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [photoURL]);
  const label = user ? `Account: ${profile?.displayName || user.email || "Profile"}` : "Sign in or create an account";
  const unread = useUnreadAnnouncements();
  return (
    <span className="relative shrink-0">
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={authLoading}
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_EVENT, { detail: { menu: true } }))}
      className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full border md:size-10 border-white/15 bg-white/[0.08] text-sm font-bold text-white/90 transition hover:border-white/30 hover:bg-white/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
    >
      {photoURL && !imageFailed ? (
        <img src={photoURL} alt="" onError={() => setImageFailed(true)} className="size-full object-cover" />
      ) : user ? (
        initials(profile?.displayName || user.displayName)
      ) : authLoading ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <UserRound className="size-[18px]" />
      )}
    </button>
    {unread && <span aria-hidden="true" className="pointer-events-none absolute -right-0.5 -top-0.5 size-3 rounded-full bg-primary ring-2 ring-black md:hidden" />}
    </span>
  );
}

