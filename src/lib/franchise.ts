import { isMainWeb, seasonNamer } from "@/lib/season-names";
import { prettyLabel, titleOf, type FranchiseNode, type MediaCard } from "@/lib/anilist";
import { isSeasonLike, parseBestTitle, sameSeries } from "@/lib/season-titles";

/**
 * How the entries of one franchise are told apart. The rules use only what the source data says:
 *
 *   SEASON   a TV entry whose title says "Season N", "Nth Season" or "Final Season".
 *   PART     a TV entry whose title says "Part N" / "Cour N" ("Season 2 · Part 2", or just "Part 2"), plus the
 *            "Final Chapters" specials. A part stays a part; it is never turned into a season, and a part with no
 *            season number never gets one invented.
 *   SEQUEL / PREQUEL   a TV entry AniList links by SEQUEL / PREQUEL whose title carries no season or part marker
 *            ("Hajime no Ippo: New Challenger"). It is NOT called "Season 2": nothing in the data says it is.
 *   MOVIE / SPECIAL / OVA / ONA   by AniList format. Never seasons.
 *   everything else   under Related, named by its AniList relation type (Side Story, Spin Off, Alternative...).
 *
 * The first TV entry of the chain is called "Season 1" only when the franchise really has numbered seasons;
 * otherwise it is simply "Series". If two entries claim the same season (or the same season + part), only the
 * earliest keeps that label and the other becomes a plain "Sequel": no number is invented to separate them.
 */
export type FranchiseKind = "season" | "part" | "series" | "sequel" | "prequel" | "movie" | "special" | "ova" | "ona" | "other";

export type FranchiseEdge = { relationType: string | null; node: FranchiseNode };

export type FranchiseItem = {
  id: number;
  node: FranchiseNode;
  current: boolean;
  /** Where it sits compared with the page's anime (release order). */
  badge: "Current" | "Prequel" | "Sequel";
  /** "Season 2", "Season 2 · Part 2", "Part 2", "Final Season", "Series", "Sequel", "Movie"... */
  label: string;
  kind: FranchiseKind;
  season: number | null;
  part: number | null;
};

export type RelatedItem = {
  id: number;
  node: FranchiseNode;
  /** AniList relation in words: "Sequel", "Side Story", "Spin Off"... */
  relation: string;
  /** relation, with the format first for movies / OVAs / specials ("Movie · Sequel"). */
  note: string;
};

const allTitles = (n: FranchiseNode) => Object.values(n.title ?? {}).join(" | ");
// AniList has no "canon" flag, so recap films are matched by title; add exceptions here.
const COMPILATION = /recap|compilation|summary|digest|soushuuhen|総集編|to the (swordsmith|hashira)|hidden inventory|kaigyoku|shibuya incident ?x/i;
const isCompilation = (n: FranchiseNode) => COMPILATION.test(allTitles(n));
// Announced but unreleased entries are never listed.
const isReleased = (n: FranchiseNode) => n.status !== "NOT_YET_RELEASED" && Boolean(n.status || n.startDate?.year);
const MAIN_TV = new Set(["TV", "TV_SHORT"]);
const isTv = (n: { format?: string | null }) => MAIN_TV.has(n.format ?? "");

const dateKey = (d: FranchiseNode["startDate"]) =>
  d && d.year ? d.year * 10000 + (d.month ?? 6) * 100 + (d.day ?? 15) : Number.MAX_SAFE_INTEGER;

/** A "Final Chapters Special 1 / 2" entry is a part of the main story under its own name. */
function finalChapters(title: string): number | null {
  const m = title.match(/\bfinal\s+chapters?\s+special\s*(\d+)\b/i);
  return m ? Number(m[1]) : null;
}

