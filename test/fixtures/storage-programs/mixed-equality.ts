// `===` between a value of several kinds and one of a single kind that may be absent.
interface Stair {
    seq?: number;
    name: string | null;
    note?: string;
}

const stairs: Stair[] = [
    { seq: 9, name: "a" },
    { seq: 12, name: null, note: "n" },
    { name: "12" },
];

function found(key: string | number): string {
    return stairs
        .map((stair, index) =>
            [stair.seq === key, key === stair.name, stair.note !== key]
                .map(Number)
                .concat(index)
                .join(""),
        )
        .join(" ");
}

function absent(key: string | number | undefined | null): string {
    return stairs
        .map((stair) => [
            stair.seq === key,
            key === stair.name,
            stair.note !== key,
        ])
        .join(" ");
}

function flagged(key: string | boolean | undefined): string {
    return stairs.map((stair) => stair.seq === (key as unknown)).join(" ");
}

for (const key of [9, 12, "a", "12", "n"]) console.log(key, found(key));
for (const key of [9, "a", undefined, null]) console.log(key, absent(key));
console.log(flagged(true), flagged(undefined));
