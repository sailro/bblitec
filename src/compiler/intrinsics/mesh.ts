import type { LoweringServices } from "../lowering-services.js";

import { type Value } from "../types.js";

/** An `{x, y, z}` record over a native vector's members. */
export function vec3Record(cpp: string): Value {
    return {
        kind: "record",
        cpp: "",
        recordProperties: {
            x: { kind: "number", cpp: `${cpp}.x` },
            y: { kind: "number", cpp: `${cpp}.y` },
            z: { kind: "number", cpp: `${cpp}.z` },
        },
    };
}

export const HIERARCHY_POOL_ROOT_REFUSAL =
    "createHierarchyInstancePool currently lowers a cloned imported glTF root hierarchy.";

/**
 * What an `enableThinInstanceGpuCulling` call on `mesh` reaches, `enabled`
 * the flag generation knows (undefined for one the run decides); whether
 * the call spells anything.
 *
 * The pin reads `mesh.thinInstances` and throws without one, so a mesh
 * generation resolved and never bound a pool on fails at its own line --
 * the same failure, at the same call. A mesh arriving as a runtime handle
 * keeps the emitted call's own.
 *
 * A known `false` where nothing reached so far on this mesh could have set
 * `_gpuCullingEnabled` (it starts false) is the pinned body's own
 * idempotent return: there is no culler to omit and no flag to move.
 * Reaching the feature anyway would emit the runtime helper AND record the
 * omitted-culler adaptation against a scene that never asked for the
 * culler, a fidelity entry naming a divergence that does not exist.
 */
export function reachThinInstanceGpuCulling(
    sceneManifest: Pick<
        LoweringServices["sceneManifest"],
        | "meshHasThinInstancePool"
        | "meshMayHaveThinInstanceGpuCulling"
        | "recordThinInstanceGpuCulling"
    >,
    mesh: Value,
    enabled: boolean | undefined,
    reach: (feature: "mesh:thin-instance-gpu-culling") => void,
    fail: (message: string) => never,
): boolean {
    if (!sceneManifest.meshHasThinInstancePool(mesh))
        fail(
            "enableThinInstanceGpuCulling requires a " +
                "thin-instance pool this mesh never establishes; " +
                "bind one with setThinInstances or " +
                "addThinInstance first.",
        );
    if (
        enabled === false &&
        !sceneManifest.meshMayHaveThinInstanceGpuCulling(mesh)
    )
        return false;
    reach("mesh:thin-instance-gpu-culling");
    sceneManifest.recordThinInstanceGpuCulling(
        mesh.sceneMeshIndex ?? mesh.sceneMeshProfileIndex,
    );
    return true;
}