/** AniList relations that put an entry under Related (when it is not a season or part). */
const RELATED_RELATIONS = new Set([
  "SEQUEL",
  "PREQUEL",
  "SIDE_STORY",
  "SPIN_OFF",
  "ALTERNATIVE",
  "PARENT",
  "SUMMARY",
  "COMPILATION",
  "CONTAINS",
]);
export const isRelatedRelation = (relationType: string | null | undefined) =>
  !!relationType && RELATED_RELATIONS.has(relationType);

/** Relations that may bring a mis-filed "Part N" / "Season N" into the franchise. SPIN_OFF never does. */
const PROMOTABLE = new Set(["SIDE_STORY", "ALTERNATIVE", "PARENT", "OTHER"]);

const FORMAT_KIND: Record<string, FranchiseKind> = {
  MOVIE: "movie",
  SPECIAL: "special",
  OVA: "ova",
  ONA: "ona",
};

type Draft = {
  node: FranchiseNode;
  kind: FranchiseKind;
  season: number | null;
  part: number | null;
  final: boolean;
};

/** Names every entry of a franchise, in release order, from title markers and formats only. */
export function classifyFranchise(entries: FranchiseNode[]): Map<number, Pick<FranchiseItem, "label" | "kind" | "season" | "part">> {
  const out = new Map<number, Pick<FranchiseItem, "label" | "kind" | "season" | "part">>();
  const drafts: Draft[] = [];
  const firstTv = entries.find(isTv);

  for (const node of entries) {
    const title = titleOf(node);
    const chapters = finalChapters(title);
    if (chapters !== null) {
      drafts.push({ node, kind: "part", season: null, part: chapters, final: false });
      continue;
    }
    if (!isTv(node)) {
      drafts.push({ node, kind: FORMAT_KIND[node.format ?? ""] ?? "other", season: null, part: null, final: false });
      continue;
    }
    const p = parseBestTitle(node.title, title);
    if (p.season !== null || p.finalSeason) {
      drafts.push({
        node,
        kind: p.part !== null ? "part" : "season",
        season: p.season,
        part: p.part,
        final: p.finalSeason,
      });
    } else if (p.part !== null) {
      drafts.push({ node, kind: "part", season: null, part: p.part, final: false });
    } else {
      // No marker in the title: the very first TV entry is the start of the series, any other is a plain sequel.
      drafts.push({ node, kind: node === firstTv ? "series" : "sequel", season: null, part: null, final: false });
    }
  }

  // Two entries claiming the same season (or season + part): the earliest keeps it, the other is only a sequel.
  const claimed = new Set<string>();
  for (const d of drafts) {
    if (d.kind !== "season" && !(d.kind === "part" && (d.season !== null || d.final))) continue;
    const key = `${d.final ? "final" : d.season}|${d.part ?? ""}`;
    if (claimed.has(key)) {
      d.kind = "sequel";
      d.season = null;
      d.part = null;
      d.final = false;
    } else claimed.add(key);
  }

  // The unmarked first TV entry is "Season 1" only when the franchise really has numbered seasons.
  const numbered = drafts.some((d) => (d.kind === "season" || d.kind === "part") && ((d.season ?? 0) >= 2 || d.final));
  const start = drafts.find((d) => d.kind === "series");
  if (start && numbered && !claimed.has("1|")) {
    start.kind = "season";
    start.season = 1;
  }

  // A "Part 2" whose title carries no season number continues the season of the entry right before it
  // ("Season 1" -> "Part 2" is Season 1 · Part 2). Only an earlier season/part counts, never a movie or OVA.
  let lastSeason: number | null = null;
  for (const d of drafts) {
    if (d.final) continue;
    if (d.kind === "season" || (d.kind === "part" && d.season !== null)) lastSeason = d.season;
    else if (d.kind === "part" && d.season === null && finalChapters(titleOf(d.node)) === null && lastSeason !== null) {
      d.season = lastSeason;
    }
  }

  for (const d of drafts) {
    let label: string;
    switch (d.kind) {
      case "season":
        label = d.final ? "Final Season" : d.season !== null ? `Season ${d.season}` : "Series";
        break;
      case "part": {
        const chapter = finalChapters(titleOf(d.node)) !== null;
        const base = chapter ? "Final Chapters" : d.final ? "Final Season" : d.season !== null ? `Season ${d.season}` : null;
        label = base ? `${base} · Part ${d.part}` : `Part ${d.part}`;
        break;
      }
      case "series":
        label = "Series";
        break;
      case "sequel":
        label = "Sequel";
        break;
      case "prequel":
        label = "Prequel";
        break;
      default:
        label = prettyLabel(d.node.format) || "Entry";
    }
    out.set(d.node.id, { label, kind: d.kind, season: d.season, part: d.part });
  }
  return out;
}

