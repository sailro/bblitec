import { LoweringContext } from "./lowering/context.js";
import { PinnedShaderBuilders } from "./lowering/pinned-shader-builders.js";
import {
    mapShaderExpression,
    mapShaderStatements,
    parseWgslFunction,
    parseWgslModule,
    parseWgslStatements,
    type ShaderExpression,
    type ShaderStatement,
} from "./shader-ir.js";
import { emitWgslFunction, emitWgslStatements } from "./shader-wgsl-emitter.js";

const templateModule = "src/material/pbr/pbr-template.ts";
const skeletonModule = "src/shader/fragments/skeleton-fragment.ts";
const morphModule = "src/shader/fragments/morph-fragment-core.ts";
const instanceModule = "src/shader/fragments/thin-instance-fragment.ts";
type RequireShape = (condition: unknown, what: string) => asserts condition;
const path = (...parts: string[]): ShaderExpression => ({
    kind: "path",
    parts,
});
const call = (
    name: string,
    ...arguments_: ShaderExpression[]
): ShaderExpression => ({ kind: "call", name, arguments: arguments_ });
const assign = (name: string, value: ShaderExpression): ShaderStatement => ({
    kind: "assign",
    target: path(...name.split(".")),
    value,
});
/** Whether a shader expression is exactly the dotted path `parts` spells. */
const isPath = (value: ShaderExpression, ...parts: string[]): boolean =>
    value.kind === "path" &&
    value.parts.length === parts.length &&
    value.parts.every((part, index) => part === parts[index]);
const isNumber = (
    value: ShaderExpression | undefined,
    number: number,
): boolean =>
    value?.kind === "number" &&
    Number(value.value.replace(/[fui]$/, "")) === number;
const member = (
    expression: ShaderExpression,
    name: string,
): ShaderExpression =>
    expression.kind === "path"
        ? path(...expression.parts, name)
        : { kind: "member", expression, member: name };

/** Substitute symbolic inputs and acyclic local aliases, not emitted WGSL text. */
function substitutePath(
    expression: ShaderExpression,
    bindings: ReadonlyMap<string, ShaderExpression>,
): ShaderExpression {
    if (expression.kind !== "path") return expression;
    for (let length = expression.parts.length; length > 0; --length) {
        const bound = bindings.get(expression.parts.slice(0, length).join("."));
        if (bound) return expression.parts.slice(length).reduce(member, bound);
    }
    return expression;
}

function substitute(
    value: ShaderExpression,
    bindings: ReadonlyMap<string, ShaderExpression>,
): ShaderExpression {
    return mapShaderExpression(value, (expression) =>
        substitutePath(expression, bindings),
    );
}

/**
 * The clip position and texture coordinate the pinned PBR template writes,
 * its local aliases resolved, with or without the morph fragment's inputs.
 */
function pinnedVertexOutputs(
    context: LoweringContext,
    builders: PinnedShaderBuilders,
    morph: boolean,
): {
    clip: ShaderExpression;
    uv: ShaderExpression;
    /** The position the template transforms: the attribute or the morphed one. */
    position: string;
    requireShape: RequireShape;
} {
    const { declaration } = context.functionDeclaration(
        templateModule,
        "createPbrTemplate",
    );
    const requireShape: RequireShape = (condition, what) => {
        if (!condition)
            context.contractError(
                declaration,
                `Pinned shared vertex ${what} changed.`,
            );
    };
    const { entryPoint } = parseWgslModule(
        builders.text(
            builders.call(templateModule, "createPbrTemplate", [
                { _hasMorph: morph },
            ]),
            ["_vertexTemplate"],
            declaration,
            "createPbrTemplate",
        ),
        "vertex",
    );
    const locals = new Map<string, ShaderExpression>();
    const outputs = new Map<string, ShaderExpression>();
    for (const statement of entryPoint.statements) {
        if (
            (statement.kind === "var" || statement.kind === "let") &&
            statement.value
        ) {
            requireShape(
                !locals.has(statement.name),
                "template local identity",
            );
            locals.set(statement.name, substitute(statement.value, locals));
        } else if (
            statement.kind === "assign" &&
            statement.target.kind === "path" &&
            statement.target.parts.length === 2
        ) {
            const name = statement.target.parts[1]!;
            requireShape(!outputs.has(name), "template output write");
            outputs.set(name, substitute(statement.value, locals));
        } else
            requireShape(
                statement.kind === "var" || statement.kind === "return",
                "template statement inventory",
            );
    }
    const clip = outputs.get("clipPos");
    const uv = outputs.get("uv");
    requireShape(clip && uv, "template outputs");
    // `scene.viewProjection * (mesh.world * vec4<f32>(position, 1.0))`
    requireShape(
        clip.kind === "binary" &&
            clip.operator === "*" &&
            isPath(clip.left, "scene", "viewProjection") &&
            clip.right.kind === "binary" &&
            clip.right.operator === "*" &&
            isPath(clip.right.left, "mesh", "world") &&
            clip.right.right.kind === "construct" &&
            clip.right.right.type === "vec4<f32>" &&
            clip.right.right.arguments.length === 2 &&
            isNumber(clip.right.right.arguments[1], 1),
        "world-space clip position",
    );
    const position = clip.right.right.arguments[0]!;
    requireShape(
        position.kind === "path" && position.parts.length === 1,
        "homogeneous position transport",
    );
    return { clip, uv, position: position.parts[0]!, requireShape };
}

