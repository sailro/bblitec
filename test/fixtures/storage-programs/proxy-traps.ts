/** What a proxy hands its traps, and what it forwards to its target. */
const target: any = { a: 1 };
const seen: string[] = [];
const proxy: any = new Proxy(target, {
    get(held: any, key: any, receiver: any) { seen.push(`get ${String(key)} ${receiver === proxy}`); return held[key]; },
    set(held: any, key: any, value: any, receiver: any) { held[key] = value; return receiver === proxy; },
});
proxy.a = 2;
console.log(proxy.a, target.a, seen.join());
Object.defineProperty(proxy, "z", { value: 5, enumerable: true, configurable: true });
Object.defineProperty(proxy, "got", { get() { return 7; }, configurable: true });
console.log(target.z, proxy.z, target.got, Object.keys(target).join(), Object.keys(proxy).join());
const plain: any = new Proxy(target, {});
plain.a = 3;
Object.defineProperty(plain, "w", { value: 6 });
console.log(target.a, plain.a, target.w, "w" in plain, delete plain.z, "z" in target);
const self: any = { n: 1, get twice() { return this.n * 2; } };
const inherited: any = new Proxy(self, { get(held: any, key: any) { return key === "n" ? 21 : held[key]; } });
console.log(inherited.n, inherited.twice);
export {};
