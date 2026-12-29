import type {
    CompiledBlendState,
    CompiledShaderSampler,
    CompiledShaderStorageBuffer,
} from "./compiler/types.js";
import { pinnedModuleFunction } from "./lowering/pinned-shader-builders.js";

export interface ShaderMaterialProgramSource {
    name: string;
    vertexSource: string;
    fragmentSource: string;
    attributes: string[];
    uniforms: string[];
    /** Native uniform defaults applied at material creation. */
    uniformDefaults?: Array<{ name: string; values: number[] }>;
    /** Reached `samplers`, in declaration order — the binding order too. */
    samplers?: string[];
    samplerDeclarations?: CompiledShaderSampler[];
    /** Reached `externalTextures`, bound after the samplers. */
    externalTextures?: string[];
    storageBuffers?: CompiledShaderStorageBuffer[];
    /** Reached `defines`, already in the pin's sorted `ShaderDefine` order. */
    defines?: Array<{ name: string; value: boolean | number }>;
    needAlphaBlending: boolean;
    blendMode?: "alpha" | "additive";
    blend?: CompiledBlendState;
    needAlphaTesting: boolean;
    backFaceCulling: boolean;
    depthWrite: boolean;
    depthCompare?: string;
    /** Keep the fragment stage on a target without color attachments. */
    depthOnlyFragment?: boolean;
    depthBias?: number;
    depthBiasSlopeScale?: number;
    /**
     * The material binds the mesh's thin-instance matrices, so the pin's
     * own thin-instance module appends the
     * four matrix lanes to its `VertexInput`.
     */
    useThinInstances?: boolean;
    /** With them, the per-instance RGBA lane the same module appends. */
    useThinInstanceColors?: boolean;
}

/** Float components of a uniform type; 0 for one with no native value lanes. */
export function typeComponents(type: string): number {
    return type === "f32"
        ? 1
        : type === "vec2<f32>"
          ? 2
          : type === "vec3<f32>"
            ? 3
            : type === "vec4<f32>"
              ? 4
              : type === "mat4x4<f32>"
                ? 16
                : 0;
}

/** Declaration-order offsets of the custom uniforms, shared by compiled setters and reflected gathers. */
export function shaderUniformValueLayout(
    uniforms: string[],
): Map<string, { offset: number; count: number }> {
    const layout = new Map<string, { offset: number; count: number }>();
    let offset = 0;
    for (const signature of uniforms) {
        const { name, type, system } = shaderUniformDeclaration(signature);
        if (system) continue;
        const count = typeComponents(type);
        if (count === 0)
            throw new Error(
                `Shader uniform '${signature}' has a type with no native value lanes.`,
            );
        layout.set(name, { offset, count });
        offset += count;
    }
    return layout;
}

/**
 * The companion identifier the pin's own prelude writes beside a sampler's
 * texture (`buildShaderPrelude`). Owned once, because the compiler
 * validates against it and the IR tests for it.
 */
export function shaderSamplerName(name: string): string {
    return `${name}Sampler`;
}

/**
 * Normalize bare sampler names to the pin's default sampler shape, followed
 * by the external textures: the pin's prelude and layout append those pairs
 * after every sampler and before the storage buffers.
 */
export function shaderSamplerDeclarations(
    program: Pick<
        ShaderMaterialProgramSource,
        "samplers" | "samplerDeclarations" | "externalTextures"
    >,
): CompiledShaderSampler[] {
    const declaration = (name: string) => ({
        name,
        sampleType: "float" as const,
        viewDimension: "2d" as const,
        comparison: false,
    });
    return [
        ...(program.samplerDeclarations ??
            (program.samplers ?? []).map(declaration)),
        ...(program.externalTextures ?? []).map((name) => ({
            ...declaration(name),
            external: true as const,
        })),
    ];
}

let pinnedSystemUniforms:
    | {
          readonly isSystem: (name: string) => unknown;
          readonly type: (name: string) => unknown;
      }
    | undefined;

/** The WGSL type the pin gives a system uniform; undefined for any other name. */
export function pinnedSystemUniformType(name: string): string | undefined {
    pinnedSystemUniforms ??= {
        isSystem: pinnedModuleFunction(
            "src/material/shader/shader-system-dependencies.ts",
            "_isShaderSystemUniform",
        ),
        type: pinnedModuleFunction(
            "src/material/shader/shader-material.ts",
            "systemUniformType",
        ),
    };
    if (pinnedSystemUniforms.isSystem(name) !== true) return undefined;
    const type = pinnedSystemUniforms.type(name);
    if (typeof type !== "string")
        throw new Error(`The pin gives system uniform '${name}' no WGSL type.`);
    return type;
}

