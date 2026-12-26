const counts: Record<string, number> = {};
for (const w of ["a", "b", "a"]) counts[w] = (counts[w] ?? 0) + 1;
for (const w of ["a", "b", "a"]) counts[w]!++;
for (const w of ["a", "b"]) counts[w]! += 2;
console.log(JSON.stringify(counts));
const table: Record<"x" | "y", number> = { x: 1, y: 2 };
for (const k of ["x", "y"] as const) {
    table[k]++;
    table[k] *= 2;
}
console.log(table.x, table.y);

export {};
