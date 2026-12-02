import { useMemo } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";

import type { MediaDetail } from "@/lib/anilist";
import { isCustomId } from "@/lib/cloud-episodes";
import { applyOverride } from "@/lib/custom-series";
import { firebaseConfigured } from "@/lib/firebase";
import { animeDocQuery, mediaQuery } from "@/lib/queries";

/**
 * THE anime record for the anime pages (details and player both read it, so the title and artwork cannot differ):
 *  - The page's query already returns AniList's record with its verified TMDB identity applied (TMDB's title and
 *    picture first; AniList only when there is no confident TMDB match). See anime-identity.ts.
 *  - Details an admin edited by hand (title, poster, banner, about, genres) are layered on top and always win. The
 *    route loader fetched that document together with the page, so it is normally already here on the first paint.
 * Custom series are built entirely from Firestore.
 */
export function useMedia(id: number): MediaDetail {
  const { data } = useSuspenseQuery(mediaQuery(id));
  const custom = isCustomId(id);
  const override = useQuery({
    ...animeDocQuery(id),
    enabled: !custom && firebaseConfigured && typeof window !== "undefined",
    retry: false,
  });
  return useMemo(() => {
    if (custom) return data;
    const merged = applyOverride(data, override.data);
    return override.data?.edited && merged.artwork
      ? { ...merged, artwork: { ...merged.artwork, source: "edited" as const } }
      : merged;
  }, [custom, data, override.data]);
}
