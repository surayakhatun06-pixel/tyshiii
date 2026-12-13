import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { Maximize2, X } from "lucide-react";

import { closePlayerHost, usePlayerHost } from "@/lib/player-host";
import { cn } from "@/lib/utils";

const FLOAT_MAX = 420; // the floating player's widest size on a PC (the video is 16:9 inside it)
const FLOAT_MARGIN = 12; // space kept free at the screen edges

/** The window width, so the floating player can shrink to fit a narrow window instead of covering it. */
function useWindowWidth() {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 1024 : window.innerWidth));
  useEffect(() => {
    const on = () => setWidth(window.innerWidth);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return width;
}

/**
 * Draws THE player. It is mounted once at the root of the app, so it is never rebuilt when you change page:
 *  - on a watch page it sits exactly over that page's empty slot;
 *  - on any other page (PC) it floats at the bottom right and keeps playing from where it was.
 */
export function PlayerHost() {
  const { spec, slot } = usePlayerHost();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);
  // Narrow windows: the floating player is at most the window width minus a margin, and its bar gets taller (and its
  // buttons bigger) so they stay easy to tap.
  const winWidth = useWindowWidth();
  const FLOAT_WIDTH = Math.min(FLOAT_MAX, Math.max(240, winWidth - FLOAT_MARGIN * 2));
  const BAR_HEIGHT = winWidth < 520 ? 40 : 30;

  // Hand the stage element to the watch page (its Fullscreen button needs it).
  useEffect(() => {
    if (spec) spec.stageRef.current = stage.current;
  });

  // While the watch page is open, follow its slot. The host is placed by document position, so ordinary
  // scrolling needs no work at all; only a change of the slot's place or size (resize, layout, sticky) is applied.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    if (!slot) {
      // Floating: the size comes from the style prop and the place from the classes; drop only what the slot sync set.
      for (const prop of ["left", "top", "right", "bottom", "visibility"]) el.style.removeProperty(prop);
      return;
    }
    let raf = 0;
    let last = "";
    const sync = () => {
      const r = slot.getBoundingClientRect();
      const key = `${Math.round(r.left + window.scrollX)}|${Math.round(r.top + window.scrollY)}|${Math.round(r.width)}|${Math.round(r.height)}`;
      if (key !== last) {
        last = key;
        el.style.left = `${r.left + window.scrollX}px`;
        el.style.top = `${r.top + window.scrollY}px`;
        el.style.width = `${r.width}px`;
        el.style.height = `${r.height}px`;
        el.style.visibility = r.width > 0 && r.height > 0 ? "visible" : "hidden";
      }
      raf = requestAnimationFrame(sync);
    };
    el.style.right = "auto";
    el.style.bottom = "auto";
    raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [slot, spec?.sessionKey]);

  if (!mounted || !spec) return null;
  const floating = !slot;

  return createPortal(
    <div
      ref={wrap}
      data-player-host={floating ? "floating" : "watch"}
      className={cn(
        // Above the page but under the fixed header on the watch page; above everything while floating.
        floating
          ? "fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-[70] overflow-hidden rounded-xl border border-white/15 bg-black shadow-2xl shadow-black/60"
          : "absolute z-30 sm:rounded-xl fullscreen:rounded-none",
      )}
      style={
        floating
          ? { width: FLOAT_WIDTH, height: (FLOAT_WIDTH * 9) / 16 + BAR_HEIGHT }
          : undefined
      }
    >
      <div
        ref={stage}
        className={cn(
          spec.visualClass,
          "absolute inset-x-0 top-0",
          // All four corners are cut by the same rounded outline (an embedded video can ignore plain overflow
          // rounding on its bottom edge), so the bottom edge always matches the top one.
          floating ? "!rounded-none" : "bottom-0 isolate sm:[clip-path:inset(0_round_0.75rem)] fullscreen:[clip-path:none]",
        )}
        style={floating ? { bottom: BAR_HEIGHT } : undefined}
      >
        {spec.content}
        <div aria-hidden className="pointer-events-none absolute inset-0 z-20 rounded-[0.75rem] shadow-[inset_0_0_0_2px_var(--background)] fullscreen:hidden" />
        {/* Phone only: wide edge gutters let page scrolling start outside provider-owned iframe controls. */}
        <div aria-hidden className="player-scroll-gutter absolute bottom-16 left-0 top-0 z-10 w-3 touch-pan-y fullscreen:hidden" />
        <div aria-hidden className="player-scroll-gutter absolute bottom-16 right-0 top-0 z-10 w-3 touch-pan-y fullscreen:hidden" />
      </div>

      {floating && (
        // A slim bar under the video: title, open the episode page, close.
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-black px-2.5 text-[11px]" style={{ height: BAR_HEIGHT }}>
          <span className="min-w-0 flex-1 truncate font-semibold text-white/90">{spec.title}</span>
          <button
            type="button"
            title="Open the episode page"
            aria-label="Open the episode page"
            onClick={() => router.history.push(spec.href)}
            className={cn("grid place-items-center rounded text-white/80 hover:bg-white/10 hover:text-white", winWidth < 520 ? "size-8" : "size-6")}
          >
            <Maximize2 className="size-3.5" />
          </button>
          <button
            type="button"
            title="Close the floating player"
            aria-label="Close the floating player"
            onClick={closePlayerHost}
            className={cn("grid place-items-center rounded text-white/80 hover:bg-white/10 hover:text-white", winWidth < 520 ? "size-8" : "size-6")}
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
