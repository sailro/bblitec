/**
 * Extracts pinned WGSL modules for depth-pyramid reduction, cube-texture
 * GGX prefiltering, screen-space reflections (trace, roughness resolve/filter,
 * reduced-resolution upsample, PBR composite), and tent mipmap generation
 * directly from Babylon Lite's packaged modules under the active build
 * conditions (`#coordinate-system` -> `_rightHanded`).
 */
import {
    importPinnedModuleWithExports,
    pinnedModuleUrl,
} from "./pinned-shader-composer.js";
import { refuseGeneration } from "./generation-refusal.js";
import {
    expressionSome,
    forEachShaderStatement,
    isShaderPath,
    mapShaderStatements,
    reflectWgslBindings,
    reflectWgslModule,
    reflectWgslStruct,
    statementExpressions,
    wgslEntryPoints,
} from "./shader-ir.js";
import { emitWgslStatements } from "./shader-wgsl-emitter.js";
import { applyTextEdits } from "./text-edits.js";

export interface PinnedDepthPyramidShaders {
    readonly copy: string;
    readonly reduceMin: string;
    readonly reduceMax: string;
    readonly reduceNfDepth: string;
    readonly reduceNf: string;
}

export interface PinnedSsrShaders {
    readonly trace: string;
    readonly filter: string;
    readonly upsample: string;
    readonly composite: string;
    readonly tentMipmap: string;
}

export async function composeDepthPyramidShaders(): Promise<PinnedDepthPyramidShaders> {
    const mod = await importPinnedModuleWithExports<{
        COPY_SHADER: string;
        reduceShader(op: string, depthSource?: boolean): string;
    }>("frame-graph/depth-pyramid.js", ["COPY_SHADER", "reduceShader"]);
    return {
        copy: mod.COPY_SHADER,
        reduceMin: mod.reduceShader("min", false),
        reduceMax: mod.reduceShader("max", false),
        reduceNfDepth: mod.reduceShader("nf", true),
        reduceNf: mod.reduceShader("nf", false),
    };
}

export interface PinnedPrefilterCubeShaders {
    readonly array: string;
    readonly face: string;
}

/**
 * The prefilter kernel over one face of the cube. SDL_GPU binds one layer of
 * a storage texture, so the face the pin takes from its third dispatch
 * dimension comes from the parameter block.
 */
function projectPrefilterCubeToSingleFace(wgsl: string): string {
    const refuse = (what: string): never =>
        refuseGeneration(
            "texture/prefilter-cube-texture.js",
            `Pinned PREFILTER_WGSL no longer ${what}.`,
        );
    const [entry, ...others] = wgslEntryPoints(
        reflectWgslModule(wgsl),
        "compute",
    );
    const invocation = entry?.parameters[0];
    const bindings = reflectWgslBindings(wgsl);
    const target = bindings.find(
        ({ type }) =>
            type?.text === "texture_storage_2d_array<rgba16float,write>",
    );
    const parameters = bindings.find(
        ({ addressSpace }) => addressSpace === "uniform",
    );
    const block =
        parameters?.type && reflectWgslStruct(wgsl, parameters.type.text);
    if (
        !entry ||
        others.length > 0 ||
        entry.parameters.length !== 1 ||
        invocation?.attributes[0]?.name !== "builtin" ||
        !target?.type ||
        !parameters ||
        !block
    )
        return refuse(
            "is one compute entry over a cube storage texture and a parameter block",
        );
    const face = [invocation.name, "z"];
    let bounds = 0,
        directions = 0,
        stores = 0;
    const statements = mapShaderStatements(entry.statements, (expression) => {
        if (
            expression.kind === "binary" &&
            expression.operator === ">=" &&
            isShaderPath(expression.left, ...face)
        ) {
            ++bounds;
            return {
                ...expression,
                right: { kind: "number", value: "1u" },
            };
        }
        if (expression.kind !== "call") return expression;
        if (
            expression.name === "faceDirection" &&
            expression.arguments[0] &&
            isShaderPath(expression.arguments[0], ...face)
        ) {
            ++directions;
            return {
                ...expression,
                arguments: [
                    {
                        kind: "call",
                        name: "u32",
                        arguments: [
                            { kind: "path", parts: [parameters.name, "face"] },
                        ],
                    },
                    ...expression.arguments.slice(1),
                ],
            };
        }
        if (
            expression.name === "textureStore" &&
            expression.arguments.length === 4 &&
            isShaderPath(expression.arguments[0]!, target.name)
        ) {
            ++stores;
            return {
                ...expression,
                arguments: expression.arguments.filter(
                    (_, index) => index !== 2,
                ),
            };
        }
        return expression;
    });
    let faceReads = 0;
    forEachShaderStatement(statements, (statement) => {
        for (const expression of statementExpressions(statement))
            expressionSome(expression, (node) => {
                if (isShaderPath(node, ...face)) ++faceReads;
                return false;
            });
    });
    if (bounds !== 1 || directions !== 1 || stores === 0 || faceReads !== 1)
        return refuse(
            "reads its face in one bound, one direction and its stores alone",
        );
    return applyTextEdits(wgsl, [
        { ...entry.body, text: `\n${emitWgslStatements(statements)}\n` },
        {
            start: target.head.end,
            end: target.end,
            text: "texture_storage_2d<rgba16float,write>;",
        },
        // Two lanes, so the block stays a multiple of 16 bytes.
        {
            start: block.start,
            end: block.end,
            text: `struct ${block.name}{${block.members
                .map(({ name, type }) => `${name}:${type.source},`)
                .join("")}face:f32,pad0:f32}`,
        },
    ]);
}

export async function composePrefilterCubeShader(): Promise<PinnedPrefilterCubeShaders> {
    const mod = await importPinnedModuleWithExports<{
        PREFILTER_WGSL: string;
    }>("texture/prefilter-cube-texture.js", ["PREFILTER_WGSL"]);
    return {
        array: mod.PREFILTER_WGSL,
        face: projectPrefilterCubeToSingleFace(mod.PREFILTER_WGSL),
    };
}

export async function composeSsrShaders(): Promise<PinnedSsrShaders> {
    const wgslUrl = pinnedModuleUrl(
        "post-process/screen-space-reflection-wgsl.js",
    );
    const [wgslMod, upsampleMod, compositeMod, tentMod] = await Promise.all([
        importPinnedModuleWithExports<{
            screenSpaceReflectionWGSL(): string;
            screenSpaceReflectionFilterWGSL(): string;
        }>("post-process/screen-space-reflection-wgsl.js", []),
        importPinnedModuleWithExports<{
            screenSpaceReflectionUpsampleWGSL(): string;
        }>(
            "post-process/screen-space-reflections-reduced-resolution.js",
            [],
            new Map([["./screen-space-reflection-wgsl.js", wgslUrl]]),
        ),
        importPinnedModuleWithExports<{
            screenSpaceReflectionCompositeWGSL(): string;
        }>("post-process/screen-space-reflection-composite.js", [
            "screenSpaceReflectionCompositeWGSL",
        ]),
        importPinnedModuleWithExports<{
            TENT_SHADER: string;
        }>("texture/tent-mipmaps.js", ["TENT_SHADER"]),
    ]);
    return {
        trace: wgslMod.screenSpaceReflectionWGSL(),
        filter: wgslMod.screenSpaceReflectionFilterWGSL(),
        upsample: upsampleMod.screenSpaceReflectionUpsampleWGSL(),
        composite: compositeMod.screenSpaceReflectionCompositeWGSL(),
        tentMipmap: tentMod.TENT_SHADER,
    };
}
