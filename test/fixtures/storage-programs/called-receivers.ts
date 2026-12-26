// A native object's field given a dynamic object's function: it reads the native object as its `this`, and calls its functions.
interface Perch {
    x: number;
    y: number;
}
interface Frame {
    x: number;
    read(id: number): Perch | null;
    depart(x: number): Perch;
    pick: (id: number) => number;
}
const outside: Untyped = {
    pick(this: Untyped, id: number) {
        const at = this.read(id);
        return (at ? at.x : -1) + this.depart(id).y;
    },
};
function step(frame: Frame, id: number): number {
    return frame.pick(id) + frame.depart(frame.x).x;
}
const frames: Frame[] = [
    {
        x: 1,
        read: (id) => (id > 1 ? { x: id, y: 2 } : null),
        depart: (x) => ({ x, y: x * 2 }),
        pick: outside.pick,
    },
    {
        x: 2,
        read: (id) => (id > 2 ? { x: id, y: 3 } : null),
        depart: (x) => ({ x: x + 1, y: x }),
        pick: (id) => id * 10,
    },
];
for (const frame of frames)
    console.log(
        step(frame, 1),
        step(frame, 2),
        step(frame, 3),
        JSON.stringify(frame.read(3)),
    );
interface Picker {
    x: number;
    pick: (id: number) => number;
}
const other: Untyped = {
    pick(this: Untyped, id: number) {
        return this.x + id;
    },
    late(this: Untyped, id: number) {
        return this.x * id;
    },
};
const made = (x: number, pick: Picker["pick"]): Picker => ({ x, pick });
const native: Picker = made(4, other.pick);
class Kept implements Picker {
    x = 7;
    pick(id: number): number {
        return id - this.x;
    }
}
const loose: Untyped = { x: 5, pick: other.late };
const pickers: Picker[] = [
    native,
    loose as Picker,
    new Kept(),
    JSON.parse('{"x":3}') as Picker,
];
pickers[3]!.pick = other.pick;
for (const picker of pickers) console.log(picker.pick(2), picker.x);
native.pick = other.late;
console.log(native.pick(3));
const held: unknown[] = [native, loose];
for (const each of held) console.log((each as Picker).pick(6));
interface Spot {
    x: number;
}
interface Watcher {
    x: number;
    readSpot(id: number): Spot | null;
    supportYAt(x: number, z: number, ground?: number): number;
}
const kept: unknown[] = [];
function watched(seed: number): Watcher {
    const entry = { x: seed };
    const supportYAt = (x: number, z: number, ground = seed): number =>
        x + z + ground;
    kept.push(supportYAt);
    return { x: seed, readSpot: (id) => (id > 1 ? entry : null), supportYAt };
}
function stepped(f: Watcher, next: { x: number }): number {
    Object.assign(f, next);
    return f.supportYAt(f.x, 1) + (f.readSpot(2)?.x ?? 0);
}
console.log(
    stepped(watched(3), { x: 8 }),
    stepped(watched(4), JSON.parse(`{"x":9}`)),
    watched(2).readSpot(1),
);
console.log((kept[0] as (x: number, z: number) => number)(1, 2));
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
