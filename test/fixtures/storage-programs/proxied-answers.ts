/** Proxies that answer different names, and one of an object whose getter counts its reads. */
{
interface P { x: number; y: number }
const first = new Proxy<P>({ x: 1, y: 2 }, { get(t, k) { if (k === "x") return 10; return t[k as keyof P]; }, set() { return false; }, deleteProperty() { return false; }, defineProperty() { return false; } });
const second = new Proxy<P>({ x: 1, y: 2 }, { get(t, k) { if (k === "y") return 20; return t[k as keyof P]; }, set() { return false; }, deleteProperty() { return false; }, defineProperty() { return false; } });
for (const flag of [true, false]) { const each = flag ? first : second; console.log(each.x, each.y, JSON.stringify({ ...each })); }
let n = 0;
interface Q { x: number; readonly y: number }
const target: Q = { x: 1, get y() { return ++n; } };
const proxy = new Proxy<Q>(target, { get(t, k) { if (k === "x") return 10; return t[k as keyof Q]; }, set() { return false; }, deleteProperty() { return false; }, defineProperty() { return false; } });
console.log(proxy.x, n, proxy.y, n);
}
