import ts from "typescript";
import type { LoweringContext } from "../context.js";
import {
    lowerPinnedFunction,
    lowerTupleComponents,
    type PinnedFunctionParameter,
} from "../pinned-function-lowerer.js";
import type { PinnedNumericLowerer } from "../pinned-numeric-lowerer.js";
import { pinnedQuaternionMath } from "../pinned-euler-proxy.js";
import { lowerGltfFactorBake } from "./factor-bake.js";

const handedness = "src/export-gltf/export-handedness.ts";
const quaternion = "std::array<double, 4>";

/** The pinned quaternion leaves another leaf calls, by their native names. */
const quaternionCalls = new Map(
    (
        [
            ["canonicalizeQuat", "canonicalize_quat"],
            ["normalizeQuat", "normalize_quat"],
        ] as const
    ).map(([pinned, cpp]) => [
        pinned,
        (args: readonly string[]) => `${cpp}(${args.join(", ")})`,
    ]),
);

const numbers = (names: readonly string[]): PinnedFunctionParameter[] =>
    names.map((name) => ({ pinned: name, cpp: name, kind: "number" }));

const numberArray = (name: string, size: string): PinnedFunctionParameter => ({
    pinned: name,
    cpp: name,
    kind: "numberArray",
    cppType: `std::array<double, ${size}>`,
    binding: { cpp: name, type: "f64-buffer" },
});

/** The pinned per-attribute vertex copies: mirrored, or with their unit length repaired. */
function vertexCopies(context: LoweringContext): string[] {
    const modulePath = "src/export-gltf/export-geometry.ts";
    const copy = (
        symbol: string,
        cppName: string,
        initializer: string,
        declaration: string,
        extra: {
            readonly parameters?: readonly PinnedFunctionParameter[];
            readonly result?: string;
            readonly skip?: string;
        } = {},
    ): string =>
        lowerPinnedFunction(
            context,
            modulePath,
            symbol,
            [
                {
                    pinned: "src",
                    cpp: "src",
                    kind: "f32Buffer",
                    cppType: "std::vector<float>",
                },
                { pinned: "components", cpp: "components", kind: "number" },
                ...(extra.parameters ?? []),
            ],
            {
                cppName,
                calls: new Map(),
                localStorage: [
                    {
                        pinned: "out",
                        initializer,
                        binding: { cpp: "out", type: "f32" },
                        declaration: `std::vector<float> out = ${declaration};`,
                    },
                ],
                // The copy exists from the start.
                statement: (statement) =>
                    extra.skip &&
                    ts.isExpressionStatement(statement) &&
                    context.expressionMatchesShape(
                        statement.expression,
                        extra.skip,
                    )
                        ? []
                        : undefined,
                returns: {
                    type: "std::vector<float>",
                    value: (_, expression) => {
                        context.assertExpressionShape(
                            expression!,
                            extra.result ?? "out",
                            "Vertex copy result",
                        );
                        return "out";
                    },
                },
            },
        );
    return [
        copy("mirrorX", "mirror_x", "src.slice()", "src"),
        copy(
            "mirrorDirection",
            "mirror_direction",
            "mirrorX(src, components)",
            "mirror_x(src, components)",
        ),
        copy(
            "mirrorTangent",
            "mirror_tangent",
            "mirrorDirection(src, components)",
            "mirror_direction(src, components)",
        ),
        copy("repairUnitLength", "repair_unit_length", "null", "src", {
            parameters: [
                {
                    pinned: "unit",
                    cpp: "unit",
                    kind: "number",
                    pinnedDefault: true,
                },
            ],
            result: "out ?? src",
            skip: "out ??= src.slice()",
        }),
    ];
}

/**
 * The exporter's scalar and quaternion leaves
 * (`src/export-gltf/export-handedness.ts`, the Standard roughness
 * approximation and the colour curves), lowered from their declarations.
 */
