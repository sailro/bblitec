import {
    type CompiledBlendState,
    type EffectBindingManifest,
    type EffectManifest,
} from "../types.js";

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
    fail: (
        option: "fragmentWGSL" | "uniformByteLength",
        message: string,
    ) => never,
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
