import ts from "typescript";
import { sameSource } from "../compiler/syntax.js";
import { recordAt } from "../compiler/record-access.js";
import type { LoweringContext } from "./context.js";
import { regionMembers } from "./physics-floating-origin-lowerer.js";
import {
    absentBinding,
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

const havokModule = "src/physics/havok.ts";
const bodyStateModule = "src/physics/havok-body-state.ts";

export interface PhysicsBodyFeatures {
    readonly thin: boolean;
    readonly floatingOrigin: boolean;
}

const opaque = (cpp: string, absentCpp?: string): PinnedBinding => ({
    cpp,
    type: "opaque",
    ...(absentCpp === undefined ? {} : { absentCpp }),
});
const bool = (cpp: string): PinnedBinding => ({ cpp, type: "bool" });
const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });

/** The motion and prestep types as their native enumerators. */
const ENUMERATORS: readonly (readonly [string, PinnedBinding])[] = [
    ...["STATIC", "ANIMATED", "DYNAMIC"].map(
        (name) => `PhysicsMotionType.${name}`,
    ),
    ...["DISABLED", "TELEPORT", "ACTION"].map(
        (name) => `PhysicsPrestepType.${name}`,
    ),
].map((name) => [name, opaque(name.replace(".", "::"))]);

/**
 * The solver calls the pin makes through `world._hknp`. A thin world replaces
 * that module by a facade which applies each body call to every instance
 * (`thin_for_each`).
 */
function solverCalls(thin: boolean): [string, PinnedCallSpelling][] {
    const each =
        (operation: string): PinnedCallSpelling =>
        ([handle, ...rest]) =>
            thin
                ? `thin_for_each(world, ${handle}, [&](auto native) { ${operation}(${["native", ...rest].join(", ")}); })`
                : `${operation}(${[handle, ...rest].join(", ")})`;
    const direct =
        (operation: string): PinnedCallSpelling =>
        (args) =>
            `${operation}(${args.join(", ")})`;
    return (
        [
            [
                "HP_Body_SetMotionType",
                each("pal::physics_body_set_motion_type"),
            ],
            [
                "HP_Body_SetMassProperties",
                each("pal::physics_body_set_mass_properties"),
            ],
            ["HP_Body_ApplyImpulse", each("pal::physics_body_apply_impulse")],
            [
                "HP_Body_SetEventMask",
                each("pal::physics_body_set_collision_events_enabled"),
            ],
            [
                "HP_Body_SetShape",
                ([handle, shape]: readonly string[]) =>
                    `physics_native_set_shape(world, ${handle}, ${shape})`,
            ],
            [
                "HP_World_RemoveBody",
                ([nativeWorld, handle]: readonly string[]) =>
                    thin
                        ? `thin_for_each(world, ${handle}, [&](auto native) { pal::physics_world_remove_body(${nativeWorld}, native); })`
                        : `pal::physics_world_remove_body(${nativeWorld}, ${handle})`,
            ],
            [
                "HP_Body_Release",
                ([handle]: readonly string[]) =>
                    `physics_release_native_body(world, ${handle})`,
            ],
            ["HP_World_AddBody", direct("pal::physics_world_add_body")],
            [
                "HP_Body_SetQTransform",
                direct("pal::physics_body_set_transform"),
            ],
            ["HP_Shape_SetMaterial", direct("pal::physics_shape_set_material")],
            ["HP_Shape_SetTrigger", direct("pal::physics_shape_set_trigger")],
        ] as const
    ).flatMap(([name, spelling]) =>
        ["hknp", "raw", "world._hknp"].map(
            (owner): [string, PinnedCallSpelling] => [
                `${owner}.${name}`,
                spelling,
            ],
        ),
    );
}

/** One lowering of `havok.ts`'s body functions, for a tree's feature set. */
class PhysicsBodyLowering {
    private readonly calls: readonly (readonly [string, PinnedCallSpelling])[];

    public constructor(
        private readonly context: LoweringContext,
        private readonly features: PhysicsBodyFeatures,
    ) {
        this.calls = [
            ...solverCalls(features.thin),
            ["nativeMotionType", ([, type]) => `pinned_motion_type(${type})`],
            [
                "createHavokBodyState",
                ([, node, type, handle]) =>
                    `create_havok_body_state(world, ${node}, ${type}, ${handle})`,
            ],
            [
                "_nodeWorldQTransform",
                ([, node]) => `node_world_q_transform(*world.engine, ${node})`,
            ],
            [
                "world._bodies.push",
                ([body]) => `world.bodies.push_back(${body})`,
            ],
        ];
    }

