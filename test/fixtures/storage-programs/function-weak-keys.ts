{
interface Plan { portals: number[] }
interface Layout { len: number; stations: number[]; other?: string }
let batch: WeakMap<object, WeakMap<object, Map<string, Plan>>> | null = null;
let builds = 0;
function plan(layout: Pick<Layout, "len" | "stations">, width: number, groundYAt: (x: number, z: number) => number, side = 0): Plan {
  let memo: Map<string, Plan> | null = null; const key = `${width}|${side}`;
  if (batch) {
    let bySampler = batch.get(layout); if (!bySampler) { bySampler = new WeakMap(); batch.set(layout, bySampler); }
    let byArgs = bySampler.get(groundYAt); if (!byArgs) { byArgs = new Map(); bySampler.set(groundYAt, byArgs); }
    const hit = byArgs.get(key); if (hit) return hit; memo = byArgs;
  }
  builds++;
  const made: Plan = { portals: layout.stations.map((s) => groundYAt(s, layout.len)) };
  memo?.set(key, made); return made;
}
let probes = 0;
const layout: Layout = { len: 2, stations: [1, 2, 3] };
const counting = () => { probes++; return 0; };
batch = new WeakMap();
const first = plan(layout, 2, counting), after = probes, second = plan(layout, 2, counting);
console.log(first === second, probes === after, builds);
const other = (x: number, z: number) => x + z;
console.log(plan(layout, 2, other).portals.join(), builds, plan(layout, 2, other) === plan(layout, 2, other), builds);
interface World { ground: { yAt(x: number, z: number): number } }
const world: World = { ground: { yAt: (x, z) => x * z } };
console.log(plan(layout, 3, world.ground.yAt) === plan(layout, 3, world.ground.yAt), builds);
function consumers(yAt: (x: number, z: number) => number): boolean { return plan(layout, 4, yAt) === plan(layout, 4, yAt); }
console.log(consumers(other), consumers((x) => x), builds);
batch = null; console.log(plan(layout, 2, other) === plan(layout, 2, other), builds);
const tags = new WeakMap<() => number, string>(), seen = new WeakSet<object>();
const make = (n: number) => () => n;
const one = make(1), two = make(2); tags.set(one, "one"); tags.set(two, "two");
const held: { run: () => number; any: unknown } = { run: one, any: two };
console.log(tags.get(one), tags.get(held.run), tags.get(held.any as () => number), tags.has(make(1)), tags.delete(one), tags.get(one));
seen.add(one); seen.add(held); console.log(seen.has(held.run), seen.has(two), seen.has(held));
}
{
const cache = new WeakMap<object, number>();
function sampler(x: number): number { return x * 2; }
function get(f: (x: number) => number): number { const hit = cache.get(f); if (hit !== undefined) return hit; const v = f(3); cache.set(f, v); return -v; }
console.log(get(sampler), get(sampler));
const only = new WeakMap<() => void, string>(); let n = 0; const run = () => { n++; };
only.set(run, "run"); run(); console.log(only.get(run), n);
class Host { readonly f = (x: number) => x + 1; m(x: number): number { return x; } }
const h = new Host(); console.log(get(h.f), get(h.f), get(h.m), get(h.m));
}
export {};
