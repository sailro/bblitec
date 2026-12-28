// A spread of a field no object has copies nothing, where others' callers give it; one beside an `any` sets its members by their keys.
interface V { readonly id: number }
interface Deps<T extends V> {
    base: () => number;
    villagers: () => readonly T[];
    syncSigns: (n: number) => void;
    spans?(id: number): number;
    plan?: (id: number, x: number) => string;
    onAdded?: (id: number) => void;
    recognized?(id: number): string | undefined;
}
interface Input<T extends V> {
    villagers: readonly T[];
    signatures?: Pick<Deps<T>, "base" | "syncSigns" | "spans" | "plan" | "onAdded">;
}
function make<T extends V>(deps: Deps<T>) {
    return {
        run: (id: number): string => {
            deps.syncSigns(id);
            deps.onAdded?.(id);
            return `${deps.base()} ${deps.villagers().length} ${deps.spans?.(id) ?? "none"} ${deps.plan?.(id, 2) ?? "noplan"} ${deps.recognized?.(id) ?? "nobody"}`;
        },
    };
}
function compose<T extends V>(input: Input<T>) {
    const names = new Map([[1, "mill"]]);
    return make<T>({
        base: () => 0,
        villagers: () => input.villagers,
        syncSigns: () => {},
        ...(input.signatures ? {
            ...input.signatures,
            recognized: (id: number) => names.get(id),
        } : {}),
    });
}
const seen: number[] = [];
console.log(compose({ villagers: [{ id: 1 }] }).run(1));
const signatures: Pick<Deps<V>, "base" | "syncSigns" | "spans" | "plan" | "onAdded"> = {
    base: () => 7,
    syncSigns: (n) => { seen.push(n); },
    plan: (id, x) => `plan${id}${x}`,
    onAdded: (id) => { seen.push(id * 10); },
};
console.log(compose({ villagers: [{ id: 1 }, { id: 2 }], signatures }).run(1));
console.log(compose({ villagers: [], signatures: { base: () => 3, syncSigns: () => {}, spans: (id) => id + 5 } }).run(2));
console.log(JSON.stringify(seen));
type Untyped = ReturnType<typeof JSON.parse>;
const raw: Untyped = JSON.parse('{"a":1,"list":[{"sag":2,"id":3}]}');
raw.list = raw.list.map((each: Untyped) => ({ ...each, sag: 0, extra: "e" }));
console.log(JSON.stringify(raw), JSON.stringify({ ...raw, a: 5 }));
interface Opt { a: number; more?: { b: number; c?: string }; other?: { b: number } }
const merged = (o: Opt) => ({ a: o.a, ...(o.more ?? { b: 9, c: "z" }), ...o.other });
console.log(JSON.stringify(merged({ a: 1 })), JSON.stringify(merged({ a: 2 })));
