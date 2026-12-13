import { parseTmdbLinks, type TmdbLinks } from "@/lib/cloud-episodes";
import { firebaseConfigured, getDb } from "@/lib/firebase";

/**
 * The TMDB UNIVERSAL links (doc: separate links for series and for movies).
 * Two sets, kept in one small document siteConfig/tmdbUniversal (anyone can read, only admins can write):
 *   series -> patterns with {tmdbId} {season} {episode}
 *   movie  -> patterns with {tmdbId} only
 * Every imported TMDB title that has no links of its own uses the set for its kind, so changing a
 * universal link later fixes every series (or every movie) at once.
 */
export type TmdbUniversal = { series: TmdbLinks | undefined; movie: TmdbLinks | undefined };

let cached: Promise<TmdbUniversal> | null = null;

export function readTmdbUniversal(force = false): Promise<TmdbUniversal> {
  if (!firebaseConfigured) return Promise.resolve({ series: undefined, movie: undefined });
  if (!cached || force) {
    cached = (async () => {
      try {
        const [{ doc, getDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
        const data = (await getDoc(doc(db, "siteConfig", "tmdbUniversal"))).data();
        return { series: parseTmdbLinks(data?.series), movie: parseTmdbLinks(data?.movie) };
      } catch {
        return { series: undefined, movie: undefined };
      }
    })();
  }
  return cached;
}

export async function saveTmdbUniversal(kind: "series" | "movie", links: TmdbLinks | undefined) {
  if (!firebaseConfigured) throw new Error("Firebase isn't configured for this site yet.");
  const current = await readTmdbUniversal(true);
  const next = { ...current, [kind]: links };
  const [{ doc, setDoc }, db] = await Promise.all([import("firebase/firestore"), getDb()]);
  await setDoc(doc(db, "siteConfig", "tmdbUniversal"), {
    series: next.series ?? { servers: [] },
    movie: next.movie ?? { servers: [] },
    updatedAt: Date.now(),
  });
  cached = Promise.resolve(next);
}
