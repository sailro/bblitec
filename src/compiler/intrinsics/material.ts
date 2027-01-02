import { float32Literal } from "../../cpp-literals.js";
import { type ObjectFacts } from "../types.js";
import type { CompileAsset } from "../types.js";
import type { ReachedGridMaterial } from "../grid-material.js";

/**
 * A grid material's typed uniforms, each the value the factory computed
 * and the material normalized to float32, written at its offset.
 */
export function gridUniformWritesCpp(
    engine: string,
    material: string,
    grid: ReachedGridMaterial,
): string[] {
    return grid.uniforms.map(
        (uniform) =>
            `bbl::set_shader_uniform_value(${engine}, ${material}, ` +
            `${uniform.offset}u, ${uniform.values.map(float32Literal).join(", ")})`,
    );
}

/**
 * The container whose materials a setter on a loaded PBR material stamps:
 * a material read off a loaded mesh has no scene-side record, its arm is
 * composed from the document, so the fact is the container's, and
 * `assetWholeMeshList` is the proof that the walk reaching this material
 * reaches every one of them.
 */
export function walkedPbrContainer(
    material: Pick<ObjectFacts, "assetPbrMaterial" | "assetWholeMeshList">,
): CompileAsset | undefined {
    return material.assetPbrMaterial
        ? material.assetWholeMeshList?.asset
        : undefined;
}