/**
 * Project the pinned vertex onto the diagnostic stage: its clip position,
 * through the pinned morph, skin and instance arms, and its texture
 * coordinate, which are all the diagnostic fragments read. Only transport is
 * native: the mesh world as its own uniform, storage bone matrices
 * (unbounded) and the storage morph buffers the composed stages bind.
 */
export function pinnedMaterialVertex(
    context: LoweringContext,
    options: {
        deformation: boolean;
        instancing: boolean;
        morphStorage: boolean;
    },
): { body: string; helpers: string; morphStructs: string; provenance: string } {
    const builders = new PinnedShaderBuilders(context);
    const hasMorph = options.deformation && options.morphStorage;
    const template = pinnedVertexOutputs(context, builders, hasMorph);
    const { clip, uv, position } = template;
    const requireShape: RequireShape = template.requireShape;
    /** A slot text of the record a pinned fragment factory returns. */
    const fragmentText = (
        module: string,
        factory: string,
        args: readonly unknown[],
        ...properties: string[]
    ): string =>
        builders.text(
            builders.call(module, factory, args),
            properties,
            context.functionDeclaration(module, factory).declaration,
            factory,
        );
    // The template's position input, morphed in place below, and the mesh
    // world an instance or a palette replaces (the pin's `finalWorld`).
    const statements: ShaderStatement[] = [
        {
            kind: "var",
            name: "localPosition",
            value: path("input", "position"),
        },
        { kind: "var", name: "finalWorld", value: path("mesh", "world") },
    ];
    let helpers = "";
    let morphStructs = "";
    const origins = [context.provenance(templateModule, "createPbrTemplate")];
    if (options.instancing) {
        // This stage transports the instance world columns only; an
        // instance colour rides the composed families, not this stage.
        // The pin's own `finalWorld=mesh.world*instanceWorld` verbatim: a
        // draw without a pool reads the identity instance stream, so this
        // one product carries every draw's world in an instancing build.
        const instance = parseWgslStatements(
            fragmentText(
                instanceModule,
                "createThinInstanceFragment",
                [false],
                "_vertexSlots",
                "VW",
            ),
        );
        const last = instance.at(-1);
        requireShape(
            last?.kind === "assign" && isPath(last.target, "finalWorld"),
            "instance world assignment",
        );
        const bindings = new Map<string, ShaderExpression>();
        for (let column = 0; column < 4; ++column)
            bindings.set(
                `world${column}`,
                path("input", `instanceColumn${column}`),
            );
        statements.push(
            ...mapShaderStatements(instance, (expression) =>
                substitutePath(expression, bindings),
            ),
        );
        origins.push(
            context.provenance(instanceModule, "createThinInstanceFragment"),
        );
    }
    if (options.deformation) {
        const deformation: ShaderStatement[] = [];
        if (hasMorph) {
            const morph = parseWgslStatements(
                fragmentText(
                    morphModule,
                    "createMorphFragment",
                    [],
                    "_vertexSlots",
                    "VR",
                ),
            );
            morphStructs = fragmentText(
                morphModule,
                "createMorphFragment",
                [],
                "_vertexHelperFunctions",
            );
            const bindings = new Map([
                ["position", path("input", "position")],
                ["normal", path("input", "normal")],
                ["vertexIndex", path("input", "vertexIndex")],
            ]);
            deformation.push(
                ...mapShaderStatements(morph, (expression) =>
                    substitutePath(expression, bindings),
                ),
                assign("localPosition", path(position)),
            );
        }
        // The pin's eight-influence skinning body, its closing
        // `finalWorld=mesh.world*influence` included: the palette and the
        // world multiply before any vertex does. Its world is the one the
        // instance arm chose, which is `mesh.world` itself for a draw
        // without a pool, so a draw taking one arm takes the pin's product.
        const skin = parseWgslStatements(
            builders.evaluate(
                skeletonModule,
                "makeSkinningCode",
                new Map([["has8Bones", true]]),
            ),
        );
        const last = skin.at(-1);
        requireShape(
            last?.kind === "assign" &&
                isPath(last.target, "finalWorld") &&
                last.value.kind === "binary" &&
                last.value.operator === "*" &&
                isPath(last.value.left, "mesh", "world"),
            "palette world",
        );
        const skinInputs = new Map([
            ["joints", path("input", "joints")],
            ["weights", path("input", "weights")],
            ["joints1", path("input", "joints1")],
            ["weights1", path("input", "weights1")],
            ["mesh.world", path("finalWorld")],
        ]);
        deformation.push(
            ...mapShaderStatements(skin, (expression) => {
                if (
                    expression.kind === "call" &&
                    expression.name === "readMatrixFromRawSampler"
                ) {
                    requireShape(
                        expression.arguments.length === 2 &&
                            isPath(expression.arguments[0]!, "boneSampler"),
                        "bone reader call",
                    );
                    return call("bblReadBoneMatrix", expression.arguments[1]!);
                }
                return substitutePath(expression, skinInputs);
            }),
        );
        statements.push({
            kind: "if",
            condition: {
                kind: "binary",
                operator: ">",
                left: path("deformation", "options", "x"),
                right: { kind: "number", value: "0.5" },
            },
            statements: deformation,
        });
        const helperSource = context.pinnedString(
            skeletonModule,
            "SKELETON_HELPERS",
        );
        helpers = paletteReader(helperSource, requireShape);
        origins.push(
            context.provenance(
                skeletonModule,
                "makeSkinningCode + SKELETON_HELPERS",
            ),
        );
        if (hasMorph) {
            origins.push(
                context.provenance(morphModule, "createMorphFragment"),
            );
        }
    }
    // The clip position is the template's own `scene.viewProjection*worldPos4`:
    // a palette whose weights do not sum to one exactly leaves `worldPos4.w`
    // off one.
    const inputs = new Map<string, ShaderExpression>([
        [position, path("localPosition")],
        ["uv", path("input", "uv")],
        ["mesh.world", path("finalWorld")],
        ["scene.viewProjection", path("uniforms", "viewProjection")],
    ]);
    statements.push(
        { kind: "var", name: "output", type: "VertexOutput" },
        assign("output.position", substitute(clip, inputs)),
        assign("output.uv", substitute(uv, inputs)),
        { kind: "return", value: path("output") },
    );
    checkReferences(
        statements,
        new Set([
            "input",
            "uniforms",
            ...(options.deformation
                ? [
                      "deformation",
                      "boneMatrices",
                      ...(hasMorph ? ["morph", "morphDeltas"] : []),
                  ]
                : []),
            // The mesh block carries the world alone.
            "mesh.world",
        ]),
        requireShape,
    );
    return {
        body: emitWgslStatements(statements),
        helpers,
        morphStructs,
        provenance: origins.map((origin) => `// ${origin}`).join("\n"),
    };
}

