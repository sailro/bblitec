import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    absentBinding,
    opaqueElement,
    recordLiteralCpp,
    type PinnedBinding,
    type PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";
import {
    answered,
    bound,
    erased,
    lowerPinnedArms,
    type PinnedArmsScope,
    type PinnedLocal,
    type StatementArm,
} from "./pinned-statement-arms.js";
import { sameSource } from "../compiler/syntax.js";

const modulePath = "src/physics/havok-events.ts";
const havokModule = "src/physics/havok.ts";

/** The pinned event context owns deferred release and body resolution. */
export function lowerPhysicsEvents(
    context: LoweringContext,
    thin: boolean,
): string {
    const { file, declaration } = context.functionDeclaration(
        modulePath,
        "ensureHavokEventContext",
    );
    const initializer = context.variableInitializer(declaration, "context");
    if (!ts.isObjectLiteralExpression(initializer))
        return context.contractError(
            initializer,
            "Expected the Havok event context record.",
        );
    const binding = (
        cpp: string,
        type: PinnedBinding["type"] = "opaque",
    ): PinnedBinding => ({ cpp, type });
    const bindings = new Map<string, PinnedBinding>([
        ["draining", binding("events.draining", "bool")],
        [
            "removed",
            { ...binding("events.removed"), absentCpp: "!events.removed" },
        ],
        [
            "deferred",
            {
                ...binding("deferred"),
                absentCpp: "!deferred",
                elements: { range: "*deferred", element: opaqueElement },
            },
        ],
        ["nativeId", binding("native_id", "scalar")],
        ["body", binding("body")],
        ["body._hkBody", binding("body.handle")],
        ["body._hkBody[0]", binding("body.handle.value", "scalar")],
        ["handle", { ...binding("handle"), absentCpp: "handle.value == 0" }],
        ["handle[0]", binding("handle.value", "scalar")],
        ["count", { ...binding("(*count)", "scalar"), absentCpp: "!count" }],
    ]);
    const calls = new Map<string, (args: readonly string[]) => string>([
        ["Number", (args) => args[0]!],
        ["callback", (args) => `callback(${args.join(", ")})`],
        [
            "drop",
            (args) => `physics_events_drop(world, events, ${args.join(", ")})`,
        ],
        [
            "releaseRemoved",
            () => "physics_events_release_removed(world, events)",
        ],
        [
            "world._hknp.HP_Body_Release",
            (args) => `physics_release_native_body(world, ${args.join(", ")})`,
        ],
        ["bodiesByNativeId.clear", () => "events.bodies_by_native_id.clear()"],
    ]);
    const lowerStatements = (statements: readonly ts.Statement[]) =>
        lowerPinnedBody(file, statements, {
            bindings,
            calls,
            statement(statement, numeric, indent) {
                if (ts.isVariableStatement(statement)) {
                    const local = statement.declarationList.declarations[0]!;
                    if (sameSource(local.name, "deferred")) {
                        context.assertExpressionShape(
                            local.initializer!,
                            "removed",
                            "Deferred event body snapshot",
                        );
                        return [
                            `${indent}const auto deferred = std::move(events.removed);`,
                        ];
                    }
                    if (sameSource(local.name, "count")) {
                        context.assertExpressionShape(
                            local.initializer!,
                            "world._thin?.count(body)",
                            "Event instance count",
                        );
                        return [
                            `${indent}const std::optional<double> count = ${thin ? "thin_state(world, body.handle) ? std::optional<double>{static_cast<double>(thin_state(world, body.handle)->handles.size())} : std::nullopt" : "std::nullopt"};`,
                        ];
                    }
                    if (sameSource(local.name, "handle")) {
                        context.assertExpressionShape(
                            local.initializer!,
                            "world._thin!.instance(body, index)",
                            "Event instance identity",
                        );
                        return [
                            `${indent}const auto handle = ${thin ? `thin_state(world, body.handle)->handles.at(static_cast<std::size_t>(${numeric.expression(context.findNodes(local.initializer!, ts.isIdentifier).find((node) => node.text === "index")!)}))` : "pal::PhysicsBodyHandle{}"};`,
                        ];
                    }
                }
                if (ts.isExpressionStatement(statement)) {
                    if (
                        context.expressionMatchesShape(
                            statement.expression,
                            "removed = undefined",
                        )
                    )
                        return [`${indent}events.removed.reset();`];
                    if (
                        context.expressionMatchesShape(
                            statement.expression,
                            "(removed ??= []).push(body)",
                        )
                    )
                        return [
                            `${indent}(events.removed ? *events.removed : events.removed.emplace()).push_back(body);`,
                        ];
                }
                return undefined;
            },
            expression(expression, numeric) {
                if (ts.isArrayLiteralExpression(expression)) {
                    if (
                        context.expressionMatchesShape(
                            expression,
                            "[body, body._hkBody, 0]",
                        )
                    )
                        return "PhysicsBodyInstance{body, body.handle, 0}";
                    if (
                        context.expressionMatchesShape(
                            expression,
                            "[body, handle, index]",
                        )
                    )
                        return `PhysicsBodyInstance{body, handle, static_cast<double>(${numeric.expression(expression.elements[2]!)})}`;
                }
                if (
                    context.expressionMatchesShape(
                        expression,
                        "bodiesByNativeId.get(Number(nativeId)) ?? null",
                    )
                )
                    return "physics_event_lookup(events, native_id)";
                return undefined;
            },
            returnValue: (expression, numeric) =>
                expression ? numeric.expression(expression) : "",
        });
    const closure = (name: string) => {
        const value = context.variableInitializer(declaration, name);
        if (!ts.isArrowFunction(value) || !ts.isBlock(value.body))
            return context.contractError(
                value,
                `Expected event helper ${name}.`,
            );
        return value.body.statements;
    };
    const methods = (name: string) => {
        const method = initializer.properties.find((member) =>
            sameSource(member.name, name),
        );
        if (!method || !ts.isMethodDeclaration(method) || !method.body)
            return context.contractError(
                initializer,
                `Expected event context method ${name}.`,
            );
        return method.body.statements;
    };
    // The two callbacks adapt Map storage; their iteration remains the pinned helper's.
    context.assertStatementShapes(
        declaration,
        closure("add"),
        `forEachInstance(body, (nativeId, resolved) => bodiesByNativeId.set(nativeId, resolved));`,
        "Event map insertion",
    );
    context.assertStatementShapes(
        declaration,
        closure("drop"),
        `forEachInstance(body, (nativeId) => { if (bodiesByNativeId.get(nativeId)?.[0] === body) { bodiesByNativeId.delete(nativeId); } });`,
        "Event map identity-checked removal",
    );
    return `
std::optional<PhysicsBodyInstance> physics_event_lookup(const PhysicsEventState& events, double native_id) {
    const auto found = events.bodies_by_native_id.find(static_cast<std::uint32_t>(native_id));
    return found == events.bodies_by_native_id.end() ? std::nullopt : std::optional<PhysicsBodyInstance>{found->second};
}
template <typename Callback>
void physics_events_for_each([[maybe_unused]] PhysicsWorld& world, const PhysicsBody& body, Callback callback) {
${lowerStatements(closure("forEachInstance"))}
}
void physics_events_add(PhysicsWorld& world, PhysicsEventState& events, const PhysicsBody& body) {
    physics_events_for_each(world, body, [&](auto native_id, const PhysicsBodyInstance& resolved) {
        events.bodies_by_native_id.insert_or_assign(static_cast<std::uint32_t>(native_id), resolved);
    });
}
void physics_events_drop(PhysicsWorld& world, PhysicsEventState& events, const PhysicsBody& body) {
    physics_events_for_each(world, body, [&](auto native_id, const PhysicsBodyInstance&) {
        const auto found = events.bodies_by_native_id.find(static_cast<std::uint32_t>(native_id));
        if (found != events.bodies_by_native_id.end() && found->second.body.handle.value == body.handle.value) events.bodies_by_native_id.erase(found);
    });
}
void physics_events_release_removed(PhysicsWorld& world, PhysicsEventState& events) {
${lowerStatements(closure("releaseRemoved"))}
}
${[
    ["begin", "void", ""],
    ["end", "void", ""],
    ["remove", "bool", ", const PhysicsBody& body"],
    ["resolve", "std::optional<PhysicsBodyInstance>", ", double native_id"],
    ["dispose", "void", ""],
]
    .map(
        ([name, result, parameters]) =>
            `${result} physics_events_${name}([[maybe_unused]] PhysicsWorld& world, PhysicsEventState& events${parameters}) {\n${lowerStatements(methods(name!))}\n}`,
    )
    .join("\n")}
void ensure_physics_events(PhysicsWorld& world) {
    if (world.events) return;
    world.events.emplace();
    for (const auto& body : world.bodies) physics_events_add(world, *world.events, body);
}`;
}

