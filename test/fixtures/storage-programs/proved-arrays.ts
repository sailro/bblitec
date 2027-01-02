// Arrays proved to have no hole, and those that look so and have one: what a
// loop, a callback and a search are given is what JavaScript gives.
const show = (label: string, ...values: unknown[]): void =>
    console.log(label, ...values);

function counted(): void {
    const xs = [1, 2, 3];
    for (let i = 0; i < xs.length; i++) xs[i] = xs[i]! * 2;
    for (let i = xs.length - 1; i >= 0; i--) xs[i]! += 1;
    const n = 4;
    const flags = new Array<boolean>(n).fill(false);
    for (let i = 0; i < n; i++) flags[i] = i % 2 === 0;
    const names = ["a", "b"];
    names[1] = "c";
    names[names.length] = "d";
    let text = "";
    for (const name of names) text += name;
    let set = 0;
    for (const flag of flags) if (flag) set++;
    let sum = 0;
    xs.forEach((x, i) => {
        sum += x * i;
    });
    show("counted", xs, flags, text, set, sum, xs.find((x) => x > 5));
}

/** The counter goes past the length its test asks. */
function skipped(): void {
    const xs = [1, 2, 3];
    for (let i = 0; i < xs.length; i++) {
        i += 3;
        xs[i + 1] = 9;
        if (i > 8) break;
    }
    let holes = 0;
    for (const x of xs) if (x === undefined) holes++;
    show("skipped", holes, xs.length, xs.findIndex((x) => x === undefined));
}

/** The array is shortened under the counter. */
function shortened(): void {
    const xs = ["a", "b", "c", "d"];
    for (let i = 0; i < xs.length; i++) {
        if (i === 3) xs.length = 1;
        xs[i] = "z" + i;
    }
    let holes = 0;
    for (const x of xs) if (x === undefined) holes++;
    show("shortened", holes, xs, xs.map((x) => x + "?"));
    const ys = [1, 2, 3];
    ys.pop();
    ys.pop();
    ys[2] = 5;
    show("popped", ys, ys.find((y) => y === undefined), ys.includes(5));
}

/** The array a name stands for is another one by the time it is stored in. */
function replaced(): void {
    let xs = [1, 2, 3, 4];
    for (let i = 0; i < xs.length; i++) {
        if (i === 2) xs = [];
        xs[i] = 7;
        if (i > 4) break;
    }
    show("replaced", xs, xs.findIndex((x) => x === undefined));
}

function made(): void {
    const from = Array.from({ length: 2 }) as unknown[];
    show("made", from, from.length);
    const cut = [1, 2, 3];
    delete cut[1];
    show("deleted", cut, cut.findIndex((x) => x === undefined));
    const grown = [1];
    grown.length = 3;
    show("grown", grown, grown.map((x) => x + 1));
    const updated = [1];
    updated[3]!++;
    show("updated", updated.length, updated.findIndex((x) => x === undefined));
}

/** A search whose callback removes what it has still to visit. */
function searched(): void {
    const xs = [1, 2, 3];
    const seen: string[] = [];
    xs.find((x) => {
        seen.push(String(x));
        xs.length = 1;
        return false;
    });
    show("searched", seen, xs);
}

function emptied(): void {
    const list: string[] = [];
    let total = 0;
    for (let turn = 0; turn < 3; turn++) {
        list.length = 0;
        for (let i = 0; i <= turn; i++) list.push("n" + i);
        for (const each of list) total += each.length;
    }
    show("emptied", total, list.some((each) => each === "n2"));
}

counted();
skipped();
shortened();
replaced();
made();
searched();
emptied();
