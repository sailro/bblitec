import type { PinnedCallSpelling } from "./pinned-numeric-lowerer.js";
/**
 * `havok-floating-origin.ts`, translated from its own bodies.
 *
 * A floating-origin world simulates far-apart bodies in separate regions,
 * each a solver world with a fixed origin; a body is stored at
 * `worldPosition - origin` and its node keeps true world coordinates. The
 * region lookup and creation, placement, the per-frame re-regioning with its
 * hysteresis and look-ahead, the region step and both sync directions, the
 * reclaim walk and the gravity dispatch are the pinned functions lowered
 * through the numeric translator.
 *
 * What this module supplies is the platform around them, each boundary
 * named by the statement it replaces:
 *
 *  - The solver. Every `hknp.HP_*` call is the PAL call of the same name;
 *    the tuple results the pin indexes (`HP_World_Create()[1]`,
 *    `HP_Body_GetQTransform(...)[1]`) are the PAL's typed results.
 *  - Identity. A region is a heap record held through `std::shared_ptr`, so
 *    the pin's object identity (`next === current`, `Set<WorldRegion>`)
 *    survives the region list growing and `_gcRegions` splicing it.
 *  - The node. A body's node lives in one of two arenas; its pose is read
 *    through `physics_node_pose` and written through the two setters below.
 *  - The module's shape. `createHavokFloatingOriginContext` returns seven hook
 *    functions beside the region state because `havok.ts` reaches the module
 *    through a dynamic import; one translation unit links them, so the
 *    record carries the state and the hooks are these functions.
 */
import { posix } from "node:path";
import ts from "typescript";
import { PinnedRecordModel, type MemberSpec } from "./pinned-record-lowerer.js";
import type { LoweringContext } from "./context.js";
import {
    lowerPinnedFunctionParts,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import {
    absentBinding,
    collectionBinding,
    recordLiteralCpp,
    type PinnedBinding,
    type PinnedNumericLowerer,
    type PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";
import {
    bindingElementKey,
    variableKind,
    sameSource,
    isOneOfSources,
    propertyPath,
} from "../compiler/syntax.js";

export const havokFloatingOriginModule = "src/physics/havok-floating-origin.ts";
const havokModule = "src/physics/havok.ts";

const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });

/** The pinned functions this module lowers, by their native names. */
const FLOATING_ORIGIN_FUNCTIONS: ReadonlyMap<string, string> = new Map([
    ["_inRange", "fo_in_range"],
    ["_toRegion", "fo_to_region"],
    ["_nodeWorldQTransform", "fo_node_world_q_transform"],
    ["_findRegion", "find_region"],
    ["_createRegion", "create_region"],
    ["_getOrCreateRegion", "get_or_create_region"],
    ["_setRegionTransform", "fo_set_region_transform"],
    ["_setTransform", "fo_set_transform"],
    ["_syncBodyToNode", "fo_sync_body_to_node"],
    ["_syncNodeToBody", "fo_sync_node_to_body"],
    ["_placeBody", "place_body"],
    ["_reRegionBody", "re_region_body"],
    ["_gcRegions", "gc_regions"],
    ["_step", "fo_step_world"],
    ["_setGravity", "fo_set_gravity"],
    [
        "createHavokFloatingOriginContext",
        "create_havok_floating_origin_context",
    ],
]);

function nativeName(pinned: string): string {
    const name = FLOATING_ORIGIN_FUNCTIONS.get(pinned);
    if (!name)
        throw new Error(`No native floating-origin function '${pinned}'.`);
    return name;
}

/**
 * The hooks the context record names, by the pinned expression each one is.
 * `placeBody`, `step`, `setGravity`, and `setTransform` are reached; the rest
 * have no admitted caller, so they are named here and lowered nowhere.
 */
const CONTEXT_HOOKS: ReadonlyMap<string, string> = new Map([
    [
        "placeBody",
        "(world, body, startsAsleep) => _placeBody(world, body, startsAsleep, regionPose)",
    ],
    ["step", "(world, dt) => _step(world, dt, regionPose)"],
    ["setGravity", "_setGravity"],
    ["getRegionGravity", "_getRegionGravity"],
    ["setVelocityLimits", "_setVelocityLimits"],
    [
        "setTransform",
        "(world, body, pose, check) => _setTransform(world, body, pose, regionPose, check)",
    ],
    ["dispose", "_dispose"],
]);

/** Native solver and storage ports on the pin's checked state records. */
export function floatingOriginStructs(context: LoweringContext): string {
    const native = (field: string, cpp: string): [string, MemberSpec] => [
        field,
        { field, shape: { kind: "native", cpp } },
    ];
    const model = new PinnedRecordModel(
        context,
        context.program.modules([havokFloatingOriginModule]),
        {
            records: [
                {
                    pinned: ["WorldRegion"],
                    cpp: "PhysicsRegion",
                    reference: true,
                    members: new Map([
                        native("_world", "pal::PhysicsWorldHandle"),
                        native("origin", "Vec3d"),
                        native("gravity", "std::array<double, 3>"),
                    ]),
                },
                {
                    pinned: ["HavokFloatingOriginContext"],
                    cpp: "PhysicsFloatingOrigin",
                    reference: false,
                    members: new Map([
                        native(
                            "regions",
                            "std::vector<std::shared_ptr<PhysicsRegion>>",
                        ),
                        native("gravity", "std::array<double, 3>"),
                    ]),
                    omit: new Map(
                        [...CONTEXT_HOOKS.keys()].map((name) => [
                            name,
                            "The lowered module function supplies this hook.",
                        ]),
                    ),
                },
            ],
            values: new Map(),
            adapters: new Map(),
        },
    );
    return model.structs(["WorldRegion", "HavokFloatingOriginContext"]);
}

/**
 * A region value's binding and its members, through a `shared_ptr`. A
 * member read goes through `physics_region`, which refuses a missing region
 * the way the pin's own read of `undefined.origin` throws.
 */
function regionMembers(pinned: string, cpp: string): [string, PinnedBinding][] {
    const record = `physics_region(${cpp})`;
    return [
        [pinned, { cpp, type: "opaque", absentCpp: `${cpp} == nullptr` }],
        [`${pinned}.origin`, { cpp: `${record}.origin`, type: "vec3" }],
        [`${pinned}._world`, { cpp: `${record}._world`, type: "opaque" }],
        [`${pinned}.gravity`, { cpp: `${record}.gravity`, type: "f64-buffer" }],
    ];
}

/** A region list, walked one region record at a time. */
function regionList(cpp: string): PinnedBinding {
    return collectionBinding(
        cpp,
        (element) => new Map(regionMembers(element, element)),
    );
}

/** A body record's members, on the lvalue `cpp`. */
function bodyMembers(pinned: string, cpp: string): [string, PinnedBinding][] {
    return [
        [pinned, { cpp, type: "opaque" }],
        [`${pinned}._hkBody`, { cpp: `${cpp}.handle`, type: "opaque" }],
        [`${pinned}.node`, { cpp: `${cpp}.node`, type: "opaque" }],
        [`${pinned}._world`, { cpp: "(*body.owner.lock())", type: "opaque" }],
        [
            `${pinned}.motionType`,
            scalar(`static_cast<double>(${cpp}.motion_type)`),
        ],
        [
            `${pinned}._prestepType`,
            scalar(`static_cast<double>(${cpp}.prestep_type)`),
        ],
        [`${pinned}._preStep`, { cpp: `${cpp}.pre_step`, type: "bool" }],
        [`${pinned}._teleportRegion`, absentBinding("undefined")],
        ...regionMembers(`${pinned}._region`, `${cpp}.region`),
        // `body._region!.origin`: the same member under the pin's assertion.
        ...regionMembers(`${pinned}._region!`, `${cpp}.region`),
    ];
}

