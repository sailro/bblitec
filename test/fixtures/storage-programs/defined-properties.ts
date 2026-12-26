declare const brand: unique symbol;
type SlitId = { readonly key: number; readonly [brand]: true };
const make = (key: number): SlitId =>
    Object.freeze({ key }) as unknown as SlitId;
const isSlit = (v: unknown): v is SlitId =>
    typeof v === "object" && v !== null && "key" in v;
function attach<T extends object>(
    row: T,
    id: SlitId,
): T & { readonly id: SlitId } {
    if (!isSlit(id)) throw new TypeError("invalid");
    const item = { ...row } as T & { readonly id: SlitId };
    Object.defineProperty(item, "id", {
        value: id,
        enumerable: true,
        writable: false,
        configurable: false,
    });
    return item;
}
interface Slit {
    u: number;
    v: number;
    w?: number;
}
const slits: Slit[] = [
    { u: 1, v: 2 },
    { u: 3, v: 4, w: 5 },
];
const live = slits.map((s, i) => attach(s, make(i + 10)));
const flags = [{ name: "a" }].map((f) => attach(f, make(1)));
for (const s of live)
    console.log(s.u, s.v, s.w, s.id.key, Object.keys(s).join());
console.log(flags[0]!.name, flags[0]!.id.key, JSON.stringify(live));
const copy = { ...live[1]!, u: 9 };
console.log(copy.id === live[1]!.id, copy.u, copy.w);
const fixed = { a: 1 } as { a: number; readonly b: number };
Object.defineProperty(fixed, "b", { value: 2, enumerable: true });
try {
    (fixed as { b: number }).b = 3;
    console.log("wrote");
} catch (e) {
    console.log(e instanceof TypeError, fixed.b);
}
export {};

export {};
