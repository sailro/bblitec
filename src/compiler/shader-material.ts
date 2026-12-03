// Shader-material descriptors retain stable creation-order IDs and declared
// resource slots. Scene-local stages lower through typed Shader IR after their
// reached draws establish the mesh layout; unused descriptors need no stages.
import { EmissionSet, EmissionMap } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import ts from "typescript";
import { cppIdentifierPattern } from "../cpp-literals.js";
import { sharedPinnedContext } from "../lowering/context.js";
import { depthCompareByPin } from "../lowering/pinned-depth-state.js";
import { staticTableOption, type TableOption } from "./table-options.js";
import { compileBlendState } from "./blend-state.js";
import {
    pinnedErrorCode,
    pinnedErrorMessageCpp,
} from "../lowering/pinned-error.js";
import {
    isShaderSystemMatrix,
    lowerWgslShaderProgram,
    shaderSystemMatrices,
} from "../shader-ir.js";
import {
    shaderSamplerDeclarations,
    shaderSamplerName,
    shaderUniformValueLayout,
    typeComponents,
} from "../shader-material-programs.js";
import {
    compileOptionalStaticBoolean,
    type StaticBooleanContext,
    validateObjectProperties,
    type ObjectValidationContext,
} from "./option-helpers.js";
import type {
    CompiledShaderDefine,
    CompiledShaderProgram,
    CompiledShaderSampler,
    CompiledShaderStorageBuffer,
    CompiledShaderUniformDefault,
    SceneMeshManifest,
    Value,
} from "./types.js";
import {
    isTypedArrayType,
    tupleComponents,
    type DataType,
} from "./data-types.js";
import { isJsonValue } from "./json-bridge.js";
import { presenceCpp } from "./types.js";
import { knownCondition } from "./values/model.js";
import {
    keepsShaderCreations,
    shaderOptionFacts,
    sourceTextFact,
    type RecordFacts,
    type ShaderCreationLedger,
} from "./shader-derivations.js";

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
            | "expectObjectLiteral"
            | "expectStaticArrayLiteral"
            | "staticListItems"
            | "resolveStaticLiteral"
            | "objectProperty"
            | "compileValue"
            | "compileNumber"
            | "compileStaticString"
            | "castNumber"
            | "compileShaderSource"
            | "compileStringLiteral"
            | "bindings"
            | "symbols"
            | "dataLowerer"
            | "emit"
            | "emitDiscardedValue"
            | "probeEmission"
            | "program"
            | "evaluationOrder"
            | "unwrap"
            | "fail"
        > {}

/** The pin defaults nullish declaration lists/maps before iterating them. */
function absentShaderOption(
    context: ShaderMaterialContext,
    expression: ts.Expression | undefined,
): boolean {
    if (!expression) return true;
    return context.probeEmission(
        () => {
            const resolved = context.unwrap(expression);
            if (context.symbols.isNullishLiteral(resolved)) return true;
            if (
                ts.isArrayLiteralExpression(resolved) ||
                ts.isObjectLiteralExpression(resolved)
            )
                return false;
            const value = context.compileValue(resolved);
            if (
                value.kind !== "json-null" &&
                knownCondition(presenceCpp(value)) !== false
            )
                return false;
            context.emitDiscardedValue(value);
            return true;
        },
        (absent) => absent,
    );
}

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

/** The variant a `createShaderMaterial` options object compiles to. */
export interface CompiledShaderMaterialOptions {
    name: string;
    id: number;
    /** `transmissive`: the renderable that triggers a transmission grab. */
    transmissive: boolean;
    dynamicUniforms?: Array<{
        offset: number;
        components: string[];
        /**
         * The components are the creation option's own numbers, which the
         * material keeps for its `uniformDecls`.
         */
        creation?: true;
    }>;
    /** The options as read, where a material may derive from them. */
    creation?: RecordFacts;
}