/** A `pal::PhysicsTransform` binding and its `[0]`/`[1]` lanes. */
function transformMembers(
    pinned: string,
    cpp: string,
    mutable = false,
): [string, PinnedBinding][] {
    return [
        [pinned, { cpp, type: "opaque" }],
        [
            `${pinned}[0]`,
            {
                cpp: `${cpp}.position`,
                type: "f64-buffer",
                ...(mutable ? { mutable: true } : {}),
            },
        ],
        [
            `${pinned}[1]`,
            {
                cpp: `${cpp}.rotation`,
                type: "f64-buffer",
                ...(mutable ? { mutable: true } : {}),
            },
        ],
    ];
}

/** The world's floating-origin context; an absent one throws where the pin's read would. */
const FLOATING_ORIGIN = "bbl::js::present(world.fo)";

/** The world record's members the module reads. */
function worldMembers(): [string, PinnedBinding][] {
    const fo = (pinned: string): [string, PinnedBinding][] => [
        [
            pinned,
            { cpp: FLOATING_ORIGIN, type: "opaque", absentCpp: "!world.fo" },
        ],
        [`${pinned}.radius`, scalar(`${FLOATING_ORIGIN}.radius`)],
        [
            `${pinned}.gravity`,
            { cpp: `${FLOATING_ORIGIN}.gravity`, type: "f64-buffer" },
        ],
        [`${pinned}.regions`, regionList(`${FLOATING_ORIGIN}.regions`)],
        [
            `${pinned}.regions.length`,
            scalar(`static_cast<double>(${FLOATING_ORIGIN}.regions.size())`),
        ],
    ];
    return [
        ...fo("world._fo"),
        ...fo("world._fo!"),
        ["world._parent", absentBinding("undefined")],
        // The solver module is the PAL, reached by name.
        ["world._hknp", { cpp: "pal", type: "opaque" }],
        ["world._hkWorld", { cpp: "world.handle", type: "opaque" }],
        ["world._gravity", { cpp: "world.gravity", type: "f64-buffer" }],
        ["world._bodies", { cpp: "world.bodies", type: "opaque" }],
        [
            "world._bodies.length",
            scalar("static_cast<double>(world.bodies.size())"),
        ],
    ];
}

/** `fo` as a parameter (`_findRegion`). */
function contextMembers(): [string, PinnedBinding][] {
    return [
        ["fo.radius", scalar("fo.radius")],
        ["fo.gravity", { cpp: "fo.gravity", type: "f64-buffer" }],
        ["fo.regions", regionList("fo.regions")],
    ];
}

/** The record lists the bodies index, by their native spelling. */
const RECORD_LISTS: ReadonlyMap<string, "body" | "region"> = new Map([
    ["world.bodies", "body" as const],
    [`${FLOATING_ORIGIN}.regions`, "region" as const],
    ["fo.regions", "region" as const],
]);

/** The pinned spellings of those lists the bodies index. */
const RECORD_LIST_NAMES: ReadonlySet<string> = new Set([
    "bodies",
    "regions",
    "world._bodies",
]);

/** The PAL call each `hknp.HP_*` the module makes stands for. */
const PAL_CALLS: ReadonlyMap<string, string> = new Map([
    ["HP_World_AddBody", "pal::physics_world_add_body"],
    ["HP_World_RemoveBody", "pal::physics_world_remove_body"],
    ["HP_World_Step", "pal::physics_world_step"],
    ["HP_World_SetGravity", "pal::physics_world_set_gravity"],
    ["HP_World_SetSpeedLimit", "pal::physics_world_set_speed_limit"],
    ["HP_World_Release", "pal::physics_world_release"],
    ["HP_Body_SetLinearVelocity", "pal::physics_body_set_linear_velocity"],
    ["HP_Body_SetAngularVelocity", "pal::physics_body_set_angular_velocity"],
    ["HP_Body_SetQTransform", "pal::physics_body_set_transform"],
]);

/** The PAL result a tuple-returning `hknp.HP_*` call's declaration binds. */
const PAL_RESULTS: ReadonlyMap<
    string,
    {
        /** How the pin reads the result: whole, or its `[1]` payload. */
        indexed: boolean;
        cpp: (args: readonly string[]) => string;
        type: string;
        members: (name: string) => [string, PinnedBinding][];
    }
> = new Map([
    [
        "HP_World_Create",
        {
            indexed: true,
            cpp: () => "pal::physics_world_create()",
            type: "pal::PhysicsWorldHandle",
            members: (name) => [[name, { cpp: name, type: "opaque" }]],
        },
    ],
    [
        "HP_World_GetSpeedLimit",
        {
            indexed: false,
            cpp: (args) => `pal::physics_world_get_speed_limit(${args[0]})`,
            type: "pal::PhysicsSpeedLimit",
            members: (name) => [
                [`${name}[1]`, scalar(`${name}.max_linear`)],
                [`${name}[2]`, scalar(`${name}.max_angular`)],
            ],
        },
    ],
    [
        "HP_Body_GetQTransform",
        {
            indexed: true,
            cpp: (args) => `pal::physics_body_get_transform(${args[0]})`,
            type: "pal::PhysicsTransform",
            members: (name) => transformMembers(name, name),
        },
    ],
    [
        "HP_Body_GetLinearVelocity",
        {
            indexed: true,
            cpp: (args) => `pal::physics_body_get_linear_velocity(${args[0]})`,
            type: "std::array<double, 3>",
            members: (name) => [[name, { cpp: name, type: "f64-buffer" }]],
        },
    ],
    [
        "HP_Body_GetAngularVelocity",
        {
            indexed: true,
            cpp: (args) => `pal::physics_body_get_angular_velocity(${args[0]})`,
            type: "std::array<double, 3>",
            members: (name) => [[name, { cpp: name, type: "f64-buffer" }]],
        },
    ],
]);

/** `hknp.HP_Name(...)`, whatever local holds the solver module. */
function solverCall(
    node: ts.Expression,
): { name: string; call: ts.CallExpression } | undefined {
    const call = ts.isElementAccessExpression(node) ? node.expression : node;
    if (
        !ts.isCallExpression(call) ||
        !ts.isPropertyAccessExpression(call.expression) ||
        !call.expression.name.text.startsWith("HP_") ||
        !isOneOfSources(call.expression.expression, ["hknp", "world._hknp"])
    ) {
        return undefined;
    }
    return { name: call.expression.name.text, call };
}

/**
 * The scope every body shares: the record bindings, the solver and the
 * module's own functions as calls, and the statements and expressions the
 * platform answers. `engine` is how the body reaches the engine its nodes
 * live in.
 */
