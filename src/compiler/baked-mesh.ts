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

/** Package the pin's typed streams and load them once for this mesh construction. */
export function compileBakedMesh(
    context: Pick<
        LoweringServices,
        "assetRegistry" | "allocateTemporaryCppName" | "emit"
    >,
    mesh: BakedCsgMesh,
): { positions: string; normals: string; uvs: string; indices: string } {
    const cpp = context.allocateTemporaryCppName("baked_geometry");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: cpp,
        initializer: bakedGeometryCpp(
            bakedMeshAsset(context.assetRegistry, mesh),
        ),
    });
    return {
        positions: `${cpp}.positions`,
        normals: `${cpp}.normals`,
        uvs: `${cpp}.uvs`,
        indices: `${cpp}.indices`,
    };
}
