interface Sub { mesh: string; tint: number }
const KINDS = ["a", "b", "c"] as const;
const subs: (Sub[] | null)[] = KINDS.map(() => null);
const loads: (Promise<boolean> | null)[] = KINDS.map(() => null);
const visible: string[] = [];
async function load(index: number): Promise<boolean> {
    const pending = loads[index];
    if (pending) return pending;
    loads[index] = (async () => {
        try {
            if (subs[index] === null) {
                const ready: Sub[] = [];
                for (let i = 0; i <= index; i++) ready.push({ mesh: KINDS[index]! + i, tint: i });
                subs[index] = ready;
            }
        } catch (e) { console.warn(e); loads[index] = null; return false; }
        const meshes = subs[index]!.map((s) => s.mesh);
        visible.push(...meshes);
        for (const s of subs[index]!) s.tint += 1;
        return true;
    })();
    return loads[index]!;
}
void (async () => {
    await load(0); await load(2); await load(2);
    console.log(visible.join(), subs[1] === null, subs[9] === undefined, subs[9] == null);
    console.log(subs[2]!.length);
    for (const list of subs) if (list) console.log(list.reduce((n, s) => n + s.tint, 0));
})();