function floatingOriginScope(
    context: LoweringContext,
    engine: string,
    motionTypes: ReadonlyMap<string, number>,
    prestepTypes: ReadonlyMap<string, number>,
    extra: readonly [string, PinnedBinding][] = [],
): {
    memberBindings: Map<string, PinnedBinding>;
    calls: Map<string, (args: readonly string[]) => string>;
    methods: NonNullable<PinnedNumericScope["methods"]>;
    statement: NonNullable<PinnedNumericScope["statement"]>;
    expression: NonNullable<PinnedNumericScope["expression"]>;
    vec3Literal: NonNullable<PinnedNumericScope["vec3Literal"]>;
    recordLiteral: NonNullable<PinnedNumericScope["recordLiteral"]>;
} {
    const memberBindings = new Map<string, PinnedBinding>([
        ...worldMembers(),
        ...contextMembers(),
        ...bodyMembers("body", "body"),
        // The pin's `as const` motion and prestep types, compared as the
        // numbers they are; the native enumerators carry the same values.
        ...[...motionTypes].map(([member, value]): [string, PinnedBinding] => [
            `PhysicsMotionType.${member}`,
            { ...scalar(`${value}.0`), staticNumber: value },
        ]),
        ...[...prestepTypes].map(([member, value]): [string, PinnedBinding] => [
            `PhysicsPrestepType.${member}`,
            { ...scalar(`${value}.0`), staticNumber: value },
        ]),
        ...extra,
    ]);
    const calls = new Map<string, PinnedCallSpelling>();
    for (const [pinned, native] of FLOATING_ORIGIN_FUNCTIONS) {
        calls.set(pinned, (args) => `${native}(${args.join(", ")})`);
    }
    // `_syncBodyToNode` and `_syncNodeToBody` take the solver module first;
    // natively they take the engine their node lives in instead.
    calls.set(
        "_syncBodyToNode",
        (args) => `${nativeName("_syncBodyToNode")}(${engine}, ${args[1]})`,
    );
    calls.set(
        "_syncNodeToBody",
        (args) =>
            `${nativeName("_syncNodeToBody")}(${engine}, ${args.slice(1).join(", ")})`,
    );
    // `_setTransform` omits the optional 5th `check` callback in the unparented path.
    calls.set(
        "_setTransform",
        (args) =>
            `${nativeName("_setTransform")}(${args.slice(0, 4).join(", ")})`,
    );
    for (const [name, pal] of PAL_CALLS) {
        for (const owner of ["hknp", "world._hknp"]) {
            calls.set(
                `${owner}.${name}`,
                (args) => `${pal}(${args.join(", ")})`,
            );
        }
    }
    const listElement = (
        node: ts.Expression,
        lowerer: PinnedNumericLowerer,
    ): { cpp: string; kind: "body" | "region" } | undefined => {
        const access = context.unwrapExpression(node);
        if (
            !ts.isElementAccessExpression(access) ||
            !isOneOfSources(access.expression, RECORD_LIST_NAMES)
        ) {
            return undefined;
        }
        const owner = lowerer.expression(access.expression);
        const kind = RECORD_LISTS.get(owner);
        return kind
            ? {
                  cpp: `${owner}[static_cast<std::size_t>(${lowerer.expression(access.argumentExpression)})]`,
                  kind,
              }
            : undefined;
    };
    const expression: NonNullable<PinnedNumericScope["expression"]> = (
        node,
        lowerer,
    ) => {
        if (
            ts.isElementAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            ["bodies", "regions"].includes(node.expression.text)
        ) {
            return listElement(node, lowerer)?.cpp;
        }
        // `regions[i]!._world` and `world._bodies[i]!._region!`: a member
        // of a record read in place.
        if (ts.isPropertyAccessExpression(node)) {
            const element = listElement(node.expression, lowerer);
            if (!element) return undefined;
            const member = node.name.text;
            if (element.kind === "region" && member === "_world") {
                return `${element.cpp}->_world`;
            }
            if (element.kind === "body" && member === "_region") {
                return `${element.cpp}.region`;
            }
            return context.contractError(
                node,
                `Expected a floating-origin body to read '${member}' off ` +
                    "a record it binds.",
            );
        }
        // `used.has(region)`: set membership by identity.
        if (
            ts.isCallExpression(node) &&
            sameSource(node.expression, "used.has") &&
            node.arguments.length === 1
        ) {
            return `used.contains(${lowerer.expression(node.arguments[0]!)}.get())`;
        }
        // `destination?.origin ?? { x, y, z }`: nullable region origin fallback.
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
            ts.isPropertyAccessExpression(node.left) &&
            node.left.questionDotToken &&
            node.left.name.text === "origin"
        ) {
            const owner = lowerer.expression(node.left.expression);
            return `(${owner} ? ${owner}->origin : ${lowerer.expression(node.right)})`;
        }
        // `destination ?? _createRegion(world, origin)` or `_findRegion(...) ?? _createRegion(...)`.
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
            ts.isCallExpression(context.unwrapExpression(node.right)) &&
            sameSource(
                (context.unwrapExpression(node.right) as ts.CallExpression)
                    .expression,
                "_createRegion",
            )
        ) {
            return `([&]() { const auto found = ${lowerer.expression(node.left)}; return found ? found : ${lowerer.expression(node.right)}; }())`;
        }
        // `linearVelocity ?? hknp.HP_Body_GetLinearVelocity(handle)[1]`: optional velocity fallback.
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
            sameSource(node.left, "linearVelocity")
        ) {
            const right = context.unwrapExpression(node.right);
            const solver = solverCall(right);
            if (!solver || solver.name !== "HP_Body_GetLinearVelocity") {
                return context.contractError(
                    node,
                    "Expected linearVelocity fallback to read HP_Body_GetLinearVelocity.",
                );
            }
            const args = solver.call.arguments.map((a) =>
                lowerer.expression(a),
            );
            return `(linearVelocity ? *linearVelocity : pal::physics_body_get_linear_velocity(${args.join(", ")}))`;
        }
        // `[[wx, wy, wz], pose[1]!]`: a `pal::PhysicsTransform` pair passed to `_setRegionTransform`.
        if (
            ts.isArrayLiteralExpression(node) &&
            node.elements.length === 2 &&
            ts.isArrayLiteralExpression(
                context.unwrapExpression(node.elements[0]!),
            )
        ) {
            const pos = context.unwrapExpression(
                node.elements[0]!,
            ) as ts.ArrayLiteralExpression;
            if (pos.elements.length !== 3) {
                return context.contractError(
                    pos,
                    "Expected a 3-lane position array.",
                );
            }
            const posCpp = pos.elements
                .map((e) => lowerer.expression(e))
                .join(", ");
            return `pal::PhysicsTransform{{${posCpp}}, ${lowerer.expression(node.elements[1]!)}}`;
        }
        // `world._parent?.read(node)`: unparented path always returns absent.
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            sameSource(node.expression.expression, "world._parent") &&
            node.expression.name.text === "read"
        ) {
            return "std::nullopt";
        }
        return undefined;
    };
    const statement: NonNullable<PinnedNumericScope["statement"]> = (
        node,
        lowerer,
        indent,
    ) =>
        ts.isVariableStatement(node)
            ? declaration(context, node, lowerer, indent, engine)
            : ts.isIfStatement(node)
              ? ifStatement(context, node, lowerer, indent)
              : ts.isExpressionStatement(node)
                ? expressionStatement(context, node, lowerer, indent, engine)
                : undefined;
    return {
        memberBindings,
        calls,
        methods: new Map([
            [
                "push",
                (receiver: string, args: readonly string[]) =>
                    `${receiver}.push_back(${args.join(", ")})`,
            ],
        ]),
        statement,
        expression,
        vec3Literal: (x, y, z) => `Vec3d{${x}, ${y}, ${z}}`,
        recordLiteral: recordLiteralCpp,
    };
}

