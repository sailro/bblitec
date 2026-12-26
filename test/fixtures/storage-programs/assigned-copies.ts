// `Object.assign` gives the properties its sources have, and no other: those
// a copy of an object of a generic type may lack included.
interface Lamp {
    s: number;
    side: 1 | -1;
    n?: number;
    on: boolean;
    c?: [number, number, number];
}
interface Door {
    a: number;
    m?: string;
}

function restoreRow(source: object, row: object): void {
    const fields = source as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
        if (!Object.hasOwn(row, key)) delete fields[key];
    }
    Object.assign(source, row);
}

function controller<D extends object, L extends object>(rows: {
    doors(): D[];
    lamps(): L[];
}): { begin(kind: "door" | "lamp", index: number): void; cancel(): void } {
    let undo: (() => void) | null = null;
    return {
        begin(kind, index) {
            if (kind === "door") {
                const source = rows.doors()[index]!;
                const row = { ...source };
                undo = () => restoreRow(source, row);
            } else {
                const source = rows.lamps()[index]!;
                const row = { ...source };
                undo = () => restoreRow(source, row);
            }
        },
        cancel() {
            undo?.();
            undo = null;
        },
    };
}

const lamps: Lamp[] = [
    { s: 2, side: 1, on: true },
    { s: 4, side: -1, n: 0.2, on: false, c: [1, 2, 3] },
];
const doors: Door[] = [{ a: 1 }];
const moves = controller({ doors: () => doors, lamps: () => lamps });
moves.begin("lamp", 0);
lamps[0]!.s = 3;
lamps[0]!.n = 0.4;
moves.cancel();
console.log(JSON.stringify(lamps), Object.hasOwn(lamps[0]!, "n"));
moves.begin("lamp", 1);
lamps[1]!.n = 9;
delete lamps[1]!.c;
moves.cancel();
console.log(JSON.stringify(lamps[1]), Object.keys(lamps[1]!).join());
moves.begin("door", 0);
doors[0]!.m = "x";
doors[0]!.a = 9;
moves.cancel();
console.log(JSON.stringify(doors), "m" in doors[0]!);

// A property a source lacks leaves the target's; an undefined one does not.
interface Options {
    size: number;
    name?: string | undefined;
}
const given = (size: number, name?: string): Options =>
    name === undefined ? { size } : { size, name };
const kept: Options = { size: 1, name: "first" };
Object.assign(kept, given(2));
console.log(kept.size, kept.name);
Object.assign(kept, given(3, "third"));
console.log(kept.size, kept.name);

interface Mark {
    id: number;
    tag?: string | undefined;
}
const cleared = (id: number, how: number): Mark =>
    how === 0 ? { id } : { id, tag: how === 1 ? undefined : "t" };
const mark: Mark = { id: 0, tag: "kept" };
for (const how of [0, 2, 1]) {
    Object.assign(mark, cleared(how, how));
    console.log(mark.id, mark.tag, "tag" in mark);
}

// A field the target holds dynamically takes its copy boxed: the source stays native.
interface Style {
    tint?: [number, number, number];
    roof?: string;
    level?: number;
}
interface Save extends Style {
    w: number;
}
const styles: Style[] = [
    { tint: [1, 2, 3], level: 2 },
    { roof: "thatch" },
    {},
];
const loaded = JSON.parse(
    '{"w":3,"tint":[9,9,9],"roof":"slate"}',
) as unknown as Save;
const saves: Save[] = [loaded, { w: 1 }];
for (const save of saves)
    for (const style of styles) {
        const { tint } = style;
        Object.assign(save, style, {
            ...(tint ? { tint: [tint[0], tint[1], tint[2]] } : {}),
        });
        console.log(
            JSON.stringify(save),
            save.tint?.[1] ?? "none",
            save.level ?? "none",
        );
    }
styles[0]!.tint![0] = 50;
console.log(JSON.stringify(saves), JSON.stringify(styles));

// The source's struct holds a field of other objects than those copied here.
interface Pose {
    x: number;
    yaw: number;
}
interface Mounted extends Pose {
    child: string;
}
const poses: Pose[] = [
    { x: 1, yaw: 2 },
    { x: 3, yaw: 4, child: "door" } as Mounted,
];
const scratch: Pose = { x: 5, yaw: 6 };
poses.push(scratch);
const cache = { local: { x: 0, yaw: 0 }, valid: false };
Object.assign(cache.local, scratch);
console.log(JSON.stringify(cache), poses.length);
