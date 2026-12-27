/** `Object.freeze` given as a callback where it stands freezes and gives each object. */
interface Entry { kind: string; path: string }
const entries: Entry[] = [{ kind: "wave", path: "a" }, { kind: "leaf", path: "b" }];
const catalog: readonly Entry[] = Object.freeze(entries.map(Object.freeze) as Entry[]);
const byKind = (kind: string): Entry | undefined => catalog.find((each) => each.kind === kind);
console.log(byKind("leaf")?.path, byKind("none")?.path, Object.isFrozen(catalog[0]), catalog.filter((each) => each.kind === "wave").length);
interface View { entry: Entry; at: number }
const views: View[] = catalog.map((entry, at) => ({ entry, at }));
const show = (entry: Entry): string => `${entry.kind}:${entry.path}`;
console.log(views.map((view) => show(view.entry)).join(" "));
const more: Entry[] = [{ kind: "x", path: "c" }];
console.log(show(more[0]!), show(byKind("wave")!));
