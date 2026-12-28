// Shader-material descriptors retain stable creation-order IDs and declared
// resource slots. Scene-local stages lower through typed Shader IR after their
// reached draws establish the mesh layout; unused descriptors need no stages.
import type { LoweringServices } from "./lowering-services.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import ts from "typescript";
import { cppIdentifierPattern } from "../cpp-literals.js";
import { sharedPinnedContext } from "../lowering/context.js";
import { depthCompareByPin } from "../lowering/pinned-depth-state.js";
import { type TableOption } from "./table-options.js";
import {
    isShaderSystemMatrix,
    lowerWgslShaderProgram,
    shaderSystemMatrices,
    shaderSystemUniformType,
} from "../shader-ir.js";
import {
    shaderSamplerDeclarations,
    shaderSamplerName,
    shaderUniformValueLayout,
    typeComponents,
} from "../shader-material-programs.js";
import {
    type StaticBooleanContext,
    type ObjectValidationContext,
} from "./option-helpers.js";
import type {
    CompiledShaderDefine,
    CompiledShaderProgram,
    CompiledShaderSampler,
    CompiledShaderStorageBuffer,
    SceneMeshManifest,
} from "./types.js";

/** A shader material's depth comparison, which its pipeline reads at generation. */
export const shaderDepthCompare: TableOption = {
    table: depthCompareByPin,
    refusal: (compare) => `Unsupported shader depthCompare '${compare}'.`,
    name: "shader depthCompare",
    label: "depth_compare",
};

/**
 * What `createShaderMaterial` accepts as a WGSL identifier
 * (`assertIdentifier` in `src/material/shader/shader-material.ts`). It is
 * the rule behind both the sampler and the define refusal, so it is stated
 * once. WGSL identifiers share the C++ spelling, so the pattern itself
 * is the shared export.
 */
const WGSL_IDENTIFIER = cppIdentifierPattern;

/** Per-stage resource limits for native shader materials. */
const MAX_SHADER_SAMPLERS = 16;
const MAX_SHADER_STORAGE_BUFFERS = 8;

export interface ShaderMaterialContext
    extends
        ObjectValidationContext,
        StaticBooleanContext,
        Pick<
            LoweringServices,
            | "checker"
            | "sceneManifest"
            | "objectProperty"
            | "compileValue"
            | "compileStaticString"
            | "symbols"
            | "emit"
            | "program"
            | "evaluationOrder"
            | "unwrap"
            | "fail"
        > {}

/** Constructor checks apply even when no draw compiles the material's stages. */
export function validateShaderAttributes(
    attributes: readonly string[],
    fail: (message: string) => never,
): void {
    const pinned = sharedPinnedContext();
    const file = pinned.sourceFile("src/material/shader/shader-vb-support.ts");
    const table = pinned.moduleScopeConstant(file, "attributes");
    if (!table || !ts.isObjectLiteralExpression(table)) {
        return pinned.contractError(
            file,
            "Expected the shader attribute descriptor table.",
        );
    }
    const supported = new Set<string>();
    for (const property of table.properties) {
        if (!ts.isPropertyAssignment(property)) {
            return pinned.contractError(
                property,
                "Expected a shader attribute descriptor.",
            );
        }
        const name = pinned.propertyName(property.name);
        if (name === undefined) {
            return pinned.contractError(
                property,
                "Expected a named shader attribute.",
            );
        }
        if (name !== "__proto__") supported.add(name);
    }
    const seen = new Set<string>();
    for (const attribute of attributes) {
        if (!supported.has(attribute))
            fail(`Unsupported shader attribute '${attribute}'.`);
        if (seen.has(attribute))
            fail(`Duplicate shader attribute '${attribute}'.`);
        seen.add(attribute);
    }
    if (!seen.has("position"))
        fail("Shader attributes must include 'position'.");
}

