/**
 * The volumetric fog's own functions, translated from their bodies: the
 * check each frame makes of a volume, its transformed support, the froxels
 * it covers, and the storage units and limits of the radiance. What a frame
 * packs of them is the PAL's (`pal_gpu_volumetric_fog.hpp`).
 */
import ts from "typescript";
import { sameSource } from "../compiler/syntax.js";
import type { LoweringContext } from "./context.js";
import {
    lowerPinnedFunction,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";
import type {
    PinnedBinding,
    PinnedNumericLowerer,
    PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";

const volumeModule = "src/volumetric-fog/fog-volume.ts";
const spatialModule = "src/volumetric-fog/fog-volume-spatial.ts";
const gridModule = "src/render/volume/view-volume-grid.ts";
const radianceModule = "src/volumetric-fog/volumetric-fog-radiance.ts";
const environmentModule = "src/volumetric-fog/volumetric-fog-environment.ts";

const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
const bool = (cpp: string): PinnedBinding => ({ cpp, type: "bool" });
const text = (cpp: string): PinnedBinding => ({ cpp, type: "string" });
const lanes = (cpp: string): PinnedBinding => ({ cpp, type: "f64-buffer" });
const matrix = (cpp: string): PinnedBinding => ({ cpp, type: "f32" });

const record = (
    pinned: string,
    annotation: string,
    cppType: string,
    mutableRecord = false,
): PinnedFunctionParameter => ({
    pinned,
    cpp: pinned,
    kind: "record",
    annotation,
    cppType,
    binding: { cpp: pinned, type: "opaque" },
    ...(mutableRecord ? { mutableRecord } : {}),
});

const VOLUME = record("volume", "FogVolume", "FogVolumeView");
const CAMERA = record("camera", "Camera", "FogVolumeCamera");
const GRID = record("grid", "ViewVolumeGrid", "Grid");
const SPATIAL_ANNOTATION = "ReturnType<typeof createFogVolumeSpatial>";

const boolean = (at: string) => ({
    type: "bool",
    value: (
        lowerer: PinnedNumericLowerer,
        expression: ts.Expression | undefined,
    ): string => {
        if (!expression) throw new Error(`Expected ${at} to return a boolean.`);
        return lowerer.expression(expression);
    },
});

const nullable = (cpp: string, absentCpp: string): PinnedBinding => ({
    ...lanes(cpp),
    absentCpp,
    absentValue: "null",
});

/** `FogVolume`'s members, over the lanes one record gives the bodies. */
const volumeMembers = new Map<string, PinnedBinding>([
    ["volume.shape", text("volume.record.shape")],
    ["volume.space", text("volume.record.space")],
    ["volume.enabled", bool("volume.record.enabled")],
    ["volume.density", scalar("volume.record.density")],
    ["volume.maxDensity", scalar("volume.record.max_density")],
    ["volume.height", scalar("volume.record.height")],
    ["volume.heightFalloff", scalar("volume.record.height_falloff")],
    ["volume.edgeFade", scalar("volume.record.edge_fade")],
    ["volume.blendMode", text("volume.record.blend_mode")],
    ["volume.size", lanes("volume.size")],
    ["volume.albedo", lanes("volume.albedo")],
    [
        "volume.distanceFade",
        nullable(
            "volume.record.distance_fade",
            "!volume.record.has_distance_fade",
        ),
    ],
    [
        "volume.densitySource",
        bool("!volume.record.density_source_name.empty()"),
    ],
    [
        "volume.densityMask",
        bool("volume.record.density_mask_texture.has_value()"),
    ],
    ["mask.tiling", lanes("volume.mask_tiling")],
    ["mask.offset", lanes("volume.mask_offset")],
    ["volume.bounds", bool("volume.record.has_bounds")],
    ["volume.bounds.min", lanes("volume.bounds_min")],
    ["volume.bounds.max", lanes("volume.bounds_max")],
    ["volume.worldMatrix", matrix("volume.world")],
    [
        "volume.worldMatrixVersion",
        scalar("static_cast<double>(volume.record.world_matrix_version)"),
    ],
]);

const cameraMembers = new Map<string, PinnedBinding>([
    ["camera.worldMatrix", matrix("camera.world")],
    [
        "camera.worldMatrixVersion",
        scalar("static_cast<double>(camera.world_version)"),
    ],
    ["camera.ortho", bool("camera.orthographic")],
]);

/** `createFogVolumeSpatial()`'s record; both faces of each matrix are its one storage. */
const spatialMembers = new Map<string, PinnedBinding>([
    ["state.version", scalar("state.version")],
    ["state.cameraVersion", scalar("state.camera_version")],
    ["state.cameraSpace", bool("state.camera_space")],
    ["state.shape", text("state.shape")],
    ["state.changed", bool("state.changed")],
    ["state.local", lanes("state.local")],
    ["state.bounds", lanes("state.bounds")],
    ["state.world", matrix("state.world")],
    ["state.worldData", matrix("state.world")],
    ["state.inverse", matrix("state.inverse")],
    ...["minX", "minY", "minZ", "maxX", "maxY", "maxZ"].map(
        (member): [string, PinnedBinding] => [
            `state.${member}`,
            scalar(
                `state.${member.slice(0, 3)}_${member.at(-1)!.toLowerCase()}`,
            ),
        ],
    ),
]);

const gridMembers = new Map<string, PinnedBinding>([
    ...(
        [
            ["targetWidth", "target_width"],
            ["targetHeight", "target_height"],
            ["tileSize", "tile_size"],
            ["width", "width"],
            ["height", "height"],
            ["depth", "depth"],
        ] as const
    ).map(([pinned, cpp]): [string, PinnedBinding] => [
        `grid.${pinned}`,
        scalar(`static_cast<double>(grid.${cpp})`),
    ]),
    ["grid.nearDepth", scalar("grid.near_depth")],
    ["grid.farDepth", scalar("grid.far_depth")],
    [
        "grid.depthMapping.kind",
        text("fog_depth_mapping_name(grid.depth_mapping_kind)"),
    ],
    ["grid.depthMapping.offset", scalar("grid.depth_mapping_offset")],
    ["grid.depthMapping.exponent", scalar("grid.depth_mapping_exponent")],
]);

const call =
    (name: string) =>
    (args: readonly string[]): string =>
        `${name}(${args.join(", ")})`;

/** The slice a view depth falls in, with the pin's clamp and normalization. */
function gridWriters(context: LoweringContext): string {
    const number = (pinned: string): PinnedFunctionParameter => ({
        pinned,
        cpp: pinned === "min" || pinned === "max" ? `${pinned}imum` : pinned,
        kind: "number",
    });
    const calls = new Map([
        ["clamp", call("fog_depth_clamp")],
        ["normalizeViewDepth", call("normalize_fog_view_depth")],
    ]);
    const templateParameters = ["typename Grid"];
    // C++ does not see that the mapping's `switch` answers for every kind.
    const closed = new Set<ts.Node>();
    const statement: PinnedNumericScope["statement"] = (
        node,
        lowerer,
        indent,
    ) => {
        if (!ts.isSwitchStatement(node) || closed.has(node)) return undefined;
        closed.add(node);
        return [
            ...lowerer.statement(node, indent),
            `${indent}throw std::logic_error("Unknown fog depth mapping.");`,
        ];
    };
    return [
        lowerPinnedFunction(
            context,
            gridModule,
            "clamp",
            [number("value"), number("min"), number("max")],
            { cppName: "fog_depth_clamp", returns: "double", inline: true },
        ),
        ...(
            [
                ["normalizeViewDepth", "normalize_fog_view_depth"],
                ["viewDepthToVolumeSlice", "fog_view_depth_to_slice"],
            ] as const
        ).map(([pinned, cppName]) =>
            lowerPinnedFunction(
                context,
                gridModule,
                pinned,
                [GRID, number("viewDepth")],
                {
                    cppName,
                    returns: "double",
                    templateParameters,
                    memberBindings: gridMembers,
                    calls,
                    statement,
                },
            ),
        ),
    ].join("\n\n");
}

/** `validateFogVolume`: a native mask holds a 3D texture by construction (`create_fog_volume`). */
function volumeCheck(context: LoweringContext): string {
    return lowerPinnedFunction(
        context,
        volumeModule,
        "validateFogVolume",
        [VOLUME],
        {
            cppName: "validate_fog_volume",
            returns: "void",
            inline: true,
            memberBindings: volumeMembers,
            expression: (node) =>
                sameSource(node, 'mask.texture?.texture?.dimension !== "3d"')
                    ? "false"
                    : undefined,
        },
    );
}

function spatialWriters(context: LoweringContext): string {
    const state = record("state", SPATIAL_ANNOTATION, "FogVolumeSpatial", true);
    const matrixParameter = (
        pinned: string,
        kind: "mat4Const" | "mat4",
    ): PinnedFunctionParameter => ({
        pinned,
        cpp: pinned,
        kind,
        annotation: "Mat4",
    });
    return [
        lowerPinnedFunction(
            context,
            "src/math/invert-mat4-to-ref-or-identity.ts",
            "invertMat4ToRefOrIdentity",
            [
                matrixParameter("input", "mat4Const"),
                matrixParameter("result", "mat4"),
            ],
            {
                cppName: "invert_mat4_to_ref_or_identity",
                returns: "void",
                inline: true,
            },
        ),
        lowerPinnedFunction(
            context,
            spatialModule,
            "updateFogVolumeSpatial",
            [VOLUME, CAMERA, state],
            {
                cppName: "update_fog_volume_spatial",
                returns: "void",
                inline: true,
                memberBindings: new Map([
                    ...volumeMembers,
                    ...cameraMembers,
                    ...spatialMembers,
                ]),
                calls: new Map([
                    ["multiplyMat4IntoBuffer", call("mat4_multiply_into")],
                    [
                        "invertMat4ToRefOrIdentity",
                        call("invert_mat4_to_ref_or_identity"),
                    ],
                ]),
                expression: (node) =>
                    sameSource(node, "state.camera !== camera")
                        ? "(state.camera != camera.identity)"
                        : undefined,
                statement: (node, _lowerer, indent) =>
                    ts.isExpressionStatement(node) &&
                    sameSource(node.expression, "state.camera = camera")
                        ? [`${indent}state.camera = camera.identity;`]
                        : undefined,
            },
        ),
        lowerPinnedFunction(
            context,
            spatialModule,
            "projectFogVolume",
            [
                state,
                CAMERA,
                GRID,
                { pinned: "radial", cpp: "radial", kind: "boolean" },
                { pinned: "range", cpp: "range", kind: "number" },
            ],
            {
                cppName: "project_fog_volume",
                returns: boolean("projectFogVolume"),
                templateParameters: ["typename Grid"],
                memberBindings: new Map([
                    ...cameraMembers,
                    ...spatialMembers,
                    ...gridMembers,
                ]),
                matrixCalls: new Set([
                    "getViewProjectionMatrix",
                    "getViewMatrix",
                ]),
                calls: new Map([
                    ["getEffectiveAspectRatio", () => "0.0"],
                    ["getViewProjectionMatrix", () => "camera.view_projection"],
                    ["getViewMatrix", () => "camera.view"],
                    ["viewDepthToVolumeSlice", call("fog_view_depth_to_slice")],
                ]),
            },
        ),
    ].join("\n\n");
}

/**
 * The radiance units of the stored volume, with the limits the pin refuses
 * beyond, and the environment's phase bands. The PAL always hands the light's
 * colour, black without a light. The ray-distance profile's own check follows
 * from those limits.
 */
function radianceWriters(context: LoweringContext): string {
    const parameter = (
        pinned: string,
        kind: "number" | "boolean" = "number",
    ): PinnedFunctionParameter => ({ pinned, cpp: pinned, kind });
    const rgb = (
        pinned: string,
        annotation = "OpticalRgb",
    ): PinnedFunctionParameter => ({
        pinned,
        cpp: pinned,
        kind: "numberList",
        annotation,
        cppType: "std::array<double, 3>",
    });
    const calls = new Map([
        ["volumetricFogPhaseMaximum", call("volumetric_fog_phase_maximum")],
    ]);
    const writer = (
        module: string,
        pinned: string,
        cppName: string,
        parameters: readonly PinnedFunctionParameter[],
    ): string =>
        lowerPinnedFunction(context, module, pinned, parameters, {
            cppName,
            returns: "double",
            inline: true,
            calls,
            memberBindings: new Map([
                ["Math.PI", scalar("std::numbers::pi")],
                [
                    "sunColor?.[channel]",
                    scalar("sunColor[static_cast<std::size_t>(channel)]"),
                ],
            ]),
        });
    return [
        writer(
            radianceModule,
            "volumetricFogPhaseMaximum",
            "volumetric_fog_phase_maximum",
            [parameter("anisotropy")],
        ),
        writer(
            radianceModule,
            "volumetricFogRadianceScale",
            "volumetric_fog_radiance_scale",
            [
                parameter("maxDensity"),
                parameter("range"),
                rgb("albedo"),
                rgb("ambient"),
                rgb("sunColor", "OpticalRgb | null"),
                parameter("sunIntensity"),
                parameter("anisotropy"),
                parameter("phaseFree", "boolean"),
                parameter("radial", "boolean"),
                rgb("integratedAmbient"),
            ],
        ),
        writer(environmentModule, "phaseBand1", "fog_env_phase_band1", [
            parameter("g"),
            parameter("g2"),
        ]),
        writer(environmentModule, "phaseBand2", "fog_env_phase_band2", [
            parameter("g2"),
        ]),
    ].join("\n\n");
}

/** The generated header of a scene that reaches volumetric fog. */
export function fogVolumeHeader(context: LoweringContext): string {
    return pinnedHeader(
        [
            "<bblite/js_data.hpp>",
            "<bblite/runtime.hpp>",
            "<bblite/upstream/pinned_matrix.hpp>",
            "<bblite/upstream/pinned_world_transform.hpp>",
            "",
            "<algorithm>",
            "<array>",
            "<cmath>",
            "<cstdint>",
            "<limits>",
            "<numbers>",
            "<stdexcept>",
            "<string>",
            "<string_view>",
        ],
        `inline std::string_view fog_depth_mapping_name(VolumetricFogDepthMappingKind kind) {
    switch (kind) {
    case VolumetricFogDepthMappingKind::linear: return "linear";
    case VolumetricFogDepthMappingKind::log: return "log";
    case VolumetricFogDepthMappingKind::power: break;
    }
    return "power";
}

inline std::array<double, 3> fog_volume_lanes(const Vec3& value) { return {value.x, value.y, value.z}; }

/** One volume as the pinned bodies read it: its record, its vectors as lanes and its world matrix. */
struct FogVolumeView {
    explicit FogVolumeView(const FogVolumeRecord& volume)
        : record(volume), size(fog_volume_lanes(volume.size)),
          albedo{volume.albedo.r, volume.albedo.g, volume.albedo.b},
          bounds_min(fog_volume_lanes(volume.bounds_min)), bounds_max(fog_volume_lanes(volume.bounds_max)),
          mask_tiling(fog_volume_lanes(volume.density_mask_tiling)),
          mask_offset(fog_volume_lanes(volume.density_mask_offset)), world(trs_matrix(volume)) {}
    const FogVolumeRecord& record;
    std::array<double, 3> size, albedo, bounds_min, bounds_max, mask_tiling, mask_offset;
    std::array<float, 16> world;
};

/** The camera a frame integrates through; \`world_version\` changes with its world matrix. */
struct FogVolumeCamera {
    const void* identity = nullptr;
    std::uint64_t world_version = 0;
    bool orthographic = false;
    std::array<float, 16> world{}, view{}, view_projection{};
};

// ${context.provenance(spatialModule, "createFogVolumeSpatial")}
struct FogVolumeSpatial {
    std::array<float, 16> world{}, inverse{};
    std::array<double, 6> bounds{}, local{};
    double version = -1, camera_version = -1;
    const void* camera = nullptr;
    bool camera_space = false;
    std::string shape;
    double min_x = 0, min_y = 0, min_z = 0, max_x = 0, max_y = 0, max_z = 0;
    bool changed = true;
};

${gridWriters(context)}

${volumeCheck(context)}

${spatialWriters(context)}

${radianceWriters(context)}
`,
    );
}
