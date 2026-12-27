// A field read of a value of two struct kinds, one of which computes it and may lack it.
interface Source {
    readonly width: number;
    tex: Uint8Array;
    label?: string;
    size: number | null;
}
class Lazy implements Source {
    width = 2;
    label = "lazy";
    size = 4;
    private made: Uint8Array | null = null;
    get tex(): Uint8Array {
        this.made ??= new Uint8Array([1, 2, 3, 4]);
        return this.made;
    }
}
function plain(width: number, fill: boolean): Source {
    const out: { width: number; tex?: Uint8Array; label?: string; size: number | null } = { width, size: null };
    if (fill) out.tex = new Uint8Array(width).fill(width);
    if (width > 4) out.label = `plain ${width}`;
    return out as Source;
}
function upload(field: Source): string {
    const tex = field.tex;
    const label = field.label ?? "none";
    const size = field.size === null ? "null" : String(field.size + 1);
    return `${field.width} ${tex.length} ${label} ${size}`;
}
function first(field: Source): number {
    return field.tex[0]!;
}
const all: Source[] = [new Lazy(), plain(3, true), plain(5, true)];
for (const field of all) console.log(upload(field));
console.log(first(new Lazy()), first(plain(7, true)));
// Objects one kind may lack, and a field only one kind has.
interface Leaf { name: string }
interface Holder { kind: string; leaf?: Leaf | null; extra?: number }
class Eager implements Holder {
    kind = "eager";
    get leaf(): Leaf { return { name: `leaf of ${this.kind}` }; }
}
function holder(kind: string, how: number): Holder {
    const made: { kind: string; leaf?: Leaf | null; extra?: number } = { kind };
    if (how === 1) made.leaf = null;
    if (how === 2) made.leaf = { name: "own" };
    if (how > 0) made.extra = how;
    return made;
}
const holders: Holder[] = [new Eager(), holder("a", 0), holder("b", 1), holder("c", 2)];
for (const one of holders)
    console.log(one.kind, one.leaf === undefined, one.leaf === null, one.leaf?.name ?? "no leaf", one.leaf ? "leaf" : "none", one.extra ?? -1, one.extra === undefined);