/** Platform-owned `if` statements in `havok-floating-origin.ts`. */
function ifStatement(
    context: LoweringContext,
    node: ts.IfStatement,
    lowerer: PinnedNumericLowerer,
    indent: string,
): readonly string[] | undefined {
    // `if (!world._parent?.syncDynamicBodies(bodies, _syncBodyToNode, hknp)) { ... }`:
    // parented physics is not enabled natively, so always execute the fallback body.
    if (
        context.expressionMatchesShape(
            node.expression,
            "!world._parent?.syncDynamicBodies(bodies, _syncBodyToNode, hknp)",
        )
    ) {
        const inner = ts.isBlock(node.thenStatement)
            ? node.thenStatement.statements
            : [node.thenStatement];
        return lowerer.statements(inner, indent);
    }
    // `if (!check?.(body, destination, origin, localPose, _createRegion, _setRegionTransform)) { ... }`:
    // checked region teleport callback is absent in the unparented path.
    if (
        context.expressionMatchesShape(
            node.expression,
            "!check?.(body, destination, origin, localPose, _createRegion, _setRegionTransform)",
        )
    ) {
        const inner = ts.isBlock(node.thenStatement)
            ? node.thenStatement.statements
            : [node.thenStatement];
        return lowerer.statements(inner, indent);
    }
    // `if (pose) { return pose; }` after `const pose = world._parent?.read(node)`.
    if (
        sameSource(node.expression, "pose") &&
        ts.isBlock(node.thenStatement) &&
        node.thenStatement.statements.length === 1 &&
        ts.isReturnStatement(node.thenStatement.statements[0]!) &&
        sameSource(node.thenStatement.statements[0].expression, "pose")
    ) {
        return [];
    }
    // `if (result === "unparented") { ... }` after `world._parent?.write(...) ?? "unparented"`.
    if (
        context.expressionMatchesShape(
            node.expression,
            'result === "unparented"',
        )
    ) {
        const inner = ts.isBlock(node.thenStatement)
            ? node.thenStatement.statements
            : [node.thenStatement];
        return lowerer.statements(inner, indent);
    }
    return undefined;
}

/** A declaration the platform answers, or undefined for an ordinary one. */
function declaration(
    context: LoweringContext,
    node: ts.VariableStatement,
    lowerer: PinnedNumericLowerer,
    indent: string,
    engine: string,
): readonly string[] | undefined {
    const [entry, ...rest] = node.declarationList.declarations;
    if (!entry || rest.length > 0) {
        return undefined;
    }
    const constant = variableKind(node.declarationList) === "const";
    const qualifier = constant ? "const " : "";
    const initializer = entry.initializer
        ? context.unwrapExpression(entry.initializer)
        : undefined;
    if (!initializer) return undefined;
    const bind = (bindings: readonly [string, PinnedBinding][]): void => {
        lowerer.bindPorts(bindings, entry);
    };
    // `const [x, y, z] = pose[0]!`
    if (ts.isArrayBindingPattern(entry.name)) {
        const elements = entry.name.elements;
        if (
            elements.length === 3 &&
            elements.every(
                (el) => ts.isBindingElement(el) && ts.isIdentifier(el.name),
            )
        ) {
            const source = lowerer.expression(initializer);
            const lines: string[] = [];
            elements.forEach((el, index) => {
                const name = ((el as ts.BindingElement).name as ts.Identifier)
                    .text;
                bind([[name, scalar(name)]]);
                lines.push(
                    `${indent}${qualifier}double ${name} = ${source}[${index}];`,
                );
            });
            return lines;
        }
        return undefined;
    }
    // `const { origin: previousOrigin } = current;`
    if (ts.isObjectBindingPattern(entry.name)) {
        if (
            entry.name.elements.length === 1 &&
            bindingElementKey(entry.name.elements[0]!) === "origin" &&
            ts.isIdentifier(entry.name.elements[0]!.name)
        ) {
            const alias = entry.name.elements[0]!.name.text;
            const owner = lowerer.expression(initializer);
            bind([[alias, { cpp: alias, type: "vec3" }]]);
            return [
                `${indent}const Vec3d& ${alias} = physics_region(${owner}).origin;`,
            ];
        }
        return undefined;
    }
    if (!ts.isIdentifier(entry.name)) {
        return undefined;
    }
    const name = entry.name.text;
    // `const regionPose: number[][] = [[0, 0, 0], [0, 0, 0, 1]];` in context factory.
    if (
        name === "regionPose" &&
        context.expressionMatchesShape(initializer, "[[0, 0, 0], [0, 0, 0, 1]]")
    ) {
        return [];
    }
    // `const pose = world._parent?.read(node);`
    if (
        name === "pose" &&
        context.expressionMatchesShape(initializer, "world._parent?.read(node)")
    ) {
        return [];
    }
    // `const result = world._parent?.write(...) ?? "unparented";`
    if (
        name === "result" &&
        ts.isBinaryExpression(initializer) &&
        initializer.operatorToken.kind ===
            ts.SyntaxKind.QuestionQuestionToken &&
        ts.isStringLiteral(initializer.right) &&
        initializer.right.text === "unparented"
    ) {
        return [];
    }
    // `const result = hknp.HP_Body_SetQTransform(handle, localPose);`
    if (
        name === "result" &&
        ts.isCallExpression(initializer) &&
        solverCall(initializer)?.name === "HP_Body_SetQTransform"
    ) {
        const solver = solverCall(initializer)!;
        const args = solver.call.arguments.map((a) => lowerer.expression(a));
        return [
            `${indent}pal::physics_body_set_transform(${args.join(", ")});`,
        ];
    }
    // `const linVel = linearVelocity ?? hknp.HP_Body_GetLinearVelocity(handle)[1];`
    if (
        name === "linVel" &&
        ts.isBinaryExpression(initializer) &&
        initializer.operatorToken.kind ===
            ts.SyntaxKind.QuestionQuestionToken &&
        sameSource(initializer.left, "linearVelocity")
    ) {
        const expr = lowerer.expression(initializer);
        bind([[name, { cpp: name, type: "f64-buffer" }]]);
        return [`${indent}const std::array<double, 3> ${name} = ${expr};`];
    }
    // `const destination = _inRange(...) ? current : _findRegion(...)`
    if (
        name === "destination" &&
        ts.isConditionalExpression(initializer) &&
        sameSource(initializer.whenTrue, "current")
    ) {
        const expr = lowerer.expression(initializer);
        bind(regionMembers(name, name));
        return [
            `${indent}${qualifier}std::shared_ptr<PhysicsRegion> ${name} = ${expr};`,
        ];
    }
    // `const origin = destination?.origin ?? { x, y, z };`
    if (
        name === "origin" &&
        ts.isBinaryExpression(initializer) &&
        initializer.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    ) {
        const expr = lowerer.expression(initializer);
        bind([[name, { cpp: name, type: "vec3" }]]);
        return [`${indent}const Vec3d ${name} = ${expr};`];
    }
    // `const pose = _nodeWorldQTransform(...)` / `const localPose = _toRegion(...)`
    if (
        ts.isCallExpression(initializer) &&
        isOneOfSources(initializer.expression, [
            "_nodeWorldQTransform",
            "_toRegion",
        ])
    ) {
        const value = lowerer.expression(initializer);
        bind(transformMembers(name, name));
        return [`${indent}const pal::PhysicsTransform ${name} = ${value};`];
    }
    // `const world = body._world;`
    if (sameSource(initializer, "body._world")) {
        bind([[name, { cpp: "world", type: "opaque" }], ...worldMembers()]);
        return [
            `${indent}[[maybe_unused]] PhysicsWorld& ${name} = *body.owner.lock();`,
        ];
    }
    // A region the module looks up or creates.
    if (
        ts.isCallExpression(initializer) &&
        isOneOfSources(initializer.expression, [
            "_findRegion",
            "_getOrCreateRegion",
            "_createRegion",
        ])
    ) {
        const value = lowerer.expression(initializer);
        bind(regionMembers(name, name));
        return [
            `${indent}${qualifier}std::shared_ptr<PhysicsRegion> ${name} = ${value};`,
        ];
    }
    // A region the module creates: `{ _world, origin, gravity }`.
    if (ts.isObjectLiteralExpression(initializer)) {
        if (!sameSource(entry.type, "WorldRegion")) return undefined;
        const value = regionLiteral(context, initializer, lowerer);
        bind(regionMembers(name, name));
        return [`${indent}const auto ${name} = ${value};`];
    }
    // A solver call whose tuple result the pin reads.
    const solver = solverCall(initializer);
    const result = solver ? PAL_RESULTS.get(solver.name) : undefined;
    if (solver && result) {
        if (result.indexed !== ts.isElementAccessExpression(initializer)) {
            return context.contractError(
                initializer,
                `Expected ${solver.name}'s result to be read as the PAL returns it.`,
            );
        }
        const args = solver.call.arguments.map((argument) =>
            lowerer.expression(argument),
        );
        bind(result.members(name));
        return [
            `${indent}${qualifier}${result.type} ${name} = ${result.cpp(args)};`,
        ];
    }
    // `const node = body.node`: the node's arena reference; its pose is
    // read where the pin reads a member off it.
    if (propertyPath(initializer)?.at(-1) === "node") {
        const owner = lowerer.expression(initializer);
        const pose = `physics_node_pose(${engine}, ${owner})`;
        bind([
            [name, { cpp: owner, type: "opaque" }],
            [`${name}.position`, { cpp: `${pose}.position`, type: "vec3" }],
        ]);
        return [];
    }
    // `const p = node.position` / `const q = node.rotationQuaternion`: one
    // pose read, kept for the members the pin reads off it.
    if (ts.isPropertyAccessExpression(initializer)) {
        const owner = context.unwrapExpression(initializer.expression);
        const member = initializer.name.text;
        if (
            ts.isIdentifier(owner) &&
            (member === "position" || member === "rotationQuaternion")
        ) {
            const node = lowerer.expression(owner);
            const pose = `physics_node_pose(${engine}, ${node})`;
            if (member === "position") {
                bind([[name, { cpp: name, type: "vec3" }]]);
                return [`${indent}const Vec3d ${name} = ${pose}.position;`];
            }
            bind(
                ["x", "y", "z", "w"].map((axis): [string, PinnedBinding] => [
                    `${name}.${axis}`,
                    scalar(`static_cast<double>(${name}.${axis})`),
                ]),
            );
            return [`${indent}const Vec4 ${name} = ${pose}.rotation;`];
        }
    }
    // `const b = bodies[i]!` / `const region = regions[i]!`: a record read
    // in place.
    if (
        ts.isElementAccessExpression(initializer) &&
        isOneOfSources(initializer.expression, RECORD_LIST_NAMES)
    ) {
        const owner = lowerer.expression(initializer.expression);
        const kind = RECORD_LISTS.get(owner);
        if (!kind) return undefined;
        const element = `${owner}[static_cast<std::size_t>(${lowerer.expression(initializer.argumentExpression)})]`;
        if (kind === "body") {
            bind(bodyMembers(name, name));
            return [`${indent}PhysicsBody& ${name} = ${element};`];
        }
        // Copied, because the reclaim walk erases it from the list.
        bind(regionMembers(name, name));
        return [
            `${indent}const std::shared_ptr<PhysicsRegion> ${name} = ${element};`,
        ];
    }
    // `new Set<WorldRegion>()`: membership by identity.
    if (
        ts.isNewExpression(initializer) &&
        sameSource(initializer.expression, "Set") &&
        sameSource(initializer.typeArguments?.[0], "WorldRegion") &&
        !initializer.arguments?.length
    ) {
        bind([[name, { cpp: name, type: "opaque" }]]);
        return [`${indent}std::unordered_set<const PhysicsRegion*> ${name};`];
    }
    return undefined;
}

