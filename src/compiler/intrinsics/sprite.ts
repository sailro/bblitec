import { EmissionMap } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { absenceOf, knownCondition, staticBooleanOf } from "../values/model.js";
import { argumentAt } from "../syntax.js";
import type { Feature, Value } from "../types.js";
import { renderClosure } from "../closure-captures.js";
import type { IntrinsicCallContext } from "./context.js";
import { validateObjectProperties } from "../option-helpers.js";
import {
    isDataTuple,
    isUndefinedDataType,
    tupleComponents,
    type DataType,
} from "../data-types.js";
import { handleCppType } from "../data-types/handles.js";
import {
    ENGINE_OPERATIONS,
    SPRITE_2D_HIT,
    SPRITE_ANIMATION_MANAGER_OPTIONS_REFUSAL,
    SPRITE_DEPTH_HOST_REFUSAL,
    SPRITE_RENDERER_DEPTH_REFUSAL,
    sprite2DLayerOptionsCpp,
    sprite2DPropsStructCpp,
    billboardOptions,
    billboardPropsStructCpp,
    alphaToCoverageCpp,
    billboardSystemCreationCpp,
    billboardSystemOptionsCpp,
    type BillboardSystemSpelling,
    SPRITE_CLEAR_COLOR_DEFAULT,
    spriteClearColorCpp,
    spriteRendererOptionsCpp,
    type Sprite2DLayerSpelling,
    type Sprite2DPropsSpelling,
    SPRITE_CUSTOM_SHADER_FAMILIES,
    spriteCustomShaderProgram,
    spriteCustomShaderFields,
    spriteCustomShaderOptionRefusal,
    spriteCustomShaderRefusals,
    type SpriteCustomShaderFactory,
    updateTexture2DFromPixelsCpp,
    gridSpriteAtlasCpp,
    gridSpriteAtlasOptionsCpp,
} from "../../engine-operations.js";
import { retainedOptions, emitPresentOption } from "./retained-options.js";
import {
    addressModeCppByPin,
    pixelsTextureNamedOptions,
    pixelsTextureOptionsCpp,
    textureFilterCppByPin,
    type PixelsTextureFactory,
} from "../../pinned-address-modes.js";
import {
    staticTableValue,
    tableEntry,
    tableOptionValue,
    type TableOption,
} from "../table-options.js";
import {
    staticNumberValue,
    type PositiveIntegerContext,
} from "../option-helpers.js";
import { parseBlendExport } from "../../lowering/pinned-blend-table.js";
import {
    compileNullableHitRecord,
    numberField,
    type HitRecordContext,
} from "./hit-record.js";
import { stringLiteral } from "../../cpp-literals.js";
import {
    billboardSystemDefaults,
    loadSpriteAtlasDefaults,
    sprite2DLayerDefaults,
} from "../../lowering/pinned-factory-defaults.js";

export interface SpriteIntrinsicContext
    extends
        IntrinsicCallContext,
        PositiveIntegerContext,
        HitRecordContext,
        Pick<
            LoweringServices,
            | "dataTypes"
            | "dataLowerer"
            | "checker"
            | "unwrap"
            | "requireDefaultEngine"
            | "requireEngine"
            | "engineFor"
            | "expectSameEngine"
            | "compileVec3"
            | "compileBoolean"
            | "conditions"
            | "compileNumber"
            | "evaluator"
            | "registerSpriteAtlasAsset"
            | "probePixelsAsset"
            | "allocateTemporaryCppName"
            | "bindings"
            | "compileSpriteAtlas"
            | "sceneManifest"
            | "emit"
            | "captureManagedClosureLines"
            | "useNativeValue"
            | "propertyName"
            | "fail"
            | "admissions"
        > {}

/**
 * The pin's billboard blend descriptors are pure-data exports a scene
 * imports by name, so an identifier naming one compiles to the native
 * factory the billboard lowerer emits for it. Resolving by name rather than
 * by a list of cases means a descriptor the pin adds needs no change here;
 * one it removes fails at the native link, naming the symbol.
 */
export function compileSpriteConstant(importedName: string): Value | undefined {
    const blend = parseBlendExport(importedName);
    if (!blend) {
        return undefined;
    }
    return {
        kind: "sprite-blend",
        cpp: blendDescriptorFactoryCpp(blend.symbol),
        // The export the scene named. Every question a call site asks about
        // the descriptor -- which family, which mode -- comes from parsing
        // this once, so none of them is spelled twice.
        staticString: importedName,
    };
}

/**
 * The native factory a `blendMode` option names, or the one the factory's
 * own `opts.blendMode ?? <export>` falls back to.
 *
 * The family is checked because the two sets are not interchangeable: a 2D
 * descriptor at a billboard system would otherwise compile straight through
 * to a `sprite_blend_*` factory the billboard pipeline cannot mean.
 */
/** The native factory of a pinned blend descriptor's symbol. */
function blendDescriptorFactoryCpp(symbol: string): string {
    return `bbl::${symbol}()`;
}

/** The blend descriptor a pinned sprite or billboard factory defaults to. */
export function pinnedDefaultBlendCpp(
    family: "sprite" | "billboard",
    fallbackExport: string,
    fail: (message: string) => never,
): string {
    const fallback = parseBlendExport(fallbackExport);
    if (fallback?.family !== family)
        fail(
            `The pinned ${family} factory defaults its blend to '${fallbackExport}', which is not a ${family} descriptor.`,
        );
    return blendDescriptorFactoryCpp(fallback.symbol);
}

/** A pinned blend descriptor export a `family` factory's `blendMode` names. */
export function blendModeCpp(
    family: "sprite" | "billboard",
    exportName: string,
    fail: (message: string) => never,
): string {
    const named = parseBlendExport(exportName);
    if (named?.family !== family)
        fail(
            `blendMode must be one of the pinned ${family}Blend* descriptors.`,
        );
    return blendDescriptorFactoryCpp(named.symbol);
}

function blendOption(
    context: SpriteIntrinsicContext,
    options: Value | undefined,
    family: "sprite" | "billboard",
    node: ts.Node,
    fallbackExport: string,
): string {
    const blendMode = property(options, "blendMode");
    if (!blendMode)
        return pinnedDefaultBlendCpp(family, fallbackExport, (message) =>
            context.fail(node, message),
        );
    const named =
        blendMode.kind === "sprite-blend" && blendMode.staticString
            ? parseBlendExport(blendMode.staticString)
            : undefined;
    if (!named || named.family !== family) {
        context.fail(
            node,
            `blendMode must be one of the pinned ${family}Blend* descriptors.`,
        );
    }
    const feature = blendDescriptorFeature(named);
    if (feature) context.reachFeature(feature, node);
    return blendMode.cpp;
}

/**
 * The feature a pinned blend descriptor reaches beyond its family's: the
 * cutout mode is the one billboard descriptor with a second pipeline
 * behind it, so naming it reaches that arm's shader.
 */
export function blendDescriptorFeature(named: {
    readonly family: string;
    readonly cutout: boolean;
}): Feature | undefined {
    return named.family === "billboard" && named.cutout
        ? "sprite:billboard-cutout"
        : undefined;
}

/**
 * The extra textures a custom shader binds after the atlas.
 *
 * Each entry names an identifier the caller's WGSL samples through
 * `<name>Tex` / `<name>Samp`, so the name has to be settled here; the
 * texture beside it is an ordinary runtime value the layer or system binds.
 */
function extraTextureOption(
    context: SpriteIntrinsicContext,
    options: Value | undefined,
    factory: SpriteCustomShaderFactory,
    node: ts.Node,
): { name: string; cpp: string }[] {
    const named = property(options, "extraTextures");
    if (!named) {
        return [];
    }
    const refusals = spriteCustomShaderRefusals(factory);
    if (named.kind !== "tuple" || !named.tupleElements) {
        context.fail(node, refusals.extraTextures);
    }
    return named.tupleElements.map((entry) => {
        const name = entry.recordProperties?.["name"];
        const texture = entry.recordProperties?.["texture"];
        if (
            entry.kind !== "record" ||
            name?.staticString === undefined ||
            texture?.kind !== "texture"
        ) {
            context.fail(node, refusals.extraTexture);
        }
        return { name: name.staticString, cpp: texture.cpp };
    });
}

/**
 * The values a `customShader` option settles on the record: whether there is
 * a descriptor, the extra textures it binds, and their shader identifiers.
 *
 * The pin's own hook copies the descriptor onto the layer or system and
 * every later read goes through it, so the program itself is composed once
 * per family and what the record carries is only this binding metadata. The
 * family is checked because a 2D descriptor names a fragment written against
 * a varying struct carrying `uv` and `tint` alone, which a billboard stage would
 * compile against a different contract behind the same names.
 */
function customShaderOption(
    context: SpriteIntrinsicContext,
    options: Value | undefined,
    family: "sprite" | "billboard",
    node: ts.Node,
): { program: string; textures: string; textureNames: string } {
    const named = property(options, "customShader");
    if (!named) {
        context.sceneManifest.recordPlainSpriteProgram(family);
        return spriteCustomShaderFields(undefined);
    }
    if (named.kind !== `${family}-custom-shader`) {
        context.fail(node, spriteCustomShaderOptionRefusal(family));
    }
    // The descriptor's extra textures travel with the flag: they are what
    // the layer or system binds after its atlas, in the order the WGSL
    // declares them. The factory always sets the list, empty or not, so an
    // absent one is this compiler disagreeing with itself rather than the
    // scene naming something odd.
    if (!named.spriteCustomTextures) {
        context.fail(
            node,
            "A custom-shader descriptor reached a layer without its texture list.",
        );
    }
    if (!named.spriteCustomTextureNames) {
        context.fail(
            node,
            "A custom-shader descriptor reached a layer without its texture names.",
        );
    }
    if (named.spriteCustomShaderIndex === undefined) {
        context.fail(
            node,
            "A custom-shader descriptor reached a layer without its program index.",
        );
    }
    return {
        program: `${named.spriteCustomShaderIndex}u`,
        textures: `{${named.spriteCustomTextures.join(", ")}}`,
        textureNames: `{${named.spriteCustomTextureNames
            .map(stringLiteral)
            .join(", ")}}`,
    };
}

/**
 * Reads an options record written as an object literal at the call site.
 * Babylon Lite's sprite entry points all take one, and every reached call
 * writes it inline, so the record is the compile-time thing it looks like.
 */
/** The object literal an options argument must be, for the shared
 *  property validator to name what a scene wrote. */
function optionsLiteral(
    context: SpriteIntrinsicContext,
    expression: ts.Expression,
): ts.ObjectLiteralExpression {
    const unwrapped = context.unwrap(expression);
    if (!ts.isObjectLiteralExpression(unwrapped)) {
        context.fail(
            expression,
            "These options must be written as an object literal.",
        );
    }
    return unwrapped;
}

