// A save record checked from anything, then repaired by generic functions and followed by typed code.
interface Life {
    age: number;
    id: number;
    kin: number[];
    fp?: number;
}
interface Animal {
    t: string;
    x: number;
    z: number;
    ni?: number;
    nm?: string;
    bs?: number;
    lc?: Life;
}
const finite = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v);
const animalFrom = (value: unknown): Animal => {
    const raw = value as Record<string, unknown>;
    const out = { ...raw, t: raw.t, x: raw.x, z: raw.z } as unknown as Animal;
    if (!Number.isSafeInteger(raw.ni)) delete out.ni;
    if (typeof raw.nm !== "string") delete out.nm;
    return out;
};
const drop = <T extends { bs?: number }>(record: T): T => {
    if (record.bs === undefined || record.bs < 3) return record;
    const { bs: _dead, ...rest } = record;
    return rest as T;
};
const life = (value: unknown): Life | null => {
    const raw = value as Record<string, unknown>;
    return finite(raw.age)
        ? {
              age: raw.age,
              id: raw.id as number,
              kin: Array.isArray(raw.kin) ? (raw.kin as number[]) : [],
              ...(raw.fp !== undefined ? { fp: raw.fp as number } : {}),
          }
        : null;
};
const repair = <T extends { lc?: Life }>(items: readonly T[]): T[] => {
    const prepared = items.map((item): T => {
        if (!item.lc) return item;
        const l = life(item.lc);
        if (l) return { ...item, lc: l };
        const { lc: _bad, ...rest } = item;
        return rest as T;
    });
    let next = 10;
    return prepared.map((item): T =>
        item.lc ? { ...item, lc: { ...item.lc, id: next++ } } : item,
    );
};
const copyRow = <T extends object>(row: T): T => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row))
        out[k] = Array.isArray(v)
            ? [...v]
            : v !== null && typeof v === "object"
              ? { ...v }
              : v;
    return out as T;
};
const load = (text: string): Animal[] =>
    repair(
        (JSON.parse(text) as { animals: unknown[] }).animals
            .map(animalFrom)
            .filter((a) => a.t !== "fox")
            .map(drop),
    );
const herd = load(
    '{"animals":[{"t":"cat","x":1,"z":2,"ni":1.5,"nm":"Miu","bs":4,"lc":{"age":3,"id":1,"kin":[1,2]}},{"t":"fox","x":1,"z":2},{"t":"dog","x":3,"z":4,"nm":7,"bs":1,"lc":{"age":"x"}},{"x":5,"t":"cow","z":6,"ni":2}]}',
);
const copies = herd.map(copyRow);
copies[0]!.lc!.kin.push(9);
copies[1]!.x = 40;
console.log(JSON.stringify(herd));
console.log(
    JSON.stringify(copies),
    herd.reduce((n, a) => n + a.x + (a.lc?.id ?? 0), 0),
);

export {};
