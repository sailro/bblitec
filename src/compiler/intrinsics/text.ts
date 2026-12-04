import { writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
import {
    materializePinnedText,
    textSha256,
    type CompiledTextData,
    type StaticTextLayout,
    type TextBlob,
} from "../../pinned-text-data.js";
import { readAssetBytesSync } from "../asset-bytes-sync.js";
import type { TransportSchema } from "../../pinned-record-transport.js";
import { sharedTextRecordModel } from "../../lowering/text-records.js";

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
