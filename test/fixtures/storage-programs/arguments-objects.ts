/** `arguments` is an array-like object of its own, not an array. */
function f(...values: unknown[]): void {
    const a = arguments;
    console.log(Array.isArray(arguments), Array.isArray(a), Array.isArray(values), typeof arguments, arguments.length);
    console.log(Object.prototype.toString.call(arguments), String(arguments), arguments instanceof Array);
    console.log(JSON.stringify(arguments), Object.keys(arguments).join());
    console.log("map" in arguments, "length" in arguments, 0 in arguments, 5 in arguments, "callee" in arguments);
    console.log((arguments as unknown as { map: unknown }).map === undefined, (arguments as unknown as { push: unknown }).push === undefined);
    console.log(arguments);
    console.log([...(arguments as unknown as unknown[])].length, Array.from(arguments).length);
    console.log([arguments].flat().length, ([] as unknown[]).concat(arguments).length);
    for (const k in arguments) console.log("key", k);
    for (const v of arguments as unknown as unknown[]) console.log("value", v);
    console.log(Object.entries(arguments).length, Object.values(arguments).length);
    console.log(Object.prototype.hasOwnProperty.call(arguments, "length"), Object.hasOwn(arguments, "0"));
    console.log(arguments[9] === undefined, (arguments as unknown as object) == null, !!arguments);
}
f(1, "two", null);
f();
function g(...values: number[]): unknown { arguments[5] = 3; const n = arguments.length; arguments.length = 1; return [n, arguments.length, arguments[5], JSON.stringify(arguments), values.length].join("|"); }
console.log(g(1, 2));
function spread(..._values: unknown[]): unknown { return { ...(arguments as unknown as object) }; }
console.log(JSON.stringify(spread("a", "b")));
const cloned = (function (..._v: unknown[]): unknown { return arguments; })(1, 2);
console.log(Array.isArray(cloned), JSON.stringify([cloned]), (cloned as ArrayLike<number>)[1]);
const m = new Map<unknown, unknown>([[cloned, "k"]]); console.log(m.get(cloned));
