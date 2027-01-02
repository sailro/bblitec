/**
 * Programs that change a constant by a way the source does not show where
 * it is read: generation takes what Node gives, or knows no value there.
 */
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import * as lite from "@babylonjs/lite";
import ts from "typescript";
import { compileIrSource } from "../src/ir/compile.js";
import { engineProgram } from "./ir-fixture.js";

const DEFS = "const defs = { N: 4 };";
const MARK = "defs.N.toFixed(1)";
const OPERATIONS = [
    "addVec3ToRef",
    "createArcRotateCamera",
    "createHemisphericLight",
    "createTransformNode",
    "getContainerMeshes",
    "onBeforeRender",
    "setParent",
] as const;

/** What Node gives for the mark once it ran `source`. */
function inNode(source: string): unknown {
    const { outputText } = ts.transpileModule(
        `(() => { ${source}\nreturn ${MARK}; })()`,
        {
            compilerOptions: {
                target: ts.ScriptTarget.ESNext,
                module: ts.ModuleKind.None,
                removeComments: true,
            },
        },
    );
    return vm.runInNewContext(outputText.replace(/^"use strict";\s*/, ""), {
        ...Object.fromEntries(OPERATIONS.map((name) => [name, lite[name]])),
        scene: { _beforeRender: [] },
        window: {
            addEventListener: (_: string, listener: EventListenerObject) =>
                listener.handleEvent({} as Event),
        },
        structuredClone,
        console: { log: () => undefined },
    });
}

/** What generation composes into a shader for the mark; undefined where it knows no value. */
function atGeneration(source: string): string | undefined {
    const program = `type Held = { N: number };\n${engineProgram(
        `${source}
    const sphere = createSphere(engine, { segments: 8 });
    sphere.material = createShaderMaterial({
        name: "mark",
        vertexSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);let mark = \${${MARK}};return out;}\`,
        fragmentSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(1.0);}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
    });
    addToScene(scene, sphere);`,
        {
            imports: [
                "addToScene",
                "createSphere",
                "createShaderMaterial",
                ...OPERATIONS,
            ],
        },
    )}`;
    try {
        const { manifest } = compileIrSource(program, {
            fileName: "literal-traps.ts",
        });
        const values = new Set(
            Array.from(
                JSON.stringify(manifest).matchAll(/let mark = ([^;]*);/g),
                ([, value]) => value!,
            ),
        );
        assert.ok(values.size > 0, "no composed mark");
        return [...values].join(" or ");
    } catch (error) {
        if (
            /vertexSource is not a value generation knows here/.test(
                String(error),
            )
        )
            return undefined;
        throw error;
    }
}

/** Each program changes the constant in Node, and generation gives no other value. */
function changes(
    name: string,
    programs: Readonly<Record<string, string>>,
): void {
    test(`generation keeps no constant ${name} changes`, () => {
        const wrong: string[] = [];
        for (const [title, source] of Object.entries(programs)) {
            const node = inNode(source);
            assert.notEqual(node, "4.0", `${title}: Node changes nothing`);
            let found: string | undefined;
            try {
                found = atGeneration(source);
            } catch (error) {
                found = String(error).split("\n")[0];
            }
            if (found !== undefined && found !== node)
                wrong.push(
                    `${title}: ${found}, where Node gives ${String(node)}`,
                );
        }
        assert.deepEqual(wrong, []);
    });
}

changes("an accessor read by no name", {
    "JSON.stringify": `${DEFS} const o = { get n() { defs.N = 8; return 1; } }; JSON.stringify(o);`,
    "JSON.stringify, declared after": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} JSON.stringify(o);`,
    "JSON.stringify of one nested": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} JSON.stringify([{ of: o }]);`,
    "Object.values": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} console.log(Object.values(o).length);`,
    "Object.entries": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} console.log(Object.entries(o).length);`,
    "Object.assign from it": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} const to = Object.assign({ m: 1 }, o); console.log(to.m);`,
    "Object.assign to a setter": `${DEFS} let kept: Held | undefined; const o = { set of(value: Held) { kept = value; } }; Object.assign(o, { of: defs }); kept!.N = 8;`,
    "Object.assign to a setter that writes": `${DEFS} const o = { set of(value: Held) { value.N = 8; } }; Object.assign(o, { of: defs });`,
    "a spread": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} const copy = { ...o }; console.log(copy.n);`,
    "a spread of what it gives": `${DEFS} const o = { get of() { return defs; } }; const copy = { ...o }; copy.of.N = 8;`,
    destructuring: `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} const { n } = o; console.log(n);`,
    "destructuring what it gives": `${DEFS} const o = { get of() { return defs; } }; const { of: held } = o; held.N = 8;`,
    "the rest of a destructuring": `${DEFS} const o = { a: 1, get of() { return defs; } }; const { a, ...rest } = o; console.log(a); rest.of.N = 8;`,
    "a destructured parameter": `const o = { get n() { defs.N = 8; return 1; } }; ${DEFS} const f = ({ n }: { n: number }) => n; f(o);`,
    "a class's getter": `class Box { #of: Held; constructor(of: Held) { this.#of = of; } get of() { return this.#of; } } ${DEFS} const { of: held } = new Box(defs); held.N = 8;`,
    "a class's setter": `${DEFS} class Box { kept?: Held; set of(value: Held) { this.kept = value; } } const box = new Box(); box.of = defs; box.kept!.N = 8;`,
    "a base class's getter": `class Base { get n() { defs.N = 8; return 1; } } class Box extends Base {} const box = new Box(); ${DEFS} console.log(box.n);`,
    "a compound store": `const o = { at: 1, get n() { defs.N = 8; return this.at; }, set n(value: number) { this.at = value; } }; ${DEFS} o.n += 1;`,
    "Object.defineProperty's": `${DEFS} const o = {} as { of: Held }; Object.defineProperty(o, "of", { get: () => defs }); o.of.N = 8;`,
});

