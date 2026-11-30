import { EmissionSet } from "../emission-transaction.js";
import { sharedPinnedContext } from "../../lowering/context.js";
import { geometryAttachmentDefaultFormat } from "../../pinned-shader-composer.js";
import { pinnedDepthResolveTaskName } from "../../lowering/pinned-depth-resolve.js";
import { pinnedDepthClearValue } from "../../lowering/pinned-depth-state.js";
import {
    RENDER_TARGET_OPTION_NAMES,
    RENDER_TARGET_OPTIONS_REFUSAL,
    renderTargetColorFormat,
    renderTargetDepthCompare,
    renderTargetDepthFormat,
    renderTargetOptionsCpp,
} from "../render-target-options.js";
import { renderTaskOptionsCpp } from "../../engine-operations.js";
import type { LoweringServices } from "../lowering-services.js";
// Frame-graph option lowering: render targets, render/geometry/copy
// tasks, and the scene's default-render-task flag.
//
// Each function turns a task factory's options argument into the
// C++ options struct literal the PAL executes, and the geometry task
// also returns the manifest entry the generated shader table indexes
// by reach order. The intrinsic lowerer in engine.ts calls these
// through its context.
import ts from "typescript";
import { selectionArms } from "../syntax.js";
import { renderTargetStandIn } from "./render-target-stand-in.js";
import { ApplicationRealmRequired } from "../worker-modules.js";
import { handleCppType } from "../data-types.js";
import type {
    Feature,
    GeometryOutputTaskManifest,
    GeometryTextureTypeName,
    Value,
} from "../types.js";
import {
    compileOptionalStaticBoolean,
    compilePositiveInteger,
    compileRenderTargetSampleCount,
    compileStaticNumber,
    isSampleCount,
    staticNumberValue,
    pinnedEnumMemberName,
    validateObjectProperties,
    type ObjectValidationContext,
    type PositiveIntegerContext,
    type StaticBooleanContext,
} from "../option-helpers.js";
import { absenceOf, knownCondition } from "../values/model.js";
import {
    staticTableEntry,
    staticTableOption,
    tableEntry,
    type TableOption,
} from "../table-options.js";

const geometryTextureFormat: TableOption = {
    table: { r16float: "bbl::GeometryTextureFormat::r16_float" },
    refusal: (format) =>
        `Unsupported geometry texture format override '${format}'.`,
    name: "geometry texture format",
    label: "geometry_format",
};

/**
 * A geometry description's `format`: the attachment's own pinned default
 * (`GEOMETRY_TEXTURE_DESCRIPTIONS[type].defaultFormat`, which the pin's
 * `format ?? defaultFormat` lands on either way) is the automatic format;
 * any other is an override the native table carries or refuses.
 */
function compileGeometryTextureFormat(
    context: Pick<LoweringServices, "compileStringLiteral" | "fail">,
    type: GeometryTextureTypeName,
    expression: ts.Expression,
): string {
    const table = {
        ...geometryTextureFormat.table,
        [geometryAttachmentDefaultFormat(type)]:
            "bbl::GeometryTextureFormat::automatic",
    };
    return staticTableEntry(
        context,
        { ...geometryTextureFormat, table },
        expression,
    );
}

export interface EngineOptionContext
    extends
        PositiveIntegerContext,
        ObjectValidationContext,
        Pick<
            LoweringServices,
            | "admissions"
            | "symbols"
            | "sceneManifest"
            | "unwrap"
            | "propertyName"
            | "compileValue"
            | "expectKind"
            | "expectSameEngine"
            | "requireEngine"
            | "expectObjectLiteral"
            | "dataLowerer"
            | "objectProperty"
            | "compileNumber"
            | "compileBoolean"
            | "compileColor4"
            | "compileStringLiteral"
            | "cppString"
            | "bindings"
            | "conditions"
            | "dataTypes"
            | "checker"
            | "libraryGlobal"
            | "browserErasure"
            | "canvasSizeProperty"
            | "withRecordScopes"
            | "requireDefaultEngine"
            | "reachJsData"
            | "sharedClosures"
            | "sameEngineOwner"
        > {}

/**
 * A compiled render-target descriptor, and the one fact about it a caller
 * needs back: whether it declared a colour attachment. `rtt.ts` forks on
 * exactly that -- `if (!rt._colorTexture || !rt._colorView)` -- so the
 * texture the target hands a sampler is a colour one when it did and a
 * depth one when it did not. Reported rather than re-derived downstream.
 */
export interface CompiledRenderTargetOptions {
    cpp: string;
    hasColor: boolean;
    surface?: Value;
    signature: NonNullable<Value["renderTargetSignature"]>;
}

/** Fixed extents snapshot the running expression when the target is created. */
function compileRenderTargetDimension(
    context: EngineOptionContext,
    expression: ts.Expression,
): string {
    if (staticNumberValue(context, expression) !== undefined)
        return compilePositiveInteger(context, expression);
    return `bbl::render_target_dimension(${context.compileNumber(expression, "double")})`;
}

/** Fixed extents, a scaled surface, or pure getters of its backing extents. */
interface RenderTargetSize {
    width: string;
    height: string;
    surface?: Value;
    scale?: string;
    resolver?: string;
}