function optionsRecord(
    context: SpriteIntrinsicContext,
    expression: ts.Expression | undefined,
    label: string,
): Value | undefined {
    if (!expression) {
        return undefined;
    }
    const value = context.compileValue(expression);
    if (value.kind !== "record") {
        context.fail(
            expression,
            `${label} options must be written as an object literal.`,
        );
    }
    return value;
}

function property(options: Value | undefined, name: string): Value | undefined {
    return options?.recordProperties?.[name];
}

export const spriteDepthMode: TableOption = {
    table: {
        none: "bbl::Sprite2DDepthMode::none",
        test: "bbl::Sprite2DDepthMode::test",
        "test-write": "bbl::Sprite2DDepthMode::test_write",
    },
    refusal:
        'createSprite2DLayer depth must be "none", "test", or "test-write".',
    name: "sprite layer depth mode",
    label: "depth_mode",
};

function isSpriteDepthMode(
    mode: string,
): mode is NonNullable<Value["spriteDepthMode"]> {
    return Object.prototype.hasOwnProperty.call(spriteDepthMode.table, mode);
}

/**
 * A pixels factory's options (`PixelsTexture2DOptions`,
 * `PixelsTexture3DOptions`), as the record the generated factory resolves
 * against the pin's own defaults.
 *
 * The sampler fields keep their pinned string literals. `srgb` is the
 * separate format bit: it selects `rgba8unorm-srgb`, changing how a sampled
 * texel decodes rather than how it is filtered or addressed.
 */
function pixelsSamplerOptions(
    context: SpriteIntrinsicContext,
    expression: ts.Expression | undefined,
    factory: PixelsTextureFactory,
): { cpp: string; options?: string; named: Record<string, string> } {
    if (!expression) {
        return { cpp: "", named: {} };
    }
    const options = optionsRecord(context, expression, factory);
    const named = pixelsTextureNamedOptions(
        Object.entries(options?.recordProperties ?? {}).map(
            ([field, value]) =>
                [
                    field,
                    field === "srgb"
                        ? value.kind === "boolean"
                            ? value.staticBoolean
                            : undefined
                        : value.staticString,
                ] as const,
        ),
        (message) => context.fail(expression, message),
        factory,
    );
    const cpp = pixelsTextureOptionsCpp(
        named,
        (message) => context.fail(expression, message),
        factory,
    );
    return {
        cpp: cpp ? `, ${cpp}` : "",
        ...(cpp ? { options: cpp } : {}),
        named,
    };
}

/**
 * One `Sprite2DProps`, as the pinned writer reads it.
 *
 * Every field travels as "a value, and whether the caller named it", because
 * that pair is what `writeInstance` branches on: the add arm turns an unnamed
 * field into its documented default and the update arm turns it into the
 * value already in the slot. So the two entry points read the same options
 * here rather than each resolving defaults its own way — which they cannot
 * do, since only the native writer can see the previous instance.
 *
 * `positionPx` is the one field the two disagree about: `addSprite2DIndex`
 * throws without one and `updateSprite2DIndex` preserves the slot's own.
 */
function sprite2DPropsCpp(
    context: SpriteIntrinsicContext,
    props: Value | undefined,
    call: ts.CallExpression,
    importedName: string,
): string {
    if (props?.recordProperties) {
        props = {
            ...props,
            recordProperties: Object.fromEntries(
                Object.entries(props.recordProperties).filter(
                    ([, value]) =>
                        !isUndefinedDataType(value.dataType) &&
                        !(absenceOf(value) === "undefined"),
                ),
            ),
        };
    }
    const positionPx = tupleOption(
        context,
        props,
        "positionPx",
        call,
        2,
        "double",
    );
    if (
        !positionPx &&
        (importedName === "addSprite2DIndex" || importedName === "addSprite2D")
    ) {
        context.fail(call, `${importedName}: positionPx required.`);
    }
    const scalar = (
        name: keyof Sprite2DPropsSpelling,
        kind: "number" | "boolean",
    ): Partial<Sprite2DPropsSpelling> => {
        const value = property(props, name);
        if (!value) return {};
        if (value.kind !== kind && value.dataType?.kind !== kind)
            context.fail(call, `Sprite option '${name}' requires ${kind}.`);
        return {
            [name]:
                kind === "number"
                    ? `static_cast<double>(${value.cpp})`
                    : value.cpp,
        };
    };
    const sizePx = tupleOption(context, props, "sizePx", call, 2, "double");
    const color = tupleOption(context, props, "color", call, 4, "double");
    const frame = scalar("frame", "number");
    const rotation = scalar("rotation", "number");
    return sprite2DPropsStructCpp({
        ...(positionPx ? { positionPx } : {}),
        ...(sizePx ? { sizePx } : {}),
        ...frame,
        ...rotation,
        ...(color ? { color } : {}),
        ...scalar("flipX", "boolean"),
        ...scalar("flipY", "boolean"),
        ...scalar("visible", "boolean"),
        ...scalar("z", "number"),
    });
}

/**
 * The `arity` components of a tuple-valued option, as native expressions at
 * `precision` -- float for a lane the pin stores into an F32 buffer, double
 * for one it keeps as a number.
 *
 * A tuple written in place is already a list of compiled values. One that
 * arrives from the plain-data model — `color: getGridTint(index)` returns a
 * `Tuple<4>` — is a single native expression instead, so it binds to a local
 * first: reading four components must not call the function four times.
 */
function tupleOption(
    context: SpriteIntrinsicContext,
    options: Value | undefined,
    name: string,
    node: ts.Node,
    arity: number,
    precision: "float" | "double",
): string[] | undefined {
    const value = property(options, name);
    if (!value) {
        return undefined;
    }
    if (value.kind === "tuple") {
        const elements = value.tupleElements ?? [];
        if (elements.length !== arity) {
            context.fail(
                node,
                `Sprite option '${name}' expects a ${arity}-element tuple.`,
            );
        }
        return elements.map(
            (element) => `static_cast<${precision}>(${element.cpp})`,
        );
    }
    if (isDataTuple(value, arity)) {
        // Bound before its lanes are read, because `tupleComponents` reads
        // the base once per lane -- the rule `bindDataTuple` states.
        return tupleComponents(
            context.bindings.bindDataTuple(value, arity, `sprite_${name}`),
            arity,
            precision,
        );
    }
    return context.fail(
        node,
        `Sprite option '${name}' expects a ${arity}-element tuple.`,
    );
}

/**
 * One billboard instance patch, shared by the index add, the stable-handle
 * add, and the update. Adds require position and size; updates preserve
 * every field the caller omitted.
 */
function billboardPropsCpp(
    context: SpriteIntrinsicContext,
    props: Value | undefined,
    call: ts.CallExpression,
    importedName: string,
): string {
    const update = importedName === "updateBillboardSprite";
    for (const name of Object.keys(props?.recordProperties ?? {})) {
        const option = billboardOptions.get(name);
        if (!option) {
            context.fail(
                call,
                `Billboard sprite option '${name}' is not lowered.`,
            );
        }
    }
    const vector = (name: string) => {
        const option = billboardOptions.get(name);
        if (option?.kind !== "vector")
            return context.fail(
                call,
                `Billboard vector option '${name}' has no descriptor.`,
            );
        return tupleOption(context, props, name, call, option.arity, "double");
    };
    const position = vector("position");
    if (!update && !position) {
        context.fail(call, `${importedName}: position required.`);
    }
    const sizeWorld = vector("sizeWorld");
    if (!update && !sizeWorld)
        context.fail(call, `${importedName}: sizeWorld required.`);
    const pivot = vector("pivot");
    const color = vector("color");
    const frame = property(props, "frame");
    const rotation = property(props, "rotation");
    const flipX = property(props, "flipX");
    const flipY = property(props, "flipY");
    const visible = property(props, "visible");
    return billboardPropsStructCpp({
        ...(position ? { position } : {}),
        ...(sizeWorld ? { sizeWorld } : {}),
        ...(frame ? { frame: `static_cast<double>(${frame.cpp})` } : {}),
        ...(rotation
            ? { rotation: `static_cast<double>(${rotation.cpp})` }
            : {}),
        ...(pivot ? { pivot } : {}),
        ...(color ? { color } : {}),
        ...(flipX ? { flipX: flipX.cpp } : {}),
        ...(flipY ? { flipY: flipY.cpp } : {}),
        ...(visible ? { visible: visible.cpp } : {}),
    });
}

/** Snapshot a retained scratch record at each add/update, preserving absent fields. */
function billboardPropsExpression(
    context: SpriteIntrinsicContext,
    expression: ts.Expression,
    call: ts.CallExpression,
    importedName: string,
): string {
    const value = context.compileValue(expression);
    if (value.kind === "record")
        return billboardPropsCpp(context, value, call, importedName);
    const members = retainedOptions(context, value, expression);
    const result = context.allocateTemporaryCppName("billboard_props");
    context.emit(`bbl::BillboardSpriteProps ${result}{};`);
    for (const member of members) {
        const option = billboardOptions.get(member.name);
        if (!option)
            context.fail(
                expression,
                `${importedName} option '${member.name}' is not lowered.`,
            );
        emitPresentOption(context, member, (present) => {
            const field = option.field;
            let cpp: string;
            if (option.kind === "vector") {
                const entry =
                    present.value ??
                    (present.type &&
                        context.dataLowerer.leafValue(
                            present.cpp,
                            present.type,
                        ));
                if (!entry)
                    context.fail(
                        expression,
                        `Billboard option '${member.name}' has no represented tuple.`,
                    );
                const parts = tupleOption(
                    context,
                    {
                        kind: "record",
                        cpp: "",
                        recordProperties: { [member.name]: entry },
                    },
                    member.name,
                    call,
                    option.arity,
                    "double",
                )!;
                cpp = `${option.cpp}{${parts.join(", ")}}`;
            } else {
                if (present.type?.kind !== option.kind)
                    context.fail(
                        expression,
                        `Billboard option '${member.name}' requires ${option.kind}.`,
                    );
                cpp =
                    option.kind === "number"
                        ? `static_cast<double>(${present.cpp})`
                        : present.cpp;
            }
            context.emit(`${result}.${field} = ${cpp};`);
            context.emit(`${result}.has_${field} = true;`);
        });
    }
    if (importedName !== "updateBillboardSprite")
        context.emit(
            `if (!${result}.has_position) throw std::runtime_error("Billboard position is required.");`,
        );
    return result;
}

