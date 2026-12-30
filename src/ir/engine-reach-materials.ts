/**
 * Materials, shaders, node materials, environments, render targets, frame
 * graph tasks, post-process, screen-space, shadows, and textures for engine
 * reach (`src/ir/engine-reach.ts`).
 */
import type { Texture2DOptions } from "@babylonjs/lite";
import ts from "typescript";
import {
    assetPathCpp,
    executedModuleReference,
    hasExecutedModuleRoot,
    registerUiImageAsset,
} from "../compiler/assets.js";
import { storedDiffuseOperand } from "../compiler/assignments.js";
import { blendStateOf } from "../compiler/blend-state.js";
import { bakedTextureCreation } from "../compiler/browser-texture-function.js";
import { recordAt } from "../compiler/record-access.js";
import { isPinnedType } from "../compiler/data-types.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import {
    DDS_ENVIRONMENT_OPTION_NAMES,
    ENVIRONMENT_OPTION_NAMES,
    HDR_ENVIRONMENT_OPTION_NAMES,
    type HdrEnvironmentLoadOptions,
    NO_HDR_ENVIRONMENT_OPTIONS,
} from "../compiler/intrinsics/asset-options.js";
import {
    defaultTexture2DLoadSettings,
    type EnvironmentLoadOptions,
    NO_ENVIRONMENT_OPTIONS,
    sceneSplatFragmentManifest,
    SPLAT_FRAGMENT_STRINGS,
    type Texture2DLoadSettings,
    textureAddressMode,
    textureFilter,
} from "../compiler/intrinsics/asset.js";
import {
    type EffectBindingEntry,
    effectBindings,
    effectWrapperRecord,
} from "../compiler/intrinsics/effect.js";
import {
    checkRenderTextureSlot,
    type RenderTextureSlot,
} from "../compiler/intrinsics/engine-options.js";
import {
    geometryTaskTexture,
    type TaskTexture,
} from "../compiler/intrinsics/geometry-task-options.js";
import {
    LOCAL_CUBEMAP,
    localCubemapMaxCandidates,
    localCubemapOptions,
    localCubemapPacket,
} from "../compiler/intrinsics/local-cubemap.js";
import {
    type DecidedPbrMaterialOptions,
    PBR_MATERIAL_OPTION_NAMES,
    pbrMaterialOptionsCpp,
    type PbrMaterialOptionValues,
    pbrMaterialSettings,
    type PbrSlotTextures,
} from "../compiler/intrinsics/material-options.js";
import type { PinnedOptionKind } from "../compiler/intrinsics/pinned-options.js";
import {
    descriptorOptions,
    decidePostProcessComposite,
    decidePostProcessTask,
    type TaskDescriptor,
    type TaskSpellings,
    viewportCpp,
} from "../compiler/intrinsics/post-process-options.js";
import { decideScreenSpaceTask } from "../compiler/intrinsics/screen-space-options.js";
import { SSAO_OUTPUT_TEXTURE } from "../compiler/intrinsics/ssao-options.js";
import {
    closedSwitchBlockEmitters,
    nodeShadowLight,
    PINNED_GEOMETRY_BLOCK_LOADER,
} from "../compiler/node-material.js";
import { positiveCountLiteral } from "../compiler/option-helpers.js";
import {
    RENDER_TARGET_OPTION_NAMES,
    RENDER_TARGET_OPTIONS_REFUSAL,
    renderTargetColorFormat,
    renderTargetColorFormatRuntimeCpp,
    renderTargetDepthCompare,
    renderTargetDepthFormat,
    renderTargetOptionsCpp,
    renderTargetSamplesRuntimeCpp,
    renderTargetSurfaceScaleCpp,
} from "../compiler/render-target-options.js";
import { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import {
    checkShaderExternalTextureCount,
    checkShaderSamplerCount,
    checkShaderStorageBufferCount,
    reachSceneShaderProgram,
    reserveSamplerPair,
    reserveShaderDefine,
    shaderDepthBias,
    shaderDepthCompare,
    shaderSamplerSampleType,
    shaderSamplerViewDimension,
    shaderStorageBufferDeclaration,
    shaderTextureSlot,
    shaderUniformSlot,
    sortShaderDefines,
    typedShaderUniform,
    validateShaderAttributes,
} from "../compiler/shader-material.js";
import {
    type ShadowGeneratorFactory,
    shadowGeneratorOptionCpp,
    type ShadowOptionSource,
} from "../compiler/shadow-generator-factories.js";
import {
    packagedFetchText,
    parsedDocument,
    writeDocumentMember,
} from "../compiler/static-document.js";
import { libraryName } from "../compiler/symbols.js";
import { isSupportedFunction, unwrapExpression } from "../compiler/syntax.js";
import { tableEntry } from "../compiler/table-options.js";
import {
    fixedTupleElements,
    holdsOnly,
    presentMembers,
} from "../compiler/type-facts.js";
import type {
    CompiledBlendState,
    CompiledNodeMaterial,
    CompiledShaderSampler,
    CompiledShaderUniformDefault,
    GeometryTextureTypeName,
    NodeShadowLight,
    PixelsTextureSource,
    PostProcessCompositeManifest,
    PostProcessOptionValue,
    SplatFragmentManifest,
    ObjectFacts,
} from "../compiler/types.js";
import {
    shaderVariantFacts,
    shaderVariantsOf,
} from "../compiler/values/model.js";
import {
    CONDITIONAL_OPTIONS,
    selectConditionalOptions,
} from "../conditional-options.js";
import { readOften } from "../cpp-in-place.js";
import { doubleLiteral, floatLiteral, stringLiteral } from "../cpp-literals.js";
import {
    clearColorCpp,
    conditionalTestCpp,
    effectRendererClearColorCpp,
    effectRendererOptionsCpp,
    ENGINE_OPERATIONS,
    engineOperation,
    frameGraphTaskFeatures,
    postProcessCompositeCpp,
    postProcessOutputTargetCpp,
    postProcessTaskCpp,
    renderTextureFieldCpp,
    renderTextureValueCpp,
    scenePbrMaterialIndexOf,
    SCREEN_SPACE_TASK,
    SHADER_UNIFORM_WRITE_LANES,
    shaderStoredTextureCpp,
    shaderUniformSlotWriteCpp,
    type SpelledField,
    spellEngineOperation,
    spelledNumber,
    spriteCustomShaderOptionRefusal,
    ssrCompositeOutputTargetCpp,
    ssrOutputTargetCpp,
    uniformComponentsFromBag,
} from "../engine-operations.js";
import { pixelsAssetSource } from "../executed-module-assets.js";
import { sharedPinnedContext } from "../lowering/context.js";
import { pinnedDepthClearValue } from "../lowering/pinned-depth-state.js";
import {
    compositeScalarAccessors,
    compositeScalarCpp,
} from "../lowering/post-process-accessors.js";
import {
    loadTexture2DOptionFields,
    pinnedAddressMode,
    pinnedTextureFilter,
    pixelsTextureNamedOptions,
    pixelsTextureOptionsCpp,
} from "../pinned-address-modes.js";
import type {
    LocalCubemapJson,
    LocalCubemapPlan,
} from "../pinned-local-cubemap.js";
import {
    SCREEN_SPACE_SCALAR_SETTINGS,
    screenSpaceFacts,
} from "../pinned-screen-space.js";
import { isSplatFragmentExport } from "../pinned-splat-fragments.js";
import {
    postProcessComposite,
    postProcessEffect,
} from "../post-process-effects.js";
import { noteComposedOption } from "./built-materials.js";
import { callSiteArgument } from "./case-split.js";
import { hasEffects, type AccessorReads } from "./effects.js";
import { storedTextureOperandCpp } from "./emit-engine-args.js";
import { evaluatedOnceCpp, STORE_SPELLING_KIND } from "./engine-dispatch.js";
import {
    argument,
    executedModule,
    FetchedText,
    generationJson,
    knownFieldsBut,
    knownList,
    knownSampleCount,
    pinnedEnumArgument,
    type PinnedEnumMember,
    preparedCall,
    preparedKey,
    type PreparedKeyValue,
    type Reached,
    reachFeature,
    type ReachState,
    refuseUnknownOperation,
    type RenderTargetSignature,
    runsWhere,
    SHADER_MATERIAL_OPTIONS_REACHED,
    spelledOperand,
} from "./engine-reach-state.js";
import { generationUrl } from "./engine-reach-ui.js";
import {
    callbackFunction,
    closedFields,
    conditionalOptionLiteral,
    engineCallName,
    engineConstantName,
    generationDocument,
    generationValue,
    type GenerationValue,
    isGenerationList,
    isGenerationRecord,
    givesDeclared,
    knownOptionRecord,
    literalOf,
    keepsDeclaredElements,
    localInitializer,
    numberLanes,
    objectField,
    objectFields,
    type OptionLiteral,
    programCallee,
    readsAsDeclared,
    UNKNOWN_AT_GENERATION,
    unview,
    unwrittenField,
    vectorLanes,
} from "./engine.js";
import {
    foldMaterialPluginList,
    materialPluginFold,
    pluginListAttachCpp,
    pluginSite,
    type PluginSite,
    recordMaterialPluginList,
    runTimePluginMembers,
} from "./material-plugins.js";
import type { IrBlock, IrExpression, IrLocal, IrStatement } from "./model.js";
import { refuse } from "./refusal.js";
import { closedGenerationValue, liftedUniformName } from "./shader-builders.js";
import { nestedBlocks, walker } from "./walk.js";

/** A typed uniform of a shader material whose default only the run knows (`sceneShaderMaterial`). */
export interface RuntimeShaderDefault {
    readonly index: number;
    /** When set, `index` names a spread element whose runtime list holds the uniform at `spreadIndex`. */
    readonly spreadIndex?: number;
    readonly name: string;
    readonly lifted: boolean;
}

/** Whether evaluating `expression` reads any property whose type declares a getter, or an element / super property. */
function mayInvokeGetter(
    checker: ts.TypeChecker,
    expression: IrExpression,
): boolean {
    let getter = false;
    walker((value) => {
        if (getter) return;
        if (value.kind === "element" || value.kind === "super-property") {
            getter = true;
            return;
        }
        if (value.kind === "property") {
            const owner = checker.getNonNullableType(value.object.type);
            const symbol = checker.getPropertyOfType(owner, value.name);
            if (
                !symbol ||
                symbol.declarations?.some(ts.isGetAccessorDeclaration)
            )
                getter = true;
        }
    }).expression(expression);
    return getter;
}

/** Refuses `operation`'s options held by a local whose literal the program may change before the call: the call reads them then. */
function refuseChangedOptions(
    operation: string,
    options: IrExpression,
    names: Iterable<string>,
): void {
    if (options.kind !== "local") return;
    for (const name of names)
        if (!readsAsDeclared(options.local, undefined, name))
            refuse(
                options.node,
                `${operation}'s '${name}' may change after its options' literal, which is not reached yet.`,
            );
}

/**
 * A scene-local shader material's program (`reachSceneShaderProgram`) from
 * options generation knows, its samplers, external textures, storage
 * buffers and blend among them.
 */
export function sceneShaderMaterial(
    sceneManifest: SceneManifestRecorder,
    value: IrExpression,
    reads: AccessorReads,
    checker: ts.TypeChecker,
    call?: IrExpression,
): {
    readonly name: string;
    readonly id: number;
    readonly transmissive: boolean;
    /**
     * The typed uniforms whose default only the run knows: their place in
     * the uniforms literal, their name and lane count, and whether the
     * entry is a lifted uniform's value itself (`liftedUniformName`).
     */
    readonly runtimeDefaults: readonly RuntimeShaderDefault[];
} {
    const site = value.node;
    const rawOptions = unview(value);
    const optionsSource =
        rawOptions.kind === "local" && !rawOptions.local.reassigned
            ? ((call ? callSiteArgument(call, rawOptions.local) : undefined) ??
              localInitializer(rawOptions.local) ??
              value)
            : value;
    const fields = objectFields(optionsSource);
    if (!fields)
        return refuse(
            site,
            "createShaderMaterial's options are an object literal here.",
        );
    const fail = (message: string): never => refuse(site, message);
    refuseChangedOptions("createShaderMaterial", rawOptions, fields.keys());
    const known: Record<string, GenerationValue> = {};
    /** The uniforms literal's entries whose `defaultValue` only the run knows (flattened index -> original element location). */
    const runtimeDefaultEntries = new Map<
        number,
        { readonly index: number; readonly spreadIndex?: number }
    >();
    /** Those of them that are a lifted uniform's value (`liftedUniformName`). */
    const liftedEntries = new Set<number>();
    for (const [fieldName, part] of fields) {
        if (!SHADER_MATERIAL_OPTIONS_REACHED.includes(fieldName))
            fail(`createShaderMaterial's '${fieldName}' is not reached yet.`);
        const uniforms =
            fieldName === "uniforms"
                ? runtimeDefaultUniforms(
                      part,
                      runtimeDefaultEntries,
                      liftedEntries,
                      checker,
                  )
                : undefined;
        if (uniforms) {
            known[fieldName] = uniforms;
            continue;
        }
        const knownPart = closedGenerationValue(part, checker);
        // The pin carries a name onto the material without reading it
        // back: one generation does not know names the program by its
        // position (`reachSceneShaderProgram`), its evaluation, which the
        // prepared options drop, running no code (`reads`: the program's
        // accessors).
        if (
            knownPart === UNKNOWN_AT_GENERATION &&
            fieldName === "name" &&
            !hasEffects(part, false) &&
            (!reads || !mayInvokeGetter(checker, part))
        )
            continue;
        if (knownPart === UNKNOWN_AT_GENERATION)
            return refuse(
                part.node,
                `createShaderMaterial's ${fieldName} is not a value generation knows here.${
                    checker.isArrayType(part.type)
                        ? " A list grown under a condition only the run knows is one: create a material for each case, its condition a constant."
                        : ""
                }`,
            );
        known[fieldName] = knownPart;
    }
    const text = (name: string): string | undefined => {
        const field = known[name];
        if (field === undefined || typeof field === "string") return field;
        return fail(`createShaderMaterial's ${name} takes a string.`);
    };
    const flag = (name: string, fallback: boolean): boolean => {
        const field = known[name];
        if (field === undefined) return fallback;
        if (typeof field === "boolean") return field;
        return fail(`createShaderMaterial's ${name} takes a boolean.`);
    };
    const vertexSource = text("vertexSource");
    const fragmentSource = text("fragmentSource");
    const attributes = known.attributes;
    if (
        vertexSource === undefined ||
        fragmentSource === undefined ||
        attributes === undefined
    )
        return fail(
            "Shader material requires vertexSource, fragmentSource, and attributes.",
        );
    if (!vertexSource || !fragmentSource)
        fail("Shader vertexSource and fragmentSource must be nonempty.");
    if (
        !Array.isArray(attributes) ||
        !attributes.every((each) => typeof each === "string")
    )
        return fail("createShaderMaterial's attributes are a list of strings.");
    validateShaderAttributes(attributes, fail);
    const uniformDefaults: CompiledShaderUniformDefault[] = [];
    const runtimeDefaults: RuntimeShaderDefault[] = [];
    const uniformList = knownList(known.uniforms ?? []);
    if (!uniformList)
        return fail("createShaderMaterial's uniforms are a list.");
    const uniforms = uniformList.map((entry, index): string => {
        if (typeof entry === "string") return entry;
        const { name, type, defaultValue } = knownOptionRecord(
            entry,
            ["name", "type", "defaultValue"],
            () =>
                fail(
                    "Shader uniforms must be string or typed object literals.",
                ),
            () =>
                fail(
                    "Typed shader uniforms support name, type, and defaultValue.",
                ),
        );
        if (typeof name !== "string" || typeof type !== "string")
            return fail("Typed shader uniforms require name and type.");
        const runtimeLocation = runtimeDefaultEntries.get(index);
        const runtimeDefault = runtimeLocation !== undefined;
        const { signature, components } = typedShaderUniform(
            name,
            type,
            defaultValue !== undefined || runtimeDefault,
            fail,
        );
        if (runtimeDefault)
            runtimeDefaults.push({
                index: runtimeLocation.index,
                ...(runtimeLocation.spreadIndex !== undefined
                    ? { spreadIndex: runtimeLocation.spreadIndex }
                    : {}),
                name,
                lifted: liftedEntries.has(index),
            });
        else if (defaultValue !== undefined) {
            const lanes = Array.isArray(defaultValue)
                ? defaultValue
                : [defaultValue];
            const values = lanes.filter(
                (lane): lane is number => typeof lane === "number",
            );
            if (values.length !== lanes.length || values.length !== components)
                fail(
                    `Shader uniform default '${name}' is ${components} number(s) generation knows here.`,
                );
            uniformDefaults.push({
                name,
                values,
                ...(components === 1 && Array.isArray(defaultValue)
                    ? { form: "list" as const }
                    : {}),
            });
        }
        return signature;
    });
    // One namespace across the generated uniform and define names.
    const generatedNames = new Set(
        uniforms.map((signature) => {
            const separator = signature.indexOf(":");
            return separator < 1 ? signature : signature.slice(0, separator);
        }),
    );
    // Each sampler a name or a typed declaration (`shaderSamplerSampleType`,
    // `shaderSamplerViewDimension`).
    const samplerList = knownList(known.samplers ?? []);
    if (!samplerList)
        return fail("createShaderMaterial's samplers are a list.");
    const samplerDeclarations = samplerList.map(
        (entry): CompiledShaderSampler => {
            const { name, sampleType, viewDimension, comparison } =
                knownOptionRecord(
                    typeof entry === "string" ? { name: entry } : entry,
                    ["name", "sampleType", "viewDimension", "comparison"],
                    () =>
                        fail(
                            "Shader samplers must be names or declaration object literals.",
                        ),
                    (key) =>
                        fail(
                            `Shader sampler declaration does not support '${key}'.`,
                        ),
                );
            if (typeof name !== "string")
                return fail("Shader sampler declaration requires a name.");
            if (
                (sampleType !== undefined && typeof sampleType !== "string") ||
                (viewDimension !== undefined &&
                    typeof viewDimension !== "string") ||
                (comparison !== undefined && typeof comparison !== "boolean")
            )
                return fail(
                    "A shader sampler declaration's sampleType and viewDimension are strings, its comparison a boolean.",
                );
            reserveSamplerPair("sampler", name, generatedNames, fail);
            return {
                name,
                sampleType:
                    sampleType === undefined
                        ? comparison
                            ? "depth"
                            : "float"
                        : shaderSamplerSampleType(sampleType, fail),
                viewDimension:
                    viewDimension === undefined
                        ? "2d"
                        : shaderSamplerViewDimension(viewDimension, fail),
                comparison: comparison ?? false,
            };
        },
    );
    checkShaderSamplerCount(samplerDeclarations.length, fail);
    // Each external texture a WGSL name beside its companion.
    const externalList = knownList(known.externalTextures ?? []);
    if (!externalList)
        return fail("createShaderMaterial's externalTextures are a list.");
    const externalTextures = externalList.map((entry): string => {
        if (typeof entry !== "string")
            return fail("Shader external textures are names.");
        reserveSamplerPair("external texture", entry, generatedNames, fail);
        return entry;
    });
    checkShaderExternalTextureCount(
        samplerDeclarations.length,
        externalTextures.length,
        fail,
    );
    // Each storage buffer a `{ name, type }` declaration.
    const storageList = knownList(known.storageBuffers ?? []);
    if (!storageList)
        return fail("createShaderMaterial's storageBuffers are a list.");
    const storageBuffers = storageList.map((entry) => {
        if (
            !isGenerationRecord(entry) ||
            Object.keys(entry).some((key) => key !== "name" && key !== "type")
        )
            return fail(
                "Shader storage-buffer declarations are { name, type } object literals.",
            );
        const { name, type } = entry;
        if (typeof name !== "string" || typeof type !== "string")
            return fail(
                "Shader storage-buffer declaration requires name and type.",
            );
        return shaderStorageBufferDeclaration(
            name,
            type,
            generatedNames,
            fail,
            fail,
        );
    });
    checkShaderStorageBufferCount(storageBuffers.length, fail);
    const declaredDefines = known.defines ?? {};
    if (!isGenerationRecord(declaredDefines))
        return fail("createShaderMaterial's defines are an object.");
    const defines = sortShaderDefines(
        Object.entries(declaredDefines).map(([name, define]) => {
            reserveShaderDefine(name, generatedNames, fail);
            if (typeof define !== "boolean" && typeof define !== "number")
                return fail(
                    `Shader material define '${name}' is a boolean or a number.`,
                );
            return { name, value: define };
        }),
    );
    const blend =
        known.blend !== undefined
            ? knownBlendState(known.blend, fail)
            : undefined;
    const needAlphaBlending = flag("needAlphaBlending", blend !== undefined);
    const blendMode = text("blendMode") ?? "alpha";
    if (blendMode !== "alpha" && blendMode !== "additive")
        fail(
            `Shader material blendMode must be 'alpha' or 'additive', received '${blendMode}'.`,
        );
    const depthCompare = text("depthCompare");
    if (depthCompare !== undefined)
        tableEntry(
            { fail: (_node, message) => fail(message) },
            shaderDepthCompare,
            depthCompare,
            site,
        );
    const depthBias: { depthBias?: number; depthBiasSlopeScale?: number } = {};
    for (const option of ["depthBias", "depthBiasSlopeScale"] as const) {
        const field = known[option];
        if (field === undefined) continue;
        depthBias[option] = shaderDepthBias(
            option,
            field === null ? 0 : typeof field === "number" ? field : undefined,
            fail,
        );
    }
    const name = text("name");
    const reached = reachSceneShaderProgram(
        { sceneManifest },
        name,
        {
            vertexSource,
            fragmentSource,
            attributes,
            uniforms,
            ...(liftedEntries.size > 0
                ? { liftedUniforms: liftedEntries.size }
                : {}),
            uniformDefaults,
            samplers: samplerDeclarations.map(({ name }) => name),
            samplerDeclarations,
            ...(externalTextures.length > 0 ? { externalTextures } : {}),
            storageBuffers,
            defines,
            needAlphaBlending,
            blendMode: blendMode === "additive" ? "additive" : "alpha",
            ...(blend ? { blend } : {}),
            needAlphaTesting: flag("needAlphaTesting", false),
            backFaceCulling: flag("backFaceCulling", true),
            depthWrite: flag("depthWrite", !needAlphaBlending),
            ...(depthCompare === undefined ? {} : { depthCompare }),
            ...(known.depthOnlyFragment === undefined
                ? {}
                : { depthOnlyFragment: flag("depthOnlyFragment", false) }),
            ...(known.useThinInstanceColors === undefined
                ? {}
                : {
                      thinInstanceColorOption: flag(
                          "useThinInstanceColors",
                          false,
                      ),
                  }),
            ...depthBias,
        },
        site,
        { name: fail, uniforms: fail },
    );
    return {
        ...reached,
        transmissive: flag("transmissive", false),
        runtimeDefaults,
    };
}

/**
 * Resolve a spread expression inside a `uniforms` literal to the array literal
 * it returns, unwrapping non-reassigned locals, known conditionals, and simple
 * zero-argument helper calls (e.g. `...elevationUniformDecls()`).
 */
function spreadUniformArray(
    value: IrExpression,
    checker: ts.TypeChecker,
    depth = 0,
): (IrExpression & { kind: "array" }) | undefined {
    if (depth > 4) return undefined;
    const node = unview(value);
    if (node.kind === "array") return node;
    if (node.kind === "local" && !node.local.reassigned) {
        const init = localInitializer(node.local);
        return init && keepsDeclaredElements(node.local)
            ? spreadUniformArray(init, checker, depth + 1)
            : undefined;
    }
    if (node.kind === "conditional") {
        const test = closedGenerationValue(node.test, checker);
        if (test === UNKNOWN_AT_GENERATION) return undefined;
        return spreadUniformArray(
            test ? node.then : node.otherwise,
            checker,
            depth + 1,
        );
    }
    if (node.kind === "call") {
        const called = programCallee(node);
        const last = called?.body.statements.at(-1);
        let returns = 0;
        if (called)
            walker(
                () => undefined,
                (statement) => {
                    if (statement.kind === "return") returns++;
                },
            ).block(called.body);
        if (
            called &&
            !called.generator &&
            !called.async &&
            returns === 1 &&
            last?.kind === "return" &&
            last.value
        )
            return spreadUniformArray(last.value, checker, depth + 1);
    }
    return undefined;
}

/**
 * Extract a typed uniform descriptor whose `defaultValue` is runtime-only
 * while all other fields (`name`, `type`) are known at generation.
 */
function runtimeDefaultUniformObject(
    expression: IrExpression,
    checker: ts.TypeChecker,
): Record<string, GenerationValue> | undefined {
    const entry = unview(expression);
    if (entry.kind !== "object") return undefined;
    const fields: Record<string, GenerationValue> = {};
    for (const [at, field] of entry.layout.fields.entries()) {
        const part = entry.fields[at];
        if (!part) continue;
        if (field.name === "defaultValue") continue;
        const val = closedGenerationValue(part, checker);
        if (val === UNKNOWN_AT_GENERATION) return undefined;
        fields[field.name] = val;
    }
    if (!entry.layout.fields.some((field) => field.name === "defaultValue"))
        return undefined;
    return fields;
}

/**
 * A `uniforms` array literal generation knows but for typed entries'
 * `defaultValue`, which the run gives (each index added to `runtime`):
 * its entries, those typed ones without their default; undefined when
 * generation knows it whole or it is another value.
 */
function runtimeDefaultUniforms(
    value: IrExpression,
    runtime: Map<
        number,
        { readonly index: number; readonly spreadIndex?: number }
    >,
    lifted: Set<number>,
    checker: ts.TypeChecker,
): GenerationValue | undefined {
    const list = unview(value);
    if (
        list.kind !== "array" ||
        closedGenerationValue(list, checker) !== UNKNOWN_AT_GENERATION
    )
        return undefined;
    const entries: GenerationValue[] = [];
    for (const [originalIndex, element] of list.elements.entries()) {
        if (element.spread) {
            const spread = closedGenerationValue(element.value, checker);
            if (isGenerationList(spread)) {
                entries.push(...spread);
                continue;
            }
            const spreadArray = spreadUniformArray(element.value, checker);
            if (!spreadArray) return undefined;
            for (const [
                innerIndex,
                innerElement,
            ] of spreadArray.elements.entries()) {
                if (innerElement.spread) return undefined;
                const innerKnown = closedGenerationValue(
                    innerElement.value,
                    checker,
                );
                if (innerKnown !== UNKNOWN_AT_GENERATION) {
                    entries.push(innerKnown);
                    continue;
                }
                const fields = runtimeDefaultUniformObject(
                    innerElement.value,
                    checker,
                );
                if (!fields) return undefined;
                const flatIndex = entries.length;
                runtime.set(flatIndex, {
                    index: originalIndex,
                    spreadIndex: innerIndex,
                });
                entries.push(fields);
            }
            continue;
        }
        const known = closedGenerationValue(element.value, checker);
        if (known !== UNKNOWN_AT_GENERATION) {
            entries.push(known);
            continue;
        }
        const flatIndex = entries.length;
        const liftedName = liftedUniformName(element.value);
        if (liftedName !== undefined) {
            runtime.set(flatIndex, { index: originalIndex });
            lifted.add(flatIndex);
            entries.push({ name: liftedName, type: "f32" });
            continue;
        }
        const fields = runtimeDefaultUniformObject(element.value, checker);
        if (!fields) return undefined;
        runtime.set(flatIndex, { index: originalIndex });
        entries.push(fields);
    }
    return entries;
}

/** A run-time selection can draw any of its shader variants, unless
 * a choice is unknown or carries a different material identity. */
export function selectedMaterial(
    choices: readonly (Reached | undefined)[],
): Reached | undefined {
    const variants: string[] = [];
    for (const choice of choices) {
        if (choice?.kind !== "material") return undefined;
        const { value } = choice;
        if (
            value.sceneMaterialSlot !== undefined ||
            value.scenePbrMaterialIndex !== undefined ||
            value.nodeMaterialIndex !== undefined ||
            value.standardMaterial
        )
            return undefined;
        const names = shaderVariantsOf(value);
        if (!names) return undefined;
        for (const name of names) variants.push(name);
    }
    if (!variants.length) return undefined;
    return {
        kind: "material",
        value: { ...shaderVariantFacts(variants) },
    };
}

/**
 * A `createEffectWrapper` descriptor's record from a descriptor generation
 * knows (`effectWrapperRecord`, `effectBindings`), its blend among it; a
 * custom vertex stage refuses.
 */
export function effectWrapperDescriptor(
    value: IrExpression,
    checker: ts.TypeChecker,
) {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const allowed = ["name", "fragmentWGSL", "bindings", "blend"] as const;
    let known: Record<string, GenerationValue>;
    const whole = closedGenerationValue(value, checker);
    if (isGenerationRecord(whole)) {
        known = knownOptionRecord(
            whole,
            allowed,
            () =>
                fail(
                    "createEffectWrapper's descriptor is not an object generation knows here.",
                ),
            (name) =>
                fail(`createEffectWrapper's '${name}' is not reached yet.`),
        );
    } else {
        const raw = unview(value);
        const source =
            raw.kind === "local" && !raw.local.reassigned
                ? (localInitializer(raw.local) ?? value)
                : value;
        const fields = objectFields(source);
        if (!fields)
            return fail(
                "createEffectWrapper's descriptor is not an object generation knows here.",
            );
        refuseChangedOptions("createEffectWrapper", raw, fields.keys());
        known = {};
        for (const [fieldName, part] of fields) {
            if (!allowed.includes(fieldName as (typeof allowed)[number]))
                fail(
                    `createEffectWrapper's '${fieldName}' is not reached yet.`,
                );
            const knownPart = closedGenerationValue(part, checker);
            if (
                knownPart === UNKNOWN_AT_GENERATION &&
                fieldName === "name" &&
                !hasEffects(part, false)
            )
                continue;
            if (knownPart === UNKNOWN_AT_GENERATION)
                return refuse(
                    part.node,
                    `createEffectWrapper's ${fieldName} is not a value generation knows here.`,
                );
            known[fieldName] = knownPart;
        }
    }
    const { name, fragmentWGSL } = known;
    const bindings = knownList(known.bindings ?? []);
    if (name !== undefined && typeof name !== "string")
        fail("createEffectWrapper's name takes a string.");
    if (typeof fragmentWGSL !== "string")
        return fail("createEffectWrapper requires 'fragmentWGSL'.");
    if (!bindings)
        return fail("createEffectWrapper 'bindings' is an array literal.");
    const entries = bindings.map((entry): EffectBindingEntry => {
        if (!isGenerationRecord(entry))
            return fail("An effect binding is an object literal.");
        for (const field of Object.keys(entry))
            if (
                ![
                    "name",
                    "binding",
                    "kind",
                    "uniformByteLength",
                    "textureBinding",
                    "textureSampleType",
                    "viewDimension",
                    "samplerType",
                ].includes(field)
            )
                fail(`An effect binding's '${field}' is not lowered.`);
        const text = (field: string): string | undefined => {
            const part = entry[field];
            if (part === undefined || typeof part === "string") return part;
            return fail(`An effect binding's ${field} takes a string.`);
        };
        const number = (field: string): number | undefined => {
            const part = entry[field];
            if (part === undefined || typeof part === "number") return part;
            return fail(`An effect binding's ${field} takes a number.`);
        };
        const kind = text("kind");
        const binding = number("binding");
        if (kind === undefined || binding === undefined)
            return fail("An effect binding declares 'binding' and 'kind'.");
        const reference = entry.textureBinding;
        if (
            reference !== undefined &&
            typeof reference !== "string" &&
            typeof reference !== "number"
        )
            fail("An effect sampler's textureBinding is a name or a number.");
        const optional = <Field extends string, Part>(
            field: Field,
            part: Part | undefined,
        ) => (part === undefined ? {} : { [field]: part });
        return {
            ...optional("name", text("name")),
            binding,
            kind,
            ...(kind === "uniform"
                ? optional("uniformByteLength", number("uniformByteLength"))
                : {}),
            ...(kind === "texture"
                ? {
                      ...optional(
                          "textureSampleType",
                          text("textureSampleType"),
                      ),
                      ...optional("viewDimension", text("viewDimension")),
                  }
                : {}),
            ...(kind === "sampler"
                ? {
                      ...optional("samplerType", text("samplerType")),
                      ...optional("textureBinding", reference),
                  }
                : {}),
            fail: (_field, message) => fail(message),
        };
    });
    return effectWrapperRecord(
        typeof name === "string" ? name : undefined,
        fragmentWGSL,
        effectBindings(entries),
        known.blend === undefined
            ? undefined
            : knownBlendState(known.blend, fail),
        fail,
    );
}

/** `createEffectRenderer`'s options struct from options generation knows. */
export function effectRendererOptions(value: IrExpression): string {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const known = knownOptionRecord(
        generationValue(value),
        ["name", "clear", "clearColor"],
        () =>
            fail(
                "createEffectRenderer's options are not an object generation knows here.",
            ),
        (name) =>
            fail(
                `createEffectRenderer's '${name}' is not reached yet: the per-frame 'update' callback is not lowered.`,
            ),
    );
    const { clear, clearColor } = known;
    if (clear !== undefined && typeof clear !== "boolean")
        fail("createEffectRenderer's clear takes a boolean.");
    if (clearColor !== undefined && !isGenerationRecord(clearColor))
        return fail("createEffectRenderer's clearColor is an object.");
    const channel = (name: string, fallback: string): string => {
        const part = clearColor?.[name];
        if (part === undefined) return fallback;
        if (typeof part !== "number")
            return fail(
                `createEffectRenderer's clearColor.${name} takes a number.`,
            );
        return `static_cast<float>(${floatLiteral(part)})`;
    };
    return effectRendererOptionsCpp(
        typeof clear === "boolean" ? String(clear) : "true",
        clearColor === undefined
            ? effectRendererClearColorCpp()
            : `bbl::Color4{${channel("r", "0.0f")}, ${channel("g", "0.0f")}, ` +
                  `${channel("b", "0.0f")}, ${channel("a", "1.0f")}}`,
    );
}

/**
 * `loadTexture2D`'s settings from its options, as generation knows them,
 * and the options as the pin's `Texture2DOptions` (`loaderOptions`), for a
 * generation-time replay of the load (`processAreaLightTexture`); refuses
 * others.
 */
export function texture2DSettings(
    value: IrExpression | undefined,
    site: ts.Node,
): {
    settings: Texture2DLoadSettings;
    loaderOptions: Texture2DOptions | undefined;
} {
    if (!value) return texture2DSettingsOf({}, site);
    const known = generationValue(value);
    if (!isGenerationRecord(known))
        return refuse(
            value.node,
            "loadTexture2D's options are not an object generation knows here.",
        );
    return texture2DSettingsOf(known, site);
}

/**
 * `loadTexture2D`'s options an object literal gives (`{ srgb, ...REPEAT }`):
 * those generation knows, and an `srgb` the run decides, the expression of
 * the field that sets it last, where no member after it runs code.
 */
export function runTimeTexture2DSettings(
    value: IrExpression | undefined,
    site: ts.Node,
): {
    settings: Texture2DLoadSettings;
    srgb?: IrExpression;
} {
    if (!value) return texture2DSettings(undefined, site);
    const object = unview(value);
    if (object.kind !== "object-members" && object.kind !== "object")
        return texture2DSettings(value, site);
    const known: Record<string, GenerationValue> = {};
    let srgb: IrExpression | undefined;
    const members =
        object.kind === "object"
            ? object.fields.map((field, index) => ({
                  kind: "field" as const,
                  field: index,
                  value: field,
              }))
            : object.members;
    for (const member of members) {
        if (member.kind === "spread") {
            const spread = generationValue(member.value);
            if (!isGenerationRecord(spread))
                return refuse(
                    member.value.node,
                    "loadTexture2D's options spread an object generation knows here.",
                );
            Object.assign(known, spread);
            if ("srgb" in spread) srgb = undefined;
            continue;
        }
        if (member.kind !== "field")
            return refuse(
                value.node,
                "loadTexture2D's options are an object literal of named fields here.",
            );
        const name = object.layout.fields[member.field]!.name;
        const field = generationValue(member.value);
        if (name === "srgb" && field === UNKNOWN_AT_GENERATION) {
            delete known.srgb;
            srgb = member.value;
        } else if (field === UNKNOWN_AT_GENERATION)
            return refuse(
                member.value.node,
                `loadTexture2D's ${name} is an option generation knows here.`,
            );
        else {
            known[name] = field;
            if (name === "srgb") srgb = undefined;
        }
    }
    return {
        settings: texture2DSettingsOf(known, site).settings,
        ...(srgb ? { srgb } : {}),
    };
}

/** `loadTexture2D`'s options generation knows, as its settings and the pin's options. */
function texture2DSettingsOf(
    known: Record<string, GenerationValue>,
    site: ts.Node,
): {
    settings: Texture2DLoadSettings;
    loaderOptions: Texture2DOptions | undefined;
} {
    const settings = defaultTexture2DLoadSettings();
    // Without a pinned spelling for one of them, none.
    let loaderOptions: Texture2DOptions | undefined = {};
    const record = <Name extends keyof Texture2DOptions>(
        name: Name,
        option: Texture2DOptions[Name] | undefined,
    ): void => {
        if (option === undefined) loaderOptions = undefined;
        else if (loaderOptions) loaderOptions[name] = option;
    };
    const fail = (node: ts.Node, message: string): never =>
        refuse(node, message);
    for (const [name, field] of Object.entries(known)) {
        if (!loadTexture2DOptionFields.includes(name))
            refuse(site, `loadTexture2D has no option ${name}.`);
        if (
            name === "minFilter" ||
            name === "magFilter" ||
            name === "addressModeU" ||
            name === "addressModeV"
        ) {
            if (typeof field !== "string")
                refuse(site, `loadTexture2D's ${name} takes a string.`);
            if (name === "minFilter" || name === "magFilter") {
                tableEntry({ fail }, textureFilter, field, site);
                settings[name] = field;
                record(name, pinnedTextureFilter(field));
            } else {
                settings[name] = tableEntry(
                    { fail },
                    textureAddressMode,
                    field,
                    site,
                );
                record(name, pinnedAddressMode(field));
            }
            continue;
        }
        if (
            name !== "mipMaps" &&
            name !== "invertY" &&
            name !== "srgb" &&
            name !== "premultiplyAlpha"
        )
            refuse(site, `loadTexture2D's ${name} is not reached yet.`);
        if (typeof field !== "boolean")
            refuse(site, `loadTexture2D's ${name} takes a boolean.`);
        settings[name] = field;
        record(name, field);
    }
    return { settings, loaderOptions };
}

/**
 * Whether `createSceneContext`'s options keep its default render task, the
 * pin's `options?.defaultRenderTask !== false`: generation's choice, or
 * undefined for a boolean the run decides. Options other than an object
 * literal, or a choice of another type, are not reached yet.
 */
export function sceneDefaultRenderTask(
    options: IrExpression | undefined,
): boolean | undefined {
    if (!options) return true;
    const object = unview(options);
    if (object.kind === "constant" && object.value === undefined) return true;
    if (object.kind === "local" && !object.local.reassigned) {
        const init = localInitializer(object.local);
        if (init) return sceneDefaultRenderTask(init);
    }
    if (object.kind === "conditional") {
        const left = sceneDefaultRenderTask(object.then);
        const right = sceneDefaultRenderTask(object.otherwise);
        return left !== undefined && left === right ? left : undefined;
    }
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createSceneContext's options are an object literal here.",
        );
    for (const field of object.layout.fields)
        if (field.name !== "defaultRenderTask")
            refuse(
                options.node,
                `createSceneContext has no option '${field.name}'.`,
            );
    const choice = objectField(options, "defaultRenderTask");
    if (!choice) return true;
    const known = generationValue(choice);
    if (known === undefined) return true;
    if (typeof known === "boolean") return known;
    if (known !== UNKNOWN_AT_GENERATION || !holdsOnly(choice.type, ["boolean"]))
        refuse(
            choice.node,
            "createSceneContext's defaultRenderTask is a boolean here.",
        );
    return undefined;
}

