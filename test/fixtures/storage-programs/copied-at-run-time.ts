// A field a spread gives under a name only the run time knows is there.
interface Drop {
    readonly label: string;
}
function counted(names: readonly string[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
    return counts;
}
function labelled(names: readonly string[]): Record<string, Drop> {
    const drops: Record<string, Drop> = {};
    for (const name of names) drops[name] = { label: name.toUpperCase() };
    return drops;
}
const names = ["oak", "pine", "oak"];
const counts = { ...counted(names) };
console.log(counts.oak, counts.pine, counts.birch);
counts.oak ??= 10;
counts.birch ??= 20;
console.log(counts.oak, counts.birch, JSON.stringify(counts));
const drops = { ...labelled(names) };
console.log(drops.oak?.label, drops.birch?.label);
const both = { ...drops, ...labelled(["fir"]) };
console.log(both.oak?.label, both.fir?.label, both.elm === undefined);
console.log(JSON.stringify({ ...drops.oak }), JSON.stringify({ ...both.oak }));
console.log(JSON.stringify({ ...(both.fir ?? { label: "none" }) }));
both.elm ??= { label: "given" };
both.fir ??= { label: "never" };
console.log(both.elm.label, both.fir.label, Object.keys(both).join());
const copied: { fern?: number; moss?: number } = {
    ...(counted(["fern"]) as { fern?: number }),
};
console.log(copied.fern, copied.moss, JSON.stringify({ ...copied }));
