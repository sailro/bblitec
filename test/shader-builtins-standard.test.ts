import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { fieldOffsets } from "../src/capture-uniforms.js";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import { findPinnedTint } from "./pinned-tint.js";
import { LoweringContext } from "../src/lowering/context.js";
import { RendererLowerer } from "../src/lowering/renderer-lowerer.js";
import {
    pinnedMaterialVertex,
    pinnedPbrVertexOutputs,
} from "../src/pinned-material-vertex.js";
import {
    importPinnedModule,
    pinnedLibraryRoot,
} from "../src/pinned-shader-composer.js";
import { composePinnedPbrShader } from "./pinned-pbr-shader-fixture.js";
import { diagnosticVertexWgsl } from "../src/shader-builtins-standard.js";
import {
    mapShaderStatements,
    parseWgslFunction,
    parseWgslModule,
    parseWgslStatements,
    parseWgslStructDeclarations,
    statementUsesPath,
    type ShaderExpression,
    type ShaderFunction,
    type ShaderStatement,
} from "../src/shader-ir.js";
import {
    emitWgslFunction,
    emitWgslModule,
    emitWgslStatements,
} from "../src/shader-wgsl-emitter.js";
import {
    findRepositoryRoot,
    sharedUpstreamStore,
} from "../src/upstream-source.js";
import { sharedGpuSource } from "./native-fixture.js";

const root = findRepositoryRoot();
const store = sharedUpstreamStore();
const skeletonModule = "src/shader/fragments/skeleton-fragment.ts";
const morphModule = "src/shader/fragments/morph-fragment-core.ts";
const templateModule = "src/material/pbr/pbr-template.ts";
const tangentNormalModule =
    "src/material/pbr/fragments/pbr-normal-tangent-wgsl.ts";
/** The tangent-space normal module the PBR template loads lazily (`_tangentNormal`). */
const tangentNormal = (): Promise<unknown> =>
    importPinnedModule("material/pbr/fragments/pbr-normal-tangent-wgsl.js");
const instanceModule = "src/shader/fragments/thin-instance-fragment.ts";
const flags = [
    [false, false, false],
    [false, true, false],
    [true, false, false],
    [true, true, false],
    [true, false, true],
    [true, true, true],
] as const;

/**
 * One top-level `fn` definition of a WGSL text, verbatim: braces nest only
 * through its body.
 */
function extractWgslFunction(source: string, name: string): string {
    const start = source.indexOf(`fn ${name}(`);
    if (start < 0) {
        throw new Error(`Pinned composed WGSL declares no function '${name}'.`);
    }
    let depth = 0;
    let seenBody = false;
    for (let index = start; index < source.length; index++) {
        const character = source[index];
        if (character === "{") {
            depth++;
            seenBody = true;
        } else if (character === "}") {
            depth--;
            if (seenBody && depth === 0) {
                return source.slice(start, index + 1);
            }
        }
    }
    throw new Error(`Pinned composed WGSL function '${name}' is unterminated.`);
}

function nativeModule(source: string) {
    const helper = source.includes("fn bblReadBoneMatrix(")
        ? extractWgslFunction(source, "bblReadBoneMatrix")
        : "";
    return {
        module: parseWgslModule(
            helper ? source.replace(helper, "") : source,
            "vertex",
        ),
        helper,
    };
}

class EditedContext extends LoweringContext {
    public constructor(
        private readonly module: string,
        private readonly edit: (source: string) => string,
    ) {
        super(store);
    }
    public override sourceFile(module: string): ts.SourceFile {
        return module === this.module
            ? ts.createSourceFile(
                  module,
                  this.edit(store.getSource(module)),
                  ts.ScriptTarget.Latest,
                  true,
              )
            : super.sourceFile(module);
    }
    /** The executed half of the doctored pin: the packaged module run. */
    public packagedModuleText(module: string): string | undefined {
        if (module !== this.module) return undefined;
        const packaged = readFileSync(
            join(pinnedLibraryRoot(), store.packagedModulePath(module)),
            "utf8",
        );
        const edited = this.edit(packaged);
        assert.notEqual(edited, packaged, `edit missed packaged ${module}`);
        return edited;
    }
}

