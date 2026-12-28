// An object asserted to be of a type it does not meet is kept in the list it is put in.
interface Spec { yaw: number; halfW: number; rise: number; endSlope?: number; round?: number; axis?: "u" | "v"; steps?: boolean }
interface Host { cx: number; layout: { w: number; r: number; axis: string | undefined } }
const derive = (s: Spec): Host["layout"] => ({ w: s.halfW * (s.round ?? 0) + (s.steps ? 1 : 0), r: s.rise + (s.endSlope ?? 0), axis: s.axis });
const INN = { halfW: 4.2, rise: 2.6, endSlope: 1 } as const;
const hostAt = (round: number): Host => ({ cx: 0, layout: derive({ ...(INN as unknown as Spec), round }) });
console.log(JSON.stringify(hostAt(1)));
const specs: Spec[] = [
    INN as unknown as Spec,
    { halfW: 3.25, rise: 2.6, endSlope: 1 } as unknown as Spec,
    { halfW: 10, rise: 26.52, endSlope: 1, axis: "u" } as unknown as Spec,
    { halfW: 10, rise: 26.52, endSlope: 1, axis: "v" } as unknown as Spec,
];
for (const round of [0, 1])
    for (const spec of specs) {
        const layout = derive({ ...spec, round });
        for (const host of [{ cx: 0, layout }, { cx: 12, layout }] as Host[]) console.log(host.cx, JSON.stringify(host.layout));
    }