/** The texture options a post-process pass or composite binds after its source. */
function postProcessTextures(name: string): readonly string[] {
    return (
        postProcessEffect(name)?.extraTextures ??
        postProcessComposite(name)?.extraTextures ??
        []
    );
}

/**
 * A frame-graph task's descriptor, an object literal, as generation knows
 * it (`TaskDescriptor`): a value it does not know refuses where the pass
 * composition takes it.
 */
export function reachedTaskDescriptor(
    options: IrExpression,
    enumMember: PinnedEnumMember,
    skipStaticNames?: ReadonlySet<string>,
): TaskDescriptor {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "A frame-graph task's descriptor is an object literal here.",
        );
    const known = (
        name: string,
    ): {
        value: IrExpression;
        known: GenerationValue | typeof UNKNOWN_AT_GENERATION;
    } => {
        const value =
            objectField(options, name) ??
            refuse(options.node, `Frame-graph task requires ${name}.`);
        return { value, known: generationValue(value) };
    };
    return {
        fail: refuse,
        site: options.node,
        names: object.layout.fields
            .map((field) => field.name)
            .filter((n) => !skipStaticNames?.has(n)),
        property: (name) => objectField(options, name)?.node,
        knownString: (name) => {
            const { value, known: text } = known(name);
            return typeof text === "string"
                ? text
                : refuse(
                      value.node,
                      `A frame-graph task's ${name} is a string generation knows here.`,
                  );
        },
        generationString: (name) => {
            const text = known(name).known;
            return typeof text === "string" ? text : undefined;
        },
        knownNumber: (name, label) => {
            const { value, known: number } = known(name);
            return typeof number === "number"
                ? number
                : refuse(
                      value.node,
                      `${label} is a number generation knows here.`,
                  );
        },
        generationNumber: (name) => {
            const number = known(name).known;
            return typeof number === "number" ? number : undefined;
        },
        isObject: (name) => unview(known(name).value).kind === "object",
        optionValue: (name, label, kind) => {
            const { value, known: option } = known(name);
            return knownOptionValue(value, option, label, kind, enumMember);
        },
        namesTarget: (name) => {
            const value = objectField(options, name);
            const target = value && generationValue(value);
            return (
                value !== undefined && target !== undefined && target !== null
            );
        },
        enumMember: (name, enumName) => {
            const { value } = known(name);
            return (
                enumMember(value, enumName) ??
                refuse(
                    value.node,
                    `A frame-graph task's ${name} is a member of the pin's ${enumName} generation knows here.`,
                )
            );
        },
        object: (name) => reachedTaskDescriptor(known(name).value, enumMember),
        elements: (name) => {
            const { value } = known(name);
            const array = unview(value);
            if (
                array.kind !== "array" ||
                array.elements.some((element) => element.spread)
            )
                return refuse(
                    value.node,
                    `A frame-graph task's ${name} is an array literal here.`,
                );
            return array.elements.map((element) => {
                if (
                    engineCallName(element.value) ===
                    "createEnvironmentSpecularTextureDescription"
                ) {
                    const node = element.value.node;
                    const synthetic: TaskDescriptor = {
                        fail: refuse,
                        site: node,
                        names: ["type"],
                        property: (field) =>
                            field === "type" ? node : undefined,
                        knownString: () =>
                            refuse(
                                node,
                                "Environment specular description has no string field.",
                            ),
                        knownNumber: () =>
                            refuse(
                                node,
                                "Environment specular description has no numeric field.",
                            ),
                        generationNumber: () => undefined,
                        isObject: () => false,
                        optionValue: () =>
                            refuse(
                                node,
                                "Environment specular description has no option value.",
                            ),
                        namesTarget: () => false,
                        enumMember: (field, enumName) =>
                            field === "type" &&
                            enumName === "GeometryTextureType"
                                ? "ENVIRONMENT_SPECULAR"
                                : refuse(
                                      node,
                                      `Unexpected enum ${enumName} on environment specular description.`,
                                  ),
                        object: () =>
                            refuse(
                                node,
                                "Environment specular description has no nested object.",
                            ),
                        elements: () =>
                            refuse(
                                node,
                                "Environment specular description has no elements.",
                            ),
                    };
                    return synthetic;
                }
                return reachedTaskDescriptor(element.value, enumMember);
            });
        },
    };
}

