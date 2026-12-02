import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Tv } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { claimSlot, holdSpec, publishSpec, releaseSlot, useHostMode } from "@/lib/player-host";
import { getFeature } from "@/lib/site-features";

import { VideoPlayer } from "@/components/video-player";
import { useAppearance } from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";
import {
  getProgress,
  MIN_RESUME,
  resumePosition,
  upsertProgress,
} from "@/hooks/use-progress";
import type { SavedVideo } from "@/hooks/use-videos";
import { isDefaultEpisodeTitle } from "@/lib/format";
import { canSeekEmbed, toEmbed } from "@/lib/video-embed";

export type AnimeBrief = {
  id: number;
  title: string;
  cover: string | null;
  /** Wide art preferred for 16:9 fallbacks. */
  art: string | null;
};

const SAVE_EVERY_MS = 5000;
const COUNTDOWN_SECONDS = 6;

/**
 * The player stage. It holds only the video: server, SUB/DUB and fullscreen belong to
 * the player and page controls. Keeping the iframe untouched preserves provider-native fullscreen.
 */
export function EpisodePlayer({
  anime,
  episode,
  next,
  autoNext,
  onNext,
  onEpisodeChange,
  stageRef,
  sessionKey,
  track,
  ready = true,
  onProblem,
}: {
  anime: AnimeBrief;
  episode: SavedVideo;
  next: SavedVideo | null;
  autoNext: boolean;
  onNext: (auto: boolean) => void;
  /** The player frame moved to another episode by itself (its own next button): the page follows it. */
  onEpisodeChange?: (episode: number) => void;
  /** The host looks broken: the page shows a "try another server" row under the player. */
  onProblem?: (problem: boolean) => void;
  stageRef: RefObject<HTMLDivElement | null>;
  /** Changes whenever the episode, server, language or a reload needs a fresh player. */
  sessionKey: string;
  /** Set when SUB and DUB share one link: the player keeps running and just switches audio. */
  track?: "sub" | "dub";
  /** Keep a stable poster frame until a direct URL receives its fresh session token. */
  ready?: boolean;
}) {
  // Just the video on plain black. The background choice in Settings applies to the page around it.
  // Corners and glow follow the player options in Settings (rounded, no glow is the default).
  const { playerCorners, playerGlow, phoneStyle, phoneSticky, autoPlay } =
    useAppearance();
  const slot = useRef<HTMLDivElement>(null);
  const router = useRouter();

  // How the stage looks (shared by the host, which draws the real player, and the placeholder here).
  const visualClass = cn(
    "episode-player-stage overflow-hidden bg-black max-sm:rounded-none fullscreen:flex fullscreen:aspect-auto fullscreen:h-screen fullscreen:rounded-none fullscreen:max-sm:rounded-none",
    playerCorners === "square" ? "sm:rounded-xl" : "sm:rounded-xl",
    playerGlow && "shadow-[0_0_90px_-12px_rgba(255,255,255,0.22)] fullscreen:shadow-none",
    phoneStyle === "card" && "max-sm:rounded-none fullscreen:max-sm:m-0 fullscreen:max-sm:w-full fullscreen:max-sm:rounded-none",
  );

  // Publish what to play. Only a ready player is published, so a brief "not ready" never stops a video that is playing.
  useEffect(() => {
    const poster = episode.thumbnail ?? anime.art ?? anime.cover;
    if (!ready) {
      holdSpec({
        sessionKey,
        stageRef,
        visualClass,
        title: anime.title,
        href: `${window.location.pathname}${window.location.search}`,
        content: poster ? <img src={poster} alt="" className="h-full w-full object-cover opacity-55" /> : null,
      });
      return;
    }
    publishSpec({
      sessionKey,
      stageRef,
      visualClass,
      title: `${anime.title} · ${isDefaultEpisodeTitle(episode.title, episode.episode) ? (episode.episode !== undefined ? `Episode ${episode.episode}` : "Extra") : episode.title}`,
      href: `${window.location.pathname}${window.location.search}`,
      content: (
        <EpisodeSession
          key={sessionKey}
          anime={anime}
          episode={episode}
          next={next}
          autoNext={autoNext}
          onNext={onNext}
          onEpisodeChange={onEpisodeChange}
          track={track}
          autoPlay={autoPlay}
          onProblem={onProblem}
        />
      ),
    });
  });

  // Sit the host over this slot while the watch page is open; float it (PC) or stop it (phone) when leaving.
  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    claimSlot(el);
    return () => {
      const pc = window.matchMedia("(min-width: 1024px)").matches;
      // Moving to another watch page: that page takes the slot over, nothing floats in between.
      const target = router.latestLocation?.pathname ?? window.location.pathname;
      const toWatch = /\/watch\/?$/.test(target);
      releaseSlot(el, pc && getFeature("floatingPlayer") && !toWatch);
    };
  }, []);

  return (
    <div
      ref={slot}
      // The slot keeps the page layout (size, margins, sticky on a phone). The real player is drawn over it.
      className={cn(
        "relative aspect-video w-full bg-black",
        playerCorners === "square" ? "sm:rounded-xl" : "sm:rounded-xl",
        phoneStyle === "card" && "max-sm:mx-1 max-sm:mt-3 max-sm:w-[calc(100%-0.5rem)] max-sm:rounded-none",
        phoneSticky && "max-sm:sticky max-sm:top-0 max-sm:z-30",
      )}
    >
      {/* Shown until the player appears (and for a player that is not ready yet). */}
      {(episode.thumbnail ?? anime.art ?? anime.cover) && (
        <img
          src={episode.thumbnail ?? anime.art ?? anime.cover ?? undefined}
          alt=""
          className="absolute inset-0 h-full w-full rounded-[inherit] object-cover opacity-55"
        />
      )}
    </div>
  );
}

