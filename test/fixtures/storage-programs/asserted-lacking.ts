// A copy of what an object lacks, asserted to have it, is undefined.
interface E { id: string; family: string; icon: string | null; size: number; on: boolean; tags: string[] }
const entries = [{ id: "a" }, { id: "b" }];
const pk = { all: () => entries } as unknown as { all(): E[] };
const choice = (e: E) => ({ id: e.id, family: e.family, icon: e.icon, size: e.size, on: e.on, tags: e.tags });
const c = pk.all().map(choice);
console.log(JSON.stringify(c), c[0]!.family === undefined, c[1]!.size === undefined, c[1]!.on === undefined, c[1]!.tags === undefined);
const named = (e: E) => e.family;
console.log(String(named(pk.all()[0]!)));
