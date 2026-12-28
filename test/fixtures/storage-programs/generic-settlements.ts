// A generic transaction hands on what its operation settles to: a record for one caller, a primitive for another.
interface Refusal { readonly refusal: string }
type Placed = boolean | "pending" | Refusal;
type Result<T> = { accepted: true; value: T } | { accepted: false };
type Runner = <T>(operation: () => T | Promise<T>, settle?: (value: T) => void) => Promise<T | null>;
const rejected = (refusal: string): Refusal => ({ refusal });
const refusalOf = (result: Placed): string | null => (typeof result === "object" ? result.refusal : null);
let busy = false;
const transactions = {
    async run<T>(operation: () => T | Promise<T>): Promise<Result<T>> {
        if (busy) return { accepted: false };
        busy = true;
        try { return { accepted: true, value: await operation() }; } finally { busy = false; }
    },
};
let settling = false;
const runner: Runner = async (operation, settle) => {
    const result = await transactions.run(async () => {
        const value = await operation();
        settling = true;
        try { settle?.(value); } finally { settling = false; }
        return value;
    });
    return result.accepted ? result.value : null;
};
const late = { runEdit: (async <T>(operation: () => T | Promise<T>, settle?: (value: T) => void): Promise<T | null> => {
    const value = await operation();
    settle?.(value);
    return value;
}) as Runner };
const tool = (add: (x: number) => boolean) => async (click: { x: number }): Promise<Placed> => {
    const picked = await Promise.resolve(click.x);
    if (picked < 0) return rejected("outside");
    if (picked === 0) return "pending";
    return add(picked);
};
async function place(use: (click: { x: number }) => Placed | Promise<Placed>, x: number): Promise<void> {
    const edited = await late.runEdit(() => use({ x }), (result) => {
        console.log(settling, typeof result, refusalOf(result), result === true, result === "pending");
    });
    console.log(edited === null ? "refused" : typeof edited);
}
async function main(): Promise<void> {
    const window = tool((x) => x > 5);
    for (const x of [-1, 0, 3, 9]) await place(window, x);
    late.runEdit = runner;
    for (const x of [-1, 0, 3, 9]) await place(window, x);
    await place(() => rejected("sync"), 1);
}
void main();
export {};
