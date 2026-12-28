import ts from "typescript";
import { floatLiteral } from "../../cpp-literals.js";
import { pinnedRootFlip } from "./shared.js";

/**
 * `gltf_rooted_world`, the pin's `GLTF_ROOT` left multiply.
 *
 * `computeNodeWorldMatrix` parents every hierarchy root on that diagonal,
 * so a node world the port composes from the root down (an animated
 * node's live chain) takes it on the left, through the pinned multiply,
 * exactly as the pin's own world does. A right-handed build's root is the
 * identity, which leaves the world as it is.
 */
export function lowerRootedWorldCpp(file: ts.SourceFile): string {
    const flip = pinnedRootFlip(file);
    if (!flip)
        return [
            "Matrix gltf_rooted_world(const Matrix& world) {",
            "    return world;",
            "}",
        ].join("\n");
    const { lane, sign } = flip;
    const lanes = Array.from({ length: 16 }, (_, index) =>
        floatLiteral(index === lane * 5 ? sign : index % 5 === 0 ? 1 : 0),
    );
    return [
        "const Matrix gltf_rh_to_lh_root{",
        `    ${lanes.join(", ")}};`,
        "",
        "Matrix gltf_rooted_world(const Matrix& world) {",
        "    return upstream::matrix_product(gltf_rh_to_lh_root, world);",
        "}",
    ].join("\n");
}
