interface Timing { readonly seconds: number; readonly frameCount: number; readonly contactPhase?: number }
type Profile = readonly (Timing | null)[];
const COUNT = 5;
function normalize(input: Profile): Profile {
    if (!Array.isArray(input) || input.length > COUNT) throw new Error("bad");
    return Object.freeze(Array.from({ length: COUNT }, (_, slot) => {
        const row = input[slot];
        if (row == null) return null;
        if (!Number.isFinite(row.seconds) || row.seconds < 0) throw new Error("bad " + slot);
        return Object.freeze({ seconds: row.seconds, frameCount: row.frameCount, ...(row.contactPhase === undefined ? {} : { contactPhase: row.contactPhase }) });
    }));
}
const table: Record<string, unknown> = { normalize, COUNT };
let n = 0;
for (const [k, v] of Object.entries(table)) if (typeof v === "function") n += k.length;
console.log(n);
const mk = (n: number): Profile => normalize(Array.from({ length: n }, (_, i) => { const c = [1, 0, 3][i]; if (!c) return null; return { seconds: c, frameCount: 2 }; }));
for (const r of mk(3)) console.log(r?.seconds, r?.contactPhase);
const back = normalize([null, { seconds: 1, frameCount: 1 }]);
for (let i = 0; i < 7; i++) { const r = back[i]; console.log(r === null, r === undefined, r == null, typeof r, r ? r.seconds : "-"); }
