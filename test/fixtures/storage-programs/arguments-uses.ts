/** What programs do with `arguments`: spreads, calls, copies, iterations, and array methods it lacks. */
const attempt = (name: string, run: () => unknown): void => { try { console.log(name, String(run())); } catch (e) { console.log(name, (e as Error).name); } };
function list(...v: unknown[]): number { return v.length; }
function f(..._values: unknown[]): void {
    const a = arguments as unknown as unknown[];
    attempt("map", () => a.map((x) => x));
    attempt("push", () => a.push(1));
    attempt("join", () => a.join());
    attempt("spread", () => [...a].join());
    attempt("spread call", () => list(...a, 1));
    attempt("apply", () => list.apply(null, a));
    attempt("max", () => Math.max(...(arguments as unknown as number[])));
    attempt("set", () => new Set(a).size);
    attempt("array from", () => Array.from(arguments, (x) => String(x) + "!").join());
    attempt("array from cast", () => Array.from(a).length);
    attempt("clone", () => { const c = structuredClone(arguments as unknown); return Array.isArray(c) + JSON.stringify(c); });
    attempt("iterator live", () => { let out = ""; for (const x of a) { out += String(x); arguments[1] = "changed"; } return out; });
    attempt("iterator grown", () => { let out = ""; arguments.length = 5; for (const x of a) out += String(x) + ";"; return out + JSON.stringify(arguments); });
    attempt("nan length", () => { (arguments as unknown as { length: unknown }).length = "x"; const n = [...a].length; arguments.length = 3; return n; });
    attempt("callee", () => (arguments as unknown as { callee: unknown }).callee);
    attempt("delete", () => { delete (arguments as unknown as Record<string, unknown>)["0"]; return Object.keys(arguments).join() + (0 in arguments) + String(arguments[0]); });
    attempt("isArray proto", () => (arguments as unknown) instanceof Array);
    attempt("destructure", () => { const [x, y] = a; return String(x) + String(y); });
    attempt("equal", () => arguments === (a as unknown as IArguments));
    const other = (): unknown => arguments;
    attempt("arrow", () => other() === arguments);
    attempt("json nested", () => JSON.stringify({ a: arguments, b: [arguments] }));
    attempt("weak", () => { const w = new WeakMap<object, number>(); w.set(arguments, 3); return w.get(arguments); });
    attempt("freeze", () => { const z = (function (..._v: unknown[]) { Object.freeze(arguments); arguments[0] = 5; return arguments[0]; }); return z(1); });
    attempt("assign", () => JSON.stringify(Object.assign({}, arguments)));
    attempt("map entries", () => new Map(arguments as unknown as [unknown, unknown][]).size);
}
f("a", "b", 3);
class K { n: number; constructor(..._v: unknown[]) { this.n = arguments.length; console.log(Array.isArray(arguments)); } m(..._v: unknown[]): string { return Object.prototype.toString.call(arguments) + arguments.length; } }
console.log(new K(1, 2).n, new K().m(undefined));
async function later(..._v: unknown[]): Promise<void> { await null; console.log(Array.isArray(arguments), arguments.length, arguments[0]); }
void later(4, 5);
