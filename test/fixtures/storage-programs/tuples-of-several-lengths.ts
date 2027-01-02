// Tuples whose optional elements some literals lack, and some stores add.
const t: [string, number, boolean?] = ["t", 1];
console.log(t.length, t[2], JSON.stringify(t));
t[2] = false;
console.log(t.length, t[2], JSON.stringify(t));
const u: [number, number?, number?] = [1];
u[1] ??= 5;
console.log(u.length, JSON.stringify(u));
u[2] = u[1]! + 1;
console.log(u.length, u.join());
const kept: [string, (number | undefined)?] = ["k", 3];
kept[1] = undefined;
console.log(kept.length, JSON.stringify(kept));
kept[0] = "l";
console.log(kept[0], kept.length);
const same: [number, number] = [1, 2];
same[1] += 3;
same[0]++;
console.log(same.length, JSON.stringify(same));
const one: [string, number?] = ["a"],
    two: [string, number?] = ["b", 2];
const list = [one, two];
console.log(JSON.stringify(list), list.map((each) => each[1] ?? "none").join());
for (const each of list) console.log(each.length, each[0]);
const grown = (n: number): [number, string?] => {
    const made: [number, string?] = [n];
    if (n > 1) made[1] = "more";
    return made;
};
console.log(
    JSON.stringify([grown(1), grown(2)]),
    grown(1).length + grown(2).length,
);
interface Slot {
    pair: [number, number?];
}
const slot: Slot = { pair: [1] };
slot.pair[1] = 2;
console.log(JSON.stringify(slot), slot.pair.length);
const [x, y] = slot.pair;
console.log(x, y, [...slot.pair].length);
const hop: [number, number?, number?] = [1];
hop[2] = 9;
console.log(
    hop.length,
    JSON.stringify(hop),
    hop[1] === undefined,
    1 in hop,
    2 in hop,
);
const solo: [string, number?] = ["s"],
    full: [string, number?] = ["f", 1];
const pick = (b: boolean): [string, number?] => (b ? solo : full);
console.log(JSON.stringify(pick(true)), JSON.stringify(pick(false)));
type Row = [number, string?, boolean?];
const rows: Row[] = [[1], [2, "b"], [3, "c", false]];
console.log(JSON.stringify(rows));
const names = rows.map(([id, name = "none", on]) => `${id}${name}${on}`);
console.log(names.join());
type Cell = [number, string?];
const cells: Cell[] = [[1], [2, "b"]],
    any: unknown = cells[0],
    more: unknown = cells[1];
console.log(
    any,
    more,
    1 in (any as object),
    1 in (more as object),
    Object.keys(any as object).join(),
    (more as unknown[]).length,
);
type Hole = [number, (string | undefined)?];
const holes: Hole[] = [[1], [2, undefined]];
console.log(JSON.stringify(holes));
type Frame = [number, number, (string | undefined)?, boolean?];
const frames: Frame[] = [
        [1, 2],
        [3, 4, "go"],
        [5, 6, undefined, true],
    ],
    first: unknown = frames[2],
    short: unknown = frames[0];
for (const f of frames) console.log(f[0] + f[1], f[2] ?? "-", !!f[3]);
console.log(
    JSON.stringify(frames),
    2 in (first as object),
    2 in (short as object),
    (first as unknown[]).length,
    first,
    short,
);