/**
 * The layer a Sprite2D handle lives in.
 *
 * Upstream's handle carries its layer (`{ layer, id }`), which is what lets
 * every handle entry point take one argument; the same pairing travels on
 * the value here, and a handle that reached a call without it is a compile
 * error rather than a guess at which layer to write.
 */
function spriteHandleLayerCpp(
    context: SpriteIntrinsicContext,
    handle: Value,
    call: ts.CallExpression,
    importedName: string,
): string {
    if (handle.spriteLayerCpp === undefined) {
        context.fail(
            argumentAt(call, 0),
            `${importedName} takes the layer its handle lives in; this ` +
                "handle reached here without one.",
        );
    }
    return handle.spriteLayerCpp;
}

/** Preserve a renderer's native layer vector; materialize only JS arrays. */
function spriteLayerVectorCpp(layers: Value): string {
    if (layers.nativeVectorData === true) return layers.cpp;
    const element =
        layers.dataType?.kind === "vector"
            ? layers.dataType.element
            : undefined;
    // Engine-owned layer storage passes the layers its pairs hold.
    if (element?.kind === "handle" && element.ownedEngine) {
        const handle = handleCppType(element.handle);
        return `([&] { std::vector<${handle}> layers; for (const auto& layer : ${layers.cpp}) layers.push_back(layer.second); return layers; }())`;
    }
    return `bbl::js::array_to_vector(${layers.cpp})`;
}

export function compileSpriteIntrinsic(
    context: SpriteIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    return spriteIntrinsicHandlers.get(importedName)?.(context, call);
}

/**
 * A depth-enabled layer draws inside a scene pass, never in the standalone
 * SpriteRenderer pass that has no scene depth attachment.
 */
function rejectDepthHostedStandaloneLayer(
    context: SpriteIntrinsicContext,
    layer: Value,
    node: ts.Node,
): void {
    if (layer.spriteDepthMode && layer.spriteDepthMode !== "none")
        context.fail(node, SPRITE_RENDERER_DEPTH_REFUSAL);
}

/** `clearValue: { r, g, b, a }`, defaulting to the pinned opaque black. */
function spriteClearValue(
    context: SpriteIntrinsicContext,
    options: Value | undefined,
    call: ts.CallExpression,
): { color: string; reader: string } {
    const value = options?.recordProperties?.clearValue;
    if (!value) {
        return { color: SPRITE_CLEAR_COLOR_DEFAULT, reader: "{}" };
    }
    const reader = (
        color: string,
        owners: readonly Value[],
    ): { color: string; reader: string } => {
        const closure = context.captureManagedClosureLines(() => {
            for (const owner of owners) context.useNativeValue(owner);
            context.emit({
                kind: "control",
                code: `return ${color};`,
                transfer: "return",
            });
        });
        return {
            color: "bbl::Color4{}",
            reader: renderClosure(closure, "", "bbl::Color4"),
        };
    };
    if (value.kind === "data" && value.dataType?.kind === "struct") {
        const type = value.dataType;
        const fields = context.dataTypes.structFields(type.name, call);
        // The Engine owns this callback outside managed cycle tracing. A plain
        // numeric color cannot introduce a back-edge through an unrelated field.
        if (
            fields.some(
                (field) => field.accessor || field.type.kind !== "number",
            )
        )
            context.fail(
                call,
                "Retained sprite clear colors require numeric fields without accessors.",
            );
        context.dataTypes.markStoredObjectReferences(type);
        const owner = context.bindings.pinValueToTemporary(
            value,
            "sprite_clear_owner",
        );
        const channels = ["r", "g", "b", "a"].map((name) => {
            const field = fields.find(
                (candidate) => candidate.sourceName === name,
            );
            if (
                !field ||
                field.type.kind !== "number" ||
                field.optionalProperty
            )
                context.fail(
                    call,
                    "Sprite clear colors require four present numeric channels.",
                );
            return `static_cast<float>(${owner.cpp}->${field.name})`;
        });
        return reader(`bbl::Color4{${channels.join(", ")}}`, [owner]);
    }
    if (value.kind !== "record") {
        context.fail(
            call,
            "createSpriteRenderer clearValue requires a closed numeric record.",
        );
    }
    if (
        Object.keys(value.recordGetters ?? {}).length ||
        Object.keys(value.recordSetters ?? {}).length
    )
        context.fail(
            call,
            "Retained sprite clear colors require numeric fields without accessors.",
        );
    const dynamic = ["r", "g", "b", "a"].some((name) => {
        const component = value.recordProperties?.[name];
        return (
            component &&
            (component.staticNumber === undefined ||
                component.parameterBinding ||
                component.sharedRecordScalar)
        );
    });
    const retained = dynamic
        ? context.bindings.materializeEscapingValue(value, "sprite_clear")
        : value;
    const owners: Value[] = [];
    const color = spriteClearColorCpp((name) => {
        const component = retained.recordProperties?.[name];
        if (!component) return undefined;
        if (
            component.kind !== "number" &&
            component.dataType?.kind !== "number"
        )
            context.fail(call, "Sprite clear colors require numeric channels.");
        owners.push(component);
        return component.cpp;
    });
    return dynamic ? reader(color, owners) : { color, reader: "{}" };
}

function compilePickSprite2D(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const layers = context.compileValue(argumentAt(call, 0));
    const tupleLayers =
        layers.kind === "tuple" ? layers.tupleElements : undefined;
    const dataLayers =
        layers.kind === "data" &&
        layers.dataType?.kind === "vector" &&
        layers.dataType.element.kind === "handle" &&
        layers.dataType.element.handle === "sprite-layer";
    if (!tupleLayers && !dataLayers) {
        context.fail(
            argumentAt(call, 0),
            "pickSprite2D requires an array of sprite layers.",
        );
    }
    for (const layer of tupleLayers ?? []) {
        context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    }
    const firstLayer = tupleLayers?.[0];
    for (const layer of tupleLayers?.slice(1) ?? []) {
        context.expectSameEngine(firstLayer!, layer, call);
    }
    const engineCpp = firstLayer
        ? context.requireEngine(firstLayer, call)
        : context.engineFor(layers, call);
    const layerList = dataLayers
        ? spriteLayerVectorCpp(layers)
        : `std::vector<bbl::Sprite2DLayerHandle>{${(tupleLayers ?? [])
              .map((layer) => layer.cpp)
              .join(", ")}}`;
    context.reachFeature("sprite:2d", call);
    return compileNullableHitRecord(context, call, {
        intrinsic: "pickSprite2D",
        resultType: context.dataTypes.fromTsType(
            context.checker.getTypeAtLocation(call),
            call,
        ),
        fields: Object.fromEntries(
            SPRITE_2D_HIT.fields.map(([name, cpp]) => [
                name,
                {
                    cpp,
                    accepts:
                        name === "layer"
                            ? (type: DataType) =>
                                  type.kind === "handle" &&
                                  type.handle === "sprite-layer"
                            : numberField,
                },
            ]),
        ),
        probe:
            `const auto hit = bbl::pick_sprite_2d(${engineCpp}, ` +
            `${layerList}, ` +
            `${context.compileNumber(argumentAt(call, 1), "double")}, ` +
            `${context.compileNumber(argumentAt(call, 2), "double")});`,
        miss: SPRITE_2D_HIT.miss,
    });
}

function compileCreateRenderTexture2D(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 4);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    if (call.arguments[3]) {
        const options = optionsRecord(
            context,
            call.arguments[3],
            "createRenderTexture2D",
        );
        if (Object.keys(options?.recordProperties ?? {}).length > 0) {
            context.fail(
                call.arguments[3],
                "createRenderTexture2D options are not reached.",
            );
        }
    }
    context.reachFeature("sprite:2d", call);
    return {
        kind: "texture",
        textureStorage: "render",
        cpp:
            `bbl::create_sprite_render_texture(${engine.cpp}, ` +
            `${context.compileNumber(argumentAt(call, 1), "double")}, ` +
            `${context.compileNumber(argumentAt(call, 2), "double")})`,
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
}

/** `createSpriteAtlasFromFrames`' native spelling and refusals, in either pipeline. */
export const SPRITE_ATLAS_FROM_FRAMES = {
    /** One source's frame view, its fields spelled (`pixels` a pointer to its `js::U8Array`). */
    frameViewCpp: (frame: {
        readonly pixels: string;
        readonly width: string;
        readonly height: string;
        readonly srcX: string;
        readonly srcY: string;
        readonly srcStrideBytes: string;
        readonly pivot: string;
    }): string =>
        `bbl::SpriteAtlasFramePixelsView{` +
        `${frame.pixels}, ${frame.width}, ${frame.height}, ` +
        `${frame.srcX}, ${frame.srcY}, ` +
        `${frame.srcStrideBytes}, ` +
        `${frame.pivot}}`,
    /** The pack options, each spelled or `std::nullopt`. */
    packOptionsCpp: (options: {
        readonly padding: string;
        readonly maxWidth: string;
        readonly sampling: string;
        readonly premultiplied: string;
        readonly capacity: string;
    }): string =>
        `bbl::SpriteAtlasPackOptions{` +
        `${options.padding}, ${options.maxWidth}, ` +
        `${options.sampling}, ` +
        `${options.premultiplied}, ` +
        `${options.capacity}}`,
    capacityCpp: (lanes: readonly [string, string]): string =>
        `std::optional<bbl::Vec2d>{bbl::Vec2d{${lanes[0]}, ${lanes[1]}}}`,
    callCpp: (engine: string, frames: string, options: string): string =>
        `bbl::create_sprite_atlas_from_frames(${engine}, ${frames}, ${options})`,
    refusals: {
        sources:
            "createSpriteAtlasFromFrames expects an array of frame-source records.",
        numeric: (name: string): string => `${name} must be numeric.`,
        sampling: 'sampling must be the literal "nearest" or "linear".',
        srgb: "sRGB in-memory sprite atlases are not lowered yet.",
        premultiplied: "premultipliedAlpha must be boolean.",
    },
} as const;

