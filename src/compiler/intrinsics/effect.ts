import type { LoweringServices } from "../lowering-services.js";
// The fullscreen-effect family: `EffectWrapper`, its two draws, and the two
// setters that fill it.
//
// Upstream's `src/effect/effect-renderer.ts` is one shader module (the pin's
// own fullscreen-triangle vertex stage concatenated with the caller's
// fragment), one explicitly declared bind group, and two ways to draw it: an
// `EffectRenderer` that registers on the engine as its own `RenderingContext`
// and owns a swapchain target, and an `EffectRenderTask` scheduled in a
// scene's frame graph against a `RenderTarget` the caller made.
//
// Both halves are compile-time here for the same reason the sprite path is:
// the module text and the bind-group layout are settled by the descriptor, so
// generation composes and deploys them, and what stays at run time is the
// uniform bytes, the bound textures, and the pass.
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import {
    EFFECT_CLEAR_COLOR_DEFAULT,
    effectRendererOptionsCpp,
    effectTaskOptionsCpp,
    ENGINE_OPERATIONS,
    spriteClearColorCpp,
} from "../../engine-operations.js";
import {
    isStringValue,
    type CompiledBlendState,
    type EffectBindingManifest,
    type EffectManifest,
    type Value,
} from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import { texture2DFromRecord } from "../data-sinks/resources.js";
import { compileBlendState, type BlendStateContext } from "../blend-state.js";
import {
    compileStaticNumber,
    validateObjectProperties,
    type ObjectValidationContext,
    type PositiveIntegerContext,
} from "../option-helpers.js";

export interface EffectIntrinsicContext
    extends
        IntrinsicCallContext,
        BlendStateContext,
        ObjectValidationContext,
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "requireDefaultEngine"
            | "requireEngine"
            | "expectSameEngine"
            | "unwrap"
            | "expectObjectLiteral"
            | "objectProperty"
            | "cppString"
            | "compileBoolean"
            | "compileNumber"
            | "compileStaticString"
            | "sceneManifest"
            | "emit"
            | "fail"
            | "dataLowerer"
            | "dataTypes"
            | "checker"
            | "withRecordScopes"
        > {}

/**
 * `setEffectTexture`'s binding key (`bbl::EffectBindingKey`): a binding
 * number, or a name or number as text (`matchesBinding`), from the C++ of
 * a value held as that kind.
 */
export function effectBindingKeyCpp(
    kind: "number" | "string",
    cpp: string,
): string {
    return kind === "number"
        ? `bbl::EffectBindingKey{static_cast<double>(${cpp})}`
        : `bbl::EffectBindingKey{std::string(${cpp})}`;
}

/**
 * A binding key known only at run time to be a name or a number (a
 * `[string | number, ...]` table's lane): stored as that union, it keys by
 * whichever it is.
 */
function nameOrNumberKey(
    context: EffectIntrinsicContext,
    key: Value,
    node: ts.Expression,
): string | undefined {
    const union = context.dataTypes.fromTsType(
        context.checker.getTypeAtLocation(node),
        node,
    );
    if (
        union?.kind !== "union" ||
        union.members.length !== 2 ||
        !union.members.some((member) => member.kind === "number") ||
        !union.members.some((member) => member.kind === "string")
    )
        return undefined;
    const stored = context.dataLowerer.compileKnownValueForSink(
        key,
        union,
        node,
    );
    return `std::visit([](const auto& member) { return bbl::EffectBindingKey{member}; }, ${stored})`;
}

/** The pin's own align4 on a uniform binding's declared byte length. */
function align4(value: number): number {
    return (value + 3) & ~3;
}

/** `createUniformEffectWrapper`'s rules, in either pipeline. */
export const UNIFORM_EFFECT = {
    options: ["name", "fragmentWGSL", "uniformByteLength"],
    optionsRefusal:
        "A uniform effect wrapper takes a name, fragmentWGSL, and uniformByteLength; a custom vertexWGSL is not lowered.",
    required:
        "createUniformEffectWrapper requires fragmentWGSL and uniformByteLength.",
    emptyFragment: "createUniformEffectWrapper requires non-empty WGSL.",
    byteLength: "A uniform effect byte length must be positive.",
} as const;

/**
 * A uniform effect wrapper's effect: its fragment over one uniform binding of
 * the pin's aligned byte length; `fail` takes the option a refusal is about.
 */