function changed(module: string, from: string, to: string): LoweringContext {
    assert.ok(
        store.getSource(module).includes(from),
        `fixture no longer matches ${module}: ${from}`,
    );
    return new EditedContext(module, (source) => source.replace(from, to));
}

test("diagnostic vertex projections preserve every PAL binding, varying and optional vertex stream", () => {
    for (const [deformation, instancing, morphStorage] of flags) {
        const hasMorph = deformation && morphStorage;
        const source = diagnosticVertexWgsl(
            deformation,
            instancing,
            morphStorage,
        );
        const { module, helper } = nativeModule(source);
        assert.equal(module.entryPoint.name, "mainVertex");
        assert.deepEqual(module.entryPoint.parameters, [
            { name: "input", type: "VertexInput" },
        ]);
        assert.deepEqual(module.bindings, [
            {
                name: "uniforms",
                type: "VertexUniforms",
                group: 1,
                binding: 0,
                addressSpace: "uniform",
            },
            ...(deformation
                ? [
                      {
                          name: "deformation",
                          type: "DeformationUniforms",
                          group: 1,
                          binding: 1,
                          addressSpace: "uniform",
                      },
                      {
                          name: "boneMatrices",
                          type: "array<mat4x4<f32>>",
                          group: 0,
                          binding: 0,
                          addressSpace: "storage, read",
                      },
                  ]
                : []),
            ...(hasMorph
                ? [
                      {
                          name: "morphDeltas",
                          type: "morphDeltasUniforms",
                          group: 0,
                          binding: 1,
                          addressSpace: "storage, read",
                      },
                      {
                          name: "morph",
                          type: "morphUniforms",
                          group: 0,
                          binding: 2,
                          addressSpace: "storage, read",
                      },
                  ]
                : []),
            // Every draw's mesh block, after the scene and deformation
            // blocks: the pin's `mesh.world`.
            {
                name: "mesh",
                type: "MeshUniforms",
                group: 1,
                binding: deformation ? 2 : 1,
                addressSpace: "uniform",
            },
        ]);
        const structure = (name: string) => {
            const found = module.structs.find((value) => value.name === name);
            assert.ok(found, name);
            return found;
        };
        const input = structure("VertexInput").members;
        assert.deepEqual(
            input
                .filter((member) => member.attribute?.kind === "location")
                .map((member) => member.attribute?.value),
            [
                0,
                1,
                2,
                3,
                5,
                6,
                ...(deformation ? [8, 9, 10, 11] : []),
                ...(instancing ? [16, 17, 18, 19] : []),
            ],
        );
        assert.equal(
            input.some((member) => member.attribute?.value === "vertex_index"),
            hasMorph,
        );
        assert.deepEqual(
            structure("VertexOutput").members.map((member) => [
                member.name,
                member.type,
                member.attribute?.value,
            ]),
            [
                ["position", "vec4<f32>", "position"],
                ["worldPosition", "vec3<f32>", 0],
                ["normal", "vec3<f32>", 1],
                ["tangent", "vec4<f32>", 2],
                ["uv", "vec2<f32>", 3],
                ["localPosition", "vec3<f32>", 4],
                ["uv2", "vec2<f32>", 5],
                ["color", "vec4<f32>", 6],
                ["bitangent", "vec3<f32>", 7],
            ],
        );
        assert.deepEqual(fieldOffsets(structure("VertexUniforms").members), {
            offsets: [0],
            size: 64,
        });
        if (deformation) {
            assert.deepEqual(
                fieldOffsets(structure("DeformationUniforms").members),
                {
                    offsets: [0],
                    size: 16,
                },
            );
            assert.deepEqual(
                parseWgslFunction(emitWgslFunction(parseWgslFunction(helper))),
                parseWgslFunction(helper),
            );
        }
        assert.deepEqual(fieldOffsets(structure("MeshUniforms").members), {
            offsets: [0],
            size: 64,
        });
        if (hasMorph) {
            assert.deepEqual(
                fieldOffsets(structure("morphUniforms").members.slice(0, 4)),
                { offsets: [0, 4, 8, 12], size: 16 },
            );
            assert.equal(
                structure("morphUniforms").members[4]?.type,
                "array<f32>",
            );
        }
        assert.deepEqual(
            parseWgslModule(emitWgslModule(module), "vertex"),
            module,
        );
        assert.ok(
            !module.entryPoint.statements.some((statement) =>
                statementUsesPath(
                    statement,
                    (parts) =>
                        ["scene", "boneSampler"].includes(parts[0]!) ||
                        (parts[0] === "mesh" && parts[1] !== "world"),
                ),
            ),
        );
        assert.match(source, new RegExp(store.pin.sourceVersion));
    }
    const pal = sharedGpuSource();
    assert.match(
        pal,
        /struct DeformationUniforms \{\s*float options\[4\]\{\};/,
    );
    assert.match(pal, /static_assert\(sizeof\(GpuVertex\) == 136\);/);
    assert.equal(
        diagnosticVertexWgsl(false, false, true),
        diagnosticVertexWgsl(),
    );
});

interface Fragment {
    _vertexSlots: { VR?: string; VW?: string };
    _vertexHelperFunctions?: string;
}
const pinned = Promise.all([
    importPinnedModule<{
        createSkeletonFragment(this: void, eight: boolean): Fragment;
        makeSkinningCode(this: void, eight: boolean): string;
        SKELETON_HELPERS: string;
    }>("shader/fragments/skeleton-fragment.js"),
    importPinnedModule<{ createMorphFragment(this: void): Fragment }>(
        "shader/fragments/morph-fragment-core.js",
    ),
    importPinnedModule<{
        createThinInstanceFragment(this: void, color: boolean): Fragment;
    }>("shader/fragments/thin-instance-fragment.js"),
]);

test("the reusable PBR vertex template matches the executed pin before transport adaptation", async () => {
    const pinned = await importPinnedModule<{
        createPbrTemplate(
            this: void,
            config: { _tangentNormal: unknown; _hasMorph: boolean },
        ): { _vertexTemplate: string };
    }>("material/pbr/pbr-template.js");
    for (const morph of [false, true]) {
        const template = pinnedPbrVertexOutputs(
            new LoweringContext(store),
            morph,
        );
        const executed = pinned.createPbrTemplate({
            _tangentNormal: await tangentNormal(),
            _hasMorph: morph,
        });
        assert.deepEqual(
            template.module,
            parseWgslModule(executed._vertexTemplate, "vertex"),
        );
        assert.equal(template.position, morph ? "morphedPos" : "position");
        assert.equal(template.normal, morph ? "morphedNorm" : "normal");
    }
});

test("storage morph statements and header are the executed pinned fragment, not a transcript", async () => {
    const [, morph] = await pinned;
    const fragment = morph.createMorphFragment();
    assert.ok(fragment._vertexSlots.VR);
    assert.ok(fragment._vertexHelperFunctions);
    const projected = pinnedMaterialVertex(new LoweringContext(store), {
        deformation: true,
        instancing: false,
        morphStorage: true,
    });
    assert.deepEqual(
        parseWgslStructDeclarations(projected.morphStructs),
        parseWgslStructDeclarations(fragment._vertexHelperFunctions),
    );
    const body = parseWgslStatements(projected.body);
    const deform = body.find((statement) => statement.kind === "if");
    assert.ok(deform?.kind === "if");
    const expected = mapShaderStatements(
        parseWgslStatements(fragment._vertexSlots.VR),
        (expression) => {
            if (expression.kind !== "path") return expression;
            const replacements: Readonly<Record<string, string[]>> = {
                position: ["worldPosition"],
                normal: ["worldNormal"],
                vertexIndex: ["input", "vertexIndex"],
            };
            const parts =
                expression.parts.length === 1
                    ? replacements[expression.parts[0]!]
                    : undefined;
            return parts ? { kind: "path", parts } : expression;
        },
    );
    assert.deepEqual(deform.statements.slice(0, expected.length), expected);
    assert.deepEqual(
        parseWgslStatements(emitWgslStatements(expected)),
        expected,
    );
});

// A small WGSL-IR evaluator checks buffer/address and matrix-order semantics,
// independently of the source-to-source projection. It implements WGSL values,
// not Babylon formulas; both the executed pin and the projected stage use it.
type Value = number | Value[] | ValueRecord;
interface ValueRecord {
    [name: string]: Value;
}
const scalar = (value: Value): number => {
    assert.ok(typeof value === "number");
    return value;
};
const array = (value: Value): Value[] => {
    assert.ok(Array.isArray(value));
    return value;
};
function field(value: Value, name: string): Value {
    if (Array.isArray(value)) {
        const selected = [...name].map((component) => {
            const lane = value["xyzw".indexOf(component)];
            assert.notEqual(lane, undefined, `invalid swizzle ${name}`);
            return lane!;
        });
        return selected.length === 1 ? selected[0]! : selected;
    }
    assert.ok(typeof value === "object");
    assert.ok(name in value);
    return value[name]!;
}
function binary(operator: string, left: Value, right: Value): Value {
    if (
        operator === "*" &&
        Array.isArray(left) &&
        left.every(Array.isArray) &&
        Array.isArray(right)
    ) {
        if (right.every(Array.isArray))
            return right.map((column) => binary("*", left, column));
        return [0, 1, 2, 3].map((row) =>
            left.reduce<number>(
                (sum, column, index) =>
                    Math.fround(
                        sum +
                            Math.fround(
                                scalar(array(column)[row]!) *
                                    scalar(right[index]!),
                            ),
                    ),
                0,
            ),
        );
    }
    if (Array.isArray(left))
        return left.map((value, index) =>
            binary(
                operator,
                value,
                Array.isArray(right) ? right[index]! : right,
            ),
        );
    if (Array.isArray(right))
        return right.map((value) => binary(operator, left, value));
    const a = scalar(left),
        b = scalar(right);
    switch (operator) {
        case "+":
            return Math.fround(a + b);
        case "-":
            return Math.fround(a - b);
        case "*":
            return Math.fround(a * b);
        case "/":
            return Math.fround(a / b);
        case "<":
            return Number(a < b);
        case ">":
            return Number(a > b);
        case ">=":
            return Number(a >= b);
        default:
            throw new Error(`Unhandled test operator ${operator}`);
    }
}
function execute(
    statements: ShaderStatement[],
    scope: Map<string, Value>,
    functions: ShaderFunction[] = [],
): Value | undefined {
    const evaluate = (expression: ShaderExpression): Value => {
        switch (expression.kind) {
            case "number":
                return Number(expression.value.replace(/[fui]$/, ""));
            case "path": {
                const root = scope.get(expression.parts[0]!);
                assert.notEqual(
                    root,
                    undefined,
                    `unbound ${expression.parts.join(".")}`,
                );
                return expression.parts.slice(1).reduce(field, root!);
            }
            case "member":
                return field(
                    evaluate(expression.expression),
                    expression.member,
                );
            case "index": {
                const value = array(evaluate(expression.expression))[
                    scalar(evaluate(expression.index))
                ];
                assert.notEqual(
                    value,
                    undefined,
                    "out-of-range transport index",
                );
                return value!;
            }
            case "binary":
                return binary(
                    expression.operator,
                    evaluate(expression.left),
                    evaluate(expression.right),
                );
            case "unary":
                throw new Error(
                    `Unhandled test unary operator ${expression.operator}`,
                );
            case "construct": {
                const values = expression.arguments.map(evaluate);
                return expression.type === "mat4x4<f32>"
                    ? values
                    : values.flat();
            }
            case "call": {
                const args = expression.arguments.map(evaluate);
                if (expression.name === "f32")
                    return Math.fround(scalar(args[0]!));
                if (expression.name === "i32" || expression.name === "u32")
                    return Math.trunc(scalar(args[0]!));
                if (expression.name === "vec2<i32>") return args;
                if (expression.name === "textureLoad")
                    return array(args[0]!)[scalar(array(args[1]!)[0]!)]!;
                if (expression.name === "normalize") {
                    const vector = array(args[0]!).map(scalar);
                    const length = Math.hypot(...vector);
                    return vector.map((component) =>
                        Math.fround(component / length),
                    );
                }
                if (expression.name === "cross") {
                    const a = array(args[0]!).map(scalar),
                        b = array(args[1]!).map(scalar);
                    return [0, 1, 2].map((i) =>
                        Math.fround(
                            a[(i + 1) % 3]! * b[(i + 2) % 3]! -
                                a[(i + 2) % 3]! * b[(i + 1) % 3]!,
                        ),
                    );
                }
                const fn = functions.find((fn) => fn.name === expression.name);
                assert.ok(fn, `unhandled test call ${expression.name}`);
                const local = new Map(scope);
                fn.parameters.forEach((parameter, index) =>
                    local.set(parameter.name, args[index]!),
                );
                const result = execute(fn.statements, local, functions);
                assert.notEqual(result, undefined);
                return result!;
            }
        }
    };
    for (const statement of statements) {
        switch (statement.kind) {
            case "let":
            case "var":
                scope.set(
                    statement.name,
                    statement.value ? evaluate(statement.value) : {},
                );
                break;
            case "assign": {
                assert.equal(statement.target.kind, "path");
                if (statement.target.kind !== "path")
                    throw new Error("Expected a test path assignment.");
                const [name, property] = statement.target.parts;
                const value = evaluate(statement.value);
                if (property) {
                    const target = scope.get(name!);
                    assert.ok(
                        target &&
                            !Array.isArray(target) &&
                            typeof target === "object",
                    );
                    target[property] = value;
                } else scope.set(name!, value);
                break;
            }
            case "if":
                if (scalar(evaluate(statement.condition)))
                    execute(statement.statements, scope, functions);
                break;
            case "for": {
                const { initializer, condition, update } = statement;
                assert.ok(initializer && condition && update);
                execute([initializer], scope, functions);
                for (let trips = 0; scalar(evaluate(condition)); ++trips) {
                    assert.ok(trips < 1024);
                    execute(statement.statements, scope, functions);
                    execute([update], scope, functions);
                }
                break;
            }
            case "return":
                return statement.value ? evaluate(statement.value) : undefined;
            default:
                throw new Error(`Unhandled test statement ${statement.kind}`);
        }
    }
    return undefined;
}

const identity: Value[] = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
];
const world: Value[] = [
    [2, 1, 0, 0],
    [0, 3, 1, 0],
    [1, 0, 4, 0],
    [5, -2, 7, 1],
];
const instance: Value[] = [
    [0, 2, 1, 0],
    [-1, 0, 0, 0],
    [0, 1, 1, 0],
    [3, 4, -6, 1],
];
function equalLanes(actual: Value, expected: Value): void {
    if (Array.isArray(actual)) {
        const other = array(expected);
        assert.equal(actual.length, other.length);
        actual.forEach((lane, index) => equalLanes(lane, other[index]!));
    } else {
        // Eliminating the pre-baked identity world can retain a negative zero.
        assert.ok(
            scalar(actual) === scalar(expected),
            `${JSON.stringify(actual)} != ${JSON.stringify(expected)}`,
        );
    }
}

