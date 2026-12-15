import { useEffect, useState } from "react";
import { Captions, Clock3, Mic } from "lucide-react";

import { dubChipText, type DubStatus } from "@/lib/dub-status";
import { cn } from "@/lib/utils";

/** "31d 16h 55m", "5h 12m" or "12m 30s": one format everywhere a release time is shown. */
export function formatCountdown(totalSeconds: number) {
  if (totalSeconds <= 0) return "Airing now";
  const d = Math.floor(totalSeconds / 86400);
  const h = Math.floor((totalSeconds % 86400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = Math.floor(totalSeconds % 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

/** The current time, refreshed every second in the last hour before a release and every 20 seconds otherwise. */
function useNow(targetSeconds: number | null) {
  const [now, setNow] = useState(() => Date.now());
  const close = targetSeconds !== null && targetSeconds * 1000 - now < 3_600_000;
  useEffect(() => {
    if (targetSeconds === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), close ? 1000 : 20_000);
    return () => window.clearInterval(timer);
  }, [targetSeconds, close]);
  return now;
}

function when(at: number) {
  return new Date(at * 1000).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function Stat({ icon, label, main, detail, className }: { icon: React.ReactNode; label: string; main: string; detail?: string; className?: string }) {
  return (
    <div title={detail} className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs", className)}>
      {icon}
      <span className="sr-only">{label}</span>
      {label.startsWith("Next") && <span className="text-muted-foreground">{label}</span>}
      <span className="font-bold tabular-nums">{main}</span>
      {detail?.startsWith("Next:") && <span className="truncate text-muted-foreground">{detail}</span>}
    </div>
  );
}

/**
 * One tidy row that answers the three questions people have: how many SUB episodes are out, how many are DUBBED,
 * and when the next one comes. Used on the details page and the watch page so they always agree.
 */
export function ReleaseStrip({
  subOut,
  total,
  isMovie,
  dub,
  showDub,
  nextSub,
  status,
  className,
}: {
  subOut: number;
  total: number | null;
  isMovie: boolean;
  dub: DubStatus;
  showDub: boolean;
  nextSub: { episode: number; at: number } | null;
  status?: string | null;
  className?: string;
}) {
  const nextAt = nextSub?.at ?? null;
  const now = useNow(nextAt);
  const dubText = showDub && dub.enabled ? dubChipText(dub) : null;
  const subOnly = showDub && dub.enabled && !dubText && dub.state === "none";
  const showSub = isMovie || subOut > 0;
  const airing = Boolean(nextSub) || status === "RELEASING";

  const cards: React.ReactNode[] = [];
  if (showSub) {
    cards.push(
      <Stat
        key="sub"
        icon={<Captions className="size-3.5" aria-hidden="true" />}
        label="Sub"
        main={isMovie ? "Available" : String(subOut)}
        detail={isMovie ? undefined : total ? `of ${total} episodes` : "episodes out"}
      />,
    );
  }
  if (dubText) {
    const numeric = /^\d+$/.test(dubText);
    cards.push(
      <Stat
        key="dub"
        icon={<Mic className="size-3.5" aria-hidden="true" />}
        label="Dub"
        main={dubText}
        detail={
          dub.nextDub
            ? `Next: Ep ${dub.nextDub.episode} · ${formatCountdown(Math.max(0, dub.nextDub.at - Math.floor(now / 1000)))}`
            : numeric && !isMovie
              ? total ? `of ${total} episodes` : "episodes dubbed"
              : undefined
        }
      />,
    );
  } else if (subOnly) {
    cards.push(<Stat key="dub" icon={<Mic className="size-3.5" aria-hidden="true" />} label="Dub" main="Sub only" className="text-muted-foreground" />);
  }
  if (nextSub) {
    cards.push(
      <Stat
        key="next"
        icon={<Clock3 className="size-3.5" aria-hidden="true" />}
        label={`Next · Ep ${nextSub.episode}`}
        main={formatCountdown(Math.max(0, nextSub.at - Math.floor(now / 1000)))}
        detail={when(nextSub.at)}
        className="border-primary/30 bg-primary/10"
      />,
    );
  } else if (airing && status === "RELEASING") {
    cards.push(<Stat key="next" icon={<Clock3 className="size-3.5" aria-hidden="true" />} label="Next episode" main="Not announced" />);
  }
  if (cards.length === 0) return null;

  return (
    <div role="group" aria-label="Episodes released and next release" className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {cards}
    </div>
  );
}
