import type {
    CompiledBlendState,
    CompiledShaderSampler,
    CompiledShaderStorageBuffer,
} from "./compiler/types.js";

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

/** Float components of an admitted custom uniform; unknown types have no layout. */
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

/** Declaration-order offsets shared by compiled setters and reflected gathers. */
export function shaderUniformValueLayout(
    uniforms: string[],
): Map<string, { offset: number; count: number }> {
    const layout = new Map<string, { offset: number; count: number }>();
    let offset = 0;
    for (const signature of uniforms) {
        const separator = signature.indexOf(":");
        if (separator < 1) continue;
        const name = signature.slice(0, separator);
        const type = signature.slice(separator + 1);
        const count = typeComponents(type);
        if (count === 0) continue;
        layout.set(name, { offset, count });
        offset += count;
    }
    return layout;
}

/**
 * The companion identifier the pin's own prelude writes beside a sampler's
 * texture (`buildShaderPrelude`). Owned once, because the compiler
 * validates against it, the IR tests for it, and both emitters declare it.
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

const systemUniformTypes: Record<string, string | undefined> = {
    alphaCutoff: "f32",
    cameraPosition: "vec3<f32>",
    projection: "mat4x4<f32>",
    screenSize: "vec2<f32>",
    view: "mat4x4<f32>",
    viewProjection: "mat4x4<f32>",
    world: "mat4x4<f32>",
    worldView: "mat4x4<f32>",
    worldViewProjection: "mat4x4<f32>",
};

const attributeTypes: Record<string, string | undefined> = {
    color: "vec4<f32>",
    joints: "vec4<u32>",
    joints1: "vec4<u32>",
    normal: "vec3<f32>",
    position: "vec3<f32>",
    tangent: "vec4<f32>",
    uv: "vec2<f32>",
    uv2: "vec2<f32>",
    weights: "vec4<f32>",
    weights1: "vec4<f32>",
};

function uniformField(signature: string): {
    name: string;
    type: string;
    system: boolean;
} {
    const systemType = systemUniformTypes[signature];
    if (systemType) {
        return { name: signature, type: systemType, system: true };
    }
    const separator = signature.indexOf(":");
    if (separator < 1)
        throw new Error(`Invalid custom shader uniform '${signature}'.`);
    return {
        name: signature.slice(0, separator),
        type: signature.slice(separator + 1),
        system: false,
    };
}

/** Public uniform slots include system declarations even though their stored values are not camera caches. */
export function shaderUniformSlots(uniforms: string[]): Array<{
    name: string;
    type: string;
    count: number;
    offset?: number;
}> {
    const layout = shaderUniformValueLayout(uniforms);
    return uniforms.map((signature) => {
        const field = uniformField(signature);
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
        declarations: CompiledShaderSampler[];
        /**
         * Native SDL binds an external texture's baked video frame as a plain
         * `texture_2d<f32>` instead of `texture_external`.
         */
        externalAs2d?: boolean;
    };
    storageBuffers?: {
        group: number;
        firstBinding: number;
        buffers: CompiledShaderStorageBuffer[];
    };
    /** Place storage declarations before texture/sampler pairs. */
    storageBeforeSamplers?: boolean;
    defineText?: string;
    vertexAttributes?: Array<{ name: string; location: number; type: string }>;
}

function wgslTextureType(
    decl: CompiledShaderSampler,
    externalAs2d: boolean,
): string {
    if (decl.external && !externalAs2d) {
        return "texture_external";
    }
    const depth = decl.comparison || decl.sampleType === "depth";
    if (depth) {
        return decl.viewDimension === "2d-array"
            ? "texture_depth_2d_array"
            : "texture_depth_2d";
    }
    return decl.viewDimension === "2d-array"
        ? "texture_2d_array<f32>"
        : "texture_2d<f32>";
}

/**
 * Shared WGSL prelude emitter for both the standalone evidence copy
 * (`composeStandaloneWgsl`) and the native SDL specialization
 * (`emitNativeWgslProgram`). Both differ only in binding groups/offsets,
 * external-texture specialization, and whether storage buffers precede
 * samplers; struct formatting, texture/sampler types, defines, and
 * `VertexInput` stay owned in one place.
 */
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
                      const textureType = wgslTextureType(
                          decl,
                          spec.samplers!.externalAs2d === true,
                      );
                      const samplerType = decl.comparison
                          ? "sampler_comparison"
                          : "sampler";
                      return [
                          `@group(${spec.samplers!.group}) @binding(${base}) var ${decl.name}: ${textureType};`,
                          `@group(${spec.samplers!.group}) @binding(${base + 1}) var ${shaderSamplerName(decl.name)}: ${samplerType};`,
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
    const resourceSections = spec.storageBeforeSamplers
        ? [storageSection, samplerSection]
        : [samplerSection, storageSection];
    for (const section of resourceSections) {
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

export function composeStandaloneWgsl(
    program: ShaderMaterialProgramSource,
    sceneUniformsWgsl: string,
    stage: "vertex" | "fragment",
    /**
     * The `const` lines the pin's own prelude writes for this program's
     * defines, read from `buildShaderPrelude` by
     * `pinnedShaderDefineText`. Passed in because that read needs the
     * lowering context, and both this composer and the native emitter
     * splice the same block.
     */
    defineText = "",
): string {
    const uniforms = program.uniforms.map(uniformField);
    const system = uniforms.filter(({ system: isSystem }) => isSystem);
    const custom = uniforms.filter(({ system: isSystem }) => !isSystem);
    const uniformBlocks: ShaderWgslPreludeSpec["uniformBlocks"] = [
        {
            structName: "ShaderSystemUniforms",
            varName: "shaderSystem",
            group: 1,
            binding: 0,
            fields:
                system.length > 0
                    ? system
                    : [{ name: "_pad", type: "vec4<f32>" }],
        },
        ...(custom.length > 0
            ? [
                  {
                      structName: "ShaderUniforms",
                      varName: "shaderUniforms",
                      group: 1,
                      binding: 1,
                      fields: custom,
                  },
              ]
            : []),
    ];
    // The pin's own prelude places each sampler pair in group 1 after the
    // custom UBO, at consecutive bindings; SDL specialization re-homes them
    // (see `emitNativeWgslProgram`), so only this evidence copy keeps the
    // pin's addresses.
    const firstSamplerBinding = custom.length > 0 ? 2 : 1;
    const samplerDeclarations = shaderSamplerDeclarations(program);
    const vertexAttributes = program.attributes.map((name, location) => {
        const type = attributeTypes[name];
        if (!type)
            throw new Error(`Unsupported custom shader attribute '${name}'.`);
        return { name, location, type };
    });
    const source =
        stage === "vertex" ? program.vertexSource : program.fragmentSource;
    const prelude = emitShaderWgslPrelude({
        uniformBlocks,
        samplers: {
            group: 1,
            firstBinding: firstSamplerBinding,
            declarations: samplerDeclarations,
        },
        storageBuffers: {
            group: 1,
            firstBinding: firstSamplerBinding + samplerDeclarations.length * 2,
            buffers: program.storageBuffers ?? [],
        },
        defineText,
        vertexAttributes,
    });
    return [sceneUniformsWgsl, ...prelude, source.trim(), ""].join("\n");
}
