import { lowerPhysicsThinAdvanced } from "./physics-thin-advanced-lowerer.js";
import { lowerPhysicsThinPoses } from "./physics-thin-pose-lowerer.js";
import type { PinnedCallSpelling } from "./pinned-numeric-lowerer.js";
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    lowerPinnedFunction,
    MAT4_BUFFER_ANNOTATION,
    MAT4_INPUT_ANNOTATION,
} from "./pinned-function-lowerer.js";
import { lowerMat4Determinant3 } from "./pinned-mat4-decompose.js";
import {
    absentBinding,
    collectionBinding,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import { recordAt } from "../compiler/record-access.js";
import { sameSource } from "../compiler/syntax.js";
import { stringLiteral } from "../cpp-literals.js";
import { pinnedErrorCodeOf } from "./pinned-error.js";

const modulePath = "src/physics/havok-thin-instances.ts";
const basisCofactorModule = "src/math/basis-cofactor.ts";
const conditionedBasisModule = "src/math/conditioned-basis.ts";
const rigidPoseModule = "src/physics/rigid-pose.ts";
const thinTeleportModule = "src/physics/havok-thin-teleport.ts";
const thinTeleportDisabledModule =
    "src/physics/havok-thin-teleport-disabled.ts";
const bodyStateModule = "src/physics/havok-body-state.ts";

/** A pinned `Quat` record's members, on the lanes of a native array. */
function quaternionLanes(
    pinned: string,
    cpp: string,
    mutable = false,
): [string, PinnedBinding][] {
    return ["x", "y", "z", "w"].map((axis, i) => [
        `${pinned}.${axis}`,
        {
            cpp: `${cpp}[${i}]`,
            type: "scalar",
            ...(mutable ? { mutable } : {}),
        },
    ]);
}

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

    const calls = new Map<string, PinnedCallSpelling>([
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
        [
            "isFiniteFloat32",
            (args) => `physics_is_finite_f32(${args.join(", ")})`,
        ],
        [
            "isUnitQuaternion",
            (args) => `physics_is_unit_quat(${args.join(", ")})`,
        ],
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

    const det3 = lowerMat4Determinant3(
        context,
        undefined,
        "thin_mat4_determinant3",
        false,
        {
            cppType: "Mat",
            indexedRead: (owner, idx) => `js::number_at(${owner}, ${idx})`,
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
                ...quaternionLanes("out", "out", true),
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
                ...quaternionLanes("out", "out", true),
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
    const composeWriter = (
        cppName: string,
        kind: "mat4" | "mat4F64",
        cppType: string,
    ): string =>
        lowerPinnedFunction(
            context,
            "src/math/compose-mat4-into-buffer.ts",
            "composeMat4IntoBuffer",
            [
                {
                    pinned: "dst",
                    cpp: "dst",
                    kind,
                    annotation: MAT4_BUFFER_ANNOTATION,
                    cppType,
                    mutableRecord: true,
                },
                ...numericNames.map((pinned) => ({
                    pinned,
                    cpp: pinned,
                    kind: "number" as const,
                })),
            ],
            { cppName, returns: "void" },
        );
    const compose = composeWriter(
        "thin_compose_matrix",
        "mat4",
        "std::vector<float>",
    );
    const composeDouble = composeWriter(
        "thin_compose_matrix_f64",
        "mat4F64",
        "std::vector<double>",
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
                annotation: MAT4_BUFFER_ANNOTATION,
                cppType: "std::vector<double>",
                mutableRecord: true,
            },
            { pinned: "d", cpp: "d", kind: "number" },
            {
                pinned: "a",
                cpp: "a",
                kind: "mat4F64",
                annotation: MAT4_INPUT_ANNOTATION,
                cppType: "MatA",
            },
            { pinned: "i", cpp: "i", kind: "number" },
            {
                pinned: "b",
                cpp: "b",
                kind: "mat4F64",
                annotation: MAT4_INPUT_ANNOTATION,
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
                // Native mesh world matrices are always f32.
                ["poses[4][2]", { cpp: "true", type: "bool" }],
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
                ...quaternionLanes("rotation", "state.rotation"),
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

    const invalidCarrierMessage = stringLiteral(
        context.stringValue(
            context.variableInitializer(
                context.sourceFile(modulePath),
                "invalidCarrierMessage",
            ),
            context.sourceFile(modulePath),
        ),
    );
    const teleportDisabledCode = pinnedErrorCodeOf(
        context,
        "Thin-instance teleport support is disabled. Enable thin-instance physics with teleport: true to use setPhysicsBodyTransform on thin bodies.",
    );
    const teleportRangeCode = pinnedErrorCodeOf(
        context,
        'Cannot teleport thin instances of "${a0}": the native pose is not representable in Float32.',
    );
    const teleportRotationCode = pinnedErrorCodeOf(
        context,
        'Cannot teleport thin instances of "${a0}": rotation must be a unit quaternion.',
    );
    const teleportRestoreCode = pinnedErrorCodeOf(
        context,
        'Havok rejected the teleport for "${a0}" and could not restore all instances.',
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

    const validateFn = context.findNodes(
        declaration,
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
    /** The world matrix \`inverse\` and \`carrier_identity\` were derived from. */
    std::optional<std::array<float, 16>> carrier;
    bool carrier_identity = false;
    bool warned = false;
    /** The pin's \`PoseRejection\`; zero when there is none. */
    double rejected_prestep = 0.0;
    std::vector<std::uint8_t> pending_actions;
};`,
        helpers: `${basisCofactor}
${powerOfTwoScale}
${tryInvertBasis}
${det3}
${colLength}
${polarQuat}
${writeRigid}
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
${lowerPhysicsThinPoses(context, calls)}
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
    const auto source = thin_prepare_instance_poses(world, mesh_handle, state);
    if (source.kind == ThinPoseSourceKind::none) {
        throw std::runtime_error(${invalidCarrierMessage});
    }
    for (std::size_t i = 0; i < count; ++i) {
        const auto native_handle = pal::physics_body_create();
        state.handles[i] = native_handle;
        pal::physics_body_set_motion_type(native_handle, hk_motion);
        pal::physics_world_add_body(world.handle, native_handle, starts_asleep);
    }
    thin_set_instance_poses(state, source);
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
        throw std::runtime_error("#${teleportDisabledCode}");
    }
    const pal::PhysicsTransform pose{{position.x, position.y, position.z}, {rotation.x, rotation.y, rotation.z, rotation.w}};
    const bool finite =
        physics_is_finite_f32(pose.position[0]) && physics_is_finite_f32(pose.position[1]) && physics_is_finite_f32(pose.position[2]) &&
        physics_is_finite_f32(pose.rotation[0]) && physics_is_finite_f32(pose.rotation[1]) && physics_is_finite_f32(pose.rotation[2]) && physics_is_finite_f32(pose.rotation[3]);
    if (!finite) {
        std::fprintf(
            stderr,
            "Error: #%d (thin-instance teleport for \\"%s\\")\\n",
            ${teleportRangeCode},
            physics_node_label(*world.engine, body.node).c_str());
        return true;
    }
    if (!physics_is_unit_quat(pose.rotation)) {
        std::fprintf(
            stderr,
            "Error: #%d (thin-instance teleport for \\"%s\\")\\n",
            ${teleportRotationCode},
            physics_node_label(*world.engine, body.node).c_str());
        return true;
    }
    if (!thin_stage_matrices(world, *state, &pose)) {
        throw std::runtime_error(${invalidCarrierMessage});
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
