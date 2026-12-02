import { useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { AdminHeader, panel } from "@/components/admin/ui";
import { firebaseConfigured } from "@/lib/firebase";
import { FEATURES, readSiteFeatures, saveSiteFeatures, type FeatureFlags } from "@/lib/site-features";
import { cn } from "@/lib/utils";

/** Admin > Features: turn website features on or off for everyone. */
export function FeaturesView() {
  const [draft, setDraft] = useState<FeatureFlags>(() => Object.fromEntries(FEATURES.map((f) => [f.key, true])) as FeatureFlags);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void readSiteFeatures()
      .then((saved) => active && saved && setDraft(saved))
      .catch(() => active && toast.error("Couldn't load the saved features."))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  async function save(next: FeatureFlags, message: string) {
    setBusy(true);
    try {
      await saveSiteFeatures(next);
      setDraft(next);
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  const disabled = !firebaseConfigured || loading || busy;
  return (
    <>
      <AdminHeader title="Features" subtitle="Turn website features on or off for everyone. Changes reach visitors the next time a page opens." />
      <div className="space-y-4">
        <section className={cn(panel, "divide-y divide-border/60 !p-0")}>
          {FEATURES.map((f) => {
            const on = draft[f.key];
            return (
              <button
                key={f.key}
                type="button"
                role="switch"
                aria-checked={on}
                disabled={loading}
                onClick={() => setDraft((d) => ({ ...d, [f.key]: !d[f.key] }))}
                className="flex min-h-16 w-full items-center justify-between gap-4 px-4 py-3 text-left"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{f.label}</span>
                  <span className="block text-xs text-muted-foreground">{f.hint}</span>
                </span>
                <span aria-hidden className={cn("relative h-7 w-12 shrink-0 rounded-full transition", on ? "bg-primary" : "bg-surface-2")}>
                  <span className={cn("absolute top-1 size-5 rounded-full bg-white transition-all", on ? "left-6" : "left-1")} />
                </span>
              </button>
            );
          })}
        </section>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void save(draft, "Saved. The features are updated for everyone.")}
            disabled={disabled}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save for everyone
          </button>
          <button
            type="button"
            onClick={() => void save(Object.fromEntries(FEATURES.map((f) => [f.key, true])) as FeatureFlags, "Everything is on again.")}
            disabled={disabled}
            className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold hover:bg-surface-2 disabled:opacity-50"
          >
            Turn everything on
          </button>
        </div>
        {!firebaseConfigured && <p className="text-xs text-amber-300">Connect Firebase to save features for all visitors.</p>}
      </div>
    </>
  );
}