/**
 * The extents of a fixed size a value holds (`size: shadowSize`, a
 * `{ width, height }` record): each a render-target dimension, or
 * undefined for any other value.
 */
function fixedSizeExtents(
    context: EngineOptionContext,
    value: Value,
    node: ts.Expression,
): { width: string; height: string } | undefined {
    const dimension = (number: string): string =>
        `bbl::render_target_dimension(${number})`;
    const built =
        value.kind === "record" && !value.cpp
            ? value.recordProperties
            : undefined;
    if (built) {
        if (
            !built.width ||
            !built.height ||
            Object.keys(built).some(
                (key) => key !== "width" && key !== "height",
            )
        )
            return undefined;
        const lane = (lane: Value): string =>
            dimension(
                context.dataLowerer.compileKnownValueForSink(
                    lane,
                    { kind: "number" },
                    node,
                ),
            );
        return { width: lane(built.width), height: lane(built.height) };
    }
    const struct =
        value.dataType?.kind === "struct" ? value.dataType : undefined;
    if (!struct) return undefined;
    const fields = context.dataTypes.structFields(struct.name, node);
    const field = (name: string) =>
        fields.find(
            (candidate) =>
                candidate.sourceName === name &&
                candidate.type.kind === "number",
        );
    const widthField = field("width");
    const heightField = field("height");
    if (!widthField || !heightField || fields.length !== 2) return undefined;
    const owner = context.bindings.pinValueToTemporary(
        value,
        "render_target_size",
        node,
    );
    const access = context.dataTypes.memberAccess(struct.name);
    return {
        width: dimension(`${owner.cpp}${access}${widthField.name}`),
        height: dimension(`${owner.cpp}${access}${heightField.name}`),
    };
}

function renderTargetSize(
    context: EngineOptionContext,
    size: ts.Expression,
): RenderTargetSize {
    let width = "0u";
    let height = "0u";
    let surface: Value | undefined;
    let scale: string | undefined;
    const unwrappedSize = context.unwrap(size);
    if (ts.isObjectLiteralExpression(unwrappedSize)) {
        const surfaceExpression = context.objectProperty(
            unwrappedSize,
            "surface",
        );
        if (surfaceExpression) {
            validateObjectProperties(
                context,
                unwrappedSize,
                ["surface", "scale"],
                "Surface render target size supports surface and scale.",
            );
            const scaleExpression = context.objectProperty(
                unwrappedSize,
                "scale",
            );
            if (!scaleExpression)
                context.fail(
                    unwrappedSize,
                    "Surface render target size requires scale.",
                );
            surface = context.compileValue(surfaceExpression);
            context.expectKind(surface, "engine", surfaceExpression);
            scale = context.compileNumber(scaleExpression, "double");
        } else {
            // `resolveDirectRenderTargetSize`: an object with a `canvas`
            // stands in for a surface, and every build reads its extents.
            const canvas = context.objectProperty(unwrappedSize, "canvas");
            if (canvas) {
                validateObjectProperties(
                    context,
                    unwrappedSize,
                    ["canvas"],
                    "A render target surface stand-in supports canvas only.",
                );
                return {
                    width,
                    height,
                    ...renderTargetStandIn(
                        context,
                        context.compileValue(canvas),
                        canvas,
                    ),
                };
            }
            validateObjectProperties(
                context,
                unwrappedSize,
                ["width", "height"],
                "Fixed render target size supports width and height.",
            );
            const widthExpression = context.objectProperty(
                unwrappedSize,
                "width",
            );
            const heightExpression = context.objectProperty(
                unwrappedSize,
                "height",
            );
            if (!widthExpression || !heightExpression) {
                context.fail(
                    unwrappedSize,
                    "Fixed render target size requires width and height.",
                );
            }
            width = compileRenderTargetDimension(context, widthExpression);
            height = compileRenderTargetDimension(context, heightExpression);
        }
    } else {
        // A surface size the program built before the call reads the
        // surface and scale it was written with.
        const value = context.compileValue(unwrappedSize);
        const built =
            value.kind === "record" && !value.cpp
                ? value.recordProperties
                : undefined;
        if (built && "surface" in built) {
            if (
                !built.scale ||
                Object.keys(built).some(
                    (key) => key !== "surface" && key !== "scale",
                )
            )
                context.fail(
                    unwrappedSize,
                    "Surface render target size supports surface and scale.",
                );
            surface = built.surface!;
            context.expectKind(surface, "engine", unwrappedSize);
            scale = context.dataLowerer.compileKnownValueForSink(
                built.scale,
                { kind: "number" },
                unwrappedSize,
            );
        } else if (built && "canvas" in built) {
            if (Object.keys(built).length !== 1)
                context.fail(
                    unwrappedSize,
                    "A render target surface stand-in supports canvas only.",
                );
            return {
                width,
                height,
                ...renderTargetStandIn(context, built.canvas, unwrappedSize),
            };
        } else {
            const extents = fixedSizeExtents(context, value, unwrappedSize);
            if (extents) ({ width, height } = extents);
            else {
                surface = value;
                context.expectKind(surface, "engine", unwrappedSize);
            }
        }
    }
    return {
        width,
        height,
        ...(surface ? { surface } : {}),
        ...(scale !== undefined ? { scale } : {}),
    };
}

