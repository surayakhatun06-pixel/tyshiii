/** A series found from any one of its entries is remembered for all of them, so every page shows the same full list. */
export async function cachedChain<T extends { id: number }[]>(id: number, load: () => Promise<T>): Promise<T> {
  const key = (n: number) => `tyshi-chain-v3-${n}`;
  const refresh = async () => {
    const data = await load();
    try {
      const saved = JSON.stringify({ at: Date.now(), data });
      for (const n of data) localStorage.setItem(key(n.id), saved);
    } catch { /* storage full */ }
    return data;
  };
  try {
    const hit = JSON.parse(localStorage.getItem(key(id)) ?? "null") as { at: number; data: T } | null;
    if (hit) {
      // Show the saved list at once; after an hour, fetch newer parts for next time.
      if (Date.now() - hit.at > 3600_000) void refresh().catch(() => undefined);
      return hit.data;
    }
  } catch { /* nothing saved */ }
  return refresh();
}