export function uniformEffectManifest(
    name: string | undefined,
    fragment: string,
    byteLength: number,
    fail: (option: "fragmentWGSL" | "uniformByteLength", message: string) => never,
): EffectManifest {
    if (fragment.trim().length === 0)
        fail("fragmentWGSL", UNIFORM_EFFECT.emptyFragment);
    const uniformBytes = align4(byteLength);
    if (uniformBytes <= 0) fail("uniformByteLength", UNIFORM_EFFECT.byteLength);
    return {
        family: "uniform-effect",
        name: name ?? "uniform-effect-wrapper",
        fragment,
        bindings: [
            {
                name: "",
                binding: 0,
                kind: "uniform",
                uniformBytes,
                texture: -1,
            },
        ],
    };
}

/** `{ r, g, b, a }` as the runtime's own colour, defaulting to opaque black. */
function clearColor(
    context: EffectIntrinsicContext,
    object: ts.ObjectLiteralExpression | undefined,
): string {
    const value = object
        ? context.objectProperty(object, "clearColor")
        : undefined;
    if (!value) return EFFECT_CLEAR_COLOR_DEFAULT;
    const record = context.expectObjectLiteral(value);
    return spriteClearColorCpp((name) => {
        const component = context.objectProperty(record, name);
        return component && context.compileNumber(component, "float");
    });
}

/** The pin's `clear` default is true; only an explicit false turns it off. */
function clearFlag(
    context: EffectIntrinsicContext,
    object: ts.ObjectLiteralExpression | undefined,
): string {
    const value = object ? context.objectProperty(object, "clear") : undefined;
    return value ? context.compileBoolean(value) : "true";
}

/**
 * A `createEffectWrapper` descriptor's record, the entry compiler's and the
 * IR's engine reach alike: the pin's own default name when it names none,
 * and a fragment body that is not empty.
 */
export function effectWrapperRecord(
    name: string | undefined,
    fragment: string,
    bindings: EffectBindingManifest[],
    blend: CompiledBlendState | undefined,
    failFragment: (message: string) => never,
) {
    if (fragment.trim().length === 0)
        failFragment(
            "createEffectWrapper: 'fragmentWGSL' must be a non-empty WGSL string.",
        );
    return {
        family: "effect" as const,
        name: name ?? "effect-wrapper",
        fragment,
        bindings,
        ...(blend ? { blend } : {}),
    };
}

/**
 * One `bindings` entry as generation knows it, before `effectBindings`
 * reads it as the pin does; `fail` refuses at the named field's own site.
 */
export interface EffectBindingEntry {
    readonly name?: string;
    readonly binding: number;
    readonly kind: string;
    readonly uniformByteLength?: number;
    readonly textureSampleType?: string;
    readonly viewDimension?: string;
    readonly samplerType?: string;
    readonly textureBinding?: string | number;
    readonly fail: (
        field:
            | "entry"
            | "binding"
            | "kind"
            | "textureSampleType"
            | "viewDimension"
            | "samplerType"
            | "textureBinding",
        message: string,
    ) => never;
}

/**
 * The `bindings` array, read as the pin reads it, the entry compiler's and
 * the IR's engine reach alike: sorted by binding number, duplicates
 * refused, and each sampler resolved to the texture it pairs with.
 */