/**
 * The franchise of one anime: every season, part, movie and OVA connected to it, in release order, each named by the
 * rules above, with no duplicates. `chain` is the prequel/sequel walk; `edges` are the direct neighbours of the page's
 * anime. A TV entry that AniList files as a side story (or alternative) but whose title says it is a part or season of
 * this same series is brought in; a spin-off never is.
 */
export function buildFranchise(
  me: FranchiseNode,
  chain: FranchiseNode[] | undefined,
  edges: FranchiseEdge[],
): FranchiseItem[] {
  const pool = new Map<number, FranchiseNode>();
  const direct = edges
    .filter((e) => e.relationType === "PREQUEL" || e.relationType === "SEQUEL")
    .map((e) => e.node);
  for (const n of chain?.length ? chain : direct) pool.set(n.id, n);
  pool.set(me.id, me);

  for (const e of edges) {
    const n = e.node;
    if (!e.relationType || !PROMOTABLE.has(e.relationType) || pool.has(n.id)) continue;
    if (!isTv(n) || !isSeasonLike(n.title)) continue;
    if ([...pool.values()].some((p) => sameSeries(p.title, n.title))) pool.set(n.id, n);
  }

  const sorted = [...pool.values()].sort((a, b) => {
    const byDate = dateKey(a.startDate) - dateKey(b.startDate);
    if (byDate) return byDate;
    // Same day (or both unknown): put "Part 1" before "Part 2", then keep a steady order.
    const pa = parseBestTitle(a.title, titleOf(a));
    const pb = parseBestTitle(b.title, titleOf(b));
    return (pa.season ?? 0) - (pb.season ?? 0) || (pa.part ?? 0) - (pb.part ?? 0) || a.id - b.id;
  });
  const names = classifyFranchise(sorted);
  const here = sorted.findIndex((n) => n.id === me.id);
  let lastSeason = 0;
  const firstShow = sorted.find(isTv) ?? sorted[0];
  const firstTitle = firstShow ? titleOf(firstShow) : "";
  const nameSeason = seasonNamer(firstTitle);
  return sorted.map<FranchiseItem>((node, i) => {
    const named = names.get(node.id)!;
    const current = node.id === me.id;
    const badge = current ? "Current" : i < here ? "Prequel" : "Sequel";
    // An unmarked TV entry before the page's anime is a prequel, after it a sequel.
    const kind = named.kind === "sequel" && badge === "Prequel" ? "prequel" : named.kind;
    const label = named.label === "Sequel" && kind === "prequel" ? "Prequel" : named.label;
    if (named.season) lastSeason = named.season;
    // "Kouhen" (second half) titles carry no season number: attach them to the season before.
    if (lastSeason && !named.season && isTv(node) && /kouhen|後編/i.test(allTitles(node))) {
      return { id: node.id, node, current, badge, label: `Season ${lastSeason} Part 2`, kind: "part" as const, season: lastSeason, part: 2 };
    }
    // AniList has no season numbers: count main TV entries in release order and keep the arc name.
    if (isTv(node) || isMainWeb(node.format, titleOf(node), firstTitle)) {
      // Series continued under new names (Naruto Shippuden) keep the first show's name too.
      const renamed = node.id === firstShow?.id && sorted.some((n) => /shippu+den|next generations/i.test(titleOf(n)));
      const numbered = nameSeason(titleOf(node));
      const name = renamed ? { label: titleOf(node), season: null, part: null } : numbered;
      if (name) return { id: node.id, node, current, badge, label: name.label, kind: "season" as const, season: name.season, part: name.part };
    }
    if (node.format === "MOVIE") {
      // Movie name only: drop the series name in front of it.
      const full = titleOf(node);
      const short = full.split(/:| - | –/).pop()!.replace(/^.*Kimetsu no Yaiba\s*/i, "").replace(/the movie\W*/i, "").trim();
      return { id: node.id, node, current, badge, label: short.length > 3 ? short : full, kind, season: named.season, part: named.part };
    }
    return { id: node.id, node, current, badge, label, kind, season: named.season, part: named.part };
  });
}