/**
 * A pinned factory option of the shape its config declares, from the value
 * generation knows.
 */
function knownOptionValue(
    value: IrExpression,
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    label: string,
    kind: PinnedOptionKind,
    enumMember: PinnedEnumMember,
): PostProcessOptionValue {
    const fail = (shape: string): never =>
        refuse(value.node, `${label} is ${shape} generation knows here.`);
    const number = (lane: unknown): number =>
        typeof lane === "number" ? lane : fail("a number");
    switch (kind.kind) {
        case "triple":
            return Array.isArray(known)
                ? known.map(number)
                : fail("a numeric triple");
        case "vector":
        case "viewport": {
            const fields =
                kind.kind === "vector"
                    ? ["x", "y"]
                    : ["x", "y", "width", "height"];
            if (
                !isGenerationRecord(known) ||
                Object.keys(known).length !== fields.length ||
                !fields.every((field) => field in known)
            )
                return fail(`a ${kind.kind}, exactly ${fields.join(", ")},`);
            const lane = (field: string) => number(known[field]);
            return kind.kind === "vector"
                ? { x: lane("x"), y: lane("y") }
                : {
                      x: lane("x"),
                      y: lane("y"),
                      width: lane("width"),
                      height: lane("height"),
                  };
        }
        case "boolean":
            return typeof known === "boolean" ? known : fail("a boolean");
        case "string":
            return typeof known === "string" ? known : fail("a string");
        case "enum": {
            const member = enumMember(value, kind.name);
            return member === undefined
                ? fail(`a member of the pin's ${kind.name}`)
                : { pinnedEnum: kind.name, member };
        }
        case "number":
            return number(known);
    }
}

/**
 * A frame-graph task's descriptor as emission spells it at run time
 * (`TaskSpellings`): `targets` the render-target options naming a target,
 * `known` the spellings the reach settled at generation.
 */
export function spelledTaskDescriptor(
    bag: SpelledField,
    targets: ReadonlySet<string>,
    known: Partial<Pick<TaskSpellings, "sampleCount">> = {},
): TaskSpellings {
    const field = (name: string) =>
        bag.field?.(name) ?? bag.fail(`The task's ${name} is not spelled.`);
    const spelled = (spelling: string | undefined, name: string) =>
        spelling ?? bag.fail(`The task's ${name} is not spelled here.`);
    const targetCpp = (entry: SpelledField): string => {
        if (entry.handle === "render-target") return entry.cpp;
        const boxed = entry.boxed?.();
        if (boxed)
            return `bbl::ir::unbox_engine<bbl::RenderTargetHandle>(${boxed}, "a render-target")`;
        return entry.cpp;
    };
    return {
        texture: (name) => renderTextureFieldCpp(field(name)),
        target: (name) =>
            targets.has(name)
                ? targetCpp(field(name))
                : "bbl::RenderTargetHandle{}",
        sourceTarget: (name) => targetCpp(field(name)),
        camera: (name) => field(name).cpp,
        light: (name) => {
            const owner = field(name).owner?.();
            return owner?.handle === "light"
                ? owner.cpp
                : bag.fail(
                      `${name} must be a light's own direction or an {x, y, z} literal.`,
                  );
        },
        task: (name) => field(name).cpp,
        condition: (name) => spelled(field(name).boolean?.(), name),
        string: (name) => spelled(field(name).text?.(), name),
        number: (name, lane) =>
            spelled(field(name).field?.(lane)?.number?.(), `${name}.${lane}`),
        sampleCount:
            known.sampleCount ??
            ((name) =>
                bag.fail(`The task's ${name} is a count generation knows.`)),
        color4: (name) => clearColorCpp(field(name)),
    };
}

/** The light's shadow generator, where a store gave it one. */
export function lightShadowGenerator(light: ObjectFacts): Reached | undefined {
    const index = light.lightIdentity?.shadowGeneratorIndex;
    return index === undefined
        ? undefined
        : { kind: "shadow-generator", index };
}

/**
 * A shadow generator factory's options (an object literal of its row's
 * names) as the reach decides them: what generation knows of each, and the
 * sizes of the artifacts generation makes from them, which their row
 * decides (`shadowGeneratorOptionCpp`); where a conditional spread
 * decides some (`conditionalOptionLiteral`), its test and each arm's.
 */
export type ShadowGeneratorOptions =
    | {
          readonly known: ReadonlyMap<
              string,
              GenerationValue | typeof UNKNOWN_AT_GENERATION
          >;
          readonly sizes: Record<string, number>;
      }
    | {
          readonly sizes: Record<string, number>;
          readonly then: ShadowGeneratorOptions;
          readonly otherwise: ShadowGeneratorOptions;
      };

/** The options a run-time test selects between may not decide generated artifacts (`CONDITIONAL_OPTIONS.fixed`). */
function shadowFixedOptions(spec: ShadowGeneratorFactory): readonly string[] {
    return [...spec.generationResolved, "forceRefreshEveryFrame"];
}

export function shadowGeneratorOptions(
    spec: ShadowGeneratorFactory,
    options: IrExpression | undefined,
): ShadowGeneratorOptions {
    if (!options) return { known: new Map(), sizes: {} };
    const conditional = conditionalOptionLiteral(options);
    const literal: OptionLiteral =
        conditional ??
        (unview(options).kind === "object"
            ? { fields: objectFields(options)! }
            : refuse(
                  options.node,
                  `${spec.article}'s options are an object literal here.`,
              ));
    // A value only one arm holds is spelled where its arm is selected.
    const shared = (value: IrExpression, other: OptionLiteral): boolean =>
        "fields" in other
            ? [...other.fields.values()].includes(value)
            : shared(value, other.then) && shared(value, other.otherwise);
    const decide = (
        each: OptionLiteral,
        other: OptionLiteral | undefined,
    ): ShadowGeneratorOptions => {
        if (!("fields" in each)) {
            if (hasEffects(each.condition, false))
                refuse(each.condition.node, CONDITIONAL_OPTIONS.predicate);
            const then = decide(each.then, each.otherwise);
            const otherwise = decide(each.otherwise, each.then);
            for (const name of new Set([
                ...Object.keys(then.sizes),
                ...Object.keys(otherwise.sizes),
            ]))
                if (then.sizes[name] !== otherwise.sizes[name])
                    refuse(options.node, CONDITIONAL_OPTIONS.fixed(name));
            return { sizes: then.sizes, then, otherwise };
        }
        const known = new Map<
            string,
            GenerationValue | typeof UNKNOWN_AT_GENERATION
        >();
        const sizes: Record<string, number> = {};
        const names = [...spec.options, ...(spec.unread ?? [])];
        for (const [name, value] of closedFields(each.fields, names, (name) =>
            refuse(options.node, `${spec.article} has no option '${name}'.`),
        )) {
            if (other && !shared(value, other) && hasEffects(value, false))
                refuse(value.node, CONDITIONAL_OPTIONS.plainValues);
            const generation = generationValue(value);
            known.set(name, generation);
            // What generation decides, decided now; the rest is the run's.
            if (shadowFixedOptions(spec).includes(name))
                shadowGeneratorOptionCpp(
                    spec,
                    name,
                    shadowOptionSource(generation, (message) =>
                        refuse(value.node, message),
                    ),
                    sizes,
                );
        }
        return { known, sizes };
    };
    return decide(literal, undefined);
}

/**
 * A shadow generator option for its row's spelling: what generation knows
 * of it, and its run-time spellings from `field`, the operand emission
 * spells (none where the reach decides it).
 */
function shadowOptionSource(
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    fail: (message: string) => never,
    field?: SpelledField,
): ShadowOptionSource {
    const run = (spelling: (() => string) | undefined) =>
        spelling?.() ?? fail("This option is not spelled at run time here.");
    return {
        knownBoolean: () => (typeof known === "boolean" ? known : undefined),
        knownNumber: () => (typeof known === "number" ? known : undefined),
        count: () =>
            typeof known === "number"
                ? positiveCountLiteral(known, fail)
                : fail("Expected a positive integer literal."),
        number: () => run(field?.number),
        condition: () => run(field?.boolean),
        fail,
    };
}

/**
 * A shadow generator's creation: its options' struct over the row's
 * defaults, an option generation does not know bound first, in source
 * order, as the options evaluate before the call; one the factory never
 * reads evaluated and dropped. Under a conditional spread, each arm's
 * options resolve apart and the spread's test selects those that differ
 * (`resolvedBagOptions`), an option both arms read bound once.
 */
export function shadowGeneratorCpp(
    spec: ShadowGeneratorFactory,
    options: ShadowGeneratorOptions,
    bag: SpelledField | undefined,
    esmIndex: string | undefined,
    prefix: string,
    create: (struct: string) => string,
    fail: (message: string) => never,
): string {
    const bindings: string[] = [];
    const bound = new Map<string, string>();
    const resolveArm = (
        each: ShadowGeneratorOptions,
        literal: SpelledField | undefined,
    ): Record<string, string> => {
        if (!("known" in each)) {
            const arms = literal?.arms;
            if (!arms)
                return fail(
                    `${spec.article}'s conditional options are not spelled here.`,
                );
            return selectConditionalOptions(
                conditionalTestCpp(arms.condition),
                resolveArm(each.then, arms.then),
                resolveArm(each.otherwise, arms.otherwise),
                shadowFixedOptions(spec),
                fail,
            );
        }
        const resolved: Record<string, string> = { ...spec.defaults };
        if (esmIndex !== undefined) resolved["esmIndex"] = esmIndex;
        for (const name of literal?.names ?? []) {
            const field = literal?.field?.(name);
            const known = each.known.get(name);
            if (!field || known === undefined) continue;
            const runTime = known === UNKNOWN_AT_GENERATION;
            if (spec.unread?.includes(name)) {
                if (runTime && !bound.has(field.cpp)) {
                    bound.set(field.cpp, "");
                    bindings.push(`static_cast<void>(${field.cpp});`);
                }
                continue;
            }
            const spelled = shadowGeneratorOptionCpp(
                spec,
                name,
                shadowOptionSource(known, field.fail, field),
                {},
            );
            if (!runTime) {
                resolved[name] = spelled;
                continue;
            }
            let local = bound.get(spelled);
            if (local === undefined) {
                // Its option's name, numbered where an arm binds another value under it.
                const taken = new Set(bound.values());
                local = `${prefix}_${name}`;
                for (let each = 1; taken.has(local); each++)
                    local = `${prefix}_${name}_${each}`;
                bound.set(spelled, local);
                bindings.push(`const auto ${local} = ${spelled};`);
            }
            resolved[name] = local;
        }
        return resolved;
    };
    const resolved = resolveArm(options, bag);
    const struct = `${spec.optionsStruct}{${spec.emitted
        .map((name) => {
            // Every option has its row's default; the ESM row's ordinal is set above.
            const spelled = resolved[name];
            if (spelled === undefined)
                throw new Error(`${spec.article} has no default for ${name}.`);
            return spelled;
        })
        .join(", ")}}`;
    const creation = create(struct);
    return bindings.length === 0
        ? creation
        : `[&] { ${bindings.join(" ")} return ${creation}; }()`;
}

