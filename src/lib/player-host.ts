import type { ReactNode, RefObject } from "react";
import { useSyncExternalStore } from "react";

/**
 * The player lives in ONE place at the root of the app (components/player-host.tsx), not inside the watch page.
 * That way the video never restarts: on the watch page the host sits exactly over the page's empty "slot";
 * when you go to another page the same host floats to the bottom right and keeps playing (PC only).
 */
export type HostSpec = {
  /** Changes when the episode, server, language or a reload needs a fresh player (a new video). */
  sessionKey: string;
  /** What the player shows: the real <EpisodeSession ...> element, built by EpisodePlayer. */
  content: ReactNode;
  /** The stage element the watch page uses for its Fullscreen button. */
  stageRef: RefObject<HTMLDivElement | null>;
  /** Look of the stage (corners, glow...), from Settings. */
  visualClass: string;
  /** The text of the slim bar under the floating player, and where "Open" goes. */
  title: string;
  href: string;
};

type State = {
  spec: HostSpec | null;
  /** The empty box on the watch page the host sits over. null = floating (or nothing to show). */
  slot: HTMLElement | null;
};

let state: State = { spec: null, slot: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (next: State) => {
  state = next;
  emit();
};

/** The watch page publishes what to play (every render; the host only restarts when sessionKey changes). */
export function publishSpec(spec: HostSpec) {
  set({ ...state, spec });
}
/**
 * The watch page is open but not ready to play yet: show the poster. A player that is already running for this
 * same episode is left alone (so coming back to a watch page never restarts the video).
 */
export function holdSpec(spec: HostSpec) {
  if (state.spec && state.spec.sessionKey === spec.sessionKey) return;
  set({ ...state, spec });
}
export function claimSlot(slot: HTMLElement) {
  set({ ...state, slot });
}
/** The watch page is leaving. Float the player (`float`), or stop it. */
export function releaseSlot(slot: HTMLElement, float: boolean) {
  if (state.slot !== slot) return; // another watch page already took the slot
  set(float ? { ...state, slot: null } : { spec: null, slot: null });
}
export function closePlayerHost() {
  set({ spec: null, slot: null });
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
export function usePlayerHost(): State {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
/** "watch": the player sits on the watch page. "floating": it floats at the bottom right. */
export function useHostMode(): "watch" | "floating" {
  return usePlayerHost().slot ? "watch" : "floating";
}
