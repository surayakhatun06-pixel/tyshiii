import { createFileRoute } from "@tanstack/react-router";

const API_BASE = "https://aniplayer.xyz";
const MAX_EPISODE = 3000;

type PlaybackRequest = {
  aniId?: unknown;
  ep?: unknown;
  lang?: unknown;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

function validHostname(value: string) {
  if (value.length > 253) return false;
  const labels = value.toLowerCase().split(".");
  return (
    labels.length >= 2 &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  );
}

function allowedOrigin(origin: string | null, domain: string) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (
      process.env.NODE_ENV !== "production" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    )
      return true;
    return url.protocol === "https:" && url.hostname.toLowerCase() === domain;
  } catch {
    return false;
  }
}

export const Route = createFileRoute("/api/aniplayer/playback")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apiKey = process.env.ANIPLAYER_API_KEY?.trim() ?? "";
        const domain = process.env.ANIPLAYER_DOMAIN?.trim().toLowerCase() ?? "";

        if (!apiKey || !validHostname(domain))
          return json(
            { message: "AniPlayer is not configured on this site yet." },
            503,
          );
        if (!allowedOrigin(request.headers.get("origin"), domain))
          return json({ message: "This request did not come from the site domain." }, 403);

        let input: PlaybackRequest;
        try {
          input = (await request.json()) as PlaybackRequest;
        } catch {
          return json({ message: "The playback request was not valid JSON." }, 400);
        }

        const aniId = Number(input.aniId);
        const episode = Number(input.ep);
        const lang = input.lang;
        if (
          !Number.isSafeInteger(aniId) ||
          aniId < 1 ||
          aniId >= 900_000_000 ||
          !Number.isSafeInteger(episode) ||
          episode < 1 ||
          episode > MAX_EPISODE ||
          (lang !== "sub" && lang !== "dub")
        )
          return json({ message: "Choose a valid anime episode and audio language." }, 400);

        try {
          const upstream = await fetch(`${API_BASE}/api/playback`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${apiKey}`,
              "content-type": "application/json",
              accept: "application/json",
            },
            body: JSON.stringify({
              domain,
              aniId: String(aniId),
              ep: String(episode),
              lang,
            }),
            signal: AbortSignal.timeout(15_000),
          });
          const payload = (await upstream.json().catch(() => null)) as
            | { embedUrl?: unknown; expiresAt?: unknown; error?: unknown }
            | null;
          if (!upstream.ok) {
            const message =
              typeof payload?.error === "string"
                ? payload.error.slice(0, 240)
                : `AniPlayer returned an error (${upstream.status}).`;
            return json({ message }, upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502);
          }

          if (typeof payload?.embedUrl !== "string")
            return json({ message: "AniPlayer did not return a player link." }, 502);
          let embedUrl: URL;
          try {
            embedUrl = new URL(payload.embedUrl);
          } catch {
            return json({ message: "AniPlayer returned an invalid player link." }, 502);
          }
          if (embedUrl.protocol !== "https:")
            return json({ message: "AniPlayer returned an insecure player link." }, 502);

          return json({
            embedUrl: embedUrl.toString(),
            expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : null,
          });
        } catch {
          return json({ message: "Could not reach AniPlayer. Try again in a moment." }, 502);
        }
      },
    },
  },
});
