import type { LoweringContext } from "./context.js";
import {
    lowerMat4ComposeWriterCpp,
    lowerPinnedFunction,
} from "./pinned-function-lowerer.js";

/**
 * The pin's TRS composition at the JavaScript-number width it runs at:
 * `composeMat4IntoBuffer` and `composeTrsLocalMatrixIntoBuffer` over it.
 */
export function pinnedTrsComposition(context: LoweringContext): string {
    const compose = lowerMat4ComposeWriterCpp(context, {
        cppName: "compose_mat4_into_buffer",
        inline: true,
        kind: "mat4F64",
        offset: "index",
    });
    const local = lowerPinnedFunction(
        context,
        "src/scene/world-matrix-state.ts",
        "composeTrsLocalMatrixIntoBuffer",
        [
            { pinned: "local", cpp: "local", kind: "mat4F64" },
            { pinned: "position", cpp: "position", kind: "vec3" },
            {
                pinned: "rotation",
                cpp: "rotation",
                kind: "record",
                annotation: "Quat",
                cppType: "Vec4d",
            },
            { pinned: "scaling", cpp: "scaling", kind: "vec3" },
        ],
        {
            cppName: "compose_trs_local_matrix_into_buffer",
            returns: "void",
            inline: true,
            memberBindings: new Map(
                ["x", "y", "z", "w"].map((axis) => [
                    `rotation.${axis}`,
                    { cpp: `rotation.${axis}`, type: "scalar" as const },
                ]),
            ),
            methods: new Map([
                [
                    "fill",
                    (receiver, args) => `${receiver}.fill(${args.join(", ")})`,
                ],
            ]),
            calls: new Map([
                [
                    "composeMat4IntoBuffer",
                    (args) => `compose_mat4_into_buffer(${args.join(", ")})`,
                ],
            ]),
        },
    );
    return `${compose}

${local}`;
}
