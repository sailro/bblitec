import ts from "typescript";
import { sameSource } from "../compiler/syntax.js";
import type { LoweringContext } from "./context.js";
import { pinnedErrorCode } from "./pinned-error.js";
import {
    collectionBinding,
    type PinnedBinding,
    type PinnedCallSpelling,
    type PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";
import {
    answered,
    erased,
    lowerPinnedArms,
    type PinnedArmsScope,
} from "./pinned-statement-arms.js";

const modulePath = "src/physics/havok-thin-instances.ts";
const teleportModule = "src/physics/havok-thin-teleport.ts";

/** Pinned arrays the bodies index, and the native storage of each. */
const INDEXED: Readonly<Record<string, string>> = {
    handles: "state.handles",
    previous: "previous",
};

/**
 * The thin context's operations on whole bodies: `create`, `teleport`,
 * `mass`, `impulse` and the removal of the native bodies.
 *
 * A thin body's state is a `ThinPhysicsState` the world lists by its first
 * native handle; it holds the pin's handle list, scratch and flags, so the
 * statements that allocate or list those records are storage.
 */
export function lowerPhysicsThinBodies(
    context: LoweringContext,
    invalidCarrierMessage: string,
): string {
    const { declaration: factory } = context.functionDeclaration(
        modulePath,
        "createHavokThinInstanceContext",
    );
    const record = context.returnObject(factory);
    const method = (name: string): ts.MethodDeclaration => {
        const member = record.properties.find((property) =>
            sameSource(property.name, name),
        );
        return member && ts.isMethodDeclaration(member) && member.body
            ? member
            : context.contractError(
                  record,
                  `Expected thin context method '${name}'.`,
              );
    };
    const nested = (name: string): ts.FunctionDeclaration =>
        context
            .findNodes(factory, ts.isFunctionDeclaration)
            .find((node) => node.name?.text === name && node.body) ??
        context.contractError(factory, `Expected the nested ${name}.`);
    const opaque = (cpp: string, absentCpp?: string): PinnedBinding => ({
        cpp,
        type: "opaque",
        ...(absentCpp === undefined ? {} : { absentCpp }),
    });
    const vector = (name: string): [string, PinnedBinding] => [
        name,
        { cpp: name, type: "vec3" },
    ];
    /** `handles[i]`, and an array of lanes as the native record or tuple it fills. */
    const element = (
        expression: ts.Expression,
        lowerer: PinnedNumericLowerer,
    ): string | undefined => {
        if (ts.isArrayLiteralExpression(expression))
            return `{${expression.elements.map((lane) => lowerer.expression(lane)).join(", ")}}`;
        if (
            !ts.isElementAccessExpression(expression) ||
            !ts.isIdentifier(expression.expression)
        )
            return undefined;
        const storage = INDEXED[expression.expression.text];
        return storage
            ? `${storage}.at(static_cast<std::size_t>(${lowerer.expression(expression.argumentExpression)}))`
            : undefined;
    };
    const solver = (
        [
            ["HP_Body_SetMotionType", "pal::physics_body_set_motion_type"],
            ["HP_World_AddBody", "pal::physics_world_add_body"],
            ["HP_World_RemoveBody", "pal::physics_world_remove_body"],
            ["HP_Body_Release", "pal::physics_body_release"],
            ["HP_Body_SetQTransform", "pal::physics_body_set_transform"],
            ["HP_Body_ApplyImpulse", "pal::physics_body_apply_impulse"],
        ] as const
    ).flatMap(([name, native]) =>
        ["raw", "hknp"].map((owner): [string, PinnedCallSpelling] => [
            `${owner}.${name}`,
            (args) => `${native}(${args.join(", ")})`,
        ]),
    );
    const lower = (
        owner: ts.Node,
        statements: readonly ts.Statement[],
        scope: PinnedArmsScope,
    ): string =>
        lowerPinnedArms(context, owner, statements, {
            ...scope,
            bindings: [
                ["world", opaque("world")],
                ["raw", opaque("pal")],
                ["hknp", opaque("pal")],
                ["hkWorld", opaque("world.handle")],
                ["node", opaque("node")],
                ["body", opaque("body")],
                [
                    "handles",
                    {
                        ...collectionBinding("state.handles"),
                    },
                ],
                [
                    "handles.length",
                    {
                        cpp: "static_cast<double>(state.handles.size())",
                        type: "scalar",
                    },
                ],
                ["poses", opaque("state")],
                ["state", opaque("(*state)", "state == nullptr")],
                ...scope.bindings,
            ],
            calls: [
                ...solver,
                ["nativeSucceeded", ([, accepted]) => accepted!],
                ...(scope.calls ?? []),
            ],
            expression: (expression, lowerer) =>
                scope.expression?.(expression, lowerer) ??
                element(expression, lowerer),
        });
    const lookup = answered(
        "const state = states.get(body._hkBody);",
        "auto* const state = thin_state(world, body.handle);",
    );
    const provenance = (name: string, module = modulePath): string =>
        `// ${context.provenance(module, name)}`;

    const removal = (name: string): string => {
        const helper = nested(name);
        return lower(helper, helper.body!.statements, {
            bindings: [
                ["nativeWorld", opaque("native_world")],
                ["handles", collectionBinding("handles")],
            ],
            ...(name === "removeBodies"
                ? {
                      arms: [
                          erased("let result;"),
                          answered(
                              "result = raw.HP_World_RemoveBody(nativeWorld, nativeHandle);",
                              "pal::physics_world_remove_body(native_world, nativeHandle);",
                          ),
                          erased("return result;"),
                      ],
                  }
                : {}),
        });
    };
    const release = nested("release");

    const create = method("create");
    const creationError = context.functionDeclaration(
        "src/physics/havok-thin-creation-error.ts",
        "throwThinCreationError",
    ).declaration;
    const createBody = lower(create, create.body!.statements, {
        bindings: [
            ["thin", opaque("thin", "thin == nullptr")],
            [
                "thin.count",
                { cpp: "thin->thin_instances->count", type: "scalar" },
            ],
            ["motionType", opaque("motion_type")],
            ["startsAsleep", { cpp: "starts_asleep", type: "bool" }],
            [
                "source",
                opaque("source", "source.kind == ThinPoseSourceKind::none"),
            ],
            ["handle", opaque("handle")],
        ],
        calls: [
            ["nativeMotionType", ([, type]) => `pinned_motion_type(${type})`],
            [
                "createHavokBodyState",
                ([, node, type, handle]) =>
                    `create_havok_body_state(world, ${node}, ${type}, ${handle})`,
            ],
            [
                "removeBodies",
                ([nativeWorld, handles]) =>
                    `thin_remove_bodies(${nativeWorld}, ${handles})`,
            ],
            ["releaseBodies", ([handles]) => `thin_release_bodies(${handles})`],
        ],
        locals: {
            hkMotion: { type: "const pal::PhysicsMotionType" },
            body: { type: "const PhysicsBody" },
        },
        arms: [
            answered(
                "const thin = validate(node);",
                "thin_validate(world, node);",
                "const auto* const thin = thin_mesh(world, node);",
            ),
            answered(
                "const handles = new Array<any>(count);",
                "ThinPhysicsState state{};",
                "state.handles.resize(static_cast<std::size_t>(count));",
            ),
            answered(
                `const poses: PoseScratch = [
                    [[0, 0, 0], [0, 0, 0, 1]],
                    { x: 0, y: 0, z: 0, w: 1 },
                    new Float64Array(count * 3),
                    new Float64Array(count * 16),
                    [new Float64Array(16), undefined, false, false],
                ];`,
                "state.scales.resize(state.handles.size() * 3u);",
                "state.scratch.resize(state.handles.size() * 16u);",
                "state.inverse.resize(16u);",
            ),
            answered(
                "const source = prepareInstancePoses(node as Mesh, count, poses);",
                "const auto source = thin_prepare_instance_poses(world, std::get<MeshHandle>(node), state);",
            ),
            answered(
                "throw new Error(invalidCarrierMessage);",
                `throw std::runtime_error(${invalidCarrierMessage});`,
            ),
            [
                "const handle = (handles[i] = raw.HP_Body_Create()[1]);",
                (lowerer, statement) => {
                    const target = context
                        .findNodes(statement, ts.isElementAccessExpression)
                        .find((node) =>
                            sameSource(node.expression, "handles"),
                        )!;
                    return [
                        `const auto handle = ${lowerer.expression(target)} = pal::physics_body_create();`,
                    ];
                },
            ],
            answered(
                "throwThinCreationError(node.name);",
                `throw std::runtime_error("#${pinnedErrorCode(context, creationError)}");`,
            ),
            answered(
                "body._thinPendingActions = new Uint8Array(count);",
                "state.pending_actions.assign(state.handles.size(), std::uint8_t{0});",
            ),
            answered(
                "states.set(handles[0], [body, handles, [], poses, false, undefined]);",
                "state.body = body;",
                "world.thin_states.insert_or_assign(body.handle.value, std::move(state));",
            ),
        ],
        expressions: {
            "setInstancePoses(raw, handles, source, poses)":
                "thin_set_instance_poses(state, source)",
        },
        returns: { undefined: "std::nullopt" },
    });

    const teleport = method("teleport");
    const disabled = context.functionDeclaration(
        "src/physics/havok-thin-teleport-disabled.ts",
        "throwThinTeleportDisabled",
    ).declaration;
    const teleportBody = lower(teleport, teleport.body!.statements, {
        bindings: [
            [
                "teleportInstances",
                opaque("world.thin_teleport", "!world.thin_teleport"),
            ],
        ],
        arms: [
            lookup,
            answered(
                "throwThinTeleportDisabled();",
                `throw std::runtime_error("#${pinnedErrorCode(context, disabled)}");`,
            ),
            // Parented physics has no route, so a rejection only warns.
            answered(
                "teleportInstances(raw, state, position, rotation, !world._parent, stageInstanceMatrices, commitInstanceMatrices, invalidCarrierMessage);",
                "thin_teleport_instances(world, *state, position, rotation, true);",
            ),
        ],
    });
    const transaction = context.variableInitializer(
        context.sourceFile(teleportModule),
        "teleportThinInstances",
    );
    if (!ts.isArrowFunction(transaction) || !ts.isBlock(transaction.body))
        return context.contractError(
            transaction,
            "Expected teleportThinInstances to be an arrow with a body.",
        );
    const name = ["body.node.name", "name"].map(
        (pinned): [string, PinnedBinding] => [
            pinned,
            { cpp: "name", type: "string" },
        ],
    );
    const quaternion = ["x", "y", "z", "w"].map(
        (axis): [string, PinnedBinding] => [
            `rotation.${axis}`,
            { cpp: `rotation.${axis}`, type: "scalar" },
        ],
    );
    const transactionBody = lower(transaction, transaction.body.statements, {
        bindings: [
            ...name,
            vector("position"),
            ...quaternion,
            ["warnOnly", { cpp: "warn_only", type: "bool" }],
            ["state", opaque("state")],
        ],
        calls: [
            [
                "validateThinTeleportPose",
                ([, pose, warnOnly]) =>
                    `thin_validate_teleport_pose(name, ${pose}, ${warnOnly})`,
            ],
            [
                "stage",
                ([state, , pose]) =>
                    `thin_stage_matrices(world, ${state}, &${pose})`,
            ],
            ["commit", ([state]) => `thin_commit_matrices(world, ${state})`],
        ],
        locals: {
            pose: { type: "const pal::PhysicsTransform" },
            result: { type: "const bool", binding: { type: "bool" } },
        },
        arms: [
            answered(
                "const [body, handles] = state;",
                "const std::string name = physics_node_label(*world.engine, state.body.node);",
            ),
            answered(
                "throw new Error(invalidCarrierMessage);",
                `throw std::runtime_error(${invalidCarrierMessage});`,
            ),
            answered(
                "const previous = handles.map((handle) => hknp.HP_Body_GetQTransform(handle)[1]);",
                "std::vector<pal::PhysicsTransform> previous;",
                "previous.reserve(state.handles.size());",
                "for (const auto& handle : state.handles) previous.push_back(pal::physics_body_get_transform(handle));",
            ),
            // The PAL reports acceptance alone, so there is no code to name.
            erased("const code = String(result?.value ?? result);"),
            answered(
                'reportThinTeleportRejection(warnOnly, body.node.name, "native", code);',
                'thin_report_teleport_rejection(warn_only, name, "native");',
            ),
        ],
    });
    const validate = context.functionDeclaration(
        teleportModule,
        "validateThinTeleportPose",
    ).declaration;
    const report = context.functionDeclaration(
        teleportModule,
        "reportThinTeleportRejection",
    ).declaration;
    const validateBody = lower(validate, validate.body!.statements, {
        bindings: [
            ...name,
            ["warnOnly", { cpp: "warn_only", type: "bool" }],
            ["pose[1]", { cpp: "pose.rotation", type: "f64-buffer" }],
        ],
        calls: [
            ["isUnitQuaternion", ([q]) => `physics_is_unit_quat(${q})`],
            [
                "reportThinTeleportRejection",
                (args) => `thin_report_teleport_rejection(${args.join(", ")})`,
            ],
        ],
        expressions: {
            "!pose.every((part) => part.every(isFiniteFloat32))":
                "!(std::ranges::all_of(pose.position, physics_is_finite_f32) && std::ranges::all_of(pose.rotation, physics_is_finite_f32))",
        },
        returnValue: (expression, lowerer) => lowerer.truthTest(expression),
    });
    const reportBody = lower(report, report.body!.statements, {
        bindings: [
            ...name,
            ["reason", { cpp: "reason", type: "string" }],
            ["code", opaque("reason")],
        ],
        statement: (statement, lowerer, indent) => {
            if (!ts.isTryStatement(statement)) return undefined;
            const clause = statement.catchClause;
            if (!clause || statement.finallyBlock)
                return context.contractError(
                    statement,
                    "Expected the teleport diagnostic to be caught.",
                );
            context.assertStatementShapes(
                clause,
                clause.block.statements,
                `
                if (!warnOnly) { throw error; }
                console.warn(error);
                return false;
                `,
                "Teleport rejection diagnostic",
            );
            return [
                `${indent}try {`,
                ...lowerer.statements(
                    statement.tryBlock.statements,
                    `${indent}    `,
                ),
                `${indent}} catch (const std::exception& error) {`,
                `${indent}    if (!warn_only) throw;`,
                `${indent}    std::fprintf(stderr, "Error: %s (thin-instance teleport for \\"%s\\")\\n", error.what(), name.c_str());`,
                `${indent}    return false;`,
                `${indent}}`,
            ];
        },
    });

    const impulse = method("impulse");
    const impulseBody = lower(impulse, impulse.body!.statements, {
        bindings: [
            vector("impulse"),
            ["state[1]", collectionBinding("state->handles")],
            ["position", opaque("position")],
        ],
        locals: { value: { type: "const std::array<double, 3>" } },
        arms: [
            lookup,
            [
                "const [position] = readNativePose(raw, handle);",
                () => [
                    "const auto position = pal::physics_body_get_transform(handle).position;",
                ],
            ],
        ],
    });

    const mass = method("mass");
    const massBody = lower(mass, mass.body!.statements, {
        bindings: [
            ["advanced", opaque("world", "!world.thin_advanced")],
            ["properties", opaque("properties")],
            ["fallbackInertia", { cpp: "fallback_inertia", type: "scalar" }],
            ["state[1]", opaque("(*state)")],
        ],
        calls: [
            [
                "advanced.mass",
                ([, , state, properties, inertia]) =>
                    `thin_set_mass(${state}, ${properties}, ${inertia})`,
            ],
        ],
        arms: [lookup, erased("const advanced = world._thinAdvanced;")],
    });

    const handles = "const std::vector<pal::PhysicsBodyHandle>& handles";
    return `${provenance("removeBodies")}
void thin_remove_bodies(pal::PhysicsWorldHandle native_world, ${handles}) {
${removal("removeBodies")}
}
${provenance("releaseBodies")}
void thin_release_bodies(${handles}) {
${removal("releaseBodies")}
}
${provenance("release")}
void thin_release(PhysicsWorld& world, ThinPhysicsState state) {
${lower(release, release.body!.statements, {
    bindings: [],
    calls: [
        ["releaseBodies", ([released]) => `thin_release_bodies(${released})`],
    ],
    arms: [
        answered(
            "states.delete(handles[0]);",
            "world.thin_states.erase(state.handles.at(0).value);",
        ),
        erased("body._thinPendingActions = undefined;"),
        // The scaled shapes are owned by the state's own map.
        answered(
            "world._thinAdvanced?.releaseShapes(raw, handles);",
            "state.scaled_shapes.clear();",
        ),
    ],
})}
}
${provenance("create")}
std::optional<PhysicsBody> thin_create(PhysicsWorld& world, PhysicsNodeRef node, PhysicsMotionType motion_type, bool starts_asleep) {
${createBody}
}
${provenance("reportThinTeleportRejection", teleportModule)}
bool thin_report_teleport_rejection(bool warn_only, const std::string& name, std::string_view reason) {
${reportBody}
}
${provenance("validateThinTeleportPose", teleportModule)}
bool thin_validate_teleport_pose(const std::string& name, const pal::PhysicsTransform& pose, bool warn_only) {
${validateBody}
}
${provenance("teleportThinInstances", teleportModule)}
void thin_teleport_instances(PhysicsWorld& world, ThinPhysicsState& state, Vec3d position, Vec4d rotation, bool warn_only) {
${transactionBody}
}
${provenance("teleport")}
bool thin_teleport(PhysicsWorld& world, const PhysicsBody& body, Vec3d position, Vec4d rotation) {
${teleportBody}
}
${provenance("impulse")}
bool thin_impulse(PhysicsWorld& world, const PhysicsBody& body, Vec3d impulse) {
${impulseBody}
}
${provenance("mass")}
bool thin_mass(PhysicsWorld& world, const PhysicsBody& body, const PhysicsMassPropertyOverrides& properties, double fallback_inertia) {
${massBody}
}`;
}
