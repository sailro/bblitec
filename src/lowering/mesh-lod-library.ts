/**
 * The pin's MeshLoD library lowered whole: the synchronous core
 * (`mesh-lod-records.ts`), the range source, the request scheduler, the GPU
 * selection, the scene integration, the runtime and the PBR MeshLoD
 * material, as one `PinnedRecordModel` over every lowered library's engine,
 * scene, camera and render-task records (`library-runtime.ts`).
 */
import { type LoweringContext } from "./context.js";
import { pinnedMaxLightsValue } from "./pinned-max-lights.js";
import {
    type MemberSpec,
    PinnedRecordModel,
    type RecordSpec,
    ownRecord,
} from "./pinned-record-lowerer.js";
import {
    libraryRecordSchema,
    recordModelPerContext,
} from "./library-record-schema.js";
import {
    libraryDrawBatch,
    type LoweredLibrary,
    libraryRuntimeAdapters,
    libraryRuntimeRecords,
    libraryRuntimeUnresolved,
    librarySceneNode,
    sceneMember,
    sceneNodeTransformAdapter,
} from "./library-runtime.js";
import {
    field,
    functionOf as fn,
    members,
    optionalOf as optional,
    promiseOf,
    recordOf as record,
    recordScalars,
} from "./record-shapes.js";
import {
    MESH_LOD_CORE_ADAPTERS,
    MESH_LOD_CORE_MODULES,
    MESH_LOD_CORE_RECORDS,
    MESH_LOD_CORE_SPECS,
} from "./mesh-lod-records.js";

const MESH_LOD = "src/mesh-lod/mesh-lod.ts";
/** The library's scene node. */
const NODE = "MeshLoDInstance";
const { void: none } = recordScalars;

/** The modules whose `?raw` WGSL the library hands WebGPU (GPU selection). */
export const MESH_LOD_SHADER_MODULES = [
    "src/mesh-lod/mesh-lod-selection-gpu.ts",
] as const;

/** The modules the library model lowers beyond the core's. */
const MESH_LOD_LIBRARY_MODULES = [
    "src/mesh-lod/mesh-lod-range-source.ts",
    "src/mesh-lod/mesh-lod-scheduler.ts",
    "src/mesh-lod/mesh-lod-selection-gpu.ts",
    "src/mesh-lod/mesh-lod-scene.ts",
    "src/mesh-lod/mesh-lod-runtime.ts",
    "src/texture/texture-metadata.ts",
    "src/material/pbr/pbr-mesh-lod-compose.ts",
    "src/material/pbr/pbr-mesh-lod-debug.ts",
    "src/material/pbr/pbr-mesh-lod-material.ts",
    "src/material/pbr/pbr-mesh-lod-renderable.ts",
    MESH_LOD,
] as const;

/** The library's public functions a program calls (`LoweredLibrary.roots`). */
const MESH_LOD_APPLICATION_ROOTS: ReadonlyMap<string, string> = new Map(
    [
        "loadMeshLoD",
        "createMeshLoDInstance",
        "addMeshLoDToScene",
        "removeMeshLoDFromScene",
        "setMeshLoDScreenSpaceError",
        "setMeshLoDCacheBudget",
        "setMeshLoDStreamingPaused",
        "setMeshLoDDebugView",
        "setMeshLoDSelectionMode",
        "getMeshLoDDiagnostics",
        "disposeMeshLoDAsset",
    ].map((name) => [name, MESH_LOD] as const),
);

/**
 * The scene members the library keeps (mesh-lod-scene.ts): its registry and
 * the material-rebuild hook it installs beside it.
 */
const meshLoDSceneMembers: readonly (readonly [string, MemberSpec])[] = [
    [
        "_meshLoDRegistry",
        sceneMember(
            "_meshLoDRegistry",
            optional(record("MeshLoDSceneRegistry")),
        ),
    ],
    [
        "_materialRebuild",
        sceneMember(
            "_materialRebuild",
            optional(
                fn(
                    [fn([record("Material")], recordScalars.boolean)],
                    promiseOf(none),
                ),
            ),
        ),
    ],
];

/**
 * The library's own records, emitted from the pin's declarations: options
 * and inputs as values, the runtime state the pin mutates and shares by
 * identity.
 */