/** The descriptor fields a surface scale sets, after validating it as the pin does. */
function surfaceScaleCpp(surface: Value, scale: string): string {
    return `const double scale = ${scale}; (void)bbl::resolve_surface_render_target_size(1.0, 1.0, scale); options.scale_source = bbl::swapchain_render_target(${surface.cpp}); options.width_ratio = scale; options.height_ratio = scale; options.resolve_surface_size = bbl::resolve_surface_render_target_size;`;
}

function surfaceSizeCpp(size: RenderTargetSize): string {
    if (!size.surface) return "";
    if (size.resolver)
        return `options.scale_source = bbl::swapchain_render_target(${size.surface.cpp}); options.resolve_surface_size = ${size.resolver};`;
    return size.scale !== undefined
        ? surfaceScaleCpp(size.surface, size.scale)
        : "";
}

export function compileRenderTargetOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
): CompiledRenderTargetOptions {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        RENDER_TARGET_OPTION_NAMES,
        RENDER_TARGET_OPTIONS_REFUSAL,
    );
    const depthCompare = context.objectProperty(object, "depthCompare");
    const depthClear = context.objectProperty(object, "depthClearValue");
    const depthCompareCpp =
        depthCompare &&
        staticTableEntry(context, renderTargetDepthCompare(), depthCompare);
    if (
        depthClear &&
        compileStaticNumber(context, depthClear, "depthClearValue") !==
            pinnedDepthClearValue(sharedPinnedContext())
    )
        context.fail(
            depthClear,
            "Render targets require the pinned default depthClearValue.",
        );
    const samples = context.objectProperty(object, "samples");
    const colorFormat = context.objectProperty(object, "format");
    const depthFormat = context.objectProperty(object, "dFormat");
    const size = context.objectProperty(object, "size");
    if (!size) context.fail(object, "Render target descriptor requires size.");
    // A size a deferred selection names (`const size = c ? { surface,
    // scale } : surface`, whose arms read only unchanging bindings) keeps
    // each arm's own sizing: the pin scales a `{ surface, scale }` and reads
    // a surface's canvas directly.
    const selection = context.bindings.deferredSelection(size);
    let sized: RenderTargetSize;
    let selectedScale: string | undefined;
    if (selection) {
        const [whenTrue, whenFalse] = selectionArms(selection);
        const first = renderTargetSize(context, whenTrue);
        const second = renderTargetSize(context, whenFalse);
        if (
            !first.surface ||
            !second.surface ||
            [first, second].some(
                (arm) => arm.width !== "0u" || arm.height !== "0u",
            )
        )
            return context.fail(
                selection,
                "A selected render target size selects between surface sizes.",
            );
        context.expectSameEngine(first.surface, second.surface, selection);
        sized = { width: "0u", height: "0u", surface: first.surface };
        selectedScale = `if (${context.conditions.compileCondition(selection.condition)}) { ${surfaceSizeCpp(first)} } else { ${surfaceSizeCpp(second)} }`;
    } else sized = renderTargetSize(context, size);
    const { width, height, surface } = sized;
    const sampleCount = samples
        ? compileRenderTargetSampleCount(context, samples)
        : { cpp: "1u", count: 1 as const };
    const format = colorFormat && context.unwrap(colorFormat);
    const surfaceFormat =
        !!format &&
        ts.isPropertyAccessExpression(format) &&
        format.name.text === "format" &&
        ts.isIdentifier(context.unwrap(format.expression)) &&
        context.compileValue(format.expression).kind === "engine";
    const depth =
        depthFormat &&
        staticTableOption(context, renderTargetDepthFormat, depthFormat);
    const depthClass =
        depthFormat && depth
            ? tableEntry(context, renderTargetDepthFormat, depth, depthFormat)
            : undefined;
    const colorClass =
        colorFormat && !surfaceFormat
            ? staticTableEntry(context, renderTargetColorFormat, colorFormat)
            : undefined;
    const cpp = renderTargetOptionsCpp({
        samples: sampleCount.cpp,
        hasColor: colorFormat !== undefined,
        hasDepth: depthFormat !== undefined,
        width,
        height,
        depthCompare: depthCompareCpp,
        colorFormat: colorClass,
        depthFormat: depthClass,
        sizing:
            selectedScale ??
            (sized.scale !== undefined || sized.resolver
                ? surfaceSizeCpp(sized)
                : undefined),
    });
    return {
        cpp,
        hasColor: colorFormat !== undefined,
        ...(surface ? { surface } : {}),
        signature: {
            hasColor: colorFormat !== undefined,
            ...(depth ? { depthFormat: depth } : {}),
            samples: sampleCount.count,
        },
    };
}

