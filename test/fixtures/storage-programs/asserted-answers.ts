// A function asserted to answer a number may answer nothing: what reads it reads undefined.
interface Host { sample(i: number, dst: number[]): number }
interface Animal { host: Host; index: number; tick: number | undefined; herd: { a: number; b: number } }
const update = (x: Animal, out: number[]): void => { x.tick = x.host.sample(x.index, out); };
const good: Animal = { host: { sample: (i, dst) => { dst.push(i); return 5; } }, index: 1, tick: undefined, herd: { a: 1, b: 2 } };
const bad = { host: { sample: (i: number, dst: number[]) => { dst.push(i); } }, index: 2, herd: { a: 1 } } as unknown as Animal;
for (const each of [good, bad]) { const out: number[] = []; update(each, out); console.log(out.join(), each.tick === undefined, each.herd.a, each.herd.b === undefined); }