/** A sampler declaration's `sampleType`, one the reached shader pipelines bind. */
export function shaderSamplerSampleType(
    candidate: string,
    fail: (message: string) => never,
): CompiledShaderSampler["sampleType"] {
    if (
        candidate !== "float" &&
        candidate !== "unfilterable-float" &&
        candidate !== "depth"
    )
        fail(`Unsupported shader sampler sampleType '${candidate}'.`);
    return candidate;
}

/** A sampler declaration's `viewDimension`, one the reached shader pipelines bind. */
export function shaderSamplerViewDimension(
    candidate: string,
    fail: (message: string) => never,
): CompiledShaderSampler["viewDimension"] {
    if (candidate !== "2d" && candidate !== "2d-array")
        fail(`Unsupported shader sampler viewDimension '${candidate}'.`);
    return candidate;
}

/** The sampler count a reached shader material declares, at most `MAX_SHADER_SAMPLERS`. */
export function checkShaderSamplerCount(
    count: number,
    fail: (message: string) => never,
): void {
    if (count > MAX_SHADER_SAMPLERS)
        fail(
            `Reached shader materials declare at most ${MAX_SHADER_SAMPLERS} samplers; this one declares ${count}.`,
        );
}

/**
 * Each external texture binds a texture/sampler pair after the samplers',
 * in the same slots: the pairs together stay within the sampler limit.
 */
export function checkShaderExternalTextureCount(
    samplers: number,
    externalTextures: number,
    fail: (message: string) => never,
): void {
    if (samplers + externalTextures > MAX_SHADER_SAMPLERS)
        fail(
            `Reached shader materials bind at most ${MAX_SHADER_SAMPLERS} sampler and external-texture pairs; this one binds ${samplers + externalTextures}.`,
        );
}

/**
 * A sampler's or an external texture's name and the `<name>Sampler`
 * companion the pin's prelude declares beside it, each a WGSL identifier
 * unique against the generated names.
 */
export function reserveSamplerPair(
    kind: "sampler" | "external texture",
    name: string,
    used: Set<string>,
    fail: (message: string) => never,
): void {
    if (!WGSL_IDENTIFIER.test(name))
        fail(
            `Shader material ${kind} '${name}' is not a valid WGSL identifier.`,
        );
    for (const generated of [name, shaderSamplerName(name)]) {
        if (used.has(generated))
            fail(
                `Shader material ${kind} '${name}' collides with another generated identifier.`,
            );
        used.add(generated);
    }
}

/**
 * A storage-buffer declaration of a shader material, `{ name, type }`:
 * its name a WGSL identifier no other generated one takes (`used`, which
 * it joins), its type a reached layout.
 */
export function shaderStorageBufferDeclaration(
    name: string,
    type: string,
    used: Set<string>,
    failName: (message: string) => never,
    failType: (message: string) => never,
): CompiledShaderStorageBuffer {
    if (!WGSL_IDENTIFIER.test(name))
        failName(
            `Shader material storage buffer '${name}' is not a valid WGSL identifier.`,
        );
    if (used.has(name))
        failName(
            `Shader material storage buffer '${name}' collides with another generated identifier.`,
        );
    // This is the host-shareable read-only shape reached by the
    // racer. Other WGSL storage element layouts require their own
    // minimum-size/alignment validation before they may be bound.
    if (type !== "array<vec4<f32>>" && type !== "array<mat4x4<f32>>")
        failType(
            `Reached shader storage buffers support types 'array<vec4<f32>>' and 'array<mat4x4<f32>>', received '${type}'.`,
        );
    used.add(name);
    return { name, type };
}

/** A shader material's storage-buffer count, at most the reached one. */
export function checkShaderStorageBufferCount(
    count: number,
    fail: (message: string) => never,
): void {
    if (count > MAX_SHADER_STORAGE_BUFFERS)
        fail(
            `Reached shader materials declare at most ${MAX_SHADER_STORAGE_BUFFERS} storage buffers; this one declares ${count}.`,
        );
}

/** A define's name: a WGSL identifier, unique among the generated names. */
export function reserveShaderDefine(
    name: string,
    used: Set<string>,
    fail: (message: string) => never,
): void {
    if (!WGSL_IDENTIFIER.test(name))
        fail(
            `Shader material define '${name}' is not a valid WGSL identifier.`,
        );
    if (used.has(name))
        fail(
            `Shader material define '${name}' collides with another generated identifier.`,
        );
    used.add(name);
}

