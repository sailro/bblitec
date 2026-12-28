import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { createCompilerProgram } from "../src/compiler/program.js";
import { lowerProgram } from "../src/ir/frontend.js";
import { freshLocalId } from "../src/ir/model.js";
import { IrRefusal } from "../src/ir/refusal.js";
import { walkFunction } from "../src/ir/walk.js";
import { irCorpusPrograms } from "./language-construct-programs.js";
import { assertLines, lowered } from "./ir-fixture.js";

test("a fresh local id scans more bindings than a single call can take", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        "function echo(x: number) { return x; } echo(1);",
        resolve("many-locals.ts"),
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const fn = ir.functions.find((each) => each.name === "echo")!;
    const parameter = fn.parameters[0]!;
    const count = 160_000;
    // Grow the IR directly: parsing this many declarations isn't under test.
    for (let id = 1; id <= count; id++)
        fn.locals.push({ ...parameter.local, id });
    assert.equal(freshLocalId(ir), count + 1);
    fn.parameters.push({
        ...parameter,
        local: { ...parameter.local, id: count + 7 },
    });
    assert.equal(freshLocalId(ir), count + 8);
});

test("lowers literals, locals and operators", () => {
    assertLines(
        lowered(`const n = 1, s = "a", b = true, z = null, u = undefined, big = 12n;
let x = n;
x += 2;
x++;
const t = \`n=\${x}\`;
const neg = -x, not = !b, kind = typeof s;
const pick = b ? s : t;
const either = z ?? u ?? "none";
const ok = x > 1 && s !== "b";
const v = x as number;
const w = (s satisfies string)!;
`),
        [
            "function entry@0() -> void",
            "  local x#6: number reassigned",
            "  declare z#3 = constant(null)",
            "  declare u#4 = constant(undefined)",
            "  declare big#5 = constant(12n)",
            "  declare x#6 = local(n#0)",
            "  assign(local(x#6), +=, constant(2))",
            "  update(postfix ++, local(x#6))",
            '  declare t#7 = template("n=", local(x#6), "")',
            "  declare neg#8 = unary(-, local(x#6))",
            "  declare kind#10 = unary(typeof, local(s#1))",
            "  declare pick#11 = conditional(local(b#2), local(s#1), local(t#7))",
            '  declare either#12 = logical(??, logical(??, local(z#3), local(u#4)), constant("none"))',
            '  declare ok#13 = logical(&&, binary(>, local(x#6), constant(1)), binary(!==, local(s#1), constant("b")))',
            "  declare v#14 = view(local(x#6))",
            "  declare w#15 = view(view(local(s#1)))",
        ],
    );
});

test("lowers object literals to one layout per site and destructuring to declares", () => {
    assertLines(
        lowered(`const point = { x: 1, y: 2 };
const other = { x: 3, y: 4 };
const label = "p";
const tagged = { label, ["k"]: point, run() { return 1; } };
const { x, y: why = 5 } = point;
const [a, , c = 9, ...rest] = [1, 2, 3, 4, 5];
let p = 0, q = 1;
[p, q] = [q, p];
const read = tagged.k.x + tagged["label"].length + other?.y;
const items = [1, ...rest];
`),
        [
            "layout L0 literal ir-frontend.ts:1:15 { x: number, y: number }",
            "layout L1 literal ir-frontend.ts:2:15 { x: number, y: number }",
            "layout L2 literal ir-frontend.ts:4:16 { label: string, k: { x: number; y: number; }, run: () => number }",
            "  declare tagged#3 = object(L2, label: local(label#2), k: local(point#0), run: closure(run@1))",
            "  declare tmp#4 = local(point#0)",
            "  declare x#5 = property(local(tmp#4), x)",
            "  declare tmp#6 = property(local(tmp#4), y)",
            "  declare why#7 = conditional(binary(===, local(tmp#6), constant(undefined)), constant(5), local(tmp#6))",
            "  declare a#9 = element(local(tmp#8), constant(0))",
            "  local tmp#10: 3",
            "  declare c#11 = conditional(binary(===, local(tmp#10), constant(undefined)), constant(9), local(tmp#10))",
            "  declare rest#12 = call(intrinsic(Array.prototype.slice, local(tmp#8)), constant(3))",
            "  declare tmp#15 = array(local(q#14), local(p#13))",
            "  assign(local(p#13), element(local(tmp#15), constant(0)))",
            "  assign(local(q#14), element(local(tmp#15), constant(1)))",
            "  declare read#16 = binary(+, binary(+, property(property(local(tagged#3), k), x), property(property(local(tagged#3), label), length)), optional-chain(property?(local(other#1), y)))",
            "  declare items#17 = array(constant(1), ...local(rest#12))",
        ],
    );
});

