/**
 * What generation folds of a program's values (src/ir/engine.ts,
 * src/ir/shader-builders.ts): each fold gives the value JavaScript computes,
 * or the compile refuses.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { engineProgram } from "./ir-fixture.js";

/** The segments of the sphere `call` creates in a program declaring `helpers`. */
function segments(helpers: string, call: string): string | undefined {
    const { cpp } = compileIrSource(
        helpers +
            engineProgram(`    addToScene(scene, ${call});`, {
                imports: [
                    "addToScene",
                    "createSphere",
                    "type EngineContext",
                    "type Mesh",
                ],
            }),
        { fileName: "generation-values.ts" },
    );
    return /SphereOptions\{(\d+)u,/.exec(cpp)?.[1];
}
const sphere = (value: string): string =>
    `createSphere(engine, { segments: ${value} })`;
const UNKNOWN_SEGMENTS = /createSphere's segments takes a number generation/;

test("a parameter generation binds takes its default where its argument is undefined", () => {
    assert.equal(
        segments(
            "const pick = (a: number | undefined = 9): number => (a === undefined ? 3 : a);\n",
            sphere("pick(undefined)"),
        ),
        "9",
    );
    // The record a helper returns.
    assert.equal(
        segments(
            "function make(count: number | undefined = 9): { count: number } { return { count }; }\n",
            sphere("make(undefined).count"),
        ),
        "9",
    );
    // A read of the parameter in the function itself.
    const ball =
        "function ball(engine: EngineContext, count: number = 9): Mesh { return createSphere(engine, { segments: count }); }\n";
    assert.equal(segments(ball, "ball(engine, undefined)"), "9");
    assert.equal(segments(ball, "ball(engine, 7)"), "7");
    assert.throws(
        () =>
            segments(
                `${ball}const known: number | undefined = Math.random() > 0.5 ? 4 : undefined;\n`,
                "ball(engine, known)",
            ),
        UNKNOWN_SEGMENTS,
    );
});

test("a call whose evaluation changes something is not folded into its value", () => {
    const counter = "let n = 0;\nfunction tick(): number { n++; return n; }\n";
    assert.throws(
        () =>
            segments(
                `${counter}function five(): number { const x = tick(); return 5; }\n`,
                sphere("five()"),
            ),
        UNKNOWN_SEGMENTS,
    );
    const make =
        "let n = 0;\nfunction make(): { count: number } { n++; return { count: 5 }; }\n";
    assert.throws(
        () => segments(make, sphere("make().count")),
        UNKNOWN_SEGMENTS,
    );
    // The declaration of the local holding the record runs the call.
    assert.equal(
        segments(`${make}const made = make();\n`, sphere("made.count")),
        "5",
    );
});

test("a member of the record a helper returns is written through any type the record is held as", () => {
    const program = (written: string, read = "tools"): string =>
        compileIrSource(
            engineProgram(`    interface Tools { held: boolean; radius: number; }
    interface EditTools { held: boolean; }
    function createTools(radius: number): Tools { return { held: false, radius }; }
    const shared: Tools = { held: false, radius: 2 };
    function sharedTools(): Tools { return shared; }
    const edit = ({ edited }: { edited: EditTools }): (() => void) => () => { ${written} };
    const tools = createTools(Number(JSON.parse("3")));
    const press = edit({ edited: tools });
    edit({ edited: shared })();
    const say = (): void => { if (${read}.held) console.log("held", ${read}.radius); };
    say();
    press();
    say();`),
            { fileName: "returned-record.ts" },
        ).cpp;
    // Nothing writes it: the branch never runs.
    assert.doesNotMatch(program('console.log("pressed");'), /"held"/);
    for (const written of [
        "edited.held = true;",
        "Object.assign(edited, { held: true });",
        'const names = ["held"]; for (const name of names) (edited as unknown as Record<string, unknown>)[name] = true;',
    ]) {
        assert.match(program(written), /if \([^\n]*\bf0_held\)/, written);
        // The helper gives a record it does not make.
        assert.match(program(written, "sharedTools()"), /"held"/, written);
    }
});

/** The value a program declaring `helpers`, then running `inner`, composes into a shader's `mark`, or each the run chooses among. */
function shaderMark(
    helpers: string,
    inner: string,
    mark: string,
    fileName = "generation-values.ts",
    options = "",
): string {
    const { manifest } = compileIrSource(
        helpers +
            engineProgram(
                `${inner}
    const ball = createSphere(engine, { segments: 8 });
    ball.material = createShaderMaterial({
        name: "mark",
        vertexSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);let mark = \${${mark}};return out;}\`,
        fragmentSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(1.0);}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        ${options}
    });
    addToScene(scene, ball);`,
                {
                    imports: [
                        "addToScene",
                        "addVec3ToRef",
                        "createArcRotateCamera",
                        "createClusteredLightContainer",
                        "createClusteredPointLight",
                        "createHemisphericLight",
                        "createSphere",
                        "createShaderMaterial",
                        "onBeforeRender",
                    ],
                },
            ),
        { fileName },
    );
    const values = new Set(
        Array.from(
            JSON.stringify(manifest).matchAll(/let mark = ([^;]*);/g),
            ([, value]) => value,
        ),
    );
    assert.ok(values.size > 0, "no composed mark");
    return [...values].join(" or ");
}
/** A program's function that stores 0 over each number under a value that `test` refuses. */
const mend = (test: string): string =>
    `function mend(value: unknown): void { if (value === null || typeof value !== "object") return; const record = value as Record<string, unknown>; for (const key of Object.keys(record)) { const child = record[key]; if (typeof child === "number") { if (!${test}(child)) record[key] = 0; } else mend(child); } }`;
const UNKNOWN_SOURCE = /vertexSource is not a value generation knows here/;

/** A record compared with others by a function that reads two byte views as typed arrays. */
const COMPARED = `const look = { glow: "1.0", clear: false };
function isObject(of: unknown): of is Record<string, unknown> { return typeof of === "object" && of !== null; }
function equal(a: unknown, b: unknown): boolean {
    if (!isObject(a) || !isObject(b)) return a === b;
    if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
        if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) return false;
        const x = a as unknown as Float32Array, y = b as unknown as Float32Array;
        return x.length === y.length && x[0] === y[0];
    }
    return Object.keys(b).every((key) => equal(a[key], b[key]));
}
const numbers = new Float32Array(2);
numbers[Math.floor(Math.random() * 2)] = 1;
console.log(equal(look, { glow: "1.0" }), equal(numbers, numbers));
`;

test("a shader source reads a record compared with typed arrays", () => {
    assert.equal(shaderMark(COMPARED, "", "look.glow"), "1.0");
});

test("a material's options a call chooses read a record compared with typed arrays", () => {
    const material = (clear: string): string =>
        `make(engine, { clear: ${clear} })`;
    const { manifest } = compileIrSource(
        `${COMPARED}
function make(engine: EngineContext, opts: { readonly clear?: boolean }): { material: ShaderMaterial } {
    const source = "let mark = " + look.glow + ";";
    const material = createShaderMaterial({
        name: "mark",
        vertexSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);\${source}return out;}\`,
        fragmentSource: \`struct VertexOutput{@builtin(position) position:vec4<f32>,};
@fragment fn mainFragment(input:VertexOutput)->@location(0) vec4<f32>{return vec4<f32>(1.0);}\`,
        attributes: ["position"],
        uniforms: ["worldViewProjection"],
        ...(opts.clear ? { needAlphaBlending: true } : {}),
    });
    return { material };
}
` +
            engineProgram(
                `    const ball = createSphere(engine, { segments: 8 });
    ball.material = ${material("true")}.material;
    const other = createSphere(engine, { segments: 8 });
    other.material = ${material("false")}.material;
    addToScene(scene, ball);
    addToScene(scene, other);`,
                {
                    imports: [
                        "addToScene",
                        "createShaderMaterial",
                        "createSphere",
                        "type EngineContext",
                        "type ShaderMaterial",
                    ],
                },
            ),
        { fileName: "generation-values.ts" },
    );
    assert.match(JSON.stringify(manifest), /let mark = 1\.0;/);
});

test("a shader source reads a literal as the program leaves it, or is refused", () => {
    const n = "defs.N.toFixed(1)";
    const joined = 'defs.join("+")';
    const patch = "function patch(o: { N: number }): void { o.N = 8; }\n";
    const withDecl =
        "function withDecl<T extends { name: string }>(decls: readonly T[], decl: T): T[] { return decls.some((each) => each.name === decl.name) ? [...decls] : [...decls, decl]; }\n";
    const wind =
        "interface Wind { time: number; gust: number }\ninterface Look { wind: Wind; hosted: boolean }\n" +
        "function gust(at: Wind): string { return [at.gust].join(''); }\nfunction time(at: Wind): string { return [at.time].join(''); }\n" +
        "function hosted(look: Look): string { return look.hosted ? [look.wind.gust].join('') : 'none'; }\n";
    const known: readonly (readonly [string, string, string, string])[] = [
        ["", "const defs = { N: 4 };", n, "4.0"],
        ["const defs = { N: 4 };\n", "", n, "4.0"],
        ["", 'const defs = ["1.0"]; defs.push("2.0");', joined, "1.0+2.0"],
        ["", "let at = 4; at = 8;", "at.toFixed(1)", "8.0"],
        // A closure that reads a local leaves its value.
        [
            "",
            "let at = 4; at = 8; const text = (shift: number) => (at + shift).toFixed(1);",
            "text(1)",
            "9.0",
        ],
        // Another list changes; no read of this one does.
        [
            'const defs = [{ N: "4.0" }]; const others = [{ M: 1 }]; others.push({ M: 2 });\n',
            "",
            'defs.map((each) => each.N).join("")',
            "4.0",
        ],
        // Stores of the same names and kinds, in objects of their own.
        [
            "function put(list: unknown[], at: number): void { list[at] = 8; }\nfunction rename(o: { N: number }): void { o.N = 8; }\n",
            "const defs = { a: [4], N: 4 }; const held = new WeakMap<object, object>(); held.set(defs, { defs }); const other = [1]; put(other, 0); const named = { N: 1 }; rename(named); console.log(held.has(defs), other[0], named.N);",
            "[defs.a[0]!.toFixed(1), defs.N.toFixed(1)].join('+')",
            "4.0+4.0",
        ],
        // A helper reads it and writes what another argument names.
        [
            "function copy(o: { N: number }, out: { N: number }): { N: number } { out.N = o.N; return out; }\n",
            "const defs = { N: 4 }; const taken = copy(defs, { N: 1 }); taken.N = 8;",
            n,
            "4.0",
        ],
        // It is held beside an object that changes, behind a proxy.
        [
            "",
            "const defs = { N: 4 }; const world = { defs, at: { N: 1 } }; const seen = new Proxy(world, { get: (target, key) => Reflect.get(target, key) }); world.at.N = 8; console.log(seen.at.N);",
            n,
            "4.0",
        ],
        // Its records are elements of a list, which a map holds with it.
        [
            "",
            "const defs = { parts: [{ N: 4 }, { N: 1 }] }; const held = new Map([['a', defs]]); console.log(held.size);",
            "defs.parts.map((each) => each.N.toFixed(1)).join('+')",
            "4.0+1.0",
        ],
        // A helper copies it from list to list, and the program grows the last one.
        [
            withDecl,
            "const defs = { name: 'a', N: 4 }; const all = [...withDecl(withDecl([{ name: 'b', N: 1 }], defs), { name: 'c', N: 2 })]; all.push({ name: 'd', N: 3 }); console.log(all.length);",
            n,
            "4.0",
        ],
        // The same helper takes a record that changes.
        [
            withDecl,
            "const defs = { name: 'a', N: 4 }; const other = { name: 'b', N: 1 }; console.log(withDecl([], defs).length, withDecl([], other).length); other.N = 8;",
            n,
            "4.0",
        ],
        // One member of a record changes, in place or in one that holds it.
        [
            wind,
            "const now: Wind = { time: 0, gust: 2 }; setInterval(() => { now.time += 1; }, 16);",
            "gust(now)",
            "2",
        ],
        [
            wind,
            "const now: Wind = { time: 0, gust: 2 }; setInterval(() => { now.time += 1; }, 16); const look: Look = { wind: now, hosted: true };",
            "hosted(look)",
            "2",
        ],
        // An engine object beside it in a place, and one of its own properties defined.
        [
            "",
            "const defs = { N: 4 }; const places = new Map<string, unknown>([['a', defs], ['b', scene]]); Object.defineProperties(scene, { mark: { value: true } }); console.log(places.size); scene.clearColor = { r: 0, g: 0, b: 0, a: 1 };",
            n,
            "4.0",
        ],
        [
            "",
            "const defs = [{ N: 4 }]; const at = defs.find((each) => each.N === 4)!.N;",
            "defs[0]!.N.toFixed(1)",
            "4.0",
        ],
    ];
    for (const [helpers, inner, mark, value] of known)
        assert.equal(shaderMark(helpers, inner, mark), value, helpers + inner);
    // A list pushes grow, read before the material is made and after a branch that throws.
    const grown = (material: string): string =>
        `function build(opts: { facade: boolean }) {
    const attributes = ["position"];
    if (opts.facade) attributes.push("normal");
    const own = attributes.slice();
    if (own.length > 9) throw new Error("too many");
    if (opts.facade) attributes.push("tangent", "uv");
    if (opts.facade) attributes.push("uv2");
    return createShaderMaterial({
        name: "mark",
        vertexSource: "struct VertexOutput{@builtin(position) position:vec4<f32>,};@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}",
        fragmentSource: "@fragment fn mainFragment()->@location(0) vec4<f32>{return vec4<f32>(1.0);}",
        attributes: attributes as ("position" | "normal" | "tangent" | "uv" | "uv2")[],
        uniforms: ["worldViewProjection"],
    });
}
${engineProgram(
    `const ball = createSphere(engine, { segments: 8 });
    ball.material = ${material};
    addToScene(scene, ball);`,
    { imports: ["addToScene", "createSphere", "createShaderMaterial"] },
)}`;
    const attributes = (material: string): readonly (readonly string[])[] =>
        compileIrSource(grown(material), {
            fileName: "generation-values.ts",
        }).manifest.customShaderPrograms.map((each) => each.attributes);
    const all = ["position", "normal", "tangent", "uv", "uv2"];
    assert.deepEqual(attributes("build({ facade: true })"), [all]);
    assert.deepEqual(attributes("build({ facade: false })"), [["position"]]);
    // Whether a push runs is unknown: the list is, too, and the refusal names the form that is not.
    assert.throws(
        () => attributes("build({ facade: performance.now() > 0 })"),
        /attributes is not a value generation knows here\. A list grown under a condition only the run knows is one: create a material for each case, its condition a constant\./,
    );
    assert.deepEqual(
        attributes(
            "performance.now() > 0 ? build({ facade: true }) : build({ facade: false })",
        ),
        [all, ["position"]],
    );
    // A builder's record holds a function that uses a registry the program fills: only reading it is refused.
    const registry = `const members = new Map<string, { count: number }>();
function member(name: string): { count: number } { let held = members.get(name); if (!held) { held = { count: 0 }; members.set(name, held); } return held; }
const OPT_OUT = { text: "1.0", bind: () => undefined };
function composition(shared: boolean): { text: string; bind: () => void } { return shared ? { text: "2.0", bind: () => { member("fade").count++; } } : OPT_OUT; }
`;
    for (const [shared, value] of [
        ["true", "2.0"],
        ["false", "1.0"],
    ] as const)
        assert.equal(
            shaderMark(
                `${registry}function source(shared: boolean): string { const own = composition(shared); return [own.text].join(""); }\n`,
                `composition(${shared}).bind();`,
                `source(${shared})`,
            ),
            value,
        );
    for (const read of ["members.size", "Object.keys({ members }).length"])
        assert.throws(
            () =>
                shaderMark(
                    `${registry}function source(): string { return [${read}].join(""); }\n`,
                    "composition(true).bind();",
                    "source()",
                ),
            UNKNOWN_SOURCE,
        );
    // The options of a material whose view has a property defined.
    compileIrSource(
        `interface Projection { readonly attributes: readonly "position"[]; readonly uniforms: readonly "worldViewProjection"[] }
${engineProgram(
    `const build = (projection: Projection) => createShaderMaterial({
        name: "mark",
        vertexSource: "struct VertexOutput{@builtin(position) position:vec4<f32>,};@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}",
        fragmentSource: "@fragment fn mainFragment()->@location(0) vec4<f32>{return vec4<f32>(1.0);}",
        attributes: projection.attributes,
        uniforms: projection.uniforms,
    });
    const ball = createSphere(engine, { segments: 8 });
    const material = build({ attributes: ["position"], uniforms: ["worldViewProjection"] });
    Object.defineProperties(createMaterialView(material, { features: 0 }), { depthOnlyFragment: { value: true } });
    ball.material = material;
    addToScene(scene, ball);`,
    {
        imports: [
            "addToScene",
            "createMaterialView",
            "createSphere",
            "createShaderMaterial",
        ],
    },
)}`,
        { fileName: "generation-values.ts" },
    );
    const changed: readonly (readonly [string, string])[] = [
        ["const defs = { N: 4 }; const d = defs; d.N = 8;", n],
        ["const defs = { N: 4 }; const d = defs; d.N++;", n],
        ["const defs = { N: 4 }; patch(defs);", n],
        ["const defs = { N: 4 }; Object.assign(defs, { N: 8 });", n],
        ["const defs = { N: 4 }; const held = { defs }; held.defs.N = 8;", n],
        [
            "const make = () => ({ N: 4 }); const defs = make(); const d = defs; d.N = 8;",
            n,
        ],
        [
            "const defs = [{ N: 4 }]; const d = defs.find((each) => each.N === 4)!; d.N = 8;",
            "defs[0]!.N.toFixed(1)",
        ],
        [
            "const defs = [{ N: 4 }]; defs.find((each) => each.N === 4)!.N = 8;",
            "defs[0]!.N.toFixed(1)",
        ],
        [
            "const d = { N: 4 }; const defs = [d]; d.N = 8;",
            'defs.map((each) => each.N).join("")',
        ],
        ["const defs = { a: { N: 4 } }; defs.a.N = 8;", "defs.a.N.toFixed(1)"],
        ["const defs = [4]; const d = defs; d[0] = 8;", "defs[0]!.toFixed(1)"],
        ['const defs = ["1.0"]; const d = defs; d.push("2.0");', joined],
        [
            'const defs = { a: ["1.0"] }; defs.a.push("2.0");',
            'defs.a.join("+")',
        ],
        // Each flow that hands the literal to the store.
        ...[
            "const kept = new Map([[1, defs]]); kept.get(1)!.N = 8;",
            "const kept = new WeakMap<object, { of: { N: number } }>(); kept.set(defs, { of: defs }); kept.get(defs)!.of.N = 8;",
            "const kept = new Set([defs]); for (const each of kept) each.N = 8;",
            "const kept: { N: number }[] = []; kept.push(defs); kept.forEach((each) => { each.N = 8; });",
            "const [first] = [defs]; first!.N = 8;",
            "const copy = { ...{ held: defs } }; copy.held.N = 8;",
            "for (const [, each] of Object.entries({ defs })) each.N = 8;",
            "for (const each of Object.values({ defs })) each.N = 8;",
            "const pick = () => defs; pick().N = 8;",
            "const call = (run: (o: { N: number }) => void) => { run(defs); }; call((o) => { o.N = 8; });",
            "class Holder { constructor(readonly of: { N: number }) {} raise() { this.of.N = 8; } } new Holder(defs).raise();",
            "const key = String.fromCharCode(78); (defs as unknown as Record<string, number>)[key] = 8;",
            "const sorted = [defs].slice().sort(() => 0); sorted[0]!.N = 8;",
            "function* each() { yield defs; } for (const one of each()) one.N = 8;",
            "const box = { set value(o: { N: number }) { o.N = 8; } }; box.value = defs;",
            "const other = Math.random() > 2 ? { N: 1 } : defs; other.N = 8;",
            "void Promise.resolve(defs).then((o) => { o.N = 8; });",
            "const box: { of?: { N: number } } = {}; Object.defineProperty(box, 'of', { value: defs }); box.of!.N = 8;",
            "const box: { of?: { N: number } } = {}; Object.defineProperties(box, { of: { get: () => defs } }); box.of!.N = 8;",
            "const box: { of?: { N: number } } = {}; Object.defineProperty(box, 'of', { set(o: { N: number }) { o.N = 8; } }); box.of = defs;",
            "Object.defineProperty(defs, 'N', { value: 8 });",
            "const view = Object.defineProperties({} as { held: { N: number } }, { held: { value: defs } }); view.held.N = 8;",
            "class Shared { static held = defs; } class Own extends Shared {} Own.held.N = 8;",
            "const list = [defs, { N: 1 }]; const at = list.length - 2; list[at]!.N = 8;",
            "const cast = [defs] as unknown as { N: number }[]; for (const each of cast) each.N = 8;",
            "const seen = new Proxy({ defs }, {}); seen.defs.N = 8;",
            "setTimeout((o: { N: number }) => { o.N = 8; }, 0, defs);",
            "const sent = new CustomEvent('sent', { detail: defs }); sent.detail.N = 8;",
            "const raise = patch.bind(null, defs); raise();",
            "const hooks = window as unknown as { defs: { N: number } }; hooks.defs = defs; hooks.defs.N = 8;",
        ].map((stores) => [`const defs = { N: 4 }; ${stores}`, n] as const),
    ];
    for (const [program, mark] of changed) {
        // Declared beside the function creating the material, and in it.
        assert.throws(
            () => shaderMark(`${patch}${program}\n`, "", mark),
            UNKNOWN_SOURCE,
            program,
        );
        assert.throws(
            () => shaderMark(patch, program, mark),
            UNKNOWN_SOURCE,
            program,
        );
    }
    // The member that changes is not known, nor any where another record may be.
    for (const [inner, mark] of [
        ["setInterval(() => { now.time += 1; }, 16);", "time(now)"],
        [
            "const look: Look = { wind: now, hosted: true }; setInterval(() => { look.wind = { time: 1, gust: 3 }; }, 16);",
            "hosted(look)",
        ],
    ] as const)
        assert.throws(
            () =>
                shaderMark(
                    wind,
                    `const now: Wind = { time: 0, gust: 2 }; ${inner}`,
                    mark,
                ),
            UNKNOWN_SOURCE,
            inner,
        );
    // The lists a helper copies hold the record itself.
    assert.throws(
        () =>
            shaderMark(
                withDecl,
                "const defs = { name: 'a', N: 4 }; const all = [...withDecl([{ name: 'b', N: 1 }], defs)]; all[all.length - 1]!.N = 8;",
                n,
            ),
        UNKNOWN_SOURCE,
    );
    // An engine object hands on what a place that may hold others stores in it.
    for (const stores of [
        "scene.metadata = { defs }; scene.metadata.defs.N = 8;",
        "const places: unknown[] = [scene, { N: 1 }]; (places[0] as { metadata: unknown }).metadata = defs; (scene.metadata as { N: number }).N = 8;",
        "const key = String.fromCharCode(109) + 'etadata'; (scene as unknown as Record<string, unknown>)[key] = defs; (scene.metadata as { N: number }).N = 8;",
    ])
        assert.throws(
            () => shaderMark("", `const defs = { N: 4 }; ${stores}`, n),
            UNKNOWN_SOURCE,
            stores,
        );
    // A builder generation would run reads the record as its module builds it.
    assert.throws(
        () =>
            shaderMark(
                "const defs = { N: 4 }; const d = defs; d.N = 8;\nfunction text(): string { return `${defs.N.toFixed(1)}`; }\n",
                "",
                "text()",
            ),
        UNKNOWN_SOURCE,
    );
    for (const inner of [
        "let at = 4; at++;",
        "let at = 4; const raise = () => { at = 8; }; raise();",
    ])
        assert.throws(
            () => shaderMark("", inner, "at.toFixed(1)"),
            UNKNOWN_SOURCE,
            inner,
        );
});

test("a store through what a value was put in, copied to or parsed beside changes the literal", () => {
    const n = "defs.N.toFixed(1)";
    for (const [store, value] of [
        [
            `const box = JSON.parse('{"a":{}}') as { a: { of?: Held } }; box.a.of = defs; box.a.of.N = 8;`,
        ],
        [
            `const box = JSON.parse('{"a":{"b":{}}}') as { a: { b: { of?: Held } } }; box.a.b.of = defs; const again = box.a.b; again.of!.N = 8;`,
        ],
        [
            "const failure = new AggregateError([defs], 'x'); (failure.errors[0] as Held).N = 8;",
        ],
        [
            "class Failure extends Error { constructor(of: object) { super('x', { cause: of }); } } const failure = new Failure(defs); (failure.cause as Held).N = 8;",
        ],
        ["const assign = Object.assign; assign(defs, { N: 8 });"],
        [
            "const copies = [{ of: defs }].map((each) => Object.assign({}, each)); copies[0]!.of.N = 8;",
        ],
        ["Reflect.set(defs, 'N', 8);"],
        ["Reflect.apply((o: Held) => { o.N = 8; }, undefined, [defs]);"],
        // A repair of the numbers not finite changes those alone.
        [`${mend("Number.isInteger")} mend({ of: defs });`],
        [`${mend("Number.isFinite")} mend({ of: defs });`, "4.0"],
        // A clone, a property of another name and a push on no list leave it.
        ["structuredClone(defs).N = 8;", "4.0"],
        [
            "const at = { held: defs, own: { N: 1 } }; Reflect.get(at, 'own').N = 8;",
            "4.0",
        ],
        [
            "const at: Record<string, Held> = {}; Object.defineProperties(at, { own: { value: { N: 1 } }, held: { value: defs } }); at.own!.N = 8;",
            "4.0",
        ],
    ] as const) {
        const program = `type Held = { N: number }; const defs = { N: 4 }; ${store}`;
        if (value) assert.equal(shaderMark("", program, n), value, store);
        else
            assert.throws(
                () => shaderMark("", program, n),
                UNKNOWN_SOURCE,
                store,
            );
    }
    const most = "const most = { N: Infinity };";
    assert.equal(shaderMark("", most, "String(most.N)"), "Infinity");
    assert.throws(
        () =>
            shaderMark(
                "",
                `${most} ${mend("Number.isFinite")} mend({ of: most });`,
                "String(most.N)",
            ),
        UNKNOWN_SOURCE,
    );
});

test("a run at generation reads a constant whose numbers not finite the program replaces, where it holds none", () => {
    const sum = (values: string, store: string): string =>
        shaderMark(
            `${mend("Number.isFinite")}
const CONFIG = { list: [${values}].map((n) => ({ N: n * 2 })), last: new Map([["a", { N: 1 }]]) };
function sum(): string { let of = 0; for (const each of CONFIG.list) of += each.N; return of.toFixed(1); }
`,
            store,
            "sum()",
        );
    assert.equal(sum("1, 2, 3", "mend(CONFIG);"), "12.0");
    for (const [values, store] of [
        ["1, 2, 1 / 0", "mend(CONFIG);"],
        ["1, 2, 3", "mend(CONFIG); CONFIG.list[0]!.N = 8;"],
    ] as const)
        assert.throws(
            () => sum(values, store),
            /CONFIG|not a value generation knows/,
            store,
        );
});

test("a copy takes the names its type declares, and a record changed in part keeps the rest", () => {
    const helpers = `interface Look { tint?: { N: number }; rough?: { N: number } }
interface Options extends Look { vat?: { N: number }; sway?: { N: number } }
function merged(base: unknown, over: unknown): unknown {
    if (over === null || typeof over !== "object" || base === null || typeof base !== "object") return over ?? base;
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const key of Object.keys(over)) out[key] = merged(out[key], (over as Record<string, unknown>)[key]);
    return out;
}
function swaying(options: Options): string { return options.sway === undefined ? "4.0" : "5.0"; }
const look = merged({ tint: { N: 1 } }, JSON.parse('{"rough":{"N":2}}')) as Look;
`;
    const options =
        "const options: Options = { ...look, vat: { N: 4 } }; options.tint!.N = 8;";
    assert.equal(
        shaderMark(helpers, options, "options.vat!.N.toFixed(1)"),
        "4.0",
    );
    // The names it does declare are its own objects.
    assert.throws(
        () => shaderMark(helpers, options, "options.tint!.N.toFixed(1)"),
        UNKNOWN_SOURCE,
    );
    // Nor does a type hide what the record it names holds beside.
    assert.throws(
        () =>
            shaderMark(
                helpers,
                `const defs = { N: 4 }; const bag: Record<string, { N: number }> = {}; bag[["v", "at"].map(String).join("")] = defs;
    const own: Options = { ...(bag as Look) }; if (own.vat) own.vat.N = 8;`,
                "defs.N.toFixed(1)",
            ),
        UNKNOWN_SOURCE,
    );
    const part =
        "const part: Options = { vat: { N: 4 }, tint: { N: 1 } }; part.tint!.N = 8;";
    for (const [mark, value] of [
        ["part.vat!.N.toFixed(1)", "4.0"],
        ["swaying(part)", "4.0"],
        ["part.tint!.N.toFixed(1)"],
    ] as const)
        if (value) assert.equal(shaderMark(helpers, part, mark), value, mark);
        else
            assert.throws(
                () => shaderMark(helpers, part, mark),
                UNKNOWN_SOURCE,
                mark,
            );
    // What a store adds is the run's.
    assert.equal(
        shaderMark(helpers, `${part} part.sway = { N: 1 };`, "swaying(part)"),
        "4.0 or 5.0",
    );
});

test("an engine operation does with what it is given what its own code does", () => {
    for (const [inner, mark, value] of [
        // It keeps the object: a store in what holds it is one in the literal.
        [
            "const defs: [number, number, number] = [4, 0, 0]; const light = createClusteredPointLight(createClusteredLightContainer(), { position: defs, diffuse: [1, 1, 1] }); light.position[0] = 8;",
            "defs[0].toFixed(1)",
        ],
        [
            "const defs: [number, number, number] = [4, 0, 0]; const light = createHemisphericLight([0, 1, 0], 1); light.diffuse = defs; light.diffuse[0] = 8;",
            "defs[0].toFixed(1)",
        ],
        // It writes it.
        [
            "const defs = { x: 4, y: 0, z: 0 }; addVec3ToRef({ x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 1 }, defs);",
            "defs.x.toFixed(1)",
        ],
        // It gives it to a function of the program, now or later.
        [
            "const defs = [{ N: 4 }]; const kept: { N: number }[] = []; onBeforeRender(scene, () => { kept.push(...defs); for (const each of kept) each.N = 8; });",
            "defs[0]!.N.toFixed(1)",
        ],
        // It reads or copies it.
        [
            "const defs = { x: 4, y: 0, z: 0 }; const out = { x: 0, y: 0, z: 0 }; addVec3ToRef(defs, defs, out); console.log(out.x);",
            "defs.x.toFixed(1)",
            "4.0",
        ],
        [
            "const defs = { x: 4, y: 0, z: 0 }; const camera = createArcRotateCamera(0, 1, 5, defs); scene.camera = camera; camera.target.x = 8;",
            "defs.x.toFixed(1)",
            "4.0",
        ],
    ] as const) {
        const program = `${inner}\n`;
        if (value) assert.equal(shaderMark("", program, mark), value, inner);
        else
            assert.throws(
                () => shaderMark("", program, mark),
                UNKNOWN_SOURCE,
                inner,
            );
    }
});

test("a store any number of names away from a literal changes it, and reading as far leaves it", () => {
    const names = 250;
    const boxes = 1500;
    const helpers = `interface Row { id: number }
interface Box { readonly row: Row; readonly at: number }
const boxes: Box[] = [];
function step0(box: Box): Box { return { ...box }; }
${Array.from({ length: names }, (_, at) => `function step${at + 1}(box: Box): Box { return { ...step${at}(box), at: ${at} }; }`).join("\n")}
${Array.from({ length: boxes }, (_, at) => `boxes.push({ row: { id: ${at} }, at: 0 });`).join("\n")}
`;
    const through = (use: string): string =>
        shaderMark(
            helpers,
            `const defs: Row = { id: 4 }; boxes.push({ row: defs, at: 1 });
    for (const box of boxes) { const last = step${names}(box); ${use} }`,
            "defs.id.toFixed(1)",
        );
    assert.equal(through("console.log(last.row.id);"), "4.0");
    assert.throws(() => through("last.row.id += 1;"), UNKNOWN_SOURCE);
});

test("what `import()` gives is the module's own values", () => {
    const folder = mkdtempSync(join(resolve("artifacts"), "test-import-"));
    try {
        writeFileSync(
            join(folder, "parts.ts"),
            `export const defs = { N: 4 };
export const other = { N: 1 };
export const boxes = { a: { of: defs } };
export function patch(o: { N: number }): void { o.N = 8; }
export function hold(o: { N: number }): { of: { N: number } } { return { of: o }; }
`,
        );
        const mark = (inner: string): string =>
            shaderMark(
                'import { defs } from "./parts.js";\n',
                inner,
                "defs.N.toFixed(1)",
                join(folder, "entry.ts"),
            );
        assert.equal(
            mark(
                "void import('./parts.js').then((m) => { m.other.N = 8; m.patch(m.other); });",
            ),
            "4.0",
        );
        for (const inner of [
            "const m = await import('./parts.js'); m.defs.N = 8;",
            "(await import('./parts.js')).patch(defs);",
            "const { defs: d } = await import('./parts.js'); d.N = 8;",
            "void import('./parts.js').then(({ hold }) => { hold(defs).of.N = 8; });",
            "const [m] = await Promise.all([import('./parts.js')]); m.boxes.a.of.N = 8;",
            "const lite = await import('babylon-lite'); const made = lite.createTransformNode('a'); made.metadata = defs; (made.metadata as { N: number }).N = 8;",
        ])
            assert.throws(() => mark(inner), UNKNOWN_SOURCE, inner);
    } finally {
        rmSync(folder, { recursive: true });
    }
});

test("a material's options are known through the objects a program keeps them in", () => {
    const stages = `const VERTEX = "/*HEAD*/struct VertexOutput{@builtin(position) position:vec4<f32>,};@vertex fn mainVertex(input:VertexInput)->VertexOutput{var out:VertexOutput;out.position=shaderSystem.worldViewProjection*vec4<f32>(input.position,1.0);return out;}";
const FRAGMENT = "@fragment fn mainFragment()->@location(0) vec4<f32>{return vec4<f32>(1.0);}";
type Options = Parameters<typeof createShaderMaterial>[0];
`;
    const programs: readonly (readonly [string, string, string, number])[] = [
        [
            "a factory keeps each material's options, beside a list of strings the program changes",
            `function put(list: string[], at: number): void { list[at] = "changed"; }
const recipes = new WeakMap<ShaderMaterial, { readonly options: Options }>();
function make(options: Options): ShaderMaterial {
    const material = createShaderMaterial(options);
    recipes.set(material, { options });
    return material;
}
interface Projection { readonly vertexSource: string; readonly attributes: readonly "position"[]; readonly culled?: boolean }
function project(projection: Projection): ShaderMaterial {
    return make({
        name: "projected", vertexSource: projection.vertexSource, fragmentSource: FRAGMENT, attributes: [...projection.attributes], uniforms: ["worldViewProjection"],
        ...(projection.culled !== undefined ? { backFaceCulling: projection.culled } : {}),
    });
}
`,
            `const list = ["one", "two"]; put(list, canvas.width & 1);
    const first = make({ name: "first", vertexSource: VERTEX, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"] });
    const second = project({ vertexSource: VERTEX, attributes: ["position"] });
    console.log(list.length, recipes.get(first) === recipes.get(second));`,
            1,
        ],
        [
            "a closure reads a variable its function reassigns",
            `function make(name: string, lifted: boolean): ShaderMaterial {
    let source = VERTEX;
    if (lifted) source = source.replace("/*HEAD*/", "/* lifted */");
    const composed = (spaced: boolean): string => source.replace("mainVertex(", spaced ? "mainVertex( " : "mainVertex(");
    return createShaderMaterial({ name, vertexSource: composed(false), fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"] });
}
`,
            `const first = make("first", false); const second = make("second", true);`,
            2,
        ],
        [
            "a list of names is copied, then added to, in a program whose objects say how they convert",
            `const titled = { toString: () => "titled" };
function make(name: string, tinted: boolean): ShaderMaterial {
    const attributes: ("position" | "color" | "uv")[] = tinted ? ["position", "color"] : ["position"];
    attributes.push("uv");
    const drawn = attributes.slice();
    const material = createShaderMaterial({ name, vertexSource: VERTEX, fragmentSource: FRAGMENT, attributes, uniforms: ["worldViewProjection"] });
    console.log(String(titled), drawn.length);
    return material;
}
`,
            `const first = make("first", false); const second = make("second", true);`,
            2,
        ],
        [
            "a call gives a literal of its own, beside one that may give a record the program changes",
            `interface Look { readonly tint: number; readonly bones?: { readonly eight: boolean; readonly count: number } }
const merged: Record<string, unknown> = {};
for (const key of Object.keys(JSON.parse('{"a":1}'))) merged[key] = merged;
const tinted = merged as unknown as { tint: number };
function make(name: string, look: Look): ShaderMaterial {
    const bones = look.bones;
    let source = VERTEX;
    if (bones) source = source.replace("/*HEAD*/", bones.eight ? "/* eight */" : "/* four */");
    if (look.tint > 5) source = source.replace("mainVertex(", "mainVertex( ");
    return createShaderMaterial({
        name, vertexSource: source, fragmentSource: FRAGMENT, attributes: ["position"], uniforms: ["worldViewProjection"],
        ...(look.tint > 5 ? { depthWrite: false } : {}),
    });
}
`,
            `const first = make("first", { tint: 1, bones: { eight: canvas.width > 5, count: 2 } }); const second = make("second", { ...tinted, tint: 2 });`,
            3,
        ],
    ];
    for (const [what, helpers, inner, materials] of programs) {
        const { manifest } = compileIrSource(
            stages +
                helpers +
                engineProgram(
                    `${inner}
    for (const material of [first, second]) {
        const ball = createSphere(engine, { segments: 8 });
        ball.material = material;
        addToScene(scene, ball);
    }`,
                    {
                        imports: [
                            "addToScene",
                            "createSphere",
                            "createShaderMaterial",
                            "type ShaderMaterial",
                        ],
                    },
                ),
            { fileName: "generation-values.ts" },
        );
        assert.equal(manifest.customShaderPrograms.length, materials, what);
    }
});

/**
 * A program whose `kinds` of records, each changed, all go through the same
 * helpers, in the same registries and beside the engine's objects.
 */
const crowded = (kinds: number): string =>
    `interface Row { id: number; tint: number[]; next?: Row }
const registry = new Map<string, unknown>();
const rows: Row[] = [];
const listeners: ((row: Row) => void)[] = [];
function cloned<T extends object>(value: T): T { return { ...value }; }
function merged(base: unknown, over: unknown): unknown {
    if (typeof over !== "object" || over === null) return over;
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [key, value] of Object.entries(over)) out[key] = merged(out[key], value);
    return out;
}
function noted(row: Row): Row { registry.set("last", row.id); return row; }
function ids(list: readonly Row[]): string { return [...list].map((row) => noted(row).id).join(); }
function kept(row: Row): Row { rows.push(row); registry.set(String(row.id), row); for (const listener of listeners) listener(row); return row; }
listeners.push((row) => { row.id += 1; row.tint[0] = row.id; });
${Array.from(
    { length: kinds },
    (
        _,
        at,
    ) => `const base${at} = { id: ${at}, tint: [${at}, 1], own${at}: { level: ${at} } };
function make${at}(over: { id?: number }): Row {
    const row = cloned(merged(base${at}, over) as typeof base${at});
    row.own${at}.level += 1;
    row.tint[1] = ${at};
    const last = rows[rows.length - 1];
    if (last) last.next = row;
    return kept(row);
}
make${at}({ id: ${at + 1} });
`,
).join("")}`;

test("a large program keeps what generation knows of the literals it never changes", () => {
    // It goes through the helpers that only read, as every record of its type.
    assert.equal(
        shaderMark(
            crowded(400),
            "const defs: Row = { id: 4, tint: [1] }; console.log(ids([defs]), ids(rows));",
            "defs.id.toFixed(1)",
        ),
        "4.0",
    );
    // What the helpers may change stays the run's, whatever else they hold.
    assert.throws(
        () =>
            shaderMark(
                crowded(400),
                "const defs: Row = { id: 4, tint: [1] }; kept(noted(defs));",
                "defs.id.toFixed(1)",
            ),
        UNKNOWN_SOURCE,
    );
});

test("two objects generation knows are one where the same literal makes them", () => {
    const lanes = `interface Lane { readonly key: string }
const FIRST: Lane = Object.freeze({ key: "1" });
const SECOND: Lane = Object.freeze({ key: "2" });
const suffix = (lane: Lane): string => lane === FIRST ? "0.5" : lane.key + ".0";
`;
    for (const [lane, mark] of [
        ["FIRST", "0.5"],
        ["SECOND", "2.0"],
    ] as const)
        assert.equal(shaderMark(lanes, "", `suffix(${lane})`), mark);
    // A literal a function runs again makes another object, of the same value.
    assert.throws(
        () =>
            shaderMark(
                "const lane = (): { readonly key: string } => ({ key: 'first' });",
                "const one = lane(); const other = lane();",
                "one === other ? '1.0' : '2.0'",
            ),
        UNKNOWN_SOURCE,
    );
});