function compileCreateSpriteAtlasFromFrames(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const sources = context.compileValue(argumentAt(call, 1));
    if (
        sources.kind !== "data" ||
        sources.dataType?.kind !== "vector" ||
        sources.dataType.element.kind !== "struct"
    ) {
        context.fail(
            argumentAt(call, 1),
            SPRITE_ATLAS_FROM_FRAMES.refusals.sources,
        );
    }
    const sourceType = sources.dataType.element;
    const source = context.allocateTemporaryCppName("atlas_source");
    const sourceList = context.allocateTemporaryCppName("atlas_sources");
    const normalized = context.allocateTemporaryCppName("atlas_frames");
    const access = (name: string): string => {
        const field = context.dataTypes.structField(
            sourceType.name,
            name,
            argumentAt(call, 1),
        );
        return `${source}${context.dataTypes.memberAccess(sourceType.name)}${field.name}`;
    };
    const optionalNumber = (name: string): string => {
        const value = access(name);
        return `(${value} ? std::optional<double>{*${value}} : std::nullopt)`;
    };
    const pivot = access("pivot");
    const options = optionsRecord(
        context,
        call.arguments[2],
        "createSpriteAtlasFromFrames",
    );
    const numberOption = (name: string): string => {
        const value = property(options, name);
        if (!value) return "std::nullopt";
        if (value.kind !== "number") {
            context.fail(
                argumentAt(call, 2),
                SPRITE_ATLAS_FROM_FRAMES.refusals.numeric(name),
            );
        }
        return value.cpp;
    };
    const sampling = property(options, "sampling");
    if (
        sampling &&
        sampling.staticString !== "nearest" &&
        sampling.staticString !== "linear"
    ) {
        context.fail(
            argumentAt(call, 2),
            SPRITE_ATLAS_FROM_FRAMES.refusals.sampling,
        );
    }
    const srgb = property(options, "srgb");
    if (srgb && staticBooleanOf(srgb) !== false) {
        context.fail(
            argumentAt(call, 2),
            SPRITE_ATLAS_FROM_FRAMES.refusals.srgb,
        );
    }
    const premultiplied = property(options, "premultipliedAlpha");
    if (premultiplied && premultiplied.kind !== "boolean") {
        context.fail(
            argumentAt(call, 2),
            SPRITE_ATLAS_FROM_FRAMES.refusals.premultiplied,
        );
    }
    const capacity = property(options, "capacityPx");
    const capacityLanes = capacity
        ? tupleOption(context, options, "capacityPx", call, 2, "float")
        : undefined;
    context.reachFeature("sprite:2d", call);
    return {
        kind: "sprite-atlas",
        cpp:
            `([&]() { const auto& ${sourceList} = ${sources.cpp}; ` +
            `std::vector<bbl::SpriteAtlasFramePixelsView> ${normalized}; ` +
            `${normalized}.reserve(${sourceList}.size()); ` +
            `for (const auto& ${source} : ${sourceList}) { ` +
            `${normalized}.push_back(${SPRITE_ATLAS_FROM_FRAMES.frameViewCpp({
                pixels: `&${access("pixels")}`,
                width: access("width"),
                height: access("height"),
                srcX: optionalNumber("srcX"),
                srcY: optionalNumber("srcY"),
                srcStrideBytes: optionalNumber("srcStrideBytes"),
                pivot: `(${pivot} ? std::optional<bbl::Vec2d>{bbl::Vec2d{(*${pivot})[0], (*${pivot})[1]}} : std::nullopt)`,
            })}); } ` +
            `return ${SPRITE_ATLAS_FROM_FRAMES.callCpp(
                engine.cpp,
                normalized,
                SPRITE_ATLAS_FROM_FRAMES.packOptionsCpp({
                    padding: numberOption("paddingPx"),
                    maxWidth: numberOption("maxWidthPx"),
                    sampling: sampling?.cpp ?? "std::nullopt",
                    premultiplied: premultiplied?.cpp ?? "std::nullopt",
                    capacity: capacityLanes
                        ? SPRITE_ATLAS_FROM_FRAMES.capacityCpp([
                              capacityLanes[0]!,
                              capacityLanes[1]!,
                          ])
                        : "std::nullopt",
                }),
            )}; }())`,
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
}

function compileCreateGridSpriteAtlas(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const texture = context.compileValue(argumentAt(call, 0));
    context.expectKind(texture, "texture", argumentAt(call, 0));
    if (
        texture.textureStorage !== "file" &&
        texture.textureStorage !== "pixels" &&
        texture.textureStorage !== "render" &&
        texture.textureStorage !== "stored" &&
        !(
            texture.dataType?.kind === "handle" &&
            texture.dataType.handle === "texture"
        )
    ) {
        context.fail(
            argumentAt(call, 0),
            "createGridSpriteAtlas requires a file, pixels, stored, or render texture.",
        );
    }
    const options = optionsRecord(
        context,
        call.arguments[1],
        "createGridSpriteAtlas",
    );
    const cellWidth = property(options, "cellWidthPx");
    const cellHeight = property(options, "cellHeightPx");
    if (!cellWidth || !cellHeight) {
        context.fail(
            argumentAt(call, 1),
            "createGridSpriteAtlas requires cellWidthPx and cellHeightPx.",
        );
    }
    const columns = property(options, "columns");
    const rows = property(options, "rows");
    const margin = property(options, "marginPx");
    const spacing = property(options, "spacingPx");
    const pivot = tupleOption(context, options, "pivot", call, 2, "float");
    const premultiplied = property(options, "premultipliedAlpha");
    const engine = context.engineFor(texture, call);
    const numberValue = (value: Value, name: string): string => {
        if (
            value.kind !== "number" &&
            !(value.kind === "data" && value.dataType?.kind === "number")
        ) {
            context.fail(
                argumentAt(call, 1),
                `createGridSpriteAtlas ${name} must be numeric.`,
            );
        }
        return value.cpp;
    };
    for (const feature of ENGINE_OPERATIONS.createGridSpriteAtlas.features)
        context.reachFeature(feature, call);
    return {
        kind: "sprite-atlas",
        cpp: gridSpriteAtlasCpp(
            engine,
            texture.cpp,
            gridSpriteAtlasOptionsCpp({
                cellWidthPx: numberValue(cellWidth, "cellWidthPx"),
                cellHeightPx: numberValue(cellHeight, "cellHeightPx"),
                ...(columns
                    ? { columns: numberValue(columns, "columns") }
                    : {}),
                ...(rows ? { rows: numberValue(rows, "rows") } : {}),
                ...(margin
                    ? { marginPx: numberValue(margin, "marginPx") }
                    : {}),
                ...(spacing
                    ? { spacingPx: numberValue(spacing, "spacingPx") }
                    : {}),
                ...(pivot ? { pivot: [pivot[0]!, pivot[1]!] as const } : {}),
                ...(premultiplied
                    ? { premultipliedAlpha: premultiplied.cpp }
                    : {}),
            }),
        ),
        engineCpp: engine,
    };
}

/** `loadSpriteAtlas`'s address-mode option for one axis. */
export function spriteAtlasAddressMode(
    name: "addressModeU" | "addressModeV",
): TableOption {
    return {
        table: addressModeCppByPin,
        refusal: (pinned) =>
            `loadSpriteAtlas ${name} '${pinned}' is not a pinned address mode.`,
        name: "sprite atlas address mode",
        label: "address_mode",
    };
}

/** `loadSpriteAtlas`'s sampling option. */
export const spriteAtlasSampling: TableOption = {
    table: textureFilterCppByPin,
    refusal:
        'loadSpriteAtlas sampling must be the literal "linear" or "nearest".',
    name: "sprite atlas sampling",
    label: "sampling",
};

/** `bbl::LoadSpriteAtlasOptions`'s fields, spelled; an absent one takes the pin's default. */
export interface SpriteAtlasLoadOptions {
    cellWidth: string;
    cellHeight: string;
    sampling?: string;
    premultipliedAlpha?: string;
    premultiplyOnLoad?: string;
    addressModeU: string;
    addressModeV: string;
}

/** `bbl::LoadSpriteAtlasOptions` over the pin's defaults. */
export function spriteAtlasLoadOptionsCpp(
    options: SpriteAtlasLoadOptions,
): string {
    const defaults = loadSpriteAtlasDefaults();
    return (
        `bbl::LoadSpriteAtlasOptions{` +
        `${options.cellWidth}, ` +
        `${options.cellHeight}, ` +
        `${options.sampling ?? "bbl::TextureFilter::linear"}, ` +
        `${options.premultipliedAlpha ?? String(defaults.premultipliedAlpha)}, ` +
        `${options.premultiplyOnLoad ?? String(defaults.premultiplyOnLoad)}, ` +
        `${options.addressModeU}, ` +
        `${options.addressModeV}}`
    );
}

function compileLoadSpriteAtlas(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const assetPath = context.registerSpriteAtlasAsset(argumentAt(call, 1));
    const options = optionsRecord(
        context,
        call.arguments[2],
        "loadSpriteAtlas",
    );
    const gridSize = tupleOption(
        context,
        options,
        "gridSize",
        call,
        2,
        "float",
    );
    if (!gridSize) {
        context.fail(call, "loadSpriteAtlas: gridSize required.");
    }
    if (property(options, "metadataUrl")) {
        context.fail(call, "loadSpriteAtlas: metadataUrl unsupported.");
    }
    // `...options.textureOptions` spreads over the loader's own
    // defaults. Only the address modes are reached; anything else in
    // that record would silently not survive the spread, so it
    // refuses by name.
    const textureOptions = property(options, "textureOptions");
    if (textureOptions) {
        if (textureOptions.kind !== "record") {
            context.fail(
                argumentAt(call, 2),
                "loadSpriteAtlas textureOptions must be written as an object literal.",
            );
        }
        for (const member of Object.keys(
            textureOptions.recordProperties ?? {},
        )) {
            if (member !== "addressModeU" && member !== "addressModeV") {
                context.fail(
                    argumentAt(call, 2),
                    `loadSpriteAtlas textureOptions '${member}' is not lowered.`,
                );
            }
        }
    }
    // Each axis is read by name: the loader stamps its own texture
    // options literal's mode and the caller's spread replaces it, so an
    // option naming only one axis must not land on the other.
    const addressMode = (name: "addressModeU" | "addressModeV"): string => {
        const option = spriteAtlasAddressMode(name);
        const value = property(textureOptions, name);
        return value
            ? tableOptionValue(context, option, value, argumentAt(call, 2))
            : tableEntry(
                  context,
                  option,
                  loadSpriteAtlasDefaults()[name],
                  call,
              );
    };
    const sampling = property(options, "sampling");
    const premultipliedAlpha = property(options, "premultipliedAlpha");
    const premultiplyOnLoad = property(options, "premultiplyOnLoad");
    const loadOptions = spriteAtlasLoadOptionsCpp({
        cellWidth: gridSize[0]!,
        cellHeight: gridSize[1]!,
        ...(sampling
            ? {
                  sampling: tableOptionValue(
                      context,
                      spriteAtlasSampling,
                      sampling,
                      argumentAt(call, 2),
                  ),
              }
            : {}),
        ...(premultipliedAlpha
            ? { premultipliedAlpha: premultipliedAlpha.cpp }
            : {}),
        ...(premultiplyOnLoad
            ? { premultiplyOnLoad: premultiplyOnLoad.cpp }
            : {}),
        addressModeU: addressMode("addressModeU"),
        addressModeV: addressMode("addressModeV"),
    });
    for (const feature of ENGINE_OPERATIONS.loadSpriteAtlas.features)
        context.reachFeature(feature, call);
    return {
        kind: "sprite-atlas",
        cpp: ENGINE_OPERATIONS.loadSpriteAtlas.spell(engine.cpp, [
            engine.cpp,
            `bbl::asset_path(${assetPath})`,
            loadOptions,
        ]),
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
}

function compileCreateSprite2DLayer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 2);
    const atlas = context.compileSpriteAtlas(argumentAt(call, 0));
    context.expectKind(atlas, "sprite-atlas", argumentAt(call, 0));
    const options = optionsRecord(
        context,
        call.arguments[1],
        "createSprite2DLayer",
    );
    const depth = property(options, "depth");
    // A layer's depth mode decides its draws at generation.
    const depthKey =
        depth &&
        staticTableValue(context, spriteDepthMode, depth, argumentAt(call, 1));
    for (const unreached of ["view"]) {
        if (property(options, unreached)) {
            context.fail(
                argumentAt(call, 1),
                `createSprite2DLayer option '${unreached}' is not lowered.`,
            );
        }
    }
    // One of the pin's own exported descriptors, resolved by the
    // name the scene imported. `spriteBlendOpaque` names no colour
    // blend at all, which the 2D pipeline expresses by disabling
    // blending.
    const defaults = sprite2DLayerDefaults();
    const blendCpp = blendOption(
        context,
        options,
        "sprite",
        call.arguments[1] ?? call,
        defaults.blendMode,
    );
    const pivot = tupleOption(context, options, "pivot", call, 2, "double");
    const custom = customShaderOption(
        context,
        options,
        "sprite",
        call.arguments[1] ?? call,
    );
    const engineCpp = context.engineFor(atlas, call);
    const depthMode = depthKey ?? defaults.depth;
    if (!isSpriteDepthMode(depthMode))
        return context.fail(
            call,
            `createSprite2DLayer defaults its depth to '${depthMode}', which is not lowered.`,
        );
    const depthCpp = tableEntry(context, spriteDepthMode, depthMode, call);
    context.reachFeature("sprite:2d", call);
    const present = (
        name: "capacity" | "opacity" | "order" | "layerZ",
        precision: "float" | "double",
    ): Partial<Sprite2DLayerSpelling> => {
        const value = property(options, name);
        return value
            ? { [name]: `static_cast<${precision}>(${value.cpp})` }
            : {};
    };
    const visible = property(options, "visible");
    const layerOptions = sprite2DLayerOptionsCpp({
        ...present("capacity", "double"),
        blend: blendCpp,
        ...present("opacity", "float"),
        ...(visible ? { visible: visible.cpp } : {}),
        ...present("order", "float"),
        depth: depthCpp,
        ...present("layerZ", "double"),
        ...(pivot ? { pivot } : {}),
        program: custom.program,
        textures: custom.textures,
        textureNames: custom.textureNames,
    });
    return {
        kind: "sprite-layer",
        cpp: ENGINE_OPERATIONS.createSprite2DLayer.spell(engineCpp, [
            atlas.cpp,
            layerOptions,
        ]),
        engineCpp,
        spriteDepthMode: depthMode,
    };
}

