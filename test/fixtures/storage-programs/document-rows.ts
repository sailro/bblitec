// Document rows of two kinds, added to, copied and rewritten.
interface House { house: number; u: number; v: number; uDatum?: "cover"; s?: number; tint?: [number, number, number]; wall?: { side: number; f: number; kind: "brick" | "pipe" } }
interface Tower { tower: number; a: number; r: number; s?: number; tint?: [number, number, number] }
interface Save { towers?: Tower[]; houses?: House[]; note?: string }
const mountOf = (raw: unknown): House["wall"] | null => {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { side?: unknown; f?: unknown; kind?: unknown };
  if (typeof r.side !== "number" || typeof r.f !== "number") return null;
  return { side: r.side, f: r.f, kind: r.kind === "pipe" ? "pipe" : "brick" };
};
const load = (text: string): Save => {
  const d = JSON.parse(text) as Save;
  return {
    ...d,
    towers: d.towers ?? [],
    houses: (d.houses ?? []).map((chimney) => {
      const { uDatum, wall, ...rest } = chimney as House & { uDatum?: unknown; wall?: unknown };
      const mount = wall === undefined ? null : mountOf(wall);
      return { ...rest, ...(uDatum === "cover" ? { uDatum: "cover" as const } : {}), ...(mount ? { wall: mount } : {}) } as House;
    }),
  };
};
function add(list: (Tower | House)[], host: "tower" | "house", index: number, anchor: Pick<Tower, "a" | "r"> | Pick<House, "u" | "v" | "wall">): number {
  list.push(host === "tower" ? { tower: index, ...(anchor as Pick<Tower, "a" | "r">) } : row(index, anchor as Pick<House, "u" | "v" | "wall">));
  return list.length - 1;
}
const row = (house: number, anchor: Pick<House, "u" | "v" | "wall">): House => ({ house, u: anchor.u, v: anchor.v, uDatum: "cover", ...(anchor.wall ? { wall: { ...anchor.wall } } : {}) });
const capture = (rows: readonly House[], du: number): House[] => rows.map((chimney) => {
  const state = { u: chimney.u + du, v: chimney.v, ...(chimney.wall ? { wall: chimney.wall } : {}) };
  const { wall: _live, ...rest } = chimney;
  return { ...rest, u: state.u, v: state.v, uDatum: "cover", ...(state.wall ? { wall: { ...state.wall } } : {}) };
});
const save = load('{"towers":[{"tower":1,"a":2,"r":3}],"houses":[{"house":1,"u":0.5,"v":0.25,"wall":{"side":1,"f":0.5}},{"house":2,"u":1,"v":2,"tint":[1,2,3]}]}');
let houses: House[] = save.houses ?? [];
const towers: Tower[] = [...(save.towers ?? [])];
add(houses, "house", 7, { u: 3, v: 4, wall: { side: 2, f: 0.1, kind: "pipe" } });
add(towers, "tower", 8, { a: 3, r: 4 });
houses = capture(houses, 1);
console.log(JSON.stringify(houses), JSON.stringify(towers));
let sum = 0;
for (const each of houses) sum += each.u * each.v + (each.tint?.[1] ?? 0);
console.log(sum);
// A row an older version wrote, with keys its type no longer describes: read, copied and written again, it keeps them.
interface Animal { kind: "cow" | "sheep"; x: number; name?: string }
const animalOf = (raw: unknown): Animal | null => {
  const animal = { ...(raw as Animal) };
  return typeof animal.x === "number" ? animal : null;
};
const oldRows = (JSON.parse('{"animals":[{"id":4,"kind":"cow","x":2,"name":"a"},{"kind":"sheep","x":3,"legacy":{"y":1}}]}') as { animals: Animal[] }).animals;
const herd = oldRows.map((raw) => animalOf({ ...raw, x: raw.x + 1 })).filter((animal): animal is Animal => animal !== null);
console.log(herd.map(({ kind, x, name }) => JSON.stringify({ kind, x, name })).join());
console.log(JSON.stringify(herd), herd.map((animal) => Object.keys(animal).join("/")).join());
const reads = (animal: object, key: string): unknown => (animal as Record<string, unknown>)[key];
console.log(JSON.stringify(reads(herd[0]!, "id")), JSON.stringify(reads(herd[1]!, "legacy")), reads(herd[1]!, "id") === undefined, "legacy" in herd[1]!);
const drop = (animal: object, key: string): void => { delete (animal as Record<string, unknown>)[key]; };
drop(herd[1]!, "legacy");
console.log(JSON.stringify(herd[1]));
// Sections by number, of which only the names are read.
interface Section { name: string; origins?: Record<string, string> }
const sections = (JSON.parse('{"list":[{"name":"a","origins":{"7":"x","3":"y"}},{"name":"b"}]}') as { list: Partial<Section>[] }).list;
const members = (encoded: Record<string, string> | undefined): number[] => Object.keys(encoded ?? {}).map(Number).sort((a, b) => a - b);
console.log(sections.map((section) => members(section.origins).join("+")).join());
export {};
