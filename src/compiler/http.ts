
/**
 * The request cache modes native fetches honour. Native transport and
 * packaged responses keep no HTTP cache, so each of these reads the network
 * or the package, as with an empty browser cache; `only-if-cached` would
 * fail there and refuses.
 */
export const CACHE_MODES: ReadonlySet<string> = new Set([
    "default",
    "no-store",
    "reload",
    "no-cache",
    "force-cache",
]);