/**
 * The `createPbrMaterial` props emission evaluates at run time: each a
 * statement binding a local of the creation's block from the field, in
 * the props' source order, and the bound textures by slot.
 */
export interface PbrRunTimeProps {
    readonly bindings: {
        readonly field: string;
        readonly statement: (value: SpelledField) => string;
    }[];
    readonly textures: PbrSlotTextures;
}

/**
 * `createPbrMaterial`'s `baseColorFactor`: four channels generation knows,
 * or a fresh array's four channels, each bound at run time: an array
 * literal's, or the one a conditional of two array literals chooses,
 * directly or through a local no read changes. The pin keeps the array by
 * identity; a fresh literal no one writes keeps its channels, so they are
 * the factor. Another array, which the program may go on writing, is not
 * reached yet.
 */
function pbrBaseColorFactor(
    factor: IrExpression | undefined,
    prefix: string,
    bindings: PbrRunTimeProps["bindings"],
): PbrMaterialOptionValues["baseColorFactor"] {
    if (!factor) return undefined;
    const fresh = (expression: IrExpression): boolean => {
        const literal = unview(expression);
        if (literal.kind !== "array") return false;
        if (!literal.elements.some((element) => element.spread)) {
            return literal.elements.length === 4;
        }
        return literal.elements.length > 0;
    };
    const chosen = unview(factor);
    // A local never reassigned declared with one, which no read changes
    // (`givesDeclared`): the array the pin keeps holds its channels.
    const declared =
        chosen.kind === "local" &&
        !chosen.local.reassigned &&
        givesDeclared(chosen.local)
            ? localInitializer(chosen.local)
            : undefined;
    const literal = declared ? unview(declared) : chosen;
    if (
        !fresh(literal) &&
        !(
            literal.kind === "conditional" &&
            fresh(literal.then) &&
            fresh(literal.otherwise)
        )
    )
        return refuse(
            factor.node,
            "createPbrMaterial's baseColorFactor is an array literal of four channels here.",
        );
    const color = (channels: readonly string[]) =>
        `bbl::Color4{${channels.join(", ")}}`;
    const value = generationValue(declared ?? factor);
    const known =
        value === UNKNOWN_AT_GENERATION ? undefined : numberLanes(value, 4);
    if (known && isFourChannels(known) && known.every(Number.isFinite))
        return {
            cpp: color(known.map(floatLiteral)),
            storageCpp: "{}",
            value: known,
        };
    const local = `${prefix}_baseColorFactor`;
    bindings.push({
        field: "baseColorFactor",
        // An array literal's channels each; the array a conditional chose,
        // bound once, read channel by channel.
        statement: (value) => {
            const channels = value.elements?.();
            if (channels)
                return channels
                    .map(
                        (channel, index) =>
                            `const double ${local}_${index} = ${channel.number?.() ?? channel.fail("A base colour channel is not a number here.")};`,
                    )
                    .join(" ");
            const chosen = `${local}_value`;
            const listCpp = value.numberList?.(4);
            if (listCpp) {
                return [
                    `const auto ${chosen} = ${listCpp};`,
                    ...[0, 1, 2, 3].map(
                        (index) =>
                            `const double ${local}_${index} = ${chosen}[${index}];`,
                    ),
                ].join(" ");
            }
            const readsLocal = unview(factor).kind === "local";
            return [
                evaluatedOnceCpp(
                    "bbl::ir::Value",
                    chosen,
                    value.boxed?.() ??
                        value.fail(
                            "The base colour factor is not held as a value here.",
                        ),
                    { isConst: true, copyVariable: readsLocal },
                ),
                ...[0, 1, 2, 3].map(
                    (index) =>
                        `const double ${local}_${index} = bbl::ir::to_number(bbl::ir::element(${chosen}, ${index}.0));`,
                ),
            ].join(" ");
        },
    });
    return {
        cpp: color(
            [0, 1, 2, 3].map(
                (index) => `static_cast<float>(${local}_${index})`,
            ),
        ),
        storageCpp: "{}",
    };
}

/** Four lanes: a colour's channels. */
function isFourChannels(
    lanes: readonly number[],
): lanes is [number, number, number, number] {
    return lanes.length === 4;
}

/**
 * A created PBR material: the props emission evaluates at run time bound
 * first, in source order, as the props evaluate before the call; the
 * creation from the decided options (`pbrMaterialOptionsCpp`); then its
 * textures attached and its own settings (`pbrMaterialSettings`).
 */
export function createdPbrMaterialCpp(
    engine: string,
    decided: DecidedPbrMaterialOptions,
    runTime: PbrRunTimeProps,
    /** The props, absent where the call takes none (and binds nothing). */
    props: SpelledField | undefined,
    create: (options: string) => string,
    /** What attaches to the created material first (its plugins'). */
    attach?: (engine: string, material: string) => string,
): string {
    const { textures } = runTime;
    const creation = create(pbrMaterialOptionsCpp(decided));
    // A run-time binding is a field of the props, so props are present.
    const bindings =
        runTime.bindings.length === 0 || props === undefined
            ? []
            : (
                  props.names ??
                  props.fail(
                      "createPbrMaterial's props are not an object literal here.",
                  )
              ).flatMap((name) =>
                  runTime.bindings
                      .filter((binding) => binding.field === name)
                      .map((binding) =>
                          binding.statement(
                              props.field?.(name) ??
                                  props.fail(
                                      `createPbrMaterial's ${name} is not spelled.`,
                                  ),
                          ),
                      ),
              );
    const settings = [
        ...(attach ? [attach] : []),
        ...pbrMaterialSettings(decided, textures),
    ];
    if (bindings.length === 0 && settings.length === 0) return creation;
    const material = "created_pbr_material";
    return `[&] { ${bindings.join(" ")} auto ${material} = ${creation}; ${settings.map((setting) => setting(engine, material)).join(" ")} return ${material}; }()`;
}

/**
 * `loadHdrEnvironment`'s options generation knows, each the pin's default
 * where omitted (`hdrEnvironmentRefusal` judges them).
 */
export function hdrEnvironmentOptions(
    value: IrExpression | undefined,
    site: ts.Node,
): HdrEnvironmentLoadOptions {
    if (!value) return NO_HDR_ENVIRONMENT_OPTIONS;
    const known = knownOptionRecord(
        generationValue(value),
        HDR_ENVIRONMENT_OPTION_NAMES,
        () =>
            refuse(
                value.node,
                "loadHdrEnvironment's options are not an object generation knows here.",
            ),
        (name) => refuse(site, `loadHdrEnvironment has no option ${name}.`),
    );
    const number = (name: string): number | undefined => {
        const field = known[name];
        if (field !== undefined && typeof field !== "number")
            refuse(site, `loadHdrEnvironment's ${name} takes a number.`);
        return field;
    };
    const flag = (name: string): boolean => {
        const field = known[name];
        if (field !== undefined && typeof field !== "boolean")
            refuse(site, `loadHdrEnvironment's ${name} takes a boolean.`);
        return field ?? false;
    };
    const size = number("skyboxSize");
    const position = known.skyboxPosition;
    const lanes = position === undefined ? undefined : vectorLanes(position);
    if (position !== undefined && !lanes)
        refuse(
            site,
            "loadHdrEnvironment's skyboxPosition takes three numbers.",
        );
    const skipSkybox = flag("skipSkybox");
    return {
        faceSize: number("faceSize") ?? NO_HDR_ENVIRONMENT_OPTIONS.faceSize,
        useCubemapSkybox: skipSkybox ? false : flag("useCubemapSkybox"),
        skipGround: flag("skipGround"),
        ...(size === undefined ? {} : { skyboxSize: doubleLiteral(size) }),
        ...(lanes
            ? {
                  skyboxPosition: `bbl::Vec3d{${lanes.map(doubleLiteral).join(", ")}}`,
              }
            : {}),
    };
}

/**
 * `loadDdsEnvironment`'s options generation knows: its `brdfUrl`, and the
 * skip flags the pin accepts and never acts on.
 */
export function ddsEnvironmentBrdfUrl(
    value: IrExpression | undefined,
    site: ts.Node,
): string {
    if (!value) return "";
    const known = generationValue(value);
    if (!isGenerationRecord(known))
        return refuse(
            value.node,
            "loadDdsEnvironment's options are not an object generation knows here.",
        );
    for (const [name, field] of Object.entries(known))
        if (
            !DDS_ENVIRONMENT_OPTION_NAMES.includes(name) ||
            (name === "brdfUrl"
                ? typeof field !== "string"
                : typeof field !== "boolean")
        )
            refuse(
                site,
                `loadDdsEnvironment's ${name} is not an option it takes so.`,
            );
    return typeof known.brdfUrl === "string" ? known.brdfUrl : "";
}

/** `loadEnvironment`'s options, as generation knows them; refuses others. */
export function environmentOptions(
    value: IrExpression | undefined,
    site: ts.Node,
    /** Whether its brdfUrl is the run's, looked up among packaged files. */
    runtimeBrdf = false,
): EnvironmentLoadOptions {
    if (!value) return NO_ENVIRONMENT_OPTIONS;
    const fields = knownOptionRecord(
        runtimeBrdf ? knownFieldsBut(value, "brdfUrl") : generationValue(value),
        ENVIRONMENT_OPTION_NAMES,
        () =>
            refuse(
                value.node,
                "loadEnvironment's options are not an object generation knows here.",
            ),
        (name) => refuse(site, `loadEnvironment has no option ${name}.`),
    );
    const text = (name: string): string => {
        const field = fields[name];
        if (field === undefined) return "";
        if (typeof field !== "string")
            refuse(site, `loadEnvironment's ${name} takes a URL.`);
        return field;
    };
    const flag = (name: string): boolean => {
        const field = fields[name];
        if (field === undefined) return false;
        if (typeof field !== "boolean")
            refuse(site, `loadEnvironment's ${name} takes a boolean.`);
        return field;
    };
    const size = fields.skyboxSize;
    if (size !== undefined && typeof size !== "number")
        refuse(site, "loadEnvironment's skyboxSize takes a number.");
    return {
        groundTextureUrl: text("groundTextureUrl"),
        skyboxUrl: text("skyboxUrl"),
        skyboxSize:
            size === undefined
                ? NO_ENVIRONMENT_OPTIONS.skyboxSize
                : `std::optional<double>{${doubleLiteral(size)}}`,
        brdfUrl: text("brdfUrl"),
        skipSkybox: flag("skipSkybox"),
        skipGround: flag("skipGround"),
    };
}

/**
 * A descriptor's `GPUBlendState` generation knows: its color and alpha
 * components' literals (`blendStateOf`).
 */
export function knownBlendState(
    blend: GenerationValue,
    fail: (message: string) => never,
): CompiledBlendState {
    if (
        !isGenerationRecord(blend) ||
        !Object.keys(blend).every((key) => key === "color" || key === "alpha")
    )
        return fail("A blend state requires color and alpha components.");
    return blendStateOf((side) => {
        const component = knownOptionRecord(
            blend[side],
            ["operation", "srcFactor", "dstFactor"],
            () => fail(`A blend state requires ${side}.`),
            () =>
                fail(
                    "Blend components accept operation, srcFactor and dstFactor.",
                ),
        );
        const literal = (name: "operation" | "srcFactor" | "dstFactor") => {
            const value = component[name];
            return value === undefined || typeof value === "string"
                ? value
                : fail(`A blend component's ${name} is a string literal.`);
        };
        return {
            operation: literal("operation"),
            srcFactor: literal("srcFactor"),
            dstFactor: literal("dstFactor"),
        };
    }, fail);
}

/** A render-target texture's `rt` and `texture`: its target, and the texture it renders. */
export function renderTargetTextureMember(
    owner: Extract<Reached, { kind: "render-target-texture" }>,
    name: string,
): Reached | undefined {
    return name === "rt"
        ? { kind: "render-target", signature: owner.signature }
        : name === "texture"
          ? { kind: "texture", storage: "render" }
          : undefined;
}

/**
 * A uniform setter (`SHADER_UNIFORM_WRITE_LANES`) on a shader material
 * the reach knows, by a name generation knows: the write to the slot
 * generation resolves (`shaderUniformSlot`). Any other write stays by name, which the native runtime
 * resolves.
 */
export function uniformSlotWrite(
    state: ReachState,
    call: IrExpression,
    material: Reached | undefined,
    setter: keyof typeof SHADER_UNIFORM_WRITE_LANES,
): void {
    const name = argument(call, 1);
    const known = name && generationValue(name);
    if (material?.kind !== "material") return;
    const variant = material.value.shaderVariant;
    if (variant === undefined || typeof known !== "string") return;
    const slot = shaderUniformSlot(
        state.sceneManifest,
        variant,
        known,
        SHADER_UNIFORM_WRITE_LANES[setter],
        call.node,
        (message) => refuse(call.node, message),
    );
    const sceneMaterialSlot = material.value.sceneMaterialSlot;
    // Lanes generation knows: an array literal's, or a Float32Array's
    // built from one, which stores each lane at float precision.
    const given = argument(call, 2);
    const read = given && unview(given);
    const source =
        read?.kind === "new-intrinsic" &&
        read.name === "Float32Array" &&
        read.arguments.length === 1 &&
        !read.arguments[0]!.spread
            ? read.arguments[0]!.value
            : read;
    const knownValue = source && generationValue(source);
    const lanes =
        slot.count > 1
            ? numberLanes(knownValue, slot.count)?.map(floatLiteral)
            : undefined;
    // A value typed as a tuple of exactly the uniform's lanes, read lane
    // by lane at run time.
    const typedLanes =
        slot.count > 1 &&
        given !== undefined &&
        fixedTupleElements(
            state.checker,
            state.checker.getNonNullableType(given.type),
        )?.length === slot.count;
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                setter,
                sceneMaterialSlot,
                slot.offset,
                slot.count,
                lanes ?? null,
                typedLanes,
            ),
            (engine, [target, , value]) => {
                const targetCpp = materialHandleCpp(target);
                if (!lanes && value && slot.count > 1 && !value.elements?.()) {
                    const fallback = value.lanes?.(slot.count) ?? undefined;
                    if (fallback) {
                        return shaderUniformSlotWriteCpp(
                            engine,
                            targetCpp,
                            sceneMaterialSlot,
                            slot.offset,
                            fallback.map(
                                (lane) => `static_cast<float>(${lane})`,
                            ),
                        );
                    }
                    const listCpp =
                        value.numberList?.(slot.count) ??
                        (value.boxed
                            ? `bbl::ir::number_list(${value.boxed()}, ${slot.count}, "a ${slot.count}-lane shader uniform")`
                            : undefined);
                    if (listCpp) {
                        const laneExprs = Array.from(
                            { length: slot.count },
                            (_, i) => `static_cast<float>(_bbl_u[${i}])`,
                        );
                        return `[&](const auto& _bbl_u) { ${shaderUniformSlotWriteCpp(
                            engine,
                            targetCpp,
                            sceneMaterialSlot,
                            slot.offset,
                            laneExprs,
                        )}; }(${listCpp})`;
                    }
                }
                return shaderUniformSlotWriteCpp(
                    engine,
                    targetCpp,
                    sceneMaterialSlot,
                    slot.offset,
                    lanes ??
                        (value
                            ? typedLanes && !value.elements
                                ? (
                                      value.lanes?.(slot.count) ??
                                      value.fail(
                                          `${setter}'s value is not held as an array here.`,
                                      )
                                  ).map((lane) => `static_cast<float>(${lane})`)
                                : uniformComponentsFromBag(value, slot.count)
                            : refuse(call.node, `${setter} takes a value.`)),
                );
            },
        ),
    );
}

function materialHandleCpp(target: SpelledField | undefined): string {
    if (!target) return "";
    return target.handle === "material"
        ? target.cpp
        : `bbl::ir::unbox_engine<bbl::MaterialHandle>(${target.cpp}, "a material")`;
}

/**
 * `setShaderTexture` on a shader material whose program the reach
 * knows, by a name generation knows: the sampler slot its program
 * declares the name at (`shaderTextureSlot`);
 * otherwise the operation's run-time lookup by name.
 */
export function textureSlotWrite(
    state: ReachState,
    call: IrExpression,
    material: Reached | undefined,
): void {
    const name = argument(call, 1);
    const known = name && generationValue(name);
    if (material?.kind !== "material") return;
    const variant = material.value.shaderVariant;
    if (variant === undefined || typeof known !== "string") return;
    const slot = shaderTextureSlot(
        state.sceneManifest,
        variant,
        known,
        call.node,
        (message) => refuse(call.node, message),
    );
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey("setShaderTexture", slot),
            (engine, [target, , texture]) => {
                if (!texture)
                    refuse(call.node, "setShaderTexture takes a texture.");
                const textureCpp = storedTextureOperandCpp(texture);
                return shaderStoredTextureCpp(
                    engine,
                    materialHandleCpp(target),
                    `${slot}u`,
                    textureCpp,
                );
            },
        ),
    );
}

/**
 * `createTexture2DFromPixels`'s pixels, a scene module's zero-argument
 * producer generation runs and bakes (`pixelsAssetSource`), prepared
 * as its packaged path, or a run-time Uint8Array, which engine emission
 * spells (`pixels`); and its sampler and sRGB options generation
 * knows, prepared.
 */
