import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    absentBinding,
    type PinnedBinding,
    type PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";
import {
    bodyMembers,
    physicsTypeBindings,
    transformMembers,
} from "./physics-floating-origin-lowerer.js";
import { sameSource } from "../compiler/syntax.js";

const havokModule = "src/physics/havok.ts";
const nativePoseModule = "src/physics/havok-native-pose.ts";

/** The clamp `_stepWorld` and `worldStepSeconds` share, under the pin's name. */
const maxStep: readonly [string, PinnedBinding] = [
    "MAX_STEP_MS",
    { cpp: "physics_max_step_ms", type: "scalar" },
];

const fixedDelta: readonly [string, PinnedBinding] = [
    "world._fixedDeltaMs",
    { cpp: "world.fixed_delta_ms", type: "scalar" },
];

/** The one declaration of a single-declaration `const` statement. */
function soleLocal(
    statement: ts.Statement,
): ts.VariableDeclaration | undefined {
    return ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.length === 1
        ? statement.declarationList.declarations[0]
        : undefined;
}

/**
 * `worldStepSeconds`: the world's own step, then the scene's, then the
 * engine's last delta, under the gate and the clamp the step itself applies.
 */
export function lowerPhysicsStepSeconds(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        havokModule,
        "worldStepSeconds",
    );
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings: new Map<string, PinnedBinding>([
            maxStep,
            fixedDelta,
            [
                "scene.fixedDeltaMs",
                { cpp: "world.scene->fixed_delta_ms", type: "scalar" },
            ],
            [
                "scene.surface.engine._currentDelta",
                { cpp: "world.engine_delta_ms", type: "scalar" },
            ],
        ]),
        calls: new Map(),
        // `const scene = world._scene`: read where a member of it is.
        statement: (statement) => {
            const local = soleLocal(statement);
            return local?.initializer &&
                sameSource(local.name, "scene") &&
                context.expressionMatchesShape(
                    local.initializer,
                    "world._scene",
                )
                ? []
                : undefined;
        },
        returnValue: (expression, lowerer) => lowerer.expression(expression!),
    });
    return `// ${context.provenance(havokModule, "worldStepSeconds")}
[[nodiscard]] double world_step_seconds(const PhysicsWorld& world) {
${body}
}`;
}

/** `holdAnimatedBody(hknp, handle)`: the current pose as the next target. */
export function holdAnimatedBodyCpp([, handle]: readonly string[]): string {
    return `pal::physics_body_set_target_transform(${handle}, pal::physics_body_get_transform(${handle}))`;
}

/** `console.warn(message)`, on the diagnostic stream. */
export function consoleWarnCpp(
    lowerer: PinnedNumericLowerer,
    call: ts.CallExpression,
): string {
    return `std::fprintf(stderr, "%s\\n", (${lowerer.stringExpression(call.arguments[0]!)}).c_str());`;
}

/**
 * `submitPrestep` and `settleAnimatedPrestep`: a node pose submitted as a
 * teleport or as an ACTION target. The PAL's setters report no failure, so
 * the solver's own rejection is the pose check in front of them.
 */