/** An expression statement the platform answers, or undefined. */
function expressionStatement(
    context: LoweringContext,
    node: ts.ExpressionStatement,
    lowerer: PinnedNumericLowerer,
    indent: string,
    engine: string,
): readonly string[] | undefined {
    const call = context.unwrapExpression(node.expression);
    if (
        !ts.isCallExpression(call) ||
        !ts.isPropertyAccessExpression(call.expression)
    ) {
        return undefined;
    }
    const callee = call.expression;
    // `body._submitPrestep?.(hknp, body, _toRegion(pose, body._region!.origin, regionPose), world._fo!.radius * 1.2)`
    if (
        sameSource(callee.expression, "body") &&
        callee.name.text === "_submitPrestep" &&
        call.arguments.length === 4
    ) {
        const localPose = lowerer.expression(call.arguments[2]!);
        const limit = lowerer.expression(call.arguments[3]!);
        return [
            `${indent}const pal::PhysicsTransform action_pose = ${localPose};`,
            `${indent}const double region_limit = ${limit};`,
            `${indent}if (fo_in_range(action_pose.position[0], action_pose.position[1], action_pose.position[2], region_limit)) {`,
            `${indent}    pal::physics_body_set_target_transform(body.handle, action_pose);`,
            `${indent}    body.action_velocity_pending = body.motion_type == PhysicsMotionType::ANIMATED;`,
            `${indent}} else if (body.motion_type == PhysicsMotionType::ANIMATED) {`,
            `${indent}    body.action_velocity_pending = false;`,
            `${indent}    pal::physics_body_set_target_transform(body.handle, pal::physics_body_get_transform(body.handle));`,
            `${indent}}`,
        ];
    }
    const solver = solverCall(call);
    // `hknp.HP_Body_SetQTransform(body, transform)` (either `[pos, rot]` literal or a `pal::PhysicsTransform` variable).
    if (solver?.name === "HP_Body_SetQTransform") {
        const [body, transform] = call.arguments;
        const pair = transform
            ? context.unwrapExpression(transform)
            : undefined;
        if (!body || !pair) {
            return context.contractError(
                call,
                "Expected HP_Body_SetQTransform arguments.",
            );
        }
        if (!ts.isArrayLiteralExpression(pair)) {
            return [
                `${indent}pal::physics_body_set_transform(${lowerer.expression(body)}, ${lowerer.expression(pair)});`,
            ];
        }
        if (pair.elements.length !== 2) {
            return context.contractError(
                call,
                "Expected HP_Body_SetQTransform to take a [position, rotation] pair.",
            );
        }
        const lanes = (part: ts.Expression, count: number): string => {
            const unwrapped = context.unwrapExpression(part);
            if (!ts.isArrayLiteralExpression(unwrapped)) {
                return lowerer.expression(unwrapped);
            }
            if (unwrapped.elements.length !== count) {
                return context.contractError(
                    unwrapped,
                    `Expected a ${count}-lane transform part.`,
                );
            }
            return `{${unwrapped.elements.map((lane) => lowerer.expression(lane)).join(", ")}}`;
        };
        return [
            `${indent}pal::physics_body_set_transform(${lowerer.expression(body)}, ` +
                `pal::PhysicsTransform{${lanes(pair.elements[0]!, 3)}, ` +
                `${lanes(pair.elements[1]!, 4)}});`,
        ];
    }
    // `node.position.set(...)` / `node.rotationQuaternion.set(...)`: the
    // node's own setters, on whichever arena holds it.
    if (
        callee.name.text === "set" &&
        ts.isPropertyAccessExpression(callee.expression) &&
        ts.isIdentifier(callee.expression.expression)
    ) {
        const member = callee.expression.name.text;
        const node = lowerer.expression(callee.expression.expression);
        const args = call.arguments.map((argument) =>
            lowerer.expression(argument),
        );
        if (member === "position" && args.length === 3) {
            return [
                `${indent}set_physics_node_position(${engine}, ${node}, Vec3d{${args.join(", ")}});`,
            ];
        }
        if (member === "rotationQuaternion" && args.length === 4) {
            return [
                `${indent}set_physics_node_rotation(${engine}, ${node}, ${args.join(", ")});`,
            ];
        }
        return undefined;
    }
    // `used.add(region)`.
    if (sameSource(callee, "used.add") && call.arguments.length === 1) {
        return [
            `${indent}used.insert(${lowerer.expression(call.arguments[0]!)}.get());`,
        ];
    }
    // `regions.splice(i, 1)`: one region leaves the list.
    if (callee.name.text === "splice") {
        const [start, count] = call.arguments;
        const list = lowerer.expression(callee.expression);
        if (
            !start ||
            !count ||
            call.arguments.length !== 2 ||
            !sameSource(count, "1") ||
            RECORD_LISTS.get(list) !== "region"
        ) {
            return context.contractError(
                call,
                "Expected the reclaim walk to splice one region out.",
            );
        }
        return [
            `${indent}${list}.erase(${list}.begin() + static_cast<std::ptrdiff_t>(${lowerer.expression(start)}));`,
        ];
    }
    return undefined;
}