export function compileRenderTaskOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
): { cpp: string; singleSampleTarget: boolean } {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "name",
            "rt",
            "rst",
            "clrColor",
            "clr",
            "cam",
            "cs",
            "autoMirror",
            "depth",
            "depthClear",
            "sharedRt",
        ],
        "Reached render tasks support name, rt, rst, clrColor, clr, cam, cs, autoMirror, depth, depthClear, and sharedRt.",
    );
    const nameExpression = context.objectProperty(object, "name");
    const targetExpression = context.objectProperty(object, "rt");
    if (!targetExpression) {
        context.fail(object, "Render task requires an rt render target.");
    }
    const target = context.compileValue(targetExpression);
    context.expectKind(target, "render-target", targetExpression);
    const signature = target.renderTargetSignature;
    // A temporal frame prepares every render task's pass, colour or
    // depth-only, against the attachments its target is proven to have.
    if (!signature) {
        context.admissions.noteTemporalRecordBoundary(
            expression,
            "a render task whose target has no proven attachment signature",
            "always",
        );
    }
    // The single-sample target an MSAA colour attachment resolves into. The
    // pin ignores it when `rt` is single-sample rather than refusing it, so
    // this carries the handle and lets the backend apply the same rule.
    const resolve = optionalRenderTarget(context, object, "rst", false, true);
    if (resolve.value) {
        context.expectSameEngine(target, resolve.value, object);
    }
    const clearColor = context.objectProperty(object, "clrColor");
    const clear = context.objectProperty(object, "clr");
    const cameraExpression = context.objectProperty(object, "cam");
    const camera = cameraExpression
        ? context.compileValue(cameraExpression)
        : undefined;
    if (camera && cameraExpression) {
        context.expectKind(camera, "camera", cameraExpression);
        context.expectSameEngine(target, camera, object);
    }
    const canvasSize = context.objectProperty(object, "cs");
    const autoMirror = context.objectProperty(object, "autoMirror");
    const depthClear = context.objectProperty(object, "depthClear");
    const sharedTarget = context.objectProperty(object, "sharedRt");
    // An external depth attachment: the pin binds that target's depth view
    // instead of the task target's own, and loads it because a geometry
    // task's output is eager. Which attachment a target hands a SAMPLER is
    // a separate question, answered by the format it declared -- see
    // `CompiledRenderTargetOptions`.
    const depthExpression = context.objectProperty(object, "depth");
    let depth = "bbl::RenderTextureRef{}";
    if (depthExpression) {
        // The SOURCE decides, not the aspect: a render target that declared
        // no colour format also samples as depth, but the pin's eager
        // wrapper is what this binds and loads, so only a geometry task's
        // own depth may fill it.
        depth = compileRenderTextureValue(
            context,
            depthExpression,
            context.compileValue(depthExpression),
            "Render task depth",
            { sources: ["geometry-depth"] },
        );
    }
    const cpp = renderTaskOptionsCpp({
        name: context.cppString(
            nameExpression
                ? context.compileStringLiteral(nameExpression)
                : "render-task",
        ),
        target: target.cpp,
        clearColor: clearColor
            ? context.compileColor4(clearColor)
            : "std::nullopt",
        clear: clear ? context.compileBoolean(clear) : "true",
        camera: camera?.cpp ?? `${handleCppType("camera")}{}`,
        hasCamera: camera !== undefined,
        canvasSize: canvasSize ? context.compileBoolean(canvasSize) : "false",
        autoMirror: autoMirror ? context.compileBoolean(autoMirror) : "true",
        depth,
        resolve: resolve.cpp,
        depthClear: depthClear && context.compileBoolean(depthClear),
        sharedTarget: sharedTarget && context.compileBoolean(sharedTarget),
    });
    // Whether the task's target is proven single-sample, whose grab reads no
    // multisampled attachment.
    return { cpp, singleSampleTarget: signature?.samples === 1 };
}