export function pixelsTexture(
    state: ReachState,
    call: IrExpression,
    volume = false,
): PixelsTextureSource | undefined {
    const opName = volume
        ? "createTexture3DFromPixels"
        : "createTexture2DFromPixels";
    const pixels = argument(call, 1);
    if (!pixels) return refuse(call.node, `${opName} takes its pixels.`);
    const produced = unview(pixels);
    const isRuntimePixels =
        libraryName(state.checker.getNonNullableType(pixels.type)) ===
        "Uint8Array";
    // A zero-argument producer generation runs when the program lies inside
    // the repository; otherwise, or when taking arguments, a Uint8Array
    // producer runs with the program as its run-time pixels.
    const reference =
        produced.kind === "call" &&
        produced.arguments.length === 0 &&
        (hasExecutedModuleRoot(state.moduleReferences) || !isRuntimePixels)
            ? executedModule(state, produced)
            : undefined;
    // A baked producer's source and the size generation knows, which a
    // particle system's atlas partitions by (the `pixelsTexture`
    // record); run-time pixels carry none.
    let baked: { source: string; output: string } | undefined;
    if (produced.kind === "call" && reference) {
        const asset = state.assetRegistry.registerAsset(
            pixelsAssetSource(reference.module, reference.exportName),
            "pixels",
        );
        state.prepared.set(pixels, assetPathCpp(asset.output));
        baked = asset;
    } else if (
        libraryName(state.checker.getNonNullableType(pixels.type)) !==
        "Uint8Array"
    )
        refuse(
            pixels.node,
            `${opName} takes a scene module's pixel producer generation runs or a Uint8Array.`,
        );
    const [width, height] = [2, 3].map((index) => {
        const size = argument(call, index);
        return size && generationValue(size);
    });
    const source = (
        named: Record<string, string>,
    ): PixelsTextureSource | undefined =>
        baked && typeof width === "number" && typeof height === "number"
            ? {
                  source: baked.source,
                  asset: stringLiteral(baked.output),
                  width,
                  height,
                  options: named,
              }
            : undefined;
    const options = argument(call, volume ? 5 : 4);
    if (!options) return source({});
    const known = generationValue(options);
    if (known === null || typeof known !== "object" || Array.isArray(known))
        return refuse(
            options.node,
            `${opName}'s options are not an object generation knows here.`,
        );
    const fail = (message: string): never => refuse(options.node, message);
    const named = pixelsTextureNamedOptions(
        Object.entries(known).map(
            ([field, value]) =>
                [
                    field,
                    typeof value === "string" || typeof value === "boolean"
                        ? value
                        : undefined,
                ] as const,
        ),
        fail,
        opName,
    );
    state.prepared.set(options, pixelsTextureOptionsCpp(named, fail, opName));
    return source(named);
}

/**
 * A post-process pass's or composite's `outputTexture` read on what
 * the reach knows of its owner, recorded for emission (`taskTargets`).
 */
export function taskTargetRead(
    state: ReachState,
    owner: Reached | undefined,
    read: IrExpression & { kind: "property" },
): void {
    if (owner?.kind === "post-process-task" && read.name === "outputTexture")
        state.taskTargets.set(read, postProcessOutputTargetCpp);
    if (owner?.kind === "ssr-task" && read.name === "outputTexture")
        state.taskTargets.set(read, ssrOutputTargetCpp);
    if (owner?.kind === "ssr-composite-task" && read.name === "outputTexture")
        state.taskTargets.set(read, ssrCompositeOutputTargetCpp);
    if (owner?.kind === "msaa-resolve-task" && read.name === "outputTexture")
        state.taskTargets.set(
            read,
            (engine, task) =>
                `${recordAt(`${engine}.frame_tasks`, task)}.msaa_resolve.output_target`,
        );
    if (owner?.kind === "msaa-resolve-task" && read.name === "depthTexture")
        state.taskTargets.set(
            read,
            (engine, task) =>
                `${recordAt(`${engine}.frame_tasks`, task)}.msaa_resolve.depth_target`,
        );
    // A screen-space task's output or stable target (`SCREEN_SPACE_TASK`).
    const intrinsic =
        owner?.kind === "screen-space-task"
            ? owner.manifest.intrinsic
            : undefined;
    if (
        intrinsic &&
        (read.name === "outputTexture" ||
            read.name === screenSpaceFacts(intrinsic).stableTexture)
    )
        state.taskTargets.set(
            read,
            (engine, task) =>
                SCREEN_SPACE_TASK.targetCpp(
                    engine,
                    intrinsic,
                    task,
                    read.name,
                ) ?? refuse(read.node, `${read.name} is no target here.`),
        );
}

/**
 * A composite's scalar a program reads or writes at `site`, where it has
 * an accessor pair (`compositeScalarAccessors`):
 * recorded, its accessor spelled there; false for another member.
 */
export function compositeScalar(
    state: ReachState,
    composite: PostProcessCompositeManifest,
    name: string,
    site: IrExpression,
): boolean {
    if (
        !compositeScalarAccessors(composite.intrinsic, [name]).some(
            (accessor) => accessor.property === name,
        )
    )
        return false;
    state.sceneManifest.recordCompositeScalarAccess(composite, name);
    state.storeSpellings.set(site, {
        kind: STORE_SPELLING_KIND.compositeScalar,
        compositeIndex: composite.compositeIndex,
    });
    return true;
}

/** A slot's value read out of run order: a render target a task publishes is recorded (`taskTargetRead`). */
function slotTarget(state: ReachState, value: IrExpression): void {
    const read = unview(value);
    if (read.kind === "property")
        taskTargetRead(state, state.walk.runtimeValue(read.object), read);
}

/**
 * The render texture a task publishes that a slot's value reads
 * (`geomTask.geometryDepthTexture`), recorded for emission to spell
 * there (`taskTextures`); undefined for another value.
 */
export function taskTexture(
    state: ReachState,
    value: IrExpression,
): TaskTexture | undefined {
    const read = unview(value);
    const owner =
        read.kind === "property"
            ? state.walk.runtimeValue(read.object)
            : undefined;
    const texture =
        read.kind !== "property"
            ? undefined
            : owner?.kind === "geometry-task"
              ? geometryTaskTexture(owner.manifest, read.name, (message) =>
                    refuse(read.node, message),
                )
              : owner?.kind === "ssao-task" && read.name === "outputTexture"
                ? SSAO_OUTPUT_TEXTURE
                : undefined;
    if (texture) state.taskTextures.set(read, texture);
    return texture;
}

/**
 * An SSAO input a geometry renderer task's attachment fills (a normal or
 * velocity input), checked as a colour slot; with `choice`, a choice
 * only run time makes between one and none (`checked ? normals :
 * undefined`).
 */
export function ssaoGeometryInput(
    state: ReachState,
    value: IrExpression,
    what: string,
    choice: boolean,
): { attachment: GeometryTextureTypeName; known: boolean } {
    const read = unview(value);
    const absent = (arm: IrExpression) => {
        const known = generationValue(arm);
        return known === undefined || known === null;
    };
    const arm =
        choice &&
        read.kind === "conditional" &&
        absent(read.then) !== absent(read.otherwise)
            ? absent(read.then)
                ? read.otherwise
                : read.then
            : undefined;
    const input = arm ?? value;
    const attachment =
        taskTexture(state, input)?.facts.geometryAttachment ??
        refuse(
            input.node,
            `${what} must be a geometry renderer task's attachment.`,
        );
    renderTextureSlot(state, input, what, {
        sampling: "color",
        sources: ["geometry"],
    });
    return { attachment, known: arm === undefined };
}

/**
 * A render-texture slot's value (`describe`): a render target or a texture
 * a task publishes, of those the slot takes (`checkRenderTextureSlot`).
 */
export function renderTextureSlot(
    state: ReachState,
    value: IrExpression,
    describe: string,
    slot: RenderTextureSlot,
): void {
    slotTarget(state, value);
    const texture = taskTexture(state, value);
    if (
        !texture &&
        pinnedHandleKind(state.checker.getNonNullableType(value.type)) !==
            "render-target"
    )
        refuse(
            value.node,
            `${describe} is a render target or a texture a task publishes here.`,
        );
    checkRenderTextureSlot(
        texture?.facts ?? { renderTextureSource: "render-target" },
        describe,
        slot,
        (message) => refuse(value.node, message),
    );
}

/** A slot taking a render target (`describe`): a texture a task publishes is none. */
export function renderTargetSlot(
    state: ReachState,
    value: IrExpression,
    describe: string,
): void {
    slotTarget(state, value);
    if (
        pinnedHandleKind(state.checker.getNonNullableType(value.type)) !==
            "render-target" ||
        taskTexture(state, value)
    )
        refuse(value.node, `${describe} is a render target.`);
}

/** The render-target options of a task descriptor that name a target, a task's texture none. */
export function namedTargets(
    state: ReachState,
    options: IrExpression,
    descriptor: TaskDescriptor,
): ReadonlySet<string> {
    return new Set(
        descriptor.names.filter((each) => {
            const value = objectField(options, each);
            if (value) slotTarget(state, value);
            return (
                value !== undefined &&
                pinnedHandleKind(value.type) === "render-target" &&
                !taskTexture(state, value) &&
                descriptor.namesTarget(each)
            );
        }),
    );
}

/** The spellings of what only the run knows of a render target's descriptor. */
export interface RenderTargetRuntimeSpellings {
    readonly extent?: (name: "width" | "height") => string | undefined;
    readonly runtimeSize?: (
        resolveExtents: boolean,
        alwaysScaledSurface: boolean,
    ) => string;
    readonly samples?: () => string;
    readonly colorFormat?: () => string;
}

/**
 * A render target's descriptor generation knows
 * (`renderTargetOptionsCpp` over the shared tables): fixed
 * extents or the engine's surface, and a sample count of 1 or 4 generation knows, a colour format
 * named or the engine's own (`engine.format`), a depth format. `runTime`
 * spells the parts only the run knows.
 */
export function renderTargetDescriptor(
    state: ReachState,
    bag: IrExpression,
    runTime?: RenderTargetRuntimeSpellings,
    mipmapped = false,
): {
    cpp: string;
    signature: RenderTargetSignature;
    surfaceSized: boolean;
    runTimeSized: boolean;
    runTimeDynamic: boolean;
} {
    const object = unview(bag);
    if (object.kind !== "object")
        return refuse(
            bag.node,
            "A render target's descriptor is not an object literal here.",
        );
    for (const option of object.layout.fields)
        if (!RENDER_TARGET_OPTION_NAMES.includes(option.name))
            refuse(bag.node, RENDER_TARGET_OPTIONS_REFUSAL);
    const tables = {
        fail: refuse,
    };
    const field = (name: string) => objectField(bag, name);
    const text = (name: string) => {
        const value = field(name);
        if (!value) return undefined;
        const known = generationValue(value);
        if (typeof known !== "string")
            refuse(
                value.node,
                `A render target's ${name} is a string generation knows here.`,
            );
        return { key: known, node: value.node };
    };
    const compare = text("depthCompare");
    const clear = field("depthClearValue");
    if (
        clear &&
        generationValue(clear) !== pinnedDepthClearValue(sharedPinnedContext())
    )
        refuse(
            clear.node,
            "Render targets require the pinned default depthClearValue.",
        );
    const samplesField = field("samples");
    const samplesKnown = samplesField
        ? generationValue(samplesField)
        : undefined;
    let runTimeDynamic = false;
    let count: 1 | 4 = 1;
    let samplesCpp: string;
    if (
        samplesField &&
        samplesKnown === UNKNOWN_AT_GENERATION &&
        runTime?.samples
    ) {
        runTimeDynamic = true;
        samplesCpp = runTime.samples();
    } else {
        count = knownSampleCount(state, samplesField, bag.node);
        samplesCpp = `${count}u`;
    }
    const size = field("size");
    const sized = size && unview(size);
    const fixed =
        sized?.kind === "object" &&
        sized.layout.fields.every(
            (each) => each.name === "width" || each.name === "height",
        );
    const unionMembers = (type: ts.Type | undefined): readonly ts.Type[] => {
        if (!type) return [];
        const nonNull = state.checker.getNonNullableType(type);
        return nonNull.isUnion() ? nonNull.types : [nonNull];
    };
    const isPlainSurfaceMember = (member: ts.Type): boolean =>
        pinnedHandleKind(member) === "engine" ||
        isPinnedType(member, ["SurfaceContext"]);
    const isScaledSurfaceMember = (member: ts.Type): boolean => {
        if (isPlainSurfaceMember(member)) return false;
        const surfaceProp = state.checker.getPropertyOfType(member, "surface");
        if (!surfaceProp) return false;
        const propType = state.checker.getNonNullableType(
            state.checker.getTypeOfSymbolAtLocation(surfaceProp, bag.node),
        );
        return isPlainSurfaceMember(propType);
    };
    const isSurfaceMember = (member: ts.Type): boolean =>
        isPlainSurfaceMember(member) || isScaledSurfaceMember(member);
    const sizeMembers = sized ? unionMembers(sized.type) : [];
    const surfaceSized =
        sized !== undefined &&
        ((sized.kind === "local" &&
            state.values.get(sized.local)?.kind === "engine") ||
            state.walk.runtimeValue(sized)?.kind === "engine" ||
            state.walk.runtimeValue(sized)?.kind === "surface" ||
            (sizeMembers.length > 0 && sizeMembers.every(isSurfaceMember)));
    let runTimeSized = false;
    let sizingCpp: string | undefined;
    const literalScale =
        sized?.kind === "object" && objectField(sized, "surface")
            ? objectField(sized, "scale")
            : undefined;
    const mayHaveSurface = sizeMembers.some(isSurfaceMember);
    const mayHaveScaledSurface =
        !literalScale && sizeMembers.some(isScaledSurfaceMember);
    const alwaysScaledSurface =
        literalScale !== undefined ||
        (sizeMembers.length > 0 && sizeMembers.every(isScaledSurfaceMember));
    const hasExtentOrSurfaceMember = sizeMembers.some(
        (member) =>
            state.checker.getPropertyOfType(member, "width") !== undefined ||
            state.checker.getPropertyOfType(member, "height") !== undefined ||
            state.checker.getPropertyOfType(member, "canvas") !== undefined ||
            isSurfaceMember(member),
    );
    const dynamicSize =
        !surfaceSized &&
        !fixed &&
        !literalScale &&
        size !== undefined &&
        hasExtentOrSurfaceMember;
    // Direct unboxed extent reads are safe only when the static type excludes
    // surface/EngineObject members (otherwise recordShape could read a missing
    // property off a boxed EngineObject at runtime).
    const directDynamicWidth =
        dynamicSize && !mayHaveSurface ? runTime?.extent?.("width") : undefined;
    const directDynamicHeight =
        dynamicSize && !mayHaveSurface && directDynamicWidth !== undefined
            ? runTime?.extent?.("height")
            : undefined;
    const useDirectDynamicExtents =
        directDynamicWidth !== undefined && directDynamicHeight !== undefined;
    const dynamicBoxedExtent =
        dynamicSize &&
        !useDirectDynamicExtents &&
        runTime?.extent !== undefined &&
        runTime?.runtimeSize !== undefined;
    if (literalScale) {
        const knownScale = generationValue(literalScale);
        if (typeof knownScale === "number" && Number.isFinite(knownScale)) {
            sizingCpp = renderTargetSurfaceScaleCpp(doubleLiteral(knownScale));
        } else if (runTime?.runtimeSize) {
            runTimeDynamic = true;
            sizingCpp = runTime.runtimeSize(false, true);
        } else {
            refuse(
                literalScale.node,
                "A scaled render target's scale is a number generation knows here.",
            );
        }
    } else if (dynamicBoxedExtent) {
        runTimeSized = true;
        sizingCpp = runTime.runtimeSize(true, false);
    } else if (mayHaveScaledSurface) {
        if (runTime?.runtimeSize) {
            runTimeDynamic = true;
            sizingCpp = runTime.runtimeSize(false, alwaysScaledSurface);
        } else {
            refuse(
                sized!.node,
                "A scaled render target's scale requires a runtime descriptor.",
            );
        }
    }
    const extent = (name: "width" | "height"): string => {
        if (surfaceSized || dynamicBoxedExtent) return "0u";
        if (useDirectDynamicExtents) {
            runTimeSized = true;
            return name === "width" ? directDynamicWidth : directDynamicHeight;
        }
        const lane = fixed && size ? objectField(size, name) : undefined;
        const value = lane && generationValue(lane);
        if (
            lane &&
            value === UNKNOWN_AT_GENERATION &&
            runTime?.extent &&
            holdsOnly(lane.type, ["number"])
        ) {
            const direct = runTime.extent(name);
            if (direct !== undefined) {
                runTimeSized = true;
                return direct;
            }
        }
        if (
            typeof value !== "number" ||
            !Number.isInteger(value) ||
            value <= 0 ||
            value > 0xffff_ffff
        )
            return refuse(
                size?.node ?? bag.node,
                "A render target's size is { width, height } generation knows here.",
            );
        return `${value}u`;
    };
    const format = field("format");
    const read = format && unview(format);
    const owner =
        read?.kind === "property" && read.name === "format"
            ? unview(read.object)
            : undefined;
    const surfaceFormat =
        owner !== undefined &&
        ((owner.kind === "local" &&
            state.values.get(owner.local)?.kind === "engine") ||
            state.walk.runtimeValue(owner)?.kind === "engine" ||
            pinnedHandleKind(owner.type) === "engine");
    let colorFormatCpp: string | undefined;
    if (format && !surfaceFormat) {
        const formatKnown = generationValue(format);
        if (typeof formatKnown === "string") {
            colorFormatCpp = tableEntry(
                tables,
                renderTargetColorFormat,
                formatKnown,
                format.node,
            );
        } else if (runTime?.colorFormat) {
            runTimeDynamic = true;
            colorFormatCpp = runTime.colorFormat();
        } else {
            refuse(
                format.node,
                "A render target's format is a string generation knows here.",
            );
        }
    }
    const depth = text("dFormat");
    return {
        cpp: renderTargetOptionsCpp({
            samples: samplesCpp,
            hasColor: format !== undefined,
            hasDepth: depth !== undefined,
            width: extent("width"),
            height: extent("height"),
            depthCompare:
                compare &&
                tableEntry(
                    tables,
                    renderTargetDepthCompare(),
                    compare.key,
                    compare.node,
                ),
            colorFormat: colorFormatCpp,
            depthFormat:
                depth &&
                tableEntry(
                    tables,
                    renderTargetDepthFormat,
                    depth.key,
                    depth.node,
                ),
            sizing: sizingCpp,
            mipmapped,
        }),
        signature: {
            hasColor: format !== undefined,
            ...(depth ? { depthFormat: depth.key } : {}),
            samples: count,
        },
        surfaceSized,
        // Read after `cpp` spelled the extents.
        runTimeSized,
        runTimeDynamic: runTimeDynamic || runTimeSized,
    };
}

export { renderTargetColorFormatRuntimeCpp, renderTargetSamplesRuntimeCpp };

/**
 * A post-process pass or composite of the pin's effect tables
 * (`decidePostProcessTask`, `decidePostProcessComposite`): recorded in reach order, its
 * descriptor's textures, target and camera spelled at run time.
 */