/** `{ _world, origin, gravity: [...source] }`, as a new region record. */
function regionLiteral(
    context: LoweringContext,
    literal: ts.ObjectLiteralExpression,
    lowerer: PinnedNumericLowerer,
): string {
    const values = literal.properties.map((property) => {
        const name = property.name
            ? context.propertyName(property.name)
            : undefined;
        if (!name || !ts.isPropertyAssignment(property)) {
            return context.contractError(
                property,
                "Expected a plain WorldRegion initializer.",
            );
        }
        const value = context.unwrapExpression(property.initializer);
        // `[...gravity]`: a copy of the vector, which the record's own
        // array already is.
        if (
            ts.isArrayLiteralExpression(value) &&
            value.elements.length === 1 &&
            ts.isSpreadElement(value.elements[0]!)
        ) {
            return `.${name} = ${lowerer.expression(value.elements[0].expression)}`;
        }
        return `.${name} = ${lowerer.expression(value)}`;
    });
    if (values.length !== 3) {
        context.contractError(literal, "Expected WorldRegion's three members.");
    }
    return `std::make_shared<PhysicsRegion>(PhysicsRegion{${values.join(", ")}})`;
}

const WORLD: PinnedFunctionParameter = {
    pinned: "world",
    kind: "record",
    cpp: "world",
    cppType: "PhysicsWorld",
    annotation: "PhysicsWorld",
    mutableRecord: true,
};
const BODY: PinnedFunctionParameter = {
    pinned: "body",
    kind: "record",
    cpp: "body",
    cppType: "PhysicsBody",
    annotation: "PhysicsBody",
    mutableRecord: true,
};
const SOLVER: PinnedFunctionParameter = {
    pinned: "hknp",
    kind: "record",
    cpp: "hknp",
    annotation: "any",
    specialized: true,
    binding: { cpp: "pal", type: "opaque" },
};
const REGION_POSE: PinnedFunctionParameter = {
    pinned: "regionPose",
    kind: "record",
    cpp: "regionPose",
    cppType: "pal::PhysicsTransform",
    annotation: "number[][]",
    mutableRecord: true,
};
const REGION_RESULT = "std::shared_ptr<PhysicsRegion>";