function paletteReader(source: string, requireShape: RequireShape): string {
    const fn = parseWgslFunction(source);
    const [sampler, index] = fn.parameters;
    const offset = fn.statements[0];
    requireShape(
        fn.name === "readMatrixFromRawSampler" &&
            fn.parameters.length === 2 &&
            sampler?.type === "texture_2d<f32>" &&
            index?.type === "f32" &&
            fn.returnType === "mat4x4<f32>" &&
            offset?.kind === "let",
        "bone reader interface",
    );
    const address = offset.value;
    requireShape(
        address.kind === "binary" &&
            address.operator === "*" &&
            isNumber(address.right, 4) &&
            address.left.kind === "call" &&
            address.left.name === "i32" &&
            address.left.arguments.length === 1 &&
            isPath(address.left.arguments[0]!, index.name),
        "four-column bone texture address",
    );
    let loads = 0;
    const statements = mapShaderStatements(
        fn.statements.slice(1),
        (expression) => {
            if (expression.kind !== "call" || expression.name !== "textureLoad")
                return expression;
            const coordinate = expression.arguments[1];
            requireShape(
                expression.arguments.length === 3 &&
                    isPath(expression.arguments[0]!, sampler.name) &&
                    isNumber(expression.arguments[2], 0) &&
                    coordinate?.kind === "call" &&
                    coordinate.name === "vec2<i32>" &&
                    coordinate.arguments.length === 2 &&
                    isNumber(coordinate.arguments[1], 0),
                "bone texture load",
            );
            const column = coordinate.arguments[0];
            requireShape(
                column?.kind === "binary" &&
                    column.operator === "+" &&
                    isPath(column.left, offset.name) &&
                    [0, 1, 2, 3].some((value) => isNumber(column.right, value)),
                "bone texture column",
            );
            ++loads;
            return {
                kind: "index",
                expression: {
                    kind: "index",
                    expression: path("boneMatrices"),
                    index: call("u32", path(index.name)),
                },
                index: column.right,
            };
        },
    );
    requireShape(loads === 4, "bone reader projection");
    checkReferences(
        statements,
        new Set([index.name, "boneMatrices"]),
        requireShape,
    );
    return emitWgslFunction({
        ...fn,
        name: "bblReadBoneMatrix",
        parameters: [index],
        statements,
    });
}