const libraryRecords: readonly RecordSpec[] = [
    // The public surface (mesh-lod.ts).
    ownRecord("MeshLoDRequestOptions", false),
    ownRecord("MeshLoDLoadOptions", false),
    ownRecord("MeshLoDInstanceOptions", false),
    // The live snapshot the asset and its runtime share.
    ownRecord("MeshLoDDiagnostics", true, {
        views: ["MeshLoDMutableDiagnostics"],
    }),
    ownRecord("MeshLoDAsset", true),
    // The instance declares its own `visible`; GPU selection reads it as
    // its instance input, by identity.
    librarySceneNode(
        ownRecord(NODE, true, { views: ["MeshLoDGpuInstanceInput"] }),
        ["visible"],
    ),
    // The runtime (mesh-lod-runtime.ts).
    ownRecord("MeshLoDEffectiveSettings", false),
    ownRecord("MeshLoDAssetRuntime", true),
    ownRecord("MeshLoDGpuState", true),
    ownRecord("MeshLoDFrameSnapshot", true),
    ownRecord("MeshLoDStreamSelectionStats", false),
    ownRecord("MeshLoDFrameCoordinator", true),
    // Streaming (mesh-lod-scheduler.ts, mesh-lod-range-source.ts).
    ownRecord("MeshLoDPageDemand", false),
    ownRecord("MeshLoDPageRequest", true),
    ownRecord("MeshLoDSchedulerTimers", false),
    ownRecord("MeshLoDSchedulerCallbacks", false),
    ownRecord("MeshLoDSchedulerConfig", false),
    ownRecord("MeshLoDRequestScheduler", true),
    {
        // The URL source reports its transfer through getters.
        ...ownRecord("MeshLoDRangeSource", true),
        accessors: new Set(["totalBytes", "completeBytes", "downloadedBytes"]),
    },
    // GPU selection (mesh-lod-selection-gpu.ts).
    ownRecord("MeshLoDGpuSelectionParams", false),
    ownRecord("MeshLoDGpuSelectionModelInput", false),
    ownRecord("MeshLoDGpuSelectedPair", false),
    ownRecord("MeshLoDGpuSelectionModelResult", true),
    ownRecord("MeshLoDGpuExpansionInput", false),
    ownRecord("MeshLoDGpuExpansionResult", true),
    ownRecord("MeshLoDGpuAssetBuffers", true),
    ownRecord("MeshLoDGpuInstanceState", true),
    ownRecord("MeshLoDGpuReadback", true),
    ownRecord("MeshLoDSelectionPipelines", true),
    ownRecord("MeshLoDGpuBatchState", true),
    ownRecord("MeshLoDReadbackSlot", true),
    ownRecord("MeshLoDReadbackJob", true),
    ownRecord("MeshLoDGpuFrameParams", false),
    ownRecord("MeshLoDComputeStep", true),
    ownRecord("MeshLoDBufferClear", false),
    ownRecord("MeshLoDSelectionJob", true),
    ownRecord("MeshLoDGpuSelectionHandles", true),
    // One per render-target signature, flushed by the scene pass.
    libraryDrawBatch("MeshLoDUpdateBatch", "mesh_lod", [
        [
            "queue",
            field(fn([record("MeshLoDSelectionJob")], none), "queue_callback"),
        ],
        [
            "addDisposer",
            field(fn([fn([], none)], fn([], none)), "add_disposer_callback"),
        ],
    ]),
    // The scene integration (mesh-lod-scene.ts).
    {
        // The PBR module's per-batch packet, which the pin keeps `unknown`.
        ...ownRecord("MeshLoDSceneBatch", true),
        members: members([
            ["_packet", field(optional(record("MeshLoDBatchPacket")))],
        ]),
    },
    ownRecord("MeshLoDSceneRegistry", true),
    ownRecord("MeshLoDInstanceSelection", false),
    ownRecord("MeshLoDCpuInstanceHistory", false),
    // The PBR MeshLoD material (pbr-mesh-lod-*.ts).
    ownRecord("MeshLoDShaderFeatures", false),
    ownRecord("MeshLoDFallbacks", false),
    ownRecord("MeshLoDMaterialState", true),
    ownRecord("MeshLoDMaterialTextures", false),
    ownRecord("MeshLoDBatchPacket", true),
    // Named apart from the runtime's own `TextureTransform`.
    ownRecord("TextureTransform", false, { cpp: "PinnedTextureTransform" }),
];

/**
 * texture-metadata.ts `TextureShape`: a material texture as the object the
 * pin reads by member name (`texture_shape`).
 */
const textureShapeRecord: RecordSpec = {
    pinned: ["TextureShape"],
    cpp: "library::TextureShape",
    reference: false,
    native: true,
    omit: new Map(
        ["width", "height", "layers", "depth"].map((name) => [
            name,
            "a texture's transform does not read its size",
        ]),
    ),
    members: members([
        ["kind", field(recordScalars.string)],
        ["wrapper", field({ kind: "json" })],
        ["gpuTexture", field({ kind: "json" }, "gpu_texture")],
    ]),
};

function meshLoDLibraryModel(context: LoweringContext): PinnedRecordModel {
    return new PinnedRecordModel(
        context,
        context.store.program.modules([
            ...MESH_LOD_CORE_MODULES,
            ...MESH_LOD_LIBRARY_MODULES,
        ]),
        {
            ...libraryRecordSchema(
                [
                    ...libraryRuntimeRecords(meshLoDSceneMembers),
                    ...MESH_LOD_CORE_SPECS,
                    textureShapeRecord,
                    ...libraryRecords,
                ],
                new Map([
                    ...MESH_LOD_CORE_ADAPTERS,
                    ...libraryRuntimeAdapters,
                    sceneNodeTransformAdapter(NODE),
                ]),
            ),
            // The program's calls; the library's own internals stay in its
            // modules' detail namespaces.
            exported: new Set(
                [...MESH_LOD_APPLICATION_ROOTS].map(
                    ([name, module]) => `${module}#${name}`,
                ),
            ),
            // The composed shader's light loop bound.
            moduleValues: new Map([pinnedMaxLightsValue(context)]),
            unresolved: new Map(libraryRuntimeUnresolved),
        },
    );
}

/** The lowered library: its public surface and its header (`loweredLibraryHeader`). */
export const MESH_LOD_LIBRARY: LoweredLibrary = {
    provenance: [MESH_LOD, "loadMeshLoD"],
    roots: MESH_LOD_APPLICATION_ROOTS,
    records: [
        "MeshLoDAsset",
        NODE,
        "MeshLoDMetadata",
        "MeshLoDDiagnostics",
        "MeshLoDLoadOptions",
        "MeshLoDRequestOptions",
        "MeshLoDInstanceOptions",
    ],
    node: NODE,
    model: recordModelPerContext(meshLoDLibraryModel),
    emitted: [
        ...MESH_LOD_CORE_RECORDS,
        ...libraryRecords.map((spec) => spec.pinned[0]!),
    ],
    batch: ["MeshLoDUpdateBatch", "mesh-lod-selection-gpu.ts"],
    includes: ["bblite/pal_meshopt.hpp"],
};
