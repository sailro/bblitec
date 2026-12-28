import ts from "typescript";
import { sameSource, sameSyntax } from "../compiler/syntax.js";
import { recordAt } from "../compiler/record-access.js";
import { stringLiteral } from "../cpp-literals.js";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    bodyMembers,
    physicsTypeBindings,
} from "./physics-floating-origin-lowerer.js";
import { consoleWarnCpp, holdAnimatedBodyCpp } from "./physics-step-lowerer.js";
import type {
    PinnedBinding,
    PinnedCallSpelling,
    PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";

const modulePath = "src/physics/havok-thin-instances.ts";

/** Pinned statements the platform answers, each with the C++ it emits. */
type StatementArms = readonly (readonly [
    pinned: string,
    emit: (
        lowerer: PinnedNumericLowerer,
        statement: ts.Statement,
    ) => readonly string[],
])[];

const none = (): readonly string[] => [];

/**
 * The thin-instance pose transaction: `prepareCarrier`, `prepareInstancePoses`,
 * `setInstancePoses`, `stageInstanceMatrices`, `commitInstanceMatrices` and the
 * context's `sync`.
 *
 * The adapter is storage. `ThinPhysicsState` holds the pin's state and scratch
 * tuples; the carrier matrix stands for its own version and is always float32;
 * `ThinPoseSource` names which of the three arrays `source` is; an absent
 * `PoseRejection` is zero. The PAL's setters report no status, so
 * `nativeSucceeded` over one is true.
 */
export function lowerPhysicsThinPoses(
    context: LoweringContext,
    areaCalls: ReadonlyMap<string, PinnedCallSpelling>,
): string {
    const file = context.sourceFile(modulePath);
    const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
    const bool = (cpp: string): PinnedBinding => ({ cpp, type: "bool" });
    const opaque = (cpp: string, absentCpp?: string): PinnedBinding => ({
        cpp,
        type: "opaque",
        ...(absentCpp === undefined ? {} : { absentCpp }),
    });
    /** The carrier's world matrix, a float array the bodies read as numbers. */
    const carrierPort = (cpp: string, absentCpp?: string): PinnedBinding => ({
        ...opaque(cpp, absentCpp),
        indexedRead: (owner, index) =>
            `static_cast<double>(${owner}[static_cast<std::size_t>(${index})])`,
    });
    const numericMembers = (name: string): Map<string, number> =>
        context.numericObject(
            context.sourceFile("src/physics/physics-motion-types.ts"),
            name,
        );
    const sharedPorts: readonly (readonly [string, PinnedBinding])[] = [
        ...physicsTypeBindings(
            numericMembers("PhysicsMotionType"),
            numericMembers("PhysicsPrestepType"),
        ),
        ...["INVALID_PREFLIGHT", "NATIVE_REJECTION"].map(
            (name): [string, PinnedBinding] => [
                name,
                scalar(context.doubleLiteral(context.pinnedNumber(file, name))),
            ],
        ),
        ["handles.length", scalar("static_cast<double>(state.handles.size())")],
        [
            "prestep",
            {
                ...scalar("static_cast<double>(*prestep)"),
                absentCpp: "!prestep",
            },
        ],
        ["rejection", { ...scalar("rejection"), mutable: true }],
        ["mesh", opaque("mesh")],
        ["matrices", opaque("matrices")],
        ["action", bool("action")],
        ["raw", opaque("raw")],
        [
            "source",
            {
                ...opaque("source", "source.kind == ThinPoseSourceKind::none"),
                indexedRead: (owner, index) =>
                    `thin_pose_value(state, ${owner}, ${index})`,
            },
        ],
    ];
    const meshOf = (body: string): string =>
        `const auto mesh = std::get<MeshHandle>(${body}.node);`;
    const lower = (
        body: ts.Block,
        ports: readonly (readonly [string, PinnedBinding])[],
        arms: StatementArms,
        hooks: {
            readonly calls?: readonly (readonly [string, PinnedCallSpelling])[];
            readonly expressions?: Readonly<Record<string, string>>;
            readonly returns?: Readonly<Record<string, string>>;
        } = {},
    ): string => {
        const expected = arms.map(
            ([pinned]) =>
                ts.createSourceFile(
                    "thin-pose-statement.ts",
                    pinned,
                    ts.ScriptTarget.Latest,
                    true,
                ).statements[0]!,
        );
        const reached = new Set<number>();
        const spelled = (
            table: Readonly<Record<string, string>> | undefined,
            expression: ts.Expression,
        ): string | undefined =>
            Object.entries(table ?? {}).find(([pinned]) =>
                context.expressionMatchesShape(expression, pinned),
            )?.[1];
        const lowered = lowerPinnedBody(file, body.statements, {
            bindings: new Map([...sharedPorts, ...ports]),
            calls: new Map([...areaCalls, ...(hooks.calls ?? [])]),
            expression: (expression) => spelled(hooks.expressions, expression),
            returnValue: (expression, lowerer) =>
                expression === undefined
                    ? ""
                    : (spelled(hooks.returns, expression) ??
                      lowerer.expression(expression)),
            statement: (statement, lowerer, indent) => {
                const arm = expected.findIndex((shape) =>
                    sameSyntax(statement, shape),
                );
                if (arm < 0) return undefined;
                reached.add(arm);
                return arms[arm]![1](lowerer, statement).map(
                    (line) => indent + line,
                );
            },
        });
        for (const [index, [pinned]] of arms.entries())
            if (!reached.has(index))
                context.contractError(
                    body,
                    `Expected the thin-instance pose statement '${pinned}'.`,
                );
        return lowered;
    };
    const bodyOf = (name: string): ts.Block =>
        context.functionDeclaration(modulePath, name).declaration.body!;
    /** The loop index an adapted statement reads, in the emitted loop's spelling. */
    const loopIndex = (
        lowerer: PinnedNumericLowerer,
        statement: ts.Statement,
    ): string => {
        const index = context.findNodes(
            statement,
            (node): node is ts.Identifier =>
                ts.isIdentifier(node) && node.text === "i",
        )[0];
        return index
            ? lowerer.expression(index)
            : context.contractError(statement, "Expected the instance index.");
    };
    const rejectIfAccepted = (
        name: "INVALID_PREFLIGHT" | "NATIVE_REJECTION",
    ): StatementArms[number] => [
        `rejection ??= ${name};`,
        () => [
            `if (rejection == 0.0) rejection = ${context.doubleLiteral(context.pinnedNumber(file, name))};`,
        ],
    ];

    const prepareCarrier = lower(
        bodyOf("prepareCarrier"),
        [
            ["carrier", carrierPort("carrier")],
            ["state[0]", { cpp: "state.inverse", type: "f64-buffer" }],
            ["state[3]", { ...bool("state.carrier_identity"), mutable: true }],
            ["float32", bool("true")],
        ],
        [
            [
                "const carrier = mesh.worldMatrix;",
                () => [
                    "const auto carrier = mesh_world_matrix(*world.engine, mesh_record);",
                ],
            ],
            ["const version = mesh.worldMatrixVersion;", none],
            [
                "const float32 = usesFloat32Basis(carrier, mesh.thinInstances!.matrices);",
                none,
            ],
            ["state[1] = version;", () => ["state.carrier = carrier;"]],
            ["state[2] = float32;", none],
        ],
        {
            expressions: {
                "version !== state[1]": "state.carrier != carrier",
                // No width was cached before the first preparation.
                "float32 !== state[2]": "!state.carrier",
            },
            returns: { null: "false", carrier: "true" },
        },
    );

    const preparePoses = lower(
        bodyOf("prepareInstancePoses"),
        [
            ["count", scalar("static_cast<double>(state.handles.size())")],
            ["carrier", carrierPort("(*state.carrier)", "!prepared")],
            ["scratch", { cpp: "state.scratch", type: "f64-buffer" }],
        ],
        [
            ["const cache = poses[4];", none],
            [
                "const carrier = prepareCarrier(mesh, cache);",
                () => [
                    "const bool prepared = thin_prepare_carrier(world, state, mesh);",
                ],
            ],
            [
                "const action = prestep === PhysicsPrestepType.ACTION;",
                () => [
                    "const bool action = prestep == PhysicsPrestepType::ACTION;",
                ],
            ],
            [
                "const matrices = mesh.thinInstances!.matrices;",
                () => [
                    "const auto matrices = thin_matrices(world, physics_node(mesh));",
                ],
            ],
            ["const scratch = poses[3];", none],
            [
                "const source = action ? carrier : cache[3] ? matrices : scratch;",
                () => [
                    "const ThinPoseSource source{action ? ThinPoseSourceKind::carrier : state.carrier_identity ? ThinPoseSourceKind::matrices : ThinPoseSourceKind::scratch, matrices};",
                ],
            ],
        ],
        {
            expressions: {
                "source === scratch":
                    "source.kind == ThinPoseSourceKind::scratch",
            },
            returns: { null: "ThinPoseSource{}" },
        },
    );

    const setPoses = lower(
        bodyOf("setInstancePoses"),
        [
            ["handle", opaque("handle")],
            ["accepted", bool("accepted")],
            [
                "pendingActions",
                {
                    cpp: "(*pending_actions)",
                    type: "u8",
                    mutable: true,
                    absentCpp: "pending_actions == nullptr",
                },
            ],
        ],
        [
            [
                "const action = prestep === PhysicsPrestepType.ACTION;",
                () => [
                    "const bool action = prestep == PhysicsPrestepType::ACTION;",
                ],
            ],
            [
                "let rejection: PoseRejection | undefined = source ? undefined : INVALID_PREFLIGHT;",
                () => [
                    `double rejection = source.kind != ThinPoseSourceKind::none ? 0.0 : ${context.doubleLiteral(context.pinnedNumber(file, "INVALID_PREFLIGHT"))};`,
                ],
            ],
            [
                "const target = action && source && writeThinPose(source, 0, poses);",
                () => [
                    "const auto* target = action && source.kind != ThinPoseSourceKind::none ? &thin_write_source_pose(state, source, 0.0) : nullptr;",
                ],
            ],
            [
                'const submit = action ? "HP_Body_SetTargetQTransform" : "HP_Body_SetQTransform";',
                () => [
                    "const auto submit = action ? pal::physics_body_set_target_transform : pal::physics_body_set_transform;",
                ],
            ],
            [
                "const handle = handles[i];",
                (lowerer, statement) => [
                    `const auto handle = state.handles[static_cast<std::size_t>(${loopIndex(lowerer, statement)})];`,
                ],
            ],
            [
                "const accepted = source && nativeSucceeded(raw, raw[submit](handle, target || writeThinPose(source, i, poses, poses[2])));",
                (lowerer, statement) => [
                    "const bool accepted = source.kind != ThinPoseSourceKind::none;",
                    `if (accepted) submit(handle, target ? *target : thin_write_source_pose(state, source, ${loopIndex(lowerer, statement)}, &state.scales));`,
                ],
            ],
            rejectIfAccepted("NATIVE_REJECTION"),
        ],
        { calls: [["holdAnimatedBody", holdAnimatedBodyCpp]] },
    );

    const stage = lower(
        bodyOf("stageInstanceMatrices"),
        [],
        [
            [
                "const mesh = state[0].node as Mesh;",
                () => [meshOf("state.body")],
            ],
            ["const matrices = mesh.thinInstances!.matrices;", none],
            ["const handles = state[1];", none],
            ["const poses = state[3];", none],
            ["const scratch = poses[3];", none],
            [
                "stageInstanceMatrix(poses, i, transform ?? readNativePose(raw, handles[i]));",
                (lowerer, statement) => {
                    const index = loopIndex(lowerer, statement);
                    return [
                        `thin_stage_instance_matrix(state, ${index}, transform ? *transform : pal::physics_body_get_transform(state.handles[static_cast<std::size_t>(${index})]));`,
                    ];
                },
            ],
        ],
        {
            expressions: {
                "!prepareCarrier(mesh, poses[4])":
                    "!thin_prepare_carrier(world, state, mesh)",
            },
            returns: {
                "scratch.every(usesFloat32Basis(matrices) ? isFiniteFloat32 : Number.isFinite)":
                    "std::ranges::all_of(state.scratch, [f32 = thin_matrices_are_f32(world, state.body.node)](double value) { return f32 ? physics_is_finite_f32(value) : std::isfinite(value); })",
            },
        },
    );

    const commit = lower(
        bodyOf("commitInstanceMatrices"),
        [],
        [
            [
                "const mesh = state[0].node as Mesh;",
                () => [meshOf("state.body")],
            ],
            [
                "mesh.thinInstances!.matrices.set(state[3][3]);",
                () => [
                    "auto matrices = thin_matrices(world, state.body.node);",
                    'if (state.scratch.size() > matrices.size()) throw std::runtime_error("TypedArray set does not fit the target array.");',
                    "for (std::size_t i = 0; i < state.scratch.size(); ++i) matrices.store(i, state.scratch[i]);",
                ],
            ],
        ],
        {
            calls: [
                [
                    "flushThinInstances",
                    ([mesh]) => `flush_thin_instances(*world.engine, ${mesh})`,
                ],
            ],
        },
    );

    const syncMethod = context
        .returnObject(
            context.functionDeclaration(
                modulePath,
                "createHavokThinInstanceContext",
            ).declaration,
        )
        .properties.find((member) => sameSource(member.name, "sync"));
    if (!syncMethod || !ts.isMethodDeclaration(syncMethod) || !syncMethod.body)
        return context.contractError(file, "Expected the thin context's sync.");
    const sync = lower(
        syncMethod.body,
        [
            ...bodyMembers("body", "body"),
            [
                "body.node.name",
                {
                    cpp: "physics_node_label(*world.engine, body.node)",
                    type: "string",
                },
            ],
            ["state", opaque("(*state)", "state == nullptr")],
            ["state[4]", { ...bool("state->warned"), mutable: true }],
            [
                "state[5]",
                { ...scalar("state->rejected_prestep"), mutable: true },
            ],
            [
                "invalidCarrierMessage",
                {
                    cpp: `std::string(${stringLiteral(
                        context.stringValue(
                            context.variableInitializer(
                                file,
                                "invalidCarrierMessage",
                            ),
                            file,
                        ),
                    )})`,
                    type: "string",
                },
            ],
            ["reason", { cpp: "reason", type: "string" }],
        ],
        [
            [
                "const state = states.get(body._hkBody);",
                () => ["auto* state = thin_state(world, body.handle);"],
            ],
            [
                "let rejection: PoseRejection | undefined;",
                () => ["double rejection = 0.0;"],
            ],
            ["state[5] = undefined;", () => ["state->rejected_prestep = 0.0;"]],
            rejectIfAccepted("INVALID_PREFLIGHT"),
            ["const mesh = body.node as Mesh;", () => [meshOf("body")]],
            ["const handles = state[1];", none],
            ["const poses = state[3];", none],
            [
                "const source = prepareInstancePoses(mesh, handles.length, poses, prestep);",
                () => [
                    "const auto source = thin_prepare_instance_poses(world, mesh, *state, prestep);",
                ],
            ],
            [
                "rejection = setInstancePoses(raw, handles, source, poses, prestep, body.motionType === PhysicsMotionType.ANIMATED ? body._thinPendingActions : undefined);",
                () => [
                    "rejection = thin_set_instance_poses(*state, source, prestep, body.motion_type == PhysicsMotionType::ANIMATED ? &state->pending_actions : nullptr);",
                ],
            ],
            [
                'const reason = rejection === INVALID_PREFLIGHT ? invalidCarrierMessage : "Havok rejected an instance pose.";',
                (lowerer, statement) => {
                    const { condition, whenTrue, whenFalse } = (
                        statement as ts.VariableStatement
                    ).declarationList.declarations[0]!
                        .initializer as ts.ConditionalExpression;
                    return [
                        `const std::string reason = ${lowerer.truthTest(condition)} ? std::string(${lowerer.stringExpression(whenTrue)}) : std::string(${lowerer.stringExpression(whenFalse)});`,
                    ];
                },
            ],
            [
                'console.warn(`Physics sync for "${body.node.name}" failed. ${reason}`);',
                (lowerer, statement) => [
                    consoleWarnCpp(
                        lowerer,
                        (statement as ts.ExpressionStatement)
                            .expression as ts.CallExpression,
                    ),
                ],
            ],
        ],
        {
            calls: [
                [
                    "commitInstanceMatrices",
                    ([state]) => `thin_commit_matrices(world, ${state})`,
                ],
            ],
            expressions: {
                "stageInstanceMatrices(state, raw)":
                    "thin_stage_matrices(world, *state)",
            },
        },
    );

    return `// ${context.provenance(modulePath, "prepareCarrier")}
bool thin_prepare_carrier(PhysicsWorld& world, ThinPhysicsState& state, MeshHandle mesh) {
    const auto& mesh_record = ${recordAt("world.engine->meshes", "mesh")};
${prepareCarrier}
}
/** Which array holds the staged matrices; \`none\` when preparation refused them. */
enum class ThinPoseSourceKind { none, carrier, matrices, scratch };
struct ThinPoseSource {
    ThinPoseSourceKind kind = ThinPoseSourceKind::none;
    js::NumericArrayView matrices{};
};
double thin_pose_value(const ThinPhysicsState& state, const ThinPoseSource& source, double index) {
    const auto element = static_cast<std::size_t>(index);
    if (source.kind == ThinPoseSourceKind::carrier) return static_cast<double>((*state.carrier)[element]);
    return source.kind == ThinPoseSourceKind::matrices ? js::number_at(source.matrices, index) : state.scratch[element];
}
pal::PhysicsTransform& thin_write_source_pose(ThinPhysicsState& state, const ThinPoseSource& source, double index, std::vector<double>* scales = nullptr) {
    if (source.kind == ThinPoseSourceKind::carrier) return thin_write_pose(*state.carrier, index, state, scales);
    return source.kind == ThinPoseSourceKind::matrices ? thin_write_pose(source.matrices, index, state, scales)
                                                       : thin_write_pose(state.scratch, index, state, scales);
}
// ${context.provenance(modulePath, "prepareInstancePoses")}
ThinPoseSource thin_prepare_instance_poses(PhysicsWorld& world, MeshHandle mesh, ThinPhysicsState& state, std::optional<PhysicsPrestepType> prestep = std::nullopt) {
${preparePoses}
}
// ${context.provenance(modulePath, "setInstancePoses")}
double thin_set_instance_poses(ThinPhysicsState& state, const ThinPoseSource& source, std::optional<PhysicsPrestepType> prestep = std::nullopt, std::vector<std::uint8_t>* pending_actions = nullptr) {
${setPoses}
}
// ${context.provenance(modulePath, "stageInstanceMatrices")}
bool thin_stage_matrices(PhysicsWorld& world, ThinPhysicsState& state, const pal::PhysicsTransform* transform = nullptr) {
${stage}
}
// ${context.provenance(modulePath, "commitInstanceMatrices")}
void thin_commit_matrices(PhysicsWorld& world, ThinPhysicsState& state) {
${commit}
}
// ${context.provenance(modulePath, "createHavokThinInstanceContext")}
bool thin_sync(PhysicsWorld& world, const PhysicsBody& body, std::optional<PhysicsPrestepType> prestep = std::nullopt) {
${sync}
}`;
}