export function effectBindings(
    entries: readonly EffectBindingEntry[],
): EffectBindingManifest[] {
    const bindings: EffectBindingManifest[] = [];
    // Only a sampler has a second pass to run.
    const samplers: Array<{
        entry: EffectBindingEntry;
        manifest: EffectBindingManifest;
    }> = [];
    for (const entry of entries) {
        const { kind, binding } = entry;
        if (kind !== "uniform" && kind !== "texture" && kind !== "sampler")
            entry.fail(
                "kind",
                "An effect binding is a uniform, a texture, or a sampler.",
            );
        if (!Number.isInteger(binding) || binding < 0)
            entry.fail(
                "binding",
                "An effect binding number is a non-negative integer literal.",
            );
        if (bindings.some((existing) => existing.binding === binding))
            entry.fail(
                "binding",
                `createEffectWrapper: duplicate binding ${binding}.`,
            );
        const manifest: EffectBindingManifest = {
            name: entry.name ?? "",
            binding,
            kind,
            // The pin aligns a uniform binding's declared length to four and
            // defaults it to sixteen; both live in `createBindingSlots`.
            uniformBytes:
                kind === "uniform" ? align4(entry.uniformByteLength ?? 16) : 0,
            texture: -1,
        };
        if (kind === "texture") {
            const type = entry.textureSampleType;
            if (type !== undefined) {
                if (type !== "float" && type !== "depth")
                    entry.fail(
                        "textureSampleType",
                        "Effect textures support float or depth samples.",
                    );
                manifest.textureSampleType = type;
            }
            const view = entry.viewDimension;
            if (
                view !== undefined &&
                view !== "2d" &&
                view !== "2d-array" &&
                view !== "3d"
            )
                entry.fail(
                    "viewDimension",
                    "Effect textures take a 2d, a 2d-array or a 3d view.",
                );
            // A Texture3D fills a 3d view and only a CSM receiver texture, a
            // depth array, fills a 2d-array one.
            if (view === "3d") {
                if (manifest.textureSampleType === "depth")
                    entry.fail(
                        "viewDimension",
                        "A depth effect texture takes a 2d or a 2d-array view.",
                    );
                manifest.viewDimension = "3d";
            }
            if (view === "2d-array") {
                if (manifest.textureSampleType !== "depth")
                    entry.fail(
                        "viewDimension",
                        "A 2d-array effect texture is a depth texture: only getCsmReceiverTexture fills one.",
                    );
                manifest.viewDimension = "2d-array";
            }
        }
        bindings.push(manifest);
        if (kind === "sampler") {
            const type = entry.samplerType;
            if (
                type !== undefined &&
                type !== "filtering" &&
                type !== "comparison"
            )
                entry.fail(
                    "samplerType",
                    "Effect samplers take the filtering or the comparison binding type.",
                );
            if (type === "comparison") manifest.comparison = true;
            samplers.push({ entry, manifest });
        }
    }
    bindings.sort((left, right) => left.binding - right.binding);
    const textures = bindings.filter((manifest) => manifest.kind === "texture");
    for (const { entry, manifest } of samplers) {
        // The pin's own resolution: the texture `textureBinding` identifies
        // when the descriptor supplies one, the first texture slot otherwise.
        // `matchesBinding` accepts either the slot's name or its index
        // printed as a string.
        const reference = entry.textureBinding;
        const match =
            reference === undefined
                ? textures[0]
                : typeof reference === "string"
                  ? textures.find(
                        (texture) =>
                            texture.name === reference ||
                            String(texture.binding) === reference,
                    )
                  : textures.find((texture) => texture.binding === reference);
        const site = reference === undefined ? "entry" : "textureBinding";
        if (!match)
            return entry.fail(
                site,
                `Effect sampler binding ${manifest.binding} names a texture ` +
                    "binding the descriptor does not declare, and there is " +
                    "no texture slot to fall back to.",
            );
        // The pin binds the texture's own sampler (`bindGroupEntry`), and the
        // only depth texture whose sampler compares is a CSM receiver
        // texture, which is a 2d-array view.
        if (
            manifest.comparison
                ? match.viewDimension !== "2d-array"
                : match.textureSampleType === "depth"
        )
            entry.fail(
                site,
                manifest.comparison
                    ? "A comparison effect sampler samples a 2d-array depth texture, the CSM receiver texture whose sampler compares."
                    : "A depth effect texture supports textureLoad or, as a 2d-array CSM receiver texture, a comparison sampler; a filtering sampler over it is not lowered.",
            );
        // The ORDINAL, not the binding number: a PAL holds its uploaded
        // textures in the order this list gives them, so resolving to a
        // position here is what saves both backends a rescan at draw time.
        manifest.texture = textures.indexOf(match);
    }
    return bindings;
}

