import ts from "typescript";
import type { CompiledShaderProgram } from "../compiler/types.js";
import {
    mapShaderStatements,
    parseWgslStages,
    type ShaderModule,
} from "../shader-ir.js";
import { emitWgslModule } from "../shader-wgsl-emitter.js";
import { type LoweringContext } from "./context.js";
import { assertDrawRangesUnreached } from "./mesh-draw-range.js";
import { PINNED_CONTRACT_DIGESTS } from "./pinned-contract-digests.js";

export const physicsViewerMaterialModule =
    "src/physics/physics-debug-line-material.ts";

/** The dedicated pinned pipeline, transported through the ordinary shader program ABI. */
export function physicsViewerMaterialProgram(
    context: LoweringContext,
    color: readonly [number, number, number, number],
): CompiledShaderProgram {
    const file = context.sourceFile(physicsViewerMaterialModule);
    for (const name of ["_cachedDevice", "_meshBGL", "_pipelineCache"]) {
        context.assertExpressionShape(
            context.variableInitializer(file, name),
            "null",
            `Physics debug ${name} initial state`,
        );
    }
    context.assertPinnedFunctionDigests(
        PINNED_CONTRACT_DIGESTS.physicsDebugLines,
        "Physics debug",
    );
    const builder = context.variableInitializer(
        file,
        "physicsDebugLineGroupBuilder",
    );
    if (!ts.isArrowFunction(builder) || !ts.isBlock(builder.body))
        context.contractError(builder, "Physics debug group builder changed.");
    context.assertPinnedDigest(
        builder,
        builder.body.statements,
        PINNED_CONTRACT_DIGESTS.physicsDebugLineGroup,
        "Physics debug group membership, rebuilding and disposal",
    );
    // The viewer's own line meshes share no slab, and only setMeshDrawRange
    // selects a first index: the restated draw is the whole index list.
    assertDrawRangesUnreached(context);
    const text = context.stringValue(
        context.variableInitializer(file, "LINE_WGSL"),
        file,
    );
    const modules = parseWgslStages(text);
    const vertex = modules.find(
        (module) => module.entryPoint.stage === "vertex",
    );
    const fragment = modules.find(
        (module) => module.entryPoint.stage === "fragment",
    );
    if (
        modules.length !== 2 ||
        !vertex ||
        !fragment ||
        vertex.entryPoint.name !== "vsMain" ||
        fragment.entryPoint.name !== "fsMain"
    ) {
        context.contractError(
            file,
            "Physics debug WGSL requires its declared vertex and fragment entry points.",
        );
    }
    const expectedBindings = [
        {
            name: "scene",
            type: "SceneUniforms",
            group: 0,
            binding: 0,
            addressSpace: "uniform",
        },
        {
            name: "mesh",
            type: "MeshUniforms",
            group: 1,
            binding: 0,
            addressSpace: "uniform",
        },
        {
            name: "mat",
            type: "MaterialUniforms",
            group: 1,
            binding: 1,
            addressSpace: "uniform",
        },
    ];
    const expectedStructs = [
        {
            name: "SceneUniforms",
            members: [{ name: "viewProjection", type: "mat4x4<f32>" }],
        },
        {
            name: "MeshUniforms",
            members: [{ name: "world", type: "mat4x4<f32>" }],
        },
        {
            name: "MaterialUniforms",
            members: [{ name: "color", type: "vec4<f32>" }],
        },
    ];
    if (
        JSON.stringify(vertex.bindings) !== JSON.stringify(expectedBindings) ||
        JSON.stringify(
            vertex.structs.filter((structure) =>
                expectedBindings.some(
                    (binding) => binding.type === structure.name,
                ),
            ),
        ) !== JSON.stringify(expectedStructs) ||
        JSON.stringify(vertex.entryPoint.parameters) !==
            JSON.stringify([
                {
                    name: "position",
                    type: "vec3<f32>",
                    attribute: { kind: "location", value: 0 },
                },
            ]) ||
        fragment.entryPoint.parameters.length !== 0
    ) {
        context.contractError(
            file,
            "Physics debug WGSL buffer or vertex interface changed.",
        );
    }
    const replacements: Record<string, string[]> = {
        "scene.viewProjection": ["shaderSystem", "viewProjection"],
        "mesh.world": ["shaderSystem", "world"],
        "mat.color": ["shaderUniforms", "color"],
        position: ["input", "position"],
    };
    const project = (module: ShaderModule): string =>
        emitWgslModule({
            structs: module.structs.filter(
                (structure) =>
                    !expectedBindings.some(
                        (binding) => binding.type === structure.name,
                    ),
            ),
            entryPoint: {
                ...module.entryPoint,
                name:
                    module.entryPoint.stage === "vertex"
                        ? "mainVertex"
                        : "mainFragment",
                parameters:
                    module.entryPoint.stage === "vertex"
                        ? [{ name: "input", type: "VertexInput" }]
                        : [],
                statements: mapShaderStatements(
                    module.entryPoint.statements,
                    (expression) => {
                        if (expression.kind !== "path") return expression;
                        return replacements[expression.parts.join(".")]
                            ? {
                                  kind: "path",
                                  parts: replacements[
                                      expression.parts.join(".")
                                  ]!,
                              }
                            : expression;
                    },
                ),
            },
        });
    return {
        name: `physics-debug-lines-${color.join("-")}`,
        vertexSource: project(vertex),
        fragmentSource: project(fragment),
        attributes: ["position"],
        uniforms: ["viewProjection", "world", "color:vec4<f32>"],
        uniformDefaults: [{ name: "color", values: [...color] }],
        samplers: [],
        samplerDeclarations: [],
        storageBuffers: [],
        defines: [],
        needAlphaBlending: false,
        blendMode: "alpha",
        needAlphaTesting: false,
        backFaceCulling: false,
        depthWrite: false,
        depthCompare: "always",
        topology: "line-list",
    };
}
