interface Save {
    id: number;
    cx: number;
    tags: string[];
    note?: string;
}
const save: Save = { id: 1, cx: 2, tags: ["a"], note: "n" };
let live = 10;
const view = new Proxy(save, {
    get(target, key) {
        if (key === "cx") return live;
        return target[key as keyof Save];
    },
    set() {
        return false;
    },
    deleteProperty() {
        return false;
    },
    defineProperty() {
        return false;
    },
}) as Readonly<Save>;
const copy = { ...view };
console.log(
    JSON.stringify(copy),
    copy.tags === save.tags,
    Object.keys(view).join(),
    "note" in view,
    "zz" in view,
    JSON.stringify(view),
);
try {
    delete (view as Save).note;
    console.log("del");
} catch (e) {
    console.log(e instanceof TypeError);
}
console.log(save.note);
const map = new Map<Readonly<Save>, number>([[view, 1]]);
console.log(
    map.get(view),
    map.get(save),
    (view as Save) === save,
    view === view,
);
const all: readonly Readonly<Save>[] = [save, view];
live = 3;
console.log(
    all.map((s) => s.cx).join(),
    all.find((s) => s.cx === 3) === view,
    all.filter((s) => s.id === 1).length,
);
const { cx, ...rest } = view;
console.log(cx, JSON.stringify(rest));
for (const k in view) console.log(k);
const frozen = Object.freeze({ ...view, cx: 4 });
console.log(frozen.cx);

export {};
