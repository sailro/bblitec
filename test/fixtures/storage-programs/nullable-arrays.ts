const normals: (number[] | undefined)[] = [];
for (let i = 0; i < 4; i++) normals.push(i % 2 ? [i, i * 2, i * 3] : undefined);
console.log(
    normals.map((n) => (n ? n.reduce((a, b) => a + b, 0) : -1)).join(","),
    normals[0] === undefined,
    normals[1]?.[2],
    JSON.stringify(normals),
);
normals[1]!.push(100);
console.log(normals[1]!.length, normals[2]?.length ?? "none");
const nested: { rows: (readonly number[] | null)[] } = { rows: [null, [1, 2]] };
nested.rows.push(null, [4]);
console.log(
    nested.rows.map((r) => (r === null ? "x" : r.join("+"))).join(" "),
    nested.rows.pop()?.[0],
    nested.rows.pop(),
);

export {};
