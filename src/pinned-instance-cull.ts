/**
 * The thin-instance cull kernels (`mesh/thin-instance-gpu-culling.ts`), as
 * the pin's own module composes them: one for instances without colour
 * records, one for instances with them. The cull pass runs them as they are,
 * and an instance stage is composed with the one its program needs.
 */
import { importPinnedModuleWithExports } from "./pinned-shader-composer.js";

export interface PinnedThinInstanceCullShaders {
    readonly noColor: string;
    readonly color: string;
}

export async function composeThinInstanceCullShaders(): Promise<PinnedThinInstanceCullShaders> {
    const mod = await importPinnedModuleWithExports<{
        CULL_WGSL_NO_COLOR: string;
        CULL_WGSL_COLOR: string;
    }>("mesh/thin-instance-gpu-culling.js", [
        "CULL_WGSL_NO_COLOR",
        "CULL_WGSL_COLOR",
    ]);
    return {
        noColor: mod.CULL_WGSL_NO_COLOR,
        color: mod.CULL_WGSL_COLOR,
    };
}