/* ------------------------------------------------------------------ the shared model */

export type FranchiseModel = {
  /** Everything in the franchise, in release order (the "Show" row). */
  items: FranchiseItem[];
  /** True seasons and parts only (the Seasons panel). */
  seasons: FranchiseItem[];
  /** Everything else that is related, without duplicates and without the page's own anime. */
  related: RelatedItem[];
  /** Recommendations that are not already shown as a season, part or related title (and not the page's anime). */
  recs: MediaCard[];
  /** The entry that comes right after the page's anime, with what kind of step it is. */
  next: FranchiseItem | null;
};

export const isSeasonish = (item: Pick<FranchiseItem, "kind">) => item.kind === "season" || item.kind === "part";

/**
 * One place that turns AniList's data into seasons / parts / related / recommendations, so the details page and the
 * player page show the same thing.
 */
export function buildFranchiseModel(
  me: FranchiseNode,
  chain: FranchiseNode[] | undefined,
  edges: FranchiseEdge[],
  recommendations: MediaCard[],
): FranchiseModel {
  const items = buildFranchise(me, chain, edges).filter((i) => i.current || isReleased(i.node));
  // Main story, in release order: seasons, parts and story movies. Recap/compilation films go to Related.
  const seasons = items.filter((i) => isSeasonish(i) || isTv(i.node) || (i.kind === "movie" && !isCompilation(i.node)));
  const shownAsSeason = new Set(seasons.map((s) => s.id));

  const related: RelatedItem[] = [];
  const seen = new Set<number>([me.id]);
  const push = (node: FranchiseNode, relation: string, format: boolean) => {
    if (seen.has(node.id) || !isReleased(node)) return;
    seen.add(node.id);
    const kind = prettyLabel(node.format);
    related.push({
      id: node.id,
      node,
      relation,
      note: format && kind && node.format !== "TV" && node.format !== "TV_SHORT" ? `${kind} · ${relation}` : relation,
    });
  };
  // Franchise entries that are not seasons/parts (movies, OVAs, specials, unmarked sequels), named by what they are.
  for (const item of items) {
    if (item.current || shownAsSeason.has(item.id) || item.node.format === "MUSIC") continue;
    push(item.node, item.badge, true);
  }
  // Direct AniList relations (side stories, spin-offs, alternatives, summaries...), named by the relation type.
  for (const edge of edges) {
    if (!isRelatedRelation(edge.relationType) || shownAsSeason.has(edge.node.id)) continue;
    push(edge.node, prettyLabel(edge.relationType), true);
  }

  const claimed = new Set<number>([me.id, ...items.map((i) => i.id), ...related.map((r) => r.id)]);
  const recs = recommendations.filter((m) => !claimed.has(m.id));

  const here = items.findIndex((i) => i.current);
  const next = here >= 0 ? (items.slice(here + 1).find((i) => i.node.format !== "MUSIC") ?? null) : null;
  return { items, seasons, related, recs, next };
}

/** Heading for the "what comes next" card: only a real season is called a season. */
export function nextHeading(next: Pick<FranchiseItem, "kind">): string {
  return next.kind === "season" ? "Next season" : next.kind === "part" ? "Next part" : "What comes next";
}