export function postProcessCall(
    state: ReachState,
    name: string,
    call: IrExpression,
): Reached {
    if (postProcessEffect(name)?.internal)
        refuse(
            call.node,
            `'${name}' is a composite's own pass, not a scene entry point.`,
        );
    const options =
        argument(call, 0) ?? refuse(call.node, `${name} takes its descriptor.`);
    for (const feature of frameGraphTaskFeatures(
        argument(call, 2) !== undefined,
    ))
        reachFeature(state, feature, call.node);
    const runtimeCompositeScalars = new Set<string>();
    if (state.facts.realm && postProcessComposite(name)) {
        for (const key of ["threshold", "weight", "kernel"]) {
            const f = objectField(options, key);
            if (f && generationValue(f) === UNKNOWN_AT_GENERATION) {
                runtimeCompositeScalars.add(key);
            }
        }
    }
    let runtimeTaaFactor = false;
    if (name === "createTaaPostProcessTask") {
        const f = objectField(options, "factor");
        if (f && generationValue(f) === UNKNOWN_AT_GENERATION) {
            runtimeCompositeScalars.add("factor");
            runtimeTaaFactor = true;
        }
    }
    const descriptor = reachedTaskDescriptor(
        options,
        (value, name) => pinnedEnumArgument(state, value, name),
        runtimeCompositeScalars.size > 0 ? runtimeCompositeScalars : undefined,
    );
    for (const texture of ["sourceTexture", ...postProcessTextures(name)]) {
        const value = objectField(options, texture);
        if (value)
            renderTextureSlot(state, value, `Frame-graph ${texture}`, {
                sampling: "color",
            });
    }
    const targets = namedTargets(state, options, descriptor);
    const spellings = (operands: readonly SpelledField[]) =>
        spelledTaskDescriptor(spelledOperand(call, name, operands)(0), targets);
    if (postProcessEffect(name)) {
        const decided = decidePostProcessTask(
            descriptor,
            name,
            state.sceneManifest.postProcessTasks.length,
        );
        state.sceneManifest.recordPostProcessTask(decided.manifest);
        state.preparedCalls.set(
            call,
            preparedCall(
                preparedKey(
                    name,
                    decided.manifest.shaderIndex,
                    decided.manifest.intrinsic,
                    [...targets],
                ),
                (engine, operands) =>
                    postProcessTaskCpp(
                        engine,
                        decided.cpp(spellings(operands)),
                    ),
            ),
        );
        return { kind: "post-process-task", intrinsic: name };
    }
    const decided = decidePostProcessComposite(
        descriptor,
        name,
        state.sceneManifest.postProcessComposites.length,
    );
    state.sceneManifest.recordPostProcessComposite(
        decided.manifest,
        call.node,
        state.facts.realm,
    );
    const runtimeAccessors =
        runtimeCompositeScalars.size > 0
            ? compositeScalarAccessors(name, [...runtimeCompositeScalars])
            : [];
    for (const accessor of runtimeAccessors) {
        state.sceneManifest.recordCompositeScalarAccess(
            decided.manifest,
            accessor.property,
        );
    }
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                name,
                decided.manifest.compositeIndex,
                [...targets],
                [...runtimeCompositeScalars],
            ),
            (engine, operands) => {
                const createCpp = postProcessCompositeCpp(
                    engine,
                    decided.manifest.compositeIndex,
                    decided.cpp(spellings(operands)),
                );
                if (runtimeAccessors.length === 0 && !runtimeTaaFactor)
                    return createCpp;
                const bag = spelledOperand(call, name, operands)(0);
                const sets: string[] = [];
                for (const accessor of runtimeAccessors) {
                    const f = bag.field?.(accessor.property);
                    if (f) {
                        sets.push(
                            `${compositeScalarCpp(decided.manifest.compositeIndex, accessor.property, engine, "t", spelledNumber(f, accessor.property))};`,
                        );
                    }
                }
                if (runtimeTaaFactor) {
                    const f = bag.field?.("factor");
                    if (f) {
                        sets.push(
                            `${recordAt(`${engine}.frame_tasks`, "t")}.post_process.taa->factor = ${spelledNumber(f, "factor")};`,
                        );
                    }
                }
                if (sets.length === 0) return createCpp;
                return `[&]() { const auto t = ${createCpp}; ${sets.join(" ")} return t; }()`;
            },
        ),
    );
    return {
        kind: "post-process-task",
        intrinsic: name,
        composite: decided.manifest,
    };
}

/** The options `customPostProcessCall` reads; `descriptorOptions` refuses any other. */
const CUSTOM_POST_PROCESS_OPTIONS: ReadonlySet<string> = new Set([
    "name",
    "sourceTexture",
    "sourceSamplingMode",
    "targetTexture",
    "alphaMode",
    "viewport",
    "clear",
    "fragmentWGSL",
    "uniformWGSL",
    "uniformByteLength",
    "writeUniforms",
    "extraTextureWGSL",
    "extraTextures",
    "vertexOutputWGSL",
    "vertexMainWGSL",
    "fragmentWrapperWGSL",
]);

/**
 * `createCustomPostProcessTask(config, engine, scene?)`: records a custom
 * post-process pass whose WGSL is composed by the pinned `post-process-task.js`
 * and whose optional `writeUniforms(data)` callback runs natively via IR.
 */
export function customPostProcessCall(
    state: ReachState,
    call: IrExpression,
): Reached {
    const name = "createCustomPostProcessTask";
    const options =
        argument(call, 0) ?? refuse(call.node, `${name} takes its descriptor.`);
    for (const feature of frameGraphTaskFeatures(
        argument(call, 2) !== undefined,
    ))
        reachFeature(state, feature, call.node);
    reachFeature(state, "renderer:post-process", call.node);
    const descriptor = reachedTaskDescriptor(options, (value, enumName) =>
        pinnedEnumArgument(state, value, enumName),
    );
    descriptorOptions(
        descriptor,
        { module: "src/post-process/custom.ts", factory: name },
        CUSTOM_POST_PROCESS_OPTIONS,
    );
    const sourceField = objectField(options, "sourceTexture");
    if (!sourceField) refuse(call.node, `${name} requires sourceTexture.`);
    renderTextureSlot(state, sourceField, "Frame-graph sourceTexture", {
        sampling: "color",
    });
    const extraTexturesExpr = objectField(options, "extraTextures");
    let extraTextureCount = 0;
    if (extraTexturesExpr) {
        const list = unview(extraTexturesExpr);
        if (list.kind !== "array")
            refuse(
                extraTexturesExpr.node,
                `${name} extraTextures must be an array literal.`,
            );
        extraTextureCount = list.elements.length;
        for (const el of list.elements) {
            if (el.spread)
                refuse(
                    extraTexturesExpr.node,
                    `${name} extraTextures cannot use spread elements.`,
                );
            renderTextureSlot(state, el.value, "Frame-graph extraTexture", {
                sampling: "color",
            });
        }
    }
    const targets = namedTargets(state, options, descriptor);
    const taskName = descriptor.property("name")
        ? descriptor.knownString("name")
        : "post-process";
    const samplingMode = descriptor.property("sourceSamplingMode")
        ? descriptor.knownString("sourceSamplingMode")
        : "linear";
    const samplingCpp =
        samplingMode === "nearest"
            ? "bbl::PostProcessSampling::nearest"
            : "bbl::PostProcessSampling::linear";
    const alphaMode = descriptor.property("alphaMode")
        ? descriptor.knownNumber("alphaMode", "Post-process alphaMode")
        : 0;
    const fragmentWGSL = descriptor.knownString("fragmentWGSL");
    const extraTextureWGSL = descriptor.property("extraTextureWGSL")
        ? descriptor.knownString("extraTextureWGSL")
        : undefined;
    const uniformWGSL = descriptor.property("uniformWGSL")
        ? descriptor.knownString("uniformWGSL")
        : undefined;
    const vertexOutputWGSL = descriptor.property("vertexOutputWGSL")
        ? descriptor.knownString("vertexOutputWGSL")
        : undefined;
    const vertexMainWGSL = descriptor.property("vertexMainWGSL")
        ? descriptor.knownString("vertexMainWGSL")
        : undefined;
    const fragmentWrapperWGSL = descriptor.property("fragmentWrapperWGSL")
        ? descriptor.knownString("fragmentWrapperWGSL")
        : undefined;
    const uniformByteLength = descriptor.property("uniformByteLength")
        ? descriptor.knownNumber(
              "uniformByteLength",
              "Post-process uniformByteLength",
          )
        : 0;
    const alignedUniformBytes =
        uniformByteLength > 0 ? Math.ceil(uniformByteLength / 16) * 16 : 0;
    const uniformFloats = alignedUniformBytes / 4;
    const hasWriteUniforms =
        objectField(options, "writeUniforms") !== undefined;
    const hasClear = descriptor.property("clear") !== undefined;
    const hasViewport = descriptor.property("viewport") !== undefined;
    const customSpec = {
        fragmentWGSL,
        ...(extraTextureWGSL !== undefined ? { extraTextureWGSL } : {}),
        ...(uniformWGSL !== undefined ? { uniformWGSL } : {}),
        ...(uniformByteLength > 0 ? { uniformByteLength } : {}),
        ...(vertexOutputWGSL !== undefined ? { vertexOutputWGSL } : {}),
        ...(vertexMainWGSL !== undefined ? { vertexMainWGSL } : {}),
        ...(fragmentWrapperWGSL !== undefined ? { fragmentWrapperWGSL } : {}),
        extraTextureCount,
    };
    const customKey = JSON.stringify(customSpec);
    const existing = state.sceneManifest.postProcessTasks.find(
        (each) =>
            each.intrinsic === name &&
            each.custom !== undefined &&
            JSON.stringify(each.custom) === customKey,
    );
    const shaderIndex =
        existing?.shaderIndex ?? state.sceneManifest.postProcessTasks.length;
    if (!existing) {
        state.sceneManifest.recordPostProcessTask({
            shaderIndex,
            intrinsic: name,
            options: {},
            custom: customSpec,
        });
    }
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(name, shaderIndex, extraTextureCount, [...targets]),
            (engine, operands) => {
                const bag = spelledOperand(call, name, operands)(0);
                const spelled = spelledTaskDescriptor(bag, targets);
                const source = spelled.texture("sourceTexture", "pass-source");
                const target = spelled.target("targetTexture");
                const clear = hasClear ? spelled.condition("clear") : "true";
                let extraCpp = "";
                if (extraTextureCount > 0) {
                    const extraBag = bag.field?.("extraTextures");
                    const elements = extraBag?.elements?.();
                    if (!elements)
                        return bag.fail(
                            `${name} extraTextures are not spelled.`,
                        );
                    extraCpp = elements
                        .map((el) => {
                            const rt = el.renderTexture?.();
                            if (rt) return rt;
                            if (el.handle === "render-target")
                                return renderTextureFieldCpp(el);
                            const boxed = el.boxed?.();
                            if (boxed) return renderTextureValueCpp(boxed);
                            return el.fail(
                                `${name} extraTexture is not a render texture.`,
                            );
                        })
                        .join(", ");
                }
                let writerCpp = "{}";
                if (hasWriteUniforms) {
                    const wf = bag.field?.("writeUniforms");
                    const boxed = wf?.boxed?.();
                    if (!boxed)
                        bag.fail(
                            `${name} writeUniforms is not held as a value.`,
                        );
                    writerCpp = `bbl::ir::make_custom_post_process_uniform_writer(${boxed})`;
                }
                const passCpp =
                    `bbl::PostProcessPassOptions{${stringLiteral(taskName)}, ` +
                    `${shaderIndex}u, ${source}, ${target}, ${samplingCpp}, ` +
                    `${alphaMode}u, ${viewportCpp(hasViewport, spelled)}, ${clear}, ` +
                    `{${extraCpp}}, bbl::CameraHandle{}, {}, bbl::RenderTargetHandle{}, ` +
                    `true, ${writerCpp}, ${uniformFloats}u}`;
                return postProcessTaskCpp(
                    engine,
                    `bbl::PostProcessTaskOptions{${stringLiteral(taskName)}, {${passCpp}}}`,
                );
            },
        ),
    );
    return { kind: "post-process-task", intrinsic: name };
}

/**
 * A screen-space effect task (`decideScreenSpaceTask`): recorded in reach order, its textures,
 * camera and light spelled at run time.
 */
export function screenSpaceCall(
    state: ReachState,
    name: string,
    call: IrExpression,
): Reached {
    const options =
        argument(call, 0) ?? refuse(call.node, `${name} takes its descriptor.`);
    if (argument(call, 2) === undefined)
        refuse(
            call.node,
            `${name} without a scene is not supported: ${SCREEN_SPACE_TASK.sceneRequired}`,
        );
    for (const feature of frameGraphTaskFeatures(true))
        reachFeature(state, feature, call.node);
    reachFeature(state, SCREEN_SPACE_TASK.feature, call.node);
    for (const texture of ["sourceTexture", "depthTexture", "targetTexture"]) {
        const value = objectField(options, texture);
        if (value) renderTargetSlot(state, value, `${name}'s ${texture}`);
    }
    const albedoValue = objectField(options, "albedoTexture");
    if (albedoValue)
        renderTextureSlot(state, albedoValue, `${name}'s albedoTexture`, {
            sampling: "color",
        });
    const runtimeScalars: string[] = [];
    if (state.facts.realm) {
        for (const key of SCREEN_SPACE_SCALAR_SETTINGS) {
            const f = objectField(options, key);
            if (f && generationValue(f) === UNKNOWN_AT_GENERATION) {
                runtimeScalars.push(key);
            }
        }
    }
    const descriptor = reachedTaskDescriptor(
        options,
        (value, name) => pinnedEnumArgument(state, value, name),
        runtimeScalars.length > 0 ? new Set(runtimeScalars) : undefined,
    );
    const targets = namedTargets(state, options, descriptor);
    const decided = decideScreenSpaceTask(
        descriptor,
        name,
        state.sceneManifest.screenSpaceTasks.length,
    );
    state.sceneManifest.recordScreenSpaceTask(decided.manifest);
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                name,
                decided.manifest.taskIndex,
                [...targets],
                runtimeScalars,
            ),
            (engine, operands) => {
                const bag = spelledOperand(call, name, operands)(0);
                const createCpp = SCREEN_SPACE_TASK.cpp(
                    engine,
                    decided.manifest.taskIndex,
                    decided.cpp(spelledTaskDescriptor(bag, targets)),
                );
                if (runtimeScalars.length === 0) return createCpp;
                const sets = runtimeScalars
                    .map((key) => {
                        const f = bag.field?.(key);
                        if (!f) return "";
                        const setting = SCREEN_SPACE_TASK.setting(
                            name,
                            key,
                            (m) => refuse(call.node, m),
                        );
                        return SCREEN_SPACE_TASK.settingCpp(
                            engine,
                            "t",
                            setting.field,
                            spelledNumber(f, key),
                        );
                    })
                    .filter(Boolean);
                if (sets.length === 0) return createCpp;
                return `[&]() { const auto t = ${createCpp}; ${sets.join(" ")} return t; }()`;
            },
            { features: [SCREEN_SPACE_TASK.feature] },
        ),
    );
    return { kind: "screen-space-task", manifest: decided.manifest };
}

/**
 * `createPbrMaterial`'s props: the values generation knows, and the
 * ones emission evaluates at run time (`PbrRunTimeProps`): the textures,
 * the program's own, attached after creation, and an array literal's
 * base colour channels. The props the emission does not finish yet
 * refuse.
 */
export function pbrMaterialValues(
    state: ReachState,
    props: IrExpression | undefined,
): {
    options: PbrMaterialOptionValues;
    runTime: PbrRunTimeProps;
    plugins?: { readonly list: IrExpression; readonly held: string };
} {
    // No props are the empty props.
    const fields =
        props === undefined
            ? new Map<string, IrExpression>()
            : (objectFields(props) ??
              refuse(
                  props.node,
                  "createPbrMaterial's props are not an object literal here.",
              ));
    const field = (name: string) => fields.get(name);
    for (const [option, value] of fields) {
        if (!(PBR_MATERIAL_OPTION_NAMES as readonly string[]).includes(option))
            refuse(
                value.node,
                `createPbrMaterial has no reached option '${option}'.`,
            );
    }
    // Locals of the creation's own block, one set per call.
    const prefix = `pbr_props_${state.pbrMaterialCalls++}`;
    const bindings: PbrRunTimeProps["bindings"] = [];
    const textures: PbrSlotTextures = {
        baseColor: undefined,
        orm: undefined,
        normal: undefined,
    };
    const slots = [
        ["baseColorTexture", "baseColor"],
        ["ormTexture", "orm"],
        ["normalTexture", "normal"],
    ] as const;
    for (const [name, slot] of slots) {
        const texture = field(name);
        if (!texture) continue;
        // The slot takes the texture whole, whatever made it
        // (`set_pbr_texture`); an absent one is the pin's white.
        if (pinnedHandleKind(texture.type) !== "texture")
            refuse(
                texture.node,
                `createPbrMaterial's ${name} is a texture here.`,
            );
        const local = `${prefix}_${name}`;
        bindings.push({
            field: name,
            statement: (value) =>
                `const bbl::StoredTexture ${local} = ${storedTextureOperandCpp(value)};`,
        });
        textures[slot] = local;
    }
    const number = (name: string) => {
        const value = field(name);
        if (!value) return undefined;
        const known = generationValue(value);
        if (typeof known !== "number" || !Number.isFinite(known))
            return refuse(
                value.node,
                `createPbrMaterial's ${name} is a finite number generation knows here.`,
            );
        return { cpp: floatLiteral(known), value: known };
    };
    // A uniform the material's block reads (`decidePbrMaterialOptions`):
    // generation's number, or one bound at run time from its field, which
    // the composition row then leaves to the pin's default.
    const uniform = (name: string, precision: "float" | "double" = "float") => {
        const value = field(name);
        if (!value) return undefined;
        const known = generationValue(value);
        if (typeof known === "number" && Number.isFinite(known))
            return {
                cpp:
                    precision === "float"
                        ? floatLiteral(known)
                        : doubleLiteral(known),
                value: known,
            };
        if (
            known !== UNKNOWN_AT_GENERATION ||
            !holdsOnly(value.type, ["number"])
        )
            return refuse(
                value.node,
                `createPbrMaterial's ${name} is a finite number here.`,
            );
        const local = `${prefix}_${name}`;
        bindings.push({
            field: name,
            statement: (spelled) =>
                `const double ${local} = ${spelled.number?.() ?? spelled.fail(`createPbrMaterial's ${name} is not held as a number here.`)};`,
        });
        return {
            cpp: precision === "float" ? `static_cast<float>(${local})` : local,
            value: undefined,
        };
    };
    const flag = (name: string) => {
        const value = field(name);
        if (!value) return undefined;
        const known = generationValue(value);
        if (typeof known !== "boolean")
            return refuse(
                value.node,
                `createPbrMaterial's ${name} is a boolean generation knows here.`,
            );
        return known;
    };
    const doubleSided = flag("doubleSided");
    const environmentIntensity = number("environmentIntensity");
    const normalTextureScale = number("normalTextureScale");
    const baseColorFactor = pbrBaseColorFactor(
        field("baseColorFactor"),
        prefix,
        bindings,
    );
    const options: PbrMaterialOptionValues = {
        hasBaseColorTexture: field("baseColorTexture") !== undefined,
        ...(field("normalTexture")
            ? {
                  normalTexture: normalTextureScale
                      ? { scale: normalTextureScale.cpp }
                      : {},
              }
            : {}),
        ...(baseColorFactor ? { baseColorFactor } : {}),
        metallicFactor: uniform("metallicFactor", "double"),
        roughnessFactor: uniform("roughnessFactor", "double"),
        directIntensity: uniform("directIntensity"),
        environmentIntensity,
        // The props' own number, which the material keeps for a read.
        environmentIntensityProperty:
            environmentIntensity && doubleLiteral(environmentIntensity.value),
        alpha: number("alpha"),
        alphaBlend: flag("alphaBlend") ?? false,
        reflectance: uniform("reflectance"),
        occlusionStrength: number("occlusionStrength"),
        metallicF0Factor: number("_metallicF0Factor"),
        doubleSided:
            doubleSided === undefined
                ? undefined
                : doubleSided
                  ? "true"
                  : "false",
        enableSpecularAA: flag("enableSpecularAA") ?? false,
        usePhysicalLightFalloff: flag("usePhysicalLightFalloff") ?? true,
    };
    // The plugin list, held for its plugins' run-time members.
    const list = field("plugins");
    const held = `${prefix}_plugins`;
    if (list) {
        const readsLocal = unview(list).kind === "local";
        bindings.push({
            field: "plugins",
            statement: (value) =>
                evaluatedOnceCpp(
                    "bbl::ir::Value",
                    held,
                    value.boxed?.() ??
                        value.fail(
                            "createPbrMaterial's plugins are not held as a value here.",
                        ),
                    { isConst: true, copyVariable: readsLocal },
                ),
        });
    }
    return {
        options,
        runTime: { bindings, textures },
        ...(list ? { plugins: { list, held } } : {}),
    };
}