/** The `bindings` array as the source writes it (`effectBindings`). */
function compileBindings(
    context: EffectIntrinsicContext,
    object: ts.ObjectLiteralExpression,
): EffectBindingManifest[] {
    const value = context.objectProperty(object, "bindings");
    if (!value) return [];
    const unwrapped = context.unwrap(value);
    if (!ts.isArrayLiteralExpression(unwrapped)) {
        context.fail(
            value,
            "createEffectWrapper 'bindings' is an array literal.",
        );
    }
    return effectBindings(
        unwrapped.elements.map((element): EffectBindingEntry => {
            const entry = context.expectObjectLiteral(element);
            validateObjectProperties(
                context,
                entry,
                [
                    "name",
                    "binding",
                    "kind",
                    "uniformByteLength",
                    "textureBinding",
                    "textureSampleType",
                    "viewDimension",
                    "samplerType",
                ],
                "Reached effect bindings declare name, binding, kind, " +
                    "uniformByteLength, textureBinding, textureSampleType and " +
                    "viewDimension and samplerType; visibility is not lowered.",
            );
            const property = (name: string) =>
                context.objectProperty(entry, name);
            const bindingExpression = property("binding");
            const kindExpression = property("kind");
            if (!bindingExpression || !kindExpression)
                context.fail(
                    entry,
                    "An effect binding declares 'binding' and 'kind'.",
                );
            const text = (name: string) => {
                const field = property(name);
                return field && context.compileStaticString(field);
            };
            const kind = context.compileStaticString(kindExpression);
            const nameText = text("name");
            const uniformExpression = property("uniformByteLength");
            const sampleType = text("textureSampleType");
            const view = text("viewDimension");
            const samplerType = text("samplerType");
            const reference = property("textureBinding");
            const named = reference && context.unwrap(reference);
            const nodes = {
                entry,
                binding: bindingExpression,
                kind: kindExpression,
                textureSampleType: property("textureSampleType") ?? entry,
                viewDimension: property("viewDimension") ?? entry,
                samplerType: property("samplerType") ?? entry,
                textureBinding: reference ?? entry,
            };
            return {
                ...(nameText === undefined ? {} : { name: nameText }),
                binding: compileStaticNumber(
                    context,
                    bindingExpression,
                    "an effect binding number",
                ),
                kind,
                ...(kind === "uniform" && uniformExpression
                    ? {
                          uniformByteLength: compileStaticNumber(
                              context,
                              uniformExpression,
                              "an effect uniform byte length",
                          ),
                      }
                    : {}),
                ...(kind === "texture" && sampleType !== undefined
                    ? { textureSampleType: sampleType }
                    : {}),
                ...(kind === "texture" && view !== undefined
                    ? { viewDimension: view }
                    : {}),
                ...(kind === "sampler" && samplerType !== undefined
                    ? { samplerType }
                    : {}),
                ...(kind === "sampler" && named
                    ? {
                          textureBinding: ts.isStringLiteral(named)
                              ? named.text
                              : compileStaticNumber(
                                    context,
                                    named,
                                    "an effect sampler's textureBinding",
                                ),
                      }
                    : {}),
                fail: (field, message) => context.fail(nodes[field], message),
            };
        }),
    );
}

