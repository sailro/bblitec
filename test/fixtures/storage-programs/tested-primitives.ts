type ConstantValue = number | string | number[];
interface Def { kind: string; constants: Readonly<Record<string, ConstantValue>> }
const parse = (text: string): Def => {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const out: Record<string, ConstantValue> = {};
    for (const [k, v] of Object.entries(raw.constants as Record<string, unknown>)) out[k] = Array.isArray(v) ? v.map((x) => x as number) : (v as ConstantValue);
    return { kind: raw.kind as string, constants: out };
};
function requireConst(def: Def, name: string): number {
    const v = def.constants[name];
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${def.kind} ${name}`);
    return v;
}
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
interface Tuning { a: number; b: number; e?: number; name: string; sum: number }
const tune = (def: Def, raw: Record<string, unknown>): Tuning => ({
    a: requireConst(def, "a"), b: requireConst(def, "b") * 2,
    ...(typeof raw.e === "number" && raw.e >= 0 ? { e: raw.e } : {}),
    name: typeof raw.name === "string" ? raw.name : "none",
    sum: finite(raw.s) ? raw.s : -1,
});
const def = parse('{"kind":"human","constants":{"a":1.5,"b":2,"c":"x","d":[1,2]}}');
const all = [tune(def, JSON.parse('{"e":4,"name":"n","s":3}')), tune(def, JSON.parse('{"e":"4","name":5}')), tune(def, JSON.parse('{"e":-1,"s":null}'))];
let n = 0;
for (const t of all) n += t.a * t.b + (t.e ?? 0) + t.sum + t.name.length;
console.log(n, JSON.stringify(all), all[1]!.e === undefined, "e" in all[1]!);
for (const k of ["c", "d", "zz"]) try { console.log(requireConst(def, k)); } catch (e) { console.log((e as Error).message); }
let w: unknown = JSON.parse("7");
if (typeof w === "number") { console.log(w + 1); w = JSON.parse('"t"'); console.log(typeof w); }
const o = JSON.parse('{"x":3}') as { x: unknown };
if (typeof o.x === "number") { const list: number[] = [o.x]; const f = () => typeof o.x; console.log(list[0]! * 2, f()); }
export {};
