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
    "a class's toJSON": `${DEFS} class Box { constructor(readonly of: Held) {} toJSON() { this.of.N = 8; return 1; } } JSON.stringify({ box: new Box(defs) });`,
    "toString in a template": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log(\`\${o}\`);`,
    "toString in a join": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log([o, o].join());`,
    "toString by String": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log(String(o));`,
    "toString in an addition": `const o = { toString() { defs.N = 8; return "o"; } }; ${DEFS} console.log("a" + o);`,
    "a class's toString": `class Box { toString() { defs.N = 8; return "o"; } } const box = new Box(); ${DEFS} console.log(\`\${box}\`);`,
    "valueOf in a sum": `const o = { valueOf() { defs.N = 8; return 1; } }; ${DEFS} console.log(+o);`,
    "valueOf in a comparison": `const o = { of: 1, valueOf() { defs.N = 8; return this.of; } }; ${DEFS} console.log((o as unknown as number) < 2);`,
    "valueOf by Number": `const o = { valueOf() { defs.N = 8; return 1; } }; ${DEFS} console.log(Number(o));`,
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
    "in a getter": `${DEFS} const o = { get run() { return () => { defs.N = 8; }; } }; o.run();`,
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
        "a list beside": `${DEFS} const all = [[{ N: 1 }], [{ N: 2 }]]; all[1]![0]!.N = 8;`,
    })) {
        assert.equal(inNode(source), "4.0", title);
        assert.equal(atGeneration(source), "4.0", title);
    }
});