/** Every lowered function, file-local to the physics translation unit. */
export function floatingOriginFunctionsCpp(
    context: LoweringContext,
    motionTypes: ReadonlyMap<string, number>,
    prestepTypes: ReadonlyMap<string, number>,
): string {
    const lower = (
        pinned: string,
        parameters: readonly PinnedFunctionParameter[],
        returns: Parameters<typeof lowerPinnedFunctionParts>[4]["returns"],
        engine: string,
        options?: {
            leadingParameters?: readonly string[];
            extra?: readonly [string, PinnedBinding][];
        },
    ): string => {
        const parts = lowerPinnedFunctionParts(
            context,
            havokFloatingOriginModule,
            pinned,
            parameters,
            {
                cppName: nativeName(pinned),
                returns,
                ...(options?.leadingParameters
                    ? { leadingParameters: options.leadingParameters }
                    : {}),
                ...floatingOriginScope(
                    context,
                    engine,
                    motionTypes,
                    prestepTypes,
                    options?.extra,
                ),
            },
        );
        return `// ${parts.provenance}\n${parts.declaration} {\n${parts.body}\n}`;
    };
    const region = (pinned: string) => ({
        type: REGION_RESULT,
        value: (
            lowerer: PinnedNumericLowerer,
            expression: ts.Expression | undefined,
        ) => {
            const returned = expression
                ? context.unwrapExpression(expression)
                : undefined;
            if (!returned) {
                return context.contractError(
                    context.functionDeclaration(
                        havokFloatingOriginModule,
                        pinned,
                    ).declaration,
                    `Expected ${pinned} to return a region.`,
                );
            }
            return returned.kind === ts.SyntaxKind.NullKeyword
                ? "nullptr"
                : lowerer.expression(returned);
        },
    });
    const vec3 = (pinned: string): PinnedFunctionParameter => ({
        pinned,
        kind: "vec3",
        cpp: pinned,
    });
    const transformReturn = {
        type: "pal::PhysicsTransform",
        value: (
            lowerer: PinnedNumericLowerer,
            expression: ts.Expression | undefined,
        ) => lowerer.expression(expression!),
    };
    return [
        lower(
            "_inRange",
            [
                { pinned: "x", kind: "number", cpp: "x" },
                { pinned: "y", kind: "number", cpp: "y" },
                { pinned: "z", kind: "number", cpp: "z" },
                { pinned: "radius", kind: "number", cpp: "radius" },
            ],
            {
                type: "bool",
                value: (lowerer, expression) => lowerer.expression(expression!),
            },
            "*world.engine",
        ),
        lower(
            "_toRegion",
            [
                {
                    pinned: "pose",
                    kind: "record",
                    cpp: "pose",
                    cppType: "pal::PhysicsTransform",
                    annotation: "number[][]",
                },
                vec3("o"),
                {
                    pinned: "out",
                    kind: "record",
                    cpp: "out",
                    cppType: "pal::PhysicsTransform",
                    annotation: "number[][]",
                    mutableRecord: true,
                },
            ],
            transformReturn,
            "*world.engine",
            {
                extra: [
                    ...transformMembers("pose", "pose"),
                    ...transformMembers("out", "out", true),
                ],
            },
        ),
        lower(
            "_nodeWorldQTransform",
            [
                WORLD,
                {
                    pinned: "node",
                    kind: "record",
                    cpp: "node",
                    cppType: "PhysicsNodeRef",
                    annotation: 'PhysicsBody["node"]',
                },
                {
                    pinned: "out",
                    kind: "record",
                    cpp: "out",
                    cppType: "pal::PhysicsTransform",
                    annotation: "number[][]",
                    mutableRecord: true,
                },
            ],
            transformReturn,
            "*world.engine",
            {
                extra: [...transformMembers("out", "out", true)],
            },
        ),
        lower(
            "_findRegion",
            [
                {
                    pinned: "fo",
                    kind: "record",
                    cpp: "fo",
                    cppType: "PhysicsFloatingOrigin",
                    annotation: "HavokFloatingOriginContext",
                },
                vec3("pos"),
            ],
            region("_findRegion"),
            "*world.engine",
        ),
        lower(
            "_createRegion",
            [WORLD, vec3("pos")],
            region("_createRegion"),
            "*world.engine",
        ),
        lower(
            "_getOrCreateRegion",
            [WORLD, vec3("pos")],
            region("_getOrCreateRegion"),
            "*world.engine",
        ),
        lower(
            "_setRegionTransform",
            [
                { ...WORLD, cppType: "[[maybe_unused]] PhysicsWorld" },
                BODY,
                {
                    pinned: "next",
                    kind: "record",
                    cpp: "next",
                    cppType: REGION_RESULT,
                    annotation: "WorldRegion",
                },
                {
                    pinned: "localPose",
                    kind: "record",
                    cpp: "localPose",
                    cppType: "pal::PhysicsTransform",
                    annotation: "number[][]",
                },
                {
                    pinned: "linearVelocity",
                    kind: "record",
                    cpp: "linearVelocity",
                    cppType: "std::optional<std::array<double, 3>>",
                    annotation: "number[]",
                    optional: true,
                    binding: {
                        cpp: "(*linearVelocity)",
                        type: "f64-buffer",
                        absentCpp: "!linearVelocity.has_value()",
                    },
                },
            ],
            {
                type: "void",
                value: (lowerer, expression) => {
                    if (!expression) return "";
                    const unwrapped = context.unwrapExpression(expression);
                    if (sameSource(unwrapped, "result")) return "";
                    const solver = solverCall(unwrapped);
                    if (solver?.name === "HP_Body_SetQTransform") {
                        const args = solver.call.arguments.map((a) =>
                            lowerer.expression(a),
                        );
                        return `pal::physics_body_set_transform(${args.join(", ")})`;
                    }
                    return "";
                },
            },
            "*world.engine",
            {
                extra: [
                    ...regionMembers("next", "next"),
                    ...transformMembers("localPose", "localPose"),
                ],
            },
        ).replace(
            "const std::optional<std::array<double, 3>>& linearVelocity)",
            "const std::optional<std::array<double, 3>>& linearVelocity = std::nullopt)",
        ),
        lower(
            "_setTransform",
            [
                WORLD,
                BODY,
                {
                    pinned: "pose",
                    kind: "record",
                    cpp: "pose",
                    cppType: "pal::PhysicsTransform",
                    annotation: "number[][]",
                },
                REGION_POSE,
                {
                    pinned: "check",
                    kind: "record",
                    cpp: "check",
                    annotation: "RegionTeleport",
                    absent: true,
                },
            ],
            "void",
            "*world.engine",
            {
                extra: [
                    ...transformMembers("pose", "pose"),
                    ...transformMembers("regionPose", "regionPose", true),
                ],
            },
        ),
        `void fo_set_transform(PhysicsWorld& world, PhysicsBody& body, const pal::PhysicsTransform& pose) {
    pal::PhysicsTransform region_pose{};
    fo_set_transform(world, body, pose, region_pose);
}`,
        lower("_syncBodyToNode", [SOLVER, BODY], "void", "engine", {
            leadingParameters: ["Engine& engine"],
        }),
        lower(
            "_syncNodeToBody",
            [
                SOLVER,
                BODY,
                { pinned: "target", kind: "boolean", cpp: "target" },
                REGION_POSE,
            ],
            "void",
            "engine",
            {
                leadingParameters: ["[[maybe_unused]] const Engine& engine"],
                extra: [...transformMembers("regionPose", "regionPose", true)],
            },
        ),
        lower(
            "_placeBody",
            [
                WORLD,
                BODY,
                {
                    pinned: "startsAsleep",
                    kind: "boolean",
                    cpp: "startsAsleep",
                },
                REGION_POSE,
            ],
            "void",
            "*world.engine",
            {
                extra: [...transformMembers("regionPose", "regionPose", true)],
            },
        ),
        `void place_body(PhysicsWorld& world, PhysicsBody& body, bool starts_asleep) {
    pal::PhysicsTransform region_pose{};
    place_body(world, body, starts_asleep, region_pose);
}`,
        lower("_reRegionBody", [WORLD, BODY], "void", "*world.engine"),
        lower("_gcRegions", [WORLD], "void", "*world.engine"),
        lower(
            "_step",
            [WORLD, { pinned: "dt", kind: "number", cpp: "dt" }, REGION_POSE],
            "void",
            "*world.engine",
            {
                extra: [...transformMembers("regionPose", "regionPose", true)],
            },
        ),
        `void fo_step_world(PhysicsWorld& world, double dt) {
    pal::PhysicsTransform region_pose{};
    fo_step_world(world, dt, region_pose);
}`,
        lower(
            "_setGravity",
            [
                WORLD,
                {
                    pinned: "gravity",
                    kind: "record",
                    cpp: "gravity",
                    cppType: "std::array<double, 3>",
                    annotation: "number[]",
                    binding: { cpp: "gravity", type: "f64-buffer" },
                },
                {
                    pinned: "worldPosition",
                    kind: "record",
                    cpp: "worldPosition",
                    cppType: "js::Nullable<Vec3d>",
                    annotation: "Vec3",
                    optional: true,
                    binding: {
                        cpp: "(*worldPosition)",
                        type: "vec3",
                        absentCpp: "!worldPosition.has_value()",
                    },
                },
            ],
            "void",
            "*world.engine",
        ),
        contextFactoryCpp(context, motionTypes, prestepTypes),
    ].join("\n\n");
}

/**
 * `createHavokFloatingOriginContext`: region 0 is the world's own solver
 * world centred at the origin, and the context's gravity seeds new regions.
 * The seven hooks it names are checked against the functions this module
 * lowers or deliberately leaves unreached.
 */
