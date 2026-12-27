/** Native objects a dynamic place holds, used as the dynamic ones they stand for. */
function dynamic(value: unknown): Record<string, unknown> {
    const held: unknown[] = [value];
    return held[0] as Record<string, unknown>;
}

// Listing or testing keys reads no member.
let calls = 0;
const counted = dynamic({
    get x() {
        ++calls;
        return 1;
    },
    y: 2 as number | undefined,
});
console.log(Object.keys(counted).join(","), Object.hasOwn(counted, "x"), "x" in counted, calls);
delete counted.y;
console.log(Object.keys(counted).join(","), calls, counted.x, calls);

// A key that looks like a symbol's is a string's.
const parsed = JSON.parse('{"@@note":1,"b":2}') as Record<string, unknown>;
console.log(Object.keys(parsed).join(","), JSON.stringify(parsed));

// A typed array's index keys, spelled as strings.
const numbers = new Float32Array(2);
const view = dynamic(numbers);
const first = String(0);
view[first] = 7;
console.log(numbers[0], first in view, "2" in view, Object.keys(view).join(","));
console.log(Object.hasOwn(view, "1"), Object.hasOwn(view, "length"));

// A key is the object, however it is held.
const list = [1, 2];
const weak = new WeakMap<object, number>();
weak.set(list, 5);
console.log(weak.get(dynamic(list)), weak.has(dynamic([1, 2])));
const record = { a: 1 };
weak.set(dynamic(record), 6);
console.log(weak.get(record));
const kept = new Map<unknown, number>();
const maps: unknown[] = [new Map([[1, 2]]), new Map([[1, 2]]), list];
maps.forEach((each, index) => kept.set(each, index));
console.log(kept.get(maps[0]), kept.get(maps[1]), kept.get(list));

// Two views of one buffer read the same one.
const floats = new Float32Array(2);
const bytes = new Uint8Array(floats.buffer);
const views: unknown[] = [floats, bytes];
const buffers = new Map<unknown, number>();
buffers.set((views[0] as Float32Array).buffer, 1);
console.log(buffers.get((views[1] as Uint8Array).buffer));
