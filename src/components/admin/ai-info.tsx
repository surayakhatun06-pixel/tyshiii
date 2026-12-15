import { useState } from "react";

export function AiInfo({ query }: { query: string }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ text?: string; error?: string; sources?: { uri: string; title: string }[] } | null>(null);
  const [key, setKey] = useState(() => (typeof window === "undefined" ? "" : localStorage.getItem("gemini-key") ?? ""));
  const ask = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin-info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: query, key }) });
      setOut(await res.json());
    } catch {
      setOut({ error: "Couldn't reach the server." });
    }
    setBusy(false);
  };
  return (
    <div className="mt-3 space-y-2 text-xs">
      <input type="password" value={key} onChange={(e) => { setKey(e.target.value); localStorage.setItem("gemini-key", e.target.value); }} placeholder="Paste your Gemini API key (saved in this browser)" aria-label="Gemini API key" className="block h-9 w-full rounded-lg border border-border bg-surface px-3" />
      <button type="button" disabled={busy || !query.trim()} onClick={() => void ask()} className="rounded-full border border-border px-3 py-1.5 font-semibold hover:border-primary disabled:opacity-50">
        {busy ? "Searching the web…" : "Get web info with Gemini"}
      </button>
      {out?.error && <p className="text-destructive">{out.error}</p>}
      {out?.text && <p className="whitespace-pre-wrap leading-relaxed">{out.text}</p>}
      {out?.sources?.map((s) => (
        <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer" className="mr-3 text-primary underline">{s.title}</a>
      ))}
    </div>
  );
}
