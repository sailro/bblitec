interface Spot { x: number; z: number; name?: string }
interface Save { v: number; fish: Spot[]; koi?: Spot[] }
interface Flag { x: number; z: number; host?: { binding?: { release(): number }; point: Spot } }
const flags: Flag[] = [];
let released = 0;
function hang(at: Spot, bound: boolean): void {
  const point: Spot = { x: at.x + 1, z: at.z };
  flags.push({ x: at.x, z: at.z, host: { point, ...(bound ? { binding: { release: () => ++released } } : {}) } });
}
function drop(flag: Flag): void { flag.host?.binding?.release(); delete flag.host; }
function spotOf(flag: Flag): Spot { return flag.host?.point ?? flag; }
function spotFrom(value: unknown): Spot {
  const f = value as Partial<Spot>;
  if (typeof f.x !== "number" || typeof f.z !== "number") throw new TypeError("invalid fish");
  return { x: f.x, z: f.z, ...(f.name !== undefined ? { name: f.name } : {}) };
}
function migrate(d: Partial<Save>): Save {
  const rawFish = d.fish ?? d.koi ?? [];
  if (!Array.isArray(rawFish)) throw new TypeError("invalid fish collection");
  const fish = (rawFish as unknown[]).map(spotFrom);
  return { v: 2, fish };
}
function open(parsed: unknown): Save {
  const d = parsed as Partial<Save>;
  const migrated = migrate(d);
  const raw = d as Record<string, unknown>;
  const described = (key: string): boolean => raw[key] !== undefined;
  if (!described("fish") && !described("koi")) throw new TypeError("empty");
  return migrated;
}
const a = open(JSON.parse('{"v":1,"fish":[{"x":1,"z":2,"name":"a"},{"x":3,"z":4}]}'));
a.fish.forEach((f, i) => hang(f, i === 0));
console.log(flags.map((f) => spotOf(f).x).join(), flags.length);
console.log(JSON.stringify(open({ v: 3, fish: flags.map(spotOf) })));
for (const f of flags) drop(f);
console.log(released, JSON.stringify(open({ v: 3, fish: flags.map(spotOf) })));
console.log(JSON.stringify(open(JSON.parse('{"koi":[{"x":5,"z":6}]}'))));
