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

export interface PinnedThinInstanceCullShaders {
    readonly noColor: string;
    readonly color: string;
}

export async function composeThinInstanceCullShaders(): Promise<PinnedThinInstanceCullShaders> {
    const mod = await importPinnedModuleWithExports<{
        CULL_WGSL_NO_COLOR: string;
        CULL_WGSL_COLOR: string;
    }>("mesh/thin-instance-gpu-culling.js", [
        "CULL_WGSL_NO_COLOR",
        "CULL_WGSL_COLOR",
    ]);
    return {
        noColor: mod.CULL_WGSL_NO_COLOR,
        color: mod.CULL_WGSL_COLOR,
    };
}

function projectPrefilterCubeToSingleFace(wgsl: string): string {
    const replacements: readonly [string, string][] = [
        [
            "struct Params{size:f32,sourceSize:f32,sourceLods:f32,alpha:f32,gamma:f32,samples:f32}",
            "struct Params{size:f32,sourceSize:f32,sourceLods:f32,alpha:f32,gamma:f32,samples:f32,face:f32,pad0:f32}",
        ],
        [
            "var prefiltered:texture_storage_2d_array<rgba16float,write>;",
            "var prefiltered:texture_storage_2d<rgba16float,write>;",
        ],
        ["||id.z>=6u", "||id.z>=1u"],
        ["faceDirection(id.z,", "faceDirection(u32(params.face),"],
        [
            "textureStore(prefiltered,vec2i(id.xy),i32(id.z),",
            "textureStore(prefiltered,vec2i(id.xy),",
        ],
    ];
    let projected = wgsl;
    for (const [from, to] of replacements) {
        if (!projected.includes(from)) {
            throw new Error(
                `Pinned PREFILTER_WGSL no longer contains expected snippet: ${from}`,
            );
        }
        projected = projected.replaceAll(from, to);
    }
    return projected;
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
