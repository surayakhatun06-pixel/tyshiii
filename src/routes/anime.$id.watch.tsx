import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDownUp,
  Captions,
  Clapperboard,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  Info,
  LayoutGrid,
  Languages,
  List,
  MoreVertical,
  Plus,
  Server,
} from "lucide-react";

import { SiteShell } from "@/components/site-shell";
const CommentSection = lazy(() => import("@/components/comments-section").then((module) => ({ default: module.CommentSection })));
import { EpisodePlayer, type AnimeBrief } from "@/components/episode-player";
import { ArtImage } from "@/components/art-image";
import { EpisodeList, type EpisodeRowData } from "@/components/episode-list";
import { EpisodeRangeButton } from "@/components/episode-range-select";
import { WatchSkeleton } from "@/components/skeletons";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  markCompleted,
  percentOf,
  pickDefaultEpisode,
  readProgress,
  useProgress,
} from "@/hooks/use-progress";
import { usePrefs } from "@/hooks/use-prefs";
import { useEpisodeLibrary } from "@/hooks/use-cloud-episodes";
import { useMedia } from "@/hooks/use-media";
import { formatDate, useAppearance } from "@/hooks/use-appearance";
import { useDubStatus } from "@/lib/dub-info";
import { ReleaseStrip } from "@/components/release-strip";
import { buildRanges, itemsInRange, needsRanges, rangeIndexOf } from "@/lib/episode-ranges";
import { useEpisodeArt } from "@/hooks/use-episode-art";
import { useFeature } from "@/lib/site-features";
import { TheaterEpisodes } from "@/components/theater-episodes";
import { TMDB_ID_MIN, getTmdbDoc, tmdbLangNames } from "@/lib/tmdb-links";
import { useShield } from "@/hooks/use-shield";
import {
  FranchiseSections,
  SameNameOnSite,
  SeasonsRelated,
} from "@/components/franchise-sections";
import { useWatchlist } from "@/hooks/use-watchlist";
import { orderedEpisodes, type SavedVideo } from "@/hooks/use-videos";
import { isCustomId, pickSource, type Source } from "@/lib/cloud-episodes";
import { useAllEpisodes } from "@/lib/universal-servers";
import { mediaQuery, prefetchAnimeDoc } from "@/lib/queries";
import { countdown, prettyLabel, stripHtml, titleOf } from "@/lib/anilist";
import { formatDuration, isDefaultEpisodeTitle, releaseMessage } from "@/lib/format";
import {
  forceLang,
  nextPlaybackSession,
  refreshAniweebLink,
  swapAniembedHost,
} from "@/lib/track-link";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/anime/$id/watch")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { ep?: string; session?: string } => ({
    ep:
      search.ep !== undefined && search.ep !== ""
        ? String(search.ep)
        : undefined,
    session:
      typeof search.session === "string" && /^\d{1,18}$/.test(search.session)
        ? search.session
        : undefined,
  }),
  pendingMs: 650,
  pendingMinMs: 300,
  pendingComponent: WatchSkeleton,
  loader: async ({ context, params }) => {
    const [media] = await Promise.all([
      context.queryClient.ensureQueryData(mediaQuery(Number(params.id))),
      prefetchAnimeDoc(context.queryClient, Number(params.id)),
    ]);
    return {
      title: titleOf(media),
      description: stripHtml(media.description).slice(0, 155),
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {
        meta: [
          { title: "Anime unavailable — TYSHI ZONE" },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const title = `Watch ${loaderData.title} | TYSHI ZONE`;
    return {
      meta: [
        { title },
        { name: "description", content: loaderData.description },
        { property: "og:title", content: title },
        { property: "og:type", content: "video.episode" },
      ],
    };
  },
  component: WatchAnimePage,
});

/**
 * Behind the whole watch page. "Full black" (default) is plain black; the other two put the
 * anime's art there, blurred as far as the Settings slider says.
 */
const WatchBackdrop = memo(function WatchBackdrop({ art, poster }: { art: string | null; poster: string | null }) {
  const { playerBg, playerBlur, blackEverywhere } = useAppearance();
  // "poster" uses the poster picture; the other two use the banner.
  const picture = playerBg === "poster" ? (poster ?? art) : art;
  const showArt = !blackEverywhere && playerBg !== "black" && Boolean(picture);
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-20 overflow-hidden bg-black"
    >
      {showArt && (
        <>
          <img
            src={picture ?? undefined}
            alt=""
            draggable={false}
            className="absolute -inset-[8%] h-[116%] w-[116%] max-w-none object-cover"
            style={{ filter: `blur(${playerBlur}px) saturate(1.2)` }}
          />
          {playerBg === "mix" && (
            <div className="absolute inset-0 bg-black/55" />
          )}
        </>
      )}
    </div>
  );
});

const pill =
  "inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground transition max-sm:gap-1 max-sm:px-2 max-sm:text-[11px] sm:gap-2 sm:px-4 sm:text-sm hover:border-foreground/40 hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-40";
const iconBtn =
  "grid size-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-2 hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