function contextFactoryCpp(
    context: LoweringContext,
    motionTypes: ReadonlyMap<string, number>,
    prestepTypes: ReadonlyMap<string, number>,
): string {
    const pinned = "createHavokFloatingOriginContext";
    const { declaration } = context.functionDeclaration(
        havokFloatingOriginModule,
        pinned,
    );
    const parts = lowerPinnedFunctionParts(
        context,
        havokFloatingOriginModule,
        pinned,
        [
            {
                pinned: "hkWorld",
                kind: "record",
                cpp: "hkWorld",
                cppType: "pal::PhysicsWorldHandle",
                annotation: "any",
                binding: { cpp: "hkWorld", type: "opaque" },
            },
            {
                pinned: "gravity",
                kind: "record",
                cpp: "gravity",
                cppType: "std::array<double, 3>",
                annotation: "number[]",
                binding: { cpp: "gravity", type: "f64-buffer" },
            },
            { pinned: "radius", kind: "number", cpp: "radius" },
        ],
        {
            cppName: nativeName(pinned),
            returns: {
                type: "PhysicsFloatingOrigin",
                value: (lowerer, expression) => {
                    const literal = expression
                        ? context.unwrapExpression(expression)
                        : undefined;
                    if (!literal || !ts.isObjectLiteralExpression(literal)) {
                        return context.contractError(
                            declaration,
                            `Expected ${pinned} to return the context record.`,
                        );
                    }
                    const fields: string[] = [];
                    for (const property of literal.properties) {
                        const name = property.name
                            ? context.propertyName(property.name)
                            : undefined;
                        const hook = name ? CONTEXT_HOOKS.get(name) : undefined;
                        if (hook) {
                            if (
                                !ts.isPropertyAssignment(property) ||
                                !context.expressionMatchesShape(
                                    property.initializer,
                                    hook,
                                )
                            ) {
                                context.contractError(
                                    property,
                                    `Expected the context's ${name} hook to be ${hook}.`,
                                );
                            }
                            continue;
                        }
                        const value =
                            name && ts.isPropertyAssignment(property)
                                ? context.unwrapExpression(property.initializer)
                                : name &&
                                    ts.isShorthandPropertyAssignment(property)
                                  ? property.name
                                  : undefined;
                        if (!name || !value) {
                            return context.contractError(
                                property,
                                "Expected a plain context initializer.",
                            );
                        }
                        if (ts.isArrayLiteralExpression(value)) {
                            const [first] = value.elements;
                            if (
                                first &&
                                value.elements.length === 1 &&
                                ts.isSpreadElement(first)
                            ) {
                                fields.push(
                                    `.${name} = ${lowerer.expression(first.expression)}`,
                                );
                                continue;
                            }
                            const regions = value.elements.map((element) => {
                                const region =
                                    context.unwrapExpression(element);
                                return ts.isObjectLiteralExpression(region)
                                    ? regionLiteral(context, region, lowerer)
                                    : context.contractError(
                                          element,
                                          "Expected the seeded region literal.",
                                      );
                            });
                            fields.push(`.${name} = {${regions.join(", ")}}`);
                            continue;
                        }
                        fields.push(`.${name} = ${lowerer.expression(value)}`);
                    }
                    return `PhysicsFloatingOrigin{${fields.join(", ")}}`;
                },
            },
            ...floatingOriginScope(
                context,
                "*world.engine",
                motionTypes,
                prestepTypes,
            ),
        },
    );
    return `// ${parts.provenance}\n${parts.declaration} {\n${parts.body}\n}`;
}

/**
 * `enableHavokFloatingOrigin`, from `havok.ts`: the module import is the
 * one translation unit this port links, and the context is assigned where
 * the pin assigns it.
 */
export function enableFloatingOriginCpp(
    context: LoweringContext,
    motionTypes: ReadonlyMap<string, number>,
    prestepTypes: ReadonlyMap<string, number>,
): string {
    const pinned = "enableHavokFloatingOrigin";
    context.functionDeclaration(havokModule, pinned);
    const scope = floatingOriginScope(
        context,
        "*world.engine",
        motionTypes,
        prestepTypes,
    );
    const parts = lowerPinnedFunctionParts(
        context,
        havokModule,
        pinned,
        [
            {
                pinned: "world",
                kind: "record",
                cpp: "world",
                annotation: "PhysicsWorld",
                specialized: true,
                binding: { cpp: "world", type: "opaque" },
            },
            {
                pinned: "floatingOriginWorldRadius",
                kind: "number",
                cpp: "floating_origin_world_radius",
            },
        ],
        {
            ...scope,
            cppName: "enable_havok_floating_origin",
            returns: "void",
            leadingParameters: ["PhysicsWorldHandle handle"],
            statement: (node, lowerer, indent) => {
                if (ts.isVariableStatement(node)) {
                    const [entry] = node.declarationList.declarations;
                    const initializer = entry?.initializer
                        ? context.unwrapExpression(entry.initializer)
                        : undefined;
                    const imported =
                        initializer &&
                        ts.isAwaitExpression(initializer) &&
                        ts.isCallExpression(initializer.expression) &&
                        initializer.expression.expression.kind ===
                            ts.SyntaxKind.ImportKeyword
                            ? initializer.expression.arguments[0]
                            : undefined;
                    if (
                        entry &&
                        ts.isIdentifier(entry.name) &&
                        imported &&
                        ts.isStringLiteral(imported) &&
                        imported.text.endsWith(".js") &&
                        posix.join(
                            posix.dirname(havokModule),
                            `${imported.text.slice(0, -".js".length)}.ts`,
                        ) === havokFloatingOriginModule
                    ) {
                        return [];
                    }
                    return undefined;
                }
                if (!ts.isExpressionStatement(node)) return undefined;
                const assignment = context.unwrapExpression(node.expression);
                if (
                    ts.isBinaryExpression(assignment) &&
                    assignment.operatorToken.kind ===
                        ts.SyntaxKind.EqualsToken &&
                    sameSource(assignment.left, "checkedRegionTeleport")
                ) {
                    context.assertExpressionShape(
                        assignment.right,
                        "submitCheckedRegionTeleport",
                        "Checked region teleport hook installation",
                    );
                    return [];
                }
                if (
                    ts.isBinaryExpression(assignment) &&
                    assignment.operatorToken.kind ===
                        ts.SyntaxKind.EqualsToken &&
                    sameSource(assignment.left, "world._fo")
                ) {
                    const call = context.unwrapExpression(assignment.right);
                    if (
                        !ts.isCallExpression(call) ||
                        !ts.isPropertyAccessExpression(call.expression) ||
                        call.expression.name.text !==
                            "createHavokFloatingOriginContext"
                    ) {
                        return context.contractError(
                            assignment,
                            "Expected the context to be the module's factory result.",
                        );
                    }
                    const args = call.arguments.map((argument) =>
                        lowerer.expression(argument),
                    );
                    return [
                        `${indent}world.fo = ${nativeName("createHavokFloatingOriginContext")}(${args.join(", ")});`,
                    ];
                }
                return undefined;
            },
        },
    );
    return `// ${parts.provenance}
${parts.declaration} {
    PhysicsWorld& world = physics_world_record(handle);
${parts.body}
}`;
}

/** The node setters the two sync directions write through. */
export const floatingOriginNodeSettersCpp = `/**
 * A region the pin reads a member off. A body created before the world
 * enabled floating origin names none, and the pin's read of \`undefined\`
 * throws there.
 */
PhysicsRegion& physics_region(const std::shared_ptr<PhysicsRegion>& region) {
    if (!region) {
        throw std::runtime_error(
            "A floating-origin body names no region: it was created before "
            "enableHavokFloatingOrigin.");
    }
    return *region;
}

/**
 * The pin's \`node.position.set(...)\` and \`node.rotationQuaternion.set(...)\`,
 * on whichever arena the body's node lives in. A native record stores its
 * quaternion at float width.
 */
void set_physics_node_position(Engine& engine, PhysicsNodeRef node, Vec3d position) {
    PhysicsNodePose pose = physics_node_pose(engine, node);
    write_node_pose(engine, node, position, pose.rotation);
}

void set_physics_node_rotation(Engine& engine, PhysicsNodeRef node, double x, double y, double z, double w) {
    PhysicsNodePose pose = physics_node_pose(engine, node);
    write_node_pose(engine, node, pose.position,
                    Vec4{static_cast<float>(x), static_cast<float>(y), static_cast<float>(z), static_cast<float>(w)});
}`;

/** Where the header's `PhysicsBody` needs the region record declared. */
export const floatingOriginForwardDeclaration = "struct PhysicsRegion;\n";
