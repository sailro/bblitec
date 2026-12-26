// A field declared as one of several arrays, told apart by a discriminant.
interface Arc {
    a0: number;
    a1: number;
}
interface Edge {
    side: number;
    a0: number;
    a1: number;
}
type Openings =
    { kind: "circle"; openings: Arc[] } | { kind: "rect"; openings: Edge[] };

const joinArcs = (arcs: readonly Arc[]): Arc[] => {
    const joined: Arc[] = [];
    for (const arc of arcs) {
        const last = joined[joined.length - 1];
        if (last && arc.a0 <= last.a1) last.a1 = Math.max(last.a1, arc.a1);
        else joined.push({ ...arc });
    }
    return joined.length === 0 ? [{ a0: 0, a1: 6 }] : joined;
};
const joinEdges = (edges: readonly Edge[]): Edge[] => {
    const joined: Edge[] = [];
    for (let side = 0; side < 4; side++)
        for (const edge of edges.filter((each) => each.side % 4 === side))
            joined.push({ side, a0: edge.a0, a1: edge.a1 });
    return joined;
};
const hosts = ["circle", "rect", "circle", "rect"];
const plan: Openings[] = hosts.map((kind) =>
    kind === "circle"
        ? { kind: "circle", openings: [] }
        : { kind: "rect", openings: [] },
);
const added: Openings[] = hosts.map((kind, index) =>
    kind === "circle"
        ? {
              kind: "circle",
              openings: [
                  { a0: index, a1: index + 2 },
                  { a0: 1, a1: 3 },
              ],
          }
        : { kind: "rect", openings: [{ side: 5, a0: -index, a1: 1 }] },
);
plan.forEach((each, index) => {
    const other = added[index]!;
    if (each.kind === "circle" && other.kind === "circle")
        each.openings.push(...other.openings);
    else if (each.kind === "rect" && other.kind === "rect")
        each.openings.push(...other.openings);
});
for (const each of plan) {
    if (each.kind === "circle") each.openings = joinArcs(each.openings);
    else each.openings = joinEdges(each.openings);
}
const spans = plan.map((each) =>
    each.kind === "circle"
        ? each.openings.map((arc) => arc.a1 - arc.a0)
        : each.openings.map((edge) => edge.side),
);
console.log(JSON.stringify(plan));
console.log(JSON.stringify(spans), JSON.stringify(joinArcs([])));
console.log(
    plan.map((each) => Object.keys(each.openings[0] ?? {}).join()).join("|"),
);
export {};
