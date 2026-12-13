import { useEffect, useState, type ImgHTMLAttributes } from "react";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string | null | undefined;
  /** Shown if `src` fails to load (for example the AniList poster behind a TMDB one). */
  fallback?: string | null;
  /** The width/height of the picture's box (any numbers with the right ratio): reserves the space, so nothing jumps. */
  width: number;
  height: number;
  /** Above the fold: load right away. Everything else is lazy. */
  priority?: boolean;
};

/**
 * A picture that never shows a broken-image icon and never shifts the layout:
 *  - it reserves its space from width/height,
 *  - below the fold it loads lazily (above the fold it is `priority`),
 *  - if the first source fails it tries the fallback, and if that fails too it renders nothing.
 */
export function ArtImage({ src, fallback, priority = false, alt = "", ...rest }: Props) {
  const [stage, setStage] = useState(0);
  useEffect(() => setStage(0), [src, fallback]);
  const chain = [src, fallback].filter((u, i, all): u is string => Boolean(u) && all.indexOf(u) === i);
  const url = chain[stage];
  if (!url) return null;
  return (
    <img
      {...rest}
      key={url}
      src={url}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={priority ? "high" : "auto"}
      onError={() => setStage((s) => s + 1)}
    />
  );
}
