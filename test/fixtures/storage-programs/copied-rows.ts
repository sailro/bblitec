// Rows copied through JSON, changed, and added to lists of the program's own.
interface Tower { a: number; r: number; tint?: [number, number, number] }
const towers: Tower[] = [{ a: 1, r: 2 }, { a: 3, r: 4, tint: [1, 2, 3] }];
const projected = [0, 1, 5].flatMap((index) => {
  const current = towers[index];
  if (!current) return [];
  const copy = JSON.parse(JSON.stringify(current)) as Tower;
  copy.r += 1;
  return [copy];
});
const all = [...towers, ...projected];
let sum = 0;
for (const each of all) sum += each.a * each.r + (each.tint?.[2] ?? 0);
console.log(sum, all.length, towers[1]!.r, JSON.stringify(projected));
const doubled = [1, 2, 3].flatMap((x) => x > 1 ? [x, x * 2] : []);
console.log(doubled.join());
const copyOf = (current: Tower): Tower => { const copy = JSON.parse(JSON.stringify(current)) as Tower; copy.r += 1; return copy; };
const pushed: Tower[] = []; pushed.push(...[copyOf(towers[0]!)]);
const listed = [copyOf(towers[1]!)]; listed[0]!.a = 9;
console.log([...towers, ...pushed, ...listed].map((each) => each.a * each.r).join(), JSON.stringify(listed));
export {};
