type Slit = { id: number; x: number };
interface View { slits: ReadonlyMap<string, readonly Slit[]>; add(key: string, x: number): void }
function create(): View {
  const slits = new Map<string, Slit[]>();
  let seq = 1;
  const entries = function* (): IterableIterator<[string, readonly Slit[]]> {
    for (const [key, list] of slits) yield [key, Object.freeze([...list])];
  };
  const values = function* (): IterableIterator<readonly Slit[]> {
    for (const list of slits.values()) yield Object.freeze([...list]);
  };
  const view = Object.freeze({
    get size() { return slits.size; },
    get(key: string) { const list = slits.get(key); return list ? Object.freeze([...list]) : undefined; },
    has(key: string) { return slits.has(key); },
    keys() { return slits.keys(); },
    values,
    entries,
    forEach(callback: (value: readonly Slit[], key: string, map: ReadonlyMap<string, readonly Slit[]>) => void, thisArg?: unknown) {
      for (const [key, list] of entries()) callback.call(thisArg, list, key, view);
    },
    [Symbol.iterator]: entries,
  }) as ReadonlyMap<string, readonly Slit[]>;
  return { slits: view, add(key, x) { const l = slits.get(key) ?? []; l.push({ id: seq++, x }); slits.set(key, l); } };
}
const made = create();
made.add("a", 1); made.add("a", 2); made.add("b", 3);
console.log(made.slits.size, made.slits.has("a"), made.slits.get("a")?.length);
function late(view: ReadonlyMap<string, readonly Slit[]>): number { let n = 0; for (const [key, list] of view) n += key.length + list.length; return n; }
const api: { probe?: () => number } = {};
if (Math.random() > 2) api.probe = () => late(made.slits);
console.log(api.probe?.() ?? "none");

export {};
