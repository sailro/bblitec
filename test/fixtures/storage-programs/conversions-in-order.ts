// Making a text or a number of an object runs its methods, in the operands' order.
let x = 1;
class Text {
    toString(): string {
        x += 10;
        return "t";
    }
}
class More extends Text {
    override toString(): string {
        x += 2;
        return "m";
    }
}
class Count {
    valueOf(): number {
        x += 100;
        return 3;
    }
}
class Json {
    toJSON(): number {
        x += 7;
        return 1;
    }
}
const t = new Text();
const v = new Count();
const log = (...values: unknown[]): void => {
    console.log(...values);
    x = 1;
};
const all = (...values: unknown[]): string => values.map(String).join();

// A template, each value made a text before the next is read.
log(`${x} ${t} ${x}`);
log(all(x, `${t}`, x), `${t}${t}${x}`);
log(x + `${t}` + x, x + `-${t}`);
// An object of no `toString` has Object's, whatever its number is.
log(all(x, `${v}`, x), `${{ valueOf: () => 1 }}`, "" + v);
const literal = {
    toString(): string {
        x += 5;
        return "l";
    },
};
log(all(x, `${literal}`, x), x + ("" + literal));
const base: Text = new More();
log(all(x, `${base}`, x), x + `${base}`);
const either: Text | string = x > 0 ? t : "s";
log(x + `${either}` + x, x + ("" + either) + x);
const unknown: unknown = t;
log(`${x}${unknown}${x}`, x + String(unknown) + x);
const list = [t, t];
log(x + `${list}` + x, x + ("" + list) + x, x + list.join("+"));

// A concatenation, and an assignment of one.
log(x + ("" + t), "" + x + t + x);
let text = "a";
text += t;
log(all(x, (text += t), x), text);
text += x + `${t}` + x;
log(text);

// A number, and a comparison.
log(x + +v, x);
log(x - -v, ~v, x);
log(all(x, v < v, x), x + (v >= v ? 1 : 2), x);
log(all(x, (t as unknown as string) == "t", x), x);
let y = x;
y -= +v;
log(y, x);
log(Math.max(x, +v, x), Math.max(x, Number(v)), x);
const plus = (n: number): number => x + n;
log(plus(+v), x);

// A key, an element, an argument, a condition.
const record = { a: x, [`${t}`]: x, c: x };
log(JSON.stringify(record));
const map = new Map<number, string>([
    [x, `${t}`],
    [x, "" + t],
]);
log(JSON.stringify([...map]));
log([x, `${t}`, x].join(), `${t}` === "t" ? x : -1, x > 100 || `${t}`, x);
log(all(x, JSON.stringify(new Json()), x), JSON.stringify({ a: [new Json()] }));

// One whose result nothing reads.
const unread = `${t}`;
log(x);
void unread;
void `${t}`;
void +v;
void (v < v);
log(x);
if (`${t}`) log(x);

// A copy, which runs the getters of what it copies.
const getting = {
    get a(): number {
        x += 10;
        return 2;
    },
    b: 1,
};
const pair = (n: number, copy: { a: number; b: number }, m: number): string =>
    `${n} ${copy.a} ${m}`;
log(pair(x, { ...getting }, x));
log(x + { ...getting }.b + x, [x, { ...getting }.a, x].join());