test("storage palette addressing preserves the pin's raw texture columns beyond 64 bones", async () => {
    const [skeleton] = await pinned;
    const original = parseWgslFunction(skeleton.SKELETON_HELPERS);
    const projected = parseWgslFunction(
        nativeModule(diagnosticVertexWgsl(true)).helper,
    );
    const bones = Array.from({ length: 100 }, (_, bone) =>
        Array.from({ length: 4 }, (_, column) =>
            Array.from(
                { length: 4 },
                (_, row) => bone * 1000 + column * 100 + row + 0.5,
            ),
        ),
    );
    for (const index of [0, 1, 7, 63, 99, 8.75]) {
        const expected = execute(
            original.statements,
            new Map<string, Value>([
                ["smp", bones.flat()],
                ["index", index],
            ]),
        );
        const actual = execute(
            projected.statements,
            new Map<string, Value>([
                ["boneMatrices", bones],
                ["index", index],
            ]),
        );
        assert.deepEqual(actual, expected);
    }
});

test("the executed pin and specialized diagnostic stages agree on weighted positions and matrix composition", async () => {
    const [skeleton, morph, thin] = await pinned;
    const bones = [
        identity,
        world,
        instance,
        binary("*", world, instance),
        binary("*", instance, world),
        identity,
        world,
        instance,
    ];
    for (const [deformation, instancing, morphStorage] of flags) {
        const hasMorph = deformation && morphStorage;
        const targetCount = 5;
        const vertexCount = 3,
            vertexIndex = 1;
        const weights = Array.from(
            { length: targetCount },
            (_, i) => (i + 1) / 16,
        );
        const deltas = Array.from(
            { length: targetCount * vertexCount * 6 },
            (_, i) => (i % 6 < 3 ? (i - 10) / 32 : 0),
        );
        const input: ValueRecord = {
            position: [1, 2, 3],
            normal: [0, 1, 0],
            tangent: [1, 0, 0, -1],
            uv: [0.2, 0.8],
            uv2: [0.6, 0.1],
            color: [0.25, 0.5, 0.75, 1],
            joints: [3, 1, 0, 2],
            weights: [0.0625, 0.125, 0.1875, 0.125],
            joints1: [4, 5, 6, 7],
            weights1: [0.125, 0.125, 0.125, 0.125],
            vertexIndex,
        };
        for (let column = 0; column < 4; ++column)
            input[`instanceColumn${column}`] = instance[column]!;
        const native = nativeModule(
            diagnosticVertexWgsl(deformation, instancing, morphStorage),
        );
        const scope = new Map<string, Value>([
            ["input", input],
            ["uniforms", { viewProjection: world }],
            ["mesh", { world }],
            ["boneMatrices", bones],
            ["deformation", { options: [1, 0, 0, 0] }],
            ["morph", { count: targetCount, vertexCount, weights }],
            ["morphDeltas", { d: deltas }],
        ]);
        const actual = execute(
            native.module.entryPoint.statements,
            scope,
            native.helper ? [parseWgslFunction(native.helper)] : [],
        );
        assert.ok(actual);
        /** The pin's composed stage for `fragments`, run over the input. */
        const runPin = async (
            pinMorph: boolean,
            fragments: readonly unknown[],
            meshWorld: Value[],
        ): Promise<Value> => {
            const composed = await composePinnedPbrShader(
                { _tangentNormal: await tangentNormal(), _hasMorph: pinMorph },
                fragments,
            );
            const helper = composed.vertexWgsl.includes(
                "fn readMatrixFromRawSampler(",
            )
                ? extractWgslFunction(
                      composed.vertexWgsl,
                      "readMatrixFromRawSampler",
                  )
                : "";
            const original = parseWgslModule(
                helper
                    ? composed.vertexWgsl.replace(helper, "")
                    : composed.vertexWgsl,
                "vertex",
            );
            const originalScope = new Map<string, Value>(Object.entries(input));
            originalScope.set("mesh", { world: meshWorld });
            originalScope.set("scene", { viewProjection: world });
            originalScope.set("boneSampler", bones.flat());
            originalScope.set("morph", {
                count: targetCount,
                vertexCount,
                weights,
            });
            originalScope.set("morphDeltas", { d: deltas });
            for (let column = 0; column < 4; ++column)
                originalScope.set(`world${column}`, instance[column]!);
            const result = execute(
                original.entryPoint.statements,
                originalScope,
                helper ? [parseWgslFunction(helper)] : [],
            );
            assert.ok(result);
            return result;
        };
        const agree = (stage: Value, pin: Value): void => {
            equalLanes(field(stage, "worldPosition"), field(pin, "worldPos"));
            equalLanes(field(stage, "position"), field(pin, "clipPos"));
            equalLanes(field(stage, "normal"), field(pin, "worldNormal"));
            equalLanes(
                array(field(stage, "tangent")).slice(0, 3),
                field(pin, "worldTangent"),
            );
            equalLanes(field(stage, "bitangent"), field(pin, "worldBitangent"));
        };
        // A pooled draw's world is the pin's `mesh.world*instanceWorld`,
        // which the skinning arm then multiplies by the palette exactly as
        // the pin multiplies `mesh.world`.
        const instanced = array(binary("*", world, instance));
        const expected = deformation
            ? await runPin(
                  hasMorph,
                  [
                      skeleton.createSkeletonFragment(true),
                      ...(hasMorph ? [morph.createMorphFragment()] : []),
                  ],
                  instancing ? instanced : world,
              )
            : await runPin(
                  false,
                  instancing ? [thin.createThinInstanceFragment(false)] : [],
                  world,
              );
        agree(actual, expected);
        for (const name of ["uv", "uv2", "color"])
            assert.deepEqual(field(actual, name), input[name]);
        // The local position is the raw attribute, before any morph.
        assert.deepEqual(field(actual, "localPosition"), input.position);
        if (deformation) {
            // A draw the deformation arm skips is the plain template's.
            const gated = new Map(scope);
            gated.set("deformation", { options: [0, 0, 0, 0] });
            const result = execute(native.module.entryPoint.statements, gated, [
                parseWgslFunction(native.helper),
            ]);
            assert.ok(result);
            agree(
                result,
                await runPin(
                    false,
                    instancing ? [thin.createThinInstanceFragment(false)] : [],
                    world,
                ),
            );
        }
    }
});

