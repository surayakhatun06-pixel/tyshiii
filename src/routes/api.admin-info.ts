import { createFileRoute } from "@tanstack/react-router";

/** Admin title lookup: Gemini with Google Search. The key stays on the server (GEMINI_API_KEY in .env). */
export const Route = createFileRoute("/api/admin-info")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get("origin");
        if (origin && new URL(origin).host !== new URL(request.url).host) return Response.json({ error: "Not allowed." }, { status: 403 });
        try { process.loadEnvFile?.(); } catch { /* the host already provides the variables */ }
        const body = (await request.json()) as { q?: string; key?: string };
        const key = body.key?.trim() || process.env.GEMINI_API_KEY;
        if (!key) return Response.json({ error: "Paste your Gemini API key first." }, { status: 400 });
        const q = body.q;
        const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            tools: [{ google_search: {} }],
            contents: [{ parts: [{ text: `Search the web and briefly describe this anime, series or movie (type, year, seasons, episodes, status, TMDB id if found). Say if unsure. Query: ${String(q ?? "").slice(0, 120)}` }] }],
          }),
        });
        const data = await res.json();
        if (!res.ok) return Response.json({ error: data?.error?.message ?? "Gemini request failed." }, { status: 502 });
        const c = data.candidates?.[0];
        return Response.json({
          text: (c?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join(""),
          sources: (c?.groundingMetadata?.groundingChunks ?? []).flatMap((g: { web?: { uri: string; title: string } }) => (g.web ? [g.web] : [])),
        });
      },
    },
  },
});
