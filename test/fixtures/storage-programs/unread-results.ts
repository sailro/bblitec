{
interface Deps { apply(n: number): void; commit(): void; drop(n: number): boolean; track?<T>(label: string, work: () => T): T }
function wiring(deps: Deps) {
  const track = deps.track ?? (<T>(_label: string, work: () => T): T => work());
  return { publish(n: number) { track("apply", () => deps.apply(n)); }, consequence(n: number): boolean { return track("drop", () => deps.drop(n)); }, commit() { track("commit", () => deps.commit()); } };
}
const log: string[] = [];
const w = wiring({ apply: (n) => log.push(`apply ${n}`), commit: () => log.push("commit"), drop: (n) => { log.push(`drop ${n}`); return n > 1; } });
w.publish(1); console.log(w.consequence(2), w.consequence(1)); w.commit();
console.log(log.join());
}
{
function twice<T>(work: () => T): T { work(); return work(); }
const list: number[] = [];
const add = (n: number): void => { list.push(n); };
const loose: (n: number) => void = (n) => list.push(n);
const named: (n: number) => void = (n) => ({ n });
twice(() => add(1)); twice(() => loose(2)); twice(() => named(3)); console.log(twice(() => list.length > 2), twice(() => list.length), twice(() => `${list.length}`), twice(() => list).length);
const jobs: (() => void | number)[] = [() => loose(4), () => 5];
console.log(jobs.map((job) => typeof job()).length, list.join());
async function later(work: () => void | Promise<void>): Promise<string> { await work(); return "done"; }
void later(() => loose(6)).then((a) => later(async () => loose(7)).then((b) => console.log(a, b, list.length)));
}
export {};