export function compileShaderMaterialOptions(
    context: ShaderMaterialContext,
    expression: ts.Expression,
): CompiledShaderMaterialOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "name",
            "vertexSource",
            "fragmentSource",
            "attributes",
            "uniforms",
            "samplers",
            "externalTextures",
            "storageBuffers",
            "defines",
            "needAlphaBlending",
            "blendMode",
            "blend",
            "needAlphaTesting",
            "backFaceCulling",
            "depthWrite",
            "depthCompare",
            "depthOnlyFragment",
            "depthBias",
            "depthBiasSlopeScale",
            "transmissive",
            "useThinInstanceColors",
        ],
        "Reached shader materials support source, attributes, uniforms, samplers, external textures, storage buffers, defines, alpha state and blend settings, culling, depthWrite, depthCompare, depthOnlyFragment, depthBias, depthBiasSlopeScale, transmissive and useThinInstanceColors only.",
    );

    const vertexExpression = context.objectProperty(object, "vertexSource");
    const fragmentExpression = context.objectProperty(object, "fragmentSource");
    const attributesExpression = context.objectProperty(object, "attributes");
    // The pin reads `options.uniforms ?? []`, so an absent list declares
    // none; a refusal about the list then points at the options object.
    const uniformsExpression = context.objectProperty(object, "uniforms");
    const uniformsNode = uniformsExpression ?? object;
    if (!vertexExpression || !fragmentExpression || !attributesExpression) {
        context.fail(
            object,
            "Shader material requires vertexSource, fragmentSource, and attributes.",
        );
    }

    const compiledVertex = context.compileShaderSource(
        vertexExpression,
        "vertex",
    );
    const compiledFragment = context.compileShaderSource(
        fragmentExpression,
        "fragment",
    );
    const vertexSource = compiledVertex.source;
    const fragmentSource = compiledFragment.source;
    if (!vertexSource || !fragmentSource) {
        context.fail(
            object,
            "Shader vertexSource and fragmentSource must be nonempty.",
        );
    }
    const attributes = compileStaticStringArray(context, attributesExpression);
    validateShaderAttributes(attributes, (message) =>
        context.fail(attributesExpression, message),
    );
    // Where generation keeps the creation's options, the material keeps
    // the numbers a run-time default holds, which `uniformDecls` copies.
    const keepsCreation = keepsShaderCreations(context);
    const {
        signatures: declaredUniforms,
        defaults: uniformDefaults,
        dynamicDefaults,
    } = uniformsExpression && !absentShaderOption(context, uniformsExpression)
        ? compileShaderUniformSignatures(
              context,
              uniformsExpression,
              keepsCreation ? "double" : "float",
          )
        : { signatures: [], defaults: [], dynamicDefaults: [] };
    const dynamicSourceUniforms = [
        ...compiledVertex.dynamicUniforms,
        ...compiledFragment.dynamicUniforms,
    ];
    const uniforms = [
        ...declaredUniforms,
        ...dynamicSourceUniforms.map(({ name, type }) => `${name}:${type}`),
    ];
    const dynamicInitializers = [
        ...dynamicSourceUniforms,
        ...dynamicDefaults.map((initializer) => ({
            ...initializer,
            ...(keepsCreation ? { creation: true as const } : {}),
        })),
    ];
    // `createShaderMaterial` asserts one namespace across the uniform,
    // sampler and define names it generates, so the set is built once here
    // and each normalizer adds its own to it.
    const generatedNames = new EmissionSet(
        uniforms.map((signature) => {
            const separator = signature.indexOf(":");
            return separator < 1 ? signature : signature.slice(0, separator);
        }),
    );
    const samplerDeclarations = compileShaderSamplers(
        context,
        context.objectProperty(object, "samplers"),
        generatedNames,
    );
    const samplers = samplerDeclarations.map(({ name }) => name);
    const externalTextures = compileShaderExternalTextures(
        context,
        context.objectProperty(object, "externalTextures"),
        generatedNames,
        samplers.length,
    );
    const storageBuffers = compileShaderStorageBuffers(
        context,
        context.objectProperty(object, "storageBuffers"),
        generatedNames,
    );
    const defines = compileShaderDefines(
        context,
        context.objectProperty(object, "defines"),
        generatedNames,
    );
    const blendExpression = context.objectProperty(object, "blend");
    const blend = blendExpression
        ? compileBlendState(context, blendExpression)
        : undefined;
    const needAlphaBlending = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "needAlphaBlending"),
        blend !== undefined,
    );
    const blendModeExpression = context.objectProperty(object, "blendMode");
    const blendMode = blendModeExpression
        ? context.compileStaticString(blendModeExpression)
        : "alpha";
    if (blendMode !== "alpha" && blendMode !== "additive") {
        context.fail(
            blendModeExpression ?? object,
            `Shader material blendMode must be 'alpha' or 'additive', received '${blendMode}'.`,
        );
    }
    const needAlphaTesting = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "needAlphaTesting"),
        false,
    );
    const backFaceCulling = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "backFaceCulling"),
        true,
    );
    const depthWrite = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "depthWrite"),
        !needAlphaBlending,
    );
    const depthOnlyFragmentExpression = context.objectProperty(
        object,
        "depthOnlyFragment",
    );
    const depthOnlyFragment = compileOptionalStaticBoolean(
        context,
        depthOnlyFragmentExpression,
        false,
        "Shader depthOnlyFragment",
    );
    const useThinInstanceColorsExpression = context.objectProperty(
        object,
        "useThinInstanceColors",
    );
    const thinInstanceColorOption = useThinInstanceColorsExpression
        ? compileOptionalStaticBoolean(
              context,
              useThinInstanceColorsExpression,
              false,
          )
        : undefined;
    const depthCompareExpression = context.objectProperty(
        object,
        "depthCompare",
    );
    const depthCompare = depthCompareExpression
        ? staticTableOption(context, shaderDepthCompare, depthCompareExpression)
        : undefined;
    const depthBiasOptions: {
        depthBias?: number;
        depthBiasSlopeScale?: number;
    } = {};
    for (const option of ["depthBias", "depthBiasSlopeScale"] as const) {
        const expression = context.objectProperty(object, option);
        if (!expression) continue;
        const value = context.compileValue(expression);
        depthBiasOptions[option] = shaderDepthBias(
            option,
            value.kind === "json-null" ? 0 : value.staticNumber,
            (message) => context.fail(expression, message),
        );
    }

    const nameExpression = context.objectProperty(object, "name");
    const staticName = nameExpression
        ? context.compileValue(nameExpression).staticString
        : undefined;
    const reached = reachSceneShaderProgram(
        context,
        staticName,
        {
            vertexSource,
            fragmentSource,
            attributes,
            uniforms,
            ...(dynamicSourceUniforms.length > 0
                ? { liftedUniforms: dynamicSourceUniforms.length }
                : {}),
            uniformDefaults,
            samplers,
            samplerDeclarations,
            ...(externalTextures.length > 0 ? { externalTextures } : {}),
            storageBuffers,
            defines,
            needAlphaBlending,
            blendMode,
            ...(blend ? { blend } : {}),
            needAlphaTesting,
            backFaceCulling,
            depthWrite,
            ...(depthCompare === undefined ? {} : { depthCompare }),
            ...(depthOnlyFragmentExpression ? { depthOnlyFragment } : {}),
            ...(thinInstanceColorOption === undefined
                ? {}
                : { thinInstanceColorOption }),
            ...depthBiasOptions,
        },
        object,
        {
            // An absent name has no node of its own, so the options object
            // is what a refusal about the name points at.
            name: (message) => context.fail(nameExpression ?? object, message),
            uniforms: (message) => context.fail(uniformsNode, message),
        },
    );
    const valueLayout = shaderUniformValueLayout(uniforms);
    const transmissive = compileOptionalStaticBoolean(
        context,
        context.objectProperty(object, "transmissive"),
        false,
    );
    const creation = keepsCreation
        ? shaderOptionFacts(context, object, {
              ...(staticName === undefined
                  ? {}
                  : { name: { json: staticName } }),
              vertexSource: sourceTextFact(compiledVertex),
              fragmentSource: sourceTextFact(compiledFragment),
              attributes: { json: attributes },
          })
        : undefined;
    return {
        ...reached,
        transmissive,
        ...(creation ? { creation } : {}),
        ...(dynamicInitializers.length > 0
            ? {
                  dynamicUniforms: dynamicInitializers.map((initializer) => ({
                      offset: valueLayout.get(initializer.name)!.offset,
                      components: initializer.components,
                      ...("creation" in initializer
                          ? { creation: initializer.creation }
                          : {}),
                  })),
              }
            : {}),
    };
}

