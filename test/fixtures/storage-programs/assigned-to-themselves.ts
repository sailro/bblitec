/** A variable assigned to itself: `var p = p` on a parameter, and every other place that can. */
function a(p: number): number { var p = p; return p + 1; }
function b(p: string | undefined): string { var p = p; return String(p); }
function c(p: { n: number }): number { var p = p; p.n++; return p.n; }
function d(p: number[]): number { var p = p; var q = p; q.push(1); return p.length; }
function e(p: number): () => number { var p = p; return () => p++; }
function f(p = 3): number { var p = p; p *= 2; return p; }
function g(...p: number[]): number { var p = p; return p.length; }
function h(p: number): number { var p = (p); var p = p, r = p; return p + r; }
function i(p: unknown): string { var p = p; return typeof p; }
function j(p: number): number { p = p; return p; }
function k(): string { var u: number | undefined = u; return String(u); }
function l(p: number, q: number): number { var p = q, q = p; return p * 10 + q; }
function m(p: string): string { var p = p as string; p += "!"; return p!; }
function n(o: { v: number }): number { o.v = o.v; return o.v; }
class K { v = 1; #w = 2; same(): number { this.v = this.v; this.#w = this.#w; return this.v + this.#w; } }
let top = 5; top = top;
var again = 6; var again = again;
const o = { n: 1 }; const list = [1, 2]; list[0] = list[0]!;
console.log(a(1), b(undefined), b("x"), c(o), o.n, d([]), e(4)(), f(), f(5), g(1, 2), h(2), i(null), j(8), k(), l(1, 2), m("m"), n({ v: 3 }), new K().same(), top, again, list[0]);
async function later(p: number): Promise<number> { var p = p; await null; return p; }
function* gen(p: number): Generator<number> { var p = p; yield p; }
void later(7).then((v) => console.log(v)); console.log([...gen(9)].join());
for (var z = 0; z < 1; z++) { var z = z; } console.log(z);
let nan = NaN; nan = nan; console.log(nan);
class S { static s = 4; static keep(): number { S.s = S.s; S.s ??= S.s; return S.s; } }
console.log(S.keep());
function logical(p: number | undefined, q: string): string { p ??= p; p ||= p; p &&= p; q ||= q; return String(p) + q; }
console.log(logical(undefined, ""), logical(3, "x"));
function used(p: number): number { const w = (p = p) + 1; return w + (p = p); }
console.log(used(1));
const touch = (): void => { early = early; };
try { touch(); } catch (e) { console.log((e as Error).name); } let early = 1; touch(); console.log(early);
function captured(p: number): number { const f = (): void => { p = p; p++; }; f(); var p = p; return p; }
console.log(captured(1));
let swap = [1, 2]; [swap[0], swap[1]] = [swap[1]!, swap[0]!]; swap = swap; console.log(swap.join());
interface Row { u: number }
function found(p: number, rows: Row[]): string {
    const heights = new Map<number, number>([[1, 2]]);
    let q = p; q = heights.get(p) ?? q;
    let row: Row | undefined = rows[0]; row = rows.find((each) => each.u === p) ?? row;
    let kept = p; const read = (): number => { kept = heights.get(kept) ?? kept; return kept; };
    return `${q} ${row?.u} ${read()} ${read()}`;
}
console.log(found(1, []), found(2, [{ u: 1 }, { u: 2 }]), found(3, [{ u: 1 }]));
class Last { static u = 4; static keep(rows: Row[]): number { Last.u = rows.find((each) => each.u > 4)?.u ?? Last.u; return Last.u; } }
console.log(Last.keep([]), Last.keep([{ u: 5 }]), Last.keep([{ u: 1 }]));
const search = (): void => { hidden = new Map<number, number>().get(1) ?? hidden; };
try { search(); } catch (e) { console.log((e as Error).name); } let hidden = 1; search(); console.log(hidden);
