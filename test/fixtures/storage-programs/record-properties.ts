interface Save {
    id: number;
    cx: number;
    cz: number;
    tags: string[];
    door?: { w: number };
}
interface Row {
    n: number;
    label: string;
}
const save: Save = { id: 1, cx: 2, cz: 3, tags: ["a"], door: { w: 4 } };
let live = 10;
const view = new Proxy(save, {
    get(target, key) {
        if (key === "cx") return live + target.cx;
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
const area = (s: Readonly<Save>): number =>
    s.cx * s.cz + (s.door?.w ?? 0) + s.tags.length;
console.log(area(save), area(view));
live = 20;
console.log(view.cx, save.cx, view.door === save.door, view.tags[0]);
try {
    (view as Save).cx = 5;
    console.log("set");
} catch (e) {
    console.log(e instanceof TypeError);
}
const preview = (from: Save): Readonly<Save> => {
    const made = { ...from } as Save;
    Object.defineProperties(made, {
        cx: { enumerable: true, configurable: false, get: () => live + 1 },
        cz: { enumerable: true, configurable: false, get: () => live + 2 },
    });
    return Object.freeze(made);
};
const p = preview(save);
console.log(area(p), JSON.stringify(p));
live = 0;
console.log(area(p), Object.keys(p).join());
function attach<T extends object>(
    row: T,
    id: number,
): T & { readonly id: number } {
    const item = { ...row } as T & { readonly id: number };
    Object.defineProperty(item, "id", {
        value: id,
        enumerable: true,
        writable: false,
        configurable: false,
    });
    return item;
}
const rows: Row[] = [
    { n: 1, label: "x" },
    { n: 2, label: "y" },
];
const live2 = rows.map((r, i) => attach(r, i + 5));
console.log(live2.map((r) => r.id + r.label).join(), JSON.stringify(live2[1]));
try {
    (live2[0] as { id: number }).id = 9;
    console.log("set");
} catch (e) {
    console.log(e instanceof TypeError);
}
console.log(live2[0]!.id);
const cfg: unknown = JSON.parse('{"track":3,"list":[1]}');
const track = (cfg as { track?: (f: () => Save) => Save }).track;
try {
    console.log(track?.(() => save));
} catch (e) {
    console.log(e instanceof TypeError);
}
const f = (v: unknown): number => {
    const o = v as { size?: number };
    return typeof o.size === "number" ? o.size : -1;
};
const fn = (a: number): number => a + 1;
console.log(f(fn), f(save), f({ size: 3 }), fn(2));
class Token {
    constructor(readonly k: number) {}
}
void Token;
console.log(new Token(3).k);

export {};
