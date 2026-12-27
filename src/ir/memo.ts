/** The value `map` holds for `key`, made by `make` and kept the first time. */
export function memo<K, V>(map: Map<K, V>, key: K, make: () => V): V {
    let found = map.get(key);
    if (found === undefined) map.set(key, (found = make()));
    return found;
}
