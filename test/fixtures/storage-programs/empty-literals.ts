interface Gate { x: number; z: number }
interface Rec { id?: number; gates?: Gate[]; tag: string }
const recs: Rec[] = [{ id: 1, tag: "a", gates: [{ x: 1.25, z: 2 }] }, { tag: "b" }];
const opened = Math.random() > 2 ? undefined : recs;
// An empty list beside the one an operation makes.
function parts(rec: Rec): string { const g = rec.gates; const list = g ? g.map((e) => `${e.x.toFixed(2)},${e.z}`) : []; return list.join("|"); }
console.log(parts(recs[0]!), parts(recs[1]!).length);
const ids = opened ? opened.map((r) => r.id ?? 0) : [];
console.log(ids.length, ids[0], ids.includes(0));
const xs = recs.flatMap((r) => (r.id === undefined ? [] : (r.gates ?? []).map((g) => g.x)));
console.log(xs.join());
const flags = recs.length > 5 ? [] : recs.map((r) => r.gates !== undefined);
for (const flag of flags) console.log(flag);
const none = recs.length > 5 ? recs.map((r) => r.tag) : [];
none.push("late");
console.log(none.length, none[0]!.length, JSON.stringify(none));
const grown = [];
if (recs.length > 1) grown.push({ x: 1 }); else grown.push({ x: 2 });
const either = recs.length > 5 ? [] : grown;
console.log(either.length, either[0]?.x);
const mixed = recs.length > 5 ? [] : ["s"];
mixed.push("t"); mixed.unshift("r");
console.log(mixed.join());
