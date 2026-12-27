// Members a type says every object has, tested for by code given objects that lack them.
interface Planner {
    walkable(x: number): boolean;
    seat(x: number, home: number): boolean;
    label: string;
    tags: string[];
    size: number;
    open: boolean;
    origin: { x: number };
}

function plan(planner: Planner): string {
    const seat =
        planner.seat !== undefined
            ? (at: number): boolean => planner.seat(at, 1)
            : null;
    const tags = planner.tags ?? ["none"];
    const origin = planner.origin || { x: -1 };
    return [
        planner.walkable(1),
        seat === null ? "free" : seat(2),
        planner.label === undefined,
        planner.tags == null,
        tags.join("+"),
        planner.label || "unnamed",
        planner.size ?? 7,
        origin.x,
        planner.open ? "open" : "shut",
        !planner.origin,
        planner.origin && planner.tags ? "both" : "not both",
    ].join(" ");
}

const own: Planner = {
    walkable: (x) => x > 0,
    seat: (x, home) => x > home,
    label: "a",
    tags: ["t", "u"],
    size: 3,
    open: true,
    origin: { x: 4 },
};
console.log(plan(own));
console.log(plan({ walkable: () => true } as unknown as Planner));
