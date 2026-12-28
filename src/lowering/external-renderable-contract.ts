import type { LoweringContext } from "./context.js";
import { PINNED_CONTRACT_DIGESTS } from "./pinned-contract-digests.js";

/**
 * The render-task protocol `pal_external_renderables.hpp`
 * transcribes for a scene pass's external renderables: binding generations
 * and their update batches (`_buildBindings`, `collectBatches`,
 * `releaseBatches`), the pre-pass update (`prepareRenderTaskPass`) and the
 * transparent draw (`executePassBody`, `drawList`). A pinned change to any
 * of them refuses generation until the native seam is re-read. The
 * transparent comparator and sort distance are lowered
 * (`transparent-order-lowerer.ts`), not restated.
 */
export function assertExternalRenderableContracts(
    context: LoweringContext,
): void {
    context.assertPinnedFunctionDigests(
        PINNED_CONTRACT_DIGESTS.externalRenderables,
        "external-renderable contract",
    );
}