export function compileGeometryTaskOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
): {
    cpp: string;
    manifest: GeometryOutputTaskManifest;
} {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "name",
            "samples",
            "textureDescriptions",
            "targetTexture",
            "targetTextureClearColor",
        ],
        "Reached geometry renderer tasks support name, samples, textureDescriptions, targetTexture, and targetTextureClearColor.",
    );
    const nameExpression = context.objectProperty(object, "name");
    const samplesExpression = context.objectProperty(object, "samples");
    const descriptionsExpression = context.objectProperty(
        object,
        "textureDescriptions",
    );
    if (!descriptionsExpression) {
        context.fail(
            object,
            "Geometry renderer task requires textureDescriptions.",
        );
    }
    const descriptions = context.unwrap(descriptionsExpression);
    if (!ts.isArrayLiteralExpression(descriptions)) {
        context.fail(
            descriptions,
            "Geometry textureDescriptions must be an array literal.",
        );
    }
    if (
        descriptions.elements.length === 0 ||
        descriptions.elements.length > 8
    ) {
        context.fail(
            descriptions,
            "Geometry textureDescriptions must contain 1-8 entries.",
        );
    }
    const attachments: GeometryTextureTypeName[] = [];
    let velocityFormat: string | undefined;
    const compiledDescriptions = descriptions.elements.map((element) => {
        const description = context.expectObjectLiteral(element);
        validateObjectProperties(
            context,
            description,
            ["type", "format", "clearValue"],
            "Geometry texture descriptions support type, format, and clearValue.",
        );
        const typeExpression = context.objectProperty(description, "type");
        if (!typeExpression) {
            context.fail(
                description,
                "Geometry texture description requires type.",
            );
        }
        const type = compileGeometryTextureType(context, typeExpression);
        if (attachments.includes(type)) {
            context.fail(
                typeExpression,
                `Duplicate geometry texture type ${type}.`,
            );
        }
        attachments.push(type);
        const formatExpression = context.objectProperty(description, "format");
        const format = formatExpression
            ? compileGeometryTextureFormat(context, type, formatExpression)
            : "bbl::GeometryTextureFormat::automatic";
        if (type === "LINEAR_VELOCITY") {
            velocityFormat = formatExpression
                ? context.compileStringLiteral(formatExpression)
                : geometryAttachmentDefaultFormat(type);
        }
        // An attachment's clear value is the pin's own, per lane
        // (`GEOMETRY_TEXTURE_DESCRIPTIONS`), and the runtime already carries
        // that table. A descriptor may restate it -- scene 148 spells out
        // VIEW_DEPTH's zero -- but a genuine override has nowhere to go yet,
        // so it is refused rather than dropped.
        const clearExpression = context.objectProperty(
            description,
            "clearValue",
        );
        if (clearExpression) {
            const clear = context.expectObjectLiteral(clearExpression);
            const pinned = pinnedGeometryClearValue(type);
            for (const channel of ["r", "g", "b", "a"] as const) {
                const value = context.objectProperty(clear, channel);
                const written = value
                    ? compileStaticNumber(context, value, "clearValue")
                    : 0;
                if (written !== pinned) {
                    context.fail(
                        clearExpression,
                        `Geometry ${type} clears to ${pinned} in Babylon Lite; ` +
                            `this descriptor asks for ${written}, which this ` +
                            "port does not carry per attachment.",
                    );
                }
            }
        }
        return `bbl::GeometryTextureDescription{bbl::GeometryTextureType::${geometryEnumMember(type)}, ${format}}`;
    });
    const targetExpression = context.objectProperty(object, "targetTexture");
    const target = targetExpression
        ? context.compileValue(targetExpression)
        : undefined;
    if (target && targetExpression) {
        context.expectKind(target, "render-target", targetExpression);
    }
    const clearColorExpression = context.objectProperty(
        object,
        "targetTextureClearColor",
    );
    if (clearColorExpression && !target) {
        context.fail(
            clearColorExpression,
            "targetTextureClearColor requires targetTexture.",
        );
    }
    const manifest: GeometryOutputTaskManifest = {
        shaderIndex: context.sceneManifest.geometryOutputTasks.length,
        attachments,
        emitColor: target !== undefined,
        ...(velocityFormat !== undefined ? { velocityFormat } : {}),
    };
    return {
        cpp: `bbl::GeometryTaskOptions{${context.cppString(
            nameExpression
                ? context.compileStringLiteral(nameExpression)
                : `geometry-${manifest.shaderIndex}`,
        )}, ${manifest.shaderIndex}u, ${samplesExpression ? compileRenderTargetSampleCount(context, samplesExpression).cpp : "1u"}, {${compiledDescriptions.join(", ")}}, ${target?.cpp ?? "bbl::RenderTargetHandle{}"}, ${clearColorExpression ? "true" : "false"}, ${clearColorExpression ? context.compileColor4(clearColorExpression) : "bbl::Color4{}"}, {}}`,
        manifest,
    };
}

export function compileCopyTaskOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
): string {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        [
            "name",
            "sourceTexture",
            "targetTexture",
            "resolveTexture",
            "viewport",
            "ownsTargetTexture",
        ],
        "Reached copy tasks support name, sourceTexture, targetTexture, resolveTexture, viewport, and ownsTargetTexture.",
    );
    const nameExpression = context.objectProperty(object, "name");
    const name = nameExpression
        ? context.compileStringLiteral(nameExpression)
        : "copy-task";
    context.sceneManifest.recordCopyTask(name);
    const sourceCpp = compileTextureReference(context, object, "sourceTexture");
    const target = optionalRenderTarget(context, object, "targetTexture");
    const resolveTarget = optionalRenderTarget(
        context,
        object,
        "resolveTexture",
    );
    if (!target.value && !resolveTarget.value) {
        context.fail(
            object,
            "Copy task requires targetTexture or resolveTexture.",
        );
    }
    const viewportExpression = context.objectProperty(object, "viewport");
    let viewport = "bbl::NormalizedViewport{}";
    if (viewportExpression) {
        const viewportObject = context.expectObjectLiteral(viewportExpression);
        viewport = `bbl::NormalizedViewport{${requiredObjectNumber(context, viewportObject, "x", "double")}, ${requiredObjectNumber(context, viewportObject, "y", "double")}, ${requiredObjectNumber(context, viewportObject, "width", "double")}, ${requiredObjectNumber(context, viewportObject, "height", "double")}}`;
    }
    const options = `bbl::CopyTaskOptions{${context.cppString(name)}, ${sourceCpp}, ${target.cpp}, ${resolveTarget.cpp}, ${viewportExpression ? "true" : "false"}, ${viewport}}`;
    // `ownsTargetTexture`: the task rebuilds its target at every graph build.
    const ownsExpression = context.objectProperty(object, "ownsTargetTexture");
    const owns = ownsExpression && context.compileBoolean(ownsExpression);
    return owns && knownCondition(owns) !== false && target.value
        ? `bbl::copy_task_owning_target(${context.requireEngine(target.value, context.objectProperty(object, "targetTexture")!)}, ${options}, ${owns})`
        : options;
}

/**
 * `createDepthResolveTask`'s config: its two render targets and its name,
 * the pin's default when unnamed, where its refusals quote the config's.
 */
