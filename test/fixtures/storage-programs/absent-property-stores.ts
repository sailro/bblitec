interface Envelope {
    id: number;
    x: number;
    y: number;
    note?: string;
}
interface Host {
    readonly key: string;
}
type Placed<T> = T & { hostLocal?: { handle: Host; y: number } };
const hosts = new Map<number, Host>([
    [1, { key: "one" }],
    [2, { key: "two" }],
]);
const place = <T extends { id: number }>(
    envelope: Placed<T>,
    y: number,
): Placed<T> => {
    const handle = hosts.get(envelope.id);
    if (!handle) throw new Error("missing");
    const placement =
        envelope.hostLocal ?? (envelope.hostLocal = { handle, y });
    placement.handle = handle;
    placement.y = y;
    return envelope;
};
const envelopeAt = (index: number): Envelope => {
    const out: Envelope = { id: 0, x: 0, y: 0 };
    out.id = index;
    out.x = index * 2;
    return out;
};
const first = envelopeAt(1);
console.log(
    "hostLocal" in first,
    JSON.stringify(first),
    Object.keys(first).join(),
);
const placed = place(first, 5);
console.log(
    placed === first,
    "hostLocal" in first,
    placed.hostLocal?.handle.key,
    placed.hostLocal?.y,
);
first.note = "after";
console.log(JSON.stringify(first), Object.keys(first).join());
const second = envelopeAt(2);
second.note = "before";
place(second, 9);
console.log(JSON.stringify(second), Object.keys(second).join());
console.log(
    JSON.stringify({ ...second }),
    JSON.stringify(place(second, 10).hostLocal),
);
const { hostLocal, ...bare } = place(envelopeAt(1), 1);
console.log(hostLocal?.y, JSON.stringify(bare));
interface Grab {
    index: number;
}
interface DoorGrab extends Grab {
    refused?: boolean;
}
const grab: Grab = { index: 4 };
const refuse = (g: DoorGrab): boolean => {
    const first = !g.refused;
    g.refused = true;
    return first;
};
console.log(refuse(grab), refuse(grab), JSON.stringify(grab));

export {};