/**
 * Refuse a reference outside `names`: a name binds its whole root, and a
 * dotted `root.member` entry binds that one member of the root.
 */
function checkReferences(
    statements: ShaderStatement[],
    names: Set<string>,
    requireShape: RequireShape,
): void {
    const check = (expression: ShaderExpression, scope = names): void => {
        mapShaderExpression(expression, (node) => {
            if (node.kind === "path")
                requireShape(
                    scope.has(node.parts[0]!) ||
                        scope.has(node.parts.slice(0, 2).join(".")),
                    `unbound input '${node.parts.join(".")}'`,
                );
            if (node.kind === "call")
                requireShape(
                    ["f32", "i32", "u32", "bblReadBoneMatrix"].includes(
                        node.name,
                    ),
                    `unmapped function '${node.name}'`,
                );
            return node;
        });
    };
    for (const statement of statements) {
        switch (statement.kind) {
            case "var":
            case "let":
            case "const":
                if (statement.value) check(statement.value);
                requireShape(
                    !names.has(statement.name),
                    `local collision '${statement.name}'`,
                );
                names.add(statement.name);
                break;
            case "assign":
                check(statement.target);
                check(statement.value);
                break;
            case "increment":
                check(statement.target);
                break;
            case "return":
                if (statement.value) check(statement.value);
                break;
            case "expression":
                check(statement.value);
                break;
            case "if":
                check(statement.condition);
                checkReferences(
                    statement.statements,
                    new Set(names),
                    requireShape,
                );
                if (statement.alternative)
                    checkReferences(
                        statement.alternative,
                        new Set(names),
                        requireShape,
                    );
                break;
            case "for": {
                const loopNames = new Set(names);
                if (statement.initializer)
                    checkReferences(
                        [statement.initializer],
                        loopNames,
                        requireShape,
                    );
                if (statement.condition) check(statement.condition, loopNames);
                checkReferences(
                    statement.statements,
                    new Set(loopNames),
                    requireShape,
                );
                if (statement.update)
                    checkReferences(
                        [statement.update],
                        loopNames,
                        requireShape,
                    );
                break;
            }
            case "discard":
                requireShape(false, "vertex discard");
                break;
            case "while":
            case "loop":
            case "switch":
            case "block":
            case "break":
            case "continue":
            case "assert":
                requireShape(false, `vertex ${statement.kind} statement`);
                break;
        }
    }
}
