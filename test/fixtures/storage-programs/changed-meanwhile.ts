/** Tests, freezes and queries whose operands change state before they end. */
{
const x = { n: 1 };
try { x.n = (Object.freeze(x), 2); console.log("stored"); } catch (e) { console.log(e instanceof TypeError); }
console.log(x.n);
}
{
interface Opt { n?: number; name: string }
function clear(o: Opt): void { delete o.n; }
function read(o: Opt): void {
    if (typeof o.n === "number") {
        clear(o);
        console.log(o.n === undefined, String(o.n));
    }
}
read({ n: 1, name: "a" });
const list: Opt[] = [{ n: 1, name: "a" }, { n: 2, name: "b" }];
for (const o of list) {
    if (typeof o.n !== "number") continue;
    for (let i = 0; i < 2; i++) { console.log(o.n * 2, `${o.n}`); clear(o); }
}
}
{
let calls = 0;
const tags = new Set<string>();
tags.add("x");
const map = new Map<string, number>([["x", 1]]);
function read(): ReadonlySet<string | undefined> { calls++; return tags; }
function readMap(): ReadonlyMap<string | undefined, number> { calls++; return map; }
function check(key?: string): boolean { return read().has(key); }
function get(key?: string): number | undefined { return readMap().get(key); }
console.log(check(), get(), check("x"), get("x"));
console.log(calls);
}
