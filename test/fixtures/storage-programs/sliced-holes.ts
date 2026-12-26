interface P {
    x: number;
    z: number;
}
const holes = (n: number): P[] => {
    const out = new Array<P>(n);
    for (let i = 0; i < n; i++) out[i] = { x: i, z: -i };
    return out;
};
const plain: P[] = [
    { x: 5, z: 5 },
    { x: 6, z: 6 },
];
const pieces: P[][] = [];
const show = (rows: readonly P[]): string => rows.map((p) => p.x).join();
const cut = (rows: readonly P[]): P[][] =>
    rows.length < 2 ? [rows.slice()] : [rows.slice(0, 1), rows.slice(1)];
for (const piece of cut(holes(3))) pieces.push(piece);
for (const piece of cut(plain)) pieces.push(piece);
console.log(pieces.map(show).join("|"));
const turned = (frame: { stations: P[] }): P[] => {
    const st = frame.stations;
    const stations = [...st.slice(1, 2), ...st.slice(0, 1)];
    stations.push({ ...stations[0]! });
    return stations;
};
console.log(
    show(turned({ stations: holes(2) })),
    show(turned({ stations: plain })),
);
const only = (rows: P[]): P[] => {
    const expanded: P[] = [{ ...rows[0]! }];
    for (const r of rows) expanded.push(r);
    return expanded.length > 1 ? expanded.slice(1) : expanded;
};
console.log(show(only(plain)), show(only(holes(2))), show(holes(4).slice(-2)));

export {};