export function compileDepthResolveTaskOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
): string {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        ["name", "sourceTexture", "targetTexture"],
        "Reached depth-resolve tasks support name, sourceTexture and targetTexture.",
    );
    const nameExpression = context.objectProperty(object, "name");
    const name = nameExpression
        ? context.compileStringLiteral(nameExpression)
        : pinnedDepthResolveTaskName(sharedPinnedContext());
    const target = (property: string): string => {
        const { cpp, value } = optionalRenderTarget(context, object, property);
        if (!value)
            context.fail(object, `A depth-resolve task requires ${property}.`);
        return cpp;
    };
    return `bbl::DepthResolveTaskOptions{${context.cppString(name)}, ${nameExpression ? "true" : "false"}, ${target("sourceTexture")}, ${target("targetTexture")}}`;
}

function compileGeometryTextureType(
    context: EngineOptionContext,
    expression: ts.Expression,
): GeometryTextureTypeName {
    const unwrapped = context.unwrap(expression);
    const type = pinnedEnumMemberName(
        context,
        unwrapped,
        "GeometryTextureType",
    ) as GeometryTextureTypeName;
    const supported = new EmissionSet<GeometryTextureTypeName>([
        "IRRADIANCE",
        "WORLD_POSITION",
        "LOCAL_POSITION",
        "REFLECTIVITY",
        "VIEW_DEPTH",
        "NORMALIZED_VIEW_DEPTH",
        "SCREENSPACE_DEPTH",
        "VIEW_NORMAL",
        "WORLD_NORMAL",
        "ALBEDO",
        "LINEAR_VELOCITY",
    ]);
    if (!supported.has(type)) {
        context.fail(unwrapped, `Unsupported geometry texture type '${type}'.`);
    }
    return type;
}

export function geometryEnumMember(type: GeometryTextureTypeName): string {
    return type.toLowerCase();
}

/**
 * What reading a required numeric option needs, and nothing else.
 *
 * Narrowed from `EngineOptionContext` for the reason `intrinsics/context.ts`
 * gives for the split it already makes: a family that never resolves an
 * engine should not have to be handed one to read a number off an object.
 * `EngineOptionContext` satisfies it, so every existing caller is unchanged.
 */
export interface RequiredObjectNumberContext extends Pick<
    LoweringServices,
    "objectProperty" | "compileNumber" | "fail"
> {}

export function requiredObjectNumber(
    context: RequiredObjectNumberContext,
    object: ts.ObjectLiteralExpression,
    name: string,
    precision: "float" | "double",
): string {
    const value = context.objectProperty(object, name);
    if (!value) {
        context.fail(
            object,
            `Object literal is missing numeric property '${name}'.`,
        );
    }
    return context.compileNumber(value, precision);
}

/**
 * A render-target option, as the handle it names: a target when the scene
 * named one (`value`), and the invalid handle when it did not. A required
 * option refuses where `value` is absent. With `runtimeAbsence`, the option
 * may also be held as optional data, which names its target only at run time.
 */
export function optionalRenderTarget(
    context: EngineOptionContext,
    object: ts.ObjectLiteralExpression,
    property: string,
    nullable = false,
    runtimeAbsence = false,
): { cpp: string; value?: Value } {
    const expression = context.objectProperty(object, property);
    if (!expression) {
        return { cpp: "bbl::RenderTargetHandle{}" };
    }
    const value = context.compileValue(expression);
    // An option written `undefined` is the option left out, as the pin
    // reads it (`config.rst`).
    if (
        absenceOf(value) === "undefined" ||
        (nullable && value.kind === "json-null")
    )
        return { cpp: "bbl::RenderTargetHandle{}" };
    const inner =
        value.kind === "data" && value.dataType?.kind === "optional"
            ? value.dataType.inner
            : undefined;
    if (inner?.kind === "handle" && inner.handle === "render-target") {
        // A target held as optional data is decided at run time: absent is
        // no target. A pass composed at generation needs to know which.
        if (!runtimeAbsence)
            context.fail(
                expression,
                `Option '${property}' held as optional data requires a target known at generation.`,
            );
        return { cpp: `${value.cpp}.value_or(bbl::RenderTargetHandle{})` };
    }
    context.expectKind(value, "render-target", expression);
    return { cpp: value.cpp, value };
}

/**
 * A texture option, as the render-texture reference the frame graph carries.
 *
 * A render target names its own colour attachment; a render texture — a
 * geometry task's attachment, its output or its depth — already is one.
 *
 * `sampling` says how the task will read it. A pass that samples declares
 * `texture_2d<f32>`, so a geometry task's own depth attachment cannot bind
 * there — a scene wanting depth values reads them out of the colour
 * attachment the geometry task writes them to, which is what the pin does.
 * Refusing it here names the property; the backend would only fail the pipeline.
 *
 * `passSource`: the texture is a post-process pass's `sourceTexture`
 * (`noteSampledTextureSamples`).
 */
export function compileTextureReference(
    context: EngineOptionContext,
    object: ts.ObjectLiteralExpression,
    property: string,
    sampling: "color" | "any" = "any",
    passSource = false,
): string {
    const expression = context.objectProperty(object, property);
    if (!expression) {
        context.fail(object, `Frame-graph task requires ${property}.`);
    }
    const value = context.compileValue(expression);
    noteSampledTextureSamples(context, expression, value, passSource);
    return compileRenderTextureValue(
        context,
        expression,
        value,
        `Frame-graph ${property}`,
        { sampling },
    );
}

