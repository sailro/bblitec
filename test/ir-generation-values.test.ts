/**
 * What generation folds of a program's values (src/ir/engine.ts,
 * src/ir/shader-builders.ts): each fold gives the value JavaScript computes,
 * or the compile refuses.
 */
import assert from "node:assert/strict";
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

/** The value a program declaring `helpers`, then running `inner`, composes into a shader's `mark`. */
function shaderMark(helpers: string, inner: string, mark: string): string {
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
    });
    addToScene(scene, ball);`,
                {
                    imports: [
                        "addToScene",
                        "createSphere",
                        "createShaderMaterial",
                    ],
                },
            ),
        { fileName: "generation-values.ts" },
    );
    const [, value] =
        /let mark = ([^;]*);/.exec(JSON.stringify(manifest)) ?? [];
    assert.ok(value !== undefined, "no composed mark");
    return value;
}
const UNKNOWN_SOURCE = /vertexSource is not a value generation knows here/;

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

test("a large program keeps what generation knows of the literals it never changes", (t) => {
    const warn = t.mock.method(console, "warn", () => undefined);
    // It goes through the helpers that only read, as every record of its type.
    assert.equal(
        shaderMark(
            crowded(400),
            "const defs: Row = { id: 4, tint: [1] }; console.log(ids([defs]), ids(rows));",
            "defs.id.toFixed(1)",
        ),
        "4.0",
    );
    assert.deepEqual(
        warn.mock.calls.map(({ arguments: [message] }) => String(message)),
        [],
    );
    // Past the steps it may take, a store through another name is missed, which generation tells; one through its own never is.
    const { BBLITE_LITERAL_VISITS } = process.env;
    t.after(() => {
        if (BBLITE_LITERAL_VISITS === undefined)
            delete process.env.BBLITE_LITERAL_VISITS;
        else process.env.BBLITE_LITERAL_VISITS = BBLITE_LITERAL_VISITS;
    });
    process.env.BBLITE_LITERAL_VISITS = "1";
    const defs = "const defs: Row = { id: 4, tint: [1] }; kept(noted(defs));";
    const id = "defs.id.toFixed(1)";
    assert.equal(shaderMark(crowded(1), defs, id), "4.0");
    assert.match(
        String(warn.mock.calls.at(-1)?.arguments[0]),
        /^\d+ literals are taken as declared: /,
    );
    assert.throws(
        () => shaderMark(crowded(1), `${defs} defs.id = 8;`, id),
        UNKNOWN_SOURCE,
    );
    delete process.env.BBLITE_LITERAL_VISITS;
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