test("pin arithmetic changes flow through skinning, morphing, tangent frames and instance order", () => {
    const baseline = diagnosticVertexWgsl(true, true, true);
    for (const [module, from, to, expected] of [
        [skeletonModule, "*weights[1]", "*weights[1]*0.375", /0\.375/],
        [
            skeletonModule,
            "mat4x4f(m0,m1,m2,m3)",
            "mat4x4f(m1,m0,m2,m3)",
            /mat4x4<f32>\(m1, m0, m2, m3\)/,
        ],
        [
            morphModule,
            "let w=morph.weights[i]",
            "let w=morph.weights[i]*0.625",
            /0\.625/,
        ],
        [
            tangentNormalModule,
            "cross(N_local,T_local)",
            "cross(T_local,N_local)",
            /cross\(normalize\(worldTangent\), normalize\(worldNormal\)\)/,
        ],
        [
            instanceModule,
            "mesh.world*instanceWorld",
            "instanceWorld*mesh.world",
            /instanceWorld \* mesh\.world/,
        ],
    ] as const) {
        const projected = diagnosticVertexWgsl(
            true,
            true,
            true,
            changed(module, from, to),
        );
        assert.notEqual(projected, baseline);
        assert.match(projected, expected);
    }
});

test("renderer specialization emits diagnostic.vert only when idDiagnostics is true and forwards the pinned context", () => {
    const context = changed(skeletonModule, "*weights[1]", "*weights[1]*0.375");
    const withoutDiagnostics = new RendererLowerer(context).lowerShaders({
        shaderPrograms: [],
        idDiagnostics: false,
        geometryOutputTasks: [],
        gpuDeformation: true,
        gpuInstancing: true,
        morphStorage: true,
    });
    assert.equal(
        withoutDiagnostics.find((shader) =>
            shader.output.endsWith("pbr.vert.native.wgsl"),
        ),
        undefined,
    );
    assert.equal(
        withoutDiagnostics.find((shader) =>
            shader.output.endsWith("diagnostic.vert.native.wgsl"),
        ),
        undefined,
    );
    const withDiagnostics = new RendererLowerer(context).lowerShaders({
        shaderPrograms: [],
        idDiagnostics: true,
        geometryOutputTasks: [],
        gpuDeformation: true,
        gpuInstancing: true,
        morphStorage: true,
    });
    const vertex = withDiagnostics.find((shader) =>
        shader.output.endsWith("diagnostic.vert.native.wgsl"),
    );
    assert.ok(vertex);
    assert.equal(vertex.data, diagnosticVertexWgsl(true, true, true, context));
    assert.match(String(vertex.data), /0\.375/);
});