/** Snapshot and finally semantics from the pinned after-step block. */
export function lowerPhysicsAfterStep(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        "src/physics/havok.ts",
        "_stepWorld",
    );
    const statement = declaration.body?.statements.find(
        (node) =>
            ts.isIfStatement(node) &&
            context.expressionMatchesShape(node.expression, "world._afterStep"),
    );
    if (!statement)
        return context.contractError(
            declaration,
            "Expected the after-step dispatch block.",
        );
    const body = lowerPinnedBody(file, [statement], {
        bindings: new Map<string, PinnedBinding>([
            [
                "world._afterStep",
                {
                    cpp: "world.after_step",
                    type: "opaque",
                    absentCpp: "world.after_step.empty()",
                },
            ],
            [
                "cbs.length",
                {
                    cpp: "static_cast<double>(callbacks.size())",
                    type: "scalar",
                },
            ],
            ["dt", { cpp: "dt", type: "scalar" }],
            ["world._disposed", { cpp: "world.disposed", type: "bool" }],
        ]),
        calls: new Map(),
        statement(node, _lowerer, indent) {
            if (ts.isVariableStatement(node)) {
                const local = node.declarationList.declarations[0];
                if (local !== undefined && sameSource(local.name, "cbs")) {
                    context.assertExpressionShape(
                        local.initializer!,
                        "world._afterStep.slice()",
                        "After-step callback snapshot",
                    );
                    return [
                        `${indent}const auto callbacks = world.after_step;`,
                    ];
                }
                if (local !== undefined && sameSource(local.name, "events")) {
                    context.assertExpressionShape(
                        local.initializer!,
                        "world._events",
                        "After-step event context snapshot",
                    );
                    return [
                        `${indent}auto* const events = world.events ? &*world.events : nullptr;`,
                    ];
                }
            }
            if (ts.isExpressionStatement(node)) {
                for (const operation of ["begin", "end"]) {
                    if (
                        context.expressionMatchesShape(
                            node.expression,
                            `events?.${operation}()`,
                        )
                    ) {
                        return [
                            `${indent}if (events) physics_events_${operation}(world, *events);`,
                        ];
                    }
                }
            }
            return undefined;
        },
        expression(expression, lowerer) {
            if (ts.isCallExpression(expression)) {
                const callee = context.unwrapExpression(expression.expression);
                if (
                    ts.isElementAccessExpression(callee) &&
                    sameSource(callee.expression, "cbs")
                ) {
                    return `callbacks.at(static_cast<std::size_t>(${lowerer.expression(callee.argumentExpression)}))->operator()(${lowerer.expression(expression.arguments[0]!)})`;
                }
            }
            return undefined;
        },
    });
    return `void physics_dispatch_after_step(PhysicsWorld& world, double dt) {\n${body}\n}`;
}