    /** The record members the bodies read off a live `PhysicsBody&`. */
    private body(cpp: string): [string, PinnedBinding][] {
        return [
            ["body", opaque(cpp)],
            ["body._hkBody", opaque(`${cpp}.handle`)],
            ["body.node", opaque(`${cpp}.node`)],
            ["body._world", opaque(`(*${cpp}.owner.lock())`)],
            ["body.motionType", opaque(`${cpp}.motion_type`)],
            ["body._prestepType", opaque(`${cpp}.prestep_type`)],
            ["body._preStep", { ...bool(`${cpp}.pre_step`), mutable: true }],
            [
                "body._actionVelocityPending",
                { ...bool(`${cpp}.action_velocity_pending`), mutable: true },
            ],
            ["body._massPropertiesTransform", absentBinding("undefined")],
            ...(this.features.floatingOrigin
                ? regionMembers("body._region", `${cpp}.region`)
                : [
                      ["body._region", absentBinding("undefined")] as [
                          string,
                          PinnedBinding,
                      ],
                  ]),
        ];
    }

    private world(): [string, PinnedBinding][] {
        const { thin, floatingOrigin } = this.features;
        return [
            ["world", opaque("world")],
            ["world._hknp", opaque("pal")],
            ["hknp", opaque("pal")],
            ["raw", opaque("pal")],
            ["world._hkWorld", opaque("world.handle")],
            ["hkWorld", opaque("world.handle")],
            ["world._parent", absentBinding("undefined")],
            [
                "world._fo",
                floatingOrigin
                    ? opaque("world.fo", "!world.fo")
                    : absentBinding("undefined"),
            ],
            [
                "world._thin",
                thin
                    ? opaque("world", "!world.thin_enabled")
                    : absentBinding("undefined"),
            ],
        ];
    }

    private lower(
        module: string,
        name: string,
        scope: PinnedArmsScope,
    ): string {
        const { declaration } = this.context.functionDeclaration(module, name);
        return lowerPinnedArms(
            this.context,
            declaration,
            declaration.body!.statements,
            {
                ...scope,
                bindings: [...ENUMERATORS, ...this.world(), ...scope.bindings],
                calls: [...this.calls, ...(scope.calls ?? [])],
            },
        );
    }

    private provenance(name: string, module = havokModule): string {
        return `// ${this.context.provenance(module, name)}`;
    }

    /** `nativeMotionType`: the solver's motion type for each of the pin's. */
    public motionType(): string {
        return `${this.provenance("nativeMotionType", bodyStateModule)}
[[nodiscard]] inline pal::PhysicsMotionType pinned_motion_type(
    PhysicsMotionType motion_type) {
${this.lower(bodyStateModule, "nativeMotionType", {
    bindings: [
        ["motionType", opaque("motion_type")],
        ["native.STATIC", opaque("pal::PhysicsMotionType::immovable")],
        ["native.KINEMATIC", opaque("pal::PhysicsMotionType::node_driven")],
        ["native.DYNAMIC", opaque("pal::PhysicsMotionType::simulated")],
    ],
    arms: [erased("const native = hknp.MotionType;")],
})}
}`;
    }

    /** `createHavokBodyState`: the record every body starts as. */
    public bodyState(): string {
        const { declaration } = this.context.functionDeclaration(
            bodyStateModule,
            "createHavokBodyState",
        );
        const fields: Readonly<Record<string, string>> = {
            _hkBody: "handle",
            _shape: "shape",
            _preStep: "pre_step",
            _prestepType: "prestep_type",
            _world: "owner",
            node: "node",
            motionType: "motion_type",
        };
        const record = this.context.returnObject(declaration);
        const members = record.properties.map((property) => property.name);
        const unknown = members.filter(
            (name) => !name || !ts.isIdentifier(name) || !fields[name.text],
        );
        if (unknown.length > 0 || members.length !== Object.keys(fields).length)
            return this.context.contractError(
                record,
                `The native body state knows [${Object.keys(fields).join(", ")}].`,
            );
        return `${this.provenance("createHavokBodyState", bodyStateModule)}
PhysicsBody create_havok_body_state(PhysicsWorld& world, PhysicsNodeRef node, PhysicsMotionType motion_type, pal::PhysicsBodyHandle handle) {
    PhysicsBody body{};
${this.lower(bodyStateModule, "createHavokBodyState", {
    bindings: [
        ["world", opaque("world.weak_from_this()")],
        ["node", opaque("node")],
        ["motionType", opaque("motion_type")],
        ["handle", opaque("handle")],
    ],
    statement: (statement, lowerer, indent) =>
        ts.isReturnStatement(statement)
            ? Object.entries(fields).map(([member, field]) => {
                  const value = this.context.propertyInitializer(
                      record,
                      member,
                  );
                  return `${indent}body.${field} = ${
                      value.kind === ts.SyntaxKind.NullKeyword
                          ? "{}"
                          : lowerer.expression(value)
                  };`;
              })
            : undefined,
})}
    body.node_name = physics_node_name(*world.engine, node);
    return body;
}`;
    }

