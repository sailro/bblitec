type Kind = "hare" | "fox";
interface Entry { readonly name: string; count: number }
const table: Record<Kind, Entry | undefined> = { hare: { name: "Hare", count: 2 }, fox: undefined };
const labels: { readonly hare?: string; readonly fox?: string } = { hare: "h" };
// A key a file holds may be one of a later version.
const kinds = JSON.parse('["hare","fox","owl"]') as Kind[];
for (const kind of kinds) console.log(kind, table[kind]?.name ?? "none", labels[kind] ?? "unnamed", labels[kind] === undefined);
