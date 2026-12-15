import { useCallback } from "react";

/**
 * Mouse-wheel scrolling is now the browser's own. The previous JavaScript "glide" listened to every wheel event
 * with a non-passive handler (so the browser had to wait for it before it could scroll) and read the page height on
 * every animation frame, which forced a layout each time. On heavy pages like the home screen that was the scroll
 * lag, and inside the episode list it also trapped the wheel. Browsers already smooth wheel scrolling themselves
 * (and keep trackpad and touch momentum), and a list hands the wheel to the page when it reaches its end.
 *
 * The exports stay so existing callers keep working; they do nothing.
 */
export function attachSmoothWheel(_el: HTMLElement | null): () => void {
  void _el;
  return () => undefined;
}

/** No-op (native scrolling). */
export function useSmoothPageScroll() {
  /* nothing to attach */
}

/** No-op ref callback (native scrolling). */
export function useSmoothWheelRef<T extends HTMLElement>() {
  return useCallback((_node: T | null) => undefined, []);
}