    /** The facade calls that are more than one PAL call per instance. */
    public facade(): string {
        const { thin } = this.features;
        return `void physics_release_native_body([[maybe_unused]] PhysicsWorld& world, pal::PhysicsBodyHandle handle) {
${
    thin
        ? `    if (auto* state = thin_state(world, handle)) thin_release(world, std::move(*state));
    else pal::physics_body_release(handle);`
        : `    pal::physics_body_release(handle);`
}
}
void physics_native_set_shape([[maybe_unused]] PhysicsWorld& world, pal::PhysicsBodyHandle handle, pal::PhysicsShapeHandle shape) {
${
    thin
        ? `    if (auto* state = thin_state(world, handle); state && world.thin_advanced) {
        static_cast<void>(thin_set_shapes(*state, shape));
        return;
    }
    thin_for_each(world, handle, [&](auto native) { pal::physics_body_set_shape(native, shape); });`
        : `    pal::physics_body_set_shape(handle, shape);`
}
}`;
    }

    /** `_nodeWorldQTransform` and the two syncs of a single-world body. */
    public sync(): string {
        const { thin } = this.features;
        const thinSync = (pinned: string, cpp: string) =>
            thin
                ? answered(`if (${pinned}) { return; }`, `if (${cpp}) return;`)
                : erased(`if (${pinned}) { return; }`);
        const lanes = (
            name: string,
            cpp: string,
            axes: readonly string[],
        ): [string, PinnedBinding][] =>
            axes.map((axis) => [
                `${name}.${axis}`,
                scalar(`static_cast<double>(${cpp}.${axis})`),
            ]);
        const transform = (
            expression: ts.Expression,
            lowerer: PinnedNumericLowerer,
        ): string | undefined =>
            ts.isArrayLiteralExpression(expression)
                ? `{${expression.elements.map((lane) => lowerer.expression(lane)).join(", ")}}`
                : undefined;
        const nodePose = `${this.provenance("_nodeWorldQTransform")}
[[nodiscard]] pal::PhysicsTransform node_world_q_transform(const Engine& engine, const PhysicsNodeRef& node) {
${this.lower(havokModule, "_nodeWorldQTransform", {
    bindings: [
        ["pose", absentBinding("undefined")],
        ...lanes("p", "p", ["x", "y", "z"]),
        ...lanes("q", "q", ["x", "y", "z", "w"]),
    ],
    arms: [
        erased("const pose = world._parent?.read(node);"),
        answered(
            "const p = node.position;",
            "const auto [p, q] = physics_node_pose(engine, node);",
        ),
        erased("const q = node.rotationQuaternion;"),
    ],
    expression: transform,
})}
}`;
        const toBody = `${this.provenance("_syncNodeToBody")}
void sync_node_to_body(const Engine& engine, PhysicsBody& body) {
${this.lower(havokModule, "_syncNodeToBody", {
    bindings: this.body("body"),
    calls: [
        [
            "_nodeWorldQTransform",
            ([, node]) => `node_world_q_transform(engine, ${node})`,
        ],
    ],
    locals: { pose: { type: "const pal::PhysicsTransform" } },
    arms: [
        thinSync(
            "body._world._thin?.sync(body, body._prestepType)",
            "thin_sync(*body.owner.lock(), body, body.prestep_type)",
        ),
        // `submitPrestep` is installed by a body's first ACTION; before it, a
        // TELEPORT body has no drive to retire and the submission is the
        // plain transform write.
        answered(
            "if (body._submitPrestep) { body._submitPrestep(hknp, body, pose); } else { hknp.HP_Body_SetQTransform(body._hkBody, pose); }",
            "submit_prestep(engine, body, pose);",
        ),
    ],
})}
}`;
        const toNode = `${this.provenance("_syncBodyToNode")}
void sync_body_to_node(Engine& engine, const PhysicsBody& body) {
${this.lower(havokModule, "_syncBodyToNode", {
    bindings: [
        ...this.body("body"),
        ["pos", { cpp: "t.position", type: "f64-buffer" }],
        ["rot", { cpp: "t.rotation", type: "f64-buffer" }],
    ],
    calls: [
        [
            "node.position.set",
            (args) => `const Vec3d position{${args.join(", ")}}`,
        ],
        [
            "node.rotationQuaternion.set",
            (args) =>
                `write_node_pose(engine, body.node, position, Vec4{${args.map((lane) => `static_cast<float>(${lane})`).join(", ")}})`,
        ],
    ],
    settled: { 'result === "unparented"': true },
    arms: [
        thinSync(
            "body._world._thin?.sync(body)",
            "thin_sync(*body.owner.lock(), body)",
        ),
        answered(
            "const t = hknp.HP_Body_GetQTransform(body._hkBody)[1];",
            "const pal::PhysicsTransform t = pal::physics_body_get_transform(body.handle);",
        ),
        erased("const pos = t[0];"),
        erased("const rot = t[1];"),
        erased("const node = body.node;"),
        erased(
            'const result = body._world._parent?.write(node, pos[0], pos[1], pos[2], rot[0], rot[1], rot[2], rot[3]) ?? "unparented";',
        ),
    ],
})}
}`;
        return `${nodePose}\n${toBody}\n${toNode}`;
    }

