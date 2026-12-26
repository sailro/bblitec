// Arrays of several types kept in one list, or read under one of several names, stay their own.
interface Tint {
    seq: number;
    rgb: number[];
}
interface Width {
    seq: number;
    w: number;
}
interface World {
    tints: Tint[];
    widths: Width[];
    rails: number[];
    names?: string[];
}
const world: World = {
    tints: [{ seq: 1, rgb: [1, 2, 3] }],
    widths: [{ seq: 2, w: 4 }],
    rails: [5, 6],
    names: ["a"],
};
const digest = (parts: Record<string, readonly unknown[]>): string => {
    let text = "";
    const walk = (value: unknown): void => {
        if (Array.isArray(value))
            for (let i = 0; i < value.length; i++) walk(value[i]);
        else if (typeof value === "object" && value !== null)
            for (const key in value)
                walk((value as Record<string, unknown>)[key]);
        else text += `${String(value)};`;
    };
    for (const key of Object.keys(parts)) walk(parts[key]);
    return text;
};
console.log(
    digest({
        bridges: [world.tints, world.rails, world.widths],
        other: [world.names ?? []],
    }),
);
for (const key of ["tints", "widths", "rails"] as const) {
    const list = world[key];
    console.log(key, Array.isArray(list), list.length);
    if (key !== "rails" && list.length === 1)
        delete (world as Partial<World>)[key];
}
console.log(Object.keys(world).join(), world.rails[0]! + world.rails[1]!);
const lists = [world.rails, world.names!];
console.log(
    lists.map((each) => each.length).join(),
    lists[0]![1],
    lists[1]![0],
);

export {};