/**
 * TAA's temporal frames sample a texture only at one sample. A post-process
 * pass's source (`passSource`) is checked where the pass builds its GPU
 * state, as the pin's `createPostProcessGpuState` refuses a multisampled one
 * (`upstream::require_post_process_source`), so a render
 * target whose count the run decides is admitted; any other sampled texture,
 * and any count known at generation, must be proven single-sample here.
 */
export function noteSampledTextureSamples(
    context: EngineOptionContext,
    expression: ts.Expression,
    value: Value,
    passSource: boolean,
): void {
    const signature = value.renderTargetSignature;
    if (
        signature &&
        (signature.samples === 1 ||
            (passSource && signature.samples === undefined))
    )
        return;
    context.admissions.noteTemporalRecordBoundary(
        expression,
        "TAA post-process sampling requires a proven single-sample source texture as required by the pinned GPU state",
        "always",
    );
}

/** All `compileRenderTextureValue` needs: somewhere to refuse. */
interface RenderTextureSlotContext extends Pick<LoweringServices, "fail"> {}

/**
 * The one place a slot says which render textures may fill it.
 *
 * Two axes decide, and both are compile-time constants: the ASPECT
 * (`sampling`) is what a bound view gives the shader, and the SOURCE
 * (`sources`) is who owns the texture -- a `render_target` the scene made,
 * a geometry task's MRT attachment, its packed output, or its own depth.
 * A slot naming its accepted set gets a refusal with a source location;
 * leaving it out lets a backend fail a binding at run time instead, which
 * is a PAL adjudicating what Babylon a slot accepts.
 */
export function compileRenderTextureValue(
    context: RenderTextureSlotContext,
    expression: ts.Expression,
    value: Value,
    describe: string,
    options: {
        sampling?: "color" | "any";
        sources?: readonly NonNullable<Value["renderTextureSource"]>[];
    } = {},
): string {
    const sampling = options.sampling ?? "any";
    if (value.kind === "render-target") {
        return `bbl::render_target_texture(${value.cpp})`;
    }
    if (value.kind !== "render-texture") {
        return context.fail(
            expression,
            `${describe} must be a render texture, received ${value.kind}.`,
        );
    }
    if (sampling === "color" && value.isDepthTexture) {
        context.fail(
            expression,
            `${describe} is sampled as colour, so it cannot be a depth attachment.`,
        );
    }
    if (
        options.sources &&
        !options.sources.includes(value.renderTextureSource ?? "render-target")
    ) {
        context.fail(
            expression,
            `${describe} accepts ${options.sources.join(" or ")} textures, ` +
                `received a ${value.renderTextureSource ?? "render-target"} one.`,
        );
    }
    return value.cpp;
}

/**
 * Whether `createSceneContext` adds its default render task: the pin's
 * `options?.defaultRenderTask !== false`, `known` when generation decides it.
 */
export interface SceneDefaultRenderTask {
    cpp: string;
    known?: boolean;
}

const DEFAULT_RENDER_TASK: SceneDefaultRenderTask = {
    cpp: "true",
    known: true,
};

export function compileSceneDefaultRenderTask(
    context: EngineOptionContext,
    expression: ts.Expression | undefined,
): SceneDefaultRenderTask {
    if (!expression) return DEFAULT_RENDER_TASK;
    const options = context.unwrap(expression);
    if (ts.isObjectLiteralExpression(options)) {
        const value = context.objectProperty(options, "defaultRenderTask");
        return value
            ? notFalse(context, context.compileValue(value), value)
            : DEFAULT_RENDER_TASK;
    }
    // A record a binding holds or a run-time choice selects (or leaves out).
    const owner = context.compileValue(expression);
    if (absenceOf(owner) === "undefined") return DEFAULT_RENDER_TASK;
    const read = context.dataLowerer.compilePropertyFromValue(
        owner,
        ts.factory.createPropertyAccessChain(
            expression,
            ts.factory.createToken(ts.SyntaxKind.QuestionDotToken),
            "defaultRenderTask",
        ),
    );
    return read
        ? notFalse(context, read, expression)
        : context.fail(
              expression,
              "createSceneContext options must be a represented record.",
          );
}

function notFalse(
    context: EngineOptionContext,
    value: Value,
    node: ts.Node,
): SceneDefaultRenderTask {
    if (absenceOf(value) === "undefined") return DEFAULT_RENDER_TASK;
    const known = value.staticBoolean ?? knownCondition(value.cpp);
    if (known !== undefined) return { cpp: String(known), known };
    const stored = context.dataLowerer.compileKnownValueForSink(
        value,
        { kind: "optional", inner: { kind: "boolean" } },
        node,
    );
    return { cpp: `(${stored} != false)` };
}

/**
 * What Babylon Lite clears one geometry attachment to.
 *
 * The pin's own per-lane table: every attachment clears to zero except the
 * normalized view depth, whose zero is the near plane under reverse-Z, so it
 * clears to one. The runtime carries the same table; this is only what a
 * descriptor's `clearValue` is checked against.
 */
