import { lowerPhysicsThinAdvanced } from "./physics-thin-advanced-lowerer.js";
import type { PinnedCallSpelling } from "./pinned-numeric-lowerer.js";
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { lowerPinnedFunction } from "./pinned-function-lowerer.js";
import {
    absentBinding,
    collectionBinding,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import { recordAt } from "../compiler/record-access.js";
import { sameSource } from "../compiler/syntax.js";
import { pinnedErrorCodeOf, pinnedErrorMessage } from "./pinned-error.js";

const modulePath = "src/physics/havok-thin-instances.ts";
const basisCofactorModule = "src/math/basis-cofactor.ts";
const conditionedBasisModule = "src/math/conditioned-basis.ts";
const mat4Determinant3Module = "src/math/mat4-determinant3.ts";
const rigidPoseModule = "src/physics/rigid-pose.ts";
const nativePoseModule = "src/physics/havok-native-pose.ts";
const thinTeleportModule = "src/physics/havok-thin-teleport.ts";
const thinTeleportDisabledModule =
    "src/physics/havok-thin-teleport-disabled.ts";
const thinCreationErrorModule = "src/physics/havok-thin-creation-error.ts";
const bodyStateModule = "src/physics/havok-body-state.ts";

/** Thin matrices and Havok handles use native storage; the pinned bodies own the arithmetic and loops. */
export function lowerPhysicsThinInstances(
    context: LoweringContext,
    floatingOrigin: boolean,
) {
    const binding = (
        cpp: string,
        type: PinnedBinding["type"] = "opaque",
    ): PinnedBinding => ({ cpp, type });
    const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });

    // Verify helper modules that adapt storage / diagnostics.
    const usesF32 = context.functionDeclaration(
        conditionedBasisModule,
        "usesFloat32Basis",
    ).declaration;
    context.assertStatementShapes(
        usesF32,
        usesF32.body!.statements,
        "return source.BYTES_PER_ELEMENT === 4 || other?.BYTES_PER_ELEMENT === 4;",
        "Thin float32 basis predicate",
    );
    const bodyState = context.functionDeclaration(
        bodyStateModule,
        "createHavokBodyState",
    ).declaration;
    context.assertStatementShapes(
        bodyState,
        bodyState.body!.statements,
        `return {
            _hkBody: handle,
            _shape: null,
            _preStep: false,
            _prestepType: PhysicsPrestepType.TELEPORT,
            _world: world,
            node,
            motionType,
        };`,
        "Thin body state fields",
    );
    const disabledDecl = context.functionDeclaration(
        thinTeleportDisabledModule,
        "throwThinTeleportDisabled",
    ).declaration;
    if (disabledDecl.body!.statements.length !== 1) {
        context.contractError(
            disabledDecl,
            "Expected throwThinTeleportDisabled to contain a single throw.",
        );
    }
    const creationErrDecl = context.functionDeclaration(
        thinCreationErrorModule,
        "throwThinCreationError",
    ).declaration;
    if (creationErrDecl.body!.statements.length !== 1) {
        context.contractError(
            creationErrDecl,
            "Expected throwThinCreationError to contain a single throw.",
        );
    }

    const calls = new Map<string, PinnedCallSpelling>([
        [
            "Math.fround",
            (args) => `static_cast<double>(static_cast<float>(${args[0]}))`,
        ],
        ["basisCofactor", (args) => `thin_basis_cofactor(${args.join(", ")})`],
        [
            "basisPowerOfTwoScale",
            (args) => `thin_basis_power_of_two_scale(${args.join(", ")})`,
        ],
        [
            "tryInvertConditionedBasis",
            (args) => `thin_try_invert_conditioned_basis(${args.join(", ")})`,
        ],
        [
            "mat4Determinant3",
            (args) => `thin_mat4_determinant3(${args.join(", ")})`,
        ],
        [
            "rigidColumnLength",
            (args) => `thin_rigid_column_length(${args.join(", ")})`,
        ],
        [
            "writePolarQuaternion",
            (args) => `thin_write_polar_quaternion(${args.join(", ")})`,
        ],
        [
            "writeRigidRotation",
            (args) => `thin_write_rigid_rotation(${args.join(", ")})`,
        ],
        ["isFiniteFloat32", (args) => `thin_is_finite_f32(${args.join(", ")})`],
        ["isUnitQuaternion", (args) => `thin_is_unit_quat(${args.join(", ")})`],
        [
            "multiplyMat4IntoBuffer",
            (args) => `thin_multiply_f64(${args.join(", ")})`,
        ],
        [
            "composeMat4IntoBuffer",
            (args) => `thin_compose_matrix_f64(${args.join(", ")})`,
        ],
    ]);

    const basisCofactor = lowerPinnedFunction(
        context,
        basisCofactorModule,
        "basisCofactor",
        [
            {
                pinned: "m",
                cpp: "m",
                kind: "record",
                annotation: "ArrayLike<number>",
                cppType: "Basis",
            },
            { pinned: "column", cpp: "column", kind: "number" },
            { pinned: "row", cpp: "row", kind: "number" },
        ],
        {
            cppName: "thin_basis_cofactor",
            templateParameters: ["typename Basis"],
            memberBindings: new Map<string, PinnedBinding>([
                [
                    "m",
                    {
                        cpp: "m",
                        type: "f64-buffer",
                        indexedRead: (owner, idx) =>
                            `static_cast<double>(${owner}[static_cast<std::size_t>(${idx})])`,
                    },
                ],
            ]),
            returns: {
                type: "double",
                value: (numeric, expr) => numeric.expression(expr!),
            },
        },
    );

    const powerOfTwoScale = lowerPinnedFunction(
        context,
        conditionedBasisModule,
        "basisPowerOfTwoScale",
        [{ pinned: "largest", cpp: "largest", kind: "number" }],
        {
            cppName: "thin_basis_power_of_two_scale",
            returns: {
                type: "double",
                value: (numeric, expr) => numeric.expression(expr!),
            },
        },
    );

    const tryInvertBasis = lowerPinnedFunction(
        context,
        conditionedBasisModule,
        "tryInvertConditionedBasis",
        [
            {
                pinned: "source",
                cpp: "source",
                kind: "record",
                annotation: "ArrayLike<number>",
                cppType: "std::array<float, 16>",
            },
            {
                pinned: "inverse",
                cpp: "inverse",
                kind: "mat4F64",
                annotation: "Float64Array",
                cppType: "std::vector<double>",
                mutableRecord: true,
            },
            {
                pinned: "float32",
                cpp: "float32",
                kind: "boolean",
            },
        ],
        {
            cppName: "thin_try_invert_conditioned_basis",
            calls,
            localStorage: [
                {
                    pinned: "basis",
                    initializer:
                        "(conditionedScratch ??= new Float64Array(12))",
                    binding: {
                        cpp: "basis",
                        type: "f64-buffer",
                        mutable: true,
                    },
                    declaration: "std::array<double, 12> basis{};",
                },
            ],
            memberBindings: new Map<string, PinnedBinding>([
                [
                    "source",
                    {
                        cpp: "source",
                        type: "f32",
                    },
                ],
                [
                    "Number.EPSILON",
                    scalar("std::numeric_limits<double>::epsilon()"),
                ],
            ]),
            returns: {
                type: "bool",
                value: (numeric, expr) => numeric.expression(expr!),
            },
        },
    );

    const det3 = lowerPinnedFunction(
        context,
        mat4Determinant3Module,
        "mat4Determinant3",
        [
            {
                pinned: "m",
                cpp: "m",
                kind: "record",
                annotation: "ArrayLike<number>",
                cppType: "Mat",
            },
        ],
        {
            cppName: "thin_mat4_determinant3",
            templateParameters: ["typename Mat"],
            memberBindings: new Map<string, PinnedBinding>([
                [
                    "m",
                    {
                        cpp: "m",
                        type: "f64-buffer",
                        indexedRead: (owner, idx) =>
                            `js::number_at(${owner}, ${idx})`,
                    },
                ],
            ]),
            returns: {
                type: "double",
                value: (numeric, expr) => numeric.expression(expr!),
            },
        },
    );

    const colLength = lowerPinnedFunction(
        context,
        rigidPoseModule,
        "rigidColumnLength",
        [
            { pinned: "x", cpp: "x", kind: "number" },
            { pinned: "y", cpp: "y", kind: "number" },
            { pinned: "z", cpp: "z", kind: "number" },
        ],
        {
            cppName: "thin_rigid_column_length",
            memberBindings: new Map<string, PinnedBinding>([
                ["Infinity", scalar("std::numeric_limits<double>::infinity()")],
                [
                    "Number.MAX_VALUE",
                    scalar("std::numeric_limits<double>::max()"),
                ],
            ]),
            returns: {
                type: "double",
                value: (numeric, expr) => numeric.expression(expr!),
            },
        },
    );

    const zeroOutStatement = (
        statement: ts.Statement,
        _numeric: unknown,
        indent: string,
    ): readonly string[] | undefined =>
        ts.isExpressionStatement(statement) &&
        context.expressionMatchesShape(
            statement.expression,
            "out.x = out.y = out.z = 0",
        )
            ? [`${indent}out[0] = 0.0; out[1] = 0.0; out[2] = 0.0;`]
            : undefined;

    const polarQuat = lowerPinnedFunction(
        context,
        rigidPoseModule,
        "writePolarQuaternion",
        [
            {
                pinned: "q",
                cpp: "q",
                kind: "record",
                annotation: "Float64Array",
                cppType: "std::array<double, 18>",
            },
            {
                pinned: "out",
                cpp: "out",
                kind: "record",
                annotation: "Quat",
                cppType: "std::array<double, 4>",
                mutableRecord: true,
            },
        ],
        {
            cppName: "thin_write_polar_quaternion",
            statement: zeroOutStatement,
            memberBindings: new Map<string, PinnedBinding>([
                ["q", { cpp: "q", type: "f64-buffer" }],
                ["Infinity", scalar("std::numeric_limits<double>::infinity()")],
                ...["x", "y", "z", "w"].map(
                    (axis, i): [string, PinnedBinding] => [
                        `out.${axis}`,
                        { cpp: `out[${i}]`, type: "scalar", mutable: true },
                    ],
                ),
            ]),
            returns: "void",
        },
    );

    const writeRigidDecl = context.functionDeclaration(
        rigidPoseModule,
        "writeRigidRotation",
    );
    context.assertParameterNames(
        writeRigidDecl.declaration,
        ["source", "offset", "out", "scales?", "scaleOffset=", "float32="],
        "writeRigidRotation parameters",
    );
    const scaleOffsetDefault =
        writeRigidDecl.declaration.parameters[4]?.initializer;
    const float32Default =
        writeRigidDecl.declaration.parameters[5]?.initializer;
    if (!scaleOffsetDefault || !float32Default) {
        context.contractError(
            writeRigidDecl.declaration,
            "Expected writeRigidRotation defaults for scaleOffset and float32.",
        );
    }
    context.assertExpressionShape(
        scaleOffsetDefault,
        "0",
        "writeRigidRotation scaleOffset default",
    );
    context.assertExpressionShape(
        float32Default,
        "usesFloat32Basis(source)",
        "writeRigidRotation float32 default",
    );
    const writeRigidBody = lowerPinnedBody(
        writeRigidDecl.file,
        writeRigidDecl.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                [
                    "source",
                    {
                        cpp: "source",
                        type: "f64-buffer",
                        indexedRead: (owner, idx) =>
                            `js::number_at(${owner}, ${idx})`,
                    },
                ],
                ["offset", scalar("offset")],
                ["out", binding("out")],
                [
                    "scales",
                    {
                        cpp: "(*scales)",
                        type: "f64-buffer",
                        mutable: true,
                        absentCpp: "scales == nullptr",
                    },
                ],
                ["scaleOffset", scalar("scale_offset")],
                ["float32", { cpp: "float32", type: "bool" }],
                [
                    "Number.EPSILON",
                    scalar("std::numeric_limits<double>::epsilon()"),
                ],
                ["Infinity", scalar("std::numeric_limits<double>::infinity()")],
                ...["x", "y", "z", "w"].map(
                    (axis, i): [string, PinnedBinding] => [
                        `out.${axis}`,
                        { cpp: `out[${i}]`, type: "scalar", mutable: true },
                    ],
                ),
            ]),
            calls,
            statement: (statement, numeric, indent) => {
                if (
                    ts.isVariableStatement(statement) &&
                    statement.declarationList.declarations.length === 1
                ) {
                    const local = statement.declarationList.declarations[0]!;
                    if (
                        ts.isIdentifier(local.name) &&
                        local.name.text === "q" &&
                        local.initializer &&
                        context.expressionMatchesShape(
                            local.initializer,
                            "(polarScratch ??= new Float64Array(18))",
                        )
                    ) {
                        numeric.bindLocal(local.name, {
                            cpp: "q",
                            type: "f64-buffer",
                            mutable: true,
                        });
                        return [`${indent}std::array<double, 18> q{};`];
                    }
                }
                return zeroOutStatement(statement, numeric, indent);
            },
            expression: (expr) => {
                if (
                    ts.isCallExpression(expr) &&
                    sameSource(expr.expression, "mat4Determinant3") &&
                    expr.arguments.length === 1 &&
                    context.expressionMatchesShape(
                        expr.arguments[0]!,
                        "offset ? q : source",
                    )
                ) {
                    return "((offset != 0.0) ? thin_mat4_determinant3(q) : thin_mat4_determinant3(source))";
                }
                return undefined;
            },
            returnValue: (expr, numeric) => numeric.expression(expr!),
        },
    );
    const writeRigid = `// ${context.provenance(rigidPoseModule, "writeRigidRotation")}
template <typename Source>
bool thin_write_rigid_rotation(const Source& source, double offset, std::array<double, 4>& out, std::vector<double>* scales, double scale_offset, bool float32) {
${writeRigidBody}
}`;

    const finiteF32 = lowerPinnedFunction(
        context,
        nativePoseModule,
        "isFiniteFloat32",
        [{ pinned: "value", cpp: "value", kind: "number" }],
        {
            cppName: "thin_is_finite_f32",
            calls,
            returns: {
                type: "bool",
                value: (numeric, expr) => numeric.expression(expr!),
            },
        },
    );

    const unitQuatDecl = context.functionDeclaration(
        nativePoseModule,
        "isUnitQuaternion",
    );
    const unitQuatBody = lowerPinnedBody(
        unitQuatDecl.file,
        unitQuatDecl.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["q", { cpp: "q", type: "f64-buffer" }],
            ]),
            calls,
            statement(statement, numeric, indent) {
                if (
                    ts.isVariableStatement(statement) &&
                    statement.declarationList.declarations.length === 1
                ) {
                    const local = statement.declarationList.declarations[0]!;
                    if (
                        ts.isArrayBindingPattern(local.name) &&
                        local.name.elements.length === 4 &&
                        local.initializer
                    ) {
                        const lines: string[] = [];
                        local.name.elements.forEach((el, idx) => {
                            if (
                                ts.isBindingElement(el) &&
                                ts.isIdentifier(el.name)
                            ) {
                                numeric.bindLocal(
                                    el.name,
                                    scalar(el.name.text),
                                );
                                lines.push(
                                    `${indent}const double ${el.name.text} = q[${idx}];`,
                                );
                            }
                        });
                        return lines;
                    }
                }
                return undefined;
            },
            returnValue: (expr, numeric) => numeric.expression(expr!),
        },
    );
    const unitQuat = `// ${context.provenance(nativePoseModule, "isUnitQuaternion")}
bool thin_is_unit_quat(const std::array<double, 4>& q) {
${unitQuatBody}
}`;

    const numericNames = [
        "off",
        "tx",
        "ty",
        "tz",
        "qx",
        "qy",
        "qz",
        "qw",
        "sx",
        "sy",
        "sz",
    ];
    const compose = lowerPinnedFunction(
        context,
        "src/math/compose-mat4-into-buffer.ts",
        "composeMat4IntoBuffer",
        [
            {
                pinned: "dst",
                cpp: "dst",
                kind: "mat4",
                annotation: "Float32Array | Float64Array",
                cppType: "std::vector<float>",
                mutableRecord: true,
            },
            ...numericNames.map((pinned) => ({
                pinned,
                cpp: pinned,
                kind: "number" as const,
            })),
        ],
        { cppName: "thin_compose_matrix", returns: "void" },
    );
    const composeDouble = lowerPinnedFunction(
        context,
        "src/math/compose-mat4-into-buffer.ts",
        "composeMat4IntoBuffer",
        [
            {
                pinned: "dst",
                cpp: "dst",
                kind: "mat4F64",
                annotation: "Float32Array | Float64Array",
                cppType: "std::vector<double>",
                mutableRecord: true,
            },
            ...numericNames.map((pinned) => ({
                pinned,
                cpp: pinned,
                kind: "number" as const,
            })),
        ],
        { cppName: "thin_compose_matrix_f64", returns: "void" },
    );
    const composeValue = lowerPinnedFunction(
        context,
        "src/math/compose-mat4.ts",
        "composeMat4",
        numericNames.slice(1).map((pinned) => ({
            pinned,
            cpp: pinned,
            kind: "number" as const,
        })),
        {
            cppName: "thin_compose_value",
            returns: { type: "std::vector<float>", value: () => "out" },
            localStorage: [
                {
                    pinned: "out",
                    initializer: "allocateMat4()",
                    binding: { cpp: "out", type: "f32" },
                    declaration: "std::vector<float> out(16);",
                },
            ],
            calls: new Map([
                [
                    "composeMat4IntoBuffer",
                    (args) => `thin_compose_matrix(${args.join(", ")})`,
                ],
            ]),
        },
    );
    const multiply = lowerPinnedFunction(
        context,
        "src/math/multiply-mat4-into-buffer.ts",
        "multiplyMat4IntoBuffer",
        [
            {
                pinned: "dst",
                cpp: "dst",
                kind: "mat4F64",
                annotation: "Float32Array | Float64Array",
                cppType: "std::vector<double>",
                mutableRecord: true,
            },
            { pinned: "d", cpp: "d", kind: "number" },
            {
                pinned: "a",
                cpp: "a",
                kind: "mat4F64",
                annotation: "Mat4 | Float32Array | Float64Array",
                cppType: "MatA",
            },
            { pinned: "i", cpp: "i", kind: "number" },
            {
                pinned: "b",
                cpp: "b",
                kind: "mat4F64",
                annotation: "Mat4 | Float32Array | Float64Array",
                cppType: "MatB",
            },
            { pinned: "j", cpp: "j", kind: "number" },
        ],
        {
            cppName: "thin_multiply_f64",
            returns: "void",
            templateParameters: ["typename MatA", "typename MatB"],
            memberBindings: new Map<string, PinnedBinding>(
                ["a", "b"].map((name): [string, PinnedBinding] => [
                    name,
                    {
                        cpp: name,
                        type: "f64-buffer",
                        indexedRead: (owner, index) =>
                            `js::number_at(${owner}, ${index})`,
                    },
                ]),
            ),
        },
    );

    // Lower `writeThinPose` from `havok-thin-instances.ts`.
    const writeThinPoseDecl = context.functionDeclaration(
        modulePath,
        "writeThinPose",
    );
    const writeThinPoseBody = lowerPinnedBody(
        writeThinPoseDecl.file,
        writeThinPoseDecl.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                [
                    "source",
                    {
                        cpp: "source",
                        type: "f64-buffer",
                        indexedRead: (owner, idx) =>
                            `js::number_at(${owner}, ${idx})`,
                    },
                ],
                ["index", scalar("index")],
                ["scales", binding("scales")],
                ["poses[4][2]", { cpp: "state.carrier_float32", type: "bool" }],
                [
                    "positionOut",
                    {
                        cpp: "state.transform.position",
                        type: "f64-buffer",
                        mutable: true,
                    },
                ],
                [
                    "rotationOut",
                    {
                        cpp: "state.transform.rotation",
                        type: "f64-buffer",
                        mutable: true,
                    },
                ],
                ["rotation", binding("state.rotation")],
                ...["x", "y", "z", "w"].map(
                    (axis, i): [string, PinnedBinding] => [
                        `rotation.${axis}`,
                        scalar(`state.rotation[${i}]`),
                    ],
                ),
            ]),
            calls,
            statement(statement) {
                if (
                    ts.isVariableStatement(statement) &&
                    statement.declarationList.declarations.length === 1 &&
                    ts.isArrayBindingPattern(
                        statement.declarationList.declarations[0]!.name,
                    )
                ) {
                    const init =
                        statement.declarationList.declarations[0]!.initializer;
                    if (
                        init &&
                        (sameSource(init, "poses") ||
                            sameSource(init, "transform"))
                    ) {
                        return [];
                    }
                }
                return undefined;
            },
            returnValue: (expr) => {
                if (!expr) {
                    return context.contractError(
                        writeThinPoseDecl.declaration,
                        "Expected writeThinPose to return transform.",
                    );
                }
                context.assertExpressionShape(
                    expr,
                    "transform",
                    "writeThinPose return identity",
                );
                return "state.transform";
            },
        },
    );
    const writeThinPose = `// ${context.provenance(modulePath, "writeThinPose")}
template <typename Source>
pal::PhysicsTransform& thin_write_pose(const Source& source, double index, ThinPhysicsState& state, std::vector<double>* scales = nullptr) {
${writeThinPoseBody}
}`;

    // Lower `stageInstanceMatrix` from `havok-thin-instances.ts`.
    const stageOne = lowerPinnedFunction(
        context,
        modulePath,
        "stageInstanceMatrix",
        [
            {
                pinned: "poses",
                cpp: "state",
                kind: "record",
                annotation: "PoseScratch",
                cppType: "ThinPhysicsState",
                mutableRecord: true,
            },
            { pinned: "index", cpp: "index", kind: "number" },
            {
                pinned: "transform",
                cpp: "transform",
                kind: "record",
                annotation: "NativeTransform",
                cppType: "pal::PhysicsTransform",
            },
        ],
        {
            cppName: "thin_stage_instance_matrix",
            calls,
            memberBindings: new Map<string, PinnedBinding>([
                [
                    "Number.EPSILON",
                    scalar("std::numeric_limits<double>::epsilon()"),
                ],
                [
                    "transform[0]",
                    { cpp: "transform.position", type: "f64-buffer" },
                ],
                [
                    "transform[1]",
                    { cpp: "transform.rotation", type: "f64-buffer" },
                ],
                ["poses[2]", { cpp: "state.scales", type: "f64-buffer" }],
                [
                    "poses[3]",
                    { cpp: "state.scratch", type: "f64-buffer", mutable: true },
                ],
                ["poses[4]", binding("state")],
                ["poses[4][0]", { cpp: "state.inverse", type: "f64-buffer" }],
                [
                    "poses[4][3]",
                    { cpp: "state.carrier_identity", type: "bool" },
                ],
                ["carrier[0]", { cpp: "state.inverse", type: "f64-buffer" }],
                ["carrier[3]", { cpp: "state.carrier_identity", type: "bool" }],
            ]),
            returns: "void",
        },
    );

    // Verify `prepareCarrier`, `prepareInstancePoses`, `setInstancePoses`, `stageInstanceMatrices`,
    // `commitInstanceMatrices`, and `teleportThinInstances` contracts against the pinned ASTs.
    const prepareCarrierDecl = context.functionDeclaration(
        modulePath,
        "prepareCarrier",
    ).declaration;
    context.assertStatementShapes(
        prepareCarrierDecl,
        prepareCarrierDecl.body!.statements,
        `
        const carrier = mesh.worldMatrix;
        const version = mesh.worldMatrixVersion;
        const float32 = usesFloat32Basis(carrier, mesh.thinInstances!.matrices);
        if (version !== state[1] || float32 !== state[2]) {
            let index = 0;
            while (index < 16 && carrier[index] === (index % 5 === 0 ? 1 : 0)) {
                index++;
            }
            const identity = index === 16;
            if (!identity && !tryInvertConditionedBasis(carrier, state[0], float32)) {
                return null;
            }
            state[1] = version;
            state[2] = float32;
            state[3] = identity;
        }
        return carrier;
        `,
        "Thin carrier preparation and inverse conditioning",
    );

    const nonsingularCarrierMessage = pinnedErrorMessage(context, 836);
    const teleportDisabledMessage = pinnedErrorMessage(context, 1522);
    const teleportRestoreCode = pinnedErrorCodeOf(
        context,
        'Havok rejected the teleport for "${a0}" and could not restore all instances.',
    );

    const preparePosesDecl = context.functionDeclaration(
        modulePath,
        "prepareInstancePoses",
    ).declaration;
    context.assertStatementShapes(
        preparePosesDecl,
        preparePosesDecl.body!.statements,
        `
        const cache = poses[4];
        const carrier = prepareCarrier(mesh, cache);
        if (!carrier) {
            if (prestep === undefined) {
                throw new Error(${JSON.stringify(nonsingularCarrierMessage)});
            }
            return null;
        }
        const action = prestep === PhysicsPrestepType.ACTION;
        const matrices = mesh.thinInstances!.matrices;
        const scratch = poses[3];
        const source = action ? carrier : cache[3] ? matrices : scratch;
        const poseCount = action ? 1 : count;
        for (let i = 0; i < poseCount; i++) {
            const offset = i * 16;
            if (source === scratch) {
                multiplyMat4IntoBuffer(scratch, offset, carrier as unknown as Mat4Storage, 0, matrices, offset);
            }
            for (let j = action ? 12 : 0; j < 15; j++) {
                const value = source[offset + j]!;
                if (!(j < 12 ? Number.isFinite(value) : isFiniteFloat32(value))) {
                    return null;
                }
            }
        }
        return source;
        `,
        "Thin instance pose staging and finite validation",
    );

    const stageAllDecl = context.functionDeclaration(
        modulePath,
        "stageInstanceMatrices",
    ).declaration;
    context.assertStatementShapes(
        stageAllDecl,
        stageAllDecl.body!.statements,
        `
        const mesh = state[0].node as Mesh;
        const matrices = mesh.thinInstances!.matrices;
        const handles = state[1];
        const poses = state[3];
        const scratch = poses[3];
        if (!prepareCarrier(mesh, poses[4])) {
            return false;
        }
        for (let i = 0; i < handles.length; i++) {
            stageInstanceMatrix(poses, i, transform ?? readNativePose(raw, handles[i]));
        }
        return scratch.every(usesFloat32Basis(matrices) ? isFiniteFloat32 : Number.isFinite);
        `,
        "Thin instance write-back staging",
    );

    const commitAllDecl = context.functionDeclaration(
        modulePath,
        "commitInstanceMatrices",
    ).declaration;
    context.assertStatementShapes(
        commitAllDecl,
        commitAllDecl.body!.statements,
        `
        const mesh = state[0].node as Mesh;
        mesh.thinInstances!.matrices.set(state[3][3]);
        flushThinInstances(mesh);
        `,
        "Thin instance matrix commit",
    );

    const { file, declaration } = context.functionDeclaration(
        modulePath,
        "createHavokThinInstanceContext",
    );
    const result = context.returnObject(declaration);
    const method = (name: string): ts.MethodDeclaration => {
        const member = result.properties.find((p) => sameSource(p.name, name));
        if (!member || !ts.isMethodDeclaration(member) || !member.body)
            return context.contractError(
                result,
                `Expected thin context method '${name}'.`,
            );
        return member;
    };

    const validate = context.functionDeclaration(
        modulePath,
        "createHavokThinInstanceContext",
    ).declaration;
    const validateFn = context.findNodes(
        validate,
        (node): node is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(node) &&
            node.name?.text === "validate" &&
            node.body !== undefined,
    )[0];
    if (!validateFn?.body) {
        return context.contractError(
            declaration,
            "Expected thin validation function.",
        );
    }
    const validateBody = lowerPinnedBody(file, validateFn.body.statements, {
        bindings: new Map([
            ["node", binding("node")],
            [
                "(node as Mesh).thinInstances",
                {
                    ...binding("thin_mesh(world, node)"),
                    absentCpp: "thin_mesh(world, node) == nullptr",
                },
            ],
            [
                "thin.count",
                scalar("thin_mesh(world, node)->thin_instances->count"),
            ],
            [
                "world._fo",
                floatingOrigin
                    ? { ...binding("world.fo"), absentCpp: "!world.fo" }
                    : absentBinding(),
            ],
        ]),
        calls,
        returnValue: (expr) => {
            if (!expr) return "";
            context.assertExpressionShape(expr, "thin", "Thin validate return");
            return "";
        },
    });

    const create = method("create");
    context.assertStatementShapes(
        create,
        create.body!.statements,
        `
        const thin = validate(node);
        if (!thin) { return undefined; }
        const hkMotion = nativeMotionType(raw, motionType);
        const count = thin.count;
        const handles = new Array<any>(count);
        const poses: PoseScratch = [
            [[0, 0, 0], [0, 0, 0, 1]],
            { x: 0, y: 0, z: 0, w: 1 },
            new Float64Array(count * 3),
            new Float64Array(count * 16),
            [new Float64Array(16), undefined, false, false],
        ];
        const source = prepareInstancePoses(node as Mesh, count, poses);
        if (!source) { throw new Error(invalidCarrierMessage); }
        for (let i = 0; i < count; i++) {
            const handle = (handles[i] = raw.HP_Body_Create()[1]);
            raw.HP_Body_SetMotionType(handle, hkMotion);
            raw.HP_World_AddBody(hkWorld, handle, startsAsleep);
        }
        if (setInstancePoses(raw, handles, source, poses)) {
            removeBodies(hkWorld, handles);
            releaseBodies(handles);
            throwThinCreationError(node.name);
        }
        const body = createHavokBodyState(world, node, motionType, handles[0]);
        body._thinPendingActions = new Uint8Array(count);
        states.set(handles[0], [body, handles, [], poses, false, undefined]);
        return body;
        `,
        "Thin body creation, staging, and rollback",
    );

    const syncMethod = method("sync");
    context.assertStatementShapes(
        syncMethod,
        syncMethod.body!.statements,
        `
        const state = states.get(body._hkBody);
        if (!state) { return false; }
        let rejection: PoseRejection | undefined;
        if (prestep === undefined) {
            rejection = state[5];
            state[5] = undefined;
            if (rejection === INVALID_PREFLIGHT) { return true; }
            if (stageInstanceMatrices(state, raw)) {
                commitInstanceMatrices(state);
            } else {
                rejection ??= INVALID_PREFLIGHT;
            }
        } else {
            const mesh = body.node as Mesh;
            const handles = state[1];
            const poses = state[3];
            const source = prepareInstancePoses(mesh, handles.length, poses, prestep);
            rejection = setInstancePoses(raw, handles, source, poses, prestep, body.motionType === PhysicsMotionType.ANIMATED ? body._thinPendingActions : undefined);
            if (body.motionType === PhysicsMotionType.DYNAMIC) {
                state[5] = rejection;
                if (!rejection) { return true; }
            }
        }
        if (rejection && !state[4]) {
            const reason = rejection === INVALID_PREFLIGHT ? invalidCarrierMessage : "Havok rejected an instance pose.";
            console.warn(\`Physics sync for "\${body.node.name}" failed. \${reason}\`);
        }
        state[4] = !!rejection;
        return true;
        `,
        "Thin instance prestep and poststep sync",
    );

    const teleportMethod = method("teleport");
    context.assertStatementShapes(
        teleportMethod,
        teleportMethod.body!.statements,
        `
        const state = states.get(body._hkBody);
        if (!state) { return false; }
        if (!teleportInstances) { throwThinTeleportDisabled(); }
        teleportInstances(raw, state, position, rotation, !world._parent, stageInstanceMatrices, commitInstanceMatrices, invalidCarrierMessage);
        return true;
        `,
        "Thin instance teleport dispatch",
    );

    const teleportImpl = context.variableInitializer(
        context.sourceFile(thinTeleportModule),
        "teleportThinInstances",
    );
    if (!ts.isArrowFunction(teleportImpl) || !ts.isBlock(teleportImpl.body)) {
        return context.contractError(
            teleportImpl,
            "Expected teleportThinInstances arrow function body.",
        );
    }
    context.assertStatementShapes(
        teleportImpl,
        teleportImpl.body.statements,
        `
        const [body, handles] = state;
        const pose: [number[], number[]] = [
            [position.x, position.y, position.z],
            [rotation.x, rotation.y, rotation.z, rotation.w],
        ];
        if (!validateThinTeleportPose(body, pose, warnOnly)) { return; }
        if (!stage(state, hknp, pose)) { throw new Error(invalidCarrierMessage); }
        const previous = handles.map((handle) => hknp.HP_Body_GetQTransform(handle)[1]);
        for (let i = 0; i < handles.length; i++) {
            const result = hknp.HP_Body_SetQTransform(handles[i], pose);
            if (!nativeSucceeded(hknp, result)) {
                let rollbackFailed = false;
                for (let j = i - 1; j >= 0; j--) {
                    if (!nativeSucceeded(hknp, hknp.HP_Body_SetQTransform(handles[j], previous[j]))) {
                        rollbackFailed = true;
                    }
                }
                if (rollbackFailed) {
                    ThrowLiteError(${teleportRestoreCode}, body.node.name);
                }
                const code = String(result?.value ?? result);
                reportThinTeleportRejection(warnOnly, body.node.name, "native", code);
                return;
            }
        }
        commit(state);
        `,
        "Thin instance teleport transaction",
    );

    const facadeLoop = declaration.body!.statements.find(ts.isForOfStatement);
    if (!facadeLoop || !ts.isBlock(facadeLoop.statement))
        return context.contractError(
            declaration,
            "Expected the thin facade setter table.",
        );
    context.assertExpressionShape(
        facadeLoop.expression,
        '["HP_Body_SetMassProperties", "HP_Body_ApplyImpulse", "HP_Body_SetLinearVelocity", "HP_Body_SetAngularVelocity", "HP_Body_SetMotionType", "HP_Body_SetTargetQTransform", "HP_Body_SetEventMask"]',
        "Thin facade setters",
    );
    const assignment = facadeLoop.statement.statements[0];
    if (
        !assignment ||
        !ts.isExpressionStatement(assignment) ||
        !ts.isBinaryExpression(assignment.expression) ||
        !ts.isArrowFunction(assignment.expression.right) ||
        !ts.isBlock(assignment.expression.right.body)
    )
        return context.contractError(
            facadeLoop,
            "Expected thin facade setter body.",
        );
    const fanout = lowerPinnedBody(
        file,
        assignment.expression.right.body.statements,
        {
            bindings: new Map([
                [
                    "state",
                    { ...binding("state"), absentCpp: "state == nullptr" },
                ],
                ["state[1]", collectionBinding("state->handles")],
            ]),
            calls,
            statement(statement, _lowerer, indent) {
                if (ts.isVariableStatement(statement)) {
                    const local = statement.declarationList.declarations[0];
                    if (
                        local !== undefined &&
                        sameSource(local.name, "state")
                    ) {
                        context.assertExpressionShape(
                            local.initializer!,
                            "states.get(handle)",
                            "Thin facade identity",
                        );
                        return [
                            `${indent}auto* state = thin_state(world, handle);`,
                        ];
                    }
                    context.assertStatementShapes(
                        statement,
                        [statement],
                        "let result;",
                        "Unused native status carrier",
                    );
                    return [];
                }
                if (ts.isExpressionStatement(statement)) {
                    context.assertExpressionShape(
                        statement.expression,
                        "result = raw[name](nativeHandle, ...args)",
                        "Thin facade operation",
                    );
                    return [`${indent}operation(nativeHandle);`];
                }
                return undefined;
            },
            returnValue(expression) {
                if (!expression)
                    return context.contractError(
                        assignment,
                        "Expected native status return.",
                    );
                if (
                    context.expressionMatchesShape(
                        expression,
                        "raw[name](handle, ...args)",
                    )
                )
                    return "operation(handle)";
                context.assertExpressionShape(
                    expression,
                    "result",
                    "Thin facade status result",
                );
                return "";
            },
        },
    );

    const indexRead = (node: ts.Node): ts.Identifier => {
        const index = context.findNodes(
            node,
            (child): child is ts.Identifier =>
                ts.isIdentifier(child) && child.text === "i",
        )[0];
        return (
            index ??
            context.contractError(
                node,
                "Expected the pinned thin-instance index.",
            )
        );
    };
    const resolve = method("resolve");
    const resolveBody = lowerPinnedBody(file, resolve.body!.statements, {
        bindings: new Map([
            ["nativeId", scalar("native_id")],
            [
                "state[1].length",
                scalar("static_cast<double>(state.handles.size())"),
            ],
            ["handle[0]", scalar("handle.value")],
            [
                "states.values()",
                collectionBinding("world.thin_states | std::views::values"),
            ],
        ]),
        calls: new Map([...calls, ["Number", (args) => args[0]!]]),
        statement(statement, lowerer, indent) {
            if (ts.isVariableStatement(statement)) {
                const local = statement.declarationList.declarations[0]!;
                if (sameSource(local.name, "handle")) {
                    context.assertExpressionShape(
                        local.initializer!,
                        "state[1][i]!",
                        "Thin native handle identity",
                    );
                    return [
                        `${indent}const auto handle = state.handles.at(static_cast<std::size_t>(${lowerer.expression(indexRead(local.initializer!))}));`,
                    ];
                }
            }
            return undefined;
        },
        returnValue(expression, lowerer) {
            if (expression?.kind === ts.SyntaxKind.NullKeyword)
                return "std::nullopt";
            if (!expression)
                return context.contractError(
                    resolve,
                    "Thin resolution requires a result.",
                );
            context.assertExpressionShape(
                expression,
                "[state[0], (state[2][i] ??= [handle[0]]), i]",
                "Thin resolution identity and index",
            );
            return `PhysicsBodyInstance{state.body, handle, static_cast<double>(${lowerer.expression(indexRead(expression))})}`;
        },
    });

    const kinematics = (name: "com" | "matrix") => {
        const member = method(name);
        const body = lowerPinnedBody(file, member.body!.statements, {
            bindings: new Map([
                ["body", binding("body")],
                ["body._hkBody", binding("body.handle")],
                ["nativeBody", binding("native_body")],
                ["localCenter", binding("local_center", "f64-buffer")],
                ["p", binding("transform.position", "f64-buffer")],
                ["q", binding("transform.rotation", "f64-buffer")],
            ]),
            calls: new Map([
                ...calls,
                [
                    "states.has",
                    (args) => `(thin_state(world, ${args[0]}) != nullptr)`,
                ],
                [
                    "composeMat4",
                    (args) => `thin_compose_value(${args.join(", ")})`,
                ],
            ]),
            statement(statement, _lowerer, indent) {
                if (!ts.isVariableStatement(statement)) return undefined;
                const local = statement.declarationList.declarations[0]!;
                if (!ts.isArrayBindingPattern(local.name) || !local.initializer)
                    return undefined;
                context.assertExpressionShape(
                    local.initializer,
                    "readNativePose(raw, nativeBody)",
                    "Thin kinematic transform transport",
                );
                return [
                    `${indent}const auto transform = pal::physics_body_get_transform(native_body);`,
                ];
            },
            returnValue(expression, lowerer) {
                if (
                    !expression ||
                    (ts.isIdentifier(expression) &&
                        expression.text === "undefined")
                )
                    return "std::nullopt";
                if (name === "com") {
                    if (!ts.isObjectLiteralExpression(expression))
                        return context.contractError(
                            expression,
                            "Thin center must be a vector record.",
                        );
                    return `Vec3d{${["x", "y", "z"].map((axis) => lowerer.expression(context.propertyInitializer(expression, axis))).join(", ")}}`;
                }
                return lowerer.expression(expression);
            },
        });
        return `std::optional<${name === "com" ? "Vec3d" : "std::vector<float>"}> thin_${name}(PhysicsWorld& world, const PhysicsBody& body, pal::PhysicsBodyHandle native_body${name === "com" ? ", const std::array<double, 3>& local_center" : ""}) {\n${body}\n}`;
    };

    return {
        state: `using ThinScaledShapes = std::map<std::array<double, 3>, pal::PhysicsShapeHandle>;
struct ThinPhysicsState {
    ThinScaledShapes scaled_shapes;
    PhysicsBody body;
    std::vector<pal::PhysicsBodyHandle> handles;
    pal::PhysicsTransform transform;
    std::array<double, 4> rotation{0.0, 0.0, 0.0, 1.0};
    std::vector<double> scales;
    std::vector<double> scratch;
    std::vector<double> inverse;
    std::array<float, 16> carrier{};
    std::optional<double> carrier_version;
    bool carrier_float32 = false;
    bool carrier_identity = false;
    bool warned = false;
    std::optional<int> rejected_prestep;
    std::vector<std::uint8_t> pending_actions;
};`,
        helpers: `${basisCofactor}
${powerOfTwoScale}
${tryInvertBasis}
${det3}
${colLength}
${polarQuat}
${writeRigid}
${finiteF32}
${unitQuat}
${multiply}
${compose}
${composeDouble}
${writeThinPose}
${stageOne}
MeshRecord* thin_mesh(PhysicsWorld& world, PhysicsNodeRef node) {
    const auto* handle = std::get_if<MeshHandle>(&node);
    if (!handle) return nullptr;
    auto& mesh = ${recordAt("world.engine->meshes", "*handle")};
    return mesh.thin_instances ? &mesh : nullptr;
}
js::NumericArrayView thin_matrices(PhysicsWorld& world, PhysicsNodeRef node) {
    auto* mesh = thin_mesh(world, node);
    if (!mesh) throw std::runtime_error("Thin-instance matrix storage is absent.");
    return thin_instance_matrix_values(*mesh->thin_instances);
}
bool thin_matrices_are_f32(PhysicsWorld& world, PhysicsNodeRef node) {
    auto* mesh = thin_mesh(world, node);
    return mesh && std::holds_alternative<js::F32Array>(mesh->thin_instances->matrices);
}
ThinPhysicsState* thin_state(PhysicsWorld& world, pal::PhysicsBodyHandle handle) {
    const auto found = world.thin_states.find(handle.value);
    return found == world.thin_states.end() ? nullptr : &found->second;
}
bool thin_prepare_carrier(PhysicsWorld& world, ThinPhysicsState& state, MeshHandle mesh_handle) {
    const auto carrier = mesh_world_matrix(*world.engine, ${recordAt("world.engine->meshes", "mesh_handle")});
    const bool float32 = true;
    const bool changed = !state.carrier_version || state.carrier != carrier || state.carrier_float32 != float32;
    if (changed) {
        std::size_t index = 0;
        while (index < 16 && carrier[index] == (index % 5 == 0 ? 1.0f : 0.0f)) ++index;
        const bool identity = index == 16;
        if (!identity && !thin_try_invert_conditioned_basis(carrier, state.inverse, float32)) {
            return false;
        }
        state.carrier = carrier;
        state.carrier_version = state.carrier_version ? *state.carrier_version + 1.0 : 1.0;
        state.carrier_float32 = float32;
        state.carrier_identity = identity;
    }
    return true;
}
enum class ThinPoseSourceKind { none, carrier, matrices, scratch };
struct ThinPoseSource {
    ThinPoseSourceKind kind = ThinPoseSourceKind::none;
    js::NumericArrayView matrices{};
};
ThinPoseSource thin_prepare_instance_poses(
    PhysicsWorld& world,
    MeshHandle mesh_handle,
    std::size_t count,
    ThinPhysicsState& state,
    std::optional<PhysicsPrestepType> prestep = std::nullopt) {
    if (!thin_prepare_carrier(world, state, mesh_handle)) {
        if (!prestep) {
            throw std::runtime_error(${JSON.stringify(nonsingularCarrierMessage)});
        }
        return {};
    }
    const bool action = prestep && *prestep == PhysicsPrestepType::ACTION;
    const auto matrices = thin_matrices(world, physics_node(mesh_handle));
    const ThinPoseSourceKind kind =
        action ? ThinPoseSourceKind::carrier : (state.carrier_identity ? ThinPoseSourceKind::matrices : ThinPoseSourceKind::scratch);
    const std::size_t pose_count = action ? 1u : count;
    for (std::size_t i = 0; i < pose_count; ++i) {
        const double offset = static_cast<double>(i * 16u);
        if (kind == ThinPoseSourceKind::scratch) {
            thin_multiply_f64(state.scratch, offset, state.carrier, 0.0, matrices, offset);
        }
        for (std::size_t j = action ? 12u : 0u; j < 15u; ++j) {
            const double idx = offset + static_cast<double>(j);
            const double value =
                kind == ThinPoseSourceKind::carrier
                    ? static_cast<double>(state.carrier[static_cast<std::size_t>(idx)])
                    : kind == ThinPoseSourceKind::matrices
                          ? js::number_at(matrices, idx)
                          : state.scratch[static_cast<std::size_t>(idx)];
            if (!(j < 12u ? std::isfinite(value) : thin_is_finite_f32(value))) {
                return {};
            }
        }
    }
    return {kind, matrices};
}
int thin_set_instance_poses(
    ThinPhysicsState& state,
    const ThinPoseSource& source,
    std::optional<PhysicsPrestepType> prestep = std::nullopt,
    bool use_pending_actions = false) {
    const bool action = prestep && *prestep == PhysicsPrestepType::ACTION;
    int rejection = source.kind != ThinPoseSourceKind::none ? 0 : 1;
    if (rejection != 0 && !use_pending_actions) return rejection;
    pal::PhysicsTransform target{};
    if (action && source.kind != ThinPoseSourceKind::none) {
        target = thin_write_pose(state.carrier, 0.0, state, nullptr);
    }
    for (std::size_t i = 0; i < state.handles.size(); ++i) {
        const auto handle = state.handles[i];
        const bool accepted = source.kind != ThinPoseSourceKind::none;
        if (accepted) {
            const pal::PhysicsTransform& pose =
                action
                    ? target
                    : (source.kind == ThinPoseSourceKind::matrices
                           ? thin_write_pose(source.matrices, static_cast<double>(i), state, &state.scales)
                           : thin_write_pose(state.scratch, static_cast<double>(i), state, &state.scales));
            if (action) {
                pal::physics_body_set_target_transform(handle, pose);
            } else {
                pal::physics_body_set_transform(handle, pose);
            }
        } else if (rejection == 0) {
            rejection = 2;
        }
        if (use_pending_actions) {
            if (action && accepted) {
                state.pending_actions[i] = 1;
            } else if (!accepted || state.pending_actions[i]) {
                state.pending_actions[i] = 0;
                pal::physics_body_set_target_transform(handle, pal::physics_body_get_transform(handle));
            }
        }
    }
    return rejection;
}
bool thin_stage_matrices(
    PhysicsWorld& world,
    ThinPhysicsState& state,
    const pal::PhysicsTransform* transform = nullptr) {
    const auto mesh_handle = std::get<MeshHandle>(state.body.node);
    if (!thin_prepare_carrier(world, state, mesh_handle)) return false;
    for (std::size_t i = 0; i < state.handles.size(); ++i) {
        const pal::PhysicsTransform pose = transform ? *transform : pal::physics_body_get_transform(state.handles[i]);
        thin_stage_instance_matrix(state, static_cast<double>(i), pose);
    }
    const bool f32 = thin_matrices_are_f32(world, state.body.node);
    for (const double value : state.scratch) {
        if (!(f32 ? thin_is_finite_f32(value) : std::isfinite(value))) return false;
    }
    return true;
}
void thin_commit_matrices(PhysicsWorld& world, ThinPhysicsState& state) {
    const auto mesh_handle = std::get<MeshHandle>(state.body.node);
    auto matrices = thin_matrices(world, state.body.node);
    if (state.scratch.size() > matrices.size()) {
        throw std::runtime_error("TypedArray set does not fit the target array.");
    }
    for (std::size_t i = 0; i < state.scratch.size(); ++i) {
        matrices.store(i, state.scratch[i]);
    }
    flush_thin_instances(*world.engine, mesh_handle);
}
template <typename Operation>
void thin_for_each(PhysicsWorld& world, pal::PhysicsBodyHandle handle, Operation operation) {
${fanout}
}
void thin_validate(PhysicsWorld& world, PhysicsNodeRef node) {
${validateBody}
}
std::optional<PhysicsBody> thin_create(PhysicsWorld& world, const std::weak_ptr<PhysicsWorld>& owner, PhysicsNodeRef node, PhysicsMotionType motion_type, bool starts_asleep) {
    thin_validate(world, node);
    auto* mesh = thin_mesh(world, node);
    if (!mesh) return std::nullopt;
    const auto hk_motion = pinned_motion_type(motion_type);
    const std::size_t count = static_cast<std::size_t>(mesh->thin_instances->count);
    ThinPhysicsState state{};
    state.handles.resize(count);
    state.transform = {{0.0, 0.0, 0.0}, {0.0, 0.0, 0.0, 1.0}};
    state.rotation = {0.0, 0.0, 0.0, 1.0};
    state.scales.resize(count * 3u);
    state.scratch.resize(count * 16u);
    state.inverse.resize(16u);
    state.pending_actions.assign(count, std::uint8_t{0});
    const auto mesh_handle = std::get<MeshHandle>(node);
    const auto source = thin_prepare_instance_poses(world, mesh_handle, count, state);
    if (source.kind == ThinPoseSourceKind::none) {
        throw std::runtime_error("Thin-instance physics requires a nonsingular carrier world transform and a representable pose.");
    }
    for (std::size_t i = 0; i < count; ++i) {
        const auto native_handle = pal::physics_body_create();
        state.handles[i] = native_handle;
        pal::physics_body_set_motion_type(native_handle, hk_motion);
        pal::physics_world_add_body(world.handle, native_handle, starts_asleep);
    }
    if (thin_set_instance_poses(state, source) != 0) {
        for (const auto& h : state.handles) {
            pal::physics_world_remove_body(world.handle, h);
            pal::physics_body_release(h);
        }
        throw std::runtime_error("Thin-instance physics failed to initialize native body poses.");
    }
    state.body = PhysicsBody{};
    state.body.handle = state.handles.at(0);
    state.body.owner = owner;
    state.body.node = node;
    state.body.node_name = physics_node_name(*world.engine, node);
    state.body.motion_type = motion_type;
    const auto body = state.body;
    world.thin_states.emplace(body.handle.value, std::move(state));
    return body;
}
bool thin_sync(PhysicsWorld& world, const PhysicsBody& body, std::optional<PhysicsPrestepType> prestep = std::nullopt) {
    auto* state = thin_state(world, body.handle);
    if (!state) return false;
    int rejection = 0;
    if (!prestep) {
        rejection = state->rejected_prestep.value_or(0);
        state->rejected_prestep.reset();
        if (rejection == 1) return true;
        if (thin_stage_matrices(world, *state)) {
            thin_commit_matrices(world, *state);
        } else if (rejection == 0) {
            rejection = 1;
        }
    } else {
        const auto mesh_handle = std::get<MeshHandle>(body.node);
        const auto source = thin_prepare_instance_poses(world, mesh_handle, state->handles.size(), *state, prestep);
        rejection = thin_set_instance_poses(*state, source, prestep, body.motion_type == PhysicsMotionType::ANIMATED);
        if (body.motion_type == PhysicsMotionType::DYNAMIC) {
            if (rejection != 0) state->rejected_prestep = rejection;
            else state->rejected_prestep.reset();
            if (rejection == 0) return true;
        }
    }
    state->warned = rejection != 0;
    return true;
}
bool thin_from(PhysicsWorld& world, const PhysicsBody& body) {
    return thin_sync(world, body);
}
bool thin_to(PhysicsWorld& world, const PhysicsBody& body) {
    return thin_sync(world, body, PhysicsPrestepType::TELEPORT);
}
bool thin_target(PhysicsWorld& world, const PhysicsBody& body) {
    return thin_sync(world, body, PhysicsPrestepType::ACTION);
}
bool thin_teleport(PhysicsWorld& world, const PhysicsBody& body, Vec3d position, Vec4d rotation) {
    auto* state = thin_state(world, body.handle);
    if (!state) return false;
    if (!world.thin_teleport) {
        throw std::runtime_error(${JSON.stringify(teleportDisabledMessage)});
    }
    const pal::PhysicsTransform pose{{position.x, position.y, position.z}, {rotation.x, rotation.y, rotation.z, rotation.w}};
    const bool finite =
        thin_is_finite_f32(pose.position[0]) && thin_is_finite_f32(pose.position[1]) && thin_is_finite_f32(pose.position[2]) &&
        thin_is_finite_f32(pose.rotation[0]) && thin_is_finite_f32(pose.rotation[1]) && thin_is_finite_f32(pose.rotation[2]) && thin_is_finite_f32(pose.rotation[3]);
    if (!finite || !thin_is_unit_quat(pose.rotation)) {
        return true;
    }
    if (!thin_stage_matrices(world, *state, &pose)) {
        throw std::runtime_error("Thin-instance physics requires a nonsingular carrier world transform and a representable pose.");
    }
    for (const auto& native_handle : state->handles) {
        pal::physics_body_set_transform(native_handle, pose);
    }
    thin_commit_matrices(world, *state);
    return true;
}
std::optional<PhysicsBodyInstance> thin_resolve(PhysicsWorld& world, double native_id) {
${resolveBody}
}
${composeValue}
${kinematics("com")}
${kinematics("matrix")}
${lowerPhysicsThinAdvanced(context)}`,
    };
}