/**
 * `createPbrMaterial`'s `plugins`, an array literal of plugin objects
 * the program's values name (`pluginSite`), the parameters of the
 * creation's function at what its call site passes
 * (`callSiteArgument`): the list folded at generation and recorded on
 * the material's row; after creation, its signature attached, then
 * each plugin's textures and uniform writer, the plugin object's own,
 * in the pin's plugin order. Returns that attach.
 */
export function pbrMaterialPlugins(
    state: ReachState,
    call: IrExpression,
    plugins: { readonly list: IrExpression; readonly held: string },
    material: ObjectFacts,
): (engine: string, created: string) => string {
    const { list, held } = plugins;
    const array = unview(list);
    if (array.kind !== "array" || array.elements.some((each) => each.spread))
        return refuse(
            list.node,
            "createPbrMaterial's plugins are an array literal here.",
        );
    const sites = new Map<ts.Node, PluginSite>();
    for (const element of array.elements) {
        const site = pluginSite(element.value, (parameter) =>
            callSiteArgument(call, parameter),
        );
        if (!site)
            return refuse(
                element.value.node,
                "A plugin other than an object literal the program's values name is not reached yet.",
            );
        sites.set(unwrapExpression(element.value.node as ts.Expression), site);
    }
    const folded = foldMaterialPluginList(
        materialPluginFold(state.checker, state.program, sites),
        list.node as ts.Expression,
        "pbr",
    );
    const signature = recordMaterialPluginList(
        state.sceneManifest,
        material,
        folded,
    );
    reachFeature(state, "material:plugin-index", list.node);
    const members = runTimePluginMembers(folded);
    if (members.some((member) => member.samplers.length > 0))
        reachFeature(state, "material:plugin-textures", list.node);
    return (engine, created) =>
        pluginListAttachCpp(engine, created, signature, members, held);
}

/**
 * The value a local holds where `read` reads it, from its declaration
 * on in the block declaring it (`documentValue`): a fetched response
 * or a primitive it never reassigns holds its initializer's; another
 * follows the plain assignments of the local and the direct member
 * writes of a parsed record, under conditions generation knows, up to
 * the statement holding the read. `UNKNOWN_AT_GENERATION` where
 * another statement writes or reads it.
 */
function localDocument(
    state: ReachState,
    read: IrExpression & { kind: "local" },
    env: ReadonlyMap<IrLocal, unknown>,
): unknown {
    const { local } = read;
    if (local.captured) return UNKNOWN_AT_GENERATION;
    const declaring = (
        block: IrBlock,
    ): { block: IrBlock; index: number } | undefined => {
        for (const [index, statement] of block.statements.entries()) {
            if (statement.kind === "declare" && statement.local === local)
                return { block, index };
            for (const nested of nestedBlocks(statement)) {
                const found = declaring(nested);
                if (found) return found;
            }
        }
        return undefined;
    };
    const found = declaring(local.function.body);
    const declaration = found?.block.statements[found.index];
    if (declaration?.kind !== "declare" || !declaration.initializer)
        return UNKNOWN_AT_GENERATION;
    let result = documentValue(state, declaration.initializer, env);
    if (
        result === UNKNOWN_AT_GENERATION ||
        (!local.reassigned &&
            (result instanceof FetchedText ||
                typeof result !== "object" ||
                result === null))
    )
        return result;
    const holds = (statement: IrStatement): boolean => {
        let held = false;
        walker((value) => {
            if (value === read) held = true;
        }).block({ statements: [statement] });
        return held;
    };
    const touches = (statement: IrStatement, reads: boolean): boolean => {
        let touched = false;
        walker((value) => {
            if (
                (reads && value.kind === "local" && value.local === local) ||
                ((value.kind === "assign" || value.kind === "update") &&
                    value.target.kind === "local" &&
                    value.target.local === local)
            )
                touched = true;
        }).block({ statements: [statement] });
        return touched;
    };
    const refers = (statement: IrStatement): boolean =>
        touches(statement, true);
    let reached = false;
    const follow = (statements: readonly IrStatement[]): boolean => {
        for (const statement of statements) {
            if (reached) return true;
            if (statement.kind === "block") {
                if (!follow(statement.body.statements)) return false;
                continue;
            }
            if (statement.kind === "if" && refers(statement)) {
                const test = documentValue(state, statement.test, env);
                if (
                    test === UNKNOWN_AT_GENERATION ||
                    test instanceof FetchedText
                )
                    return false;
                const branch = test ? statement.then : statement.otherwise;
                if (branch && !follow(branch.statements)) return false;
                continue;
            }
            if (holds(statement)) {
                reached = true;
                return true;
            }
            const assignment =
                statement.kind === "expression" &&
                statement.value.kind === "assign" &&
                statement.value.operator === undefined
                    ? statement.value
                    : undefined;
            if (
                assignment?.target.kind === "local" &&
                assignment.target.local === local
            ) {
                result = documentValue(state, assignment.value, env);
                if (result === UNKNOWN_AT_GENERATION) return false;
                continue;
            }
            const owner =
                assignment?.target.kind === "property"
                    ? unview(assignment.target.object)
                    : undefined;
            if (
                assignment?.target.kind === "property" &&
                owner?.kind === "local" &&
                owner.local === local
            ) {
                const member = documentValue(state, assignment.value, env);
                if (
                    member === UNKNOWN_AT_GENERATION ||
                    !writeDocumentMember(result, assignment.target.name, member)
                )
                    return false;
                continue;
            }
            // A primitive has no alias a read could change it through.
            if (
                touches(
                    statement,
                    typeof result === "object" && result !== null,
                )
            )
                return false;
        }
        return true;
    };
    return follow(found!.block.statements.slice(found!.index + 1))
        ? result
        : UNKNOWN_AT_GENERATION;
}

/**
 * What a value is at generation as a document sink reads it
 * (`staticDocument`), in a function whose parameters `env` binds:
 * a fetch of a packaged URL (`FetchedText`), its `text()`, JSON
 * parsed and stringified, an await of a program function's last
 * returned value, a local's value (`localDocument`), or what
 * `generationValue` knows.
 */
function documentValue(
    state: ReachState,
    expression: IrExpression,
    env: ReadonlyMap<IrLocal, unknown>,
): unknown {
    const value = unview(expression);
    if (value.kind === "local")
        return env.has(value.local)
            ? env.get(value.local)
            : localDocument(state, value, env);
    if (value.kind === "await") return documentValue(state, value.value, env);
    if (value.kind !== "call" || value.arguments.some((each) => each.spread))
        return generationValue(expression);
    const args = value.arguments.map((each) => each.value);
    const only = (): unknown =>
        args.length === 1
            ? documentValue(state, args[0]!, env)
            : UNKNOWN_AT_GENERATION;
    const { callee } = value;
    if (callee.kind === "intrinsic")
        switch (callee.name) {
            case "fetch": {
                const url = only();
                if (typeof url !== "string") return UNKNOWN_AT_GENERATION;
                const text = packagedFetchText(state, url);
                return text === undefined
                    ? UNKNOWN_AT_GENERATION
                    : new FetchedText(text);
            }
            case "Body.prototype.text": {
                const response =
                    callee.receiver && args.length === 0
                        ? documentValue(state, callee.receiver, env)
                        : undefined;
                return response instanceof FetchedText
                    ? response.text
                    : UNKNOWN_AT_GENERATION;
            }
            case "JSON.parse": {
                const text = only();
                return typeof text === "string"
                    ? parsedDocument(text, (message) =>
                          refuse(value.node, message),
                      )
                    : UNKNOWN_AT_GENERATION;
            }
            case "JSON.stringify": {
                const document = only();
                return document === UNKNOWN_AT_GENERATION ||
                    document instanceof FetchedText
                    ? UNKNOWN_AT_GENERATION
                    : JSON.stringify(document);
            }
            default:
                return generationValue(expression);
        }
    // What generation knows of a call reading no bound parameter, else
    // a function returning once, at its end.
    let bindsRead = false;
    walker((each) => {
        if (each.kind === "local" && env.has(each.local)) bindsRead = true;
    }).expression(value);
    const known = bindsRead
        ? UNKNOWN_AT_GENERATION
        : generationUrl(state, expression);
    if (known !== UNKNOWN_AT_GENERATION) return known;
    const called = programCallee(value);
    const last = called?.body.statements.at(-1);
    let returns = 0;
    if (called)
        walker(
            () => undefined,
            (statement) => {
                if (statement.kind === "return") returns++;
            },
        ).block(called.body);
    if (
        !called ||
        called.generator ||
        returns !== 1 ||
        last?.kind !== "return" ||
        !last.value ||
        called.parameters.some((parameter) => parameter.rest)
    )
        return generationValue(expression);
    const bound = new Map<IrLocal, unknown>(
        called.parameters.map((parameter, index) => [
            parameter.local,
            args[index]
                ? documentValue(state, args[index], env)
                : UNKNOWN_AT_GENERATION,
        ]),
    );
    return documentValue(state, last.value, bound);
}

/**
 * The document a graph option is at generation: what `generationDocument`
 * knows, or packaged text with the local JSON edits generation follows
 * (`documentValue`). The run still fetches, parses and writes;
 * generation reads only the bytes the pinned compiler must see.
 */
function staticDocument(state: ReachState, source: IrExpression): unknown {
    const known = generationDocument(source);
    if (known !== UNKNOWN_AT_GENERATION) return known;
    const document = documentValue(state, source, new Map());
    return document instanceof FetchedText ? UNKNOWN_AT_GENERATION : document;
}

/**
 * A node material's graph from its options: an inline JSON string, or
 * the module export generation runs (`executedModuleReference`); its
 * `textures`, an object literal of Texture2D storage keyed by the
 * binding names the graph reads them under; its `blockLoader`
 * (`nodeBlockEmitters`), which generation consumes; its shadow
 * generators (`nodeMaterialShadowLights`). Any other option refuses.
 */
export function nodeMaterialDocument(
    state: ReachState,
    bag: IrExpression | undefined,
    site: ts.Node,
): CompiledNodeMaterial {
    const object = bag && unview(bag);
    if (object?.kind !== "object")
        return refuse(
            bag?.node ?? site,
            "A node material requires its graph through an inline 'json' option.",
        );
    let json: IrExpression | undefined;
    let hasInstances: boolean | undefined;
    let blockLoader: Pick<
        CompiledNodeMaterial,
        "blockEmitters" | "pinnedBlockLoader"
    > = {};
    let shadowGenerators: IrExpression | undefined;
    let shadowLightIndices: IrExpression | undefined;
    const textureNames: string[] = [];
    for (const [index, field] of object.layout.fields.entries()) {
        const value = object.fields[index];
        if (!value) continue;
        if (field.name === "json") json = value;
        else if (field.name === "textures")
            textureNames.push(...nodeMaterialTextureNames(state, value));
        else if (field.name === "blockLoader") {
            blockLoader = nodeBlockLoader(state, value);
            state.consumedOptions.add(value);
        } else if (field.name === "shadowGenerators") shadowGenerators = value;
        else if (field.name === "shadowLightIndices")
            shadowLightIndices = value;
        else if (field.name === "hasInstances") {
            const known = generationValue(value);
            if (typeof known !== "boolean")
                refuse(
                    value.node,
                    "A node material's hasInstances flag is a static boolean.",
                );
            hasInstances = known;
        } else
            refuse(
                value.node,
                `A node material's '${field.name}' option is not reached yet.`,
            );
    }
    if (!json)
        return refuse(
            object.node,
            "A node material requires its graph through 'json'.",
        );
    const common = {
        textureNames,
        shadowLights: nodeMaterialShadowLights(
            state,
            shadowGenerators,
            shadowLightIndices,
        ),
        ...blockLoader,
        ...(hasInstances === undefined ? {} : { hasInstances }),
    };
    const document = staticDocument(state, json);
    const graph: unknown =
        typeof document === "string" ? JSON.parse(document) : document;
    if (graph !== UNKNOWN_AT_GENERATION) {
        // Generation reads the graph: a document it decoded included.
        state.consumedOptions.add(json);
        if (!isGenerationRecord(graph))
            refuse(
                json.node,
                "A node material JSON document must be an object.",
            );
        return { kind: "literal", graph, ...common };
    }
    const reference = ts.isExpression(json.node)
        ? executedModuleReference(state.moduleReferences, json.node)
        : undefined;
    if (!reference)
        return refuse(
            json.node,
            "A node material graph must be a static JSON string or a module export this compiler can run at generation.",
        );
    return { kind: "module", ...reference, ...common };
}

/**
 * A node material's `shadowGenerators`, an array literal of the
 * generators the reach knows, each paired with its light's slot
 * (`nodeShadowLight`), checked against the `shadowLightIndices` a
 * call names.
 */
function nodeMaterialShadowLights(
    state: ReachState,
    generators: IrExpression | undefined,
    indices: IrExpression | undefined,
): NodeShadowLight[] {
    if (!generators) {
        if (indices)
            refuse(
                indices.node,
                "A node material's shadowLightIndices names the lights of its shadowGenerators, which this call does not pass.",
            );
        return [];
    }
    // The literal itself, or the one a path binds a parameter to.
    const list = literalOf(generators) ?? unview(generators);
    if (
        list.kind !== "array" ||
        list.elements.some((element) => element.spread)
    )
        return refuse(
            generators.node,
            "A node material's shadowGenerators requires a generation-known generator list.",
        );
    const known = indices && generationValue(indices);
    const named =
        known === undefined || known === UNKNOWN_AT_GENERATION
            ? undefined
            : knownList(known);
    if (indices && named?.length !== list.elements.length)
        refuse(
            indices.node,
            "A node material's shadowLightIndices must name one light per shadow generator.",
        );
    return list.elements.map((element, position) => {
        const generator = state.walk.runtimeValue(element.value);
        if (generator?.kind !== "shadow-generator")
            return refuse(
                element.value.node,
                "A node material's shadowGenerators takes the generator a filter factory returned.",
            );
        const lightIndex = named?.[position];
        if (lightIndex !== undefined && typeof lightIndex !== "number")
            refuse(
                indices?.node ?? generators.node,
                "A node material's shadowLightIndices are compile-time numbers: the composed fragment names its bindings by the light's slot.",
            );
        return nodeShadowLight(
            state.sceneManifest,
            generator.index,
            generators.node,
            lightIndex,
            (message) => refuse(indices?.node ?? generators.node, message),
        );
    });
}

/**
 * A node material's `blockLoader`: the pin's geometry loader
 * (`PINNED_GEOMETRY_BLOCK_LOADER`, which owns its registry fallback), a
 * selection `createNodeMaterialBlockLoader` made, or a program function
 * that is a closed switch over pinned block modules
 * (`closedSwitchBlockEmitters`).
 */
function nodeBlockLoader(
    state: ReachState,
    loader: IrExpression,
): Pick<CompiledNodeMaterial, "blockEmitters" | "pinnedBlockLoader"> {
    if (
        ts.isIdentifier(loader.node) &&
        state.moduleReferences.symbols.babylonImportName(loader.node) ===
            PINNED_GEOMETRY_BLOCK_LOADER
    )
        return { pinnedBlockLoader: "geometry" };
    const selection = state.walk.runtimeValue(loader);
    if (selection?.kind === "node-block-loader")
        return { blockEmitters: selection.blockEmitters };
    const declaration = callbackFunction(loader)?.declaration;
    if (declaration && isSupportedFunction(declaration)) {
        // The local a function declaration binds goes with it: only
        // generation reads it (`eraseGenerated`).
        const read = unview(loader);
        if (read.kind === "local") state.generationLocals.add(read.local);
        return {
            blockEmitters: closedSwitchBlockEmitters(
                state.checker,
                declaration,
                refuse,
            ),
        };
    }
    return refuse(
        loader.node,
        "A node material's blockLoader is a selection createNodeMaterialBlockLoader made or a closed switch over pinned block modules.",
    );
}

/**
 * A node material's `textures`: an object literal's names, each a
 * texture held as Texture2D storage;
 * pixel buffers and render attachments refuse.
 */
