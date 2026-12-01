/**
 * The string methods that, on a primitive string with primitive arguments,
 * run no program code and throw nothing: a call of one only yields a value
 * (`hasEffects`), which generation computes as JavaScript does
 * (`generationValue`). Each converts its arguments as the method does.
 */
type Primitive = string | number | boolean;

/** A number argument, `undefined` kept as absent. */
function at(args: readonly Primitive[], index: number): number | undefined {
    const value = args[index];
    return value === undefined ? undefined : Number(value);
}

export const PURE_STRING_METHODS: ReadonlyMap<
    string,
    (
        receiver: string,
        args: readonly Primitive[],
    ) => string | number | boolean | undefined
> = new Map<
    string,
    (
        receiver: string,
        args: readonly Primitive[],
    ) => string | number | boolean | undefined
>([
    ["startsWith", (s, a) => s.startsWith(String(a[0]), at(a, 1))],
    ["endsWith", (s, a) => s.endsWith(String(a[0]), at(a, 1))],
    ["includes", (s, a) => s.includes(String(a[0]), at(a, 1))],
    ["indexOf", (s, a) => s.indexOf(String(a[0]), at(a, 1))],
    ["lastIndexOf", (s, a) => s.lastIndexOf(String(a[0]), at(a, 1))],
    ["toUpperCase", (s) => s.toUpperCase()],
    ["toLowerCase", (s) => s.toLowerCase()],
    ["trim", (s) => s.trim()],
    ["trimStart", (s) => s.trimStart()],
    ["trimEnd", (s) => s.trimEnd()],
    ["slice", (s, a) => s.slice(at(a, 0), at(a, 1))],
    ["substring", (s, a) => s.substring(at(a, 0) ?? 0, at(a, 1))],
    ["at", (s, a) => s.at(at(a, 0) ?? 0)],
    ["charAt", (s, a) => s.charAt(at(a, 0) ?? 0)],
    ["charCodeAt", (s, a) => s.charCodeAt(at(a, 0) ?? 0)],
    ["codePointAt", (s, a) => s.codePointAt(at(a, 0) ?? 0)],
]);
