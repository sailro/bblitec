import type { LoweredLibrary } from "../lowering/library-runtime.js";
import type { EngineObjectKind } from "./data-types/handles.js";
import { MESH_LOD_LIBRARY } from "../lowering/mesh-lod-library.js";
import { SPLAT_STREAM_LIBRARY } from "../lowering/splat-stream-library.js";
import { pinnedRecordHandleKind } from "./data-types.js";
import type { Feature } from "./types.js";






/**
 * The lowered libraries a program calls, each with the feature its calls
 * reach and what a scene argument reaches (the library draws in the
 * scene's own pass).
 */
export const LOWERED_LIBRARIES: readonly {
    readonly library: LoweredLibrary;
    readonly feature: Feature;
    readonly sceneFeatures: readonly Feature[];
}[] = [
    {
        library: SPLAT_STREAM_LIBRARY,
        feature: "loader:splat-stream",
        sceneFeatures: ["renderer:scene", "renderer:geometry-output"],
    },
    {
        library: MESH_LOD_LIBRARY,
        feature: "loader:mesh-lod",
        sceneFeatures: ["renderer:scene"],
    },
];





/** The lowered library record a handle kind names, with its library. */
export function loweredRecordOfHandle(
    handle: string,
): { library: LoweredLibrary; record: string } | undefined {
    for (const { library } of LOWERED_LIBRARIES) {
        const record = library.records.find(
            (name) => pinnedRecordHandleKind(name) === handle,
        );
        if (record) return { library, record };
    }
    return undefined;
}

/**
 * `node.parent = mesh` or `= null` on a lowered library's scene node: the
 * node composes its world under the native mesh's
 * (`library::set_node_parent`), read when the node's world is; the
 * feature its mesh's world read reaches.
 */
export const LIBRARY_NODE_PARENT = {
    feature: "mesh:geometry-access",
    cpp: (
        node: string,
        parent: { readonly engine: string; readonly mesh: string } | null,
    ): string =>
        parent
            ? `bbl::library::set_node_parent(*${node}, bbl::StoredEngine(${parent.engine}), ${parent.mesh});`
            : `bbl::library::clear_node_parent(*${node});`,
} as const;

/** Whether a handle kind holds a lowered library's scene node. */
export function isLibraryNodeHandle(handle: EngineObjectKind): boolean {
    const held = loweredRecordOfHandle(handle);
    return held !== undefined && held.record === held.library.node;
}
