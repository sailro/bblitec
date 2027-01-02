import type { LoweringContext } from "./context.js";
import { assertDrawRangesUnreached } from "./mesh-draw-range.js";
import { PINNED_CONTRACT_DIGESTS } from "./pinned-contract-digests.js";

/**
 * The pinned recovery lifecycle native resource ownership stands for. The
 * coordinator's registration, arming, continuations and forced loss are
 * lowered (`device-recovery-lowerer.ts`); its defaults are
 * `DeviceRecoveryState`'s. The backends tear down and rebuild synchronously
 * over retained owners, drain queued work and release outgoing leases before
 * they build replacements, replay the generated uploads, and publish
 * replacement identities only after a completed frame.
 */
export function assertDeviceRecoveryContracts(context: LoweringContext): void {
    context.assertPinnedFunctionDigests(
        PINNED_CONTRACT_DIGESTS.deviceRecovery,
        "native recovery contract",
    );
    // The replacement device's event hook exists only once onEngineGpuError
    // or onEngineDeviceLost subscribed, which no lowered program reaches.
    context.assertWrittenOnlyBy(
        "_attachGpuEvents",
        "src/engine/engine-gpu-events.ts",
        "eventsFor",
    );
    // The draw-range arm restores what only setMeshDrawRange selects, which no
    // program reaches; the native rebuild is the ordinary arm after it.
    assertDrawRangesUnreached(context);
    // Native scene and texture owners retain upload inputs directly, so
    // enabling recovery adds no second capture cache. External-image and
    // dynamic-texture capture stay unreachable while their factories have no
    // compiler route. Background rebuild thunks (`c`) stamp only under mesh
    // capture, which the scene strategy, the one native recovery, retains.
    const capture = context.sourceFile(
        "src/engine/device-lost-recovery-capture.ts",
    );
    context.assertExpressionShape(
        context.variableInitializer(capture, "TEXTURE_PRUNE_FLOOR"),
        "64",
        "capture pruning floor",
    );
    context.assertExpressionShape(
        context.variableInitializer(capture, "_sourceOwners"),
        "null",
        "capture source ownership default",
    );
}
