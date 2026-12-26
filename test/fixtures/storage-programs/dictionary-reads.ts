// Dictionaries of primitives read by known and run-time keys.
const counts: Record<string, number> = {};
const names: Record<string, string> = { a: "x", b: "y" };
const flags: Record<string, boolean> = { a: true };
for (const each of ["a", "b", "a"]) { counts[each] = (counts[each] ?? 0) + 1; counts[each]! += 2; }
counts.a!++;
console.log(counts.a! + 1, counts.b, counts.zz, counts["zz"] === undefined, names.a?.length, names.q?.length, `${names.b}`, flags.a ? 1 : 2, flags.b ? 1 : 2);
const pick = (key: string): string => names[key] ?? key;
console.log(pick("a"), pick("k"), Object.keys(counts).join(), JSON.stringify(counts), typeof counts.q, typeof counts.a);
if (names.a) console.log(names.a.toUpperCase(), !names.b, !names.zz);
let total = 0; for (const key in counts) total += counts[key]!;
console.log(total, Math.max(counts.a ?? 0, counts.b ?? 0), (counts.a ?? 0) > (counts.zz ?? 5));
export {};
