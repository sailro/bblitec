interface Wheel {
    readonly id: number;
    spin: number;
}
const show = (w: Wheel | null | undefined): string =>
    w === null ? "null" : w === undefined ? "undefined" : `${w.id}:${w.spin}`;
const byKey = new Map<string, Wheel | undefined>();
byKey.set("a", undefined);
byKey.set("b", { id: 1, spin: 2 });
console.log(
    byKey.size,
    byKey.has("a"),
    show(byKey.get("a")),
    show(byKey.get("b")),
    show(byKey.get("c")),
);
for (const [key, wheel] of byKey) console.log(key, show(wheel));
byKey.get("b")!.spin = 5;
console.log([...byKey.values()].map(show).join(","));
const bindings: Array<(() => number) | undefined> = new Array(3);
bindings[1] = () => 42;
console.log(
    bindings.length,
    bindings[0] === undefined,
    bindings[1]?.(),
    bindings[2]?.() ?? "unset",
);
const lists = new Map<number, Wheel[] | null>();
lists.set(1, null);
lists.set(2, [{ id: 4, spin: 4 }]);
console.log(
    lists.get(1) === null,
    lists.get(2)?.length,
    lists.get(3) === undefined,
);

export {};
