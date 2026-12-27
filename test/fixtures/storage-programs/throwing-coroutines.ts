async function bad(): Promise<number> { throw new TypeError("typed"); }
async function side(log: string[]): Promise<void> { log.push("in"); throw new Error("void"); }
async function text(n: number): Promise<{ n: number }> { if (n > 0) throw new RangeError("range"); else throw new Error("other"); }
class Store { async load(): Promise<string[]> { throw new Error("offline"); } }
const log: string[] = [];
const said = (p: Promise<unknown>, name: string) => p.then(() => console.log(name, "ok"), (e) => console.log(name, (e as Error).name, (e as Error).message));
void said(bad(), "a").then(() => said(side(log), "b")).then(() => said(text(1), "c")).then(() => said(text(0), "d")).then(() => said(new Store().load(), "e")).then(async () => { try { await bad(); } catch (e) { console.log("caught", (e as Error).message); } finally { console.log(log.join()); } });
console.log("sync end");
function* broken(): Generator<number> { throw new Error("gen"); }
async function* later(): AsyncGenerator<number> { throw new Error("agen"); }
const it = broken(); console.log("made"); try { it.next(); } catch (e) { console.log((e as Error).message); } console.log(it.next().done);
void (async () => { try { for await (const n of later()) console.log(n); } catch (e) { console.log((e as Error).message); } })();
export {};