export function lowerPhysicsPrestepSubmission(
    context: LoweringContext,
    motionTypes: ReadonlyMap<string, number>,
    prestepTypes: ReadonlyMap<string, number>,
): string {
    const { declaration: hold } = context.functionDeclaration(
        nativePoseModule,
        "holdAnimatedBody",
    );
    context.assertStatementShapes(
        hold,
        hold.body!.statements,
        "hknp.HP_Body_SetTargetQTransform(handle, readNativePose(hknp, handle));",
        "Animated body hold",
    );
    const bindings = (): Map<string, PinnedBinding> =>
        new Map<string, PinnedBinding>([
            ...physicsTypeBindings(motionTypes, prestepTypes),
            ...bodyMembers("body", "body"),
            [
                "body.node.name",
                {
                    cpp: "physics_node_label(engine, body.node)",
                    type: "string",
                },
            ],
            [
                "body._actionVelocityPending",
                { cpp: "body.action_velocity_pending", type: "bool" },
            ],
            // `body._world._hknp`: the PAL is the solver module.
            ["body._world._hknp", { cpp: "hknp", type: "opaque" }],
            ["hknp", { cpp: "hknp", type: "opaque" }],
            ["accepted", { cpp: "accepted", type: "bool" }],
            ...transformMembers("pose", "pose"),
            [
                "regionLimit",
                {
                    cpp: "(*region_limit)",
                    type: "scalar",
                    absentCpp: "!region_limit",
                },
            ],
        ]);
    const calls = new Map<string, (args: readonly string[]) => string>([
        ["holdAnimatedBody", holdAnimatedBodyCpp],
        [
            "settleAnimatedPrestep",
            (args) => `settle_animated_prestep(${args.join(", ")})`,
        ],
        ["isNativePose", ([pose]) => `physics_is_native_pose(${pose})`],
        [
            "hknp.HP_Body_SetQTransform",
            ([handle, pose]) =>
                `pal::physics_body_set_transform(${handle}, ${pose})`,
        ],
        [
            "hknp.HP_Body_SetTargetQTransform",
            ([handle, pose]) =>
                `pal::physics_body_set_target_transform(${handle}, ${pose})`,
        ],
        ["nativeSucceeded", ([, submitted]) => `(${submitted}, true)`],
        ["warned.has", () => "body.action_rejected_warned"],
    ]);
    const lower = (symbol: string): string => {
        const { file, declaration } = context.functionDeclaration(
            nativePoseModule,
            symbol,
        );
        return lowerPinnedBody(file, declaration.body!.statements, {
            bindings: bindings(),
            calls,
            statement: (statement, lowerer, indent) => {
                const local = soleLocal(statement);
                if (local?.initializer && ts.isIdentifier(local.name)) {
                    // The body's own record keeps what the pin's WeakSet does.
                    if (
                        context.expressionMatchesShape(
                            local.initializer,
                            "(rejectedActionBodies ??= new WeakSet())",
                        )
                    )
                        return [];
                    if (
                        ts.isCallExpression(local.initializer) &&
                        sameSource(
                            local.initializer.expression,
                            "nativeSucceeded",
                        )
                    ) {
                        const value = lowerer.expression(local.initializer);
                        lowerer.bindLocal(local.name, {
                            cpp: local.name.text,
                            type: "bool",
                        });
                        return [
                            `${indent}const bool ${local.name.text} = ${value};`,
                        ];
                    }
                    return undefined;
                }
                if (!ts.isExpressionStatement(statement)) return undefined;
                const call = statement.expression;
                if (
                    context.expressionMatchesShape(
                        call,
                        "rejectedActionBodies?.delete(body)",
                    )
                )
                    return [`${indent}body.action_rejected_warned = false;`];
                if (context.expressionMatchesShape(call, "warned.add(body)"))
                    return [`${indent}body.action_rejected_warned = true;`];
                if (
                    ts.isCallExpression(call) &&
                    sameSource(call.expression, "console.warn") &&
                    call.arguments.length === 1
                )
                    return [indent + consoleWarnCpp(lowerer, call)];
                return undefined;
            },
        });
    };
    return `// ${context.provenance(nativePoseModule, "settleAnimatedPrestep")}
void settle_animated_prestep(PhysicsBody& body, bool accepted) {
${lower("settleAnimatedPrestep")}
}
// ${context.provenance(nativePoseModule, "submitPrestep")}
void submit_prestep(
    const Engine& engine,
    PhysicsBody& body,
    const pal::PhysicsTransform& pose,
    std::optional<double> region_limit = std::nullopt) {
${lower("submitPrestep")}
}`;
}

/**
 * `_stepWorld`, whole: the gate, the clamp, the two body phases around the
 * solver step, and the after-step hooks. The profile clocks around those
 * phases are this port's.
 */