/**
 * The `samplers` list, normalized the way `createShaderMaterial` normalizes
 * it: each name a WGSL identifier, unique against every other generated
 * name, together with the `<name>Sampler` companion the prelude writes
 * beside it (the pin reserves both).
 *
 * A bare string selects the pin's float/2d defaults. A `ShaderSamplerDecl`
 * carries the reached depth, 2d-array and comparison shapes explicitly so
 * reflection and both native backends see the same declaration.
 */
function compileShaderSamplers(
    context: ShaderMaterialContext,
    expression: ts.Expression | undefined,
    used: Set<string>,
): CompiledShaderSampler[] {
    if (!expression || absentShaderOption(context, expression)) {
        return [];
    }
    const samplers: CompiledShaderSampler[] = [];
    for (const item of context.staticListItems(expression)) {
        item.within(() => {
            const { node: element, text } = item;
            // A typed `ShaderSamplerDecl` names its own sample type, view
            // dimension and comparison mode. Everything else goes through the
            // same static-string resolution `attributes` and `uniforms` take, so
            // a module constant naming a sampler works in all three.
            const resolved =
                text === undefined
                    ? context.resolveStaticLiteral(element)
                    : element;
            let name: string;
            let sampleType: CompiledShaderSampler["sampleType"] = "float";
            let viewDimension: CompiledShaderSampler["viewDimension"] = "2d";
            let comparison = false;
            if (ts.isObjectLiteralExpression(resolved)) {
                validateObjectProperties(
                    context,
                    resolved,
                    ["name", "sampleType", "viewDimension", "comparison"],
                    "Shader sampler declaration",
                );
                const nameExpression = context.objectProperty(resolved, "name");
                if (!nameExpression) {
                    context.fail(
                        resolved,
                        "Shader sampler declaration requires a name.",
                    );
                }
                name = context.compileStaticString(nameExpression);
                const sampleTypeExpression = context.objectProperty(
                    resolved,
                    "sampleType",
                );
                if (sampleTypeExpression) {
                    sampleType = shaderSamplerSampleType(
                        context.compileStaticString(sampleTypeExpression),
                        (message) =>
                            context.fail(sampleTypeExpression, message),
                    );
                }
                const viewExpression = context.objectProperty(
                    resolved,
                    "viewDimension",
                );
                if (viewExpression) {
                    viewDimension = shaderSamplerViewDimension(
                        context.compileStaticString(viewExpression),
                        (message) => context.fail(viewExpression, message),
                    );
                }
                comparison = compileOptionalStaticBoolean(
                    context,
                    context.objectProperty(resolved, "comparison"),
                    false,
                );
                if (comparison && !sampleTypeExpression) {
                    sampleType = "depth";
                }
            } else {
                name = text ?? context.compileStaticString(element);
            }
            reserveSamplerPair("sampler", name, used, (message) =>
                context.fail(element, message),
            );
            samplers.push({ name, sampleType, viewDimension, comparison });
        });
    }
    checkShaderSamplerCount(samplers.length, (message) =>
        context.fail(expression, message),
    );
    return samplers;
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
 * The `externalTextures` list (`createExternalTextureSlots` in
 * shader-external-texture.ts): each name a WGSL identifier, unique together
 * with its `<name>Sampler` companion against every other generated name.
 * The pin asserts this when a binding API first reads the slots; a material
 * that declares one is bound before it draws, so generation asserts it here.
 */
function compileShaderExternalTextures(
    context: ShaderMaterialContext,
    expression: ts.Expression | undefined,
    used: Set<string>,
    samplers: number,
): string[] {
    if (!expression || absentShaderOption(context, expression)) return [];
    const names = context.staticListItems(expression).map((item) =>
        item.within(() => {
            const { node: element, text } = item;
            const name = text ?? context.compileStaticString(element);
            reserveSamplerPair("external texture", name, used, (message) =>
                context.fail(element, message),
            );
            return name;
        }),
    );
    checkShaderExternalTextureCount(samplers, names.length, (message) =>
        context.fail(expression, message),
    );
    return names;
}

/**
 * Each external texture binds a texture/sampler pair after the samplers',
 * in the same slots: the pairs together stay within the sampler limit. In
 * either pipeline.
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
 * A sampler-shaped name the pin's prelude declares beside its `<name>Sampler`
 * companion: a WGSL identifier, both names unique among the generated ones.
 */
/**
 * A sampler's or an external texture's name and its `<name>Sampler`
 * companion, each a WGSL identifier unique against the generated names.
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

function compileShaderStorageBuffers(
    context: ShaderMaterialContext,
    expression: ts.Expression | undefined,
    used: Set<string>,
): CompiledShaderStorageBuffer[] {
    if (!expression || absentShaderOption(context, expression)) return [];
    const buffers = context.staticListItems(expression).map((item) =>
        item.within((): CompiledShaderStorageBuffer => {
            const element = item.node;
            const resolved = context.resolveStaticLiteral(element);
            if (!ts.isObjectLiteralExpression(resolved)) {
                context.fail(
                    element,
                    "Shader storage-buffer declarations must be object literals.",
                );
            }
            validateObjectProperties(
                context,
                resolved,
                ["name", "type"],
                "Shader storage-buffer declaration",
            );
            const nameExpression = context.objectProperty(resolved, "name");
            const typeExpression = context.objectProperty(resolved, "type");
            if (!nameExpression || !typeExpression) {
                context.fail(
                    resolved,
                    "Shader storage-buffer declaration requires name and type.",
                );
            }
            return shaderStorageBufferDeclaration(
                context.compileStaticString(nameExpression),
                context.compileStaticString(typeExpression),
                used,
                (message) => context.fail(nameExpression, message),
                (message) => context.fail(typeExpression, message),
            );
        }),
    );
    checkShaderStorageBufferCount(buffers.length, (message) =>
        context.fail(expression, message),
    );
    return buffers;
}

/**
 * A storage-buffer declaration of a shader material, `{ name, type }`:
 * its name a WGSL identifier no other generated one takes (`used`, which
 * it joins), its type a reached layout. Both pipelines check it.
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

/** A shader material's storage-buffer count, at most the reached one. Both pipelines check it. */
export function checkShaderStorageBufferCount(
    count: number,
    fail: (message: string) => never,
): void {
    if (count > MAX_SHADER_STORAGE_BUFFERS)
        fail(
            `Reached shader materials declare at most ${MAX_SHADER_STORAGE_BUFFERS} storage buffers; this one declares ${count}.`,
        );
}

/**
 * The `defines` map, normalized the way `createShaderMaterial` normalizes
 * it: every entry validated as a WGSL identifier, unique against the names
 * the material already generates, and the set sorted by name so two scenes
 * declaring the same defines in different orders compose the same prelude.
 *
 * The value stays a boolean or a number here because that is what decides
 * the emitted `const`'s type and literal, and the pin's own prelude line
 * makes that decision (`pinnedShaderDefineText`).
 */
function compileShaderDefines(
    context: ShaderMaterialContext,
    expression: ts.Expression | undefined,
    used: Set<string>,
): CompiledShaderDefine[] {
    if (!expression || absentShaderOption(context, expression)) {
        return [];
    }
    const object = context.expectObjectLiteral(expression);
    const defines: CompiledShaderDefine[] = [];
    for (const property of object.properties) {
        if (!ts.isPropertyAssignment(property)) {
            context.fail(
                property,
                "Shader material defines must be plain name/value properties.",
            );
        }
        const name = context.propertyName(property.name);
        if (!name)
            context.fail(
                property,
                `Shader material define '${property.name.getText()}' is not a valid WGSL identifier.`,
            );
        const fail = (message: string) => context.fail(property, message);
        reserveShaderDefine(name, used, fail);
        const resolved = context.resolveStaticExpression(property.initializer);
        const value =
            resolved.kind === ts.SyntaxKind.TrueKeyword
                ? true
                : resolved.kind === ts.SyntaxKind.FalseKeyword
                  ? false
                  : expectStaticNumber(context, resolved);
        defines.push({ name, value });
    }
    return sortShaderDefines(defines);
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

function compileShaderUniformSignatures(
    context: ShaderMaterialContext,
    expression: ts.Expression,
    /** The C++ type run-time defaults' lanes compile to. */
    precision: "float" | "double",
): {
    signatures: string[];
    defaults: CompiledShaderUniformDefault[];
    dynamicDefaults: Array<{ name: string; components: string[] }>;
} {
    const defaults: CompiledShaderUniformDefault[] = [];
    const dynamicDefaults: Array<{
        name: string;
        components: string[];
    }> = [];
    const signatures = context.staticListItems(expression).map((item) =>
        item.within(() => {
            if (item.text !== undefined) return item.text;
            const resolved = context.resolveStaticLiteral(item.node);
            if (ts.isStringLiteralLike(resolved)) {
                return resolved.text;
            }
            if (!ts.isObjectLiteralExpression(resolved)) {
                context.fail(
                    resolved,
                    "Shader uniforms must be string or typed object literals.",
                );
            }
            for (const property of resolved.properties) {
                const propertyName =
                    ts.isPropertyAssignment(property) ||
                    ts.isShorthandPropertyAssignment(property)
                        ? context.propertyName(property.name)
                        : undefined;
                if (
                    !propertyName ||
                    !["name", "type", "defaultValue"].includes(propertyName)
                ) {
                    context.fail(
                        property,
                        "Typed shader uniforms support name, type, and defaultValue.",
                    );
                }
            }
            const name = context.objectProperty(resolved, "name");
            const type = context.objectProperty(resolved, "type");
            if (!name || !type) {
                context.fail(
                    resolved,
                    "Typed shader uniforms require name and type.",
                );
            }
            const uniformName = context.compileStaticString(name);
            const uniformType = context.compileStaticString(type);
            const defaultExpression = context.objectProperty(
                resolved,
                "defaultValue",
            );
            const { signature, components: componentCount } =
                typedShaderUniform(
                    uniformName,
                    uniformType,
                    defaultExpression !== undefined,
                    (message) => context.fail(type, message),
                );
            if (defaultExpression) {
                const resolvedDefault =
                    context.resolveStaticExpression(defaultExpression);
                const candidates = ts.isArrayLiteralExpression(resolvedDefault)
                    ? [...resolvedDefault.elements]
                    : [resolvedDefault];
                // Only a literal of the uniform's own lanes can fold; a spread
                // or another value is compiled once, below.
                const staticValues =
                    candidates.length === componentCount &&
                    !candidates.some(ts.isSpreadElement)
                        ? candidates.map((entry) =>
                              staticNumber(context, entry),
                          )
                        : undefined;
                if (
                    staticValues?.every(
                        (value): value is number => value !== undefined,
                    )
                ) {
                    defaults.push({ name: uniformName, values: staticValues });
                } else {
                    dynamicDefaults.push({
                        name: uniformName,
                        components: compileShaderUniformComponents(
                            context,
                            defaultExpression,
                            {
                                count: componentCount,
                                name: uniformName,
                                type: uniformType,
                            },
                            "normalizeUniformValue",
                            precision,
                        ),
                    });
                }
            }
            return signature;
        }),
    );
    return { signatures, defaults, dynamicDefaults };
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
    if (!hasDefault && isShaderSystemMatrix(name) && type === "mat4x4<f32>")
        return { signature: name, components: 0 };
    const components = hasDefault ? typeComponents(type) : 0;
    if (hasDefault && components === 0)
        fail(`Shader uniform default '${name}' has an unsupported type.`);
    return { signature: `${name}:${type}`, components };
}

/** A scene-local program's options, as each pipeline reads them (`reachSceneShaderProgram`). */
export type SceneShaderProgramOptions = Omit<CompiledShaderProgram, "name">;

/**
 * A scene-local `createShaderMaterial` program, the entry compiler's and
 * the IR's engine reach alike: the entry file's own WGSL compiles through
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
    const existing = context.sceneManifest.reachedShaderPrograms.findIndex(
        (candidate) => identity(candidate) === programIdentity,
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
 * Registers a program a previous compile attempt's `createShaderMaterial`
 * created, with the options it read: a run-time variant split compiled
 * before the creation reads them (`ShaderCreationLedger`).
 */
export function reachLedgerProgram(
    context: Pick<ShaderMaterialContext, "sceneManifest">,
    entry: ShaderCreationLedger[number],
): string {
    const { name } = reachShaderProgram(context, entry.program);
    if (entry.sideTables)
        context.sceneManifest.shaderDerivations.seedSideTables(
            name,
            entry.sideTables,
        );
    for (const facts of entry.creations)
        context.sceneManifest.shaderDerivations.recordCreation(
            name,
            new Map(facts),
            true,
        );
    return name;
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

export function resolveShaderUniform(
    context: ShaderMaterialContext,
    material: Value,
    nameExpression: ts.Expression,
    expectedCounts: readonly number[],
    compiledName?: string,
): ShaderUniformSlot {
    if (!material.shaderVariant) {
        context.fail(
            nameExpression,
            "Shader uniform writes require a shader material.",
        );
    }
    return shaderUniformSlot(
        context.sceneManifest,
        material.shaderVariant,
        compiledName ?? context.compileStringLiteral(nameExpression),
        expectedCounts,
        nameExpression,
        (message) => context.fail(nameExpression, message),
    );
}

/**
 * The slot a uniform name generation knows writes in a shader variant's
 * value layout, the entry compiler's and the IR's engine reach alike: the
 * pin looks the name up at run time; here the layout is settled at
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

/**
 * Which of a shader material's sampler slots a `setShaderTexture` name
 * binds. The pin looks the name up in the material's own `_textureSlots`
 * map at run time; here the declaration order is the binding order and the
 * map is settled at generation, so the write lowers to an index.
 */
export function resolveShaderTextureSlot(
    context: ShaderMaterialContext,
    material: Value,
    nameExpression: ts.Expression,
): number {
    if (!material.shaderVariant) {
        context.fail(
            nameExpression,
            "Shader texture writes require a shader material.",
        );
    }
    return shaderTextureSlot(
        context.sceneManifest,
        material.shaderVariant,
        context.compileStringLiteral(nameExpression),
        nameExpression,
        (message) => context.fail(nameExpression, message),
    );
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
 * The native slot a `setShaderExternalTexture` name addresses: the pin's
 * `_externalTextureSlots` map, settled at generation, at the pair's
 * position in the binding order.
 */
export function resolveShaderExternalTextureSlot(
    context: ShaderMaterialContext,
    material: Value,
    nameExpression: ts.Expression,
): number {
    if (!material.shaderVariant) {
        context.fail(
            nameExpression,
            "Shader external-texture bindings require a shader material.",
        );
    }
    return shaderExternalTextureSlot(
        context.sceneManifest,
        material.shaderVariant,
        context.compileStringLiteral(nameExpression),
        nameExpression,
        (message) => context.fail(nameExpression, message),
    );
}

/**
 * The slot of external texture `name` in shader variant `variant`: its
 * pair's position in the binding order (`shaderSamplerDeclarations`). In
 * either pipeline.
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

export function resolveShaderStorageBufferSlot(
    context: ShaderMaterialContext,
    material: Value,
    nameExpression: ts.Expression,
): number {
    if (!material.shaderVariant) {
        context.fail(
            nameExpression,
            "Shader storage-buffer writes require a shader material.",
        );
    }
    const program = context.sceneManifest.reachedShaderProgram(
        material.shaderVariant,
        nameExpression,
    );
    const name = context.compileStringLiteral(nameExpression);
    const slot = program.storageBuffers.findIndex(
        (buffer) => buffer.name === name,
    );
    if (slot < 0) {
        context.fail(
            nameExpression,
            `Shader variant '${program.name}' declares no storage buffer '${name}'.`,
        );
    }
    return slot;
}

/** The pinned uniform writers whose array-length check a component list mirrors. */
export type ShaderUniformLengthCheck =
    "normalizeUniformValue" | "setUniformValue";

export function compileShaderUniformComponents(
    context: ShaderMaterialContext,
    expression: ts.Expression,
    uniform: Pick<ShaderUniformSlot, "count" | "name" | "type">,
    /** The pinned function whose length check this mirrors: the setter's, or a default's. */
    lengthCheck: ShaderUniformLengthCheck,
    /** The lanes' C++ type: the uniform's floats, or a creation's own numbers. */
    precision: "float" | "double",
): string[] {
    const { count } = uniform;
    if (count === 1) {
        return [context.compileNumber(expression, precision)];
    }
    const resolved = context.resolveStaticExpression(expression);
    if (
        ts.isArrayLiteralExpression(resolved) &&
        resolved.elements.length === count &&
        !resolved.elements.some(ts.isSpreadElement)
    ) {
        return resolved.elements.map((element) =>
            context.compileNumber(element, precision),
        );
    }
    // `[...lanes]` copies one array-like: the writer reads the same lanes
    // (and checks the same length) from the copy as from the source.
    if (
        ts.isArrayLiteralExpression(resolved) &&
        resolved.elements.length === 1 &&
        ts.isSpreadElement(resolved.elements[0]!)
    )
        return compileShaderUniformComponents(
            context,
            resolved.elements[0].expression,
            uniform,
            lengthCheck,
            precision,
        );
    // `[...rgb, 1]`: each element in order, a numeric tuple spread as its
    // lanes.
    if (
        ts.isArrayLiteralExpression(resolved) &&
        resolved.elements.some(ts.isSpreadElement)
    ) {
        const lanes = context.dataLowerer.spreadLaneValues(
            resolved.elements,
            (element) =>
                context.bindings.pinValueToTemporary(
                    context.compileValue(element),
                    "uniform_lane",
                    element,
                ),
            "A shader uniform value spreads a numeric tuple.",
        );
        if (lanes.length !== count)
            context.fail(
                expression,
                `Expected a ${count}-component array value.`,
            );
        return lanes.map(({ value }) => context.castNumber(value, precision));
    }
    // A tuple's lanes are double values -- a `?? [0.7, 0.82, 0.92]` default
    // lowers each literal as one -- while the setter takes floats, and the
    // pin stores the value into a Float32Array. `castNumber` is the one
    // rule for a number at a float sink: a static lane becomes a float
    // literal, a runtime lane a `static_cast<float>`.
    const compiled = context.compileValue(expression);
    // A parsed array is the ArrayLike the setter reads: its numbers, length
    // checked as any numeric array's are.
    const numberVectorType: DataType = {
        kind: "vector",
        element: { kind: "number" },
    };
    const value: Value = isJsonValue(compiled)
        ? {
              kind: "data",
              cpp: context.dataLowerer.compileKnownValueForSink(
                  compiled,
                  numberVectorType,
                  expression,
              ),
              dataType: numberVectorType,
          }
        : compiled;
    if (value.kind === "tuple" && value.tupleElements?.length === count) {
        return value.tupleElements.map((element) =>
            context.castNumber(element, precision),
        );
    }
    if (
        value.kind === "data" &&
        value.dataType?.kind === "tuple" &&
        value.dataType.arity === count
    ) {
        return tupleComponents(value.cpp, count, precision);
    }
    const numericArray =
        value.dataType?.kind === "vector" &&
        value.dataType.element.kind === "number";
    if (
        value.kind === "data" &&
        (isTypedArrayType(value.dataType) || numericArray)
    ) {
        // The pin's setter takes any ArrayLike: a length other than the
        // declared count throws (the pinned length check), then each lane is stored
        // through Math.fround.
        const array = context.bindings.pinValueToTemporary(
            value,
            "uniform_values",
        ).cpp;
        const pinned = sharedPinnedContext();
        const messageArguments = [
            uniform.name,
            uniform.type,
            count,
            { cpp: `std::to_string(${array}.size())` },
        ];
        const message = pinnedErrorMessageCpp(
            pinned,
            pinnedErrorCode(
                pinned,
                pinned.functionDeclaration(
                    "src/material/shader/shader-material.ts",
                    lengthCheck,
                ).declaration,
                messageArguments.length,
            ),
            messageArguments,
        );
        context.emit({
            kind: "expression",
            code: `if (${array}.size() != ${count}u) throw std::runtime_error(${message});`,
        });
        const float = value.dataType?.kind === "f32array";
        return Array.from({ length: count }, (_, index) =>
            numericArray
                ? `static_cast<${precision}>(${array}[${index}u])`
                : float && precision === "float"
                  ? `${array}.load(${index}u)`
                  : `static_cast<${precision}>(${array}.load(${index}u))`,
        );
    }
    context.fail(expression, `Expected a ${count}-component array value.`);
}

function compileStaticStringArray(
    context: ShaderMaterialContext,
    expression: ts.Expression,
): string[] {
    return context
        .staticListItems(expression)
        .map((item) =>
            item.within(
                () => item.text ?? context.compileStaticString(item.node),
            ),
        );
}

function expectStaticNumber(
    context: ShaderMaterialContext,
    expression: ts.Expression,
): number {
    const value = staticNumber(context, expression);
    if (value === undefined) {
        context.fail(
            context.resolveStaticExpression(expression),
            "Expected a static numeric literal.",
        );
    }
    return value;
}

function staticNumber(
    context: ShaderMaterialContext,
    expression: ts.Expression,
): number | undefined {
    const resolved = context.resolveStaticExpression(expression);
    if (ts.isNumericLiteral(resolved)) {
        return Number(resolved.text);
    }
    if (
        ts.isPrefixUnaryExpression(resolved) &&
        resolved.operator === ts.SyntaxKind.MinusToken &&
        ts.isNumericLiteral(resolved.operand)
    ) {
        return -Number(resolved.operand.text);
    }
    const value = context.compileValue(expression);
    return value.staticNumber;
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
    if (!/\.\s*world[0-3]\b/.test(program.vertexSource)) return undefined;
    return { colors: /\.\s*instanceColor\b/.test(program.vertexSource) };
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
): ReadonlyMap<string, boolean> {
    // The pin appends the colour lane for a coloured pool whether or not the
    // source reads it, but a lane the source never reads changes nothing it
    // draws (native draws accept the unused pool). `getFinalColor` is the
    // one reader that follows the pool.
    const sources = new Map(
        programs.map((program) => [
            program.name,
            {
                readsLanes: sourceInstanceLanes(program) !== undefined,
                followsPool: /\bgetFinalColor\b/.test(program.vertexSource),
                readsColor: /\.\s*instanceColor\b/.test(program.vertexSource),
                colorOption: program.thinInstanceColorOption,
            },
        ]),
    );
    const lanes = new EmissionMap<string, boolean>();
    const seen = new EmissionMap<string, SceneMeshManifest>();
    for (const mesh of meshes) {
        if (mesh.shaderVariant === undefined && !mesh.shaderVariants?.length)
            continue;
        const variants = new EmissionSet([
            ...(mesh.shaderVariant === undefined ? [] : [mesh.shaderVariant]),
            ...(mesh.shaderVariants ?? []),
        ]);
        for (const variant of variants) {
            const source = sources.get(variant);
            const colors =
                source !== undefined &&
                (source.followsPool
                    ? mesh.thinInstanceColors === true
                    : source.readsColor) &&
                source.colorOption !== false;
            // A program whose source reads the lanes draws only with them:
            // a mesh that may acquire its pool later draws it once it has,
            // and on one that never has a pool its stage cannot compile.
            if (source?.readsLanes) {
                if (mesh.thinInstances === undefined)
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
