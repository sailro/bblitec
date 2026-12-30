// An error constructor converts its message as JavaScript does, whatever its type says it is.
interface Row { id: string; name: string | null }
const raw = JSON.parse('{"id":"a","name":null,"n":null}') as { id: string; name: string; n: string };
const show = (f: () => Error): void => { const e = f(); console.log(e.message, e.message.length, String(e), "message" in e); };
show(() => new Error(raw.name));
show(() => new TypeError(raw.name));
const missing = raw as unknown as { id: string; name: string; gone: string };
show(() => new Error(missing.gone));
show(() => new RangeError(raw.id));
const rows: Row[] = [{ id: "x", name: null }, { id: "y", name: "why" }];
for (const row of rows) show(() => new Error(row.name as string));
const values = JSON.parse("[1, true, null, [1,2], {}]") as string[];
for (const v of values) show(() => new Error(v));
const cause = new Error("outer", { cause: raw.name });
console.log(cause.cause === null, cause.message);
class Plain extends Error {}
show(() => new Plain(raw.name));
show(() => new Plain(missing.gone));
show(() => new Plain());
try { throw new Error(raw.name); } catch (e) { console.log((e as Error).message === "null"); }
const agg = new AggregateError([1, 2], raw.name); console.log(agg.message, agg.errors.length, Object.hasOwn(agg, "message"));
const bare = new AggregateError([], missing.gone); console.log(bare.message === "", Object.hasOwn(bare, "message"));
const empty = new Error(); console.log(Object.hasOwn(empty, "message"), empty.message === "", String(empty));
const blank = new Error(""); console.log(Object.hasOwn(blank, "message"));
const order: string[] = [];
const text = { toString() { order.push("text"); return "T"; } } as unknown as string;
const options = { get cause() { order.push("cause"); return 1; } };
const both = new Error(text, options); console.log(order.join(), both.message, both.cause);
try { new Error(Symbol("s") as unknown as string); } catch (e) { console.log(String(e)); }
try { new TypeError({ toString() { throw new RangeError("inner"); } } as unknown as string); } catch (e) { console.log(String(e)); }
const none = new Error("n", undefined); console.log("cause" in none);
const undef = new Error("n", { cause: undefined }); console.log("cause" in undef, undef.cause);
console.log(Error(raw.name).message, new Error(undefined).message === "", new Error(null as unknown as string).message);
class Wrapped extends TypeError { constructor(readonly code: number, options?: ErrorOptions) { super("code " + code, options); this.name = "Wrapped"; } }
const wrapped = new Wrapped(3, { cause: both }); console.log(wrapped.message, wrapped.cause === both, Object.keys(wrapped).join(), JSON.stringify(wrapped));
console.log("cause" in new Wrapped(4), new Plain("p", { cause: 0 }).cause);
