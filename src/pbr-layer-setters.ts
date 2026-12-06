/**
 * The PBR layer setters of one shape (src/material/pbr/set-clearcoat.ts,
 * set-iridescence.ts, set-sheen.ts, set-anisotropy.ts): an `isEnabled`
 * flag and value options, each over the pin's own `?? default` in its UBO
 * writer (`writeClearcoatUBO`, `writeIridescenceUBO`, `writeSheenUBO`,
 * the anisotropy extension's `writeUbo`). The props
 * land on the material and the fragment extension registers
 * unconditionally, so the call reaches its features and the `isEnabled`
 * guard stays where the pin keeps it, in the UBO writer. A setter's
 * texture option, where it has one, binds through its own native call;
 * the other texture slots are rejected: each needs its own binding pair,
 * and no reached scene carries one. The native call is the operation's
 * (`ENGINE_OPERATIONS`).
 */
import {
    pinnedDefaultColor3,
    pinnedDefaultColor3Cpp,
    pinnedDefaultFloatCpp,
    pinnedDefaultNumber,
    pinnedDefaultVec2,
    pinnedDefaultVec2Cpp,
    type PinnedMaterialDefaultName,
} from "./lowering/pinned-material-defaults.js";
import type { SceneManifestRecorder } from "./compiler/scene-manifest.js";
import type { Feature, ScenePbrSubsurfaceManifest } from "./compiler/types.js";

export type Color3Lanes = readonly [number, number, number];

export type Vec2Lanes = readonly [number, number];

/** What generation knows of an option: a float's number, a vector's lanes. */
type PbrLayerKnownValue = number | Color3Lanes | Vec2Lanes;

/** What a call settled at generation, as its setter records it. */
export interface KnownPbrLayer {
    readonly isEnabled: boolean;
    /** A float option's number, the default where the call names none. */
    readonly number: (name: string) => number | undefined;
    /** A colour option's lanes, the default where the call names none. */
    readonly color: (name: string) => Color3Lanes | undefined;
    /** A two-lane option's lanes, the default where the call names none. */
    readonly vec2: (name: string) => Vec2Lanes | undefined;
    readonly hasTexture: boolean;
    /** A switch's static value (`PbrLayerSetter.switches`). */
    readonly switched: (name: string) => boolean;
}

export interface PbrLayerSetter {
    /** The features a call reaches, in order. */
    readonly features: readonly Feature[];
    /**
     * The value options, in native argument order after the flag, each
     * over its pinned default: a float, a linear-RGB tuple (`lanes` 3, a
     * `bbl::Color3`) or a pair (`lanes` 2, a `bbl::Vec2`); one with a
     * `staticRefusal` refuses where generation does not know it.
     */
    readonly options: readonly {
        readonly name: string;
        readonly default: PinnedMaterialDefaultName;
        readonly lanes?: 2 | 3;
        readonly staticRefusal?: string;
    }[];
    /** A texture option, bound by its own native call before the setter's. */
    readonly texture?: {
        readonly name: string;
        readonly spell: (
            engine: string,
            material: string,
            texture: string,
        ) => string;
    };
    /**
     * Static boolean options, each selecting what the fragment composes:
     * a set one reaches its feature; one generation does not know refuses.
     */
    readonly switches?: readonly {
        readonly name: string;
        readonly feature: Feature;
        readonly refusal: string;
    }[];
    /** The layer's name in the refusal of an option it does not reach (`pbrLayerOptionRefusal`). */
    readonly label: string;
    /** Records the call on PBR material `index`. */
    readonly record: (
        manifest: Pick<
            SceneManifestRecorder,
            | "recordScenePbrClearCoat"
            | "recordScenePbrIridescence"
            | "recordScenePbrSheen"
            | "recordScenePbrAnisotropy"
        >,
        index: number,
        layer: KnownPbrLayer,
    ) => void;
}