test("unrepresentable pin drift refuses rather than retaining a transcript or emitting an unmapped input", () => {
    for (const [module, from, to, reason] of [
        [
            skeletonModule,
            "i32(index)*4",
            "i32(index)*8",
            /four-column bone texture address/,
        ],
        [
            skeletonModule,
            "f32(joints[3])",
            "f32(joints[4])",
            /eight-influence vertex stream/,
        ],
        [
            morphModule,
            "vertexIndex)*6u",
            "vertexIndex)*7u",
            /six-float morph attribute address/,
        ],
        [morphModule, "_p1:u32", "_p1:vec4<f32>", /morph storage ABI/],
        [
            templateModule,
            "out.uv=uv",
            "out.uv=mesh.unsupportedUv",
            /unbound input 'mesh.unsupportedUv'/,
        ],
        [
            templateModule,
            "out.uv=uv",
            "out.uv=uv;out.extra=${normVar}",
            /template outputs/,
        ],
        [
            tangentNormalModule,
            "cross(N_local,T_local)",
            "newTangentHelper(N_local,T_local)",
            /unmapped function 'newTangentHelper'/,
        ],
        [
            templateModule,
            '_hasMorph ? "morphedPos" : "position"',
            '_hasMorph ? "morphedPos * 0.5" : "position"',
            /morph template inputs|unbound input|homogeneous position transport/,
        ],
        [
            templateModule,
            "vec4<f32>(${posVar},1.0)",
            "vec4<f32>(${posVar}*2.0,1.0)",
            /homogeneous position transport/,
        ],
        [
            morphModule,
            "morphedNorm=morphedNorm+w*",
            "morphedNorm=morphedPos+w*",
            /bounded morph projection/,
        ],
    ] as const) {
        assert.throws(
            () =>
                diagnosticVertexWgsl(
                    true,
                    true,
                    true,
                    changed(module, from, to),
                ),
            reason,
        );
    }
});

