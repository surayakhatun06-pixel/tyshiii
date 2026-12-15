import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";

import { useCatalog } from "@/hooks/use-catalog";
import { collapseTmdb } from "@/lib/tmdb-links";
import { prettyLabel, titleOf, type MediaCard } from "@/lib/anilist";
import { cloudToCard } from "@/lib/custom-series";
import { browseQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

const useBrowserLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Search box in the top bar with live suggestions. Enter opens the full results page. */
export function HeaderSearch({
  className,
  shrink = false,
}: {
  className?: string;
  shrink?: boolean;
}) {
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  // Keyboard selection, like a search engine: -1 = the typing box, 0..n-1 = a suggestion, n = "See all results".
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLUListElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The library is only needed for the suggestions, so it is not loaded until you start typing.
  const { catalog } = useCatalog(term.trim() ? "now" : "off");
  // Watch page: start full-width, then settle in one smooth step into the left-side magnifier.
  const [expanded, setExpanded] = useState(false);
  const [icon, setIcon] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const expandedRef = useRef(false);
  const previousShrink = useRef(shrink);
  const hasMounted = useRef(false);
  // The bar turns into a small icon only after YOU scroll the page down. Scroll jumps that happen while
  // a page is loading (the position being reset, or an old page flipping to the watch page) never count.
  const collapsedRef = useRef(false);
  const bornAt = useRef(0);
  expandedRef.current = expanded;

  useBrowserLayoutEffect(() => {
    const el = box.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    if (!bornAt.current) bornAt.current = performance.now();
    if (!shrink) {
      el.style.width = "";
      el.style.marginLeft = "";
      el.style.transition = "";
      collapsedRef.current = false;
      setIcon(false);
      return;
    }
    const transition =
      "width 280ms cubic-bezier(.22,.8,.2,1), margin-left 280ms cubic-bezier(.22,.8,.2,1)";
    // Snap, don't animate, when the route changed or this bar was only just created. The watch
    // page renders its loading skeleton and then the page itself, each inside its own shell, so
    // the bar is rebuilt at full width and would otherwise visibly shrink into place.
    const routeChanged = previousShrink.current !== shrink;
    const snap = routeChanged || !hasMounted.current;
    previousShrink.current = shrink;
    hasMounted.current = true;
    el.style.transition = snap ? "none" : transition;
    let raf = 0;
    const apply = () => {
      raf = 0;
      const W = parent.clientWidth;
      const phone = window.matchMedia("(max-width: 767px)").matches;
      const full = Math.min(phone ? W : 448, W);
      const open = expandedRef.current;
      // Avoid a half-collapsed resting state on either phone or desktop.
      const p = open ? 0 : collapsedRef.current ? 1 : 0;
      const iconWidth = phone ? 36 : 44;
      const width = full + (iconWidth - full) * p;
      el.style.width = `${Math.round(width)}px`;
      el.style.marginLeft = `${Math.round(((W - width) / 2) * (1 - p))}px`;
      setIcon(!open && p > 0.82);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const onScroll = () => {
      // Ignore the first moments after the bar appears: the page is still loading and moving.
      if (performance.now() - bornAt.current < 900) return;
      const next = window.scrollY > 24 || theaterOn();
      if (next !== collapsedRef.current) {
        collapsedRef.current = next;
        schedule();
      }
    };
    // Theater mode (PC) folds the search bar into the small icon at the top left and keeps it there.
    const theaterOn = () => document.documentElement.dataset.theater === "on";
    const watcher = new MutationObserver(() => {
      const next = window.scrollY > 24 || theaterOn();
      if (next !== collapsedRef.current) {
        collapsedRef.current = next;
        schedule();
      }
    });
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theater"] });
    apply();
    if (snap)
      requestAnimationFrame(() => {
        if (box.current) box.current.style.transition = transition;
      });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      watcher.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [shrink, expanded]);

  useEffect(() => {
    if (!expanded) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 160);
    const close = (e: PointerEvent) => {
      if (e.target instanceof Node && !box.current?.contains(e.target))
        setExpanded(false);
    };
    document.addEventListener("pointerdown", close);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("pointerdown", close);
    };
  }, [expanded]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 250);
    return () => clearTimeout(t);
  }, [term]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (e.target instanceof Node && !box.current?.contains(e.target))
        setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const results = useQuery({
    ...browseQuery({
      search: debounced,
      perPage: 7,
      sort: ["SEARCH_MATCH"],
      includeAdult: true,
    }),
    enabled: debounced.length > 0,
  });

  const own = useMemo(() => {
    const q = debounced.toLowerCase();
    if (!q) return [];
    return collapseTmdb(catalog.filter((a) => a.custom))
      .filter((a) => a.title.toLowerCase().includes(q))
      .slice(0, 3)
      .map(cloudToCard);
  }, [catalog, debounced]);

  // A poster or title you set in the admin also shows in the dropdown (1.9).
  const editedById = useMemo(() => new Map(catalog.filter((a) => a.edited).map((a) => [a.anilistId, a])), [catalog]);
  const fromAniList = (results.data?.media ?? []).map((m): MediaCard => {
    const e = editedById.get(m.id);
    if (!e) return m;
    return {
      ...m,
      title: { ...m.title, english: e.title, romaji: e.title },
      coverImage: e.poster ? { ...m.coverImage, extraLarge: e.poster, large: e.poster } : m.coverImage,
    };
  });
  const items: MediaCard[] = [...own, ...fromAniList].slice(
    0,
    8,
  );

  const itemCount = items.length;
  // A new search, or new suggestions, start from the typing box again.
  useEffect(() => setActive(-1), [term, itemCount]);
  // The selected suggestion stays in view while you arrow through a long list.
  useEffect(() => {
    if (active >= 0) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function openAnime(m: MediaCard) {
    setOpen(false);
    setTerm("");
    void navigate({ to: "/anime/$id", params: { id: String(m.id) } });
  }

  function submit() {
    const q = term.trim();
    if (!q) return;
    setOpen(false);
    void navigate({ to: "/search", search: { q } });
  }

  return (
    <div ref={box} className={cn("relative w-full", className)}>
      <div className="flex h-[34px] origin-center overflow-hidden rounded-full border border-white/20 bg-black/60 shadow-none backdrop-blur-md transition-[transform,box-shadow,border-color,background-color] duration-200 ease-out will-change-transform focus-within:scale-[1.03] focus-within:border-white/40 focus-within:bg-black/75 focus-within:shadow-lg focus-within:shadow-black/50 motion-reduce:transition-none motion-reduce:focus-within:scale-100 md:h-[38px]">
        <input
          ref={inputRef}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            const listShown = open && debounced.length > 0 && itemCount > 0;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              if (!term.trim()) return;
              e.preventDefault();
              if (!open) setOpen(true);
              if (!listShown) return;
              // Down moves through the suggestions and "See all results", then back to the typing box (and Up the
              // other way round), exactly like a search engine.
              const last = itemCount; // the "See all results" row
              setActive((i) => {
                if (e.key === "ArrowDown") return i >= last ? -1 : i + 1;
                return i <= -1 ? last : i - 1;
              });
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (listShown && active >= 0 && active < itemCount) openAnime(items[active]);
              else submit();
            }
            if (e.key === "Escape") {
              if (active >= 0) setActive(-1);
              else setOpen(false);
            }
          }}
          role="combobox"
          aria-expanded={open && debounced.length > 0 && itemCount > 0}
          aria-controls="search-suggestions"
          aria-activedescendant={active >= 0 ? `search-option-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="Search anime…"
          aria-label="Search anime"
          autoComplete="off"
          className={cn(
            "min-w-0 flex-1 bg-transparent px-4 text-base outline-none md:text-sm placeholder:text-muted-foreground transition-opacity duration-150 motion-reduce:transition-none",
            icon && "pointer-events-none w-0 flex-none px-0 opacity-0",
          )}
        />
        <button
          type="button"
          onClick={() => (icon ? setExpanded(true) : submit())}
          aria-label={icon ? "Open search" : "Search"}
          className={cn(
            "grid place-items-center text-muted-foreground transition hover:text-foreground",
            icon
              ? "w-full flex-none border-l-0"
              : "w-11 flex-none border-l border-white/10 md:w-12",
          )}
        >
          <Search className="size-[18px]" />
        </button>
      </div>

      {open && debounced.length > 0 && (
        <div className="search-drop absolute inset-x-0 max-md:fixed max-md:inset-x-2 max-md:!top-[calc(env(safe-area-inset-top)+3rem)] top-[calc(100%+0.5rem)] z-50 overflow-hidden rounded-xl border border-border bg-popover shadow-2xl">
          {results.isPending && !items.length ? (
            <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Searching…
            </p>
          ) : items.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              Nothing found for “{debounced}”.
            </p>
          ) : (
            <ul id="search-suggestions" ref={listRef} role="listbox" className="max-h-[65dvh] overflow-y-auto py-1.5">
              {items.map((m, i) => (
                <li key={m.id} role="presentation">
                  <button
                    type="button"
                    role="option"
                    id={`search-option-${i}`}
                    data-index={i}
                    aria-selected={active === i}
                    onClick={() => openAnime(m)}
                    onMouseEnter={() => setActive(i)}
                    className={cn(
                      "flex w-full items-center gap-3.5 px-3.5 py-2.5 text-left transition-colors duration-100",
                      active === i ? "bg-primary text-primary-foreground" : "hover:bg-surface-2",
                    )}
                  >
                    {m.coverImage.large ? (
                      <img
                        src={m.coverImage.large}
                        alt=""
                        width={46}
                        height={64}
                        decoding="async"
                        className="h-16 w-[46px] shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="h-16 w-[46px] shrink-0 rounded-lg bg-surface-2" />
                    )}
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{titleOf(m)}</span>
                      <span className={cn("mt-0.5 line-clamp-1 text-[13px]", active === i ? "text-primary-foreground/80" : "text-muted-foreground")}>
                        {[prettyLabel(m.format), m.seasonYear, m.isAdult ? "18+" : ""].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            id={`search-option-${items.length}`}
            data-index={items.length}
            onClick={submit}
            onMouseEnter={() => setActive(items.length)}
            className={cn(
              "w-full border-t border-border px-4 py-3.5 text-left text-sm font-semibold transition-colors duration-100",
              active === items.length ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            See all results for “{debounced}”
          </button>
        </div>
      )}
    </div>
  );
}
