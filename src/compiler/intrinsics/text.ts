import { EmissionSet, EmissionMap, writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
/** Static shaping executes the pin; native text entities retain the resulting bytes. */
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import { isGlobalUndefined } from "../symbols.js";
import {
    materializePinnedText,
    textSha256,
    type CompiledTextData,
    type StaticTextLayout,
    type TextBlob,
} from "../../pinned-text-data.js";
import { readAssetBytesSync } from "../asset-bytes-sync.js";
import {
    compileStaticNumber,
    type PositiveIntegerContext,
} from "../option-helpers.js";
import { isStringValue, type Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import { pinnedHandleKind } from "../data-types.js";
import {
    alphaToCoverageCpp,
    ENGINE_OPERATIONS,
} from "../../engine-operations.js";
import {
    snakeCase,
    stringLiteral as cppStringLiteral,
} from "../../cpp-literals.js";
import type { TransportSchema } from "../../pinned-record-transport.js";
import {
    lazyWeightSetterCpp,
    sharedTextRecordModel,
} from "../../lowering/text-records.js";
import { TEXT_LAYER_SCALARS, textLayerField } from "../text-surface.js";

export interface TextIntrinsicContext
    extends
        IntrinsicCallContext,
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "sceneManifest"
            | "options"
            | "assetPayloads"
            | "assetRegistry"
            | "compileStaticString"
            | "expectStaticArrayLiteral"
            | "unwrap"
            | "emit"
            | "allocateTemporaryCppName"
            | "bindings"
            | "compileNumber"
            | "compileBoolean"
            | "compileForDataSink"
            | "compileColor4"
            | "checker"
            | "admissions"
            | "propertyName"
        > {}

export function compileTextIntrinsic(
    context: TextIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (name === "loadFontWeightOffset") {
        context.expectArgumentCount(call, 0, 0);
        promoteLiveTextData(context);
        context.reachFeature("text:layout", call);
        context.reachFeature("text:weight", call);
        return {
            kind: "data",
            // The function the pin's lazy loader resolves to.
            cpp: lazyWeightSetterCpp(),
            dataType: {
                kind: "function",
                parameters: [
                    { kind: "handle", handle: "text-data" },
                    { kind: "handle", handle: "text-run-ref" },
                    { kind: "number" },
                ],
            },
        };
    }
    if (name === "setFontWeightOffset") {
        context.expectArgumentCount(call, 3, 3);
        const data = context.compileValue(argumentAt(call, 0));
        context.expectKind(data, "text-data", argumentAt(call, 0));
        const owner = context.bindings.pinValueToTemporary(
            data,
            "text_owner",
            argumentAt(call, 0),
        );
        const run = context.allocateTemporaryCppName("text_run_ref");
        context.emit({
            kind: "declaration",
            type: "const auto",
            name: run,
            initializer: context.compileForDataSink(argumentAt(call, 1), {
                kind: "handle",
                handle: "text-run-ref",
            }),
        });
        const offset = context.compileNumber(argumentAt(call, 2), "double");
        promoteLiveTextData(context);
        context.reachFeature("text:layout", call);
        context.reachFeature("text:weight", call);
        return {
            kind: "void",
            cpp: `bbl::set_font_weight_offset(${owner.cpp},${run},${offset})`,
        };
    }
    if (name === "updateTextData") {
        context.expectArgumentCount(call, 2, 2);
        const data = context.compileValue(argumentAt(call, 0));
        context.expectKind(data, "text-data", argumentAt(call, 0));
        const owner = context.bindings.pinValueToTemporary(
            data,
            "text_owner",
            argumentAt(call, 0),
        );
        // The pin's `TextDataUpdate` record, member by member in source
        // order; which members an operation reads is the lowered
        // `updateTextData`'s own switch.
        const update = context.allocateTemporaryCppName("text_update");
        context.emit(`bbl::TextDataUpdate ${update};`);
        for (const [member, expression] of textOptionEntries(
            context,
            call.arguments[1],
        )) {
            const field = `${update}.${snakeCase(member)}`;
            if (member === "update")
                context.emit({
                    kind: "expression",
                    code: `${field} = ${cppStringLiteral(context.compileStaticString(expression))};`,
                });
            else if (member === "run" || member === "previous") {
                const value = context.unwrap(expression);
                context.emit({
                    kind: "expression",
                    code: `${field} = ${ts.isObjectLiteralExpression(value) ? `bbl::TextRunRef{${textRunValue(context, value)}}` : context.compileForDataSink(expression, { kind: "handle", handle: "text-run-ref" })};`,
                });
            } else if (member === "insertBefore")
                context.emit({
                    kind: "expression",
                    code: `${field} = ${context.compileNumber(expression, "double")};`,
                });
            else if (member === "runs") {
                const list = context.unwrap(expression);
                context.emit({
                    kind: "expression",
                    code: `${field} = ${
                        ts.isArrayLiteralExpression(list)
                            ? `bbl::js::Array<bbl::TextRun>{${list.elements.map((element) => textRunValue(context, element)).join(", ")}}`
                            : context.compileForDataSink(expression, {
                                  kind: "vector",
                                  element: {
                                      kind: "handle",
                                      handle: "text-run",
                                  },
                              })
                    };`,
                });
            } else
                context.fail(
                    expression,
                    `Text data update member '${member}' is not represented; a replacement GlyphStorage needs outlines extracted at generation.`,
                );
        }
        promoteLiveTextData(context);
        context.reachFeature("text:layout", call);
        return {
            kind: "void",
            cpp: ENGINE_OPERATIONS.updateTextData.spell("", [
                owner.cpp,
                update,
            ]),
        };
    }
    if (name === "createTextLayer") {
        context.expectArgumentCount(call, 1, 2);
        const data = context.compileValue(argumentAt(call, 0));
        context.expectKind(data, "text-data", argumentAt(call, 0));
        const owner = context.bindings.pinValueToTemporary(
            data,
            "text_owner",
            argumentAt(call, 0),
        );
        const options = context.allocateTemporaryCppName("text_layer_options");
        context.emit(`bbl::TextLayerOptions ${options};`);
        for (const [field, value] of textOptionEntries(
            context,
            call.arguments[1],
        )) {
            const native = textLayerField(field);
            const scalar = TEXT_LAYER_SCALARS.get(field);
            if (field === "positionPx") {
                const components = textOptionEntries(context, value);
                if (
                    components.length !== 2 ||
                    !components.every(
                        ([name]) => name === "x" || name === "y",
                    ) ||
                    new EmissionSet(components.map(([name]) => name)).size !== 2
                )
                    context.fail(
                        value,
                        "Text layer position requires x and y components.",
                    );
                // The pin's options record holds the position whole.
                const position = context.allocateTemporaryCppName(
                    "text_layer_position",
                );
                context.emit({
                    kind: "declaration",
                    type: "bbl::Vec2d",
                    name: position,
                    initializer: "",
                    initialization: "default",
                });
                for (const [axis, component] of components)
                    context.emit({
                        kind: "expression",
                        code: `${position}.${axis} = ${context.compileNumber(component, "double")};`,
                    });
                context.emit({
                    kind: "expression",
                    code: `${options}.${native} = ${position};`,
                });
            } else if (scalar) {
                context.emit({
                    kind: "expression",
                    code: `${options}.${native} = ${scalar === "boolean" ? context.compileBoolean(value) : context.compileNumber(value, "double")};`,
                });
            } else
                context.fail(
                    value,
                    `Text layer option '${field}' is not represented.`,
                );
        }
        context.reachFeature("text:data", call);
        context.reachFeature("renderer:text", call);
        return {
            kind: "text-layer",
            cpp: ENGINE_OPERATIONS.createTextLayer.spell("", [
                owner.cpp,
                options,
            ]),
            dataType: { kind: "handle", handle: "text-layer" },
        };
    }
    if (name === "createTextRenderer") {
        context.expectArgumentCount(call, 2, 2);
        const engine = context.compileValue(argumentAt(call, 0));
        context.expectKind(engine, "engine", argumentAt(call, 0));
        const options = context.allocateTemporaryCppName(
            "text_renderer_options",
        );
        context.emit(`bbl::TextRendererOptions ${options};`);
        let hasLayers = false;
        for (const [field, value] of textOptionEntries(
            context,
            call.arguments[1],
        )) {
            if (field === "layers") {
                context.emit({
                    kind: "expression",
                    code: `${options}.layers = ${context.compileForDataSink(value, { kind: "vector", element: { kind: "handle", handle: "text-layer" } })};`,
                });
                hasLayers = true;
            } else if (field === "clear")
                context.emit({
                    kind: "expression",
                    code: `${options}.clear = ${context.compileBoolean(value)};`,
                });
            else if (field === "clearValue")
                context.emit({
                    kind: "expression",
                    code: `${options}.clear_value = bbl::text_color(${context.compileColor4(value)});`,
                });
            else
                context.fail(
                    value,
                    `Text renderer option '${field}' is not represented.`,
                );
        }
        if (!hasLayers)
            context.fail(call, "Text renderer requires a layer array.");
        context.reachFeature("renderer:text", call);
        return {
            kind: "text-renderer",
            cpp: ENGINE_OPERATIONS.createTextRenderer.spell("", [
                engine.cpp,
                options,
            ]),
            engineCpp: engine.cpp,
            dataType: { kind: "handle", handle: "text-renderer" },
        };
    }
    if (name === "registerTextRenderer") {
        context.expectArgumentCount(call, 1, 1);
        const value = context.compileValue(argumentAt(call, 0));
        context.expectKind(value, "text-renderer", argumentAt(call, 0));
        context.reachFeature("renderer:text", call);
        return {
            kind: "void",
            cpp: ENGINE_OPERATIONS.registerTextRenderer.spell("", [value.cpp]),
        };
    }
    if (name === "updateDefaultTextData") {
        context.expectArgumentCount(call, 2, 3);
        const owner = context.compileValue(argumentAt(call, 0));
        context.expectKind(owner, "text-data", argumentAt(call, 0));
        const retained = context.bindings.pinValueToTemporary(
            owner,
            "text_owner",
            argumentAt(call, 0),
        );
        const text = context.compileValue(argumentAt(call, 1));
        expectTextString(context, text, argumentAt(call, 1));
        const color =
            call.arguments[2] && !omitted(context, argumentAt(call, 2))
                ? (() => {
                      // The text operand is evaluated before the color.
                      const content = context.bindings.pinValueToTemporary(
                          text,
                          "text_content",
                          argumentAt(call, 1),
                      );
                      return {
                          content: content.cpp,
                          color: context.compileForDataSink(
                              argumentAt(call, 2),
                              { kind: "tuple", arity: 4 },
                          ),
                      };
                  })()
                : undefined;
        promoteLiveTextData(context);
        context.reachFeature("text:layout", call);
        return {
            kind: "void",
            cpp: color
                ? `bbl::update_default_text_data(${retained.cpp}, ${color.content}, ${color.color})`
                : ENGINE_OPERATIONS.updateDefaultTextData.spell("", [
                      retained.cpp,
                      text.cpp,
                  ]),
        };
    }
    if (
        ["disposeScene", "unregisterScene", "rebuildSceneRenderables"].includes(
            name,
        )
    )
        context.admissions.noteTextSceneLifecycle(call);
    if (
        (name === "setAlphaToCoverage" || name === "getAlphaToCoverage") &&
        call.arguments[0] &&
        pinnedHandleKind(
            context.checker.getTypeAtLocation(call.arguments[0]),
        ) === "text-renderable"
    ) {
        context.expectArgumentCount(
            call,
            name === "setAlphaToCoverage" ? 2 : 1,
            name === "setAlphaToCoverage" ? 2 : 1,
        );
        const value = context.compileValue(call.arguments[0]);
        context.expectKind(value, "text-renderable", call.arguments[0]);
        context.reachFeature("text:data", call);
        const owner = context.bindings.pinValueToTemporary(
            value,
            "text_owner",
            call.arguments[0],
        );
        if (name === "getAlphaToCoverage")
            return {
                kind: "boolean",
                cpp: `bbl::get_alpha_to_coverage(${owner.cpp})`,
                dataType: { kind: "boolean" },
            };
        context.admissions.assertTextPipelineMutable(call);
        return {
            kind: "void",
            cpp: alphaToCoverageCpp(
                "text",
                "",
                owner.cpp,
                context.compileBoolean(argumentAt(call, 1)),
            ),
        };
    }
    if (name === "createTextRenderable") {
        context.expectArgumentCount(call, 1, 2);
        const value = context.compileValue(argumentAt(call, 0));
        context.expectKind(value, "text-data", argumentAt(call, 0));
        const data = context.bindings.pinValueToTemporary(
            value,
            "text_owner",
            argumentAt(call, 0),
        );
        const options = compileRenderableOptions(context, call.arguments[1]);
        context.reachFeature("text:data", call);
        context.reachFeature("text:renderable", call);
        context.reachFeature("renderer:scene", call);
        return {
            kind: "text-renderable",
            cpp: `bbl::create_text_renderable(${data.cpp}, ${options})`,
            dataType: { kind: "handle", handle: "text-renderable" },
        };
    }
    if (name === "addTextRenderableToScene") {
        context.expectArgumentCount(call, 2, 2);
        const originalScene = context.compileValue(argumentAt(call, 0));
        context.expectKind(originalScene, "scene", argumentAt(call, 0));
        const scene = {
            ...originalScene,
            cpp: context.allocateTemporaryCppName("text_scene"),
        };
        context.emit({
            kind: "declaration",
            type: "auto",
            name: scene.cpp,
            initializer: originalScene.cpp,
        });
        const renderable = context.compileValue(argumentAt(call, 1));
        context.expectKind(renderable, "text-renderable", argumentAt(call, 1));
        context.admissions.recordTextAttachment(call);
        context.reachFeature("text:data", call);
        context.reachFeature("text:renderable", call);
        context.reachFeature("renderer:scene", call);
        return {
            kind: "void",
            cpp: `bbl::add_text_renderable_to_scene(${scene.cpp}, ${renderable.cpp})`,
        };
    }
    const dispose = {
        disposeTextRenderable: ["text-renderable", "dispose_text_renderable"],
        disposeTextData: ["text-data", "dispose_text_data"],
        disposeDefaultTextData: ["text-data", "dispose_default_text_data"],
    } as const;
    if (name in dispose) {
        const [kind, helper] = dispose[name as keyof typeof dispose];
        context.expectArgumentCount(call, 1, 1);
        const value = context.compileValue(argumentAt(call, 0));
        context.expectKind(value, kind, argumentAt(call, 0));
        context.admissions.assertTextDisposal(call);
        context.reachFeature("text:data", call);
        return { kind: "void", cpp: `bbl::${helper}(${value.cpp})` };
    }
    if (name !== "loadFont" && name !== "createDefaultTextData")
        return undefined;
    if (context.isRuntimeResourceConstruction()) {
        context.fail(
            call,
            `${name} requires definite initialization; dynamic font/text layouts are not materialized.`,
        );
    }
    if (name === "loadFont") {
        context.expectArgumentCount(call, 1, 1);
        const loaded = loadTextFont(
            context,
            context.compileStaticString(argumentAt(call, 0)),
        );
        if (typeof loaded === "string") context.fail(call, loaded);
        return {
            kind: "text-font",
            cpp: "",
            textFont: { source: loaded.font, bytes: loaded.bytes },
        };
    }
    context.expectArgumentCount(call, 3, 5);
    const font = context.compileValue(argumentAt(call, 0));
    context.expectKind(font, "text-font", argumentAt(call, 0));
    const fontSizePx = finiteNumber(
        context,
        argumentAt(call, 1),
        "Text font size",
    );
    const textInput = context.compileValue(argumentAt(call, 2));
    const textValue =
        textInput.staticString === undefined
            ? context.bindings.pinValueToTemporary(
                  textInput,
                  "text_content",
                  argumentAt(call, 2),
              )
            : textInput;
    expectTextString(context, textValue, argumentAt(call, 2));
    const layout: StaticTextLayout = {
        fontSizePx,
        text: textValue.staticString ?? "",
        ...(textValue.staticString === undefined ? { live: true } : {}),
    };
    const color = call.arguments[3];
    let liveColor: string | undefined;
    if (color && !omitted(context, color)) {
        const node = context.resolveStaticExpression(color);
        const retained = ts.isIdentifier(node)
            ? context.bindings.lookupOptional(node)
            : undefined;
        if (retained) {
            const elements = retained.staticElements ?? retained.tupleElements;
            if (
                !elements ||
                elements.length !== 4 ||
                elements.some(
                    (value) =>
                        value.staticNumber === undefined ||
                        !Number.isFinite(value.staticNumber) ||
                        Object.is(value.staticNumber, -0),
                )
            ) {
                context.fail(
                    color,
                    "Static text color requires four known numeric components; mutated or dynamic arrays are not materialized.",
                );
            }
            layout.color = elements.map((value) => value.staticNumber!);
        } else if (ts.isCallExpression(context.unwrap(color))) {
            liveColor = context.compileForDataSink(color, {
                kind: "tuple",
                arity: 4,
            });
            layout.live = true;
        } else {
            const array = context.expectStaticArrayLiteral(color);
            if (array.elements.length !== 4)
                context.fail(
                    color,
                    "Static text color requires four numeric components.",
                );
            layout.color = array.elements.map((component) =>
                finiteNumber(context, component, "Text color"),
            );
        }
    }
    const options = call.arguments[4];
    if (options && !omitted(context, options)) {
        // A named options object can have changed through another alias. The
        // bounded producer accepts literals; it never recovers stale initializers.
        const object = context.unwrap(options);
        if (!ts.isObjectLiteralExpression(object))
            context.fail(
                options,
                "Text layout options must be a direct static object literal; retained or dynamic option records are not materialized.",
            );
        layout.options = staticTextLayoutOptions(
            context.objectProperties(object).map((property) => {
                const key = ts.isPropertyAssignment(property)
                    ? context.propertyName(property.name)
                    : undefined;
                if (key === undefined || !ts.isPropertyAssignment(property))
                    context.fail(
                        property,
                        "Text layout options require static named properties.",
                    );
                return [
                    key,
                    key === "align"
                        ? context.compileStaticString(property.initializer)
                        : [
                                "maxWidth",
                                "lineHeight",
                                "letterSpacing",
                                "tabSize",
                            ].includes(key)
                          ? compileStaticNumber(
                                context,
                                property.initializer,
                                `Text layout ${key}`,
                            )
                          : undefined,
                ] as const;
            }),
            (_option, message) => context.fail(object, message),
        );
    }
    const row = recordTextData(
        context,
        { font: font.textFont!.source, bytes: font.textFont!.bytes },
        layout,
    );
    if (typeof row === "string") context.fail(call, row);
    context.reachFeature("text:data", call);
    if (row.layout.live) context.reachFeature("text:layout", call);
    return {
        kind: "text-data",
        cpp: textDataCreationCpp(row, textValue.cpp, liveColor),
        dataType: { kind: "handle", handle: "text-data" },
    };
}

/**
 * A `GlyphRun` value: a retained run, or `{ ...run, member: value }` copying
 * one with members replaced. A run's glyphs come from the pinned layout of
 * a retained run; a literal glyph list has no packaged outlines to name.
 */
function textRunValue(
    context: TextIntrinsicContext,
    expression: ts.Expression,
): string {
    const record = context.unwrap(expression);
    if (!ts.isObjectLiteralExpression(record)) {
        const value = context.compileValue(expression);
        context.expectKind(value, "text-run", expression);
        return context.bindings.pinValueToTemporary(
            value,
            "text_owner",
            expression,
        ).cpp;
    }
    const [spread, ...members] = record.properties;
    if (!spread || !ts.isSpreadAssignment(spread))
        context.fail(
            record,
            "A text run literal copies a retained run first (`{ ...run, ... }`); runs with literal glyph lists are not represented.",
        );
    const source = context.compileValue(spread.expression);
    context.expectKind(source, "text-run", spread);
    const run = context.allocateTemporaryCppName("text_run");
    context.emit({
        kind: "declaration",
        type: "auto",
        name: run,
        initializer: `std::make_shared<bbl::GlyphRun>(*${context.bindings.pinValueToTemporary(source, "text_owner", spread.expression).cpp})`,
    });
    for (const member of members) {
        const name = ts.isPropertyAssignment(member)
            ? context.propertyName(member.name)
            : undefined;
        if (name === undefined || !ts.isPropertyAssignment(member))
            context.fail(member, "Text run members must be named assignments.");
        const field = `${run}->${snakeCase(name)}`;
        if (name === "defaultColor")
            context.emit({
                kind: "expression",
                code: `${field} = ${context.compileForDataSink(member.initializer, { kind: "tuple", arity: 4 })};`,
            });
        else if (name === "pixelsPerFontUnit")
            context.emit({
                kind: "expression",
                code: `${field} = ${context.compileNumber(member.initializer, "double")};`,
            });
        else
            context.fail(
                member,
                `Text run member '${name}' is not represented; its curve set and glyphs come from the packaged repertoire.`,
            );
    }
    return run;
}

function expectTextString(
    context: TextIntrinsicContext,
    value: Value,
    node: ts.Node,
): void {
    if (!isStringValue(value)) {
        context.fail(
            node,
            `Text content requires a string, received ${value.kind}.`,
        );
    }
}

/** What the text records read of a compilation: its assets and the manifest's rows. */
export type TextRecordContext = Pick<
    LoweringServices,
    "assetRegistry" | "assetPayloads" | "sceneManifest"
> & { readonly options: Pick<LoweringServices["options"], "fileName"> };

/**
 * Makes every row a live one, its pinned repertoire packaged for native
 * layout updates: what a text update or weight write needs of each owner.
 */
export function promoteLiveTextData(context: TextRecordContext): void {
    for (const row of context.sceneManifest.reachedTextData) {
        if (row.layout.live) continue;
        const payload =
            context.assetPayloads.get(row.font.source) ?? row.font.source;
        const bytes = readAssetBytesSync(payload, context.options.fileName);
        Object.assign(
            writable(row),
            textRow(
                context,
                bytes,
                { ...row.layout, live: true },
                row.font,
                row.id,
            ),
        );
    }
}

function textOptionEntries(
    context: TextIntrinsicContext,
    expression?: ts.Expression,
): Array<readonly [string, ts.Expression]> {
    if (!expression || omitted(context, expression)) return [];
    const object = context.unwrap(expression);
    if (!ts.isObjectLiteralExpression(object))
        context.fail(
            expression,
            "Text options require a direct object literal.",
        );
    return object.properties.map((property) => {
        const name = ts.isPropertyAssignment(property)
            ? context.propertyName(property.name)
            : undefined;
        if (name === undefined || !ts.isPropertyAssignment(property))
            context.fail(
                property,
                "Text options require named property assignments.",
            );
        return [name, property.initializer];
    });
}

let textTransport: TransportSchema | undefined;

/** The shapes the generation child walks the pin's text records by. */
function textTransportSchema(): TransportSchema {
    return (textTransport ??= sharedTextRecordModel().transportSchema());
}

function textRow(
    context: Pick<TextRecordContext, "assetRegistry">,
    fontBytes: Uint8Array,
    layout: StaticTextLayout,
    font: CompiledTextData["font"],
    id: number,
): CompiledTextData {
    const baked = materializePinnedText(
        fontBytes,
        layout,
        textTransportSchema(),
    )!;
    const graph = baked.data ?? baked.repertoire!.storage;
    // Each transported buffer is packaged once; the native rebuild views it.
    const buffers = graph.buffers.map((base64): TextBlob => {
        const bytes = Buffer.from(base64, "base64");
        const asset = context.assetRegistry.registerAsset(
            `data:application/octet-stream;base64,${base64}`,
            "binary",
        );
        return {
            assetOutput: asset.output,
            sha256: textSha256(bytes),
            byteLength: bytes.byteLength,
        };
    });
    return {
        id,
        font,
        layout,
        provenance: baked.provenance,
        ...(baked.data ? { data: { ...baked.data, buffers: [] } } : {}),
        ...(baked.repertoire
            ? {
                  repertoire: {
                      curveSetId: baked.repertoire.curveSetId,
                      storage: { ...baked.repertoire.storage, buffers: [] },
                  },
              }
            : {}),
        buffers,
    };
}

/** Literal options snapshot their scalar fields in source order. Retained
 * vector descriptors need reference-valued option storage and remain refused. */
function compileRenderableOptions(
    context: TextIntrinsicContext,
    expression?: ts.Expression,
): string {
    if (!expression || omitted(context, expression)) return "{}";
    const object = context.unwrap(expression);
    if (!ts.isObjectLiteralExpression(object))
        context.fail(
            expression,
            "Text renderable options require a direct object literal.",
        );
    const options = context.allocateTemporaryCppName("text_options");
    context.emit(`bbl::TextRenderableOptions ${options};`);
    for (const property of object.properties) {
        const name = ts.isPropertyAssignment(property)
            ? context.propertyName(property.name)
            : undefined;
        if (name === undefined || !ts.isPropertyAssignment(property))
            context.fail(
                property,
                "Text renderable options require named property assignments.",
            );
        const field =
            name === "rotationQuaternion"
                ? "rotation_quaternion"
                : name === "ignoreDepth"
                  ? "ignore_depth"
                  : name;
        if (
            name === "position" ||
            name === "scaling" ||
            name === "rotationQuaternion"
        ) {
            const vector = context.unwrap(property.initializer);
            if (!ts.isObjectLiteralExpression(vector))
                context.fail(
                    vector,
                    "Text transform options require direct component literals; retained vector options are not represented.",
                );
            const lanes =
                name === "rotationQuaternion"
                    ? ["x", "y", "z", "w"]
                    : ["x", "y", "z"];
            const values = new EmissionMap<string, string>();
            for (const component of vector.properties) {
                const lane = ts.isPropertyAssignment(component)
                    ? context.propertyName(component.name)
                    : undefined;
                if (
                    lane === undefined ||
                    !lanes.includes(lane) ||
                    !ts.isPropertyAssignment(component)
                )
                    context.fail(
                        component,
                        "Text transform options require named numeric components.",
                    );
                const value = context.compileValue(component.initializer);
                context.expectKind(value, "number", component.initializer);
                values.set(
                    lane,
                    context.bindings.pinValueToTemporary(
                        value,
                        "text_component",
                    ).cpp,
                );
            }
            if (values.size !== lanes.length)
                context.fail(
                    vector,
                    "Text transform options require every component.",
                );
            context.emit({
                kind: "expression",
                code: `${options}.${field} = bbl::${name === "rotationQuaternion" ? "TextQuaternion" : "Vec3d"}{${lanes.map((lane) => values.get(lane)!).join(", ")}};`,
            });
        } else if (
            name === "opacity" ||
            name === "order" ||
            name === "ignoreDepth"
        ) {
            context.emit({
                kind: "expression",
                code: `${options}.${field} = ${name === "ignoreDepth" ? context.compileBoolean(property.initializer) : context.compileNumber(property.initializer, "double")};`,
            });
        } else
            context.fail(
                property,
                `Text renderable option '${name}' is not represented.`,
            );
    }
    return options;
}

/**
 * `loadFont`: the font asset at `source`, read and checked by the pin's
 * materialization at generation; a message saying why it fails otherwise.
 */
export function loadTextFont(
    context: TextRecordContext,
    source: string,
): { font: CompiledTextData["font"]; bytes: Uint8Array } | string {
    const asset = context.assetRegistry.registerAsset(source, "binary");
    const payload = context.assetPayloads.get(asset.source) ?? asset.source;
    const bytes = readAssetBytesSync(payload, context.options.fileName);
    try {
        materializePinnedText(bytes);
    } catch (error) {
        return `Pinned font materialization failed: ${String(error)}`;
    }
    return {
        font: {
            source: asset.source,
            assetOutput: asset.output,
            sha256: textSha256(bytes),
        },
        bytes,
    };
}

/**
 * `createDefaultTextData`'s row: its layout shaped by the pin at
 * generation, live where its text or colour is the run's or an earlier row
 * already is (a retained helper may take any owner); a message saying why
 * the pin refused it otherwise.
 */
export function recordTextData(
    context: TextRecordContext,
    font: { font: CompiledTextData["font"]; bytes: Uint8Array },
    layout: StaticTextLayout,
): CompiledTextData | string {
    const rows = context.sceneManifest.reachedTextData;
    const live = layout.live || rows.some((row) => row.layout.live);
    let row: CompiledTextData;
    try {
        row = textRow(
            context,
            font.bytes,
            { ...layout, ...(live ? { live: true } : {}) },
            font.font,
            rows.length,
        );
    } catch (error) {
        return `Pinned text materialization failed: ${String(error)}`;
    }
    rows.push(row);
    return row;
}

/** A text layout number: finite, and not negative zero, for static materialization. */
export function isTextLayoutNumber(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        !Object.is(value, -0)
    );
}

/** A layout's options generation knows (`align`, `maxWidth`, `lineHeight`, `letterSpacing`, `tabSize`); `fail` names the option. */
export function staticTextLayoutOptions(
    entries: readonly (readonly [string, unknown])[],
    fail: (option: string, message: string) => never,
): NonNullable<StaticTextLayout["options"]> {
    const options: NonNullable<StaticTextLayout["options"]> = {};
    for (const [key, value] of entries) {
        if (key === "align") {
            if (value !== "left" && value !== "center" && value !== "right")
                fail(key, "Unsupported text alignment.");
            options.align = value;
        } else if (
            key === "maxWidth" ||
            key === "lineHeight" ||
            key === "letterSpacing" ||
            key === "tabSize"
        ) {
            if (!isTextLayoutNumber(value))
                fail(
                    key,
                    `Text layout ${key} must be finite and not negative zero for static materialization.`,
                );
            options[key] = value;
        } else fail(key, `Text layout option '${key}' is not materialized.`);
    }
    return options;
}

/** The text data rows' native creation: a compiled row, or a live one over its run-time text and colour. */
export function textDataCreationCpp(
    row: CompiledTextData,
    text: string,
    color?: string,
): string {
    return row.layout.live
        ? `bbl::create_live_text_data(${row.id}, ${text}${color ? `, ${color}` : ""})`
        : `bbl::create_compiled_text_data(${row.id})`;
}

function finiteNumber(
    context: TextIntrinsicContext,
    expression: ts.Expression,
    label: string,
): number {
    const number = compileStaticNumber(context, expression, label);
    if (!Number.isFinite(number) || Object.is(number, -0))
        context.fail(
            expression,
            `${label} must be finite and not negative zero for static materialization.`,
        );
    return number;
}

function omitted(
    context: TextIntrinsicContext,
    expression: ts.Expression,
): boolean {
    return isGlobalUndefined(
        context.checker,
        context.resolveStaticExpression(expression),
    );
}
