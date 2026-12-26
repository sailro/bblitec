// An assertion checks nothing: a stored null or undefined passes it, into the locals, parameters and fields it is given to.
interface Arc {
    from: number;
    to: number;
}
interface Plan {
    key: string;
    arcs: Arc[];
}
const plans = new Map<number, Plan>([
    [1, { key: "a", arcs: [{ from: 0, to: 2 }] }],
    [2, { key: "b", arcs: [] }],
]);
const signature = (arcs: readonly Arc[] | null): string => JSON.stringify(arcs);
function lay(name: string, arcs: readonly Arc[] | null): number {
    return arcs ? arcs.length : -name.length;
}
function total(arcs: Arc[]): number {
    let sum = 0;
    for (const a of arcs ?? []) sum += a.to - a.from;
    return sum;
}
const lists = [1, 2, 3].map((id) => {
    const plan = plans.get(id);
    return plan?.key === "a" ? plan.arcs : null;
});
for (let i = 0; i < lists.length; i++) {
    const arcs = lists[i]!;
    console.log(signature(arcs), lay("x", arcs), total(arcs));
}
class Holder {
    current: Plan | null = null;
    size = 3;
    next?: Plan;
    key(): string {
        const plan = this.current!;
        const size = this.size;
        return plan === null ? "none" + size : plan.key + (size + 1);
    }
    other(): Plan {
        return this.next as Plan;
    }
}
const h = new Holder();
console.log(h.key(), h.other() === undefined);
h.current = plans.get(1)!;
h.size = 4;
h.next = h.current;
console.log(h.key(), h.other().key);
const named: Record<string, { v: number } | undefined> = {
    a: { v: 1 },
    b: undefined,
};
const got = [named["a"]!, named["b"]!];
console.log(got.map((g) => g?.v ?? -1).join());
