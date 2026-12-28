/** What a proxy hands its traps, and what it forwards to its target. */
type Bag = Record<string, unknown>;
const target: Bag = { a: 1 };
const seen: string[] = [];
const proxy: Bag = new Proxy(target, {
    get(held, key: string, receiver) { seen.push(`get ${key} ${receiver === proxy}`); return held[key]; },
    set(held, key: string, value, receiver) { held[key] = value; return receiver === proxy; },
});
proxy.a = 2;
console.log(proxy.a, target.a, seen.join());
Object.defineProperty(proxy, "z", { value: 5, enumerable: true, configurable: true });
Object.defineProperty(proxy, "got", { get() { return 7; }, configurable: true });
console.log(target.z, proxy.z, target.got, Object.keys(target).join(), Object.keys(proxy).join());
const plain: Bag = new Proxy(target, {});
plain.a = 3;
Object.defineProperty(plain, "w", { value: 6 });
console.log(target.a, plain.a, target.w, "w" in plain, delete plain.z, "z" in target);
const self: Bag = { n: 1, get twice() { return (this.n as number) * 2; } };
const inherited: Bag = new Proxy(self, { get(held, key: string) { return key === "n" ? 21 : held[key]; } });
console.log(inherited.n, inherited.twice);
export {};