test("lowers array patterns over a value not statically an array through its iteration", () => {
    const dump = lowered(`const parsed: unknown = JSON.parse('"ab"');
const [first, , third] = parsed as string[];
const [head, ...tail] = "ab" as unknown as string[];
let x = 0, y = 0;
[x, y] = new Set([1, 2]) as unknown as number[];
const known = [1, 2];
const [k0, k1] = known;
function lanes(m: Map<string, number>): void { const [entry] = m; }
`);
    assertLines(dump, [
        "  declare tmp#1 = iterated(view(local(parsed#0)), 3)",
        "  declare first#2 = element(local(tmp#1), constant(0))",
        "  declare third#3 = element(local(tmp#1), constant(2))",
        '  declare tmp#4 = iterated(view(view(constant("ab"))), 1, ...rest)',
        "  declare tail#6 = call(intrinsic(Array.prototype.slice, local(tmp#4)), constant(1))",
        "  declare tmp#9 = iterated(view(view(new-intrinsic(Set, array(constant(1), constant(2))))), 2)",
        "  assign(local(x#7), element(local(tmp#9), constant(0)))",
        // Element reads of a value statically an array.
        "  declare tmp#11 = local(known#10)",
        "  declare k0#12 = element(local(tmp#11), constant(0))",
    ]);
    assert.match(dump, /declare tmp#\d+ = iterated\(local\(m#\d+\), 1\)/);
    // A default would run between the iterator's steps.
    assert.throws(
        () => lowered(`const [a = 1] = JSON.parse("[]") as number[];`),
        (error) =>
            error instanceof IrRefusal &&
            /an array pattern with a default/.test(error.message),
    );
});

test("lowers calls of program functions, function values, methods and library intrinsics", () => {
    assertLines(
        lowered(`function add(a: number, b = 1, ...more: number[]): number { return a + b + more.length; }
const twice = (v: number) => v * 2;
const xs = [1, 2, 3];
xs.push(add(1));
const doubled = xs.map(twice).filter((v) => v > 2);
console.log(doubled.join(","), Math.floor(1.5), Math.PI, "a".toUpperCase(), JSON.stringify(xs), Object.keys({ a: 1 }));
const holder = { run: (v: number) => v };
holder.run(1);
const maybe: { run?: () => void } = {};
maybe.run?.();
twice(3);
const error = new Error("e");
`),
        [
            "  call(intrinsic(Array.prototype.push, local(xs#1)), call(function(add@1), constant(1)))",
            "  declare doubled#2 = call(intrinsic(Array.prototype.filter, call(intrinsic(Array.prototype.map, local(xs#1)), local(twice#0))), closure(anonymous@3))",
            '  call(intrinsic(console.log), call(intrinsic(Array.prototype.join, local(doubled#2)), constant(",")), call(intrinsic(Math.floor), constant(1.5)), constant(3.141592653589793), call(intrinsic(String.prototype.toUpperCase, constant("a"))), call(intrinsic(JSON.stringify), local(xs#1)), call(intrinsic(Object.keys), object(L0, a: constant(1))))',
            "  call(method(local(holder#3), run), constant(1))",
            "  optional-chain(call?(method(local(maybe#4), run)))",
            "  call(value(local(twice#0)), constant(3))",
            '  declare error#5 = new-intrinsic(Error, constant("e"))',
            "function add@1(a#6: number, b#7: number = constant(1), ...more#8: number[]) -> number",
            "  return binary(+, binary(+, local(a#6), local(b#7)), property(local(more#8), length))",
        ],
    );
});

test("lowers import.meta.url as the native module URL and a library member store as a property store", () => {
    assertLines(
        lowered(`const base = import.meta.url;
Math.random = () => 0.5;
console.log(base);
export {};
`),
        [
            '  declare base#0 = constant("https://bblite.invalid/")',
            "  assign(property(global(Math), random), closure(random@1))",
        ],
    );
});

test("a library intrinsic is the library's declaration, not its spelling", () => {
    const dump = lowered(`const Math = { floor: (v: number) => v };
class List { push(v: number): number { return v; } }
Math.floor(1.5);
new List().push(1);
`);
    assertLines(dump, [
        "  call(method(local(Math#0), floor), constant(1.5))",
        "  call(method(new(List:c0), push), constant(1))",
    ]);
    assert.doesNotMatch(dump, /intrinsic/);
});

test("records the locals closures capture on each function they cross", () => {
    assertLines(
        lowered(`function counter(): () => number {
    let count = 0;
    return () => {
        const step = () => count++;
        return step();
    };
}
const next = counter();
let total = 0;
function bump(): void { total += next(); }
bump();
`),
        [
            "  local next#0: () => number captured",
            "  local total#1: number captured reassigned",
            "  local count#2: number captured reassigned",
            "function anonymous@3() -> number",
            "  captures count#2",
            "function step@4() -> number",
            "function bump@2() -> void",
            "  captures total#1, next#0",
        ],
    );
});

test("lowers classes: fields, constructors, methods, extends, super and statics", () => {
    assertLines(
        lowered(`class Shape {
    sides = 0;
    constructor(public readonly name: string) {}
    describe(): string { return this.name + this.sides; }
}
class Square extends Shape {
    static count = 0;
    size: number;
    constructor(size: number) {
        super("square");
        this.size = size;
        Square.count++;
    }
    area(): number { const scale = () => this.size; return scale() * this.size; }
    static unit(): Square { return new Square(1); }
}
const square = Square.unit();
square.describe();
`),
        [
            "layout L0 class Shape:c0 ir-frontend.ts:1:1 { name: string, sides: number }",
            "layout L1 class Square:c1 ir-frontend.ts:6:1 { name: string, sides: number, size: number }",
            "class Square:c1 layout L1 extends Shape:c0 construct Square.constructor@3",
            "  method area = Square.area@4",
            "  static unit = Square.unit#0",
            "  static count = Square.count#1",
            "  declare Square.unit#0 = closure(Square.unit@5)",
            "  declare square#2 = call(function(Square.unit@5))",
            "  call(method(local(square#2), describe))",
            "function Shape.constructor@1(name#3: string) -> Shape owner Shape:c0",
            "  assign(property(this, sides), constant(0))",
            "  assign(property(this, name), local(name#3))",
            "function Square.constructor@3(size#4: number) -> Square owner Square:c1",
            '  call(super(Shape:c0), constant("square"))',
            "  assign(property(this, size), constant(undefined))",
            "  update(postfix ++, static(Square.count#1))",
            "  local this#6: this captured",
            "  declare this#6 = this",
            "function scale@6() -> number",
            "  captures this#6",
            "  return property(local(this#6), size)",
            "function Square.unit@5() -> Square",
            "  return new(Square:c1, constant(1))",
        ],
    );
});

test("lowers control flow, labels and exceptions as structured statements", () => {
    assertLines(
        lowered(`let total = 0;
outer: for (let i = 0; i < 3; i++) {
    for (const j of [1, 2]) {
        if (j > i) continue outer;
        total += j;
    }
}
for (const key in { a: 1 }) total += key.length;
while (total > 10) total--;
do total++; while (total < 0);
switch (total) {
    case 1:
        total = 2;
        break;
    default:
        total = 3;
}
try {
    throw new Error("x");
} catch (error) {
    total = -1;
} finally {
    total ??= 0;
}
block: {
    if (total > 0) break block;
}
`),
        [
            "  block",
            "    declare i#1 = constant(0)",
            "    loop outer: while binary(<, local(i#1), constant(3)) update update(postfix ++, local(i#1))",
            "      for-of j#2 of array(constant(1), constant(2))",
            "          continue outer",
            "  for-in key#3 in object(L0, a: constant(1))",
            "  loop while binary(>, local(total#0), constant(10))",
            "  loop until-not binary(<, local(total#0), constant(0))",
            "  switch local(total#0)",
            "    case constant(1)",
            "      break",
            "    default",
            '    throw new-intrinsic(Error, constant("x"))',
            "  catch error#4",
            "  finally",
            "    assign(local(total#0), ??=, constant(0))",
            "  labeled block:",
            "      break block",
        ],
    );
});

test("hoists var bindings and function declarations read as values", () => {
    assertLines(
        lowered(`later = 2;
var later = 1;
const run = [1].map(id);
function id(v: number): number { return v; }
`),
        [
            "  declare later#0",
            "  declare id#1 = closure(id@1)",
            "  assign(local(later#0), constant(2))",
            "  assign(local(later#0), constant(1))",
            "  declare run#2 = call(intrinsic(Array.prototype.map, array(constant(1))), local(id#1))",
        ],
    );
});

test("binds a var at its declaration where its hoisted undefined is never read", () => {
    assertLines(
        lowered(`var first = 1;
var second = first + 1;
early();
var third = 3;
function early(): number { return third + second; }
`),
        [
            "  declare third#0",
            "  declare first#1 = constant(1)",
            "  declare second#2 = binary(+, local(first#1), constant(1))",
            "  call(function(early@1))",
            "  assign(local(third#0), constant(3))",
        ],
    );
});

test("reads library globals, classes and receivers as values", () => {
    assertLines(
        lowered(`class Box {
    static readonly size = 4;
    static readonly half = this.size / 2;
}
const e: unknown = new Box();
const checks = [e instanceof Error, e instanceof Box, [1, 0].filter(Boolean).length, Number.isFinite];
const counter = { n: 0, bump(): number { const add = () => ++this.n; return add(); } };
function scaled(this: { n: number }, by: number): number { return this.n * by; }
counter.bump();
`),
        [
            "  declare Box.half#1 = binary(/, local(Box.size#0), constant(2))",
            "  declare checks#3 = array(binary(instanceof, local(e#2), global(Error)), binary(instanceof, local(e#2), class(Box:c0)), property(call(intrinsic(Array.prototype.filter, array(constant(1), constant(0))), global(Boolean)), length), global(Number.isFinite))",
            "function bump@3() -> number",
            "  declare this#7 = this",
            "  return update(prefix ++, property(local(this#7), n))",
            "  return binary(*, property(this, n), local(by#5))",
        ],
    );
});

test("lowers object spreads, rests and literal accessors member by member", () => {
    assertLines(
        lowered(`const base = { a: 1, b: "x" };
const merged = { ...base, b: "y", c: true };
const counter = { n: 1, get double(): number { return this.n * 2; }, set double(v: number) { this.n = v / 2; } };
const { a, ...others } = merged;
counter.double = 4;
`),
        [
            "layout L1 literal ir-frontend.ts:2:16 { a: number, b: string, c: boolean }",
            "layout L3 literal ir-frontend.ts:4:12 { b: string, c: boolean }",
            '  declare merged#1 = object-members(L1, ...local(base#0), b: constant("y"), c: constant(true))',
            "  declare counter#2 = object-members(L2, n: constant(1), double: accessor(get double@1, set double@2))",
            "  declare others#5 = object-members(L3, ...rest(local(tmp#3), -a))",
            "  assign(property(local(counter#2), double), constant(4))",
            "  return binary(*, property(this, n), constant(2))",
        ],
    );
});

test("lowers class accessors and delete", () => {
    assertLines(
        lowered(`class Temperature {
    private celsius = 0;
    get fahrenheit(): number { return this.celsius * 1.8 + 32; }
    set fahrenheit(value: number) { this.celsius = (value - 32) / 1.8; }
}
const t = new Temperature();
t.fahrenheit = 212;
const record: { a?: number; b: number } = { a: 1, b: 2 };
const removed = delete record.a;
`),
        [
            "  accessor fahrenheit = accessor(get Temperature.fahrenheit@2, set Temperature.fahrenheit@3)",
            "  assign(property(local(t#0), fahrenheit), constant(212))",
            "  declare removed#2 = delete(property(local(record#1), a))",
            "function Temperature.fahrenheit@2() -> number owner Temperature:c0",
        ],
    );
});

test("ends each optional chain where its links stop", () => {
    assertLines(
        lowered(`class Box { constructor(public n: number) {} get(): number { return this.n; } }
const maybe: Box | undefined = new Box(1) as Box | undefined;
const hooks: { done?: (v: number) => void; box?: Box } = {};
const a = maybe?.get();
const b = hooks.done?.(1);
const c = hooks.box?.n.toFixed(1);
const e = (maybe?.n)?.toString();
`),
        [
            "  declare a#2 = optional-chain(call(method?(local(maybe#0), get)))",
            "  declare b#3 = optional-chain(call?(method(local(hooks#1), done), constant(1)))",
            "  declare c#4 = optional-chain(call(intrinsic(Number.prototype.toFixed, property?(property(local(hooks#1), box), n)), constant(1)))",
            "  declare e#5 = optional-chain(call(intrinsic?(Number.prototype.toString, optional-chain(property?(local(maybe#0), n)))))",
        ],
    );
});

test("lowers static blocks and super method calls", () => {
    assertLines(
        lowered(`class Base { describe(): string { return "base"; } }
class Derived extends Base {
    static count = 0;
    static { this.count = 2; }
    describe(): string { const inner = () => super.describe(); return inner() + super.describe(); }
}
new Derived().describe();
`),
        [
            "  block",
            "    assign(static(Derived.count#0), constant(2))",
            "  return binary(+, call(value(local(inner#1))), call(super-method(Base:c0, describe, this)))",
            "  return call(super-method(Base:c0, describe, local(this#2)))",
        ],
    );
});

test("lowers enums to objects and folds member reads; reads keys the checker fixes", () => {
    assertLines(
        lowered(`enum Color { Red, Green = 5, Blue }
enum Label { A = "a", B = "b" }
const enum Fixed { One = 1 }
const KEY = "dynamic";
const o = { [KEY]: Color.Green, [Fixed.One]: Label.B };
const name = Color[5];
`),
        [
            "  local Color#0: typeof Color",
            '  declare Color#0 = object(L0, Red: constant(0), 0: constant("Red"), Green: constant(5), 5: constant("Green"), Blue: constant(6), 6: constant("Blue"))',
            '  declare o#3 = object(L2, dynamic: constant(5), 1: constant("b"))',
            "  declare name#4 = element(local(Color#0), constant(5))",
        ],
    );
});

test("gives each iteration of a for loop its own let bindings where a closure captures them", () => {
    assertLines(
        lowered(`const fs: (() => number)[] = [];
outer: for (let i = 0, j = i + 1; i < 3; i++) {
    if (i === 1) continue;
    if (i === 2) break outer;
    fs.push(() => i + j);
}
`),
        [
            "    declare j#2 = binary(+, local(i#1), constant(1))",
            "    loop outer:",
            "      declare i#3 = local(i#1)",
            "        update(postfix ++, local(i#3))",
            "        break outer",
            "      labeled for_body_0:",
            "          break for_body_0",
            "      assign(local(i#1), local(i#3))",
            "  captures i#3, j#4",
        ],
    );
});

test("lowers library bases, run-time keys, constructor values, tagged templates, generators, super reads, static receivers, class expressions, regular expressions and private checks", () => {
    assertLines(
        lowered(`class Failure extends Error { constructor(message: string, public code: number) { super(message); } }
const costs: Record<string, (label: string) => number> = { a: (l) => l.length };
const key = "a" as string;
const cost = costs[key]!("xyz");
const dyn = { [key]: 1, fixed: 2 };
const Kind = Int16Array;
const view = new Kind(4);
function tag(strings: TemplateStringsArray, ...values: number[]): string { return strings.raw.join("|") + values.length; }
const tagged = tag\`a\${1}b\`;
function* count(limit: number): Generator<number> { for (let i = 0; i < limit; i++) yield i; yield* [9]; }
class Base { get label(): string { return "base"; } }
class Derived extends Base { get label(): string { return super.label + "!"; } }
class Counter { static total = 0; static bump(): number { return ++this.total; } #secret = 1; static has(o: object): boolean { return #secret in o; } }
Counter.bump();
const Shape = class { area(): number { return 1; } };
const s = new Shape();
const re = /a+b/gi;
`),
        [
            "class Failure:c0 layout L0 extends library Error construct Failure.constructor@3",
            "  call(super-library(Error), local(message#18))",
            '  declare cost#3 = call(keyed-method(local(costs#1), local(key#2)), constant("xyz"))',
            "  declare dyn#4 = object-members(L2, [local(key#2)]: constant(1), fixed: constant(2))",
            "  declare view#6 = construct(local(Kind#5), constant(4))",
            '  declare tagged#7 = tagged-template(value(local(tag#0)), ["a","b"], constant(1))',
            "function count@2(limit#16: number) -> Generator<number, any, any> generator",
            "      yield(local(i#17))",
            "  yield*(array(constant(9)))",
            '  return binary(+, super-property(Base:c1, label, this), constant("!"))',
            "  call(function(Counter.bump@10, class(Counter:c3)))",
            "  return update(prefix ++, static(Counter.total#10))",
            "  return has-private(#secret@Counter:c3, local(o#21))",
            "  declare Shape#11 = class(Shape:c4)",
            "  declare s#12 = new(Shape:c4)",
            "  declare re#13 = regexp(/a+b/gi)",
        ],
    );
});

test("names private members by their class's private names, never by string keys", () => {
    const dump = lowered(`class Account {
    #balance = 0;
    static #count = 0;
    get #label(): string { return "acct"; }
    #log(amount: number): number { return amount; }
    static create(): Account { Account.#count++; return new Account(); }
    deposit(amount: number): number { this.#balance += this.#log(amount); return this.#balance; }
    describe(): string { return this.#label + this.#balance; }
    static isAccount(o: object): boolean { return #balance in o; }
}
Account.create().deposit(5);
`);
    assertLines(dump, [
        "layout L0 class Account:c0 ir-frontend.ts:1:1 {  }",
        "  private #balance = field",
        "  private static #count = field",
        "  private #label = accessor(get Account.#label@1)",
        "  private #log = method Account.#log@2",
        "  assign(private(class(Account:c0), #count@Account:c0), constant(0))",
        "  assign(private(this, #balance@Account:c0), constant(0))",
        "  update(postfix ++, private(class(Account:c0), #count@Account:c0))",
        "  assign(private(this, #balance@Account:c0), +=, call(private(this, #log@Account:c0), local(amount#3)))",
        "  return binary(+, private(this, #label@Account:c0), private(this, #balance@Account:c0))",
        "  return has-private(#balance@Account:c0, local(o#4))",
    ]);
    assert.doesNotMatch(dump, /property\([^)]*#/);
});

test("lowers absent globals, bigint keys, class values' own members, computed method keys, async generators and for await", () => {
    assertLines(
        lowered(`declare const OPTIONAL_BUILD: boolean | undefined;
const enabled = typeof OPTIONAL_BUILD !== "undefined" && OPTIONAL_BUILD === true;
const o = { 1n: "one" };
class Range {
    constructor(private readonly end: number) {}
    *[Symbol.iterator](): Generator<number> { for (let i = 0; i < this.end; i++) yield i; }
}
const proto = Object.getPrototypeOf(new Range(1)) === Range.prototype;
async function* values(): AsyncGenerator<number> { yield 1; }
async function run(): Promise<number> { let n = 0; for await (const v of values()) n += v; return n; }
class Bag extends Range {}
`),
        [
            '  declare enabled#0 = logical(&&, binary(!==, constant("undefined"), constant("undefined")), binary(===, unbound(OPTIONAL_BUILD), constant(true)))',
            '  declare o#1 = object(L0, 1: constant("one"))',
            "  method [key#2] = Range.[Symbol.iterator]@4",
            "  declare key#2 = global(Symbol.iterator)",
            "  declare proto#3 = binary(===, call(intrinsic(Object.getPrototypeOf), new(Range:c0, constant(1))), property(class(Range:c0), prototype))",
            "function values@1() -> AsyncGenerator<number, any, any> async generator",
            "  for-await-of v#5 of call(function(values@1))",
            "function Bag.constructor@5(end#8: number) -> Bag owner Bag:c1",
            "  call(super(Range:c0), local(end#8))",
        ],
    );
});

test("lowers async functions and awaits, the entry's top-level await included", () => {
    assertLines(
        lowered(`async function load(): Promise<number> {
    const value = await Promise.resolve(1);
    return value + 1;
}
const result = await load();
`),
        [
            "function entry@0() -> void async",
            "  declare result#0 = await(call(function(load@1)))",
            "function load@1() -> Promise<number> async",
            "  declare value#1 = await(call(intrinsic(Promise.resolve), constant(1)))",
        ],
    );
});

test("types each constant as its value, not as the node it stands in for", () => {
    const { program, checker, sourceFile } = createCompilerProgram(
        `function show([name, size = 2]: [string, number?]): string { return name + size; }
enum Shape { Box }
show(["a", 1]);
`,
        "ir-frontend.ts",
    );
    const ir = lowerProgram(program, checker, sourceFile);
    const typed = new Set<string>();
    for (const fn of ir.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "constant")
                typed.add(
                    `${String(expression.value)}: ${checker.typeToString(expression.type)}`,
                );
            if (
                expression.kind === "binary" &&
                expression.right.kind === "constant" &&
                expression.right.value === undefined
            )
                typed.add(
                    `=== undefined: ${checker.typeToString(expression.type)}`,
                );
        });
    // A destructuring's indices, its default's test, an enum's reverse mapping.
    for (const expected of [
        "0: number",
        "1: number",
        "undefined: undefined",
        "=== undefined: boolean",
        "Box: string",
    ])
        assert.ok(
            typed.has(expected),
            `${expected} in ${[...typed].join(", ")}`,
        );
});