/** `addr`'s successor in the event stream the solver filled, or none. */
const nextEvent = "addr = addr == &stream.back() ? nullptr : addr + 1;";

/** The cursor over an event stream, null past its end. */
const cursor = (pinned: string): readonly [string, PinnedBinding] => [
    pinned,
    { cpp: "addr", type: "opaque", absentCpp: "addr == nullptr" },
];

const lanes = (record: string): string[] =>
    ["0", "1", "2"].map((lane) => `addr->${record}[${lane}]`);

/**
 * Registration and drain of the contact and trigger streams:
 * `onPhysicsAfterStep`, `assertNoFloatingOrigin`, `onPhysicsCollision`,
 * `onPhysicsTrigger`, `drainTriggerEvents` and `registerTriggerDrain`.
 *
 * The pin walks the solver's heap by address; `addr` is that cursor over the
 * PAL's decoded records, and each integer or float offset is the field the
 * record holds it in.
 */
export function lowerPhysicsEventStreams(
    context: LoweringContext,
    options: { readonly trigger: boolean; readonly floatingOrigin: boolean },
): string {
    const collisionModule = "src/physics/havok-collision.ts";
    const triggerModule = "src/physics/havok-trigger.ts";
    const world: readonly (readonly [string, PinnedBinding])[] = [
        ["world", { cpp: "world", type: "opaque" }],
        ["world._disposed", { cpp: "world.disposed", type: "bool" }],
        [
            "world._fo",
            options.floatingOrigin
                ? { cpp: "world.fo", type: "opaque", absentCpp: "!world.fo" }
                : absentBinding("undefined"),
        ],
    ];
    const lower = (
        module: string,
        name: string,
        scope: PinnedArmsScope,
    ): string => {
        const { declaration } = context.functionDeclaration(module, name);
        return lowerPinnedArms(
            context,
            declaration,
            declaration.body!.statements,
            { ...scope, bindings: [...world, ...scope.bindings] },
        );
    };
    const refuse = (api: string): StatementArm =>
        options.floatingOrigin
            ? answered(
                  `assertNoFloatingOrigin(world, "${api}");`,
                  `assert_no_floating_origin(world, "${api}");`,
              )
            : erased(`assertNoFloatingOrigin(world, "${api}");`);
    /** `onPhysicsAfterStep(world, () => { … });` as a native registration. */
    const afterStepHook = (
        statement: ts.Statement,
        lowerer: PinnedNumericLowerer,
        indent: string,
    ): readonly string[] | undefined => {
        if (!ts.isExpressionStatement(statement)) return undefined;
        const call = statement.expression;
        if (
            !ts.isCallExpression(call) ||
            !sameSource(call.expression, "onPhysicsAfterStep") ||
            call.arguments.length !== 2
        )
            return undefined;
        const [target, hook] = call.arguments;
        if (
            !sameSource(target, "world") ||
            !ts.isArrowFunction(hook!) ||
            !ts.isBlock(hook.body)
        )
            return undefined;
        // The world owns its hooks, so one may name it by reference.
        return [
            `${indent}on_physics_after_step(world, std::make_shared<std::function<void(double)>>([&world](double) {`,
            ...lowerer.statements(hook.body.statements, `${indent}    `),
            `${indent}}));`,
        ];
    };
    const fields: Readonly<Record<keyof typeof COLLISION_FIELDS, string>> =
        COLLISION_FIELDS;
    const collision = lower(collisionModule, "onPhysicsCollision", {
        bindings: [
            ["cb", { cpp: "std::move(callback)", type: "opaque" }],
            [
                "world._collision",
                {
                    cpp: "world.collision_callbacks",
                    type: "opaque",
                    absentCpp: "world.collision_callbacks.empty()",
                },
            ],
            [
                "startedValue",
                {
                    cpp: "pal::PhysicsCollisionEventType::started",
                    type: "opaque",
                },
            ],
            [
                "continuedValue",
                {
                    cpp: "pal::PhysicsCollisionEventType::continued",
                    type: "opaque",
                },
            ],
            [
                "collision.callbacks.length",
                {
                    cpp: "static_cast<double>(world.collision_callbacks.size())",
                    type: "scalar",
                },
            ],
        ],
        calls: [
            [
                "world._collision.callbacks.push",
                ([callback]) =>
                    `world.collision_callbacks.push_back(${callback})`,
            ],
        ],
        arms: [
            refuse("onPhysicsCollision"),
            erased("const hknp = world._hknp;"),
            answered(
                "const events = ensureHavokEventContext(world);",
                "ensure_physics_events(world);",
            ),
            erased(
                "const startedValue = hknp.EventType.COLLISION_STARTED.value;",
            ),
            erased(
                "const continuedValue = hknp.EventType.COLLISION_CONTINUED.value;",
            ),
            erased("const collision = { callbacks: [cb] };"),
            answered(
                "world._collision = collision;",
                "world.collision_callbacks.push_back(std::move(callback));",
            ),
            bound(
                "let addr = hknp.HP_World_GetCollisionEvents(world._hkWorld)[1];",
                [cursor("addr")],
                "const auto& stream = pal::physics_world_collision_events(world.handle);",
                "const pal::PhysicsCollisionEvent* addr = stream.empty() ? nullptr : stream.data();",
            ),
            erased("const intBuf = new Int32Array(hknp.HEAPU8.buffer, addr);"),
            erased(
                "const floatBuf = new Float32Array(hknp.HEAPU8.buffer, addr);",
            ),
            bound("const type = intBuf[0];", [
                ["type", { cpp: "addr->type", type: "opaque" }],
            ]),
            erased("const offA = 2;"),
            erased("const offB = 18;"),
            answered(
                "addr = hknp.HP_World_GetNextCollisionEvent(world._hkWorld, addr);",
                nextEvent,
            ),
        ],
        locals: {
            ...Object.fromEntries(
                ["bodyA", "bodyB"].map((name): [string, PinnedLocal] => [
                    name,
                    {
                        type: "const std::optional<PhysicsBodyInstance>",
                        binding: { absentCpp: `!${name}`, absentValue: "null" },
                        members: [
                            [
                                `${name}[0]`,
                                { cpp: `${name}->body`, type: "opaque" },
                            ],
                            [
                                `${name}[2]`,
                                { cpp: `${name}->index`, type: "scalar" },
                            ],
                        ],
                    },
                ]),
            ),
            info: { type: "const PhysicsCollisionInfo" },
        },
        expressions: Object.fromEntries([
            ...(
                [
                    ["intBuf[offA]!", "collider_identity"],
                    ["intBuf[offB]!", "collided_against_identity"],
                ] as const
            ).map(([pinned, identity]) => [
                `events.resolve(${pinned})`,
                `physics_events_resolve(world, *world.events, addr->${identity})`,
            ]),
            ...(
                [
                    ["offA", 8, "point"],
                    ["offB", 8, "point_other"],
                    ["offA", 11, "normal"],
                ] as const
            ).flatMap(([base, first, record]) =>
                lanes(record).map((cpp, lane) => [
                    `floatBuf[${base} + ${first + lane}]!`,
                    cpp,
                ]),
            ),
            ["floatBuf[offB + 13 + 3]!", "addr->impulse"],
        ]) as Record<string, string>,
        recordLiteral: recordLiteralCpp,
        statement: afterStepHook,
        expression: (expression, lowerer) => {
            if (
                ts.isStringLiteral(expression) &&
                ["STARTED", "CONTINUED", "FINISHED"].includes(expression.text)
            )
                return `PhysicsCollisionType::${expression.text}`;
            if (
                ts.isObjectLiteralExpression(expression) &&
                expression.properties.some((property) =>
                    sameSource(property.name, "collider"),
                )
            ) {
                const names = expression.properties.map((property) =>
                    property.name && ts.isIdentifier(property.name)
                        ? property.name.text
                        : "",
                );
                if (
                    names.length !== Object.keys(fields).length ||
                    names.some((name) => !(name in fields))
                )
                    return context.contractError(
                        expression,
                        `The native collision record knows [${Object.keys(fields).join(", ")}].`,
                    );
                return `{${Object.entries(fields)
                    .map(
                        ([pinned, field]) =>
                            `.${field} = ${lowerer.expression(context.propertyInitializer(expression, pinned))}`,
                    )
                    .join(", ")}}`;
            }
            if (!ts.isCallExpression(expression)) return undefined;
            const callee = context.unwrapExpression(expression.expression);
            if (
                !ts.isElementAccessExpression(callee) ||
                !sameSource(callee.expression, "collision.callbacks")
            )
                return undefined;
            // A copy: the handler may register another one.
            return `std::function{world.collision_callbacks.at(static_cast<std::size_t>(${lowerer.expression(callee.argumentExpression)}))}(${expression.arguments.map((argument) => lowerer.expression(argument)).join(", ")})`;
        },
    });
    const trigger = options.trigger
        ? `${triggerCpp(context, triggerModule, lower, refuse)}
`
        : "";
    return `${
        options.floatingOrigin
            ? `// ${context.provenance(modulePath, "assertNoFloatingOrigin")}
static void assert_no_floating_origin(const PhysicsWorld& world, [[maybe_unused]] const char* api) {
${lower(modulePath, "assertNoFloatingOrigin", { bindings: [["api", { cpp: "api", type: "opaque" }]] })}
}
`
            : ""
    }// ${context.provenance(havokModule, "onPhysicsAfterStep")}
static void on_physics_after_step(PhysicsWorld& world, PhysicsAfterStep cb) {
${lower(havokModule, "onPhysicsAfterStep", {
    bindings: [],
    arms: [
        answered(
            "(world._afterStep ??= []).push(cb);",
            "world.after_step.push_back(std::move(cb));",
        ),
    ],
})}
}
void on_physics_after_step(PhysicsWorldHandle handle, std::function<void(double)> callback) {
    on_physics_after_step(physics_world_record(handle), std::make_shared<std::function<void(double)>>(std::move(callback)));
}
// ${context.provenance(collisionModule, "onPhysicsCollision")}
void on_physics_collision(PhysicsWorldHandle handle, std::function<void(const PhysicsCollisionInfo&)> callback) {
    PhysicsWorld& world = physics_world_record(handle);
${collision}
}
${trigger}`;
}

