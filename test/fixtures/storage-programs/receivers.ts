interface A { ground: (x: number) => number; name: string; list: number[] }
interface B { ground: (x: number) => number; size: number; list: string }
const ground = (x: number): number => x * 2;
function named(this: { name: string }, x: number): string { return this.name + x; }
const a: A = { ground, name: "a", list: [1] };
const b: B = { ground, size: 3, list: "b" };
const useA = (deps: A): number => deps.ground(deps.list[0]!) + deps.name.length;
const useB = (deps: B): number => deps.ground(deps.size) + deps.list.length;
console.log(useA(a), useB(b));
const c = { name: "c", named }, d = { name: "d", named, more: 1 };
console.log(c.named(1), d.named(2));
class Base { kind = "base"; tell(): string { return `${this.kind} ${this.more()}`; } more(): string { return "m"; } plain(): number { return 4; } }
class Sub extends Base { override kind = "sub"; override more(): string { return super.more() + "s"; } }
for (const each of [new Base(), new Sub()]) console.log(each.tell(), each.plain());
const lit = { v: 2, twice() { return this.v * 2; }, one() { return 1; }, inner() { return [1, 2].map((x) => x * this.v); } };
console.log(lit.twice(), lit.one(), lit.inner().join());
export {};