    /** `world._events?.<operation>(<body>);` as a statement of its own. */
    private event(operation: string, body: string) {
        return answered(
            `world._events?.${operation}(${body});`,
            `if (world.events) physics_events_${operation}(world, *world.events, ${body});`,
        );
    }

    private createBody(): string {
        const { thin } = this.features;
        return `${this.provenance("createPhysicsBody")}
PhysicsBody create_physics_body(
    PhysicsWorldHandle handle,
    PhysicsNodeRef node,
    PhysicsMotionType motion_type,
    bool starts_asleep) {
    PhysicsWorld& world = physics_world_record(handle);
${this.lower(havokModule, "createPhysicsBody", {
    bindings: [
        ["node", opaque("node")],
        ["motionType", opaque("motion_type")],
        ["startsAsleep", bool("starts_asleep")],
        ...(thin ? [] : ([["thinBody", absentBinding("undefined")]] as const)),
    ],
    calls: [
        [
            "world._fo.placeBody",
            ([, body, asleep]) => `place_body(world, ${body}, ${asleep})`,
        ],
    ],
    locals: {
        hkMotion: { type: "const pal::PhysicsMotionType" },
        hkBody: { type: "const pal::PhysicsBodyHandle" },
        body: { type: "PhysicsBody" },
        ...(thin
            ? {
                  thinBody: {
                      type: "const std::optional<PhysicsBody>",
                      binding: { cpp: "(*thinBody)", absentCpp: "!thinBody" },
                  },
              }
            : {}),
    },
    expressions: {
        "world._thin?.create(node, motionType, startsAsleep)":
            "world.thin_enabled ? thin_create(world, node, motion_type, starts_asleep) : std::nullopt",
        "hknp.HP_Body_Create()[1]": "pal::physics_body_create()",
    },
    arms: [
        erased("const { _hknp: hknp, _hkWorld: hkWorld } = world;"),
        ...(thin
            ? [
                  answered(
                      "world._events?.add(thinBody);",
                      "if (world.events) physics_events_add(world, *world.events, *thinBody);",
                  ),
              ]
            : [
                  erased(
                      "const thinBody = world._thin?.create(node, motionType, startsAsleep);",
                  ),
              ]),
        // Parented physics has no route, so every node is writable.
        erased(
            "if (motionType === PhysicsMotionType.DYNAMIC) { world._parent?.validateWritable(node); }",
        ),
        this.event("add", "body"),
    ],
})}
}`;
    }

