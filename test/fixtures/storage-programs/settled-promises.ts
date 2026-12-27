// A promise the program settles: its functions kept, passed on, called late or twice.
interface Dump { id: number; rows: { x: number; name: string }[] }
const waiting = new Map<number, (dump: Dump) => void>();
const ask = (id: number, late: boolean): Promise<Dump> => new Promise((resolve) => {
    waiting.set(id, resolve);
    setTimeout(() => { if (waiting.delete(id)) resolve({ id: -id, rows: [] }); }, late ? 20 : 0);
});
const answer = (dump: Dump): void => { const resolve = waiting.get(dump.id); if (resolve) { waiting.delete(dump.id); resolve(dump); resolve({ id: 99, rows: [] }); } };
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let finish: (() => void) | undefined;
const turn = new Promise<void>((resolve) => { finish = resolve; });
const first = async <T>(value: T, fail: boolean): Promise<T> => await new Promise<T>((resolve, reject) => { if (fail) reject(new Error("no")); else resolve(value); });
async function main(): Promise<void> {
    const dump: Dump = { id: 3, rows: [{ x: 1, name: "a" }] };
    const asked = ask(3, true); answer(dump);
    const got = await asked;
    got.rows[0]!.x += 2;
    console.log(got === dump, dump.rows[0]!.x, (await ask(4, false)).id);
    await sleep(1);
    turn.then(() => console.log("turned"));
    finish?.();
    console.log(await first(5, false), (await first({ k: "v" }, false)).k);
    try { await first("x", true); } catch (error) { console.log((error as Error).message); }
    try { await new Promise<number>(() => { throw new TypeError("early"); }); } catch (error) { console.log((error as Error).name); }
    try { await new Promise<number>((resolve) => { resolve(1); throw new TypeError("late"); }).then((n) => console.log("kept", n)); } catch { console.log("wrong"); }
    console.log(await new Promise<string>((resolve) => resolve(sleep(1).then(() => "adopted"))));
    const absent = await new Promise<{ file: string } | null>((resolve) => { resolve(null); });
    console.log(absent);
    const executor = (resolve: (n: number) => void): void => resolve(8);
    console.log(await new Promise(executor), typeof new Promise<void>(() => {}).then);
}
void main();
export {};
