function copyGrow<
    T extends
        | Float32Array
        | Float64Array
        | Uint8Array
        | Uint32Array
        | Int32Array
        | Int8Array,
>(source: T, length: number, make: (length: number) => T): T {
    const next = make(length);
    next.set(source);
    return next;
}
const zero = (
    out: { [index: number]: number },
    matrix: ArrayLike<number>,
    at: number,
): void => {
    out[at] = matrix[at]! * 2;
    out[at + 1] = matrix[at + 1]! + 1;
};
class Store {
    private generations = new Uint32Array(0);
    private alive = new Uint8Array(0);
    private parent = new Int32Array(0);
    private depth = new Uint32Array(0);
    private pose = new Float32Array(0);
    private capacity = 0;
    grow(capacity: number): void {
        const previous = this.capacity;
        this.generations = copyGrow(
            this.generations,
            capacity,
            (n) => new Uint32Array(n),
        );
        this.alive = copyGrow(this.alive, capacity, (n) => new Uint8Array(n));
        this.parent = copyGrow(this.parent, capacity, (n) => new Int32Array(n));
        this.depth = copyGrow(this.depth, capacity, (n) => new Uint32Array(n));
        this.pose = copyGrow(
            this.pose,
            capacity * 2,
            (n) => new Float32Array(n),
        );
        this.capacity = capacity;
        for (let slot = previous; slot < capacity; slot++) {
            this.generations[slot] = 1;
            this.parent[slot] = -1;
        }
    }
    make(): number {
        if (this.capacity < 4) this.grow(4);
        this.alive[2] = 1;
        const g = (this.generations[2]! + 1) >>> 0;
        this.generations[2] = g;
        this.depth[2]!++;
        zero(this.pose, this.generations, 2);
        return g;
    }
    show(): string {
        return [
            this.generations,
            this.alive,
            this.parent,
            this.depth,
            this.pose,
        ]
            .map((a) => Array.from(a as ArrayLike<number>).join(","))
            .join("|");
    }
}
const store = new Store();
console.log(store.make(), store.make(), store.show());
const plain = [1, 2, 3, 4];
zero(plain, plain, 1);
console.log(plain.join());
if (![plain[0]!, plain[1]!].every(Number.isFinite)) console.log("bad");
else console.log("finite");
console.log(
    [...new Set(["b", "a", "c"])].sort().join(),
    [10, 9, 1].sort().join(),
    Math.max(0, ...plain.map((x) => x * 2)),
);
const lists = [[1, 2], [3]];
let idx: number | undefined = 1;
console.log(lists[idx]?.length);
console.log(["é", "z", "a", "B"].sort().join(), [3, 20, 100].sort().join());
const none: number[] = [];
console.log(
    Math.max(0, ...none),
    Math.min(5, ...plain, 0.5),
    Math.max(...none),
);
const values = [Number.NaN, 1];
console.log(Math.max(2, ...values));

export {};