    private bodySetters(): string {
        const { thin } = this.features;
        const live = `    PhysicsWorld& world = physics_world_record(handle);
    PhysicsBody& live = physics_body_record(world, body);`;
        const mass = this.context.functionDeclaration(
            havokModule,
            "setPhysicsBodyMass",
        ).declaration;
        const massProperties =
            "const massProperties: NativeMassProperties = shapeMass?.[0] === ok ? shapeMass[1] : [[0, 0, 0], mass, [mass, mass, mass], [0, 0, 0, 1]];";
        return `${this.provenance("setPhysicsBodyShape")}
void set_physics_body_shape(PhysicsWorldHandle handle, PhysicsBody body, PhysicsShape shape) {
${live}
${this.lower(havokModule, "setPhysicsBodyShape", {
    bindings: [
        ...this.body("live"),
        ["shape", opaque("shape")],
        ["shape._hkShape", opaque("shape.handle")],
    ],
    arms: [answered("body._shape = shape;", "live.shape = shape;")],
})}
}
${this.provenance("setPhysicsBodyMotionType")}
void set_physics_body_motion_type(PhysicsWorldHandle handle, PhysicsBody body, PhysicsMotionType motion_type) {
${live}
${this.lower(havokModule, "setPhysicsBodyMotionType", {
    bindings: [...this.body("live"), ["motionType", opaque("motion_type")]],
    locals: { hkMotion: { type: "const pal::PhysicsMotionType" } },
    arms: [
        erased("const hknp = world._hknp;"),
        erased(
            "if (motionType === PhysicsMotionType.DYNAMIC && world._thin?.count(body) === undefined) { world._parent?.validateWritable(body.node); }",
        ),
        thin
            ? answered(
                  "body._thinPendingActions?.fill(0);",
                  "if (auto* state = thin_state(world, live.handle)) std::ranges::fill(state->pending_actions, std::uint8_t{0});",
              )
            : erased("body._thinPendingActions?.fill(0);"),
        answered(
            "(body as { motionType: PhysicsMotionType }).motionType = motionType;",
            "live.motion_type = motion_type;",
        ),
    ],
})}
}
${this.provenance("setPhysicsBodyMass")}
void set_physics_body_mass(PhysicsWorldHandle handle, PhysicsBody body, double mass) {
${live}
${lowerPinnedArms(this.context, mass, mass.body!.statements, {
    bindings: [
        ...this.world(),
        ...this.body("live"),
        ["mass", scalar("mass")],
        ["centerOfMass", absentBinding("undefined")],
        ["massProperties", opaque("massProperties")],
    ],
    calls: this.calls,
    arms: [
        erased("const raw = world._hknp;"),
        this.thinMass(
            "world._thin?.mass(body, { mass, centerOfMass }, mass)",
            "PhysicsMassPropertyOverrides{.mass = mass}, mass",
        ),
        // `physics_native_mass_properties` reads the shape's tensor, or the
        // isotropic one without a shape, at the mass it is asked for.
        erased("const ok = raw.Result?.RESULT_OK ?? 0;"),
        erased("const shape = raw.HP_Body_GetShape(body._hkBody);"),
        erased(
            "const shapeMass = shape[0] === ok ? raw.HP_Shape_BuildMassProperties(shape[1]) : null;",
        ),
        answered(
            massProperties,
            "const auto massProperties = physics_native_mass_properties(live.handle, PhysicsMassPropertyOverrides{.mass = mass}, mass);",
        ),
        erased("massProperties[1] = mass;"),
    ],
})}
}`;
    }

    private thinMass(pinned: string, overrides: string) {
        return this.features.thin
            ? answered(
                  `if (${pinned}) { return; }`,
                  `if (thin_mass(world, live, ${overrides})) return;`,
              )
            : erased(`if (${pinned}) { return; }`);
    }

    private massProperties(): string {
        return `${this.provenance("setPhysicsBodyMassProperties", "src/physics/havok-body-mass-properties.ts")}
void set_physics_body_mass_properties(PhysicsWorldHandle handle, PhysicsBody body, const PhysicsMassPropertyOverrides& properties) {
    PhysicsWorld& world = physics_world_record(handle);
    PhysicsBody& live = physics_body_record(world, body);
${this.lower(
    "src/physics/havok-body-mass-properties.ts",
    "setPhysicsBodyMassProperties",
    {
        bindings: [...this.body("live"), ["properties", opaque("properties")]],
        calls: [
            [
                "buildNativeMassProperties",
                ([, native, properties]) =>
                    `physics_native_mass_properties(${native}, ${properties}, 1.0)`,
            ],
        ],
        locals: {
            massProperties: { type: "const pal::PhysicsMassProperties" },
        },
        arms: [
            this.thinMass(
                "world._thin?.mass(body, properties)",
                "properties, 1.0",
            ),
        ],
    },
)}
}`;
    }

