/**
 * Hand-set dub counts for the rare FINISHED partial dubs that the public lists cannot describe exactly.
 * Key = AniList id, value = how many episodes are dubbed (0 = no dub). It always wins over every data source.
 *
 * Add an entry only after checking it yourself, for example:  263: 75,   // <title>: first 75 episodes dubbed
 * (You can also set a count without redeploying: Admin > More > "Dub episodes". Those numbers are merged on top
 * of this map.)
 */
export const DUB_OVERRIDES: Readonly<Record<number, number>> = {};
