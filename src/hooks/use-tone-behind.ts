import { useEffect, useRef, useState } from "react";

/**
 * Is the page BEHIND this button bright? (doc 1.10)
 * Dark behind: the button is plain (just the icon). Bright or a picture behind: it gets dark glass.
 * Checked after scrolling stops, on resize and now and then, never while the page is moving.
 */
export function useBrightBehind<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  // Start with glass: a button that is unreadable is worse than one that is slightly too visible.
  const [bright, setBright] = useState(true);

  useEffect(() => {
    let frame = 0;
    const luminance = (rgb: string) => {
      const m = rgb.match(/[\d.]+/g);
      if (!m || m.length < 3) return null;
      const [r, g, b] = m.slice(0, 3).map(Number);
      const a = m.length > 3 ? Number(m[3]) : 1;
      if (a < 0.5) return null; // see-through: look at what is further behind
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    };

    const check = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      for (const node of stack) {
        if (node === el || el.contains(node) || node.contains(el)) continue;
        // A picture or video behind the button: it may be bright, so show glass.
        if (node instanceof HTMLImageElement || node instanceof HTMLVideoElement || node instanceof HTMLCanvasElement) {
          setBright(true);
          return;
        }
        const style = getComputedStyle(node);
        const lum = luminance(style.backgroundColor);
        if (lum !== null) {
          setBright(lum > 0.45);
          return;
        }
      }
      setBright(false);
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    // Looking behind the button forces the browser to lay the page out, so it must never happen WHILE the page is
    // scrolling: wait until the scrolling has stopped (and only while the tab is visible).
    let settle = 0;
    const onScroll = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(schedule, 180);
    };
    schedule();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    // Pages swap banners and sections without scrolling: look again now and then.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") schedule();
    }, 4000);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      window.clearInterval(timer);
      window.clearTimeout(settle);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return [ref, bright] as const;
}
