import { assetPathCpp } from "./assets.js";
import { packBakedCsgMesh, type BakedCsgMesh } from "../pinned-csg.js";
import type { LoweringServices } from "./lowering-services.js";

/** A baked mesh's typed streams packaged as an asset, by its output path. */
export function bakedMeshAsset(
    registry: LoweringServices["assetRegistry"],
    mesh: BakedCsgMesh,
): string {
    const payload = Buffer.from(packBakedCsgMesh(mesh)).toString("base64");
    return registry.registerAsset(
        `data:application/x-bblite-mesh;base64,${payload}`,
        "binary",
    ).output;
}

/** The packaged streams (`bakedMeshAsset`) read back once, a struct of `positions`, `normals`, `uvs` and `indices`. */
export function bakedGeometryCpp(output: string): string {
    return `bbl::read_baked_mesh(bbl::pal::read_binary_file(${assetPathCpp(output)}))`;
}
