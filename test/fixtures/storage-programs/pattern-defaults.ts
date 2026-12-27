// Destructuring defaults: the value read after the test is there, or null where its type allows it.
interface Options {
    seatY?: boolean | undefined;
    other?: number | null;
    name?: string;
    at?: { x: number };
    list?: number[];
}
function seat(options: Options = {}): string {
    const {
        seatY = true,
        other = 3,
        name = "n",
        at = { x: 9 },
        list = [1],
    } = options;
    return [seatY, other, name, at.x, list.length].join(",") + (other === null);
}
function lane([dx, dy, yaw = 0]: readonly [number, number, number?]): number {
    return dx + dy + yaw;
}
let given: string;
let count: number;
({ name: given = "z", other: count = 5 } = { name: undefined } as {
    name?: string | undefined;
    other?: number;
});
console.log(
    seat(),
    seat({ seatY: false, other: null }),
    seat({ other: 4, name: "m", at: { x: 1 }, list: [] }),
    seat({ seatY: undefined }),
);
console.log(lane([1, 2]), lane([1, 2, 3]), given, count);
