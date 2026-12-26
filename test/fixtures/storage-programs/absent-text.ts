// An absent number, string or boolean joins a text as "undefined" or "null", a present one as itself.
interface Box {
    width: number;
    depth?: number;
    label?: string;
    open?: boolean;
    lid: number | null;
    note: string | null;
}
function signature(box: Box): string {
    return `b|${box.width}|${box.depth}|${box.label}|${box.open}|${box.lid}|${box.note}`;
}
const boxes: Box[] = [
    { width: 1.5, lid: null, note: null },
    { width: 2, depth: 0.1, label: "", open: false, lid: -0, note: "n" },
    {
        width: 3,
        depth: 1e21,
        label: "a label long enough to leave the short buffer of a concatenation",
        open: true,
        lid: 7,
        note: "\ud83d\ude00",
    },
];
for (const box of boxes) {
    console.log(signature(box));
    console.log("w" + box.depth + box.label + box.open);
    console.log(String(box.depth), String(box.label), String(box.open), String(box.lid));
}

// Keys added in different orders keep each its own.
interface Bag {
    a?: number;
    b?: number;
    c?: number;
}
function bag(first: boolean, second: boolean): Bag {
    const made: Bag = {};
    if (first) made.a = 1;
    if (second) made.b = 2;
    made.c = 3;
    if (!first) made.a = 4;
    made.c = 5;
    return made;
}
for (const [first, second] of [
    [true, true],
    [false, true],
    [true, false],
    [false, false],
    [true, true],
])
    console.log(Object.keys(bag(first!, second!)).join(), JSON.stringify(bag(first!, second!)));