function compileAddSprite2DIndex(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const layer = context.compileValue(argumentAt(call, 0));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    const props = optionsRecord(context, call.arguments[1], "addSprite2DIndex");
    const engineCpp = context.engineFor(layer, call);
    context.reachFeature("sprite:2d", call);
    return {
        kind: "number",
        cpp: ENGINE_OPERATIONS.addSprite2DIndex.spell(engineCpp, [
            layer.cpp,
            sprite2DPropsCpp(context, props, call, "addSprite2DIndex"),
        ]),
        engineCpp,
    };
}

function compileAddSprite2D(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The pin's handle is a stable id over a moving index, kept in
    // step with the layer's own swap-remove. That indirection is
    // load-bearing here too: an animation that outlives another
    // sprite's removal would otherwise drive whichever sprite the
    // swap moved into its slot.
    context.expectArgumentCount(call, 2, 2);
    const layer = context.compileValue(argumentAt(call, 0));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    const props = optionsRecord(context, call.arguments[1], "addSprite2D");
    const engineCpp = context.engineFor(layer, call);
    context.reachFeature("sprite:2d", call);
    return {
        kind: "sprite-2d-handle",
        cpp:
            "bbl::add_sprite_2d(" +
            engineCpp +
            ", " +
            layer.cpp +
            ", " +
            sprite2DPropsCpp(context, props, call, "addSprite2D") +
            ")",
        engineCpp,
        spriteLayerCpp: layer.cpp,
        nativeCompanionCaptures: { spriteLayerCpp: layer.nativeCaptures ?? [] },
    };
}

function compileGetSprite2DHandleIndex(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // sprite-2d-handle.ts: the slot a stable id names right now.
    // A scene reads it to report the order the layer settled on,
    // which is exactly why it cannot be folded to the slot the add
    // returned -- a removal or a Y-sort moves it.
    context.expectArgumentCount(call, 1, 1);
    const handle = context.compileValue(argumentAt(call, 0));
    context.expectKind(handle, "sprite-2d-handle", argumentAt(call, 0));
    const layerCpp = spriteHandleLayerCpp(
        context,
        handle,
        call,
        "getSprite2DHandleIndex",
    );
    const engineCpp = context.engineFor(handle, call);
    context.reachFeature("sprite:2d", call);
    return {
        kind: "number",
        cpp:
            `bbl::sprite_2d_handle_index(${engineCpp}, ` +
            `${layerCpp}, static_cast<std::uint32_t>(${handle.cpp}))`,
        engineCpp,
    };
}

function compileUpdateSprite2D(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The handle form of the index update: same patch rules, over
    // whichever slot the id names when the call runs.
    context.expectArgumentCount(call, 2, 2);
    const handle = context.compileValue(argumentAt(call, 0));
    context.expectKind(handle, "sprite-2d-handle", argumentAt(call, 0));
    const layerCpp = spriteHandleLayerCpp(
        context,
        handle,
        call,
        "updateSprite2D",
    );
    const props = optionsRecord(context, call.arguments[1], "updateSprite2D");
    const engineCpp = context.engineFor(handle, call);
    context.reachFeature("sprite:2d", call);
    return {
        kind: "void",
        cpp:
            `bbl::update_sprite_2d_id(${engineCpp}, ${layerCpp}, ` +
            `static_cast<std::uint32_t>(${handle.cpp}), ` +
            `${sprite2DPropsCpp(context, props, call, "updateSprite2D")})`,
        engineCpp,
    };
}

function compileEnableSprite2DYSort(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // sprite-2d-y-sort.ts: the enabler IS the opt-in. Upstream
    // registers the extension's one null hook from inside it, so
    // reaching this call is what makes every other sprite path see
    // the layer's GPU order at all.
    context.expectArgumentCount(call, 1, 2);
    const layer = context.compileValue(argumentAt(call, 0));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    // The pin resolves `options.defaultBias ?? 0` itself; an omitted one
    // travels as absent.
    let defaultBias = "std::nullopt";
    if (call.arguments[1]) {
        validateObjectProperties(
            context,
            optionsLiteral(context, call.arguments[1]),
            ["defaultBias"],
            "enableSprite2DYSort takes defaultBias.",
        );
        const bias = property(
            optionsRecord(context, call.arguments[1], "enableSprite2DYSort"),
            "defaultBias",
        );
        if (bias) {
            defaultBias = `std::optional<double>{static_cast<double>(${bias.cpp})}`;
        }
    }
    const engineCpp = context.engineFor(layer, call);
    context.reachFeature("sprite:2d", call);
    context.reachFeature("sprite:2d-y-sort", call);
    return {
        kind: "sprite-2d-y-sort",
        cpp:
            `bbl::enable_sprite_2d_y_sort(${engineCpp}, ` +
            `${layer.cpp}, ${defaultBias})`,
        engineCpp,
    };
}