test("pinned local renaming and WGSL formatting do not select shader behavior", () => {
    const baseline = nativeModule(diagnosticVertexWgsl()).module;
    for (const renamed of [
        new EditedContext(templateModule, (source) =>
            source.replaceAll("worldPos4", "positionAlias"),
        ),
        new EditedContext(tangentNormalModule, (source) =>
            source
                .replaceAll("N_local", "localNormalAlias")
                .replaceAll("B_local", "localBitangentAlias"),
        ),
    ])
        assert.deepEqual(
            nativeModule(diagnosticVertexWgsl(false, false, false, renamed))
                .module,
            baseline,
        );
    const projected = pinnedMaterialVertex(new LoweringContext(store), {
        deformation: true,
        instancing: true,
        morphStorage: true,
    });
    const formatted = projected.body.replace(
        /([{};,])/g,
        " /* outer /* nested */ */ $1 \n",
    );
    assert.deepEqual(
        parseWgslStatements(formatted),
        parseWgslStatements(projected.body),
    );
});

const tint =
    process.env["TINT_PATH"] ??
    findPinnedTint(root, discoverDevelopmentTools().cmake) ??
    "";
test(
    "all diagnostic vertex transports validate and compile with the installed pinned Tint",
    { skip: !existsSync(tint) },
    () => {
        const directory = join(
            "artifacts",
            `shader-builtins-standard-${process.pid}`,
        );
        mkdirSync(directory, { recursive: true });
        try {
            for (const [deformation, instancing, morphStorage] of flags) {
                const source = join(
                    directory,
                    `${Number(deformation)}${Number(instancing)}${Number(morphStorage)}.wgsl`,
                );
                writeFileSync(
                    source,
                    diagnosticVertexWgsl(deformation, instancing, morphStorage),
                );
                execFileSync(
                    tint,
                    [
                        "--format",
                        "hlsl",
                        source,
                        "-o",
                        join(directory, "vertex.hlsl"),
                    ],
                    { cwd: root, stdio: "pipe" },
                );
            }
        } finally {
            rmSync(resolve(directory), { recursive: true, force: true });
        }
    },
);
