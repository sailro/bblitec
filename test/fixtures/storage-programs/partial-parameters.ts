// Functions given objects of several types, of which they name a part.
interface House { id?: number; x: number; z: number; wall: string; doors: { side: number }[] }
interface Tower { id?: number; x: number; z: number; radius: number; roof?: string }
interface Placed { x: number; z: number }
const near = (at: Placed, to: Placed | undefined): number => (to ? Math.hypot(at.x - to.x, at.z - to.z) : Infinity);
function duplicates(rows: readonly { readonly id?: number }[] | undefined, path: string): string[] {
    if (!rows) return [];
    const seen = new Set<number>(), out: string[] = [];
    rows.forEach((row, i) => {
        if (row.id === undefined) return;
        if (seen.has(row.id)) out.push(`${path}[${i}] ${row.id}`);
        seen.add(row.id);
    });
    return out;
}
function shift(at: Placed, by: number): Placed { at.x += by; return at; }
function deep(at: Placed, n: number): number { return n === 0 ? near(at, at) + at.x : deep(at, n - 1); }
const houses: House[] = [{ id: 1, x: 0, z: 0, wall: "clay", doors: [{ side: 1 }] }, { id: 1, x: 3, z: 4, wall: "wood", doors: [] }];
const towers: Tower[] = [{ id: 7, x: 6, z: 8, radius: 2 }, { x: 1, z: 1, radius: 1, roof: "tile" }];
console.log(duplicates(houses, "houses").join(), duplicates(towers, "towers").join() || "none", duplicates(undefined, "x").length);
console.log(near(houses[0]!, houses[1]), near(houses[0]!, towers[0]), near(towers[1]!, undefined), near({ x: 1, z: 2 }, towers[1]));
const moved = shift(houses[1]!, 2);
console.log(moved === houses[1], houses[1]!.x, shift(towers[0]!, 1).x, towers[0]!.x);
console.log(deep(houses[0]!, 3), deep(towers[1]!, 2), houses[1]!.wall, towers[1]!.roof);
export {};
