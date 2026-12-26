/** A generic function whose type parameter admits undefined, given objects and nothing. */
interface Bridge { sag?: number; hostA?: { kind: string; hid?: number }; hostB?: { kind: string; hid?: number } }
interface Ids { houseHost<X extends { kind: string; hid?: number } | undefined>(host: X): X | undefined; count: number }
function migrate(version: number, houses: number[]): Ids {
    const known = new Set(houses);
    return {
        count: version,
        houseHost: <X extends { kind: string; hid?: number } | undefined>(host: X): X | undefined => {
            if (host?.kind !== "house") return host;
            if (host.hid === undefined || !known.has(host.hid)) return undefined;
            return { ...host, hid: host.hid + 100 };
        },
    };
}
function normalize(bridges: Bridge[]): Bridge[] {
    const ids = migrate(80, [5]);
    return bridges.map((bridge) => {
        const { hostA, hostB, ...rest } = bridge;
        const a = ids.houseHost(hostA);
        const b = ids.houseHost(hostB);
        return { ...rest, ...(a ? { hostA: a } : {}), ...(b ? { hostB: b } : {}) };
    });
}
console.log(JSON.stringify(normalize([{ sag: 1, hostA: { kind: "house", hid: 5 } }, { hostA: { kind: "house", hid: 7 } }, { hostA: { kind: "ground" } }])));
interface Stair { anchorA: { kind: string; hid?: number }; anchorB: { kind: string; hid?: number } }
function stairs(given: Stair[]) {
    const ids = migrate(81, [5]);
    return given.map((stair) => ({ ...stair, anchorA: ids.houseHost(stair.anchorA) ?? { kind: "ground" }, anchorB: ids.houseHost(stair.anchorB) ?? { kind: "ground" } }));
}
console.log(JSON.stringify(stairs([{ anchorA: { kind: "house", hid: 5 }, anchorB: { kind: "house", hid: 9 } }])));
