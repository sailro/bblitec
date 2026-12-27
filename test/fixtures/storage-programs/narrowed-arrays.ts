// An array held as unknown keeps its elements through a guard to a record,
// which an array may be, and the method of one of those is called.
class Matcher {
    constructor(
        readonly what: string,
        readonly met: (value: unknown) => boolean,
    ) {}
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function equal(a: unknown, b: unknown): boolean {
    if (b instanceof Matcher) return b.met(a);
    if (Object.is(a, b)) return true;
    if (!isObject(a) || !isObject(b)) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
            return false;
        for (let i = 0; i < a.length; i++)
            if (!equal(a[i], b[i])) return false;
        return true;
    }
    return false;
}

function closeTo(value: number): unknown {
    return new Matcher(
        `close to ${value}`,
        (given) => typeof given === "number" && Math.abs(given - value) < 1,
    );
}

const bounds = (at: number): [number, number] => [at, at + 2];

console.log(
    equal(bounds(1), [closeTo(1.5), closeTo(3)]),
    equal(bounds(4), [closeTo(1.5), closeTo(9)]),
    equal([1], [1]),
    equal([1, [2]], [1, [3]]),
);
