interface Catalog { resolve(id: string | null, usage: string): string; size?(count: number | undefined): string }
const names = ["oak", "slate"];
const strict: Catalog = { resolve(id: string, usage: string) { return (names.find((each) => each === id) ?? names[0]!) + usage + String(id); }, size(count: number) { return typeof count + String(count); } };
function first(catalog: Catalog): string { return catalog.resolve(null, "roof") + catalog.resolve("slate", "wall") + (catalog.size?.(undefined) ?? "-") + (catalog.size?.(3) ?? "-"); }
const mock = { resolve: (id: string) => names.find((each) => each === id) ?? "none" } as unknown as Catalog;
console.log(first(strict), first(mock));