    private material(): string {
        const { declaration } = this.context.functionDeclaration(
            havokModule,
            "setPhysicsShapeMaterial",
        );
        const parameter = declaration.parameters[4];
        if (
            !parameter?.initializer ||
            !sameSource(parameter.name, "staticFriction") ||
            !ts.isIdentifier(parameter.initializer)
        )
            return this.context.contractError(
                parameter ?? declaration,
                "Expected setPhysicsShapeMaterial's staticFriction to default to another parameter.",
            );
        return `${this.provenance("setPhysicsShapeMaterial")}
void set_physics_shape_material(
    [[maybe_unused]] PhysicsWorldHandle world,
    PhysicsShape shape,
    [[maybe_unused]] double friction,
    [[maybe_unused]] double restitution,
    js::Nullable<double> static_friction) {
    const double staticFriction = static_friction ? *static_friction : ${parameter.initializer.text};
${this.lower(havokModule, "setPhysicsShapeMaterial", {
    bindings: [
        ["shape._hkShape", opaque("shape.handle")],
        ...["staticFriction", "friction", "restitution"].map(
            (name): [string, PinnedBinding] => [name, scalar(name)],
        ),
        ...Object.entries({
            MINIMUM: "minimum",
            MAXIMUM: "maximum",
            MULTIPLY: "multiply",
            GEOMETRIC_MEAN: "geometric_mean",
            ARITHMETIC_MEAN: "arithmetic_mean",
        }).map(([name, native]): [string, PinnedBinding] => [
            `combines.${name}`,
            opaque(`pal::PhysicsMaterialCombine::${native}`),
        ]),
    ],
    locals: { material: { type: "const pal::PhysicsShapeMaterial" } },
    arms: [erased("const combines = world._hknp.MaterialCombine;")],
    // The native record's fields are Havok's tuple, in its order.
    expression: (expression, lowerer) =>
        ts.isArrayLiteralExpression(expression)
            ? `{${expression.elements.map((lane) => lowerer.expression(lane)).join(", ")}}`
            : undefined,
})}
}`;
    }

    private remove(): string {
        const { declaration } = this.context.functionDeclaration(
            havokModule,
            "detachNativeBody",
        );
        return `${this.provenance("detachNativeBody")}
void detach_native_body([[maybe_unused]] PhysicsWorld& world, PhysicsBody& body) {
${lowerPinnedArms(this.context, declaration, declaration.body!.statements, {
    bindings: [...this.world(), ...this.body("body")],
    calls: this.calls,
    expressions: {
        "body._region?._world ?? hkWorld": this.features.floatingOrigin
            ? "(body.region ? body.region->_world : world.handle)"
            : "world.handle",
    },
    arms: [
        answered(
            "body._actionVelocityPending = undefined;",
            "body.action_velocity_pending = false;",
        ),
    ],
})}
}
${this.provenance("removePhysicsBody")}
void remove_physics_body(PhysicsWorldHandle handle, PhysicsBody body) {
    PhysicsWorld& world = physics_world_record(handle);
${this.lower(havokModule, "removePhysicsBody", {
    bindings: this.body("body"),
    calls: [
        [
            "bodies.indexOf",
            ([value]) => `js::array_index_of(world.bodies, ${value})`,
        ],
        [
            "detachNativeBody",
            ([, , value]) => `detach_native_body(world, ${value})`,
        ],
    ],
    arms: [
        erased(
            "const { _hknp: hknp, _hkWorld: hkWorld, _bodies: bodies } = world;",
        ),
        // The caller holds a copy; the record leaving the list is the body.
        [
            "bodies.splice(i, 1);",
            () => [
                "const auto removed = world.bodies.begin() + static_cast<std::ptrdiff_t>(i);",
                "body = std::move(*removed);",
                "world.bodies.erase(removed);",
            ],
        ],
        // A native body is removed once no world lists it.
        erased("body._removed = true;"),
    ],
    expressions: {
        "!world._events?.remove(body)":
            "!world.events || !physics_events_remove(world, *world.events, body)",
    },
})}
}`;
    }

