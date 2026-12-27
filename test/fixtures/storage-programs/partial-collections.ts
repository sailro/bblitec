// A set given where a part of its methods is asked for.
interface Mesh { name: string }
interface Registries { readonly pick: { add(mesh: Mesh): unknown }; readonly known: { has(mesh: Mesh): boolean; readonly size: number }; readonly byName: Pick<Map<string, Mesh>, "get" | "set"> }
const relay = (deps: { registries: Registries }, mesh: Mesh): string => {
    deps.registries.pick.add(mesh);
    deps.registries.byName.set(mesh.name, mesh);
    return `${deps.registries.known.has(mesh)} ${deps.registries.known.size} ${deps.registries.byName.get(mesh.name) === mesh}`;
};
const meshes = new Set<Mesh>(), names = new Map<string, Mesh>();
console.log(relay({ registries: { pick: meshes, known: meshes, byName: names } }, { name: "a" }), meshes.size, names.size);
console.log(relay({ registries: { pick: { add: (mesh) => names.delete(mesh.name) }, known: meshes, byName: names } }, { name: "b" }), meshes.size, names.size);
// Its iteration, by a type of the program's own.
interface Rows { values(): Iterable<Mesh>; forEach(run: (mesh: Mesh, key: string) => void): void }
const list = (rows: Rows): string => { const out: string[] = []; for (const each of rows.values()) out.push(each.name); rows.forEach((mesh, key) => out.push(key + mesh.name)); return out.join(); };
const more = new Map<string, Mesh>([["x", { name: "p" }], ["y", { name: "q" }]]);
console.log(list(more), [...(more as Rows).values()].length);
const either = (rows: Rows | Map<string, Mesh>): string => list(rows);
console.log(either({ values: () => [{ name: "own" }], forEach: (run: (mesh: Mesh, key: string) => void) => run({ name: "z" }, "k") }), either(more));
export {};