/**
 * The defines in the order src/material/shader/shader-material.ts sorts
 * the normalized set before storing it, which the prelude emits.
 */
export function sortShaderDefines(
    defines: CompiledShaderDefine[],
): CompiledShaderDefine[] {
    return defines.sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * A typed `uniforms` entry's signature, and the lane count a default
 * fills (0 without one). The pin's pipeline files a declaration under the
 * system uniforms by its name (`_isShaderSystemUniform`), so a system
 * matrix declared with its own type is that system uniform, as
 * `uniformDecls` spells the ones a material declared by name.
 */
export function typedShaderUniform(
    name: string,
    type: string,
    hasDefault: boolean,
    fail: (message: string) => never,
): { readonly signature: string; readonly components: number } {
    if (
        !hasDefault &&
        isShaderSystemMatrix(name) &&
        type === shaderSystemUniformType(name)
    )
        return { signature: name, components: 0 };
    const components = hasDefault ? typeComponents(type) : 0;
    if (hasDefault && components === 0)
        fail(`Shader uniform default '${name}' has an unsupported type.`);
    return { signature: `${name}:${type}`, components };
}

/** A scene-local program's options, as the engine reach reads them (`reachSceneShaderProgram`). */
export type SceneShaderProgramOptions = Omit<CompiledShaderProgram, "name">;

/**
 * A scene-local `createShaderMaterial` program: the entry file's own WGSL compiles through
 * the typed shader IR instead of matching a predeclared program. The pin's
 * `name` is optional and it carries the string onto the material without
 * reading it back -- nothing upstream composes from it. The identity is
 * this port's own, so a scene that names nothing takes the position the
 * reach order gives it, which is what a name generation cannot settle
 * already took. `site` is the options the program's derivations read.
 */
export function reachSceneShaderProgram(
    context: Pick<ShaderMaterialContext, "sceneManifest">,
    staticName: string | undefined,
    program: SceneShaderProgramOptions,
    site: ts.Node,
    fail: {
        readonly name: (message: string) => never;
        readonly uniforms: (message: string) => never;
    },
): { name: string; id: number } {
    const slug =
        staticName !== undefined
            ? staticName
                  .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
                  .replace(/[^A-Za-z0-9]+/g, "-")
                  .replace(/^-+|-+$/g, "")
                  .toLowerCase()
            : `scene-shader-${context.sceneManifest.reachedShaderPrograms.length}`;
    if (slug.length === 0)
        fail.name(
            "Scene-local shader material names must contain letters or digits.",
        );
    // The shared system table owns the supported names and their layouts.
    for (const signature of program.uniforms) {
        if (!signature.includes(":") && !isShaderSystemMatrix(signature))
            fail.uniforms(
                `Reached scene-local shader materials support the ${shaderSystemMatrices.join("/")} system uniforms, received '${signature}'.`,
            );
    }
    try {
        shaderUniformValueLayout(program.uniforms);
    } catch (error: unknown) {
        fail.uniforms(error instanceof Error ? error.message : String(error));
    }
    for (const entry of program.uniformDefaults) {
        const declared = program.uniforms.find((signature) =>
            signature.startsWith(`${entry.name}:`),
        );
        if (!declared)
            fail.uniforms(
                `Shader uniform default '${entry.name}' has no typed declaration.`,
            );
        const componentCount = typeComponents(
            declared.slice(declared.indexOf(":") + 1),
        );
        if (componentCount === 0)
            fail.uniforms(
                `Shader uniform default '${entry.name}' has an unsupported type.`,
            );
        if (entry.values.length !== componentCount)
            fail.uniforms(
                `Shader uniform default '${entry.name}' expects ${componentCount} component(s).`,
            );
    }
    const reached = reachShaderProgram(context, { name: slug, ...program });
    context.sceneManifest.recordShaderMaterialSource(reached.name, site);
    return reached;
}

/** A `depthBias` or `depthBiasSlopeScale` option's static number, which the pipeline reads at generation. */
export function shaderDepthBias(
    option: "depthBias" | "depthBiasSlopeScale",
    number: number | undefined,
    fail: (message: string) => never,
): number {
    if (
        number === undefined ||
        !Number.isFinite(number) ||
        (option === "depthBias"
            ? !Number.isInteger(number) ||
              number < -2147483648 ||
              number > 2147483647
            : !Number.isFinite(Math.fround(number)))
    )
        fail(
            `Shader ${option} requires a static ${option === "depthBias" ? "signed 32-bit integer" : "finite float32 number"}.`,
        );
    return number;
}

/**
 * Registers a reached shader program (predeclared or scene-local)
 * and returns its stable generated variant identity: the id indexes
 * the emitted variant table in reach order.
 */
function reachShaderProgram(
    context: Pick<ShaderMaterialContext, "sceneManifest">,
    program: CompiledShaderProgram,
): { name: string; id: number } {
    const identity = ({ name: _name, ...candidate }: CompiledShaderProgram) =>
        JSON.stringify(candidate);
    const programIdentity = identity(program);
    // Reject unrelated stages before serializing their WGSL. Draw and
    // instance flags can still change while the scene is being reached.
    const existing = context.sceneManifest.reachedShaderPrograms.findIndex(
        (candidate) =>
            candidate.vertexSource === program.vertexSource &&
            candidate.fragmentSource === program.fragmentSource &&
            identity(candidate) === programIdentity,
    );
    if (existing >= 0) {
        return {
            name: context.sceneManifest.reachedShaderPrograms[existing]!.name,
            id: existing,
        };
    }
    let name = program.name;
    let suffix = 1;
    while (
        context.sceneManifest.reachedShaderPrograms.some(
            (candidate) => candidate.name === name,
        )
    )
        name = `${program.name}-${suffix++}`;
    context.sceneManifest.reachedShaderPrograms.push(
        name === program.name ? program : { ...program, name },
    );
    return {
        name,
        id: context.sceneManifest.reachedShaderPrograms.length - 1,
    };
}

/**
 * Registers a program folded out of a pinned factory, composing it at most
 * once per variant name.
 *
 * Pinned factories have deterministic variant names. Memoizing those names
 * avoids repeating their AST composition before structural registration.
 */
export function reachFoldedShaderProgram(
    context: Pick<ShaderMaterialContext, "sceneManifest" | "fail">,
    node: ts.Node,
    name: string,
    family: string,
    compose: () => CompiledShaderProgram,
): { name: string; id: number } {
    const reached = context.sceneManifest.reachedShaderPrograms.findIndex(
        (candidate) => candidate.name === name,
    );
    if (reached >= 0) {
        return { name, id: reached };
    }
    const program = compose();
    try {
        lowerWgslShaderProgram(program);
    } catch (error: unknown) {
        context.fail(
            node,
            `The pinned ${family} material does not lower through the ` +
                `shader IR: ${
                    error instanceof Error ? error.message : String(error)
                }`,
        );
    }
    return reachShaderProgram(context, program);
}

/**
 * The slot a uniform name generation knows writes in a shader variant's
 * value layout: the pin looks the name up at run time; here the layout is settled at
 * generation, so the write lowers to an offset.
 */
export function shaderUniformSlot(
    sceneManifest: ShaderMaterialContext["sceneManifest"],
    variant: string,
    name: string,
    expectedCounts: readonly number[],
    site: ts.Node,
    fail: (message: string) => never,
): ShaderUniformSlot {
    const program = sceneManifest.reachedShaderProgram(variant, site);
    const entry = shaderUniformValueLayout(program.uniforms).get(name);
    if (!entry)
        fail(
            `Shader variant '${program.name}' declares no custom uniform '${name}'.`,
        );
    if (!expectedCounts.includes(entry.count))
        fail(
            `Shader uniform '${name}' has ${entry.count} component(s); this setter expects ${expectedCounts.join(" or ")}.`,
        );
    const signature = program.uniforms.find((uniform) =>
        uniform.startsWith(`${name}:`),
    );
    return {
        ...entry,
        name,
        type: signature ? signature.slice(name.length + 1) : "",
    };
}

/** A custom uniform's layout entry with the declaration the pin reports. */
export interface ShaderUniformSlot {
    readonly offset: number;
    readonly count: number;
    readonly name: string;
    readonly type: string;
}

/** The sampler slot `name` is in the program of a shader `variant` (`resolveShaderTextureSlot`). */
export function shaderTextureSlot(
    sceneManifest: Pick<SceneManifestRecorder, "reachedShaderProgram">,
    variant: string,
    name: string,
    site: ts.Node,
    fail: (message: string) => never,
): number {
    const program = sceneManifest.reachedShaderProgram(variant, site);
    const slot = program.samplers.indexOf(name);
    if (slot < 0)
        fail(`Shader variant '${program.name}' declares no sampler '${name}'.`);
    return slot;
}

/**
 * The slot of external texture `name` in shader variant `variant`: its
 * pair's position in the binding order (`shaderSamplerDeclarations`).
 */
export function shaderExternalTextureSlot(
    sceneManifest: Pick<SceneManifestRecorder, "reachedShaderProgram">,
    variant: string,
    name: string,
    site: ts.Node,
    fail: (message: string) => never,
): number {
    const program = sceneManifest.reachedShaderProgram(variant, site);
    const slot = shaderSamplerDeclarations(program).findIndex(
        (decl) => decl.external && decl.name === name,
    );
    if (slot < 0)
        fail(
            `Shader variant '${program.name}' declares no external texture '${name}'.`,
        );
    return slot;
}

/**
 * What a program's own vertex source reads of its draw's instances: their
 * matrices, their colours, or the pin's `getFinalColor`
 * (`enableShaderMaterialFinalColor`), which follows a pool's colours.
 */
function instanceReads({
    vertexSource,
}: Pick<CompiledShaderProgram, "vertexSource">): {
    readonly matrices: boolean;
    readonly colors: boolean;
    readonly finalColor: boolean;
} {
    return {
        matrices: /\.\s*world[0-3]\b/.test(vertexSource),
        colors: /\.\s*instanceColor\b/.test(vertexSource),
        finalColor: /\bgetFinalColor\s*\(/.test(vertexSource),
    };
}

/**
 * The instance lanes a program's own vertex source reads. The pin appends
 * `world0`..`world3` (and `instanceColor` with a colour pool) to the vertex
 * input only for a thin-instanced draw, so a source reading them compiles,
 * in the browser too, only for such a draw.
 */
export function sourceInstanceLanes(
    program: Pick<CompiledShaderProgram, "vertexSource">,
): { colors: boolean } | undefined {
    const { matrices, colors } = instanceReads(program);
    return matrices ? { colors } : undefined;
}

/**
 * Whether what a program draws depends on the instance lanes of its mesh.
 * Another draws any mesh: the lanes the pin appends go unread.
 */
function followsInstanceLanes(
    program: Pick<CompiledShaderProgram, "vertexSource">,
): boolean {
    return Object.values(instanceReads(program)).some(Boolean);
}

/** Whether a draw of a program asks its mesh, at run time, for the instance lanes it was compiled for. */
export function checksInstanceLayout(
    program: Pick<
        CompiledShaderProgram,
        "vertexSource" | "runtimeInstanceLayoutCheck"
    >,
): boolean {
    return (
        program.runtimeInstanceLayoutCheck === true &&
        followsInstanceLanes(program)
    );
}

/**
 * Whether a program can draw on a mesh's instance lanes: one whose source
 * reads them draws only where the mesh holds, or may acquire, the pool (and
 * its colours where it reads them); the pin's plain prelude declares neither.
 */
export function drawsOnInstanceLanes(
    program: Pick<CompiledShaderProgram, "vertexSource">,
    mesh: Pick<SceneMeshManifest, "thinInstances" | "thinInstanceColors">,
): boolean {
    const required = sourceInstanceLanes(program);
    return (
        !required ||
        (mesh.thinInstances !== undefined &&
            (!required.colors || mesh.thinInstanceColors === true))
    );
}

/**
 * Which scene-local shader programs draw instanced, and which of those also
 * bind the per-instance colour stream.
 *
 * The pin builds one pipeline per renderable and keys it `"" + +hasColor`,
 * where `hasColor` is `!!ti.colors && material._tic != 0`. This port bakes
 * one variant into the material record, which is why a material whose meshes
 * disagree on either axis refuses rather than picking a side: the pin would
 * compose two programs there. Shader source does not select the layout.
 */
export function shaderThinInstanceLanes(
    meshes: readonly SceneMeshManifest[],
    programs: readonly CompiledShaderProgram[],
    fail: (message: string) => never,
    unknownThinInstanceMesh = false,
): ReadonlyMap<string, boolean> {
    // The pin appends the colour lane for a coloured pool whether or not the
    // source reads it, but a lane the source never reads changes nothing it
    // draws (native draws accept the unused pool). `getFinalColor` is the
    // one reader that follows the pool.
    const sources = new Map(
        programs.map((program) => [
            program.name,
            {
                ...instanceReads(program),
                colorOption: program.thinInstanceColorOption,
            },
        ]),
    );
    const lanes = new Map<string, boolean>();
    const seen = new Map<string, SceneMeshManifest>();
    for (const mesh of meshes) {
        if (mesh.shaderVariant === undefined && !mesh.shaderVariants?.length)
            continue;
        const variants = new Set([
            ...(mesh.shaderVariant === undefined ? [] : [mesh.shaderVariant]),
            ...(mesh.shaderVariants ?? []),
        ]);
        for (const variant of variants) {
            const source = sources.get(variant);
            const colors =
                source !== undefined &&
                (source.finalColor
                    ? mesh.thinInstanceColors === true
                    : source.colors) &&
                source.colorOption !== false;
            // A program whose source reads the lanes draws only with them:
            // a mesh that may acquire its pool later draws it once it has,
            // and on one that never has a pool its stage cannot compile.
            if (source?.matrices) {
                if (
                    mesh.thinInstances === undefined &&
                    !unknownThinInstanceMesh
                )
                    fail(
                        `Shader material '${variant}' is drawn on meshes that ` +
                            "disagree about thin instances; its vertex source " +
                            "reads the instance lanes, which a plain draw does " +
                            "not declare.",
                    );
                const settled = lanes.get(variant);
                if (settled !== undefined && settled !== colors)
                    fail(
                        `Shader material '${variant}' is drawn on meshes that ` +
                            "disagree about thin-instance colours; the lanes are " +
                            "declared in the prelude the stage compiles against, " +
                            "so one baked variant cannot serve both.",
                    );
                lanes.set(variant, colors);
                continue;
            }
            if (mesh.thinInstances === "possible") {
                fail(
                    `Shader material '${variant}' is on a mesh that may acquire ` +
                        "thin instances from a frame callback; the instanced " +
                        "lanes are declared in the prelude the stage compiles " +
                        "against, so the form has to be settled before the draw " +
                        "exists.",
                );
            }
            const first = seen.get(variant);
            if (first === undefined) {
                seen.set(variant, mesh);
                if (mesh.thinInstances !== undefined) {
                    lanes.set(variant, colors);
                }
                continue;
            }
            // Every possible program must agree on the two instance lanes
            // across all meshes that can select that program.
            if (
                first.thinInstances !== mesh.thinInstances ||
                (mesh.thinInstances !== undefined &&
                    lanes.get(variant) !== colors)
            ) {
                fail(
                    `Shader material '${variant}' is drawn on meshes that ` +
                        "disagree about thin instances; the lanes are declared " +
                        "in the prelude the stage compiles against, so one " +
                        "baked variant cannot serve both.",
                );
            }
        }
    }
    return lanes;
}
