// An object of values by number, given to a place already made, takes a number its literal does not name.
const make = () => {
  const world = { on: false, rolls: {} as Record<number, number[]>, days: [] as number[] };
  const env = { roll: (day: number) => { world.days.push(day); const queue = (world.rolls[day] ?? []).slice(); return () => queue.shift() ?? 1; } };
  return { env, world };
};
const a = make();
a.world.rolls = { 0: [0.9] };
a.world.rolls[2] = [0.5, 0.25];
const r = a.env.roll(2); console.log(r(), r(), r(), a.env.roll(0)(), a.env.roll(7)());
const b = make();
b.world.rolls = { 0: [0.1], 1: [3] };
console.log(b.env.roll(1)());
// A number that names no field reads as undefined, whatever the fields hold.
const lists: Record<number, readonly number[]> = { 0: [0.9], 1: [0.1, 0.5] };
const counts: Record<number, number> = { 0: 0, 1: 5 };
const names: Record<number, string> = { 0: "", 2: "b" };
const mixed: Record<number, number | string> = { 0: 0, 1: "a" };
for (const at of [0, 1, 2, 9]) {
    console.log(lists[at] !== undefined, counts[at] === undefined, names[at] ?? "none", counts[at] ?? "none", mixed[at] ?? "none", String(lists[at]?.length));
}