export function lowerPhysicsWorldStep(
    context: LoweringContext,
    motionTypes: ReadonlyMap<string, number>,
    prestepTypes: ReadonlyMap<string, number>,
    floatingOrigin: boolean,
): string {
    const { file, declaration } = context.functionDeclaration(
        havokModule,
        "_stepWorld",
    );
    const stepped =
        "solved = profile ? ProfileClock::now() : ProfileClock::time_point{};";
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings: new Map<string, PinnedBinding>([
            maxStep,
            fixedDelta,
            ...physicsTypeBindings(motionTypes, prestepTypes),
            ["world", { cpp: "world", type: "opaque" }],
            ["hknp", { cpp: "hknp", type: "opaque" }],
            ["world._disposed", { cpp: "world.disposed", type: "bool" }],
            ["deltaMs", { cpp: "delta_ms", type: "scalar" }],
            [
                "world._fo",
                floatingOrigin
                    ? {
                          cpp: "world.fo",
                          type: "opaque",
                          absentCpp: "!world.fo",
                      }
                    : absentBinding("undefined"),
            ],
        ]),
        calls: new Map<string, (args: readonly string[]) => string>([
            [
                "_syncNodeToBody",
                ([, target]) => `sync_node_to_body(*world.engine, ${target})`,
            ],
            [
                "_syncBodyToNode",
                ([, target]) => `sync_body_to_node(*world.engine, ${target})`,
            ],
        ]),
        statement: (statement, lowerer, indent) => {
            const local = soleLocal(statement);
            if (local?.initializer && ts.isObjectBindingPattern(local.name)) {
                context.assertStatementShapes(
                    declaration,
                    [statement],
                    "const { _hknp: hknp, _hkWorld: hkWorld, _bodies: bodies } = world;",
                    "Stepped world members",
                );
                lowerer.bindPorts(
                    [
                        ["bodies", { cpp: "world.bodies", type: "opaque" }],
                        [
                            "bodies.length",
                            {
                                cpp: "static_cast<double>(world.bodies.size())",
                                type: "scalar",
                            },
                        ],
                    ],
                    declaration.body!,
                );
                return [];
            }
            if (
                local?.initializer &&
                ts.isIdentifier(local.name) &&
                context.expressionMatchesShape(local.initializer, "bodies[i]")
            ) {
                const name = local.name.text;
                const index = lowerer.expression(
                    (
                        context.unwrapExpression(
                            local.initializer,
                        ) as ts.ElementAccessExpression
                    ).argumentExpression,
                );
                lowerer.bindPorts(bodyMembers(name, name), local);
                return [
                    `${indent}PhysicsBody& ${name} = world.bodies[static_cast<std::size_t>(${index})];`,
                ];
            }
            if (ts.isExpressionStatement(statement)) {
                if (
                    context.expressionMatchesShape(
                        statement.expression,
                        "hknp.HP_World_Step(hkWorld, dt)",
                    )
                )
                    return [
                        `${indent}pal::physics_world_step(world.handle, dt);`,
                        `${indent}${stepped}`,
                    ];
                if (
                    context.expressionMatchesShape(
                        statement.expression,
                        "world._fo.step(world, dt)",
                    )
                )
                    return [
                        `${indent}fo_step_world(world, dt);`,
                        `${indent}${stepped}`,
                    ];
            }
            // Parented physics (`enableHavokParentedPhysics`) has no route, so
            // no parent sync answers in the place of the loop.
            if (
                ts.isIfStatement(statement) &&
                !statement.elseStatement &&
                ts.isBlock(statement.thenStatement) &&
                context.expressionMatchesShape(
                    statement.expression,
                    "!world._parent?.syncDynamicBodies(bodies, _syncBodyToNode, hknp)",
                )
            )
                return lowerer.statements(
                    statement.thenStatement.statements,
                    indent,
                );
            // The hooks and their event scope are `lowerPhysicsAfterStep`'s.
            if (
                ts.isIfStatement(statement) &&
                context.expressionMatchesShape(
                    statement.expression,
                    "world._afterStep",
                )
            )
                return [
                    `${indent}const auto synchronized = profile ? ProfileClock::now() : ProfileClock::time_point{};`,
                    `${indent}physics_dispatch_after_step(world, dt);`,
                ];
            return undefined;
        },
    });
    return `// ${context.provenance(havokModule, "_stepWorld")}
void step_world(PhysicsWorld& world, double delta_ms) {
    // The engine record carries no \`_currentDelta\`: the renderer's delta
    // reaches the physics layer here, and \`world_step_seconds\` applies the
    // pin's gate and clamp to it.
    world.engine_delta_ms = delta_ms;
    const bool profile = pal::physics_cpu_profile_enabled();
    using ProfileClock = std::chrono::steady_clock;
    const auto started = profile ? ProfileClock::now() : ProfileClock::time_point{};
    ProfileClock::time_point solved{};
${body}
    if (profile) {
        static thread_local unsigned long long frame = 0;
        if (frame++ % 30 == 0) {
            const auto finished = ProfileClock::now();
            std::fprintf(stderr, "[cpu][physics-source] frame=%llu step_ms=%.3f sync_ms=%.3f after_ms=%.3f events=%zu\\n",
                frame - 1,
                std::chrono::duration<double, std::milli>(solved - started).count(),
                std::chrono::duration<double, std::milli>(synchronized - solved).count(),
                std::chrono::duration<double, std::milli>(finished - synchronized).count(),
                pal::physics_world_collision_events(world.handle).size());
        }
    }
}`;
}
