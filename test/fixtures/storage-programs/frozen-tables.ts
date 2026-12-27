// A frozen object a store by name may reach: the store throws, others go on.
interface Pose {
    readonly x: number;
    readonly yaw: number;
}
interface Row {
    id: number;
    pose: Pose;
    list: number[];
    note?: { size: number };
}
const pose = (x: number, yaw: number): Pose => Object.freeze({ x, yaw });
function repair(value: unknown, depth = 0): boolean {
    if (depth > 4 || value === null || typeof value !== "object") return false;
    let repaired = false;
    const record = value as { [key: string]: unknown };
    for (const key of Object.keys(record)) {
        const child = record[key];
        if (typeof child === "number") {
            if (!Number.isFinite(child)) {
                record[key] = 0;
                repaired = true;
            }
            continue;
        }
        if (
            child !== null &&
            typeof child === "object" &&
            repair(child, depth + 1)
        )
            repaired = true;
    }
    return repaired;
}
const rows: Row[] = [
    { id: Number.NaN, pose: pose(1, 2), list: [1, Number.POSITIVE_INFINITY] },
    { id: 2, pose: pose(3, 4), list: [], note: { size: Number.NaN } },
];
console.log(repair(rows), JSON.stringify(rows));
let total = 0;
for (const row of rows) total += row.pose.x * row.pose.yaw + row.id;
console.log(total);
rows.push({ id: 3, pose: pose(Number.NaN, 1), list: [] });
try {
    repair(rows);
} catch (error) {
    console.log(error instanceof TypeError);
}
console.log(Number.isNaN(rows[2]!.pose.x), rows.length);

export {};