test("runs imported program modules' top levels first, in import order", () => {
    const directory = resolve("artifacts/ir-frontend-modules");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "shared.ts"),
        "export const base = 10;\nexport function scale(v: number): number { return v * base; }\n",
    );
    writeFileSync(
        join(directory, "counter.ts"),
        'import { base } from "./shared.js";\nexport let count = base;\nexport function bump(): number { return ++count; }\n',
    );
    writeFileSync(
        join(directory, "types.ts"),
        "export interface Shape { readonly sides: number }\nexport const typesRan = true;\n",
    );
    const entry = `import { bump, count } from "./counter.js";
import { scale } from "./shared.js";
import type { Shape } from "./types.js";
const shape: Shape = { sides: scale(bump()) + count };
`;
    const dump = lowered(entry, join(directory, "entry.ts"));
    const body = dump
        .split("\n")
        .filter(
            (line) => line.startsWith("  declare") || line.startsWith("  call"),
        );
    assert.deepEqual(body, [
        "  declare base#0 = constant(10)",
        "  declare count#1 = local(base#0)",
        "  declare shape#2 = object(L0, sides: binary(+, call(function(scale@1), call(function(bump@2))), local(count#1)))",
    ]);
    assertLines(dump, [
        "function scale@1(v#3: number) -> number",
        "  captures base#0",
        "function bump@2() -> number",
        "  return update(prefix ++, local(count#1))",
    ]);
    assert.doesNotMatch(dump, /typesRan/);
});