    private prestep(): string {
        return `${this.provenance("setPhysicsBodyPreStep")}
void set_physics_body_pre_step(PhysicsBody body, bool enabled) {
    PhysicsBody& live = owning_body_record(body);
${this.lower(havokModule, "setPhysicsBodyPreStep", {
    bindings: [...this.body("live"), ["enabled", bool("enabled")]],
})}
}
${this.provenance("setPhysicsBodyPrestepType")}
void set_physics_body_prestep_type(PhysicsBody body, PhysicsPrestepType type) {
    PhysicsBody& live = owning_body_record(body);
${this.lower(havokModule, "setPhysicsBodyPrestepType", {
    bindings: [...this.body("live"), ["type", opaque("type")]],
    arms: [
        answered("body._prestepType = type;", "live.prestep_type = type;"),
        // Every native body submits through \`submit_prestep\`, region check
        // included.
        erased(
            "if (type === PhysicsPrestepType.ACTION) { body._submitPrestep = submitPrestep; if (checkedRegionTeleport && body._region) { body._teleportRegion = checkedRegionTeleport; } }",
        ),
    ],
})}
}`.replaceAll("\\`", "`");
    }

    private aggregate(): string {
        const { thin } = this.features;
        const thinValidate = "world._thin?.validate(node);";
        return `${this.provenance("createPhysicsAggregate")}
PhysicsAggregate create_physics_aggregate(
    PhysicsWorldHandle handle,
    MeshHandle mesh,
    PhysicsShapeType type,
    const PhysicsAggregateOptions& options) {
    PhysicsWorld& world = physics_world_record(handle);
    Engine& engine = *world.engine;
    const MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
${this.lower(havokModule, "createPhysicsAggregate", {
    bindings: [
        ["node", opaque("physics_node(mesh)")],
        [
            "node.thinInstances",
            thin
                ? opaque("record.thin_instances", "!record.thin_instances")
                : absentBinding("undefined"),
        ],
        [
            "world._thinAdvanced",
            thin
                ? opaque("world", "!world.thin_advanced")
                : absentBinding("undefined"),
        ],
        ["type", opaque("type")],
        ["options", opaque("options")],
        ["options.mass", scalar("options.mass")],
        ["options.startAsleep", bool("options.start_asleep")],
        [
            "options.shape",
            opaque("PhysicsShape{options.shape}", "options.shape.value == 0"),
        ],
        ...["friction", "restitution"].map((name): [string, PinnedBinding] => [
            `options.${name}`,
            { ...scalar(`*options.${name}`), nullish: `!options.${name}` },
        ]),
    ],
    calls: [
        [
            "_buildShapeParams",
            ([, , shapeType, options, applyNodeScale]) =>
                `build_shape_params(mesh_local_bounds(engine, record), record.scaling, ${shapeType}, ${options}, ${applyNodeScale})`,
        ],
        [
            "createPrimitivePhysicsShapeHandle",
            ([, shapeType, params]) =>
                `primitive_physics_shape_handle(${shapeType}, ${params})`,
        ],
        [
            "createPhysicsBody",
            ([, ...args]) => `create_physics_body(handle, ${args.join(", ")})`,
        ],
        [
            "releasePhysicsShape",
            ([, shape]) => `release_physics_shape(handle, ${shape})`,
        ],
        [
            "setPhysicsBodyShape",
            ([, ...args]) =>
                `set_physics_body_shape(handle, ${args.join(", ")})`,
        ],
        [
            "setPhysicsShapeMaterial",
            ([, shape, friction, restitution, staticFriction]) =>
                `set_physics_shape_material(handle, ${shape}, ${friction}, ${restitution}, ${staticFriction ?? "js::Nullable<double>{}"})`,
        ],
        [
            "setPhysicsBodyMass",
            ([, ...args]) =>
                `set_physics_body_mass(handle, ${args.join(", ")})`,
        ],
    ],
    locals: {
        motionType: { type: "const PhysicsMotionType" },
        shape: {
            type: "PhysicsShape",
            binding: { absentCpp: "shape.handle.value == 0" },
        },
        shapeParams: { type: "const PhysicsShapeParameters" },
        hkShape: {
            type: "const std::optional<pal::PhysicsShapeHandle>",
            binding: { absentCpp: "!hkShape", absentValue: "null" },
        },
        body: { type: "PhysicsBody" },
    },
    arms: [
        thin
            ? answered(
                  thinValidate,
                  "if (world.thin_enabled) thin_validate(world, physics_node(mesh));",
              )
            : erased(thinValidate),
        answered(
            "shape = { _hkShape: hkShape, _type: type, _parameters: shapeParams };",
            "shape = PhysicsShape{*hkShape};",
        ),
        [
            "body = createPhysicsBody(world, node, motionType, options.startAsleep);",
            (lowerer, statement) => [
                `body = ${lowerer.expression(((statement as ts.ExpressionStatement).expression as ts.BinaryExpression).right)};`,
            ],
        ],
    ],
    returns: {
        "{ body, shape }":
            "PhysicsAggregate{physics_body_record(world, body), shape}",
    },
})}
}`;
    }

