// Arrays a library call fills with values that may be absent, spread or pushed beside others.
interface Row {
    id: string;
    name?: string;
    size?: number;
}
const rows: Row[] = [{ id: "a", name: "one", size: 1 }, { id: "b" }];
const more: Row[] = [{ id: "c", name: "three" }];

const names = [
    ...rows.map((row) => row.name),
    ...more.filter((row) => row.id !== "z").map((row) => row.name),
];
console.log(names.length, names.map((name) => name ?? "-").join());

const mixed = [...rows.map((row) => row.id), ...rows.map((row) => row.name)];
console.log(mixed.join("|"), mixed.indexOf(undefined), mixed.includes("one"));

const unique = [...new Set(names.filter((name) => name !== undefined))];
console.log(unique.join());

const seats = (keys: readonly (string | undefined)[]): string =>
    keys.map((key, index) => `${index}${key ?? "none"}`).join(" ");
const styles = rows.map((row) => row.name);
const makers = [1, 2, 3];
const left: (string | undefined)[] = [];
const right: (string | undefined)[] = [];
for (const split of [true, false])
    if (split) {
        right.push(...styles.slice(0, 1));
        left.push(...styles.slice(1));
    } else {
        right.push(...makers.map(() => undefined));
        left.push(...styles);
    }
console.log(seats(left), "/", seats(right), "/", seats([]));
console.log(seats(makers.map(() => undefined)));

const sizes = [...rows.map((row) => row.size), ...makers];
let total = 0;
for (const size of sizes) total += size ?? 10;
console.log(total, sizes[1] === undefined, sizes.length);

export {};