function pinnedGeometryClearValue(type: GeometryTextureTypeName): number {
    return type === "NORMALIZED_VIEW_DEPTH" ? 1 : 0;
}

/** The engine's precision policy, as `createEngine` reads it. */
interface EnginePrecisionPolicy {
    highPrecisionMatrix: boolean;
    floatingOrigin: boolean;
}

/** The `createEngine` options the native engine reaches. */
export const ENGINE_OPTIONS = [
    "maxDevicePixelRatio",
    "msaaSamples",
    "requiredLimits",
    "useHighPrecisionMatrix",
    "useFloatingOrigin",
] as const;

/** A `createEngine` options bag naming another option. */
export const ENGINE_OPTIONS_REFUSAL =
    "Reached engine options support maxDevicePixelRatio, msaaSamples, " +
    "requiredLimits, useHighPrecisionMatrix and useFloatingOrigin.";

/** An engine's `msaaSamples` generation knows: 1 or 4, as the native engine takes it. */
export function engineSampleCount(
    count: number,
    fail: (message: string) => never,
): 1 | 4 {
    return isSampleCount(count)
        ? count
        : fail(
              "Native engine lowering supports explicit msaaSamples: 1 or 4 only.",
          );
}

/**
 * A `maxDevicePixelRatio` generation knows, as the window applies it: the
 * cap, unbounded for `Infinity`. Undefined where only an application
 * realm's DOM canvas applies it (no known cap of at least 1).
 */
export function windowPixelRatioCapCpp(
    cap: number | undefined,
): string | undefined {
    if (cap === undefined || !(cap >= 1)) return undefined;
    return Number.isFinite(cap)
        ? String(cap)
        : "std::numeric_limits<double>::infinity()";
}

/**
 * The precision policy of an engine's two flags, with the pin's own
 * precondition between them.
 *
 * `createEngine` refuses the pair synchronously: subtracting an F64-accurate
 * eye offset from an already-narrowed world translation recovers nothing,
 * the low bits having gone upstream. The compiler refuses it at generation
 * for the same reason, at the call that asked.
 */
export function enginePrecisionPolicy(
    highPrecisionMatrix: boolean,
    floatingOrigin: boolean,
    fail: (message: string) => never,
): EnginePrecisionPolicy {
    if (floatingOrigin && !highPrecisionMatrix)
        fail(
            "useFloatingOrigin requires useHighPrecisionMatrix on the " +
                "engine.",
        );
    return { highPrecisionMatrix, floatingOrigin };
}

/**
 * The features a precision policy reaches, which is what every other
 * emission decision reads: `useHighPrecisionMatrix` is what the pin's
 * process-global allocator swaps on, and this port composes every world in
 * double already -- so it reaches generation as the precondition floating
 * origin needs rather than as a storage choice, and `useFloatingOrigin` is
 * the one that changes what is emitted.
 */
export function enginePrecisionFeatures(
    policy: EnginePrecisionPolicy,
): Feature[] {
    return [
        ...(policy.highPrecisionMatrix
            ? (["renderer:high-precision-matrix"] as const)
            : []),
        ...(policy.floatingOrigin
            ? (["renderer:floating-origin"] as const)
            : []),
    ];
}

/**
 * `createEngine`'s `maxDevicePixelRatio`, stored as the pin stores it
 * (`?? Infinity`, unvalidated). An application realm's DOM canvas applies it
 * through the lowered `resizeSurface`. Without a realm the window is the only
 * surface: Android and iOS size it by a static cap of 1 or more (`pal_window`)
 * and desktop keeps devicePixelRatio 1; any other cap selects the realm.
 */
export function compileEnginePixelRatioCap(
    context: PositiveIntegerContext &
        Pick<
            LoweringServices,
            "objectProperty" | "options" | "compileNumber" | "bindings"
        >,
    options: ts.ObjectLiteralExpression,
): string | undefined {
    const expression = context.objectProperty(options, "maxDevicePixelRatio");
    if (!expression) return;
    if (!context.options.workers) {
        const cap = windowPixelRatioCapCpp(
            staticNumberValue(context, expression),
        );
        if (cap === undefined) throw new ApplicationRealmRequired();
        return cap;
    }
    return context.bindings.pinValueToTemporary(
        { kind: "number", cpp: context.compileNumber(expression, "double") },
        "max_device_pixel_ratio",
    ).cpp;
}

/** `useHighPrecisionMatrix` and `useFloatingOrigin` (`enginePrecisionPolicy`). */
export function compileEnginePrecisionPolicy(
    context: StaticBooleanContext & {
        objectProperty(
            options: ts.ObjectLiteralExpression,
            name: string,
        ): ts.Expression | undefined;
        fail(node: ts.Node, message: string): never;
    },
    options: ts.ObjectLiteralExpression,
): EnginePrecisionPolicy {
    const highPrecisionMatrix = compileOptionalStaticBoolean(
        context,
        context.objectProperty(options, "useHighPrecisionMatrix"),
        false,
        "useHighPrecisionMatrix",
    );
    const floatingOrigin = compileOptionalStaticBoolean(
        context,
        context.objectProperty(options, "useFloatingOrigin"),
        false,
        "useFloatingOrigin",
    );
    return enginePrecisionPolicy(
        highPrecisionMatrix,
        floatingOrigin,
        (message) => context.fail(options, message),
    );
}
