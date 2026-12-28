/**
 * The pin's streamed Gaussian-splat library as native records, and its
 * bodies lowered over them by `PinnedRecordModel`
 * (`splat-stream-library.ts`).
 *
 * The synchronous core: option normalization
 * (`splat-stream-types.ts`), manifest and SOG metadata parsing
 * (`splat-stream-meta.ts`), LOD selection (`splat-stream-selection.ts`),
 * the source cache (`splat-stream-cache.ts`) and the GPU ledger
 * (`splat-stream-gpu-ledger.ts`) are the pin's own statements over structs
 * emitted from the pin's own declarations. A parsed document is the
 * runtime's dynamic JSON value.
 *
 * The web platform is `web-platform-schema.ts`'s and the WebGPU objects the
 * cache destroys are `gpu-schema.ts`'s subset, both composed whole.
 */
import {
    type MemberSpec,
    type RecordSchema,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import { libraryRecordSchema } from "./library-record-schema.js";
import { functionOf as fn } from "./record-shapes.js";

const TYPES = "src/loader-splat-stream/splat-stream-types.ts";
const META = "src/loader-splat-stream/splat-stream-meta.ts";
const SELECTION = "src/loader-splat-stream/splat-stream-selection.ts";
const CACHE = "src/loader-splat-stream/splat-stream-cache.ts";
const LEDGER = "src/loader-splat-stream/splat-stream-gpu-ledger.ts";

/** The pinned modules the synchronous core lowers. */
export const SPLAT_STREAM_CORE_MODULES = [
    TYPES,
    META,
    SELECTION,
    CACHE,
    LEDGER,
] as const;

/** `GaussianSplatStreamOptions`, whose `_runtime` test seams the library's records type. */
const optionsRecord: RecordSpec = {
    pinned: ["GaussianSplatStreamOptions"],
    cpp: "GaussianSplatStreamOptions",
    reference: false,
};

/** The core's own records, emitted from the pin's declarations, in emission order. */
const coreRecords: readonly RecordSpec[] = [
    {
        pinned: ["NormalizedSplatStreamOptions"],
        cpp: "NormalizedSplatStreamOptions",
        reference: false,
    },
    {
        // The parser's mutable working record is the representation it
        // retains.
        pinned: ["StreamRepresentation", "RawRepresentation"],
        cpp: "StreamRepresentation",
        reference: true,
    },
    { pinned: ["StreamBound"], cpp: "StreamBound", reference: true },
    {
        // `StreamBranch | StreamLeaf`: one struct, discriminated by `kind`.
        pinned: ["StreamTreeNode", "StreamLeaf", "StreamBranch"],
        cpp: "StreamTreeNode",
        reference: true,
        bases: ["StreamBound"],
    },
    { pinned: ["StreamSource"], cpp: "StreamSource", reference: true },
    { pinned: ["StreamManifest"], cpp: "StreamManifest", reference: true },
    {
        pinned: ["SogV2SourceMetadata"],
        cpp: "SogV2SourceMetadata",
        reference: true,
    },
    { pinned: ["SogImageInfo"], cpp: "SogImageInfo", reference: true },
    { pinned: ["SogInterval"], cpp: "SogInterval", reference: true },
    { pinned: ["FrustumPlane"], cpp: "FrustumPlane", reference: true },
    {
        pinned: ["CandidatePlanOptions"],
        cpp: "CandidatePlanOptions",
        reference: false,
    },
    {
        pinned: ["StreamSelectionInput"],
        cpp: "StreamSelectionInput",
        reference: false,
        bases: ["CandidatePlanOptions"],
    },
    { pinned: ["StreamSelection"], cpp: "StreamSelection", reference: true },
    {
        pinned: ["StreamSelectionPlan"],
        cpp: "StreamSelectionPlan",
        reference: true,
    },
    { pinned: ["VisibleLeaf"], cpp: "VisibleLeaf", reference: true },
    {
        pinned: ["src/loader-splat-stream/splat-stream-selection.ts#Candidate"],
        cpp: "SelectionCandidate",
        reference: true,
    },
    {
        pinned: ["SplatSourceGpuResources"],
        cpp: "SplatSourceGpuResources",
        reference: true,
    },
    {
        pinned: ["SplatSourceCacheEntry"],
        cpp: "SplatSourceCacheEntry",
        reference: true,
    },
    { pinned: ["SplatSourceCache"], cpp: "SplatSourceCache", reference: true },
    {
        pinned: ["SplatStreamGpuLedger"],
        cpp: "SplatStreamGpuLedger",
        reference: true,
    },
];

/** The records the core's header declares, in emission order. */
export const SPLAT_STREAM_CORE_RECORDS = [
    "GaussianSplatStreamOptions",
    ...coreRecords.map((spec) => spec.pinned[0]!),
];

const REQUESTS = "src/loader-splat-stream/splat-stream-requests.ts";
const COLLISION = "src/collision/splat-voxel-collision.ts";

/** The pinned modules the transport adds to the core: requests and collision. */
export const SPLAT_STREAM_TRANSPORT_MODULES = [REQUESTS, COLLISION] as const;

/** The fetch error a transport's retries and preemption carry. */
const rejectWith: MemberSpec = {
    shape: fn([{ kind: "error" }], { kind: "void" }),
};

/** The transport's own records, beyond the core's, in emission order. */
const transportRecords: readonly RecordSpec[] = [
    {
        pinned: ["SplatSourceRequest"],
        cpp: "SplatSourceRequest",
        reference: true,
    },
    {
        pinned: ["PreparedSplatSource"],
        cpp: "PreparedSplatSource",
        reference: true,
    },
    {
        pinned: ["SplatStreamRequestDependencies"],
        cpp: "SplatStreamRequestDependencies",
        reference: false,
    },
    {
        pinned: ["SplatStreamRequestManager"],
        cpp: "SplatStreamRequestManager",
        reference: true,
        accessors: new Set([
            "cpuBytes",
            "fetchedBytes",
            "pendingRequests",
            "queuedFiles",
            "disposed",
        ]),
    },
    {
        pinned: ["RequestJob"],
        cpp: "SplatRequestJob",
        reference: true,
        members: new Map([["reject", rejectWith]]),
    },
    {
        pinned: ["Waiter"],
        cpp: "SplatRequestWaiter",
        reference: true,
        members: new Map([["reject", rejectWith]]),
    },
    {
        pinned: ["CpuWaiter"],
        cpp: "SplatCpuWaiter",
        reference: true,
        members: new Map([["reject", rejectWith]]),
    },
    { pinned: ["FetchedBody"], cpp: "SplatFetchedBody", reference: true },
    {
        pinned: ["SplatGpuBudgetPressureError"],
        cpp: "SplatGpuBudgetPressureError",
        reference: true,
    },
    {
        pinned: ["TransientHttpError"],
        cpp: "TransientHttpError",
        reference: true,
    },
    {
        pinned: ["PreparationPreemptedError"],
        cpp: "PreparationPreemptedError",
        reference: true,
    },
    {
        pinned: ["ExclusiveAdmissionRequired"],
        cpp: "ExclusiveAdmissionRequired",
        reference: true,
    },
    {
        pinned: ["SplatVoxelCollision"],
        cpp: "SplatVoxelCollision",
        reference: true,
    },
];

/** The records the transport's header declares beyond the core's, in emission order. */
export const SPLAT_STREAM_TRANSPORT_RECORDS = transportRecords.map(
    (spec) => spec.pinned[0]!,
);

/** The schema of the core and its transport, the options carrying the loader's `_runtime`. */
export function splatStreamTransportSchema(): RecordSchema {
    return libraryRecordSchema([
        optionsRecord,
        ...coreRecords,
        ...transportRecords,
    ]);
}
