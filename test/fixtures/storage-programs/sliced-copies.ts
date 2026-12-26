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
const show = (rows: readonly P[]): string => rows.map((p) => p.x).join();
const pick = (all: boolean): P[] => (all ? holes(2) : plain.slice(1));
console.log(show(pick(true)), show(pick(false)));
const back = (n: number): string => {
    const st = holes(n);
    const copy: P[] = [...st.slice(1, 2), ...st.slice(0, 1)];
    copy.push({ ...copy[0]! });
    return JSON.stringify(copy);
};
console.log(back(3));
const kept = holes(3)
    .slice(1)
    .filter((p) => p.x > 1);
kept.push({ x: 9, z: 9 });
console.log(show(kept));

export {};
