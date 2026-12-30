// A variable a function tests, then finds as another run of itself left it.
const out: string[] = [];
const tick = (): Promise<void> => Promise.resolve();

// A run that waits lets another one in.
let held: string | null = "x";
async function take(n: number): Promise<string> {
    if (held === null) return "gone";
    await tick();
    const seen = held;
    held = null;
    const later = seen;
    return `${n}:${seen}:${seen === null}:${later ?? "d"}`;
}

let count: number | undefined = 1;
const drain = async (): Promise<string> => {
    if (!count) return "none";
    for await (const step of [tick(), tick()]) void step;
    const text = `${count} ${count ?? "d"} ${JSON.stringify([count])}`;
    count = undefined;
    return text;
};

// A generator's run is anyone's between two of its values.
let word: string | undefined = "w";
function* words(): Generator<string | undefined> {
    if (word === undefined) return;
    yield word;
    yield word;
    word = undefined;
}

// A function that calls itself, directly, through another, and from a list.
let name: string | undefined = "n";
function down(n: number): void {
    if (!name) {
        out.push("none");
        return;
    }
    if (n > 0) {
        down(n - 1);
        out.push(String(name), name === undefined ? "u" : "d", name ?? "e");
    } else name = undefined;
}

let level: number | null = 4;
const other = (n: number): void => lower(n - 1);
function lower(n: number): void {
    if (level === null) return;
    if (n === 0) {
        level = null;
        return;
    }
    other(n);
    out.push(`level ${level} ${level === null} ${JSON.stringify({ level })}`);
}

let each: number | string | undefined = "each";
function walk(list: readonly number[]): void {
    if (typeof each !== "string") return;
    if (list.length === 0) {
        each = undefined;
        return;
    }
    list.forEach((n) => walk(list.slice(n)));
    out.push(`each ${each}`);
}

class Holder {
    get value(): number {
        look(0);
        return 1;
    }
}
const holder = new Holder();
let kept: string | undefined = "k";
function look(n: number): void {
    if (kept === undefined) return;
    if (n === 0) {
        kept = undefined;
        return;
    }
    const { value } = holder;
    out.push(`kept ${holder.value + value} ${kept}`);
}

// A conversion of an object to a text or a number.
class Shown {
    constructor(private readonly clear: () => void) {}
    toString(): string {
        this.clear();
        return "S";
    }
}
class Counted {
    constructor(private readonly clear: () => void) {}
    valueOf(): number {
        this.clear();
        return 3;
    }
}
let said: string | undefined = "said";
const shown = new Shown(() => say(0));
const counted = new Counted(() => say(0));
function say(n: number): void {
    if (said === undefined) return;
    switch (n) {
        case 0:
            said = undefined;
            return;
        case 1:
            out.push(`${shown} ${said}`);
            return;
        case 2:
            out.push("" + shown, String(said));
            return;
        case 3:
            out.push(String(shown), String(said));
            return;
        case 4:
            out.push([shown].join(), String(said));
            return;
        case 5:
            out.push(String(+counted), String(said));
            return;
        case 6:
            out.push(String(counted > counted), String(said));
            return;
        case 7: {
            const held: unknown = shown;
            out.push(`${held}`, String(said));
        }
    }
}

// Another turn of a loop, and a variable of the function around.
let left: number | undefined = 2;
function turns(n: number): void {
    if (left === undefined) return;
    for (let i = 0; i < 2; i++) {
        out.push(`turn ${i} ${left}`);
        if (n > 0) turns(0);
        else left = undefined;
        if (n === 0) return;
    }
}
function around(): string {
    let inner: string | undefined = "i";
    const run = (n: number): string => {
        if (inner === undefined) return "e";
        if (n === 0) {
            inner = undefined;
            return "s";
        }
        return run(n - 1) + String(inner);
    };
    return run(1);
}

// One that tests again after what let another run in.
let timer: number | undefined = 3;
function restart(n: number): string {
    if (n > 0) restart(n - 1);
    if (timer !== undefined) {
        const text = `${timer.toFixed(1)} ${timer}`;
        timer = undefined;
        return text;
    }
    timer = n;
    return "set";
}

// One that reads a member of the value throws there.
let needed: { text: string } | undefined = { text: "need" };
function need(n: number): number {
    if (needed === undefined) return 0;
    if (n === 0) {
        needed = undefined;
        return 0;
    }
    return need(n - 1) + needed.text.length;
}

async function main(): Promise<void> {
    out.push(...(await Promise.all([take(1), take(2)])));
    out.push(...(await Promise.all([drain(), drain()])));
    const first = words();
    const second = words();
    const read = (from: Generator<string | undefined>): string => {
        const { done, value } = from.next();
        return `${done} ${String(value)}`;
    };
    out.push(read(first), read(second), read(second), read(second));
    out.push(read(first), read(first));
    down(1);
    lower(2);
    walk([1]);
    look(1);
    turns(1);
    for (let n = 1; n < 8; n++) {
        said = "said";
        say(n);
    }
    out.push(around(), restart(2), restart(0));
    try {
        out.push(String(need(1)));
    } catch (error) {
        out.push(String(error instanceof Error));
    }
    console.log(out.join("\n"));
}
void main();