export function compileEffectIntrinsic(
    context: EffectIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    switch (importedName) {
        case "createUniformEffectWrapper": {
            context.expectArgumentCount(call, 2, 2);
            const engine = context.requireEngine(
                context.compileValue(argumentAt(call, 0)),
                call,
            );
            const object = context.expectObjectLiteral(argumentAt(call, 1));
            validateObjectProperties(
                context,
                object,
                UNIFORM_EFFECT.options,
                UNIFORM_EFFECT.optionsRefusal,
            );
            const fragmentExpression = context.objectProperty(
                object,
                "fragmentWGSL",
            );
            const byteLengthExpression = context.objectProperty(
                object,
                "uniformByteLength",
            );
            if (!fragmentExpression || !byteLengthExpression) {
                context.fail(object, UNIFORM_EFFECT.required);
            }
            const fragment = context.compileStaticString(fragmentExpression);
            const byteLength = compileStaticNumber(
                context,
                byteLengthExpression,
                "a uniform effect byte length",
            );
            const nameExpression = context.objectProperty(object, "name");
            const index = context.sceneManifest.recordEffect(
                uniformEffectManifest(
                    nameExpression
                        ? context.compileStaticString(nameExpression)
                        : undefined,
                    fragment,
                    byteLength,
                    (option, message) =>
                        context.fail(
                            option === "fragmentWGSL"
                                ? fragmentExpression
                                : byteLengthExpression,
                            message,
                        ),
                ),
            );
            for (const feature of ENGINE_OPERATIONS.createEffectWrapper
                .features)
                context.reachFeature(feature, call);
            return {
                kind: "effect-wrapper",
                cpp: ENGINE_OPERATIONS.createEffectWrapper.spell(engine, [
                    engine,
                    `${index}u`,
                ]),
                engineCpp: engine,
            };
        }

        case "createEffectWrapper": {
            context.expectArgumentCount(call, 2, 2);
            const engine = context.requireEngine(
                context.compileValue(argumentAt(call, 0)),
                call,
            );
            const object = context.expectObjectLiteral(argumentAt(call, 1));
            validateObjectProperties(
                context,
                object,
                ["name", "fragmentWGSL", "bindings", "blend"],
                "Reached effect wrappers take a name, a fragmentWGSL body, " +
                    "bindings and a blend state; a custom vertexWGSL is not " +
                    "lowered.",
            );
            const fragmentExpression = context.objectProperty(
                object,
                "fragmentWGSL",
            );
            if (!fragmentExpression) {
                context.fail(
                    object,
                    "createEffectWrapper requires 'fragmentWGSL'.",
                );
            }
            const fragment = context.compileStaticString(fragmentExpression);
            const nameExpression = context.objectProperty(object, "name");
            const blendExpression = context.objectProperty(object, "blend");
            const index = context.sceneManifest.recordEffect(
                effectWrapperRecord(
                    nameExpression
                        ? context.compileStaticString(nameExpression)
                        : undefined,
                    fragment,
                    compileBindings(context, object),
                    blendExpression
                        ? compileBlendState(context, blendExpression)
                        : undefined,
                    (message) => context.fail(fragmentExpression, message),
                ),
            );
            for (const feature of ENGINE_OPERATIONS.createEffectWrapper
                .features)
                context.reachFeature(feature, call);
            return {
                kind: "effect-wrapper",
                cpp: ENGINE_OPERATIONS.createEffectWrapper.spell(engine, [
                    engine,
                    `${index}u`,
                ]),
                engineCpp: engine,
            };
        }

        case "setUniformEffectUniforms":
        case "setEffectUniforms": {
            // The reached form is the pin's single-payload arm, which writes
            // the wrapper's first uniform slot. The record arm keys by
            // binding name or index and no reached scene writes one.
            context.expectArgumentCount(call, 2, 2);
            const wrapper = context.compileValue(argumentAt(call, 0));
            context.expectKind(wrapper, "effect-wrapper", argumentAt(call, 0));
            const data = context.compileValue(argumentAt(call, 1));
            if (data.kind !== "data" || data.dataType?.kind !== "f32array") {
                context.fail(
                    argumentAt(call, 1),
                    "Reached effect uniforms come from a Float32Array; the " +
                        "per-binding record form is not lowered.",
                );
            }
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.setEffectUniforms.spell(
                    context.requireEngine(wrapper, call),
                    [wrapper.cpp, data.cpp],
                ),
            };
        }

        case "disposeEffectWrapper": {
            context.expectArgumentCount(call, 1, 1);
            const wrapper = context.compileValue(argumentAt(call, 0));
            context.expectKind(wrapper, "effect-wrapper", argumentAt(call, 0));
            context.reachFeature("effect:wrapper-disposal", call);
            return {
                kind: "void",
                cpp: `bbl::dispose_effect_wrapper(${context.requireEngine(wrapper, call)}, ${wrapper.cpp})`,
            };
        }

        case "setEffectTexture": {
            context.expectArgumentCount(call, 3, 3);
            const wrapper = context.compileValue(argumentAt(call, 0));
            context.expectKind(wrapper, "effect-wrapper", argumentAt(call, 0));
            // `bindingNameOrIndex`: a number matches the binding, a string its
            // name or its number as text (`matchesBinding`).
            const key = context.compileValue(argumentAt(call, 1));
            const keyCpp =
                key.kind === "number" || key.dataType?.kind === "number"
                    ? effectBindingKeyCpp("number", key.cpp)
                    : isStringValue(key)
                      ? effectBindingKeyCpp("string", key.cpp)
                      : (nameOrNumberKey(context, key, argumentAt(call, 1)) ??
                        context.fail(
                            argumentAt(call, 1),
                            "An effect texture binding is a name or a binding number.",
                        ));
            const given = context.compileValue(argumentAt(call, 2));
            const texture =
                texture2DFromRecord(context, given, argumentAt(call, 2)) ??
                given;
            if (texture.kind !== "render-texture") {
                context.expectKind(texture, "texture", argumentAt(call, 2));
                if (
                    !texture.csmReceiverTexture &&
                    texture.textureStorage !== "solid" &&
                    texture.textureStorage !== "pixels" &&
                    texture.textureStorage !== "stored" &&
                    !(
                        texture.dataType?.kind === "handle" &&
                        texture.dataType.handle === "texture"
                    )
                ) {
                    context.fail(
                        argumentAt(call, 2),
                        "Reached effect textures come from createSolidTexture2D, createTexture2DFromPixels, createTexture3DFromPixels, getCsmReceiverTexture or a render target.",
                    );
                }
            }
            context.expectSameEngine(wrapper, texture, call);
            // A CSM receiver texture's native value is its generator.
            return {
                kind: "void",
                cpp:
                    `bbl::${texture.csmReceiverTexture ? "set_effect_csm_texture" : "set_effect_texture"}(` +
                    `${context.requireEngine(wrapper, call)}, ` +
                    `${wrapper.cpp}, ${keyCpp}, ${texture.cpp})`,
            };
        }

        case "createEffectRenderer": {
            context.expectArgumentCount(call, 2, 3);
            const surface = context.compileValue(argumentAt(call, 0));
            context.expectKind(surface, "engine", argumentAt(call, 0));
            const wrapper = context.compileValue(argumentAt(call, 1));
            context.expectKind(wrapper, "effect-wrapper", argumentAt(call, 1));
            const object = call.arguments[2]
                ? context.expectObjectLiteral(call.arguments[2])
                : undefined;
            if (object) {
                validateObjectProperties(
                    context,
                    object,
                    ["name", "clear", "clearColor"],
                    "Reached effect renderers take a name and clear state; " +
                        "the per-frame 'update' callback is not lowered.",
                );
            }
            for (const feature of ENGINE_OPERATIONS.createEffectRenderer
                .features)
                context.reachFeature(feature, call);
            return {
                kind: "effect-renderer",
                cpp: ENGINE_OPERATIONS.createEffectRenderer.spell(surface.cpp, [
                    surface.cpp,
                    wrapper.cpp,
                    effectRendererOptionsCpp(
                        clearFlag(context, object),
                        clearColor(context, object),
                    ),
                ]),
                engineCpp: surface.engineCpp ?? surface.cpp,
            };
        }

        case "registerEffectRenderer": {
            context.expectArgumentCount(call, 1, 1);
            const renderer = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                renderer,
                "effect-renderer",
                argumentAt(call, 0),
            );
            for (const feature of ENGINE_OPERATIONS.registerEffectRenderer
                .features)
                context.reachFeature(feature, call);
            return {
                kind: "void",
                cpp: ENGINE_OPERATIONS.registerEffectRenderer.spell(
                    renderer.engineCpp ?? context.requireDefaultEngine(call),
                    [renderer.cpp],
                ),
            };
        }

        case "createUniformEffectRenderTask":
        case "createEffectRenderTask": {
            context.expectArgumentCount(call, 2, 3);
            const object = context.expectObjectLiteral(argumentAt(call, 0));
            validateObjectProperties(
                context,
                object,
                ["name", "effect", "target", "clear", "clearColor"],
                "An effect render task takes a name, an effect, a target " +
                    "and clear state.",
            );
            const engine = context.requireEngine(
                context.compileValue(argumentAt(call, 1)),
                call,
            );
            const scene = call.arguments[2]
                ? context.compileValue(call.arguments[2])
                : undefined;
            if (scene) {
                context.expectKind(scene, "scene", argumentAt(call, 2));
            }
            const nameExpression = context.objectProperty(object, "name");
            const effectExpression = context.objectProperty(object, "effect");
            const targetExpression = context.objectProperty(object, "target");
            if (!nameExpression || !effectExpression || !targetExpression) {
                context.fail(
                    object,
                    "An effect render task declares 'name', 'effect' and " +
                        "'target'.",
                );
            }
            const wrapper = context.compileValue(effectExpression);
            context.expectKind(wrapper, "effect-wrapper", effectExpression);
            if (scene) {
                context.expectSameEngine(wrapper, scene, call);
            }
            const target = context.compileValue(targetExpression);
            context.expectKind(target, "render-target", targetExpression);
            context.reachFeature("effect:wrapper", call);
            context.reachFeature("effect:task", call);
            context.reachFeature(
                scene ? "renderer:scene" : "renderer:frame-graph",
                call,
            );
            return {
                kind: "task",
                cpp: ENGINE_OPERATIONS.createEffectRenderTask.spell(engine, [
                    effectTaskOptionsCpp(
                        context.cppString(
                            context.compileStaticString(nameExpression),
                        ),
                        wrapper.cpp,
                        target.cpp,
                        clearFlag(context, object),
                        clearColor(context, object),
                    ),
                    engine,
                ]),
                engineCpp: engine,
                effectTask: true,
            };
        }

        default:
            return undefined;
    }
}