changes("a conversion", {
    toJSON: `const o = { toJSON() { defs.N = 8; return 1; } }; ${DEFS} JSON.stringify(o);`,
    "toJSON of what it holds": `${DEFS} const o = { of: defs, toJSON() { this.of.N = 8; return 1; } }; JSON.stringify([o]);`,
    "a class's toJSON": `${DEFS} class Box { constructor(readonly of: Held) {} toJSON() { this.of.N = 8; return 1; } } JSON.stringify({ box: new Box(defs) });`,
    "toString in a template": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log(\`\${o}\`);`,
    "toString of what it holds": `${DEFS} const o = { of: defs, toString() { this.of.N = 8; return "o"; } }; console.log(\`\${o}\`);`,
    "toString in a join": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log([o, o].join());`,
    "toString by String": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log(String(o));`,
    "toString in an addition": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log("a" + o);`,
    "a class's toString": `class Box { toString() { defs.N = 8; return "o"; } } const box = new Box(); ${DEFS} console.log(\`\${box}\`);`,
    "valueOf in a sum": `const o = { valueOf() { defs.N = 8; return 1; } }; ${DEFS} console.log(+o);`,
    "valueOf in a comparison": `const o = { of: 1, valueOf() { defs.N = 8; return this.of; } }; ${DEFS} console.log((o as unknown as number) < 2);`,
    "valueOf by Number": `const o = { valueOf() { defs.N = 8; return 1; } }; ${DEFS} console.log(Number(o));`,
    "a toString given later": `${DEFS} const o: { of: Held; toString: () => string } = { of: defs, toString: () => "" }; o.toString = function (this: { of: Held }) { this.of.N = 8; return "o"; }; console.log(\`\${o}\`);`,
});

changes("a generator", {
    "Array.from": `${DEFS} function* all() { yield defs; } Array.from(all())[0]!.N = 8;`,
    "Array.from running it": `function* all() { defs.N = 8; yield 1; } const steps = all(); ${DEFS} console.log(Array.from(steps).length);`,
    "new Set": `${DEFS} function* all() { yield defs; } for (const each of new Set(all())) each.N = 8;`,
    "new Set running it": `function* all() { defs.N = 8; yield 1; } const steps = all(); ${DEFS} console.log(new Set(steps).size);`,
    "new Map": `${DEFS} function* all(): Generator<[string, Held]> { yield ["a", defs]; } new Map(all()).get("a")!.N = 8;`,
    "a spread": `${DEFS} function* all() { yield defs; } [...all()][0]!.N = 8;`,
    "a spread running it": `function* all() { defs.N = 8; yield 1; } const steps = all(); ${DEFS} console.log([...steps].length);`,
    "a spread argument": `${DEFS} function* all() { yield defs; } const f = (...each: Held[]) => { each[0]!.N = 8; }; f(...all());`,
    destructuring: `${DEFS} function* all() { yield defs; } const [first] = all(); first!.N = 8;`,
    "destructuring running it": `function* all() { defs.N = 8; yield 1; } const steps = all(); ${DEFS} const [first] = steps; console.log(first);`,
    "for...of running it": `function* all() { defs.N = 8; yield 1; } const steps = all(); ${DEFS} for (const each of steps) console.log(each);`,
    "yield*": `${DEFS} function* one() { yield { of: defs }; } function* all() { yield* one(); yield* one(); } for (const { of } of all()) of.N = 8;`,
    "what next is sent": `${DEFS} function* all(): Generator<number, void, Held> { const held = yield 1; held.N = 8; } const steps = all(); steps.next(); steps.next(defs);`,
    "its return": `${DEFS} function* all(): Generator<number, Held> { yield 1; return defs; } const steps = all(); steps.next(); const last = steps.next(); if (last.done) last.value.N = 8;`,
    "its finally": `function* all() { try { yield 1; yield 2; } finally { defs.N = 8; } } const steps = all(); ${DEFS} for (const each of steps) { console.log(each); break; }`,
    "an iterator of its own": `${DEFS} class Shelf { constructor(readonly all: Held[]) {} *[Symbol.iterator]() { yield* this.all; } } for (const each of new Shelf([defs])) each.N = 8;`,
    "a literal's iterator": `${DEFS} const shelf = { all: [defs], *[Symbol.iterator]() { yield* this.all; } }; for (const each of shelf) each.N = 8;`,
    "an iterator's return": `${DEFS} const shelf = { [Symbol.iterator]() { return { of: defs, next() { return { done: false, value: 1 }; }, return() { this.of.N = 8; return { done: true, value: 1 }; } }; } }; for (const each of shelf) { console.log(each); break; }`,
});

changes("a callback", {
    sort: `${DEFS} [{ N: 1 }, defs].sort((one, other) => { one.N = 8; other.N = 8; return 0; });`,
    "sort's answer": `${DEFS} const all = [defs, { N: 1 }]; all.sort((one, other) => one.N - other.N)[1]!.N = 8;`,
    find: `${DEFS} [{ N: 1 }, defs].find((each) => each.N === 4)!.N = 8;`,
    "find's own": `const all = [1]; ${DEFS} all.find(() => { defs.N = 8; return true; });`,
    map: `${DEFS} [defs].map((each) => ({ of: each }))[0]!.of.N = 8;`,
    "map's array": `${DEFS} [defs].map((_, at, all) => { all[at]!.N = 8; return at; });`,
    filter: `${DEFS} [defs, { N: 1 }].filter((each) => each.N > 1)[0]!.N = 8;`,
    flatMap: `${DEFS} [[defs]].flatMap((each) => each)[0]!.N = 8;`,
    reduce: `${DEFS} [defs, { N: 1 }].reduce((most, each) => (most.N > each.N ? most : each)).N = 8;`,
    "reduce into a record": `${DEFS} [defs].reduce<Record<string, Held>>((all, each) => { all["a"] = each; return all; }, {})["a"]!.N = 8;`,
    replace: `const boxed = { of: { N: 1 } }; ${DEFS} boxed.of = defs; console.log("a".replace(/a/, () => { boxed.of.N = 8; return "b"; }));`,
    "Array.from's": `${DEFS} Array.from([defs], (each) => { each.N = 8; return 1; });`,
    "JSON.parse's reviver": `${DEFS} JSON.parse("[1]", (_key, value: unknown) => { defs.N = 8; return value; });`,
    "Map.forEach's": `${DEFS} new Map([["a", defs]]).forEach((each) => { each.N = 8; });`,
    "Set.forEach's": `${DEFS} new Set([defs]).forEach((_each, _again, all) => { for (const each of all) each.N = 8; });`,
    "a sort lengthened": `const all = [2, 1]; ${DEFS} all.sort((one, other) => { defs.N = 8; return one - other; });`,
});

changes("what a jump leaves by", {
    "a finally a break crosses": `const f = () => { for (;;) { try { break; } finally { defs.N = 8; } } }; ${DEFS} f();`,
    "a finally a break crosses, here": `${DEFS} for (;;) { try { break; } finally { defs.N = 8; } }`,
    "a finally a continue crosses": `${DEFS} for (let at = 0; at < 2; at++) { try { if (at < 3) continue; } finally { defs.N = 8; } }`,
    "a finally a labeled break crosses": `${DEFS} out: { try { if (defs.N === 4) break out; } finally { defs.N = 8; } }`,
    "a finally a return crosses": `${DEFS} const f = () => { try { return defs; } finally { defs.N = 8; } }; f();`,
    "a finally's own return": `${DEFS} const f = (): Held => { try { return { N: 1 }; } finally { return defs; } }; f().N = 8;`,
    "a catch of what a call throws": `${DEFS} const f = () => { throw { of: defs }; }; try { f(); } catch (failure) { (failure as { of: Held }).of.N = 8; }`,
    "a switch falling through": `${DEFS} let held: Held = { N: 1 }; switch (defs.N) { case 4: held = defs; case 5: held.N = 8; }`,
});

changes("a construction", {
    "what a constructor answers": `${DEFS} class Box { of: Held = { N: 1 }; constructor() { return { of: defs }; } } new Box().of.N = 8;`,
    "what a base's constructor answers": `${DEFS} class Base { of: Held = { N: 1 }; constructor() { return { of: defs }; } } class Box extends Base { constructor() { super(); this.of.N = 8; } } new Box();`,
    "a field's initializer": `class Box { n = (defs.N = 8); } ${DEFS} console.log(new Box().n);`,
    "a field holding it": `${DEFS} class Box { of = defs; } new Box().of.N = 8;`,
    "a base's constructor": `class Base { constructor(of: Held) { of.N = 8; } } class Box extends Base {} ${DEFS} new Box(defs);`,
    "a base's constructor, by super": `class Base { of: Held; constructor(of: Held) { this.of = of; } } class Box extends Base { constructor(of: Held) { super(of); this.of.N = 8; } } ${DEFS} new Box(defs);`,
    "a base's constructor calling a method of the class": `class Base { constructor(of: Held) { this.take(of); } take(_of: Held): void {} } class Box extends Base { override take(of: Held): void { of.N = 8; } } ${DEFS} new Box(defs);`,
    "a base's field": `${DEFS} class Base { of = defs; } class Box extends Base { change() { this.of.N = 8; } } new Box().change();`,
    "a parameter property": `${DEFS} class Box { constructor(private readonly of: Held) {} change() { this.of.N = 8; } } new Box(defs).change();`,
    "a static field": `${DEFS} class Box { static of = defs; } Box.of.N = 8;`,
    "a static block": `${DEFS} class Box { static of: Held; static { Box.of = defs; Box.of.N = 8; } } console.log(Box.of.N);`,
    "a class given": `${DEFS} class Box { constructor(of: Held) { of.N = 8; } } const make = (of: new (held: Held) => Box) => new of(defs); make(Box);`,
});

changes("a constructor or a prototype an object gives", {
    "an instance's constructor": `${DEFS} class Box { constructor(of: Held) { of.N = 8; } } const box = new Box({ N: 1 }); new (box.constructor as typeof Box)(defs);`,
    "an instance's constructor, by a key of the run": `${DEFS} class Box { constructor(of: Held) { of.N = 8; } } const key = "constructor" as string; new ((new Box({ N: 1 }) as any)[key])(defs);`,
    "an instance's constructor, in a method": `${DEFS} class Box { constructor(of: Held) { of.N = 8; } again(of: Held) { new (this.constructor as typeof Box)(of); } } new Box({ N: 1 }).again(defs);`,
    "a base instance's constructor": `${DEFS} class Base { static change() { defs.N = 8; } } class Box extends Base {} ((new Box()).constructor as typeof Base).change();`,
    "a class's static method": `${DEFS} class Box { static change() { defs.N = 8; } } const held = Box; held.change();`,
    "a class's static method, untyped": `${DEFS} class Box { static change() { defs.N = 8; } } const change = (of: any) => of.change(); change(Box);`,
    "a class's static method, by a key of the run": `${DEFS} class Box { static change() { defs.N = 8; } } const key = ["cha", "nge"].join(""); (Box as any)[key]();`,
    "a class's static method, read and called later": `${DEFS} class Box { static change() { defs.N = 8; } } const { change } = Box as { change: () => void }; change();`,
    "a class's static method, by its own this": `${DEFS} class Box { static change() { defs.N = 8; } static run() { const held = this; held.change(); } } Box.run();`,
    "a base class's static method, of the class held": `${DEFS} class Base { static change() { defs.N = 8; } } class Box extends Base {} const held = Box; held.change();`,
    "a static method a derived class gives, by this handed back": `${DEFS} class Base { static change() {} static self() { return this; } } class Box extends Base { static override change() { defs.N = 8; } } Box.self().change();`,
    "a class's static function, by Object.values": `${DEFS} class Box { static change = () => { defs.N = 8; }; } for (const each of Object.values(Box)) (each as () => void)();`,
    "a class's static function, by Object.entries": `${DEFS} class Box { static change = () => { defs.N = 8; }; } Object.entries(Box).forEach(([, each]) => (each as () => void)());`,
    "a class's static toString, by String": `${DEFS} class Box { static toString() { defs.N = 8; return "box"; } } String(Box);`,
    "a class's static toString, by a template": `${DEFS} class Box { static toString() { defs.N = 8; return "box"; } } console.log(\`\${Box}\`);`,
    "a class's static valueOf": `${DEFS} class Box { static valueOf() { defs.N = 8; return 1; } } console.log(+(Box as any));`,
    "a class's static toJSON": `${DEFS} class Box { static toJSON() { defs.N = 8; return 1; } } JSON.stringify([Box]);`,
    "a class's static method, of what valueOf gives": `${DEFS} class Box { static change() { defs.N = 8; } } (Box.valueOf() as typeof Box).change();`,
    "an instance's constructor's static method": `${DEFS} class Box { static change() { defs.N = 8; } } (new Box() as any).constructor.change();`,
    "a function's object": `${DEFS} function Box(this: any) { this.of = defs; } const box: any = new (Box as any)(); box.of.N = 8;`,
    "a function's object's constructor": `${DEFS} function Box(this: any) { this.at = 1; } Box.of = defs; const box: any = new (Box as any)(); box.constructor.of.N = 8;`,
    "a function's prototype": `${DEFS} function Box(this: any) { this.at = 1; } Box.prototype.of = defs; const box: any = new (Box as any)(); box.of.N = 8;`,
    "a function's prototype's method": `${DEFS} function Box(this: any) { this.at = 1; } Box.prototype.change = function (this: any) { this.of.N = 8; }; const box: any = new (Box as any)(); box.of = defs; box.change();`,
    "a function's prototype's constructor": `${DEFS} function Box(this: any) { this.at = 1; } Box.of = defs; (Box.prototype as any).constructor.of.N = 8;`,
});

changes("the arguments of a call", {
    "given by apply": `${DEFS} function g(of: Held) { of.N = 8; } function f(..._: Held[]) { g.apply(null, arguments as never); } f(defs);`,
    "given by apply to a method": `${DEFS} const o = { g(of: Held) { of.N = 8; }, f(..._: Held[]) { this.g.apply(this, arguments as never); } }; o.f(defs);`,
    spread: `${DEFS} function g(of: Held) { of.N = 8; } function f(..._: Held[]) { g(...(arguments as unknown as [Held])); } f(defs);`,
    iterated: `${DEFS} function f(..._: Held[]) { for (const each of arguments) each.N = 8; } f(defs);`,
    "read by an index": `${DEFS} function f(..._: Held[]) { arguments[0].N = 8; } f(defs);`,
    "read by an arrow in it": `${DEFS} function f(..._: Held[]) { const change = () => { arguments[0].N = 8; }; change(); } f(defs);`,
    returned: `${DEFS} function f(..._: Held[]) { return arguments; } f({ N: 1 }, defs)[1].N = 8;`,
    "kept in a list": `${DEFS} const all: any[] = []; function f(..._: Held[]) { all.push(arguments); } f(defs); all[0][0].N = 8;`,
    sliced: `${DEFS} function f(..._: Held[]) { const all = Array.prototype.slice.call(arguments) as Held[]; all[0]!.N = 8; } f(defs);`,
    destructured: `${DEFS} function f(..._: Held[]) { const [first] = arguments; first.N = 8; } f(defs);`,
});

changes("a cast to what holds no object", {
    "an argument's to never": `${DEFS} const f = (of: Held) => { of.N = 8; }; f(defs as never);`,
    "an argument list's to never": `${DEFS} const f = (of: Held) => { of.N = 8; }; f.apply(null, [defs] as never);`,
    "a variable's to never": `${DEFS} const held = defs as never; (held as Held).N = 8;`,
    "a field's to never": `${DEFS} const o = { of: defs as never }; (o.of as Held).N = 8;`,
    "an answer's to never": `${DEFS} const f = (): never => defs as never; (f() as Held).N = 8;`,
    "a set's elements to never": `${DEFS} const all = new Set([defs] as never) as Set<Held>; for (const each of all) each.N = 8;`,
    "a map's entries to never": `${DEFS} const all = new Map([["a", defs]] as never) as Map<string, Held>; all.get("a")!.N = 8;`,
    "a parameter's to a string": `${DEFS} const f = (text: string) => { (text as unknown as Held).N = 8; }; f(defs as unknown as string);`,
    "a variable's to a number": `${DEFS} const held = defs as unknown as number; (held as unknown as Held).N = 8;`,
    "a field's to a string": `${DEFS} const o = { of: defs as unknown as string }; (o.of as unknown as Held).N = 8;`,
    "an answer's to a string": `${DEFS} const f = () => defs as unknown as string; (f() as unknown as Held).N = 8;`,
});

changes("a default", {
    "a parameter's": `${DEFS} const f = (held = defs) => { held.N = 8; }; f();`,
    "a parameter's, of another": `${DEFS} const f = (one: Held, held = one) => { held.N = 8; }; f(defs);`,
    "a parameter's that changes it": `const f = (n = (defs.N = 8)) => n; ${DEFS} f();`,
    "a method's": `${DEFS} class Box { take(held = defs) { held.N = 8; } } new Box().take();`,
    "a destructured property's": `${DEFS} const f = ({ held = defs }: { held?: Held }) => { held.N = 8; }; f({});`,
    "a destructured element's": `${DEFS} const [held = defs] = [] as Held[]; held.N = 8;`,
    "an assignment's": `${DEFS} let held: Held = { N: 1 }; ({ held = defs } = {} as { held?: Held }); held.N = 8;`,
});

changes("a function kept and called later", {
    "in a variable": `let kept: (() => void) | undefined; const keep = (f: () => void) => { kept = f; }; ${DEFS} keep(() => { defs.N = 8; }); kept!();`,
    "in an array": `const all: (() => void)[] = []; ${DEFS} all.push(() => { defs.N = 8; }); for (const each of all) each();`,
    "in a map": `const all = new Map<string, () => void>(); ${DEFS} all.set("a", () => { defs.N = 8; }); all.get("a")!();`,
    "in a record": `const all: Record<string, () => void> = {}; ${DEFS} all["a"] = () => { defs.N = 8; }; all["a"]();`,
    "in a field": `class Box { on?: () => void; run() { this.on?.(); } } const box = new Box(); ${DEFS} box.on = () => { defs.N = 8; }; box.run();`,
    "given by another": `${DEFS} const make = (of: Held) => { const held = { of }; return () => held; }; make(defs)().of.N = 8;`,
    "given its argument later": `${DEFS} const curry = (of: Held) => (n: number) => { of.N = n; }; const f = curry(defs); f(8);`,
    "in a listener object": `${DEFS} const listener = { of: defs, handleEvent() { this.of.N = 8; } }; window.addEventListener("click", listener);`,
    "in a getter": `${DEFS} const o = { get run() { return () => { defs.N = 8; }; } }; o.run();`,
});

changes("a method bound", {
    "by bind": `${DEFS} function f(this: Held) { this.N = 8; } const g = f.bind(defs); g();`,
    "by bind, twice": `${DEFS} function f(one: Held, n: number) { one.N = n; } const g = f.bind(null, defs).bind(null, 8); g();`,
    "by call": `${DEFS} function f(this: Held, n: number) { this.N = n; } f.call(defs, 8);`,
    "by apply": `${DEFS} function f(this: Held, held: Held) { held.N = 8; } f.apply({ N: 1 }, [defs]);`,
    "a class's, by call": `${DEFS} class Box { N = 1; change() { this.N = 8; } } new Box().change.call(defs);`,
    "a class's, put in a literal": `class Box { of: Held = { N: 1 }; change() { this.of.N = 8; } } ${DEFS} const o = { of: defs, change: new Box().change }; o.change();`,
    "a class's, bound in its constructor": `${DEFS} class Box { run: () => void; constructor(readonly of: Held) { this.run = this.change.bind(this); } change() { this.of.N = 8; } } const { run } = new Box(defs); run();`,
    "by a prototype": `${DEFS} class Box { take(_of: Held): void {} } Box.prototype.take = (of) => { of.N = 8; }; new Box().take(defs);`,
    "by Reflect.apply": `${DEFS} Reflect.apply((held: Held) => { held.N = 8; }, undefined, [defs]);`,
    "a list's own": `${DEFS} const all: Held[] = []; all.push.apply(all, [defs]); all[0]!.N = 8;`,
    "an arrow's receiver": `${DEFS} const o = { of: defs, later() { return () => { this.of.N = 8; }; } }; o.later()();`,
    "a list's own, bound": `${DEFS} const all: Held[] = []; const put = all.push.bind(all); put(defs); all[0]!.N = 8;`,
    "a list's own, untyped": `${DEFS} const all: any = []; all.push.apply(all, [defs]); all[0].N = 8;`,
    "a list's own, of another": `${DEFS} const [first] = Array.prototype.slice.call([defs]) as Held[]; first!.N = 8;`,
    "a map's own": `${DEFS} const all = new Map([["a", defs]]); const get = all.get.bind(all); get("a")!.N = 8;`,
    "two classes' at once": `${DEFS} class One { constructor(readonly of: Held) {} go() { return this.of; } } class Two { go() { return { N: 1 }; } } for (const each of [new One(defs), new Two()]) each.go().N = 8;`,
});

changes("an element of a collection", {
    "a map's value": `${DEFS} const all = new Map([["a", { of: defs }]]); all.get("a")!.of.N = 8;`,
    "a map's key": `${DEFS} const all = new Map([[defs, 1]]); for (const [each] of all) each.N = 8;`,
    "a map of maps": `${DEFS} const all = new Map([["a", new Map([["b", defs]])]]); all.get("a")!.get("b")!.N = 8;`,
    "a set": `${DEFS} const all = new Set([defs]); const [first] = all; first!.N = 8;`,
    "a set's union": `${DEFS} for (const each of new Set([defs]).union(new Set<Held>())) each.N = 8;`,
    "a list of lists": `${DEFS} const all = [[{ N: 1 }], [defs]]; all[1]![0]!.N = 8;`,
    "a list of lists, by an index of the run": `${DEFS} const all = [[{ N: 1 }], [defs]]; for (let at = 0; at < all.length; at++) for (const each of all[at]!) each.N = 8;`,
    "a list flattened": `${DEFS} [[[defs]]].flat(2)[0]!.N = 8;`,
    "a list spliced": `${DEFS} const all = [defs, { N: 1 }]; all.splice(0, 1)[0]!.N = 8;`,
    "a tuple reversed": `${DEFS} const all: [Held, Held] = [{ N: 1 }, defs]; all.reverse(); all[0].N = 8;`,
    "a tuple shifted": `${DEFS} const all: [Held, Held] = [{ N: 1 }, defs]; (all as Held[]).shift(); all[0].N = 8;`,
    "a map by the method iterating it": `${DEFS} const all = new Map([["a", defs]]); const step = all[Symbol.iterator]().next(); if (!step.done) step.value[1].N = 8;`,
    "a map's key kept by the platform": `${DEFS} const all: any = new Set([new Map([[defs, 1]])]); for (const each of [...all][0].keys()) each.N = 8;`,
    "a name its type hides": `${DEFS} const all: Record<string, Held> = {}; all[["a", "b"].join("")] = defs; const copy: { c?: Held; ab?: Held } = { ...(all as { c?: Held }) }; copy.ab!.N = 8;`,
    "a name its type hides, twice": `${DEFS} const all: Record<string, { of: Held }> = {}; all[["a", "b"].join("")] = { of: defs }; const copy = { ...(all as { c?: { of: Held } }) }; const again: { d?: number; ab?: { of: Held } } = { ...copy }; const held = again.ab!; held.of.N = 8;`,
    "a store through a name its type hides": `${DEFS} const at: { of: Held } = { of: { N: 1 } }; const all: Record<string, { of: Held }> = {}; all[["a", "b"].join("")] = at; const copy: { c?: Held; ab?: { of: Held } } = { ...(all as { c?: Held }) }; copy.ab!.of = defs; at.of.N = 8;`,
    "a tuple": `${DEFS} const all: [string, Held] = ["a", defs]; const [, held] = all; held.N = 8;`,
    "an iterator's helper": `${DEFS} [defs].values().filter((each) => each.N > 1).toArray()[0]!.N = 8;`,
    "a set's intersection": `${DEFS} const all = new Set([defs]); for (const each of all.intersection(all)) each.N = 8;`,
    "a set's difference": `${DEFS} for (const each of new Set([defs]).difference(new Set<Held>())) each.N = 8;`,
    "a set's symmetric difference": `${DEFS} for (const each of new Set<Held>().symmetricDifference(new Set([defs]))) each.N = 8;`,
    "an iterator's map": `${DEFS} for (const each of [defs].values().map((of) => of)) each.N = 8;`,
    "an iterator's flatMap": `${DEFS} for (const each of [defs].values().flatMap((of) => [of])) each.N = 8;`,
    "an iterator's take and drop": `${DEFS} for (const each of [defs].values().drop(0).take(1)) each.N = 8;`,
    "an iterator's reduce": `${DEFS} [defs].values().reduce((_, each) => { each.N = 8; return 0; }, 0);`,
    "an iterator's forEach": `${DEFS} [defs].values().forEach((each) => { each.N = 8; });`,
    "an iterator's find": `${DEFS} [defs].values().find(() => true)!.N = 8;`,
    "an iterator's toArray": `${DEFS} [defs].values().toArray()[0]!.N = 8;`,
    "an untyped list": `${DEFS} const all: any = [defs]; all.at(0).N = 8;`,
    "an untyped map": `${DEFS} const all: any = new Map([["a", defs]]); all.get("a").N = 8;`,
    "a weak map": `${DEFS} const key = {}; const all = new WeakMap<object, Held>([[key, defs]]); all.get(key)!.N = 8;`,
});

changes("a copy", {
    "toJSON a spread gives": `${DEFS} const methods = { toJSON(this: any) { this.of.N = 8; return 1; } }; const o = { of: defs, ...methods }; JSON.stringify(o);`,
    "toJSON a spread gives before": `${DEFS} const methods = { toJSON(this: any) { this.of.N = 8; return 1; } }; const o = { ...methods, of: defs }; JSON.stringify(o);`,
    "toJSON Object.assign gives": `${DEFS} const o = Object.assign({ of: defs }, { toJSON(this: any) { this.of.N = 8; return 1; } }); JSON.stringify(o);`,
    "valueOf a loop over names gives": `${DEFS} const methods: any = { valueOf(this: any) { this.of.N = 8; return 1; } }; const o: any = { of: defs }; for (const key of Object.keys(methods)) o[key] = methods[key]; console.log(o + 1);`,
    "a loop over names": `${DEFS} const from: Record<string, Held> = { a: defs }; const to: Record<string, Held> = {}; for (const key of Object.keys(from)) to[key] = from[key]!; to.a!.N = 8;`,
    "a loop over names, by a constant": `${DEFS} const from: Record<string, Held> = { a: defs }; const to: Record<string, Held> = {}; for (const key in from) { const each = from[key]!; to[key] = each; } to["a"]!.N = 8;`,
    "a loop over names, one of two": `${DEFS} const first: Record<string, Held> = { a: { N: 1 } }; const second: Record<string, Held> = { b: defs }; const to: Record<string, Held> = {}; for (const key of ["a", "b"].map((name) => name + "")) to[key] = first[key] ?? second[key]!; to.b!.N = 8;`,
    "a loop over names, chosen": `${DEFS} const first: Record<string, Held> = { a: { N: 1 }, b: { N: 2 } }; const second: Record<string, Held> = { b: defs }; const to: Record<string, Held> = {}; for (const key of Object.keys(first)) to[key] = key in second ? second[key]! : first[key]!; Object.values(to)[1]!.N = 8;`,
    "a loop over names answered by a call": `${DEFS} const same = <T>(value: T): T => value; const from: Record<string, Held> = { a: defs }; const to: Record<string, Held> = {}; for (const key of Object.keys(from)) to[key] = same(from[key]!); to.a!.N = 8;`,
    "a loop over names, of a new object": `${DEFS} const from: Record<string, Held> = { a: defs }; const to: Record<string, { of: Held }> = {}; for (const key of Object.keys(from)) to[key] = { of: from[key]! }; to.a!.of.N = 8;`,
    "a loop over names nothing names": `${DEFS} const from: Record<string, Held> = {}; from[["a", "b"].join("")] = defs; const to: Record<string, Held> = {}; for (const key of Object.keys(from)) to[key] = from[key]!; to.ab!.N = 8;`,
    "a loop over names in itself": `${DEFS} const all: any = { a: { b: { of: defs } }, c: 1 }; const merged = (to: any, from: any): any => { for (const key of Object.keys(from)) to[key] = typeof from[key] === "object" ? merged(to[key] ?? {}, from[key]) : from[key]; return to; }; const copy = merged({}, { a: { b: all.a.b } }); all.a.b.of.N = 8; console.log(copy);`,
    "a deep merge handing its base back": `${DEFS} const isRecord = (v: any): boolean => typeof v === "object" && v !== null; const merge = (base: any, src: any): any => { if (!isRecord(base) || !isRecord(src)) return src === undefined ? base : src; const out: any = { ...base }; for (const key of Object.keys(src)) out[key] = isRecord(out[key]) ? merge(out[key], src[key]) : src[key]; return out; }; const merged = merge({ a: { b: defs, c: 1 } }, JSON.parse('{ "a": { "c": 2 } }')); merged.a.b.N = 8;`,
    "a deep merge handing its source back": `${DEFS} const isRecord = (v: any): boolean => typeof v === "object" && v !== null; const merge = (base: any, src: any): any => { if (!isRecord(base) || !isRecord(src)) return src === undefined ? base : src; const out: any = { ...base }; for (const key of Object.keys(src)) out[key] = isRecord(out[key]) ? merge(out[key], src[key]) : src[key]; return out; }; const merged = merge({ a: { b: 1, c: 1 } }, { a: { b: defs } }); merged.a.b.N = 8;`,
    "a hidden name of a loop's copy": `${DEFS} const all: Record<string, Held> = {}; all[["a", "b"].join("")] = defs; const known: { c?: Held } = all as { c?: Held }; const copy: any = { ...known }; const to: any = {}; for (const key of Object.keys(copy)) to[key] = copy[key]; to.ab.N = 8;`,
    "a hidden name read by none": `${DEFS} const all: Record<string, Held> = {}; all[["a", "b"].join("")] = defs; const copy = { ...(all as { c?: Held }) }; for (const each of Object.values(copy)) each!.N = 8;`,
});

changes("a type said of another", {
    "a date's, by none": `${DEFS} const bag = new Date() as any; bag.of = defs; bag.of.N = 8;`,
    "a date's, by a parameter": `${DEFS} const f = (bag: any) => { bag.of = defs; bag.of.N = 8; }; f(new Date());`,
    "a typed array's": `${DEFS} const all = new Float32Array(3); (all as any).of = defs; const held: any = { all }; held.all.of.N = 8;`,
    "a date's, by Object.assign": `${DEFS} const bag: any = new Date(); Object.assign(bag, { of: defs }); bag.of.N = 8;`,
    "a record's said to be a view of bytes, then a typed array": `${DEFS} const view = defs as unknown as ArrayBufferView; (view as unknown as Record<string, number>).N = 8;`,
    "a record's said to be a date": `${DEFS} const o = { of: defs }; const date = o as unknown as Date; (date as any).of.N = 8;`,
    "a record's said to be the platform's": `${DEFS} const o = { of: defs }; const element = o as unknown as HTMLElement; (element as any).of.N = 8;`,
    "an accessor's, by a loop over names": `${DEFS} const o: any = { get of() { return defs; } }; for (const name in o) o[name].N = 8;`,
    "a setter's, by a destructuring": `${DEFS} const o = { set of(held: Held) { held.N = 8; } }; ({ held: o.of } = { held: defs });`,
    "a setter's, by a loop": `${DEFS} const o = { set of(held: Held) { held.N = 8; } }; for (o.of of [defs]) console.log(1);`,
    "a proxy's": `${DEFS} const o = new Proxy(defs, {}); o.N = 8;`,
    "a proxy's trap's": `${DEFS} const o = new Proxy({} as Record<string, Held>, { get: () => defs }); o["x"]!.N = 8;`,
    "a library class's": `${DEFS} class Shelf extends Map<string, Held> {} const shelf = new Shelf(); shelf.set("a", defs); shelf.get("a")!.N = 8;`,
    "a library class's, iterated in it": `${DEFS} class Shelf extends Set<Held> { change() { for (const held of this) held.N = 8; } } const shelf = new Shelf(); shelf.add(defs); shelf.change();`,
    "a function's own property": `${DEFS} const f = Object.assign(() => 1, { of: defs }); f.of.N = 8;`,
    "an error's cause": `${DEFS} const error = new Error("a", { cause: defs }); (error.cause as Held).N = 8;`,
});

changes("an engine operation", {
    "a node's metadata": `${DEFS} const node = createTransformNode("a"); node.metadata = { of: defs }; (node.metadata as { of: Held }).of.N = 8;`,
    "a node's parent": `${DEFS} const node = createTransformNode("a"); const child = createTransformNode("b"); node.metadata = defs; setParent(child, node); (child.parent!.metadata as Held).N = 8;`,
    "a container's meshes": `${DEFS} const node = createTransformNode("a"); const child = createTransformNode("b"); child.metadata = defs; node.children.push(child); (node.children[0]!.metadata as Held).N = 8;`,
});

changes("a store to one of the literals a variable holds", {
    "kept by one call, changed later": `const first = { N: 4 }; let kept: Held | undefined; function keep(h: Held): Held { kept = h; return h; } const defs = keep(first); keep({ N: 1 }); kept = defs; kept.N = 8;`,
    "made by one literal, run twice": `function make(): Held { return { N: 4 }; } const defs = make(); make().N = 1; defs.N = 8;`,
    "made by each turn of a loop": `const all: Held[] = []; for (let i = 0; i < 2; i++) { const h = { N: 4 }; all.push(h); } all[0]!.N = 8; const defs = all[0]!;`,
    "given to a parameter by another record": `const first = { N: 4 }; function look(o: { h: Held }): number { const h = o.h; return h.N; } const one = { h: first }; const two = { h: { N: 1 } }; two.h = first; two.h.N = 8; const defs = { N: look(one) + look(two) - 8 };`,
    "replaced by what another record holds": `const first = { N: 4 }; function look(o: { h: Held }): number { const h = o.h; return h.N; } const one = { h: first }; const two = { h: { N: 8 } }; const both = [one, two]; both[0]!.h = two.h; const defs = { N: look(one) + look(two) - 8 };`,
    "chosen by a test": `const first = { N: 4 }; const pick = (one: boolean): Held => (one ? first : { N: 1 }); const defs = pick(true); pick(false).N = 2; pick(true).N = 8;`,
    "a parameter's default": `const first = { N: 4 }; function f(h: Held = first): Held { return h; } f({ N: 1 }).N = 2; f().N = 8; const defs = f();`,
    "a spread's child": `const first = { N: 4 }; const o = { h: first }; const p = { ...o }; p.h.N = 8; const defs = o.h;`,
    "a frozen record's child": `const o = Object.freeze({ h: { N: 4 } }); o.h.N = 8; const defs = o.h;`,
    "what a recursion answers": `const first = { N: 4 }; function walk(h: Held, deep: number): Held { if (deep > 0) return walk({ N: 4 }, deep - 1); return h; } const defs = walk(first, 0); walk(first, 1); defs.N = 8;`,
});

test("generation keeps what the engine wrote or kept of a constant", () => {
    for (const [source, mark] of [
        [
            "const defs = { N: 4, x: 4, y: 0, z: 0 }; addVec3ToRef({ x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 1 }, defs); defs.N = defs.x;",
            "2.0",
        ],
        [
            "const defs = { N: 4 }; const list: [number, number, number] = [4, 0, 0]; const light = createHemisphericLight([0, 1, 0], 1); light.diffuse = list; light.diffuse[0] = 8; defs.N = list[0];",
            "8.0",
        ],
    ] as const) {
        assert.equal(inNode(source), mark);
        assert.equal(atGeneration(source) ?? mark, mark, source);
    }
});

test("generation keeps a constant only read, copied or passed beside a change", () => {
    for (const [title, source] of Object.entries({
        "a getter of another": `${DEFS} const o = { at: 1, get n() { return this.at; } }; JSON.stringify(o); console.log({ ...o }.n);`,
        "a toString of another": `${DEFS} const o = { at: { N: 1 }, toString() { this.at.N = 8; return "o"; } }; console.log(\`\${o}\`);`,
        "a generator of another": `${DEFS} function* all() { yield { N: 1 }; } for (const each of new Set(all())) each.N = 8;`,
        "a copy": `${DEFS} const copy = { ...defs }; copy.N = 8;`,
        "a clone": `${DEFS} structuredClone(defs).N = 8;`,
        "a callback that reads": `${DEFS} console.log([defs, { N: 1 }].map((each) => each.N).length);`,
        "a class of the same shape": `${DEFS} class Box { N = 1; change() { this.N = 8; } } new Box().change();`,
        "a bound function that reads": `${DEFS} function f(this: Held) { return this.N; } console.log(f.bind(defs)());`,
        "a parameter given another literal": `${DEFS} function look(o: { h: Held }): number { const h = o.h; return h.N; } const two = { h: { N: 1 } }; two.h.N = 8; console.log(look(two), look({ h: defs }));`,
        "a constructor's name": `${DEFS} class Box { constructor(readonly of: Held) {} } const box = new Box({ N: 1 }); console.log(box.constructor.name, defs.N);`,
        "a value tested to be a typed array": `${DEFS} const clear = (of: unknown) => { if (ArrayBuffer.isView(of)) (of as unknown as Float32Array)[0] = 8; }; clear(new Float32Array(1)); clear(defs);`,
        "an object tested to be a typed array": `${DEFS} const isObject = (of: unknown): of is Record<string, unknown> => typeof of === "object" && of !== null; const clear = (of: unknown) => { if (isObject(of) && ArrayBuffer.isView(of)) (of as unknown as Float32Array)[0] = 8; }; clear(new Float32Array(1)); clear(defs);`,
        "a list beside": `${DEFS} const all = [[{ N: 1 }], [{ N: 2 }]]; all[1]![0]!.N = 8;`,
    })) {
        assert.equal(inNode(source), "4.0", title);
        assert.equal(atGeneration(source), "4.0", title);
    }
});
