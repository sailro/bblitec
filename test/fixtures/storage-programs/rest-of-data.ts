interface Row { readonly id?: number; readonly x: number; readonly kind: string; readonly at?: { readonly n: number }; readonly tags?: readonly string[] }
type Numbered<T> = Omit<T, "id"> & { readonly id: number };
const idOf = (value: unknown): number | undefined => typeof value === "number" ? value : undefined;
function stable<T extends { readonly id?: unknown }>(input: readonly T[], first: number): { items: T[]; next: number } {
  let next = first;
  const items = input.map((row) => ({ ...row, id: typeof row.id === "number" ? row.id : next++ }));
  return { items, next };
}
function normalize<T extends { readonly id?: unknown }>(input: readonly T[], first = 1): { items: Array<Numbered<T>>; next: number } {
  const projected = input.map(({ id, ...row }) => ({ ...row, id: idOf(id) }));
  return stable(projected, first) as unknown as { items: Array<Numbered<T>>; next: number };
}
const saved = JSON.parse('{"rows":[{"x":1,"kind":"slit","at":{"n":4},"extra":7},{"x":2,"kind":"door","tags":["p","q"],"id":9}]}') as { rows: Row[] };
const { items, next } = normalize(saved.rows, 3);
console.log(next, items.map((row) => [row.id, row.x, row.kind, row.at?.n, row.tags?.join("+")].join()).join(" "));
console.log(JSON.stringify(items));
const live: Row[] = [{ id: 5, x: 3, kind: "gate" }];
console.log(JSON.stringify(normalize(live).items));
// Rows whose type names the identity alone, read as the rows they are once numbered.
const loose = JSON.parse('[{"id":2,"x":6,"kind":"gate","tags":["r"]},{"x":7,"kind":"slit","at":{"n":1}}]') as { readonly id?: unknown }[];
const again = normalize(loose, 8).items as Array<Numbered<Row>>;
const all = [...items, ...again];
console.log(all.map((row) => [row.id, row.x, row.kind, row.at?.n, row.tags?.join("+")].join()).join(" "));