function WatchAnimePage() {
  const { id } = Route.useParams();
  const { ep, session } = Route.useSearch();
  const animeId = Number(id);
  const navigate = useNavigate();

  const media = useMedia(animeId);
  const animeIds = useMemo(() => [animeId], [animeId]);
  // Episodes saved by hand, plus every episode AniList says is available (played by the Universal Servers).
  const { videos: savedVideos, ready: savedReady } = useEpisodeLibrary(animeIds);
  const { videos, sourcesFor, ready } = useAllEpisodes(media, savedVideos, savedReady);

  // TMDB series show the language names you gave (Eng, Hindi...) instead of Sub and Dub.
  const [langNames, setLangNames] = useState<{ sub: string; dub: string } | null>(null);
  useEffect(() => {
    setLangNames(null);
    if (animeId < TMDB_ID_MIN) return;
    let active = true;
    void getTmdbDoc(animeId).then((doc) => active && setLangNames(tmdbLangNames(doc)));
    return () => {
      active = false;
    };
  }, [animeId]);
  const { records } = useProgress();
  const { prefs, set: setPrefs } = usePrefs();
  const { playerLayout, playerSide, update: updateAppearance } = useAppearance();
  const { has, toggle } = useWatchlist();
  const { altHost } = useShield();

  const stageRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [range, setRange] = useState(0);
  const [descending, setDescending] = useState(false);
  const [hideWatched, setHideWatched] = useState(false);
  // List view is the default; the choice is remembered on this device (1.21).
  const [grid, setGridState] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem("tyshi-episode-view") === "grid") setGridState(true);
    } catch {
      /* default list */
    }
  }, []);
  const setGrid = (update: (v: boolean) => boolean) =>
    setGridState((v) => {
      const next = update(v);
      try {
        window.localStorage.setItem("tyshi-episode-view", next ? "grid" : "list");
      } catch {
        /* not remembered */
      }
      return next;
    });
  // The episode tray is independently scrollable on touch and desktop so the season panels stay reachable.

  const eps = useMemo(
    () => orderedEpisodes(videos, animeId),
    [videos, animeId],
  );

  // Dub status: the SAME record the details page uses (hand-set count > airing dub feed > MyDubList > sub only).
  // Your own series and TMDB imports play exactly the links you saved, so they are never gated.
  const customSeries = isCustomId(animeId);
  const dub = useDubStatus(customSeries ? null : media);
  // The Dub choice is offered only where the data says a dub exists. (Admin > Features > Dub information off = no gating.)
  const dubAllowed = (episode: number | undefined) => customSeries || !dub.enabled || dub.canTryDub(episode);

  const current: SavedVideo | undefined = useMemo(() => {
    if (!ep) return undefined;
    return (
      eps.find((e) => e.id === ep) ??
      (/^\d+$/.test(ep) ? eps.find((e) => e.episode === Number(ep)) : undefined)
    );
  }, [eps, ep]);

  // Every episode can have several servers, each with SUB and/or DUB (saved links first, then the
  // Universal Servers). Use the viewer's saved choice when this episode has it, otherwise the closest match.
  const allSources: Source[] = useMemo(
    () => (current ? sourcesFor(current) : []),
    [current, sourcesFor],
  );
  // An episode without a dub plays Sub and the Dub choice is greyed out. AniPlayer can be ASKED for a dub of any
  // episode, but that does not prove one exists, so it is only offered when the dub data says so.
  const dubBlocked = Boolean(current && !dubAllowed(current.episode));
  const sources = useMemo(
    () => (dubBlocked ? allSources.filter((s) => s.lang !== "dub") : allSources),
    [allSources, dubBlocked],
  );
  const active = useMemo(
    () =>
      sources.length
        ? (pickSource(sources, prefs.server, prefs.lang) ?? null)
        : null,
    [sources, prefs.server, prefs.lang],
  );
  const providerLang = active?.provider === "aniplayer" ? active.lang : null;
  const [aniPlayerResult, setAniPlayerResult] = useState<{
    key: string;
    embedUrl?: string;
    error?: string;
  } | null>(null);
  const aniPlayerRequestKey =
    current && current.episode !== undefined && providerLang && session
      ? `${animeId}:${current.episode}:${providerLang}:${session}:${refreshNonce}`
      : null;
  const aniPlayerEmbedUrl =
    aniPlayerRequestKey && aniPlayerResult?.key === aniPlayerRequestKey
      ? aniPlayerResult.embedUrl
      : undefined;
  const aniPlayerError =
    aniPlayerRequestKey && aniPlayerResult?.key === aniPlayerRequestKey
      ? aniPlayerResult.error
      : undefined;

  useEffect(() => {
    if (!aniPlayerRequestKey || current?.episode === undefined || !providerLang) return;
    const controller = new AbortController();
    setAniPlayerResult({ key: aniPlayerRequestKey });
    void (async () => {
      try {
        const response = await fetch("/api/aniplayer/playback", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            aniId: animeId,
            ep: current.episode,
            lang: providerLang,
          }),
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => ({}))) as {
          embedUrl?: unknown;
          message?: unknown;
        };
        if (!response.ok)
          throw new Error(
            typeof payload.message === "string"
              ? payload.message
              : `AniPlayer returned an error (${response.status}).`,
          );
        if (typeof payload.embedUrl !== "string" || !payload.embedUrl)
          throw new Error("AniPlayer did not return a player link.");
        setAniPlayerResult({ key: aniPlayerRequestKey, embedUrl: payload.embedUrl });
      } catch (error) {
        if (controller.signal.aborted) return;
        setAniPlayerResult({
          key: aniPlayerRequestKey,
          error: error instanceof Error ? error.message : "Could not contact AniPlayer.",
        });
      }
    })();
    return () => controller.abort();
  }, [aniPlayerRequestKey, animeId, current?.episode, providerLang]);
  const lang = active?.lang ?? null;
  const hasSub = sources.some((s) => s.lang === "sub");
  const hasDub = sources.some((s) => s.lang === "dub");
  const serverChoices = useMemo(() => {
    const byServer = new Map<string, Source>();
    for (const source of sources) {
      const key = source.server.toLowerCase();
      const previous = byServer.get(key);
      const isActiveServer =
        source.server.toLowerCase() === active?.server.toLowerCase();
      if (
        !previous ||
        (isActiveServer && source.lang === active?.lang) ||
        (!isActiveServer && source.lang === prefs.lang)
      )
        byServer.set(key, source);
    }
    return [...byServer.values()];
  }, [sources, active?.server, active?.lang, prefs.lang]);
  // Theater mode (PC only): the search bar is hidden completely, Esc leaves theater mode (doc 2.1).
  const theaterAllowed = useFeature("theaterMode"); // Admin > Features
  const commentsEnabled = useFeature("comments"); // Admin > Features
  const theaterOn = playerLayout === "theater" && theaterAllowed;
  const theaterBox = useRef<HTMLDivElement>(null);
  const lastTheaterEpisode = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!theaterOn) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const apply = () => {
      if (wide.matches) document.documentElement.dataset.theater = "on";
      else delete document.documentElement.dataset.theater;
    };
    apply();
    wide.addEventListener("change", apply);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.fullscreenElement || !wide.matches) return;
      updateAppearance({ playerLayout: "side" });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      wide.removeEventListener("change", apply);
      window.removeEventListener("keydown", onKey);
      delete document.documentElement.dataset.theater;
    };
  }, [theaterOn, updateAppearance]);

  // Theater mode: bring the whole player to the top of the screen, and bring it back there when you scroll up to it again.
  useEffect(() => {
    if (!theaterOn) return;
    const box = theaterBox.current;
    const wide = window.matchMedia("(min-width: 1024px)");
    if (!box || !wide.matches) return;
    box.style.scrollMarginTop = "8px";
    const toTop = () => box.scrollIntoView({ behavior: "smooth", block: "start" });
    // The page is still laying itself out right after theater mode starts: snap again once it has settled.
    const first = window.setTimeout(toTop, 150);
    const second = window.setTimeout(toTop, 700);
    // Picking another episode in the grid below brings the player back to the top.
    if (lastTheaterEpisode.current !== current?.id) toTop();
    lastTheaterEpisode.current = current?.id;
    let lastY = window.scrollY;
    let timer = 0;
    const onScroll = () => {
      const goingUp = window.scrollY < lastY;
      lastY = window.scrollY;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!goingUp || document.fullscreenElement) return;
        const r = box.getBoundingClientRect();
        // The player is partly off the top, or sits lower than the top: snap it fully into view.
        if (r.bottom > r.height * 0.35 && r.top < window.innerHeight * 0.6 && Math.abs(r.top - 8) > 6) toTop();
      }, 140);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(second);
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [theaterOn, current?.id]);

  // The host looks broken (frame never loaded): a row UNDER the player offers the next server (doc 1.1 / 1.2).
  const [problem, setProblem] = useState(false);
  useEffect(
    () => setProblem(false),
    [current?.id, active?.server, active?.lang, refreshNonce],
  );
  const nextServer = useMemo(() => {
    if (serverChoices.length < 2) return null;
    const at = serverChoices.findIndex((s) => s.server === active?.server);
    return serverChoices[(at + 1) % serverChoices.length];
  }, [serverChoices, active?.server]);

  // The link that really plays: always switched to the language that was picked, so a wrongly saved link can't play the other audio.
  const playing: SavedVideo | undefined = useMemo(() => {
    if (!current || !active) return current;
    if (active.provider === "aniplayer")
      return { ...current, url: aniPlayerEmbedUrl ?? "" };
    // An audio server is played exactly as saved: its language is chosen inside the player, never by the link.
    const url = active.audio !== undefined ? active.url : forceLang(active.url, active.lang);
    const playerUrl = altHost ? swapAniembedHost(url) : url;
    const sessionNonce = Number(session) || 0;
    return {
      ...current,
      url: refreshAniweebLink(playerUrl, Math.max(sessionNonce, refreshNonce)),
    };
  }, [current, active, altHost, session, refreshNonce, aniPlayerEmbedUrl]);
  // SUB and DUB on the same server share one link: keep the player running and just switch the
  // audio track instead of reloading it.
  const sharedLink = Boolean(
    active &&
    active.audio === undefined &&
    sources.some(
      (s) =>
        s.server === active.server &&
        s.lang !== active.lang &&
        forceLang(s.url, s.lang) === forceLang(active.url, active.lang),
    ),
  );
  const pickSourceChoice = (source: Source) => {
    // Choosing an audio server must not overwrite your saved Sub / Dub preference for the other servers.
    setPrefs(source.audio !== undefined ? { server: source.server } : { server: source.server, lang: source.lang });
    // EpisodePlayer is keyed by the selected server/language, so React restarts only the player.
    // The surrounding page, scroll position, and selected episode stay in place.
  };

  const idx = current ? eps.findIndex((e) => e.id === current.id) : -1;
  const prev = idx > 0 ? eps[idx - 1] : null;
  const next = idx >= 0 && idx < eps.length - 1 ? eps[idx + 1] : null;

  const anime: AnimeBrief = useMemo(
    () => ({
      id: animeId,
      title: titleOf(media),
      cover: media.coverImage.extraLarge ?? media.coverImage.large,
      art: media.bannerImage,
    }),
    [animeId, media],
  );
  const art = anime.art ?? anime.cover;

  const goTo = (target: SavedVideo, replace = false) =>
    navigate({
      to: "/anime/$id/watch",
      params: { id },
      search: { ep: target.id, session: String(nextPlaybackSession()) },
      replace,
    });

  // No (or stale) ?ep= -> open where the viewer left off, once, and pin it in the URL.
  useEffect(() => {
    if (!ready || !eps.length || current) return;
    const pick = pickDefaultEpisode(eps, readProgress(), animeId);
    if (pick) goTo(pick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, eps, current, animeId]);

  // Direct episode URLs may not include a session token. Give the embed a fresh
  // request before mounting it, without first loading and then replacing the iframe.
  useEffect(() => {
    if (!ready || !current || session) return;
    void navigate({
      to: "/anime/$id/watch",
      params: { id },
      search: { ep: current.id, session: String(nextPlaybackSession()) },
      replace: true,
    });
  }, [ready, current?.id, session, navigate, id]);

  // (The episode list follows the playing episode into the right 100-episode range further down.)

  useEffect(() => {
    setCanFullscreen(document.fullscreenEnabled);
    const onChange = () => {
      const on = Boolean(document.fullscreenElement);
      setFullscreen(on);
      // No page scrollbar or reserved gutter while fullscreen, so the video reaches every edge.
      document.documentElement.classList.toggle("is-fullscreen", on);
      // On a phone, fullscreen video should turn the screen sideways by itself (where the browser allows it).
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (o: string) => Promise<void>;
      };
      if (window.matchMedia("(pointer: coarse)").matches && orientation?.lock) {
        if (on) void orientation.lock("landscape").catch(() => undefined);
        else orientation.unlock?.();
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      document.documentElement.classList.remove("is-fullscreen");
    };
  }, []);

  async function toggleFullscreen() {
    type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    const open = async (el: FsEl | null | undefined) => {
      if (!el) return false;
      try {
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
        else return false;
        return true;
      } catch {
        return false;
      }
    };
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      // The whole player first; if the phone browser refuses, the player frame itself.
      const stage = stageRef.current as FsEl | null;
      if (!(await open(stage))) await open(stage?.querySelector("iframe") as FsEl | null);
    } catch {
      /* the browser refused fullscreen */
    }
  }

  function handleNext(auto: boolean) {
    if (!next || !current) return;
    // Players we can't time never report "finished", so moving on counts as finishing.
    if (!auto) markCompleted(animeId, current.id);
    goTo(next);
  }

  // The player frame moved to another episode by itself (its own "next episode" button): the page follows it, so the
  // list, the title and the address always say which episode is really playing.
  function handleProviderEpisode(n: number) {
    if (!current || n === current.episode) return;
    const target = eps.find((e) => e.episode === n);
    if (target) goTo(target);
  }

  const progressByEpisode = useMemo(
    () =>
      new Map(
        records
          .filter((r) => r.animeId === animeId)
          .map((r) => [r.episodeId, r]),
      ),
    [records, animeId],
  );

  // Titles, pictures and durations: TMDB first. The SAME hook feeds the details page, so both always agree.
  const { titleFor, thumbnailFor, minutesFor } = useEpisodeArt(media);

  const ordered = useMemo(
    () => (descending ? [...eps].reverse() : eps),
    [eps, descending],
  );
  // Every episode after "hide watched" (used by Theater mode, which pages by itself).
  const filtered = useMemo(() => {
    let list = ordered;
    if (hideWatched)
      list = list.filter(
        (e) => !progressByEpisode.get(e.id)?.completed || e.id === current?.id,
      );
    return list;
  }, [ordered, hideWatched, progressByEpisode, current]);
  const visibleAll = filtered;

  // Long series: 100-episode ranges (1-100, 101-200 ... the last one ends at the real last episode). The list below
  // renders ONLY the selected range, so even a 1,000+ episode series is at most 100 rows.
  const ranged = needsRanges(eps.length);
  const ranges = useMemo(
    () => buildRanges(eps.flatMap((e) => (e.episode === undefined ? [] : [e.episode]))),
    [eps],
  );
  const playingRange = rangeIndexOf(ranges, current?.episode);
  const safeRange = ranged ? Math.min(range, Math.max(0, ranges.length - 1)) : 0;
  // Selecting (or auto-advancing to) an episode switches to the range that contains it. Browsing to another range
  // by hand sticks until the playing episode changes.
  useEffect(() => {
    if (ranged && playingRange >= 0) setRange(playingRange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, ranged]);
  const visible = useMemo(() => {
    let list = ranged ? itemsInRange(eps, ranges, safeRange) : eps;
    if (hideWatched)
      list = list.filter((e) => !progressByEpisode.get(e.id)?.completed || e.id === current?.id);
    return descending ? [...list].reverse() : list;
  }, [ranged, eps, ranges, safeRange, hideWatched, progressByEpisode, current, descending]);

  // One plain-values row per visible episode (<= 100). Rows skip re-rendering unless their own values change.
  const rows: EpisodeRowData[] = useMemo(
    () =>
      visible.map((e) => {
        const n = e.episode;
        const rec = progressByEpisode.get(e.id);
        const langs = sourcesFor(e);
        const title = titleFor(e);
        return {
          id: e.id,
          episode: n,
          title,
          named: !isDefaultEpisodeTitle(e.title, n),
          thumb: thumbnailFor(e),
          // TMDB's runtime for that very episode when it has one, otherwise AniList's usual episode length.
          minutes: minutesFor(e, rec?.tracked ? rec.duration : null),
          hasSub: langs.some((x) => x.lang === "sub" && x.audio === undefined),
          hasAudio: langs.some((x) => x.audio !== undefined),
          hasDub: langs.some((x) => x.lang === "dub") && (customSeries || (dub.enabled ? dub.isDubbed(n) : Boolean(e.cloud))),
          watched: Boolean(rec?.completed),
          percent: rec && !rec.completed ? (percentOf(rec) ?? 0) : 0,
        };
      }),
    [visible, progressByEpisode, sourcesFor, titleFor, thumbnailFor, minutesFor, dub, customSeries],
  );

  // Picking an episode: one stable callback for every row.
  const epById = useMemo(() => new Map(eps.map((e) => [e.id, e])), [eps]);
  const pickRef = useRef<(episodeId: string) => void>(() => undefined);
  pickRef.current = (episodeId) => {
    const target = epById.get(episodeId);
    if (target) goTo(target);
  };
  const pickEpisode = useCallback((episodeId: string) => pickRef.current(episodeId), []);

  // In list view the tray scrolls on its own: open it on the playing episode, or at the top when the shown range
  // does not hold it.
  useEffect(() => {
    if (grid) return;
    const box = listRef.current;
    if (!box) return;
    const row = box.querySelector<HTMLElement>('[aria-current="true"]');
    if (!row) {
      box.scrollTop = 0;
      return;
    }
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, top - box.clientHeight / 2 + row.clientHeight / 2);
  }, [grid, safeRange, current?.id]);

  const shell = (children: React.ReactNode) => (
    <SiteShell>
      <WatchBackdrop art={art} poster={anime.cover} />
      <div className="relative">
        <div className="mx-auto max-w-[2200px] px-0 pb-6 pt-0 sm:px-3 sm:pt-3 md:px-4 lg:pl-1 lg:pr-3">
          {children}
        </div>
      </div>
    </SiteShell>
  );

  // Re-draw the "next episode" countdown once a minute (hooks stay above every early return).
  const [, tick] = useState(0);
  const hasNextEpisode = Boolean(media.nextAiringEpisode);
  useEffect(() => {
    if (!hasNextEpisode) return;
    const t = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, [hasNextEpisode]);

  // The episode list glides with the mouse wheel, like the side slides (attached once the list is on screen).
  const trayShown = Boolean(ready && current && playing);

  if (!ready) return <WatchSkeleton />;

  if (!eps.length) {
    return shell(
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-24 text-center">
        <Film className="size-12 text-muted-foreground" />
        <h1 className="text-xl font-semibold">{releaseMessage(media).title}</h1>
        <p className="text-sm text-muted-foreground">
          {media.nextAiringEpisode && media.status !== "NOT_YET_RELEASED"
            ? `Episode ${media.nextAiringEpisode.episode} of ${anime.title} airs in ${countdown(media.nextAiringEpisode.timeUntilAiring)}.`
            : `${anime.title}: ${releaseMessage(media).detail}`}
        </p>
        <Link
          to="/anime/$id"
          params={{ id }}
          className="rounded-xl bg-foreground px-5 py-2.5 text-sm font-bold text-background transition hover:opacity-90"
        >
          Back to details
        </Link>
      </div>,
    );
  }

  if (!current || !playing) return <WatchSkeleton />;

  const shownTitle = titleFor(current);
  const customTitle = current.episode === undefined ? !isDefaultEpisodeTitle(current.title, current.episode) : shownTitle !== `Episode ${current.episode}`;
  const heading = customTitle ? shownTitle : current.episode !== undefined ? `Episode ${current.episode}` : current.title;
  const subheading =
    customTitle && current.episode !== undefined
      ? `Episode ${current.episode}`
      : anime.title;
  const saved = has(media.id);
  const metaLine = [
    media.season && media.seasonYear
      ? `${prettyLabel(media.season)} ${media.seasonYear}`
      : media.seasonYear,
    `${eps.length} episode${eps.length === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(" · ");

  // Release dates (doc 1.12): only real dates, written the way the viewer chose in Settings.
  const fuzzy = (d: { year: number | null; month: number | null; day: number | null } | null | undefined) =>
    d?.year ? formatDate(new Date(d.year, (d.month ?? 1) - 1, d.day ?? 1)) : null;
  const nextEp = media.nextAiringEpisode;
  const subOut = nextEp ? nextEp.episode - 1 : (media.episodes ?? 0);
  const details: [string, string | null][] = [
    ["Format", prettyLabel(media.format) || null],
    ["Status", prettyLabel(media.status) || null],
    [
      "Season",
      media.season && media.seasonYear
        ? `${prettyLabel(media.season)} ${media.seasonYear}`
        : media.seasonYear
          ? String(media.seasonYear)
          : null,
    ],
    ["Premiered", fuzzy(media.startDate)],
    ["Ended", fuzzy(media.endDate)],
    ["This episode aired", current.airDate ? formatDate(current.airDate) || null : null],
    ["Duration", media.duration ? formatDuration(media.duration) : null],
    ["Rating", media.averageScore ? `${media.averageScore}/100` : null],
    ["Studio", media.studios?.nodes?.[0]?.name ?? null],
  ];
  const releaseStrip = (
    <ReleaseStrip
      subOut={subOut}
      total={media.episodes ?? null}
      isMovie={media.format === "MOVIE"}
      dub={dub}
      showDub={!customSeries && media.id < TMDB_ID_MIN && media.format !== "MOVIE"}
      nextSub={dub.nextSub}
      status={media.status}
    />
  );
  const infoCard = (
    <section aria-labelledby="watch-about-heading" className="mx-0 sm:mx-0">
      <h2
        id="watch-about-heading"
        className="mb-3 text-lg font-bold tracking-tight md:hidden"
      >
        About Anime
      </h2>
      <div className="glass rounded-2xl p-2.5 sm:p-4 md:p-5">
        <div className="md:hidden">
          <div className="flex items-start gap-3 text-left">
            {anime.cover ? (
              <Link
                to="/anime/$id"
                params={{ id }}
                aria-label={`Open ${anime.title} details`}
                className="shrink-0"
              >
                <ArtImage
                  src={anime.cover}
                  fallback={media.artwork?.posterFallback}
                  alt={`${anime.title} poster art`}
                  width={96}
                  height={144}
                  className="h-36 w-24 rounded-lg object-cover ring-1 ring-border"
                />
              </Link>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-extrabold leading-tight sm:text-lg">
                <Link
                  to="/anime/$id"
                  params={{ id }}
                  draggable={false}
                  className="select-none hover:text-primary max-md:pointer-events-none max-md:select-text"
                >
                  {anime.title}
                </Link>
              </h2>
              {media.title.native && media.title.native !== anime.title ? (
                <p className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">
                  {media.title.native}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-1">
                <span className="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  {eps.length} {eps.length === 1 ? "Episode" : "Episodes"}
                </span>
                {media.status ? (
                  <span className="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                    {prettyLabel(media.status)}
                  </span>
                ) : null}
              </div>
              {stripHtml(media.description) && (
                <p className="mt-2 line-clamp-3 text-xs leading-[1.35rem] text-muted-foreground">
                  {stripHtml(media.description)}
                </p>
              )}
            </div>
          </div>
          <div className="mt-3 empty:hidden">{releaseStrip}</div>
          <dl className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-border/70 bg-background/35 p-2">
            <div className="min-w-0 rounded-lg bg-surface/70 px-2 py-1.5">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Studio
              </dt>
              <dd className="mt-0.5 line-clamp-2 text-xs font-medium leading-snug">
                {media.studios?.nodes?.[0]?.name ?? "—"}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg bg-surface/70 px-2 py-1.5">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Aired
              </dt>
              <dd className="mt-0.5 text-xs font-medium leading-snug">
                {media.startDate?.year ?? media.seasonYear ?? "—"}
              </dd>
            </div>
            <div className="col-span-2 min-w-0 rounded-lg bg-surface/70 px-2 py-1.5">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Genres
              </dt>
              <dd className="mt-0.5 line-clamp-2 text-xs font-medium leading-snug">
                {media.genres?.length ? media.genres.join(", ") : "—"}
              </dd>
            </div>
          </dl>
        </div>
        <div className="hidden md:block">
          <div className="flex flex-col items-center gap-3 text-center md:flex-row md:items-start md:gap-4 md:text-left">
            {anime.cover ? (
              <Link
                to="/anime/$id"
                params={{ id }}
                aria-label={`Open ${anime.title} details`}
                className="shrink-0"
              >
                <ArtImage
                  src={anime.cover}
                  fallback={media.artwork?.posterFallback}
                  alt={`${anime.title} poster art`}
                  width={160}
                  height={240}
                  className="h-60 w-40 rounded-xl object-cover ring-1 ring-border"
                />
              </Link>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2 className="text-2xl font-extrabold leading-tight">
                <Link
                  to="/anime/$id"
                  params={{ id }}
                  draggable={false}
                  className="select-none hover:text-primary max-md:pointer-events-none max-md:select-text"
                >
                  {anime.title}
                </Link>
              </h2>
              {media.genres?.length ? (
                <div className="mt-2 flex flex-wrap justify-center gap-2 md:justify-start">
                  {media.genres.slice(0, 6).map((genre) => (
                    <span
                      key={genre}
                      className="rounded-full border border-primary/20 bg-primary/15 px-3 py-1 text-xs font-semibold text-primary"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              ) : null}
              {stripHtml(media.description) && (
                <p className="mt-3 line-clamp-5 text-base leading-relaxed text-muted-foreground md:line-clamp-6">
                  {stripHtml(media.description)}
                </p>
              )}
            </div>
          </div>
          <div className="mt-5 empty:hidden">{releaseStrip}</div>
          <dl className="mt-4 grid w-full grid-cols-2 gap-x-3 gap-y-4 rounded-xl border border-border/70 bg-background/35 p-3 text-center text-sm md:grid-cols-3 md:gap-x-6 md:gap-y-3 md:text-left">
            {details
              .filter(([, value]) => value)
              .map(([label, value], index, visibleDetails) => (
                <div
                  key={label}
                  className={cn(
                    "min-w-0",
                    index === visibleDetails.length - 1 &&
                      visibleDetails.length % 2 === 1 &&
                      "col-span-2 mx-auto w-1/2 md:col-span-1 md:mx-0 md:w-auto",
                  )}
                >
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="mt-0.5 truncate text-base font-semibold">
                    {value}
                  </dd>
                </div>
              ))}
          </dl>
        </div>
      </div>
    </section>
  );

  return shell(
    <>
      <div
        className={cn(
          "grid items-start gap-4 touch-pan-y",
          theaterOn
            ? "grid-cols-1 lg:gap-5"
            : playerSide === "left"
              ? "lg:grid-cols-[336px_minmax(0,1fr)] lg:gap-4 xl:grid-cols-[372px_minmax(0,1fr)] 2xl:grid-cols-[410px_minmax(0,1fr)]"
              : "lg:grid-cols-[minmax(0,1fr)_336px] lg:gap-4 xl:grid-cols-[minmax(0,1fr)_372px] 2xl:grid-cols-[minmax(0,1fr)_410px]",
        )}
      >
        {/* Player + details */}
        <div
          className={cn(
            "min-w-0",
            !theaterOn && playerSide === "left" && "lg:order-2",
          )}
          id="watch-player-stage"
        >
          <div
            ref={theaterBox}
            // Theater mode: as big as the screen allows, centred, and always fully visible (16:9 within the window height).
            style={theaterOn ? { width: "min(100%, calc((100dvh - 1rem) * 16 / 9))", marginInline: "auto" } : undefined}
          >
          <EpisodePlayer
            sessionKey={`${current.id}:${active?.server ?? ""}:${sharedLink ? "" : (active?.lang ?? "")}:${session ?? "pending"}:${refreshNonce}`}
            ready={Boolean(session) && (active?.provider !== "aniplayer" || Boolean(aniPlayerEmbedUrl))}
            track={sharedLink ? (active?.lang ?? undefined) : undefined}
            anime={anime}
            episode={playing}
            next={next}
            autoNext={prefs.autoNext}
            onNext={handleNext}
            onEpisodeChange={handleProviderEpisode}
            stageRef={stageRef}
            onProblem={setProblem}
          />
          </div>

          {problem && (
            <div role="status" className="mx-3 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-sm sm:mx-0">
              <span className="text-muted-foreground">This server isn&apos;t responding.</span>
              {nextServer && (
                <button
                  type="button"
                  onClick={() => pickSourceChoice(nextServer)}
                  className="h-10 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground"
                >
                  Try another server
                </button>
              )}
            </div>
          )}

          {active?.provider === "aniplayer" && (aniPlayerError || !aniPlayerEmbedUrl) && (
            <div
              role={aniPlayerError ? "alert" : "status"}
              aria-live="polite"
              className="mx-3 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-sm sm:mx-0"
            >
              <span className="text-muted-foreground">
                {aniPlayerError
                  ? `AniPlayer couldn’t load this episode: ${aniPlayerError}`
                  : "Connecting to AniPlayer…"}
              </span>
              {aniPlayerError && (
                <button
                  type="button"
                  onClick={() => setRefreshNonce(nextPlaybackSession())}
                  className="h-10 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          <div className="mt-3 flex items-start justify-between gap-3 px-3 sm:mt-4 sm:px-0">
            <div className="min-w-0">
              <h1 className="line-clamp-2 text-[21px] font-extrabold leading-tight md:text-[25px]">
                {heading}
              </h1>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {subheading}
              </p>
              {/* Chips: the air date of THIS episode (only when a real source gave one) and what is available. */}
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold empty:hidden">
                {current.airDate && !Number.isNaN(Date.parse(current.airDate)) && (
                  <span className="rounded-md bg-white/10 px-2 py-1">
                    {new Date(`${current.airDate}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })}
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={!prev}
                onClick={() => prev && goTo(prev)}
                aria-label="Previous episode"
                title="Previous episode"
                className={iconBtn}
              >
                <ChevronLeft className="size-5" />
              </button>
              <button
                type="button"
                disabled={!next}
                onClick={() => handleNext(false)}
                aria-label="Next episode"
                title="Next episode"
                className={iconBtn}
              >
                <ChevronRight className="size-5" />
              </button>
            </div>
          </div>

          <div className="glass mx-1 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3 max-sm:justify-start max-sm:gap-1.5 max-sm:p-2 sm:mx-0 md:p-4">
            {/* Theater mode: PC only. There is no theater mode on phones. */}
            <button
              type="button"
              onClick={() => updateAppearance({ playerLayout: theaterOn ? "side" : "theater" })}
              aria-pressed={theaterOn}
              className={cn(pill, "hidden", theaterAllowed && "lg:inline-flex")}
            >
              <Clapperboard className="size-4" />
              <span>{theaterOn ? "Exit theater" : "Theater"}</span>
            </button>
            <div className="flex w-full min-w-0 flex-nowrap items-center gap-2 max-sm:gap-1.5 sm:w-auto">
              <button
                type="button"
                onClick={() => toggle(media)}
                aria-label={saved ? "Remove from My List" : "Add to My List"}
                aria-pressed={saved}
                className={pill}
              >
                {saved ? (
                  <Check className="size-4" />
                ) : (
                  <Plus className="size-4" />
                )}
                <span>{saved ? "In My List" : "Add to List"}</span>
              </button>

              {active?.audio !== undefined && (
                // This server has no separate Sub / Dub: the audio is changed inside the player. One pill shows how.
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger className={pill} aria-label="Audio">
                    <Languages className="size-4" />
                    Audio
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuLabel>Audio</DropdownMenuLabel>
                    <p className="px-2 pb-2 text-xs leading-relaxed text-muted-foreground">
                      {active.audio || "Change the audio inside the player, with its own audio or settings button."}
                    </p>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              {lang && active?.audio === undefined && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger className={pill} aria-label="Sub or dub">
                    <Captions className="size-4" />
                    {lang === "sub" ? (langNames?.sub ?? "Sub") : (langNames?.dub ?? "Dub")}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-36">
                    <DropdownMenuLabel>Audio</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={lang}
                      onValueChange={(v) => {
                        const wanted = v as "sub" | "dub";
                        const target =
                          sources.find(
                            (s) =>
                              s.server.toLowerCase() ===
                                active?.server.toLowerCase() &&
                              s.lang === wanted,
                          ) ?? sources.find((s) => s.lang === wanted);
                        if (target) pickSourceChoice(target);
                      }}
                    >
                      <DropdownMenuRadioItem value="sub" disabled={!hasSub}>
                        {langNames?.sub ?? "Sub"}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="dub" disabled={!hasDub}>
                        {langNames?.dub ?? "Dub"}
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              {active && serverChoices.length > 0 && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger
                    className={pill}
                    aria-label="Choose server"
                  >
                    <Server className="size-4" />
                    <span className="max-w-[4rem] truncate sm:max-w-[9rem]">
                      {active.server}
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-44">
                    <DropdownMenuLabel>Server</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={active.server}
                      onValueChange={(v) => {
                        const target = serverChoices.find(
                          (s) => s.server === v,
                        );
                        if (target) pickSourceChoice(target);
                      }}
                    >
                      {serverChoices.map((s) => (
                        <DropdownMenuRadioItem key={s.server} value={s.server}>
                          {s.server}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    {serverChoices.length > 1 && (
                      <>
                        <DropdownMenuSeparator />
                        <p className="px-2 py-1.5 text-xs text-muted-foreground">
                          Not loading? Try another server.
                        </p>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                  className={cn(
                    pill,
                    "px-3 max-sm:ml-auto max-sm:px-2 sm:ml-0",
                  )}
                  aria-label="More options"
                >
                  <MoreVertical className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuCheckboxItem
                    checked={prefs.autoNext}
                    onCheckedChange={(v) => setPrefs({ autoNext: Boolean(v) })}
                  >
                    Auto-next
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuItem
                    onSelect={() => setRefreshNonce(nextPlaybackSession())}
                  >
                    Reload player
                  </DropdownMenuItem>
                  {canFullscreen && (
                    <DropdownMenuItem onSelect={() => void toggleFullscreen()}>
                      {fullscreen ? "Exit fullscreen" : "Fullscreen"}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {active?.audio ? (
            <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                <span className="font-semibold text-foreground">Audio: </span>
                {active.audio}
              </span>
            </p>
          ) : null}

          {active && active.audio === undefined && prefs.lang !== active.lang && (
            <p className="mt-3 text-xs text-muted-foreground">
              {prefs.lang.toUpperCase()} isn't available for this episode yet —
              playing {active.lang.toUpperCase()}.
            </p>
          )}

          {theaterOn && (
            <div className="mt-6 hidden lg:block">
              <TheaterEpisodes
                episodes={visibleAll}
                currentId={current.id}
                progress={progressByEpisode}
                thumbnailFor={thumbnailFor}
                titleFor={titleFor}
                fallbackArt={art}
                minutes={media.duration ?? null}
                isDubbed={dub.enabled && dub.dubCount !== null ? dub.isDubbed : undefined}
                onPick={(e) => goTo(e)}
              />
            </div>
          )}

          <div className="mt-6 hidden lg:block">{infoCard}</div>
        </div>

        {/* Episode tray, then (phone) the anime info, then seasons and related */}
        <div
          className={cn(
            "flex min-w-0 flex-col gap-4",
            !theaterOn && playerSide === "left" && "lg:order-1",
            // Theater mode (PC): seasons and related sit side by side under the episode grid.
            theaterOn && "lg:grid lg:grid-cols-2 lg:items-start",
          )}
        >
          <aside
            aria-labelledby="episodes-heading"
            className={cn(
              // Phones: the episode box uses the full width (no empty side strips) and its rows are a little bigger.
              "section-box flex min-w-0 flex-col p-3 max-sm:mx-0 max-sm:rounded-none max-sm:border-x-0 max-sm:px-2",
              theaterOn && "lg:hidden",
            )}
          >
            <div className="flex min-w-0 items-center gap-1">
              <div className="min-w-0 flex-1 px-1">
                <h2 id="episodes-heading" className="truncate text-base font-bold" title={anime.title}>
                  {anime.title}
                </h2>
                <p className="truncate text-[11px] tabular-nums text-muted-foreground">
                  {ranged && ranges[safeRange] ? `${ranges[safeRange].label} · ` : ""}
                  {eps.length} {eps.length === 1 ? "episode" : "episodes"}
                </p>
              </div>
              {/* Series with more than 100 episodes: pick a 100-episode range (icon, like the buttons beside it). */}
              {ranged && ranges.length > 0 && (
                <EpisodeRangeButton
                  ranges={ranges}
                  value={safeRange}
                  playingRange={playingRange}
                  total={eps.length}
                  onChange={setRange}
                  className={iconBtn}
                />
              )}
              <button
                type="button"
                aria-label={descending ? "Oldest first" : "Newest first"}
                title={descending ? "Oldest first" : "Newest first"}
                onClick={() => setDescending((v) => !v)}
                className={cn(
                  iconBtn,
                  descending && "bg-surface-2 text-foreground",
                )}
              >
                <ArrowDownUp className="size-4" />
              </button>
              <button
                type="button"
                aria-pressed={hideWatched}
                aria-label="Hide watched episodes"
                title="Hide watched episodes"
                onClick={() => setHideWatched((v) => !v)}
                className={cn(
                  iconBtn,
                  hideWatched && "bg-surface-2 text-foreground",
                )}
              >
                {hideWatched ? (
                  <EyeOff className="size-4" />
                ) : (
                  <Eye className="size-4" />
                )}
              </button>
              <button
                type="button"
                aria-pressed={grid}
                aria-label={grid ? "Show as list" : "Show as grid"}
                title={grid ? "Show as list" : "Show as grid"}
                onClick={() => setGrid((v) => !v)}
                className={cn(iconBtn, grid && "bg-surface-2 text-foreground")}
              >
                {grid ? (
                  <List className="size-4" />
                ) : (
                  <LayoutGrid className="size-4" />
                )}
              </button>
            </div>

            <EpisodeList
              listRef={listRef}
              rows={rows}
              grid={grid}
              currentId={current.id}
              fallbackArt={art}
              onPick={pickEpisode}
            />
          </aside>
          <SeasonsRelated
            media={media}
            mobileInfo={<div className="lg:hidden">{infoCard}</div>}
          />
          <SameNameOnSite media={media} />
        </div>
      </div>

      {commentsEnabled && (
        <div className="px-3 sm:px-0">
          <Suspense fallback={<div className="section-box h-40 animate-pulse" aria-hidden="true" />}>
            <CommentSection animeId={animeId} scope="episode" episodeId={current.id} episode={current.episode} />
          </Suspense>
        </div>
      )}

      <div className="px-3 sm:px-0">
        <FranchiseSections media={media} only="recs" />
      </div>
    </>,
  );
}