/**
 * One playback session: video, resume, progress saving and the end-of-episode
 * "up next" prompt. Mounted with a key, so it restarts per episode / server.
 */
export function EpisodeSession({
  anime,
  episode,
  next,
  autoNext,
  onNext,
  onEpisodeChange,
  track,
  autoPlay,
  onProblem,
}: {
  anime: AnimeBrief;
  episode: SavedVideo;
  next: SavedVideo | null;
  autoNext: boolean;
  onNext: (auto: boolean) => void;
  onEpisodeChange?: (episode: number) => void;
  track?: "sub" | "dub";
  autoPlay: boolean;
  onProblem?: (problem: boolean) => void;
}) {
  const embed = useMemo(() => toEmbed(episode.url), [episode.url]);
  // Space and the arrow keys belong to the player only on the watch page, never while it floats over another page.
  const hostMode = useHostMode();
  const art = anime.art ?? anime.cover;

  const meta = useMemo(
    () => ({
      animeId: anime.id,
      animeTitle: anime.title,
      animeCover: anime.cover ?? anime.art,
      episodeId: episode.id,
      episode: episode.episode ?? null,
      episodeTitle: isDefaultEpisodeTitle(episode.title, episode.episode)
        ? ""
        : episode.title,
      episodeThumb: episode.thumbnail ?? art,
    }),
    [anime, episode, art],
  );
  const metaRef = useRef(meta);
  metaRef.current = meta;

  // Read the saved position once, when the episode opens.
  const [startAt] = useState(() =>
    embed && canSeekEmbed(embed)
      ? resumePosition(getProgress(anime.id, episode.id))
      : 0,
  );

  const latest = useRef<{
    position: number;
    duration: number | null;
    dirty: boolean;
  }>({
    position: startAt,
    duration: null,
    dirty: false,
  });

  const flush = useCallback(() => {
    const l = latest.current;
    if (!l.dirty) return;
    l.dirty = false;
    // A quick look at an already-finished episode shouldn't undo its "completed" state.
    if (
      l.position < MIN_RESUME &&
      getProgress(metaRef.current.animeId, metaRef.current.episodeId)?.completed
    )
      return;
    upsertProgress({
      ...metaRef.current,
      position: l.position,
      duration: l.duration,
      tracked: true,
    });
  }, []);

  // Opening an episode puts it in history, even for players that can't report time.
  useEffect(() => {
    const t = window.setTimeout(() => upsertProgress(metaRef.current), 3000);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const id = window.setInterval(flush, SAVE_EVERY_MS);
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const handleTime = useCallback(
    (position: number, duration: number | null) => {
      latest.current = {
        position,
        duration: duration ?? latest.current.duration,
        dirty: true,
      };
    },
    [],
  );

  const autoNextRef = useRef(autoNext);
  const nextRef = useRef(next);
  const onNextRef = useRef(onNext);
  autoNextRef.current = autoNext;
  nextRef.current = next;
  onNextRef.current = onNext;

  const handleEnded = useCallback(() => {
    const l = latest.current;
    const duration = l.duration ?? (l.position > 0 ? l.position : null);
    l.dirty = false;
    upsertProgress({
      ...metaRef.current,
      position: duration ?? 0,
      duration,
      tracked: true,
      completed: true,
    });
    // Moving on happens right away; there is no overlay on top of the video.
    if (autoNextRef.current && nextRef.current) onNextRef.current(true);
  }, []);

  return (
    <div className="max-sm:absolute max-sm:inset-0 sm:relative sm:h-full">
      {embed ? (
        <VideoPlayer
          embed={embed}
          title={`${anime.title} ${episode.title}`}
          poster={episode.thumbnail ?? art}
          startAt={startAt}
          track={track}
          autoPlay={autoPlay}
          onTime={handleTime}
          onPause={flush}
          onEnded={handleEnded}
          onEpisodeChange={onEpisodeChange}
          onProblem={onProblem}
          captureKeys={hostMode === "watch"}
          phoneScale={anime.id >= 1_000_000_000}
        />
      ) : (
        <div className="grid h-full w-full place-items-center px-6 text-center text-sm text-muted-foreground">
          <div className="flex flex-col items-center gap-3">
            <Tv className="size-10" />
            This episode's video source isn't valid. Fix it from Manage
            episodes.
          </div>
        </div>
      )}
    </div>
  );
}
