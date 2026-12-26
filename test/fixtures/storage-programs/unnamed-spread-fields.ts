interface Opts { color: number; flat?: boolean; size?: number; name?: string }
interface Config { wood: { size: number; color?: number }; scales: Record<string, number> }
const base: Config = { wood: { size: 2 }, scales: { oak: 1.5 } };
function merge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [key, value] of Object.entries(b)) out[key] = value !== null && typeof value === "object" ? merge(a[key] as Record<string, unknown>, value as Record<string, unknown>) : value;
  return out;
}
const config = merge(base as unknown as Record<string, unknown>, JSON.parse('{"wood":{"size":3},"scales":{"elm":2}}') as Record<string, unknown>) as unknown as Config;
function make(name: string, o: Opts): string { return [name, o.flat ?? "none", o.size ?? "no", o.color].join(); }
function wheel(wood: boolean, look: { size?: number } | undefined): string { return make("w", { color: 1, ...(wood ? { flat: true } : {}), size: 9, ...(wood ? look : {}) }); }
console.log(wheel(true, config.wood), wheel(false, config.wood), wheel(true, undefined), config.scales["elm"], config.scales["oak"]);
