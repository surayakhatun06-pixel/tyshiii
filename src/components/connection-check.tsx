import { useEffect, useRef, useState } from "react";

import { diagnoseAccountFirebase, type DiagnosisLine } from "@/lib/account-diagnose";

/** Shows which step of the Firebase connection is broken. `auto` runs it as soon as it appears. */
export function ConnectionCheck({ auto = false }: { auto?: boolean }) {
  const [lines, setLines] = useState<DiagnosisLine[] | null>(null);
  const [running, setRunning] = useState(false);
  const started = useRef(false);

  const run = () => {
    setRunning(true);
    void diagnoseAccountFirebase()
      .then(setLines)
      .catch(() => setLines([{ ok: false, title: "Check failed", detail: "The check itself could not run in this browser." }]))
      .finally(() => setRunning(false));
  };

  useEffect(() => {
    if (auto && !started.current) {
      started.current = true;
      run();
    }
  }, [auto]);

  return (
    <div className="mt-3">
      <button type="button" onClick={run} disabled={running} className="min-h-10 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50">{running ? "Checking…" : "Run connection check"}</button>
      {lines && (
        <ul className="mt-3 space-y-2 text-xs leading-relaxed text-foreground">
          {lines.map((line, index) => (
            <li key={index} className="rounded-lg border border-border bg-background p-2.5"><strong>{line.ok ? "✓" : "✗"} {line.title}</strong><br /><span className="text-muted-foreground">{line.detail}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}