function nodeMaterialTextureNames(
    state: ReachState,
    textures: IrExpression,
): string[] {
    // The literal itself, or the one the path binds a parameter to.
    const object = literalOf(textures) ?? unview(textures);
    const record =
        object.kind === "object"
            ? undefined
            : state.walk.runtimeValue(textures);
    if (
        record?.kind === "record" &&
        state.recordEntries.get(record.fields)?.open
    )
        return refuse(
            textures.node,
            "A node material's textures record a store at a key generation does not know fills.",
        );
    if (record?.kind === "record")
        return [...record.fields].map(([name, texture]) =>
            state.recordEntries.get(record.fields)?.unset.has(name)
                ? refuse(
                      textures.node,
                      `A node material's texture '${name}' a run may leave unset.`,
                  )
                : texture?.kind === "texture" && texture.storage === "file"
                  ? name
                  : refuse(
                        textures.node,
                        "Reached node-material textures come from loadTexture2D or createSolidTexture2D.",
                    ),
        );
    if (object.kind !== "object")
        return refuse(
            textures.node,
            "A node material's 'textures' value must be a static record of named texture properties.",
        );
    return object.layout.fields.map((field, index) => {
        const texture = object.fields[index];
        const reached = texture && state.walk.runtimeValue(texture);
        if (
            !texture ||
            pinnedHandleKind(texture.type) !== "texture" ||
            (reached?.kind === "texture" && reached.storage !== "file")
        )
            refuse(
                texture?.node ?? textures.node,
                "Reached node-material textures come from loadTexture2D or createSolidTexture2D.",
            );
        return field.name;
    });
}

/**
 * What a scene's environment is so far, or each scene's of the program
 * where `scene` may be any of them (`scenes.map(loadEnvironment)`).
 */
export function sceneEnvironments(
    state: ReachState,
    scene: Reached | undefined,
    node: ts.Node,
): { textured: boolean; rotated: boolean }[] {
    const scenes = scene?.kind === "scene" ? [scene] : state.scenes;
    if (scenes.length === 0)
        return refuse(node, "A scene the engine reach does not know.");
    return scenes.map(({ value }) => {
        const known = state.environments.get(value);
        if (known) return known;
        const fresh = { textured: false, rotated: false };
        state.environments.set(value, fresh);
        return fresh;
    });
}

/** A visible textured environment skybox a scene loads: refused after its rotation. */
export function texturedSkybox(
    state: ReachState,
    scene: Reached | undefined,
    node: ts.Node,
    refusal: string,
): void {
    for (const environment of sceneEnvironments(state, scene, node)) {
        if (environment.rotated) refuse(node, refusal);
        environment.textured = true;
    }
}

/**
 * Where a creation of a profiled PBR material runs; on a path, the
 * material it made there, which carries where (`madeWhere`).
 */
export function profiledCreationRuns(
    state: ReachState,
    made: Reached | undefined,
    call: IrExpression,
): Reached | undefined {
    const index =
        made?.kind === "material"
            ? made.value.scenePbrMaterialIndex
            : undefined;
    const runs =
        index === undefined ? undefined : state.profiledPbrMaterials.get(index);
    if (!made || !runs) return made;
    const where = runsWhere(state, call);
    runs.add(where);
    const instance = { ...made };
    state.madeWhere.set(instance, where);
    return instance;
}

/**
 * The scene-code PBR material a setter's first argument is
 * (`scenePbrMaterialIndexOf`). One constructed at run time shares its
 * record with every material its creation makes, which the setter
 * stamps: where it runs is checked against where they are made
 * (`profiledStamps`).
 */
export function scenePbrMaterialOf(
    state: ReachState,
    name: string,
    call: IrExpression,
    args: readonly (Reached | undefined)[],
): number {
    const [material] = args;
    const index = scenePbrMaterialIndexOf(
        material?.kind === "material" ? material.value : {},
        name,
        (message) => refuse(call.node, message),
    );
    if (state.profiledPbrMaterials.has(index)) {
        const key = `${name}\0${index}`;
        const stamp = state.profiledStamps.get(key) ?? {
            index,
            node: call.node,
            runs: new Set(),
        };
        // A material one path made is that path's; any other, the
        // setter's own walk.
        stamp.runs.add(
            material && state.madeWhere.has(material)
                ? state.madeWhere.get(material)
                : runsWhere(state, call),
        );
        state.profiledStamps.set(key, stamp);
    }
    return index;
}

/**
 * A texture a native slot takes as a `bbl::FileTexture` or a
 * `bbl::PixelsTexture`: the reach knows it is of that storage; its
 * spelling the alternative the `bbl::StoredTexture` the IR holds it in
 * holds (`storedDiffuseOperand`).
 */
export function storedTexture(
    state: ReachState,
    texture: IrExpression,
    storage: "file" | "pixels",
    refusal: string,
): (cpp: string) => string {
    const reached = state.walk.runtimeValue(texture);
    // An optional option's (`texture?: Texture2D`) where it is passed.
    if (
        !presentMembers(texture.type).every(
            (member) => pinnedHandleKind(member) === "texture",
        ) ||
        reached?.kind !== "texture" ||
        reached.storage !== storage
    )
        refuse(texture.node, refusal);
    return (cpp) => storedDiffuseOperand(storage, `bbl::StoredTexture{${cpp}}`);
}

/**
 * A local cubemap's options as its plan packs them
 * (`localCubemapOptions`), each `loadEnvironment` result in them the
 * index of its environment, which `environments` lists in first-seen
 * order and `paths` locates among the call's operands.
 */
function localCubemapJson(
    state: ReachState,
    value: IrExpression,
    environments: (Reached & { kind: "environment" })[],
    paths: (readonly (string | number)[])[],
    path: readonly (string | number)[],
): LocalCubemapJson {
    const bound = state.walk.boundValue(value);
    if (bound?.kind === "environment") {
        const index = environments.indexOf(bound);
        if (index >= 0) return index;
        environments.push(bound);
        paths.push(path);
        return environments.length - 1;
    }
    const fields = objectFields(value);
    if (fields)
        return Object.fromEntries(
            [...fields].map(([key, field]) => [
                key,
                localCubemapJson(state, field, environments, paths, [
                    ...path,
                    key,
                ]),
            ]),
        );
    const read = unview(value);
    if (read.kind === "array" && read.elements.every((each) => !each.spread))
        return read.elements.map((element, index) =>
            localCubemapJson(state, element.value, environments, paths, [
                ...path,
                index,
            ]),
        );
    return (
        generationJson(generationValue(value)) ??
        refuse(value.node, LOCAL_CUBEMAP.static())
    );
}

/**
 * The local-cubemap family (`LOCAL_CUBEMAP`): static calls before registration, each plan packed at
 * generation into the packet a material record or a probe set holds,
 * loaded over the states its environments' loads hold
 * (`bbl::ir::held_environment`).
 */
export function localCubemapCall(
    state: ReachState,
    name: string,
    call: IrExpression,
    args: readonly (Reached | undefined)[],
    atRunTime: boolean,
): Reached | undefined {
    if (atRunTime || state.registered || state.started)
        return refuse(call.node, LOCAL_CUBEMAP.order);
    noteComposedOption(state, args[0], call, LOCAL_CUBEMAP.order);
    const failAt =
        (node: ts.Node) =>
        (message: string): never =>
            refuse(node, message);
    if (name === "enablePbrLocalCubemap") {
        const options = argument(call, 0);
        state.localCubemapCandidates = localCubemapMaxCandidates(
            options ? localCubemapJson(state, options, [], [], []) : {},
            state.localCubemapCandidates,
            failAt(call.node),
        );
        return undefined;
    }
    const maxCandidates =
        state.localCubemapCandidates ??
        refuse(call.node, LOCAL_CUBEMAP.enabled);
    if (name === "setPbrLocalEnvironmentProbeDebug") {
        const [set] = args;
        const enabled = argument(call, 1);
        const known = enabled && generationValue(enabled);
        if (set?.kind !== "pbr-local-probe-set" || typeof known !== "boolean")
            return refuse(call.node, LOCAL_CUBEMAP.debug);
        // The set's packet carries its flag: a change packs it anew over
        // the set's environments, which this call does not name.
        if ((set.plan.debug ?? false) !== known)
            return refuse(
                call.node,
                "A probe set's debug change re-packs the set over its probes' environments, which the engine reach does not spell at this call.",
            );
        return undefined;
    }
    if (name === "createPbrLocalEnvironmentProbeSet") {
        if (args[0]?.kind !== "scene")
            return refuse(
                call.node,
                "createPbrLocalEnvironmentProbeSet takes a scene the engine reach knows.",
            );
    } else {
        const index = scenePbrMaterialOf(state, name, call, args);
        state.sceneManifest.recordScenePbrLocalCubemap(
            index,
            name === "clearPbrLocalEnvironment" ? undefined : maxCandidates,
        );
        if (name === "clearPbrLocalEnvironment") return undefined;
        if (name === "setPbrLocalEnvironmentProbeSet")
            return args[1]?.kind === "pbr-local-probe-set"
                ? undefined
                : refuse(
                      call.node,
                      "setPbrLocalEnvironmentProbeSet takes a probe set the engine reach knows.",
                  );
    }
    const environments: (Reached & { kind: "environment" })[] = [];
    const paths: (readonly (string | number)[])[] = [];
    if (name !== "createPbrLocalEnvironmentProbeSet") {
        const environment = args[1];
        if (environment?.kind !== "environment")
            return refuse(call.node, LOCAL_CUBEMAP.environment);
        environments.push(environment);
        paths.push([1]);
    }
    const optionIndex = LOCAL_CUBEMAP.optionArgument(name);
    const optionArgument =
        optionIndex === undefined ? undefined : argument(call, optionIndex);
    const plan: LocalCubemapPlan = {
        kind: LOCAL_CUBEMAP.planKind(name),
        maxCandidates,
        entryFileName: state.fileName,
        options:
            optionArgument && optionIndex !== undefined
                ? localCubemapOptions(
                      name,
                      localCubemapJson(
                          state,
                          optionArgument,
                          environments,
                          paths,
                          [optionIndex],
                      ),
                      failAt(optionArgument.node),
                  )
                : {},
        environments: environments.map((environment) => environment.source),
    };
    for (const environment of environments) holdEnvironment(state, environment);
    const packet = localCubemapPacket(
        state.assetRegistry,
        plan,
        failAt(call.node),
    );
    const op = engineOperation(name)!;
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                name,
                plan.kind,
                plan.maxCandidates,
                plan.environments,
                plan.options,
                plan.debug ?? false,
                paths,
            ),
            (engine, operands) => {
                const at = spelledOperand(call, name, operands);
                const states = paths.map(([operand, ...keys]) => {
                    const field = keys.reduce<SpelledField | undefined>(
                        (current, key) =>
                            typeof key === "number"
                                ? current?.elements?.()[key]
                                : current?.field?.(key),
                        at(Number(operand)),
                    );
                    return `bbl::ir::held_environment(${
                        field?.cpp ??
                        refuse(
                            call.node,
                            "A local cubemap's environment is not spelled where its options hold it.",
                        )
                    })`;
                });
                return spellEngineOperation(op, engine, [
                    at(0).cpp,
                    packet(states),
                ]);
            },
        ),
    );
    return name === "createPbrLocalEnvironmentProbeSet"
        ? { kind: "pbr-local-probe-set", plan }
        : undefined;
}

/**
 * The load of an environment a local cubemap copies from, which holds
 * its result by the scene's environment identity
 * (`bbl::ir::hold_environment`): the pin's `EnvironmentTextures` is
 * held as that identity.
 */
function holdEnvironment(
    state: ReachState,
    environment: Reached & { kind: "environment" },
): void {
    if (state.preparedCalls.has(environment.call)) return;
    state.heldResults.set(environment.call, "gpu-environment");
    state.preparedCalls.set(
        environment.call,
        preparedCall(
            preparedKey("loadEnvironment-held", environment.initializer),
            (engine, [scene]) => {
                return readOften(
                    scene?.cpp ??
                        refuse(
                            environment.call.node,
                            "loadEnvironment takes its scene.",
                        ),
                    "scene",
                    (read) =>
                        `bbl::ir::hold_environment(${read}, ${spellEngineOperation(ENGINE_OPERATIONS.loadEnvironment, engine, [read, environment.initializer])})`,
                );
            },
        ),
    );
}

/**
 * A browser texture producer's texture (`bakeBrowserTextureCalls`),
 * packaged and made (`bakedTextureCreation`).
 */
export function bakedTexture(state: ReachState, call: IrExpression): Reached {
    const texture =
        state.bakedTextures.textures.get(call) ??
        refuse(call.node, "A browser texture the IR did not bake.");
    const creation = bakedTextureCreation(
        texture,
        state.assetRegistry,
        (message) => refuse(call.node, message),
    );
    reachFeature(state, creation.feature, call.node);
    const storage = creation.pixels ? "pixels" : "file";
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                "bakedTexture",
                creation.feature,
                storage,
                creation.cpp(""),
            ),
            (_engine, [engine]) =>
                creation.cpp(
                    engine?.cpp ??
                        refuse(
                            call.node,
                            "A baked browser texture takes its engine.",
                        ),
                ),
            { features: [creation.feature], textureStorage: storage },
        ),
    );
    return creation.pixels
        ? {
              kind: "texture",
              storage: "pixels",
              pixels: {
                  ...creation.pixels,
                  asset: stringLiteral(creation.pixels.asset),
              },
          }
        : { kind: "texture", storage: "file" };
}

/**
 * A baked Canvas2D readback (`bakeCanvasReadbackCalls`): its pixels
 * packaged, and the images its producer's directory held packaged at
 * their logical paths, which a retained style may name at run time
 * (`registerUiImageAsset`).
 */
export function bakedPixels(state: ReachState, call: IrExpression): undefined {
    const baked =
        state.bakedReadbacks.calls.get(call) ??
        refuse(call.node, "A Canvas2D readback the IR did not bake.");
    for (const image of baked.images)
        registerUiImageAsset(
            state.assetContext,
            image.source,
            image.logicalPath,
        );
    const asset = state.assetRegistry.registerAsset(
        `data:application/octet-stream;base64,${Buffer.from(baked.pixels).toString("base64")}`,
        "pixels",
    );
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey("bakedPixels", asset.output),
            () => `bbl::ir::baked_image_data(${assetPathCpp(asset.output)})`,
        ),
    );
    return undefined;
}

/**
 * The shader plugins a `loadSplat` call's third argument lists, an
 * array literal generation reads (`sceneSplatFragmentManifest`): a
 * pin's export by name, or a record the program declares with an object
 * literal (`generationDocument`) no field of which anything writes
 * (`unwrittenField`).
 */
export function splatFragments(
    state: ReachState,
    list: IrExpression,
): SplatFragmentManifest[] {
    const array = unview(list);
    if (
        array.kind !== "array" ||
        array.elements.some((element) => element.spread)
    )
        return refuse(
            list.node,
            "Splat fragments require a generation-known list.",
        );
    return array.elements.map(({ value }): SplatFragmentManifest => {
        const exported = engineConstantName(value);
        if (exported !== undefined && isSplatFragmentExport(exported))
            return { kind: "pinned", exportName: exported };
        const fail = (message: string): never => refuse(value.node, message);
        const record = (
            known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
        ): Readonly<Record<string, GenerationValue>> =>
            isGenerationRecord(known)
                ? known
                : fail(
                      "A splat fragment is a pinned export or an object literal generation knows.",
                  );
        const fields = record(generationDocument(value));
        const string = (known: GenerationValue): string =>
            typeof known === "string" ? known : fail(SPLAT_FRAGMENT_STRINGS);
        const slots =
            fields.fragmentSlots === undefined
                ? undefined
                : record(fields.fragmentSlots);
        for (const name of [
            ...Object.keys(fields),
            ...Object.keys(slots ?? {}),
        ])
            if (!unwrittenField(state.program, name))
                fail(
                    `A splat fragment whose field ${name} the program may write is not reached.`,
                );
        return sceneSplatFragmentManifest(
            {
                names: Object.keys(fields),
                id: () => string(fields.id),
                helperFunctions: () =>
                    fields.helperFunctions === undefined
                        ? undefined
                        : string(fields.helperFunctions),
                fragmentSlots: () =>
                    slots &&
                    Object.entries(slots).map(
                        ([slot, code]) => [slot, string(code)] as const,
                    ),
            },
            fail,
        );
    });
}

/**
 * A layer's or a system's options (`createSprite2DLayer`,
 * `createFacingBillboardSystem`, the options its last argument): with
 * no custom shader, prepared whole over the plain program; with one, a
 * local holding a descriptor of the family, the creation spelled with
 * the descriptor's fields read off the value the run holds.
 */
export function customShaderOption(
    state: ReachState,
    call: IrExpression,
    name: string,
    family: "sprite" | "billboard",
    options: IrExpression,
    built: {
        readonly cpp: (
            descriptor: string | undefined,
            field: (name: string) => string,
        ) => string;
        readonly customShader?: IrExpression;
        /** The options only the run knows, read off the value it holds. */
        readonly runtime?: readonly string[];
        /** Generation decisions for the options descriptor key. */
        readonly key?: PreparedKeyValue;
    },
): void {
    const shader = built.customShader;
    const unknown = (field: string): never =>
        refuse(options.node, `${name}'s ${field} has no spelling here.`);
    if (!shader && !built.runtime?.length) {
        state.prepared.set(options, built.cpp(undefined, unknown));
        state.sceneManifest.recordPlainSpriteProgram(family);
        return;
    }
    if (shader) {
        const held = unview(shader);
        const descriptor =
            held.kind === "local" ? state.walk.expression(held) : undefined;
        if (
            descriptor?.kind !== "sprite-custom-shader" ||
            descriptor.family !== family
        )
            return refuse(shader.node, spriteCustomShaderOptionRefusal(family));
    } else state.sceneManifest.recordPlainSpriteProgram(family);
    const operation = engineOperation(name);
    if (!operation) return refuseUnknownOperation(name, call);
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                name,
                family,
                shader !== undefined,
                built.runtime ?? null,
                built.key ?? null,
            ),
            (engine, operands) => {
                const at = spelledOperand(call, name, operands);
                const field = (each: string): string =>
                    at(1).field?.(each)?.number?.() ??
                    at(1).field?.(each)?.cpp ??
                    unknown(each);
                const value = shader
                    ? (at(1).field?.("customShader")?.cpp ??
                      unknown("customShader"))
                    : undefined;
                return spellEngineOperation(operation, engine, [
                    at(0).cpp,
                    built.cpp(value, field),
                ]);
            },
        ),
    );
}
