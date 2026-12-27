// Rows read from a save, kept beside rows the program makes.
interface Win { ang: number; y: number; id?: number; tint?: [number, number, number] }
interface Tower { id?: number; x: number; z: number; r: number; windows: Win[]; color?: string; kind?: "a" | "b" }
interface Save { v: number; towers: Tower[]; note?: string; tiers: Record<string, number> }
const isObj = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const num = (value: unknown, fallback: number): number => typeof value === "number" && Number.isFinite(value) ? value : fallback;
function parseTower(raw: unknown): Tower | null {
    if (!isObj(raw)) return null;
    const windows = Array.isArray(raw.windows) ? (raw.windows as Win[]).filter((each) => isObj(each)).map((each) => ({ ...each, ang: num(each.ang, 0) })) : [];
    return { ...(raw as unknown as Tower), x: num(raw.x, 0), z: num(raw.z, 0), r: num(raw.r, 1), windows };
}
function parseSave(raw: unknown): Save | null {
    if (!isObj(raw) || raw.v !== 3) return null;
    const save = raw as unknown as Save;
    const towers = Array.isArray(raw.towers) ? raw.towers.map(parseTower).filter((each): each is Tower => each !== null) : [];
    return { ...save, towers, tiers: { ...(isObj(raw.tiers) ? (raw.tiers as Record<string, number>) : {}) } };
}
const text = '{"v":3,"note":"hi","towers":[{"x":1,"z":2,"r":3,"id":7,"windows":[{"ang":0.5,"y":2,"tint":[1,2,3]}]},{"x":4,"z":5,"windows":[],"color":"red"},5],"tiers":{"oak":2}}';
const save = parseSave(JSON.parse(text));
const towers: Tower[] = [];
if (save) for (const tower of save.towers) towers.push(tower);
towers.push({ x: 9, z: 8, r: 2, windows: [{ ang: 1, y: 1 }], kind: "a" });
const restored = parseSave(JSON.parse(JSON.stringify({ v: 3, towers, tiers: { elm: 4 } })));
if (restored) towers.splice(0, towers.length, ...restored.towers);
let sum = 0;
for (const tower of towers) { tower.x += 1; for (const window of tower.windows) sum += window.ang + (window.tint?.[1] ?? 0); sum += tower.x * tower.r; }
console.log(sum, towers.length, JSON.stringify(towers), save?.tiers.oak);
export {};
