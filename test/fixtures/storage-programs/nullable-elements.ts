interface Wheel {
    readonly id: number;
    spin: number;
    label?: string;
}
const slots: (Wheel | null)[] = new Array(4).fill(null);
slots[1] = { id: 7, spin: 0.5 };
slots[3] = { id: 9, spin: 1.5, label: "nine" };
const show = (w: Wheel | null | undefined): string =>
    w === null
        ? "null"
        : w === undefined
          ? "undefined"
          : `${w.id}:${w.spin}:${w.label ?? "-"}`;
console.log(
    slots.map(show).join(","),
    show(slots[8]),
    show(slots[0]),
    slots.length,
);
for (const slot of slots) if (slot) slot.spin += 1;
console.log(
    slots
        .filter((s): s is Wheel => s !== null)
        .map((s) => s.spin)
        .join(","),
);
console.log(
    slots.findIndex((s) => s === null),
    slots.indexOf(null),
    slots.indexOf(slots[3]!),
    slots.includes(slots[1]!),
);
const held = slots[3];
slots[3] = null;
console.log(show(held), show(slots[3]), JSON.stringify(slots));
const copy = [...slots, null, { id: 3, spin: 3 }];
console.log(copy.map(show).join("|"));
const sorted = [...slots].sort((a, b) => (a?.id ?? 0) - (b?.id ?? 0));
console.log(sorted.map(show).join(","));
const last = slots.at(-3);
console.log(
    show(last),
    show(slots.find((s) => s?.id === 7)),
    show(slots.find((s) => s?.id === 70)),
);

export {};