/** Each `PhysicsCollisionInfo` member and the native field it fills, in the struct's order. */
const COLLISION_FIELDS = {
    type: "type",
    point: "point",
    normal: "normal",
    impulse: "impulse",
    collider: "collider",
    colliderIndex: "collider_index",
    collidedAgainst: "collided_against",
    collidedAgainstIndex: "collided_against_index",
    distance: "distance",
} as const;

/** `havok-trigger.ts`: the shape flag, the drain and its registration. */
function triggerCpp(
    context: LoweringContext,
    module: string,
    lower: (module: string, name: string, scope: PinnedArmsScope) => string,
    refuse: (api: string) => StatementArm,
): string {
    const disposer = context.returnedExpression(module, "registerTriggerDrain");
    if (!ts.isArrowFunction(disposer) || !ts.isBlock(disposer.body))
        return context.contractError(
            disposer,
            "Expected registerTriggerDrain to return its disposer.",
        );
    const detach = lowerPinnedArms(
        context,
        disposer,
        disposer.body.statements,
        {
            bindings: [["callbacks", { cpp: "callbacks", type: "opaque" }]],
            arms: [
                answered(
                    "callbacks!.splice(index, 1);",
                    "js::array_splice_one(callbacks, index);",
                ),
                answered(
                    "const callbacks = world._afterStep;",
                    "auto& callbacks = world->after_step;",
                ),
            ],
            expressions: {
                "callbacks?.indexOf(drain) ?? -1":
                    "js::array_index_of(callbacks, drain)",
            },
        },
    );
    return `// ${context.provenance(module, "setPhysicsShapeIsTrigger")}
void set_physics_shape_is_trigger([[maybe_unused]] PhysicsWorldHandle world, PhysicsShape shape, bool is_trigger) {
${lower(module, "setPhysicsShapeIsTrigger", {
    bindings: [
        ["shape._hkShape", { cpp: "shape.handle", type: "opaque" }],
        ["isTrigger", { cpp: "is_trigger", type: "bool" }],
    ],
    calls: [
        [
            "world._hknp.HP_Shape_SetTrigger",
            (args) => `pal::physics_shape_set_trigger(${args.join(", ")})`,
        ],
    ],
})}
}
// ${context.provenance(module, "drainTriggerEvents")}
template <typename Callback>
static void drain_trigger_events(PhysicsWorld& world, const Callback& callback) {
${lower(module, "drainTriggerEvents", {
    bindings: [
        cursor("address"),
        [
            "TRIGGER_ENTERED",
            { cpp: "pal::PhysicsTriggerEventType::entered", type: "opaque" },
        ],
        [
            "TRIGGER_EXITED",
            { cpp: "pal::PhysicsTriggerEventType::exited", type: "opaque" },
        ],
        ["event[0]", { cpp: "addr->type", type: "opaque" }],
    ],
    // The two body identities the pin passes on are `onPhysicsTriggerBodies`'s.
    calls: [["cb", ([type]) => `callback(${type})`]],
    locals: {
        type: {
            type: "const std::optional<PhysicsTriggerType>",
            binding: { cpp: "*type", absentCpp: "!type", absentValue: "null" },
        },
    },
    arms: [
        erased("const hknp = world._hknp;"),
        answered(
            "let address = hknp.HP_World_GetTriggerEvents(world._hkWorld)[1];",
            "const auto& stream = pal::physics_world_trigger_events(world.handle);",
            "const pal::PhysicsTriggerEvent* addr = stream.empty() ? nullptr : stream.data();",
        ),
        erased("const event = new Int32Array(hknp.HEAPU8.buffer, address);"),
        answered(
            "address = hknp.HP_World_GetNextTriggerEvent(world._hkWorld, address);",
            nextEvent,
        ),
    ],
    expressions: { "event[2]!": "", "event[6]!": "" },
    expression: (expression) => {
        if (expression.kind === ts.SyntaxKind.NullKeyword)
            return "std::optional<PhysicsTriggerType>{}";
        return ts.isStringLiteral(expression)
            ? `std::optional{PhysicsTriggerType::${expression.text}}`
            : undefined;
    },
})}
}
// ${context.provenance(module, "registerTriggerDrain")}
static js::Callback<void()> register_trigger_drain(PhysicsWorldHandle handle, PhysicsAfterStep drain) {
    on_physics_after_step(physics_world_record(handle), drain);
    return [owner = std::move(handle.ownership), drain = std::move(drain)] {
        const auto world = owner.lock();
        if (!world) return;
${detach}
    };
}
// ${context.provenance(module, "onPhysicsTrigger")}
js::Callback<void()> on_physics_trigger(PhysicsWorldHandle handle, std::function<void(const PhysicsTriggerInfo&)> callback) {
    PhysicsWorld& world = physics_world_record(handle);
${lower(module, "onPhysicsTrigger", {
    bindings: [],
    arms: [refuse("onPhysicsTrigger")],
    returns: {
        "registerTriggerDrain(world, () => drainTriggerEvents(world, (type) => cb({ type })))":
            "register_trigger_drain(handle, std::make_shared<std::function<void(double)>>([&world, callback = std::move(callback)](double) { drain_trigger_events(world, [&](PhysicsTriggerType type) { callback(PhysicsTriggerInfo{type}); }); }))",
    },
})}
}`;
}
