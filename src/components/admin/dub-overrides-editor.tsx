import { useEffect, useState } from "react";
import { Loader2, Mic, Plus, X } from "lucide-react";
import { toast } from "sonner";

import { inputCls, panel } from "@/components/admin/ui";
import { readDubOverrides, saveDubOverrides } from "@/lib/dub-info";

/**
 * Admin: set the number of dubbed episodes by hand for one anime (by its AniList id).
 * A number set here always wins over AnimeSchedule. 0 means "no dub".
 */
export function DubOverridesEditor() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [id, setId] = useState("");
  const [count, setCount] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void readDubOverrides().then(setCounts);
  }, []);

  async function commit(next: Record<string, number>, message: string) {
    setBusy(true);
    try {
      await saveDubOverrides(next);
      setCounts(next);
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  function add() {
    const key = id.trim();
    const n = Number(count);
    if (!/^\d+$/.test(key)) return toast.error("Type the AniList id of the anime (numbers only).");
    if (!Number.isInteger(n) || n < 0) return toast.error("Type how many episodes are dubbed (0 = no dub).");
    setId("");
    setCount("");
    void commit({ ...counts, [key]: n }, `Anime ${key}: ${n} dubbed episode${n === 1 ? "" : "s"}.`);
  }

  const entries = Object.entries(counts).sort((a, b) => Number(a[0]) - Number(b[0]));

  return (
    <section className={panel}>
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Mic className="size-4" /> Dub episodes (set by hand)
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        The site reads dub information from AnimeSchedule. For an anime it gets wrong or doesn&apos;t know, type its AniList id and
        the number of dubbed episodes here. This number always wins. 0 means no dub.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder="AniList id" aria-label="AniList id" inputMode="numeric" className={`${inputCls} w-36`} />
        <input
          value={count}
          onChange={(e) => setCount(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="Dubbed episodes"
          aria-label="Dubbed episodes"
          inputMode="numeric"
          className={`${inputCls} w-44`}
        />
        <button
          type="button"
          onClick={add}
          disabled={busy}
          className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Save
        </button>
      </div>
      <ul className="mt-3 flex flex-wrap gap-2">
        {entries.length === 0 && <li className="text-xs text-muted-foreground">Nothing set by hand yet.</li>}
        {entries.map(([key, n]) => (
          <li key={key} className="inline-flex items-center gap-1 rounded-lg bg-surface-2 py-1 pl-3 pr-1 text-sm">
            #{key}: {n}
            <button
              type="button"
              aria-label={`Remove ${key}`}
              disabled={busy}
              onClick={() => {
                const next = { ...counts };
                delete next[key];
                void commit(next, `Anime ${key} removed.`);
              }}
              className="grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
