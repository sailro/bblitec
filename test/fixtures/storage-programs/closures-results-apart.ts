interface Change {
    house: number;
}
interface Layout {
    markDirty(i?: number): void;
    publishDirty(): readonly Change[];
    indexForKey(k: string): number;
    resolve(i: number): Change | null;
}
function bridge(layout: () => Layout | null): {
    markDirty(i?: number): void;
    publishDirty(): readonly Change[];
    publishKey(k: string): boolean;
} {
    return {
        markDirty: (i) => layout()?.markDirty(i),
        publishDirty: () => layout()?.publishDirty() ?? [],
        publishKey: (k) => {
            const o = layout();
            const i = o?.indexForKey(k) ?? -1;
            if (i >= 0) {
                o?.markDirty(i);
                return true;
            }
            return false;
        },
    };
}
const calls: string[] = [];
let dirty = 0;
const real: Layout = {
    markDirty: (i) => {
        calls.push("m" + (i ?? "all"));
    },
    publishDirty: () => [{ house: ++dirty }],
    indexForKey: () => 3,
    resolve: () => null,
};
const b = bridge(() => real);
b.markDirty(2);
console.log(b.publishKey("x"), JSON.stringify(b.publishDirty()), calls.join());
const published: Change[] = [{ house: 2 }];
let n = 0;
const owner = {
    markDirty: () => {},
    publishDirty: () => {
        n++;
        return published;
    },
    indexForKey: () => -1,
} as unknown as Layout;
const c = bridge(() => owner);
console.log(c.publishDirty() === published, n, c.publishKey("y"));
console.log(JSON.stringify(bridge(() => null).publishDirty()));
