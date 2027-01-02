/**
 * The pin's own ShaderMaterial prelude, executed.
 *
 * `buildShaderPrelude` declares, ahead of both of the author's stages, the
 * uniform blocks, the texture/sampler pairs, the storage buffers, the
 * `defines` as module-scope constants, and `VertexInput`. The native stages
 * read those declarations (`shaderPrelude` in `shader-ir.ts`) and re-home
 * their groups, bindings and vertex locations.
 */
import type { CompiledShaderSampler } from "../compiler/types.js";
import type { ShaderMaterialProgramSource } from "../shader-material-programs.js";
import { shaderUniformDeclaration } from "../shader-material-programs.js";
import { pinnedModuleFunction } from "./pinned-shader-builders.js";

export const shaderPipelineModule = "src/material/shader/shader-pipeline.ts";
const externalTextureModule = "src/material/shader/shader-external-texture.ts";
const thinInstanceModule = "src/material/shader/shader-thin-instance.ts";

/** The pinned functions a prelude runs through. */
interface PinnedPreludeBuilders {
    readonly prelude: (...parameters: unknown[]) => unknown;
    readonly uboLayout: (...parameters: unknown[]) => unknown;
    readonly instanceInputs: (...parameters: unknown[]) => unknown;
}

let builders: PinnedPreludeBuilders | undefined;

function pinnedPreludeBuilders(): PinnedPreludeBuilders {
    if (builders) return builders;
    // The pin installs the external-texture half on the first external
    // binding; it adds nothing to a material without one.
    pinnedModuleFunction(
        shaderPipelineModule,
        "_installShaderExternalTexturePipelineResolver",
    )({
        layout: pinnedModuleFunction(
            externalTextureModule,
            "appendExternalTextureLayout",
        ),
        prelude: pinnedModuleFunction(
            externalTextureModule,
            "appendExternalTexturePrelude",
        ),
    });
    builders = {
        prelude: pinnedModuleFunction(
            shaderPipelineModule,
            "buildShaderPrelude",
        ),
        uboLayout: pinnedModuleFunction(
            "src/shader/ubo-layout.ts",
            "computeUboLayout",
        ),
        instanceInputs: pinnedModuleFunction(
            thinInstanceModule,
            "appendInstanceInputs",
        ),
    };
    return builders;
}

/**
 * The prelude text the pin compiles ahead of a program's two stages.
 * `samplers` are the program's normalized pairs (`shaderSamplerDeclarations`).
 */
export function pinnedShaderPreludeText(
    program: ShaderMaterialProgramSource,
    samplers: readonly CompiledShaderSampler[],
): string {
    const { prelude, uboLayout, instanceInputs } = pinnedPreludeBuilders();
    const uniforms = program.uniforms.map(shaderUniformDeclaration);
    // The two specs as `getOrCreateShaderPipelineBindings` fills them.
    const fields = (system: boolean) =>
        uniforms
            .filter((uniform) => uniform.system === system)
            .map(({ name, type }) => ({ _name: name, _type: type }));
    const systemFields = fields(true);
    const customFields = fields(false);
    const text = prelude(
        {
            samplerDecls: samplers.filter(({ external }) => !external),
            _externalTextureDecls: program.externalTextures ?? [],
            storageBufferDecls: program.storageBuffers ?? [],
            defines: program.defines ?? [],
            attributes: program.attributes,
        },
        uboLayout(
            systemFields.length > 0
                ? systemFields
                : [{ _name: "_pad", _type: "vec4<f32>" }],
        ),
        customFields.length > 0 ? uboLayout(customFields) : null,
        program.useThinInstances === true
            ? instanceInputs(
                  [],
                  program.attributes.length,
                  program.useThinInstanceColors === true,
              )
            : "",
    );
    if (typeof text !== "string")
        throw new Error(
            `Pinned buildShaderPrelude returned ${typeof text}, not shader text.`,
        );
    return text;
}
