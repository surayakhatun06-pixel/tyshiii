import { useCallback, useEffect, useRef } from "react";

import { useFeature } from "@/lib/site-features";

/**
 * Smooth mouse-wheel scrolling (like the side slides): a wheel notch glides to its target instead of jumping.
 *  - Only a real mouse wheel is smoothed. Trackpads, touch screens and keyboards keep the browser's own
 *    scrolling and momentum, so nothing feels slower or doubled.
 *  - Scrolling inside a list (like the episode tray) is left to that list; at its end the page takes over.
 *  - Nothing happens in fullscreen, with Ctrl (zoom), or for users who asked for reduced motion.
 */
const EASE = 0.17;

type Scroller = { el: HTMLElement | null }; // null = the whole page

/** Set while the whole-page glide is on, so a list that has reached its end can hand the wheel to the page. */
let pageGlide: ((delta: number) => void) | null = null;

function metrics(s: Scroller) {
  if (s.el) return { y: s.el.scrollTop, max: s.el.scrollHeight - s.el.clientHeight };
  const doc = document.documentElement;
  return { y: window.scrollY, max: doc.scrollHeight - window.innerHeight };
}
function setY(s: Scroller, y: number) {
  if (s.el) s.el.scrollTop = y;
  else window.scrollTo(0, y);
}

/** True when something between the wheel and the page can scroll up or down by itself. */
function innerCanScroll(from: EventTarget | null, stopAt: HTMLElement | null, down: boolean) {
  let node = from instanceof HTMLElement ? from : null;
  while (node && node !== stopAt && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node);
    if ((style.overflowY === "auto" || style.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 1) {
      if (down ? node.scrollTop < node.scrollHeight - node.clientHeight - 1 : node.scrollTop > 0) return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function attachSmoothWheel(el: HTMLElement | null): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (!window.matchMedia("(pointer: fine)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return () => undefined;
  }
  const scroller: Scroller = { el };
  let target = 0;
  let last = -1;
  let raf = 0;

  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const tick = () => {
    const { y } = metrics(scroller);
    // Someone else moved the scroll (scrollbar, keyboard, a link): give up the glide.
    if (last >= 0 && Math.abs(y - last) > 2) return stop();
    const diff = target - y;
    if (Math.abs(diff) < 0.6) {
      setY(scroller, target);
      last = -1;
      return stop();
    }
    const next = y + diff * EASE;
    setY(scroller, next);
    last = metrics(scroller).y;
    raf = requestAnimationFrame(tick);
  };

  /** Glide by `delta` pixels from wherever the scroll is now (or from the glide's target). */
  const glideBy = (delta: number) => {
    const { y, max } = metrics(scroller);
    if (max <= 0) return;
    const base = raf ? target : y;
    target = Math.max(0, Math.min(max, base + delta));
    if (!raf) {
      last = y;
      raf = requestAnimationFrame(tick);
    }
  };
  if (!el) pageGlide = glideBy;

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || event.ctrlKey || document.fullscreenElement) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return;
    // Trackpads send many small deltas: leave them to the browser.
    if (event.deltaMode === 0 && Math.abs(event.deltaY) < 50) return;
    const down = event.deltaY > 0;
    const lines = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? window.innerHeight : 1;
    const { y, max } = metrics(scroller);
    const atEnd = (down && y >= max - 1) || (!down && y <= 0);
    if (el) {
      // A list (the episode tray). At its end the PAGE takes over, so the mouse never gets "stuck" over the list.
      if (max <= 0 || atEnd) {
        if (pageGlide) {
          event.preventDefault();
          pageGlide(event.deltaY * lines);
        }
        return;
      }
    } else if (max <= 0 || atEnd || innerCanScroll(event.target, null, down)) {
      return;
    }
    event.preventDefault();
    glideBy(event.deltaY * lines);
  };

  const host: HTMLElement | Window = el ?? window;
  host.addEventListener("wheel", onWheel as EventListener, { passive: false });
  return () => {
    host.removeEventListener("wheel", onWheel as EventListener);
    if (!el && pageGlide === glideBy) pageGlide = null;
    stop();
  };
}

/** The whole page glides when a mouse wheel is used. */
export function useSmoothPageScroll() {
  const on = useFeature("smoothScroll"); // Admin > Features can turn this off
  useEffect(() => (on ? attachSmoothWheel(null) : undefined), [on]);
}

/** A stable ref callback: put it on a scrollable list and its wheel scrolling glides. */
export function useSmoothWheelRef<T extends HTMLElement>() {
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((node: T | null) => {
    cleanup.current?.();
    cleanup.current = node ? attachSmoothWheel(node) : null;
  }, []);
}