function compileSetSprite2DYSortHandleBias(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const handle = context.compileValue(argumentAt(call, 0));
    context.expectKind(handle, "sprite-2d-handle", argumentAt(call, 0));
    const layerCpp = spriteHandleLayerCpp(
        context,
        handle,
        call,
        "setSprite2DYSortHandleBias",
    );
    const bias = context.compileNumber(argumentAt(call, 1), "double");
    const engineCpp = context.engineFor(handle, call);
    context.reachFeature("sprite:2d", call);
    context.reachFeature("sprite:2d-y-sort", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_sprite_2d_y_sort_bias_id(${engineCpp}, ` +
            `${layerCpp}, static_cast<std::uint32_t>(${handle.cpp}), ` +
            `${bias})`,
        engineCpp,
    };
}

function compileUpdateSprite2DIndex(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The patch is a `Partial<Sprite2DProps>`: every field the
    // caller omits keeps the value the slot already holds, which is
    // why this arm records which fields were supplied rather than
    // resolving defaults here.
    context.expectArgumentCount(call, 3, 3);
    const layer = context.compileValue(argumentAt(call, 0));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    // `addSprite2DIndex` hands the index back as a JavaScript
    // number and the pin's range check compares it as one, so it
    // travels at that width rather than rounding at the call.
    const index = context.compileNumber(argumentAt(call, 1), "double");
    const engineCpp = context.engineFor(layer, call);
    context.reachFeature("sprite:2d", call);
    const options = argumentAt(call, 2);
    const updateCpp = (expression: ts.Expression): string => {
        const props = optionsRecord(context, expression, "updateSprite2DIndex");
        return ENGINE_OPERATIONS.updateSprite2DIndex.spell(engineCpp, [
            layer.cpp,
            index,
            sprite2DPropsCpp(context, props, call, "updateSprite2DIndex"),
        ]);
    };
    const unwrappedOptions = context.unwrap(options);
    if (ts.isConditionalExpression(unwrappedOptions)) {
        return {
            kind: "void",
            cpp: context.dataLowerer.selectArms(unwrappedOptions, updateCpp),
            engineCpp,
        };
    }
    return {
        kind: "void",
        cpp: updateCpp(options),
        engineCpp,
    };
}

function compileCreateSpriteAnimationManager(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 0, 1);
    if (call.arguments[0]) {
        // `{}` is legal upstream and means the defaults, so the
        // refusal names the FIELDS rather than the argument.
        validateObjectProperties(
            context,
            optionsLiteral(context, call.arguments[0]),
            [],
            SPRITE_ANIMATION_MANAGER_OPTIONS_REFUSAL,
        );
    }
    const engineCpp = context.requireDefaultEngine(call);
    context.reachFeature("sprite:animation", call);
    return {
        kind: "sprite-animation-manager",
        cpp:
            "bbl::upstream::create_sprite_animation_manager(" + engineCpp + ")",
        engineCpp,
    };
}

function compilePlaySprite2DAnimation(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    importedName: "playSprite2DAnimation" | "playBillboardSpriteAnimation",
): Value | undefined {
    // The two adapters differ only in which family names the sprite:
    // upstream builds a closure triple over the handle, and the
    // target record here is that same decoupling as data.
    const sprite2d = importedName === "playSprite2DAnimation";
    context.expectArgumentCount(call, 6, 7);
    const manager = context.compileValue(argumentAt(call, 0));
    context.expectKind(
        manager,
        "sprite-animation-manager",
        argumentAt(call, 0),
    );
    const target = context.compileValue(argumentAt(call, 1));
    context.expectKind(
        target,
        sprite2d ? "sprite-2d-handle" : "billboard-sprite",
        argumentAt(call, 1),
    );
    const number = (index: number): string =>
        context.compileNumber(argumentAt(call, index), "double");
    const loop = context.conditions.compileCondition(argumentAt(call, 4));
    const options = optionsRecord(context, call.arguments[6], importedName);
    if (property(options, "onEnd")) {
        context.fail(
            argumentAt(call, 6),
            importedName +
                "'s onEnd callback is unreached: a native animation " +
                "has no place to run scene code as it finishes.",
        );
    }
    const removeWhenFinishedValue = property(options, "removeWhenFinished");
    const removeWhenFinished = removeWhenFinishedValue
        ? removeWhenFinishedValue.cpp
        : "false";
    if (knownCondition(removeWhenFinished) === undefined) {
        context.fail(
            argumentAt(call, 6),
            importedName +
                "'s removeWhenFinished decides whether the sprite " +
                "survives its own animation, so it must settle at " +
                "generation rather than read as false.",
        );
    }
    const engineCpp = context.engineFor(manager, call);
    if (sprite2d && target.spriteLayerCpp === undefined) {
        context.fail(
            argumentAt(call, 1),
            "A Sprite2D animation target carries the layer it lives " +
                "in; this handle reached here without one.",
        );
    }
    const targetCpp = sprite2d
        ? "bbl::SpriteAnimationTarget{" +
          "bbl::SpriteAnimationTargetKind::sprite_2d, " +
          target.spriteLayerCpp +
          ", static_cast<std::uint32_t>(" +
          target.cpp +
          "), {}}"
        : "bbl::SpriteAnimationTarget{" +
          "bbl::SpriteAnimationTargetKind::billboard, {}, 0u, " +
          target.cpp +
          "}";
    context.reachFeature("sprite:animation", call);
    return {
        kind: "void",
        cpp:
            "bbl::upstream::play_sprite_frame_animation(" +
            engineCpp +
            ", " +
            manager.cpp +
            ", " +
            targetCpp +
            ", " +
            number(2) +
            ", " +
            number(3) +
            ", " +
            loop +
            ", " +
            number(5) +
            ", " +
            removeWhenFinished +
            ")",
        engineCpp,
    };
}

function compileUpdateSpriteAnimationManager(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const manager = context.compileValue(argumentAt(call, 0));
    context.expectKind(
        manager,
        "sprite-animation-manager",
        argumentAt(call, 0),
    );
    const engineCpp = context.engineFor(manager, call);
    context.reachFeature("sprite:animation", call);
    return {
        kind: "void",
        cpp:
            "bbl::upstream::update_sprite_animation_manager(" +
            engineCpp +
            ", " +
            manager.cpp +
            ", " +
            context.compileNumber(argumentAt(call, 1), "double") +
            ")",
        engineCpp,
    };
}

function compileAttachSpriteAnimationsToRenderer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    importedName:
        "attachSpriteAnimationsToRenderer" | "attachSpriteAnimationsToScene",
): Value | undefined {
    context.fail(
        call,
        importedName +
            " installs the stepper on a render loop and hands back " +
            "a binding that detaches it -- a disposable this port " +
            "has no owner for. Both corpus scenes write it, in the " +
            "arm their own `?seekTime=` pose folds away; the arm " +
            "that survives drives the same stepper from a counted " +
            "loop, so what is missing is the hook and its binding, " +
            "not the animation.",
    );
}

function compileClearSprite2DLayer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const layer = context.compileValue(argumentAt(call, 0));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    const engineCpp = context.engineFor(layer, call);
    context.reachFeature("sprite:2d", call);
    return {
        kind: "void",
        cpp: `bbl::clear_sprite_2d_layer(${engineCpp}, ${layer.cpp})`,
        engineCpp,
    };
}

function compileCreateFacingBillboardSystem(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    importedName:
        "createFacingBillboardSystem" | "createAxisLockedBillboardSystem",
): Value | undefined {
    // The axis-locked factory takes the lock axis between the atlas
    // and the options.
    const locked = importedName === "createAxisLockedBillboardSystem";
    const optionsIndex = locked ? 2 : 1;
    context.expectArgumentCount(call, optionsIndex, optionsIndex + 1);
    const atlas = context.compileSpriteAtlas(argumentAt(call, 0));
    context.expectKind(atlas, "sprite-atlas", argumentAt(call, 0));
    const optionsArg = call.arguments[optionsIndex];
    const options = optionsRecord(context, optionsArg, importedName);
    // Every arm the lowered permutation does not cover refuses
    // here, so a scene reaching one gets a message naming it
    // rather than a plausible wrong image.
    // The blend is one of the pin's own exported descriptors,
    // resolved by the name the scene imported: `billboardBlendAlpha`
    // is `billboard_blend_alpha()`. `cutout` carries no colour blend
    // and drives an alpha-test depth-write path this slice does not
    // render, so it refuses rather than drawing the wrong one.
    const defaults = billboardSystemDefaults();
    const blendCpp = blendOption(
        context,
        options,
        "billboard",
        optionsArg ?? call,
        defaults.blendMode,
    );
    const custom = customShaderOption(
        context,
        options,
        "billboard",
        optionsArg ?? call,
    );
    // The raw axis: the pin normalises it inside the factory and
    // rejects a degenerate one there, so that stays lowered rather
    // than recomputed at the call site.
    const axisCpp = locked
        ? context.compileVec3(argumentAt(call, 1), "double")
        : undefined;
    const engineCpp = context.engineFor(atlas, call);
    const operation = ENGINE_OPERATIONS[importedName];
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    const present = (
        name: "capacity" | "opacity" | "order" | "alphaCutoff",
    ): Partial<BillboardSystemSpelling> => {
        const value = property(options, name);
        return value ? { [name]: `static_cast<float>(${value.cpp})` } : {};
    };
    const visible = property(options, "visible");
    // resolveAlphaCutoff and the order default both follow the
    // descriptor's own depth mode, so they are resolved beside it
    // rather than from the name at this call site.
    const systemOptions = billboardSystemOptionsCpp({
        ...present("capacity"),
        blend: blendCpp,
        ...present("opacity"),
        ...(visible ? { visible: visible.cpp } : {}),
        ...present("order"),
        ...present("alphaCutoff"),
        program: custom.program,
        textures: custom.textures,
        textureNames: custom.textureNames,
    });
    return {
        kind: "billboard-system",
        cpp: billboardSystemCreationCpp(
            engineCpp,
            atlas.cpp,
            axisCpp,
            systemOptions,
        ),
        engineCpp,
    };
}

function compileAddBillboardSpriteIndex(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const system = context.compileValue(argumentAt(call, 0));
    context.expectKind(system, "billboard-system", argumentAt(call, 0));
    const props = billboardPropsExpression(
        context,
        argumentAt(call, 1),
        call,
        "addBillboardSpriteIndex",
    );
    const engineCpp = context.engineFor(system, call);
    for (const feature of ENGINE_OPERATIONS.addBillboardSpriteIndex.features)
        context.reachFeature(feature, call);
    return {
        kind: "number",
        cpp: ENGINE_OPERATIONS.addBillboardSpriteIndex.spell(engineCpp, [
            system.cpp,
            props,
        ]),
        engineCpp,
    };
}

function compileAddBillboardSprite(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const system = context.compileValue(argumentAt(call, 0));
    context.expectKind(system, "billboard-system", argumentAt(call, 0));
    const props = billboardPropsExpression(
        context,
        argumentAt(call, 1),
        call,
        "addBillboardSprite",
    );
    const engineCpp = context.engineFor(system, call);
    context.reachFeature("sprite:billboard", call);
    return {
        kind: "billboard-sprite",
        cpp:
            `bbl::add_billboard_sprite(${engineCpp}, ${system.cpp}, ` +
            `${props})`,
        engineCpp,
    };
}

function compileUpdateBillboardSprite(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const handle = context.compileValue(argumentAt(call, 0));
    context.expectKind(handle, "billboard-sprite", argumentAt(call, 0));
    const props = billboardPropsExpression(
        context,
        argumentAt(call, 1),
        call,
        "updateBillboardSprite",
    );
    const engineCpp = context.engineFor(handle, call);
    context.reachFeature("sprite:billboard", call);
    return {
        kind: "void",
        cpp: ENGINE_OPERATIONS.updateBillboardSprite.spell(engineCpp, [
            handle.cpp,
            props,
        ]),
    };
}

function compileRemoveBillboardSprite(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const handle = context.compileValue(argumentAt(call, 0));
    context.expectKind(handle, "billboard-sprite", argumentAt(call, 0));
    const engineCpp = context.engineFor(handle, call);
    context.reachFeature("sprite:billboard", call);
    return {
        kind: "void",
        cpp: ENGINE_OPERATIONS.removeBillboardSprite.spell(engineCpp, [
            handle.cpp,
        ]),
    };
}

function compileClearBillboardSprites(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const system = context.compileValue(argumentAt(call, 0));
    context.expectKind(system, "billboard-system", argumentAt(call, 0));
    const engineCpp = context.engineFor(system, call);
    context.reachFeature("sprite:billboard", call);
    return {
        kind: "void",
        cpp: clearBillboardSpritesCpp(engineCpp, system.cpp),
    };
}

/** `clearBillboardSprites(system)`'s native call, in either pipeline. */
export function clearBillboardSpritesCpp(
    engine: string,
    system: string,
): string {
    return `bbl::clear_billboard_sprites(${engine}, ${system})`;
}

/**
 * A pixels factory's `data` argument as its native factory takes it: the
 * packaged bytes of a zero-argument module producer baked at generation, or
 * a reached runtime Uint8Array, which travels directly and so preserves
 * WAD/decoded/generated pixel workflows.
 */
function pixelsData(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    factory: PixelsTextureFactory,
): { cpp: string; baked?: { cpp: string; source: string } } {
    const baked = context.probePixelsAsset(argumentAt(call, 1));
    if (baked) return { cpp: `bbl::asset_path(${baked.cpp})`, baked };
    const runtime = context.compileValue(argumentAt(call, 1));
    if (!(runtime.kind === "data" && runtime.dataType?.kind === "u8array")) {
        context.fail(
            argumentAt(call, 1),
            `${factory} pixels must run at generation through a bakeable module producer or evaluate to a native Uint8Array.`,
        );
    }
    return { cpp: runtime.cpp };
}

function compileCreateTexture2DFromPixels(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    const operation = ENGINE_OPERATIONS.createTexture2DFromPixels;
    context.expectArgumentCount(
        call,
        operation.required,
        operation.parameters.length,
    );
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const pixels = pixelsData(context, call, "createTexture2DFromPixels");
    const bakedPixels = pixels.baked;
    const width = context.compileNumber(argumentAt(call, 2), "double");
    const height = context.compileNumber(argumentAt(call, 3), "double");
    // The pin's sampler and format overrides. Each travels as "named, and this
    // value", because the factory resolves `?? default` where
    // upstream resolves it. `srgb` travels as the raw-pixel texture's
    // format bit and is preserved by every material/backend consumer.
    const sampler = pixelsSamplerOptions(
        context,
        call.arguments[4],
        "createTexture2DFromPixels",
    );
    const staticSize = [
        staticNumberValue(context, argumentAt(call, 2)),
        staticNumberValue(context, argumentAt(call, 3)),
    ];
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    return {
        kind: "texture",
        textureStorage: "pixels",
        cpp: operation.spell(engine.cpp, [
            engine.cpp,
            pixels.cpp,
            width,
            height,
            sampler.options,
        ]),
        engineCpp: engine.engineCpp ?? engine.cpp,
        // A node-particle system's texture is assigned in scene
        // code, and the bake driver has to build the same one to
        // see the size the pin partitions its atlas by. A size the
        // source does not settle carries no record at all, so the
        // refusal lands at the assignment that needed one rather
        // than at every pixels texture in the corpus.
        ...(bakedPixels &&
        staticSize[0] !== undefined &&
        staticSize[1] !== undefined
            ? {
                  pixelsTexture: {
                      source: bakedPixels.source,
                      asset: bakedPixels.cpp,
                      width: staticSize[0],
                      height: staticSize[1],
                      options: sampler.named,
                  },
              }
            : {}),
    };
}

/**
 * `createTexture3DFromPixels` (pixels-texture.ts): the lowered factory checks
 * the size and byte count and keeps the caller's RGBA8 volume, x fastest
 * then y then z, with the sampler its options resolve.
 */
function compileCreateTexture3DFromPixels(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 5, 6);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const pixels = pixelsData(context, call, "createTexture3DFromPixels");
    const extent = [2, 3, 4].map((index) =>
        context.compileNumber(argumentAt(call, index), "double"),
    );
    const sampler = pixelsSamplerOptions(
        context,
        call.arguments[5],
        "createTexture3DFromPixels",
    );
    context.reachFeature("texture:pixels-3d", call);
    return {
        kind: "texture",
        textureStorage: "pixels",
        cpp:
            `bbl::create_texture_3d_from_pixels(${engine.cpp}, ` +
            `${pixels.cpp}, ${extent.join(", ")}${sampler.cpp})`,
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
}

/**
 * `updateTexture2DFromPixels` (pixels-texture.ts): the lowered pinned body
 * validates, then writes a region of the texture's shared texels. Arguments
 * evaluate once, in source order; an omitted or `undefined` origin or extent
 * takes the pin's default inside that body.
 */
function compileUpdateTexture2DFromPixels(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 3, 7);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const engineCpp = context.bindings.pinValueToTemporary(
        engine,
        "pixels_engine",
        argumentAt(call, 0),
    ).cpp;
    const texture = context.compileValue(argumentAt(call, 1));
    context.expectKind(texture, "texture", argumentAt(call, 1));
    if (
        texture.textureStorage !== "pixels" &&
        !(
            texture.dataType?.kind === "handle" &&
            texture.dataType.handle === "texture"
        )
    ) {
        context.fail(
            argumentAt(call, 1),
            "updateTexture2DFromPixels writes createTexture2DFromPixels textures; " +
                "loadTexture2D, solid and render textures are not represented.",
        );
    }
    context.expectSameEngine(engine, texture, call);
    const textureCpp = context.bindings.pinValueToTemporary(
        texture,
        "pixels_texture",
        argumentAt(call, 1),
    ).cpp;
    const data = context.compileValue(argumentAt(call, 2));
    if (data.kind !== "data" || data.dataType?.kind !== "u8array") {
        context.fail(
            argumentAt(call, 2),
            "updateTexture2DFromPixels data must evaluate to a native Uint8Array.",
        );
    }
    const dataCpp = context.bindings.pinValueToTemporary(
        data,
        "pixels_data",
        argumentAt(call, 2),
    ).cpp;
    const region = [3, 4, 5, 6].map((index) => {
        const argument = call.arguments[index];
        if (!argument) return "std::nullopt";
        const type: DataType = {
            kind: "optional",
            inner: { kind: "number" },
            undefinedOnly: true,
        };
        const value = context.dataLowerer.compileForSink(argument, type);
        return (
            context.bindings.pinValueToTemporary(
                context.dataLowerer.leafValue(
                    `${context.dataTypes.cppType(type)}{${value}}`,
                    type,
                ),
                "pixels_region",
                argument,
            ).cpp + ".to_optional()"
        );
    });
    for (const feature of ENGINE_OPERATIONS.updateTexture2DFromPixels.features)
        context.reachFeature(feature, call);
    context.admissions.noteNodeInputAdmissionFailure(
        call,
        "Node input bindings do not represent later GPU writes to a texture producer.",
    );
    return {
        kind: "void",
        cpp: updateTexture2DFromPixelsCpp(
            engineCpp,
            textureCpp,
            dataCpp,
            region,
        ),
    };
}

function compileCreateSprite2DCustomShader(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    importedName: "createSprite2DCustomShader" | "createBillboardCustomShader",
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const options = optionsRecord(context, call.arguments[0], importedName);
    const fragment = property(options, "fragment");
    // The pin takes the body as an opaque string it splices into
    // its own composer, so it has to be settled here: a body built
    // at run time would have no program to compile against.
    if (fragment?.kind !== "string" || fragment.staticString === undefined) {
        context.fail(
            call.arguments[0] ?? call,
            spriteCustomShaderRefusals(importedName).fragment,
        );
    }
    // Each extra texture adds the binding pair the pin emits ahead
    // of the fx block: `<name>Tex` and `<name>Samp`, in the order
    // given. The name is compile-time (it is spliced into WGSL) and
    // the texture is a runtime value the layer binds.
    const extras = extraTextureOption(
        context,
        options,
        importedName,
        call.arguments[0] ?? call,
    );
    const family = SPRITE_CUSTOM_SHADER_FAMILIES[importedName];
    const extraNames = extras.map(({ name }) => name);
    const program = spriteCustomShaderProgram(
        context.sceneManifest,
        importedName,
        fragment.staticString,
        extraNames,
        (message) =>
            context.fail(
                message ===
                    spriteCustomShaderRefusals(importedName).emptyFragment
                    ? (call.arguments[0] ?? call)
                    : call,
                message,
            ),
    );
    context.reachFeature(program.feature, call);
    return {
        kind: `${family}-custom-shader`,
        cpp: "",
        spriteCustomShaderIndex: program.index,
        spriteCustomTextures: extras.map(({ cpp }) => cpp),
        spriteCustomTextureNames: extraNames,
    };
}

function compileSetSprite2DShaderParams(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    importedName: "setSprite2DShaderParams" | "setBillboardShaderParams",
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const target = context.compileValue(argumentAt(call, 0));
    const sprite = importedName === "setSprite2DShaderParams";
    context.expectKind(
        target,
        sprite ? "sprite-layer" : "billboard-system",
        argumentAt(call, 0),
    );
    const params = context.evaluator.compileVec4(argumentAt(call, 1));
    const engineCpp = context.engineFor(target, call);
    context.emit({
        kind: "expression",
        code: `${ENGINE_OPERATIONS[importedName].spell(engineCpp, [target.cpp, params])};`,
    });
    return { kind: "void", cpp: "" };
}

function compileSetAlphaToCoverage(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const target = context.compileValue(argumentAt(call, 0));
    if (target.kind !== "billboard-system" && target.kind !== "sprite-layer") {
        context.fail(
            argumentAt(call, 0),
            "setAlphaToCoverage supports billboard systems and Sprite2D layers.",
        );
    }
    const enabled = context.compileBoolean(argumentAt(call, 1));
    const engineCpp = context.engineFor(target, call);
    context.reachFeature(
        target.kind === "sprite-layer" ? "sprite:2d" : "sprite:billboard",
        call,
    );
    context.emit({
        kind: "expression",
        code: `${alphaToCoverageCpp(
            target.kind === "sprite-layer" ? "sprite-layer" : "billboard",
            engineCpp,
            target.cpp,
            enabled,
        )};`,
    });
    return { kind: "void", cpp: "" };
}

function compileAddDepthHostedSpriteLayer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const layer = context.compileValue(argumentAt(call, 1));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 1));
    if (layer.spriteDepthMode === "none")
        context.fail(argumentAt(call, 1), SPRITE_DEPTH_HOST_REFUSAL);
    context.expectSameEngine(scene, layer, call);
    const operation = ENGINE_OPERATIONS.addDepthHostedSpriteLayerToScene;
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    context.emit({
        kind: "expression",
        code: `${operation.spell("", [scene.cpp, layer.cpp])};`,
    });
    return { kind: "void", cpp: "" };
}

function compileAddBillboardSystemToScene(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const system = context.compileValue(argumentAt(call, 1));
    context.expectKind(system, "billboard-system", argumentAt(call, 1));
    for (const feature of ENGINE_OPERATIONS.addBillboardSystemToScene.features)
        context.reachFeature(feature, call);
    context.emit({
        kind: "expression",
        code: `${ENGINE_OPERATIONS.addBillboardSystemToScene.spell(scene.cpp, [scene.cpp, system.cpp])};`,
    });
    return { kind: "void", cpp: "" };
}

function compileSetSprite2DUvOffset(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const layer = context.compileValue(argumentAt(call, 0));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 0));
    const index = context.compileNumber(argumentAt(call, 1), "double");
    const offset = context.evaluator.compileVec2(argumentAt(call, 2));
    const operation = ENGINE_OPERATIONS.setSprite2DUvOffset;
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    context.emit({
        kind: "expression",
        code: `${operation.spell(context.engineFor(layer, call), [layer.cpp, index, offset])};`,
    });
    return { kind: "void", cpp: "" };
}

function compileCreateSpriteRenderer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const surface = context.compileValue(argumentAt(call, 0));
    context.expectKind(surface, "engine", argumentAt(call, 0));
    const options = optionsRecord(
        context,
        call.arguments[1],
        "createSpriteRenderer",
    );
    const layers = property(options, "layers");
    const tupleLayers =
        layers?.kind === "tuple" ? layers.tupleElements : undefined;
    const dataLayers =
        layers?.kind === "data" &&
        layers.dataType?.kind === "vector" &&
        layers.dataType.element.kind === "handle" &&
        layers.dataType.element.handle === "sprite-layer";
    if (!tupleLayers && !dataLayers) {
        context.fail(
            argumentAt(call, 1),
            "createSpriteRenderer requires an array of layers.",
        );
    }
    // An empty list is the pin's own shape for a renderer whose
    // layers arrive later: a node-particle bridge owns and attaches
    // one per system, so the scene builds the renderer with none.
    for (const layer of tupleLayers ?? []) {
        context.expectKind(layer, "sprite-layer", argumentAt(call, 1));
        rejectDepthHostedStandaloneLayer(context, layer, argumentAt(call, 1));
    }
    const clearValue = spriteClearValue(context, options, call);
    for (const feature of ENGINE_OPERATIONS.createSpriteRenderer.features)
        context.reachFeature(feature, call);
    context.sceneManifest.recordPureSpriteVertex();
    return {
        kind: "sprite-renderer",
        cpp: ENGINE_OPERATIONS.createSpriteRenderer.spell(surface.cpp, [
            surface.cpp,
            spriteRendererOptionsCpp(
                dataLayers
                    ? spriteLayerVectorCpp(layers)
                    : `{${(tupleLayers ?? []).map((layer) => layer.cpp).join(", ")}}`,
                property(options, "clear")?.cpp ?? "true",
                clearValue,
            ),
        ]),
        engineCpp: surface.engineCpp ?? surface.cpp,
    };
}

function compileRegisterSpriteRenderer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const renderer = context.compileValue(argumentAt(call, 0));
    context.expectKind(renderer, "sprite-renderer", argumentAt(call, 0));
    for (const feature of ENGINE_OPERATIONS.registerSpriteRenderer.features)
        context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: ENGINE_OPERATIONS.registerSpriteRenderer.spell(
            context.engineFor(renderer, call),
            [renderer.cpp],
        ),
    };
}

function compileUnregisterSpriteRenderer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const renderer = context.compileValue(argumentAt(call, 0));
    context.expectKind(renderer, "sprite-renderer", argumentAt(call, 0));
    context.reachFeature("renderer:sprite", call);
    return {
        kind: "void",
        cpp: `bbl::unregister_sprite_renderer(${context.engineFor(renderer, call)}, ${renderer.cpp})`,
    };
}

function compileSetSpriteRendererTarget(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const renderer = context.compileValue(argumentAt(call, 0));
    context.expectKind(renderer, "sprite-renderer", argumentAt(call, 0));
    const target = context.compileValue(argumentAt(call, 1));
    const absent = target.kind === "json-null";
    if (!absent && target.textureStorage !== "render") {
        context.fail(
            argumentAt(call, 1),
            "setSpriteRendererTarget requires a createRenderTexture2D texture or null.",
        );
    }
    context.reachFeature("renderer:sprite", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_sprite_renderer_target(` +
            `${context.engineFor(renderer, call)}, ` +
            `${renderer.cpp}, ` +
            `${absent ? "bbl::SpriteRenderTextureHandle{}" : target.cpp}, ` +
            `${absent ? "false" : "true"})`,
    };
}

