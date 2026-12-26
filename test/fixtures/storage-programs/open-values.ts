// What places whose type says nothing hold: null apart from undefined, a view of bytes, a library's array beside one of the program's.
class Held {
    constructor(private readonly actual: unknown) {}
    isNull(): boolean {
        return this.actual === null;
    }
    isMissing(): boolean {
        return this.actual === undefined;
    }
    first(): string {
        const held = this.actual;
        return Array.isArray(held) ? typeof held[0] + String(held[0]) : "none";
    }
    text(): string {
        return JSON.stringify([this.actual]);
    }
}
interface Op {
    anchor: number;
    value: number;
}
function applied(ops: readonly Op[], op: Op): Op[] | null {
    return op.anchor === 0 ? null : [...ops, op];
}
function found(ops: readonly Op[], anchor: number): Op | undefined {
    return ops.find((each) => each.anchor === anchor);
}
const refused = new Held(applied([], { anchor: 0, value: 3 }));
const kept = new Held(applied([], { anchor: 2, value: 3 }));
const missing = new Held(found([{ anchor: 1, value: 5 }], 4));
console.log(refused.isNull(), refused.isMissing(), refused.text());
console.log(kept.isNull(), kept.isMissing(), kept.text());
console.log(missing.isNull(), missing.isMissing(), missing.text());

function same(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    const [a, b] = [left as unknown[], right as unknown[]];
    return a.length === b.length && a.every((each, at) => same(each, b[at]));
}
class Compared {
    constructor(private readonly actual: unknown) {}
    to(value: unknown): boolean {
        return same(this.actual, value);
    }
}
const compared = (actual: unknown): Compared => new Compared(actual);
const channels = { drag: (by: number) => by > 0, lift: (by: number) => by > 1 };
const target = { height: 3 };
console.log(channels.drag(1), channels.lift(1));
console.log(compared(Object.keys(channels)).to(["drag", "lift"]));
console.log(compared([target.height, 4]).to([3, 4]));
console.log(new Held(Object.keys(channels)).first(), new Held([7]).first());

const bytes = new ArrayBuffer(16);
const view = new DataView(bytes);
view.setFloat32(0, 1.5, true);
view.setUint32(4, 7, true);
new Uint16Array(bytes, 8, 2).set([500, 400]);
console.log(view.getFloat32(0, true), view.getUint32(4, true));
console.log(new DataView(bytes).getUint16(8, true), view.byteLength);
