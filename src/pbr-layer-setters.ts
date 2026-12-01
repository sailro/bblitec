/**
 * The PBR layer setters of one shape (src/material/pbr/set-clearcoat.ts,
 * set-iridescence.ts): an `isEnabled` flag and float options, each over
 * the pin's own `?? default` in its UBO writer (`writeClearcoatUBO`,
 * `writeIridescenceUBO`). The props land on the material and the fragment
 * extension registers unconditionally, so the call reaches its features
 * and the `isEnabled` guard stays where the pin keeps it, in the UBO
 * writer. The texture slots are rejected: each needs its own binding pair,
 * and no reached scene carries one. Both pipelines read this table; the
 * native call is the operation's (`ENGINE_OPERATIONS`).
 */
import {
    pinnedDefaultFloatCpp,
    pinnedDefaultNumber,
    type PinnedMaterialDefaultName,
} from "./lowering/pinned-material-defaults.js";
import type { SceneManifestRecorder } from "./compiler/scene-manifest.js";
import type { Feature } from "./compiler/types.js";

export interface PbrLayerSetter {
    /** The features a call reaches, in order. */
    readonly features: readonly Feature[];
    /** The float options, in native argument order after the flag, each over its pinned default. */
    readonly options: readonly {
        readonly name: string;
        readonly default: PinnedMaterialDefaultName;
    }[];
    /** The refusal of an option the setter does not reach. */
    readonly refusal: string;
    /**
     * Records the call on PBR material `index`: whether generation knows
     * the flag set, and each option the composition reads that generation
     * knows (`known`, the default where the call names none).
     */
    readonly record: (
        manifest: Pick<
            SceneManifestRecorder,
            "recordScenePbrClearCoat" | "recordScenePbrIridescence"
        >,
        index: number,
        isEnabled: boolean,
        known: (name: string) => number | undefined,
    ) => void;
}

export type PbrLayerSetterName = "setPbrClearCoat" | "setPbrIridescence";

export const PBR_LAYER_SETTERS: Readonly<
    Record<PbrLayerSetterName, PbrLayerSetter>
> = {
    // `useF0Remap` is not a reached option, so a scene-code coat always
    // takes the pin's default: the remap is composed. Only
    // `gltf-ext-clearcoat.ts` turns it off.
    setPbrClearCoat: {
        features: ["material:clearcoat", "material:clearcoat-f0-remap"],
        options: [
            { name: "intensity", default: "clearcoatIntensity" },
            { name: "roughness", default: "clearcoatRoughness" },
            {
                name: "indexOfRefraction",
                default: "clearcoatIndexOfRefraction",
            },
            { name: "bumpTextureScale", default: "clearcoatBumpTextureScale" },
        ],
        refusal:
            "Reached clearcoat options support isEnabled, intensity, roughness, indexOfRefraction, and bumpTextureScale.",
        record: (manifest, index, isEnabled, known) => {
            const intensity = known("intensity");
            const roughness = known("roughness");
            const indexOfRefraction = known("indexOfRefraction");
            manifest.recordScenePbrClearCoat(
                {
                    isEnabled,
                    ...(intensity !== undefined ? { intensity } : {}),
                    ...(roughness !== undefined ? { roughness } : {}),
                    ...(indexOfRefraction !== undefined
                        ? { indexOfRefraction }
                        : {}),
                },
                index,
            );
        },
    },
    // A scene-code coat differs from the glTF one: the loader passes
    // `iridescenceFactor ?? 0` for the intensity, so an omitted intensity
    // means full strength from scene code and none from an asset.
    setPbrIridescence: {
        features: ["material:iridescence"],
        options: [
            { name: "intensity", default: "iridescenceIntensity" },
            {
                name: "indexOfRefraction",
                default: "iridescenceIndexOfRefraction",
            },
            {
                name: "minimumThickness",
                default: "iridescenceMinimumThickness",
            },
            {
                name: "maximumThickness",
                default: "iridescenceMaximumThickness",
            },
        ],
        refusal:
            "Reached iridescence options support isEnabled, intensity, indexOfRefraction, minimumThickness, and maximumThickness.",
        record: (manifest, index, isEnabled, known) => {
            const intensity = known("intensity");
            const indexOfRefraction = known("indexOfRefraction");
            const minimumThickness = known("minimumThickness");
            const maximumThickness = known("maximumThickness");
            manifest.recordScenePbrIridescence(
                {
                    isEnabled,
                    ...(intensity !== undefined ? { intensity } : {}),
                    ...(indexOfRefraction !== undefined
                        ? { indexOfRefraction }
                        : {}),
                    ...(minimumThickness !== undefined
                        ? { minimumThickness }
                        : {}),
                    ...(maximumThickness !== undefined
                        ? { maximumThickness }
                        : {}),
                },
                index,
            );
        },
    },
};

/** The option names a layer setter reaches: the flag, then its floats. */
export function pbrLayerOptionNames(setter: PbrLayerSetter): string[] {
    return ["isEnabled", ...setter.options.map((option) => option.name)];
}

/**
 * One option of a call as a pipeline reads it: the number generation
 * knows, if any, and its run-time float spelling, asked in native order.
 */
export interface PbrLayerOption {
    readonly known: number | undefined;
    readonly cpp: () => string;
}

/**
 * A layer setter call's native arguments after the material, spelled when
 * asked: the flag, then each float, a passed one's spelling else the pin's
 * default; and what generation knows of each option, the default where the
 * call names none (`PbrLayerSetter.record`).
 */
export function pbrLayerArguments(
    setter: PbrLayerSetter,
    enabled: () => string,
    option: (name: string) => PbrLayerOption | undefined,
): { readonly arguments: string; known: (name: string) => number | undefined } {
    const passed = setter.options.map((each) => option(each.name));
    const known = new Map<string, number>();
    setter.options.forEach((each, index) => {
        const value = passed[index]
            ? passed[index].known
            : pinnedDefaultNumber(each.default);
        if (value !== undefined) known.set(each.name, value);
    });
    return {
        get arguments() {
            return [
                enabled(),
                ...setter.options.map(
                    (each, index) =>
                        passed[index]?.cpp() ??
                        pinnedDefaultFloatCpp(each.default),
                ),
            ].join(", ");
        },
        known: (name) => known.get(name),
    };
}