function compileAddSpriteRendererLayer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
    importedName: "addSpriteRendererLayer" | "removeSpriteRendererLayer",
): Value | undefined {
    // Both take (renderer, layer) and both move the renderer's layer
    // list, which each backend rebuilds its pass from. `remove`
    // returns whether the layer was a member; a scene that reads it
    // gets that boolean, and one that ignores it emits a statement.
    context.expectArgumentCount(call, 2, 2);
    const renderer = context.compileValue(argumentAt(call, 0));
    context.expectKind(renderer, "sprite-renderer", argumentAt(call, 0));
    const layer = context.compileValue(argumentAt(call, 1));
    context.expectKind(layer, "sprite-layer", argumentAt(call, 1));
    const engineCpp = context.engineFor(
        renderer.engineCpp ? renderer : layer,
        call,
    );
    context.reachFeature("renderer:sprite", call);
    const removes = importedName === "removeSpriteRendererLayer";
    if (!removes) {
        rejectDepthHostedStandaloneLayer(context, layer, argumentAt(call, 1));
    }
    const cpp = `bbl::${
        removes ? "remove_sprite_renderer_layer" : "add_sprite_renderer_layer"
    }(${engineCpp}, ${renderer.cpp}, ${layer.cpp})`;
    return {
        kind: removes ? "boolean" : "void",
        cpp,
        engineCpp,
    };
}

