// `{ ...found!, x }` of a value that is absent gives the other members alone.
interface Save { food: number; water: number; name: string; since?: number }
const kept = new Map<number, Save>();
const saveOf = (id: number): Save | null => kept.get(id) ?? null;
const finite = (value: number, otherwise: number): number => (Number.isFinite(value) ? value : otherwise);
const apply = (save: Save): string =>
    `${finite(save.food, 5)} ${finite(save.water, 6)} ${save.name ?? "unnamed"} ${save.since ?? "never"}`;
kept.set(1, { food: 1, water: 2, name: "a" });
console.log(apply({ ...saveOf(1)!, water: 3 }), JSON.stringify({ ...saveOf(1)!, water: 3 }));
console.log(apply({ ...saveOf(2)!, water: 0, since: 1 }), JSON.stringify({ ...saveOf(2)!, water: 0 }));
