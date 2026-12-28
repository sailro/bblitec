// A copy of what a type tells nothing of keeps every field its value has.
interface Row { fromRow: number; frameCount: number; fps: number }
interface Herd { set(i: number, a: Row, b: Row): void }
const calls: { a: unknown; b: unknown }[] = [];
const herd = {
    set: (_i: number, a: unknown, b: unknown) => {
        calls.push({ a: { ...(a as object) }, b });
    },
} as unknown as Herd;
const row: Row = { fromRow: 140, frameCount: 1, fps: 20 };
herd.set(0, row, row);
console.log(JSON.stringify(calls[0]!.a), calls[0]!.b === row);
class Pt { x = 1; y = 2; get z(): number { return 3; } }
const copy = (v: unknown): object => ({ ...(v as object), k: 1 });
console.log(JSON.stringify(copy(new Pt())), JSON.stringify(copy([4, 5])), JSON.stringify(copy({ a: "b" })), JSON.stringify(copy(null)));
