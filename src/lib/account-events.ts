export type AccountSection =
  | "profile"
  | "continue"
  | "watchlist"
  | "history"
  | "comments"
  | "preferences"
  | "notifications";

export const OPEN_ACCOUNT_EVENT = "tyshi:open-account";

export function openAccount(section: AccountSection = "profile") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_EVENT, { detail: { section } }));
}
