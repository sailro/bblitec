// Rows copied key by key: each field is read back as its own type says.
type Vec3 = [number, number, number];
interface Roof {
    fit?: number;
    host: string;
}
interface Row {
    tint: Vec3;
    roof?: Roof;
    glass?: number[];
    seed: number;
}
function copyRow<T extends object>(row: T): T {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row))
        out[key] = Array.isArray(value)
            ? [...value]
            : value !== null && typeof value === "object"
              ? { ...value }
              : value;
    return out as T;
}
function withFit<T extends object>(
    value: T,
    fit: number,
): T & { fit?: number } {
    const { fit: _old, ...rest } = value as T & { fit?: number };
    return (fit >= 1 ? rest : { ...rest, fit }) as T & { fit?: number };
}
const shade = (tint: Vec3, by: number): Vec3 => [
    tint[0] * by,
    tint[1] * by,
    tint[2] * by,
];
const rows: Row[] = [
    { tint: [1, 2, 3], seed: 1, roof: { host: "h", fit: 0.5 } },
    { tint: [4, 5, 6], seed: 2, glass: [7, 8] },
];
const copies = rows.map(copyRow);
copies[0]!.roof = withFit(copies[0]!.roof!, 0.25);
copies[1]!.roof = withFit({ host: "k", fit: 0.1 }, 1);
copies[0]!.tint[1] = 9;
for (const row of [...rows, ...copies])
    console.log(
        shade(row.tint, 2).join(),
        row.seed,
        row.roof?.fit ?? 1,
        row.roof?.host ?? "-",
        row.glass?.length ?? 0,
        JSON.stringify(row),
    );

export {};