/**
 * One `uniforms` entry: a system uniform by its bare name, or a custom one as
 * `name:type`. The pin files a declaration under the system block by its name
 * whatever type it carries, so a typed one of a system name refuses.
 */
export function shaderUniformDeclaration(signature: string): {
    name: string;
    type: string;
    system: boolean;
} {
    const systemType = pinnedSystemUniformType(signature);
    if (systemType !== undefined)
        return { name: signature, type: systemType, system: true };
    const separator = signature.indexOf(":");
    if (separator < 1)
        throw new Error(`Invalid shader uniform '${signature}'.`);
    const name = signature.slice(0, separator);
    if (pinnedSystemUniformType(name) !== undefined)
        throw new Error(
            `Shader uniform '${signature}' declares the system uniform '${name}' with its own type or default.`,
        );
    return { name, type: signature.slice(separator + 1), system: false };
}

/** Public uniform slots include system declarations even though their stored values are not camera caches. */
export function shaderUniformSlots(
    uniforms: string[],
    layout = shaderUniformValueLayout(uniforms),
): Array<{
    name: string;
    type: string;
    count: number;
    offset?: number;
}> {
    return uniforms.map((signature) => {
        const field = shaderUniformDeclaration(signature);
        const count = typeComponents(field.type);
        if (count === 0)
            throw new Error(`Unsupported shader uniform slot '${signature}'.`);
        return {
            name: field.name,
            type: field.type,
            count,
            ...(field.system ? {} : { offset: layout.get(field.name)!.offset }),
        };
    });
}

/** The struct the prelude declares a vertex stage's attributes in. */
export const shaderVertexInputStruct = "VertexInput";

/** A texture and the sampler declared beside it (`shaderSamplerName`). */
export interface ShaderTextureBinding {
    name: string;
    textureType: string;
    samplerType: string;
}

export interface ShaderWgslPreludeSpec {
    uniformBlocks: Array<{
        structName: string;
        varName: string;
        group: number;
        binding: number;
        fields: Array<{ name: string; type: string }>;
    }>;
    samplers?: {
        group: number;
        firstBinding: number;
        declarations: readonly ShaderTextureBinding[];
    };
    storageBuffers?: {
        group: number;
        firstBinding: number;
        buffers: CompiledShaderStorageBuffer[];
    };
    defineText?: string;
    vertexAttributes?: Array<{ name: string; location: number; type: string }>;
}

/** The declarations a native stage opens with: storage buffers, then textures. */
export function emitShaderWgslPrelude(spec: ShaderWgslPreludeSpec): string[] {
    const sections: string[] = [];
    for (const block of spec.uniformBlocks) {
        const fields = block.fields
            .map(({ name, type }) => `    ${name}: ${type},`)
            .join("\n");
        sections.push(
            `struct ${block.structName} {\n${fields}\n}\n@group(${block.group}) @binding(${block.binding}) var<uniform> ${block.varName}: ${block.structName};`,
        );
    }
    const samplerSection =
        spec.samplers && spec.samplers.declarations.length > 0
            ? spec.samplers.declarations
                  .flatMap((decl, index) => {
                      const base = spec.samplers!.firstBinding + index * 2;
                      return [
                          `@group(${spec.samplers!.group}) @binding(${base}) var ${decl.name}: ${decl.textureType};`,
                          `@group(${spec.samplers!.group}) @binding(${base + 1}) var ${shaderSamplerName(decl.name)}: ${decl.samplerType};`,
                      ];
                  })
                  .join("\n")
            : undefined;
    const storageSection =
        spec.storageBuffers && spec.storageBuffers.buffers.length > 0
            ? spec.storageBuffers.buffers
                  .map(
                      ({ name, type }, index) =>
                          `@group(${spec.storageBuffers!.group}) @binding(${spec.storageBuffers!.firstBinding + index}) var<storage, read> ${name}: ${type};`,
                  )
                  .join("\n")
            : undefined;
    for (const section of [storageSection, samplerSection]) {
        if (section) sections.push(section);
    }
    if (spec.defineText && spec.defineText.length > 0) {
        sections.push(spec.defineText.trimEnd());
    }
    if (spec.vertexAttributes) {
        sections.push(
            [
                `struct ${shaderVertexInputStruct} {`,
                ...spec.vertexAttributes.map(
                    ({ name, location, type }) =>
                        `    @location(${location}) ${name}: ${type},`,
                ),
                "};",
            ].join("\n"),
        );
    }
    return sections;
}