test("lowers the IR corpus programs or refuses them explicitly", (t) => {
    const programs = irCorpusPrograms();
    assert.ok(programs.length > 0);
    const refused = new Map<string, string[]>();
    let lowers = 0;
    for (const { name, source } of programs) {
        const { program, checker, sourceFile } = createCompilerProgram(
            source,
            `${name}.ts`,
        );
        try {
            lowerProgram(program, checker, sourceFile);
            lowers++;
        } catch (error) {
            // Anything but a refusal is a frontend fault, and fails the test.
            if (!(error instanceof IrRefusal)) throw error;
            refused.set(error.construct, [
                ...(refused.get(error.construct) ?? []),
                name,
            ]);
        }
    }
    t.diagnostic(
        `${lowers} of ${programs.length} IR corpus programs lower to IR`,
    );
    for (const [construct, names] of [...refused].sort(
        (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    ))
        t.diagnostic(
            `${names.length} refused: ${construct} (e.g. ${names[0]})`,
        );
});

// Last: once a program imports the pinned package, creating each later
// program costs several times more, which the corpus above would pay.
test("refuses what it does not lower, at the construct's site", () => {
    const refusals: readonly [
        source: string,
        construct: string,
        line: number,
        column: number,
    ][] = [
        [
            'let k = "a";\nclass A { get [k](): number { return 1; } }',
            "a class member with a computed name",
            2,
            11,
        ],
        [
            "class A { static get x(): number { return 1; } }",
            "a static class accessor",
            1,
            11,
        ],
        [
            "class A { static m(): number { return 1; } }\nclass B extends A { static n(): number { return super.m(); } }",
            "a `super` member outside an instance member of a class extending a program class",
            2,
            49,
        ],
        [
            "class A { static n = 1; }\nclass B extends A {}\nB.n = 9;",
            "a write of an inherited static through a subclass",
            3,
            1,
        ],
        [
            "class A { static n = 1; }\nclass B extends A { static { this.n++; } }",
            "a write of an inherited static through a subclass",
            2,
            30,
        ],
        [
            "class A { static n = 1; static add(): void { this.n++; } }\nclass B extends A {}\nB.add();",
            "a write of an inherited static through a subclass",
            1,
            46,
        ],
        [
            "class A { static n = 1; static read(): number { return this.n; } }\nclass B extends A {}\nclass C extends B { static override n = 2; }\nC.read();",
            "a static read through `this` that a subclass redefines",
            1,
            56,
        ],
        [
            "class A { static n = 1; }\nconst classes = [A];\nconsole.log(classes[0]!.n);",
            "a static field of a class held as a value",
            3,
            13,
        ],
        [
            "class A { static n = 1; }\nconst classes = [A];\nclasses[0]!.n = 2;",
            "a static field of a class held as a value",
            3,
            1,
        ],
        [
            "class A { static n = 1; static m(this: { n: number }): number { return this.n; } }\nA.m();",
            "a static field of a class held as a value",
            2,
            1,
        ],
        [
            "class A { static n = 1; }\nconst { n } = A;",
            "a static field of a class held as a value",
            2,
            9,
        ],
        [
            "class A { static n = 1; static read(): number { return this.n; } }\nconst o = { n: 2, read: A.read };",
            "a static method that reads `this`, held as a value",
            2,
            25,
        ],
        [
            "function f(a: number): number { return arguments.length + a; }",
            "the arguments object",
            1,
            40,
        ],
        [
            "function f(a = 1, ...b: number[]): number { return arguments.length + a + b.length; }",
            "the arguments object of a function with an optional parameter",
            1,
            52,
        ],
        [
            "const enum E { A }\nconst e = E;",
            "a const enum read as a value",
            2,
            11,
        ],
        ["namespace N { export const x = 1; }", "a namespace", 1, 1],
        ["a: b: for (;;) break a;", "a statement with two labels", 1, 4],
        ["const t = this;", "`this` at a module's top level", 1, 11],
        [
            "const fs: (() => number)[] = [];\nfor (let [i] = [0]; i < 2; i++) fs.push(() => i);",
            "a closure capturing a per-iteration `for` binding",
            2,
            6,
        ],
        ["const make = () => class {};", "a class expression", 1, 20],
        [
            'import { init } from "navcat";\nvoid init;',
            "an import of a package module",
            1,
            22,
        ],
    ];
    for (const [source, construct, line, column] of refusals)
        assert.throws(
            () => lowered(source),
            (error: unknown) =>
                error instanceof IrRefusal &&
                error.construct === construct &&
                error.line === line &&
                error.column === column,
            source,
        );
});

test("keeps a dynamic import through lowering, its specifier an expression", () => {
    assertLines(
        lowered(`async function load(): Promise<unknown> {
    return await import("./helpers.js");
}
load();
`),
        ['  return await(dynamic-import(constant("./helpers.js")))'],
    );
});

test("lowers export default, import.meta.env, index-signature destructuring, named function self-reference, and arguments", () => {
    assertLines(
        lowered(`export default function compute(record: Record<string, number>): number {
    const { alpha, beta = 2 } = record;
    const fact = function self(n: number): number {
        return n <= 1 ? 1 : n * self(n - 1);
    };
    const count = function (...args: number[]): number {
        void args;
        return arguments.length;
    };
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
    return (alpha ?? 0) + beta + fact(3) + count() + base.length;
}
compute({ alpha: 1 });
`),
        [
            "function compute@1(record#0: Record<string, number>) -> number",
            "function self@2(n#8: number) -> number",
            "function count@3(...args#9: number[]) -> number",
        ],
    );
});

test("binds the name a function expression reads as a value to the function each evaluation makes", () => {
    assertLines(
        lowered(`function make(): () => unknown {
    return function self(): unknown {
        return self;
    };
}
make();
`),
        [
            "  return call(function(self@2))",
            "  declare self#0 = closure(self@3)",
            "  captures self#0",
        ],
    );
});

test("visits static imports before dynamic imports so statically imported modules are not blamed on dynamic imports", () => {
    const dir = resolve("artifacts/test-tmp-module-order");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
        join(dir, "shared.ts"),
        `export const FLAG = true;\nif (FLAG) { console.info("ready"); }\n`,
    );
    writeFileSync(
        join(dir, "lazy.ts"),
        `import { FLAG } from "./shared.js";\nexport function check(): boolean { return FLAG; }\n`,
    );
    const entryPath = join(dir, "entry.ts");
    const entrySource = `import { FLAG } from "./shared.js";\nexport async function run(): Promise<boolean> {\n    const mod = await import("./lazy.js");\n    return FLAG && mod.check();\n}\nvoid run();\n`;
    writeFileSync(entryPath, entrySource);
    const { program, checker, sourceFile } = createCompilerProgram(
        entrySource,
        entryPath,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    assert.ok(ir.functions.length >= 2);
});
