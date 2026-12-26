interface P {
    x: number;
    z: number;
}
const maybe = (n: number): P | undefined =>
    n > 5 ? undefined : { x: n, z: n };
const list: (P | undefined)[] = [maybe(1), maybe(7), maybe(2)];
const expanded: P[] = [];
for (const p of list) if (p) expanded.push(p);
const first = [list[0]!, ...expanded];
const pieces: P[][] = [];
pieces.push(expanded.slice(0, 1));
pieces.push(expanded.slice(1));
const stations = [...expanded.slice(1, 2), ...expanded.slice(0, 1)];
stations.push({ ...stations[0]! });
const kept = list.slice(0, 2);
const whole = list.filter((p) => p !== undefined) as P[];
const sliced = whole.slice().sort((a, b) => b.x - a.x);
console.log(
    first.length,
    pieces.map((p) => p.length).join(),
    stations.map((s) => s.x).join(),
    kept.length,
    kept[1] === undefined,
    whole.map((p) => p.x).join(),
    sliced[0]!.x,
    [...sliced, ...kept].length,
);
const joined = (rows: P[]): number => rows.reduce((n, p) => n + p.x, 0);
console.log(joined(stations), joined(whole), joined(pieces[0]!));

export {};