function compileDisposeSpriteRenderer(
    context: SpriteIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const renderer = context.compileValue(argumentAt(call, 0));
    context.expectKind(renderer, "sprite-renderer", argumentAt(call, 0));
    const operation = ENGINE_OPERATIONS.disposeSpriteRenderer;
    for (const feature of operation.features)
        context.reachFeature(feature, call);
    return {
        kind: "void",
        cpp: operation.spell(context.engineFor(renderer, call), [renderer.cpp]),
    };
}

const spriteIntrinsicHandlers = new EmissionMap<
    string,
    (
        context: SpriteIntrinsicContext,
        call: ts.CallExpression,
    ) => Value | undefined
>([
    ["pickSprite2D", compilePickSprite2D],
    ["createRenderTexture2D", compileCreateRenderTexture2D],
    ["createSpriteAtlasFromFrames", compileCreateSpriteAtlasFromFrames],
    ["createGridSpriteAtlas", compileCreateGridSpriteAtlas],
    ["loadSpriteAtlas", compileLoadSpriteAtlas],
    ["createSprite2DLayer", compileCreateSprite2DLayer],
    ["addSprite2DIndex", compileAddSprite2DIndex],
    ["addSprite2D", compileAddSprite2D],
    ["getSprite2DHandleIndex", compileGetSprite2DHandleIndex],
    ["updateSprite2D", compileUpdateSprite2D],
    ["enableSprite2DYSort", compileEnableSprite2DYSort],
    ["setSprite2DYSortHandleBias", compileSetSprite2DYSortHandleBias],
    ["updateSprite2DIndex", compileUpdateSprite2DIndex],
    ["createSpriteAnimationManager", compileCreateSpriteAnimationManager],
    [
        "playSprite2DAnimation",
        (context, call) =>
            compilePlaySprite2DAnimation(
                context,
                call,
                "playSprite2DAnimation",
            ),
    ],
    [
        "playBillboardSpriteAnimation",
        (context, call) =>
            compilePlaySprite2DAnimation(
                context,
                call,
                "playBillboardSpriteAnimation",
            ),
    ],
    ["updateSpriteAnimationManager", compileUpdateSpriteAnimationManager],
    [
        "attachSpriteAnimationsToRenderer",
        (context, call) =>
            compileAttachSpriteAnimationsToRenderer(
                context,
                call,
                "attachSpriteAnimationsToRenderer",
            ),
    ],
    [
        "attachSpriteAnimationsToScene",
        (context, call) =>
            compileAttachSpriteAnimationsToRenderer(
                context,
                call,
                "attachSpriteAnimationsToScene",
            ),
    ],
    ["clearSprite2DLayer", compileClearSprite2DLayer],
    [
        "createFacingBillboardSystem",
        (context, call) =>
            compileCreateFacingBillboardSystem(
                context,
                call,
                "createFacingBillboardSystem",
            ),
    ],
    [
        "createAxisLockedBillboardSystem",
        (context, call) =>
            compileCreateFacingBillboardSystem(
                context,
                call,
                "createAxisLockedBillboardSystem",
            ),
    ],
    ["addBillboardSpriteIndex", compileAddBillboardSpriteIndex],
    ["addBillboardSprite", compileAddBillboardSprite],
    ["updateBillboardSprite", compileUpdateBillboardSprite],
    ["removeBillboardSprite", compileRemoveBillboardSprite],
    ["clearBillboardSprites", compileClearBillboardSprites],
    ["createTexture2DFromPixels", compileCreateTexture2DFromPixels],
    ["createTexture3DFromPixels", compileCreateTexture3DFromPixels],
    ["updateTexture2DFromPixels", compileUpdateTexture2DFromPixels],
    [
        "createSprite2DCustomShader",
        (context, call) =>
            compileCreateSprite2DCustomShader(
                context,
                call,
                "createSprite2DCustomShader",
            ),
    ],
    [
        "createBillboardCustomShader",
        (context, call) =>
            compileCreateSprite2DCustomShader(
                context,
                call,
                "createBillboardCustomShader",
            ),
    ],
    [
        "setSprite2DShaderParams",
        (context, call) =>
            compileSetSprite2DShaderParams(
                context,
                call,
                "setSprite2DShaderParams",
            ),
    ],
    [
        "setBillboardShaderParams",
        (context, call) =>
            compileSetSprite2DShaderParams(
                context,
                call,
                "setBillboardShaderParams",
            ),
    ],
    ["setAlphaToCoverage", compileSetAlphaToCoverage],
    ["addDepthHostedSpriteLayerToScene", compileAddDepthHostedSpriteLayer],
    ["addBillboardSystemToScene", compileAddBillboardSystemToScene],
    ["setSprite2DUvOffset", compileSetSprite2DUvOffset],
    ["createSpriteRenderer", compileCreateSpriteRenderer],
    ["registerSpriteRenderer", compileRegisterSpriteRenderer],
    ["unregisterSpriteRenderer", compileUnregisterSpriteRenderer],
    ["setSpriteRendererTarget", compileSetSpriteRendererTarget],
    [
        "addSpriteRendererLayer",
        (context, call) =>
            compileAddSpriteRendererLayer(
                context,
                call,
                "addSpriteRendererLayer",
            ),
    ],
    [
        "removeSpriteRendererLayer",
        (context, call) =>
            compileAddSpriteRendererLayer(
                context,
                call,
                "removeSpriteRendererLayer",
            ),
    ],
    ["disposeSpriteRenderer", compileDisposeSpriteRenderer],
]);
