/** Methods and fields called as values, by a key or past a test, and arguments a spread gives. */
{
const o = { f: 0 as unknown as ((n: number) => void) | undefined };
let n = 0;
try { o.f?.(++n); } catch { n += 10; }
console.log(n);
}
{
class C { ping(): void { console.log("called"); } }
const f = new C().ping;
f();
}
{
void Promise.resolve(() => console.log("called")).then(undefined).then((f) => f());
}
{
function run(_first?: () => void, ...tail: (() => void)[]): void { tail[0]?.(); }
const jobs: (() => void)[] = [() => {}, () => console.log("called")];
run(...jobs);
}
{
const a = [1, 2];
console.log(a["slice"](1).join(","));
const key = "push" as const;
a[key](5);
console.log(a.length);
}