export type PbrLayerSetterName =
    | "setPbrClearCoat"
    | "setPbrIridescence"
    | "setPbrSheen"
    | "setPbrAnisotropy";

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
        label: "clearcoat",
        record: (manifest, index, layer) => {
            const intensity = layer.number("intensity");
            const roughness = layer.number("roughness");
            const indexOfRefraction = layer.number("indexOfRefraction");
            manifest.recordScenePbrClearCoat(
                {
                    isEnabled: layer.isEnabled,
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
        label: "iridescence",
        record: (manifest, index, layer) => {
            const intensity = layer.number("intensity");
            const indexOfRefraction = layer.number("indexOfRefraction");
            const minimumThickness = layer.number("minimumThickness");
            const maximumThickness = layer.number("maximumThickness");
            manifest.recordScenePbrIridescence(
                {
                    isEnabled: layer.isEnabled,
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
    // `albedoScaling` selects which of the two pinned sheen models the
    // fragment composes. `roughnessTexture` is rejected.
    setPbrSheen: {
        features: ["material:sheen"],
        options: [
            { name: "color", default: "sheenColor", lanes: 3 },
            { name: "roughness", default: "sheenRoughness" },
            { name: "intensity", default: "sheenIntensity" },
        ],
        texture: {
            name: "texture",
            spell: (engine, material, texture) =>
                `bbl::set_pbr_sheen_texture(${engine}, ${material}, ${texture})`,
        },
        switches: [
            {
                name: "albedoScaling",
                feature: "material:sheen-albedo-scaling",
                refusal:
                    "Sheen albedoScaling must be a static boolean; it selects the composed fragment.",
            },
        ],
        label: "sheen",
        record: (manifest, index, layer) => {
            const color = layer.color("color");
            const roughness = layer.number("roughness");
            const intensity = layer.number("intensity");
            manifest.recordScenePbrSheen(
                {
                    isEnabled: layer.isEnabled,
                    ...(color !== undefined ? { color } : {}),
                    ...(roughness !== undefined ? { roughness } : {}),
                    ...(intensity !== undefined ? { intensity } : {}),
                    hasTexture: layer.hasTexture,
                    albedoScaling: layer.switched("albedoScaling"),
                },
                index,
            );
        },
    },
    // The layer declares no binding and no texture slot: its whole arm
    // rides the composed variant. `texture` is rejected: it carries the
    // extension's second feature bit (`PBR2_HAS_ANISO_TEX`), its own
    // binding pair and its own UV transform. A disabled layer still stamps
    // the material.
    setPbrAnisotropy: {
        features: ["material:anisotropy"],
        options: [
            { name: "intensity", default: "anisotropyIntensity" },
            {
                name: "direction",
                default: "anisotropyDirection",
                lanes: 2,
                staticRefusal:
                    "An anisotropy direction must be a static [x, y].",
            },
        ],
        label: "anisotropy",
        record: (manifest, index, layer) => {
            const intensity = layer.number("intensity");
            const direction = layer.vec2("direction");
            manifest.recordScenePbrAnisotropy(
                {
                    isEnabled: layer.isEnabled,
                    // Omitted where the scene computes it: the composition
                    // then replays the pin's own `?? 1.0`, which is what the
                    // variant reads; nothing in the pinned `detect` selects
                    // on it.
                    ...(intensity !== undefined ? { intensity } : {}),
                    direction:
                        direction ?? pinnedDefaultVec2("anisotropyDirection"),
                },
                index,
            );
        },
    },
};

/**
 * The layer fields `installPbrTracking` re-uploads when written
 * (src/material/tracking/pbr-tracking.ts), by the layer's material
 * property: the setter that made the layer, which must run before the
 * install wraps it, and each field over the native record's float field;
 * the reached ones.
 */
export const PBR_TRACKED_LAYER_FIELDS: Readonly<
    Record<
        string,
        {
            readonly setter: PbrLayerSetterName;
            readonly fields: Readonly<Record<string, string>>;
        }
    >
> = {
    _anisotropy: {
        setter: "setPbrAnisotropy",
        fields: { intensity: "anisotropy_intensity" },
    },
};

/** The refusal of an option a layer setter does not reach, naming those it does. */
export function pbrLayerOptionRefusal(setter: PbrLayerSetter): string {
    const names = pbrLayerOptionNames(setter);
    return `Reached ${setter.label} options support ${names.slice(0, -1).join(", ")}, and ${names.at(-1)!}.`;
}

/** The option names a layer setter reaches: the flag, its values, its texture and its switches. */
export function pbrLayerOptionNames(setter: PbrLayerSetter): string[] {
    return [
        "isEnabled",
        ...setter.options.map((option) => option.name),
        ...(setter.texture ? [setter.texture.name] : []),
        ...(setter.switches ?? []).map((each) => each.name),
    ];
}

/** A pinned material default of `lanes` lanes (a number by default): its value and its C++. */
function pinnedLayerDefault(
    name: PinnedMaterialDefaultName,
    lanes: 1,
): { readonly value: number; readonly cpp: string };
function pinnedLayerDefault(
    name: PinnedMaterialDefaultName,
    lanes: 3,
): { readonly value: Color3Lanes; readonly cpp: string };
function pinnedLayerDefault(
    name: PinnedMaterialDefaultName,
    lanes: 1 | 2 | 3 | undefined,
): { readonly value: PbrLayerKnownValue | undefined; readonly cpp: string };
function pinnedLayerDefault(
    name: PinnedMaterialDefaultName,
    lanes: 1 | 2 | 3 | undefined,
): { readonly value: PbrLayerKnownValue | undefined; readonly cpp: string } {
    return lanes === 3
        ? {
              value: pinnedDefaultColor3(name),
              cpp: pinnedDefaultColor3Cpp(name),
          }
        : lanes === 2
          ? { value: pinnedDefaultVec2(name), cpp: pinnedDefaultVec2Cpp(name) }
          : {
                value: pinnedDefaultNumber(name),
                cpp: pinnedDefaultFloatCpp(name),
            };
}

/**
 * One option of a call as a pipeline reads it: what generation knows of
 * it, if anything, and its run-time spelling (a float, or a
 * `bbl::Color3`), asked in native order.
 */
export interface PbrLayerOption {
    readonly known: PbrLayerKnownValue | undefined;
    readonly cpp: () => string;
}

/**
 * A layer setter call's native arguments after the material, spelled when
 * asked: the flag, then each value, a passed one's spelling else the pin's
 * default; and what generation knows of each value option, the default
 * where the call names none (`PbrLayerSetter.record`).
 */
export function pbrLayerArguments(
    setter: PbrLayerSetter,
    enabled: () => string,
    option: (name: string) => PbrLayerOption | undefined,
): {
    readonly arguments: string;
    readonly number: KnownPbrLayer["number"];
    readonly color: KnownPbrLayer["color"];
    readonly vec2: KnownPbrLayer["vec2"];
} {
    const passed = setter.options.map((each) => option(each.name));
    const known = new Map<string, PbrLayerKnownValue>();
    setter.options.forEach((each, index) => {
        const value = passed[index]
            ? passed[index].known
            : pinnedLayerDefault(each.default, each.lanes).value;
        if (value !== undefined) known.set(each.name, value);
    });
    return {
        get arguments() {
            return [
                enabled(),
                ...setter.options.map(
                    (each, index) =>
                        passed[index]?.cpp() ??
                        pinnedLayerDefault(each.default, each.lanes).cpp,
                ),
            ].join(", ");
        },
        number: (name) => {
            const value = known.get(name);
            return typeof value === "number" ? value : undefined;
        },
        color: (name) => {
            const value = known.get(name);
            return typeof value === "object" && value.length === 3
                ? value
                : undefined;
        },
        vec2: (name) => {
            const value = known.get(name);
            return typeof value === "object" && value.length === 2
                ? value
                : undefined;
        },
    };
}
/**
 * src/material/pbr/set-subsurface.ts's reached slice: thin-surface
 * translucency plus one thickness texture, every value static, since the
 * pinned material block is composed at generation. The pin's colour and
 * intensity texture arms and their live UV transforms are refused until a
 * reached scene measures them.
 */
export const PBR_SUBSURFACE = {
    refusal:
        "Reached subsurface options support translucency and a thickness texture with static min/max.",
    translucencyRequired:
        "Reached setPbrSubsurface requires translucency; refraction uses setPbrTransmission.",
    groups: {
        translucency: {
            names: ["intensity", "color", "diffusionDistance"],
            refusal:
                "Reached translucency supports static intensity, color, and diffusionDistance values.",
        },
        thickness: {
            names: ["texture", "min", "max"],
            refusal:
                "Reached thickness options support one file texture and static min/max values.",
        },
    },
    /** The value options, in native argument order after the material. */
    fields: [
        {
            group: "translucency",
            name: "intensity",
            default: "subsurfaceIntensity",
            label: "Translucency intensity",
        },
        {
            group: "translucency",
            name: "color",
            default: "subsurfaceColor",
            color: true,
            label: "Translucency color",
        },
        {
            group: "translucency",
            name: "diffusionDistance",
            default: "subsurfaceDiffusionDistance",
            color: true,
            label: "Translucency diffusionDistance",
        },
        {
            group: "thickness",
            name: "min",
            default: "subsurfaceMinimumThickness",
            label: "Minimum thickness",
        },
        {
            group: "thickness",
            name: "max",
            default: "subsurfaceMaximumThickness",
            label: "Maximum thickness",
        },
    ],
    textureRefusal:
        "Reached subsurface thickness maps must come from loadTexture2D.",
} as const satisfies Readonly<Record<string, unknown>> & {
    readonly fields: readonly {
        readonly group: "translucency" | "thickness";
        readonly name: string;
        readonly default: PinnedMaterialDefaultName;
        readonly color?: true;
        readonly label: string;
    }[];
};

export type PbrSubsurfaceField = (typeof PBR_SUBSURFACE.fields)[number];

/**
 * src/material/pbr/set-metallic-reflectance.ts's reached slice: the colour,
 * both file-texture slots and the alpha-only metallic-map switch, which the
 * setter stamps where supplied before it registers the extension (an empty
 * object too). A colour alone decides the fragment arm, so it is static then.
 */
export const PBR_METALLIC_REFLECTANCE = {
    feature: "material:metallic-reflectance",
    options: [
        "color",
        "texture",
        "reflectanceTexture",
        "useOnlyMetallicFromTexture",
    ],
    refusal:
        "Reached metallic-reflectance lowering supports color, the two file-texture slots, and useOnlyMetallicFromTexture.",
    colorRefusal: "setPbrMetallicReflectance color must be a static RGB tuple.",
    textureRefusal:
        "Reached metallic-reflectance maps must come from loadTexture2D.",
    useOnlyRefusal: "useOnlyMetallicFromTexture must be a static boolean.",
    colorOnlyRefusal:
        "A color-only metallic-reflectance setter requires finite static RGB values so its fragment arm can be determined.",
    /** The native call over the material, the colour where passed, and the maps where passed. */
    spell: (
        engine: string,
        material: string,
        color: string | undefined,
        texture: string | undefined,
        reflectanceTexture: string | undefined,
    ): string =>
        `bbl::set_pbr_metallic_reflectance(${engine}, ${material}, ${color ? "true" : "false"}, ${color ?? "bbl::Color3{}"}, ${texture ?? "bbl::FileTexture{}"}, ${reflectanceTexture ?? "bbl::FileTexture{}"})`,
} as const;

/**
 * The refusal of a material value generation does not know where the
 * pinned material block composed at generation reads it.
 */
export function staticMaterialValueRefusal(
    label: string,
    color = false,
): string {
    return color
        ? `${label} must be a finite static RGB tuple.`
        : `${label} must be a finite static number; the pinned material block is composed at generation.`;
}

/** A resolved subsurface value: its static value and its spelling. */
export interface ResolvedPbrSubsurfaceValue<T> {
    readonly value: T;
    readonly cpp: string;
}

/**
 * A `setPbrSubsurface` call's native call and manifest from each field a
 * pipeline resolved (`undefined` where the call names none, which takes
 * the pin's default) and whether it passes a thickness texture; the call
 * spelled with that texture's spelling.
 */
export function pbrSubsurfaceCall(
    resolve: {
        readonly number: (
            field: PbrSubsurfaceField,
        ) => ResolvedPbrSubsurfaceValue<number> | undefined;
        readonly color: (
            field: PbrSubsurfaceField,
        ) => ResolvedPbrSubsurfaceValue<Color3Lanes> | undefined;
    },
    hasThicknessTexture: boolean,
): {
    readonly spell: (
        engine: string,
        material: string,
        texture: string | undefined,
    ) => string;
    readonly manifest: ScenePbrSubsurfaceManifest;
} {
    const [intensityField, colorField, diffusionField, minField, maxField] =
        PBR_SUBSURFACE.fields;
    const number = (field: PbrSubsurfaceField) =>
        resolve.number(field) ?? pinnedLayerDefault(field.default, 1);
    const color = (field: PbrSubsurfaceField) =>
        resolve.color(field) ?? pinnedLayerDefault(field.default, 3);
    const intensity = number(intensityField);
    const tint = color(colorField);
    const diffusionDistance = color(diffusionField);
    const minimum = number(minField);
    const maximum = number(maxField);
    return {
        spell: (engine, material, texture) =>
            `bbl::set_pbr_subsurface(${engine}, ${material}, ${[
                intensity,
                tint,
                diffusionDistance,
                minimum,
                maximum,
            ]
                .map((value) => value.cpp)
                .join(", ")}, ${texture ?? "bbl::FileTexture{}"})`,
        manifest: {
            intensity: intensity.value,
            color: tint.value,
            diffusionDistance: diffusionDistance.value,
            hasThicknessTexture,
            minimumThickness: minimum.value,
            maximumThickness: maximum.value,
        },
    };
}