    private impulses(): string {
        const { thin } = this.features;
        const thinImpulse =
            "if (!point && world._thin?.impulse(body, impulse)) { return; }";
        const vec3 = (name: string): [string, PinnedBinding] => [
            name,
            { cpp: name, type: "vec3" },
        ];
        const lanes = (
            expression: ts.Expression,
            lowerer: PinnedNumericLowerer,
        ): string | undefined =>
            ts.isArrayLiteralExpression(expression)
                ? `{${expression.elements.map((lane) => lowerer.expression(lane)).join(", ")}}`
                : undefined;
        return `${this.provenance("applyPhysicsImpulse")}
void apply_physics_impulse(PhysicsWorldHandle handle, PhysicsBody body, Vec3d impulse, std::optional<Vec3d> point) {
    PhysicsWorld& world = physics_world_record(handle);
    PhysicsBody& live = physics_body_record(world, body);
${this.lower(havokModule, "applyPhysicsImpulse", {
    bindings: [
        ...this.body("live"),
        ["point", opaque("point")],
        vec3("impulse"),
        ["loc", { cpp: "(*loc)", type: "vec3", absentCpp: "!loc" }],
        ...["0", "1", "2"].map((lane): [string, PinnedBinding] => [
            `t[0][${lane}]`,
            scalar(`t.position[${lane}]`),
        ]),
    ],
    arms: [
        erased("const hknp = world._hknp;"),
        thin
            ? answered(
                  thinImpulse,
                  "if (!point && thin_impulse(world, live, impulse)) return;",
              )
            : erased(thinImpulse),
        answered("let loc = point;", "std::optional<Vec3d> loc = point;"),
        answered(
            "const t = hknp.HP_Body_GetQTransform(body._hkBody)[1];",
            "const pal::PhysicsTransform t = pal::physics_body_get_transform(live.handle);",
        ),
        [
            "loc = { x: t[0][0], y: t[0][1], z: t[0][2] };",
            (lowerer, statement) => [
                `loc = ${lowerer.expression(((statement as ts.ExpressionStatement).expression as ts.BinaryExpression).right)};`,
            ],
        ],
    ],
    expression: lanes,
    recordLiteral: (_type, components) => `Vec3d{${components.join(", ")}}`,
})}
}
${this.provenance("applyPhysicsBodyForce")}
void apply_physics_body_force(PhysicsWorldHandle handle, PhysicsBody body, Vec3d force, Vec3d location) {
    const PhysicsWorld& world = physics_world_record(handle);
${this.lower(havokModule, "applyPhysicsBodyForce", {
    bindings: [["body", opaque("body")], vec3("force"), vec3("location")],
    calls: [
        ["worldStepSeconds", ([value]) => `world_step_seconds(${value})`],
        [
            "applyPhysicsBodyImpulse",
            (args) => `apply_physics_impulse(handle, ${args.join(", ")})`,
        ],
    ],
    recordLiteral: (_type, components) => `Vec3d{${components.join(", ")}}`,
})}
}`;
    }

    /** The public operations on bodies, shapes and aggregates. */
    public operations(): string {
        return [
            this.createBody(),
            this.bodySetters(),
            this.massProperties(),
            this.material(),
            this.prestep(),
            this.impulses(),
            this.remove(),
            this.aggregate(),
        ].join("\n\n");
    }
}

/**
 * `havok.ts`'s bodies, shapes' materials and aggregates, lowered from their
 * own statements. The adapter is storage: a body is a record the world lists
 * and callers hold copies of, so each function works on the listed record.
 */
export function lowerPhysicsBodies(
    context: LoweringContext,
    features: PhysicsBodyFeatures,
): {
    readonly motionType: string;
    readonly bodyState: string;
    readonly facade: string;
    readonly sync: string;
    readonly operations: string;
} {
    const bodies = new PhysicsBodyLowering(context, features);
    return {
        motionType: bodies.motionType(),
        bodyState: bodies.bodyState(),
        facade: bodies.facade(),
        sync: bodies.sync(),
        operations: bodies.operations(),
    };
}
