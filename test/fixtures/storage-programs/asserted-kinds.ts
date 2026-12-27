// What a saved file or a message holds is of any kind, whatever type an assertion gives it: the program tests it.
interface Digest {
    composed: number;
}
const digest = (declared: unknown): string => {
    const composed = (declared as Digest | undefined)?.composed;
    return typeof composed === "number" ? `n${composed}` : "none";
};
console.log(digest({ composed: 6 }), digest({ composed: "6" }), digest({}));

interface Save {
    level?: number;
    name?: string;
    done?: boolean;
    best: number | null;
    seed: number | undefined;
    mixed?: number | string;
}
const show = (value: unknown): string => `${typeof value} ${String(value)}`;
const optional = (level?: number): string => show(level);
const defaulted = (level: number = 4): string => show(level);
const nullable = (best: number | null): string => show(best);
const named = (save: unknown): string | undefined => (save as Save).name;
const called = (
    each: (done: boolean | undefined) => string,
    save: unknown,
): string => each((save as Save).done);
function report(input: unknown): string {
    const save = input as Save;
    const { level, best, seed = 7 } = save;
    const name = named(save);
    const done = save.done ?? undefined;
    const chosen = input ? save.level : undefined;
    const mixed = save.mixed;
    let later: number | undefined;
    later ??= save.seed;
    const copy = later;
    const read = (): string => show(copy);
    return [
        show(level),
        show(best),
        show(seed),
        show(name),
        show(done),
        show(chosen),
        show(mixed),
        read(),
        optional(save.level),
        defaulted(save.level),
        nullable(save.best),
        called((each) => show(each), save),
    ].join();
}
const saves: unknown[] = [
    { level: 1, name: "a", done: true, best: 2, seed: 3, mixed: 4 },
    { level: "1", name: 5, done: "yes", best: "2", seed: "3", mixed: true },
    { level: null, name: null, done: null, best: null, seed: null, mixed: null },
    {},
];
for (const save of saves) console.log(report(save));

const parsed = (text: string): string => {
    const level = (JSON.parse(text) as Save | null)?.level;
    return Number.isFinite(level) ? `n${level! + 1}` : show(level);
};
console.log(parsed('{"level":6}'), parsed('{"level":"6"}'), parsed("null"));

// A test of several kinds leaves the value of one of them.
const field = (packet: unknown): string | null => {
    const value = (packet as Save).name as string | null | undefined;
    if (value === null || typeof value === "string") return value;
    return "legacy";
};
const stable = (value: number): boolean =>
    Number.isSafeInteger(value) && value > 0;
for (const save of saves) {
    const seed = (save as Save).seed;
    console.log(
        field(save),
        stable((save as { seed?: unknown }).seed as number),
        seed === undefined,
        seed == null,
        seed ? 1 : 0,
    );
}

// A list of anything holds a primitive beside another list.
const inner: number[] = [2];
const beside: unknown[] = [inner, 4];
(beside[0] as unknown[]).push("t");
console.log(inner.length, beside.length, JSON.stringify(beside));

// One every object gives a number stays one.
const own: Save[] = [{ level: 2, best: 1, seed: 1 }, { best: null, seed: 2 }];
let sum = 0;
for (const save of own) {
    const level = save.level;
    if (level !== undefined) sum += level * 2;
}
console.log(sum);

// A test of a value where another replaces it tells nothing of its kind.
const chosen = (value: string | null): string => {
    const text = value || "none";
    return typeof text;
};
// What a value of any type was made of stays its kind where a type names another.
const relabelled = (): string => {
    const raw: unknown = "text";
    const count = raw as number;
    const copy: number = count;
    return typeof copy;
};
// A private method and the one a class extends take what an assertion gives them.
class Reader {
    protected kind(value: number): string {
        return typeof value;
    }
}
class Checked extends Reader {
    #own(value: boolean): string {
        return typeof value;
    }
    read(save: unknown): string {
        const { level, done } = save as Required<Save>;
        return `${this.#own(done)} ${super.kind(level)}`;
    }
}
// A parameter named undefined is no absent value.
const same = (undefined: unknown, value: unknown): string =>
    value === undefined ? show(value) : "other";
const checked = new Checked();
for (const save of saves)
    console.log(chosen((save as Save).name as string | null), checked.read(save));
console.log(relabelled(), same("a", "a"), same(1, "a"));
export {};