export function lowerExportLeaves(context: LoweringContext): string {
    /** A returned tuple: a literal, another leaf's call, or a choice of them. */
    const tuple =
        (arity: number) =>
        (
            lowerer: PinnedNumericLowerer,
            expression: ts.Expression | undefined,
        ): string => {
            const value = expression && context.unwrapExpression(expression);
            if (value && ts.isConditionalExpression(value))
                return `${lowerer.truthTest(value.condition)} ? ${tuple(arity)(lowerer, value.whenTrue)} : ${tuple(arity)(lowerer, value.whenFalse)}`;
            if (value && ts.isCallExpression(value))
                return lowerer.expression(value);
            return `std::array<double, ${arity}>{${lowerTupleComponents(
                context,
                lowerer,
                value,
                { arity, at: value ?? context.sourceFile(handedness) },
            ).join(", ")}}`;
        };
    const quaternionLeaf = (
        symbol: string,
        cppName: string,
        parameters: readonly PinnedFunctionParameter[],
    ): string =>
        lowerPinnedFunction(context, handedness, symbol, parameters, {
            cppName,
            calls: quaternionCalls,
            returns: { type: quaternion, value: tuple(4) },
        });
    const scalarLeaf = (
        modulePath: string,
        symbol: string,
        cppName: string,
        parameter: string,
    ): string =>
        lowerPinnedFunction(context, modulePath, symbol, numbers([parameter]), {
            cppName,
            calls: new Map(),
            returns: "double",
        });
    const xyzw = numbers(["x", "y", "z", "w"]);
    return [
        lowerPinnedFunction(
            context,
            handedness,
            "nearlyEqual",
            [
                numberArray("a", "N"),
                numberArray("b", "N"),
                {
                    pinned: "epsilon",
                    cpp: "epsilon",
                    kind: "number",
                    pinnedDefault: true,
                },
            ],
            {
                cppName: "nearly_equal",
                templateParameters: ["std::size_t N"],
                calls: new Map(),
                returns: {
                    type: "bool",
                    value: (lowerer, expression) =>
                        lowerer.expression(expression!),
                },
            },
        ),
        quaternionLeaf("canonicalizeQuat", "canonicalize_quat", xyzw),
        quaternionLeaf("convertRotation", "convert_rotation", xyzw),
        quaternionLeaf("normalizeQuat", "normalize_quat", [
            ...xyzw,
            {
                pinned: "tolerance",
                cpp: "tolerance",
                kind: "number",
                pinnedDefault: true,
            },
        ]),
        quaternionLeaf("rotate180Y", "rotate_180_y", xyzw),
        quaternionLeaf("multiplyQuat", "multiply_quat", [
            numberArray("a", "4"),
            numberArray("b", "4"),
        ]),
        quaternionLeaf(
            "rotationToDirection",
            "rotation_to_direction",
            numbers(["dx", "dy", "dz"]),
        ),
        lowerPinnedFunction(
            context,
            handedness,
            "isIdentityRotation",
            [
                numberArray("q", "4"),
                {
                    pinned: "epsilon",
                    cpp: "epsilon",
                    kind: "number",
                    pinnedDefault: true,
                },
            ],
            {
                cppName: "is_identity_rotation",
                calls: new Map(),
                expression: (node, lowerer) => {
                    if (
                        !ts.isCallExpression(node) ||
                        node.expression.getText() !== "nearlyEqual"
                    )
                        return undefined;
                    const [value, identity, epsilon] = node.arguments;
                    return `nearly_equal(${lowerer.expression(value!)}, ${tuple(4)(lowerer, identity)}, ${lowerer.expression(epsilon!)})`;
                },
                returns: {
                    type: "bool",
                    value: (lowerer, expression) =>
                        lowerer.expression(expression!),
                },
            },
        ),
        lowerPinnedFunction(
            context,
            handedness,
            "convertMatrix",
            [numberArray("m", "16")],
            {
                cppName: "convert_matrix",
                calls: new Map(),
                localStorage: [
                    {
                        pinned: "out",
                        initializer: "new Array<number>(16)",
                        binding: { cpp: "out", type: "f64-buffer" },
                        declaration: "std::array<double, 16> out{};",
                    },
                ],
                returns: {
                    type: "std::array<double, 16>",
                    value: (_, expression) => {
                        context.assertExpressionShape(
                            expression!,
                            "out",
                            "Converted matrix result",
                        );
                        return "out";
                    },
                },
            },
        ),
        lowerPinnedFunction(
            context,
            handedness,
            "needsWindingFlip",
            [
                {
                    pinned: "authoredSign",
                    cpp: "authored_sign",
                    kind: "number",
                    annotation: "number | undefined",
                },
                { pinned: "convert", cpp: "convert", kind: "boolean" },
            ],
            {
                cppName: "needs_winding_flip",
                calls: new Map(),
                // A record always holds its sign: 1 where the pin sets none.
                expression: (node) =>
                    ts.isBinaryExpression(node) &&
                    context.expressionMatchesShape(node, "authoredSign ?? 1")
                        ? "authored_sign"
                        : undefined,
                returns: {
                    type: "bool",
                    value: (lowerer, expression) =>
                        lowerer.expression(expression!),
                },
            },
        ),
        ...vertexCopies(context),
        scalarLeaf(
            "src/export-gltf/export-material-standard.ts",
            "specularPowerToRoughness",
            "specular_power_to_roughness",
            "power",
        ),
        scalarLeaf(
            "src/export-gltf/export-images.ts",
            "gammaToLinear",
            "gamma_to_linear",
            "c",
        ),
        scalarLeaf(
            "src/math/color.ts",
            "srgbByteToLinear",
            "srgb_byte_to_linear",
            "b",
        ),
        lowerGltfFactorBake(context.sourceFile("src/math/color.ts")),
        pinnedQuaternionMath(context, false),
    ].join("\n\n");
}
