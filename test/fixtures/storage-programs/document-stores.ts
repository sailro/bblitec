/** The program's own objects, stored in a parsed document and read back from it by name, by index and by key. */
const SAVE = { towers: [{ x: 1, z: 2 }], tags: {} };
function created() {
    const raw = JSON.parse(JSON.stringify(SAVE));
    raw.bridges = [
        { a: [0, 1], sag: 1, host: { kind: "ground" } },
        { a: [2, 3], sag: 2, host: { kind: "house", hid: 2 } },
    ];
    raw.doors = [{ house: 1 }];
    return raw;
}
function changed(key: string) {
    const raw = created();
    raw.towers[0].x = 6;
    raw.bridges[1] = {
        a: [5, 6],
        sag: 3,
        host: { kind: "tower", hid: 3 },
        extra: "e",
    };
    raw.bridges[0].host = { kind: "tower", hid: 4, side: "left" };
    raw.doors.push({ house: 2, side: 1 });
    raw.doors[0] = null;
    raw.towers.push({ x: 9, level: 3 });
    raw.towers[1].level = "high";
    raw.tags[key] = [{ tag: 1 }];
    raw.tags[key].push({ tag: 2, more: true });
    raw.tags.named = { tag: 3 };
    raw.tags["na" + key] = { other: 4 };
    return raw;
}
const raw = changed("med");
console.log(JSON.stringify(raw));
console.log(
    raw.doors.length,
    raw.bridges[1].host.hid,
    raw.tags.med[1].more,
    raw.tags.named.other,
);
for (const bridge of raw.bridges) console.log(bridge.host.kind, bridge.sag);
