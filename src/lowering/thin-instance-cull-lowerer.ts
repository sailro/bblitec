/**
 * The CPU half of `thin-instance-gpu-culling.ts`: the frustum planes and the
 * local bounding sphere its compute stage reads, translated from their own
 * bodies.
 */
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    lowerPinnedFunction,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";
import {
    absentBinding,
    type PinnedBinding,
    type PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";

const cullModule = "src/mesh/thin-instance-gpu-culling.ts";

/** `[minX, minY, minZ] = min`: one write per lane of a bound. */
const laneAssignment: PinnedNumericScope["statement"] = (
    node,
    lowerer,
    indent,
) => {
    if (
        !ts.isExpressionStatement(node) ||
        !ts.isBinaryExpression(node.expression) ||
        node.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isArrayLiteralExpression(node.expression.left) ||
        !ts.isIdentifier(node.expression.right)
    )
        return undefined;
    const lanes = lowerer.expression(node.expression.right);
    return node.expression.left.elements.map(
        (target, index) =>
            `${indent}${lowerer.expression(target)} = static_cast<double>(${lanes}[${index}]);`,
    );
};

/** `thin_instance_cull.hpp`, for the backend that culls thin instances. */
export function thinInstanceCullHeader(context: LoweringContext): string {
    const number = (pinned: string): PinnedFunctionParameter => ({
        pinned,
        cpp: pinned,
        kind: "number",
    });
    const out: PinnedFunctionParameter = {
        pinned: "out",
        cpp: "out",
        kind: "record",
        annotation: "Float32Array",
        cppType: "Lanes",
        mutableRecord: true,
        binding: { cpp: "out", type: "f32" },
    };
    const bound = (side: string): PinnedBinding => ({
        cpp: `mesh.${side}`,
        type: "f32",
    });
    const templateParameters = ["typename Lanes"];
    return pinnedHeader(
        [
            "<bblite/js_data.hpp>",
            "",
            "<array>",
            "<cmath>",
            "<cstddef>",
            "<limits>",
        ],
        `/** The box a cull bounds a mesh with. */
struct ThinCullBox {
    std::array<float, 3> minimum{}, maximum{};
};

${lowerPinnedFunction(
    context,
    cullModule,
    "writePlane",
    [out, ...["offset", "x", "y", "z", "w"].map(number)],
    {
        cppName: "write_thin_cull_plane",
        returns: "void",
        templateParameters,
    },
)}

${lowerPinnedFunction(
    context,
    cullModule,
    "writeFrustumPlanes",
    [out, { pinned: "m", cpp: "m", kind: "mat4Const", annotation: "Mat4" }],
    {
        cppName: "write_thin_cull_frustum_planes",
        returns: "void",
        templateParameters,
        calls: new Map([
            [
                "writePlane",
                (args) => `write_thin_cull_plane(${args.join(", ")})`,
            ],
        ]),
    },
)}

${lowerPinnedFunction(
    context,
    cullModule,
    "computeLocalSphere",
    [
        {
            pinned: "mesh",
            cpp: "mesh",
            kind: "record",
            annotation: "Mesh",
            cppType: "ThinCullBox",
            binding: { cpp: "mesh", type: "opaque" },
        },
        out,
    ],
    {
        cppName: "compute_thin_cull_local_sphere",
        returns: {
            type: "bool",
            value: (lowerer, expression) => lowerer.expression(expression!),
        },
        templateParameters,
        statement: laneAssignment,
        // A caller folds the positions into the box when the geometry is made.
        memberBindings: new Map([
            ["mesh._cpuPositions", absentBinding("undefined")],
            ["mesh.boundMin", bound("minimum")],
            ["mesh.boundMax", bound("maximum")],
        ]),
    },
)}
`,
    );
}
