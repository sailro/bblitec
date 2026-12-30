import { stringLiteral } from "../cpp-literals.js";
import ts from "typescript";
import { cameraRecordRule } from "../compiler/properties.js";
import {
    cameraScalarWrite,
    cameraVectorComponentRead,
    cameraVectorComponentWrite,
} from "../compiler/camera-setters.js";
import { snakeCase } from "../cpp-literals.js";
import { soleDeclaration, type LoweringContext } from "./context.js";
import {
    absentBinding,
    PinnedNumericLowerer,
    type PinnedBinding,
    type PinnedCallSpelling,
    type PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";
import {
    lowerPinnedBody,
    type PinnedBodyScope,
} from "./pinned-body-lowerer.js";
import { sameSource } from "../compiler/syntax.js";

const ARC = "src/camera/arc-rotate.ts";
const CONTROLS = "src/camera/arc-rotate-controls.ts";
const OBSERVABLE = "src/math/observable-vec3.ts";
const axes = ["x", "y", "z"] as const;
const scalarFields = ["alpha", "beta", "radius"] as const;
/** attachControl's closure numbers. */
const ARC_ROTATE_GESTURE = [
    "lastX",
    "lastY",
    "pinchStartDist",
    "pinchStartRadius",
] as const;

/**
 * The statements of a pinned DOM handler that have no native counterpart,
 * which the camera controls elide: SDL captures a pressed mouse itself
 * (`canvas.setPointerCapture`), and no browser default exists to prevent
 * (`e.preventDefault()`). Every other statement is lowered, so a handler
 * that gained behaviour fails generation rather than vanishing.
 */
export function cameraPlatformStatement(
    context: LoweringContext,
    event: string,
): NonNullable<PinnedNumericScope["statement"]> {
    const elided = [
        `canvas.setPointerCapture(${event}.pointerId)`,
        `canvas.releasePointerCapture(${event}.pointerId)`,
        `${event}.preventDefault()`,
    ];
    return (statement) =>
        ts.isExpressionStatement(statement) &&
        elided.some((shape) =>
            context.expressionMatchesShape(statement.expression, shape),
        )
            ? []
            : undefined;
}

/** The members a pinned pointer handler reads of its PointerEvent `event`. */
export function cameraPointerBindings(
    event: string,
): [string, PinnedBinding][] {
    return [
        [`${event}.button`, { cpp: "event.button", type: "scalar" }],
        [`${event}.clientX`, { cpp: "event.client_x", type: "scalar" }],
        [`${event}.clientY`, { cpp: "event.client_y", type: "scalar" }],
    ];
}

/** The native state and hooks one pinned control handler is lowered over. */
interface ControlAdapter extends Partial<
    Pick<
        PinnedBodyScope,
        | "callShapes"
        | "statement"
        | "expression"
        | "recordLiteral"
        | "returnValue"
    >
> {
    bindings?: ReadonlyMap<string, PinnedBinding>;
    calls?: ReadonlyMap<string, PinnedCallSpelling>;
}

/** Source setters are the only transform-version writers. Matrix reads cannot
 * recover writes that returned a value to its starting point before a draw. */
export class CameraMutationLowerer {
    constructor(private readonly context: LoweringContext) {}

    private lower(
        file: ts.SourceFile,
        statements: readonly ts.Statement[],
        bindings: Map<string, PinnedBinding>,
        calls: ReadonlyMap<string, PinnedCallSpelling> = new Map(),
        adapter: Omit<ControlAdapter, "bindings" | "calls"> = {},
    ): string {
        return lowerPinnedBody(file, statements, {
            ...adapter,
            bindings,
            calls,
        });
    }

    private dirty(): string {
        const module = "src/scene/world-matrix-state.ts";
        const { file, declaration } = this.context.functionDeclaration(
            module,
            "createWorldMatrixState",
        );
        const invalidate = this.context.findNodes(
            declaration,
            (node): node is ts.FunctionDeclaration =>
                ts.isFunctionDeclaration(node) &&
                node.name?.text === "invalidate",
        )[0];
        if (!invalidate?.body)
            this.context.contractError(
                declaration,
                "Expected world-state invalidate body.",
            );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "_worldVersion"),
            "0",
            "Initial camera transform version",
        );
        const mark = this.context.findNodes(
            declaration,
            (node): node is ts.MethodDeclaration =>
                ts.isMethodDeclaration(node) &&
                this.context.propertyName(node.name) === "markLocalDirty",
        )[0];
        if (!mark?.body) {
            this.context.contractError(
                declaration,
                "Camera dirty entry changed.",
            );
        }
        this.context.assertStatementShapes(
            mark,
            mark.body.statements,
            "_cachedLocal = null; invalidate();",
            "Camera dirty entry",
        );
        const inventory = ts.createSourceFile(
            "camera-invalidate.ts",
            `const body = () => ${invalidate.body.getText(file)}`,
            ts.ScriptTarget.Latest,
            true,
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(inventory, "body"),
            `() => {
            _cachedWorld = null;
            _worldVersion++;
            for (const child of _children) { child._invalidate(); }
        }`,
            "Unparented camera dirty propagation",
        );
        const lowerer = new PinnedNumericLowerer(file, {
            bindings: new Map([
                [
                    "_worldVersion",
                    { cpp: "camera.world_matrix_version", type: "scalar" },
                ],
            ]),
            calls: new Map(),
        });
        return lowerer
            .statement(invalidate.body.statements[1]!, "    ")
            .join("\n");
    }

    public setters(): string {
        const { file, declaration } = this.context.functionDeclaration(
            ARC,
            "createArcRotateCamera",
        );
        const define = this.context.findNodes(
            declaration,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                this.context.propertyPath(node.expression)?.join(".") ===
                    "Object.defineProperty",
        );
        if (define.length !== 1)
            this.context.contractError(
                declaration,
                "Expected one shared arc camera scalar setter.",
            );
        const loop = this.context.findNodes(
            declaration,
            (node): node is ts.ForOfStatement =>
                ts.isForOfStatement(node) &&
                this.context.hasNode(
                    node.statement,
                    (child) => child === define[0],
                ),
        )[0];
        if (!loop)
            this.context.contractError(
                declaration,
                "Expected the shared scalar accessor loop.",
            );
        this.context.assertExpressionShape(
            this.context.unwrapExpression(loop.expression),
            '["alpha", "beta", "radius"]',
            "Tracked arc camera scalar fields",
        );
        const descriptor = define[0]!.arguments[2];
        if (!descriptor || !ts.isObjectLiteralExpression(descriptor))
            this.context.contractError(
                define[0]!,
                "Expected camera accessor descriptor.",
            );
        const setter = this.context.propertyInitializer(descriptor, "set");
        if (!ts.isArrowFunction(setter) || !ts.isBlock(setter.body))
            this.context.contractError(
                setter,
                "Expected camera scalar setter body.",
            );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "onDirty"),
            "(): void => wm.markLocalDirty()",
            "Arc camera dirty callback",
        );
        const scalar = this.lower(
            file,
            setter.body.statements,
            new Map([
                [
                    "scalars[key]",
                    { cpp: "camera.*field", type: "scalar", mutable: true },
                ],
                ["v", { cpp: "value", type: "scalar" }],
            ]),
            new Map([
                ["onDirty", () => "dirty_camera_transform(camera)"],
                [
                    "cam._clampToLimits",
                    () => "clamp_installed_camera_limits(camera)",
                ],
            ]),
        );
        const observable = this.context.sourceFile(OBSERVABLE);
        const componentBodies = axes.map((axis) => {
            const setter = this.context.findNodes(
                observable,
                (node): node is ts.SetAccessorDeclaration =>
                    ts.isSetAccessorDeclaration(node) &&
                    this.context.propertyName(node.name) === axis,
            )[0];
            if (!setter?.body)
                this.context.contractError(
                    observable,
                    `Missing observable ${axis} setter.`,
                );
            return this.lower(
                observable,
                setter.body.statements,
                new Map([
                    [
                        `this._${axis}`,
                        { cpp: "(camera.*vector).*component", type: "scalar" },
                    ],
                    ["v", { cpp: "value", type: "scalar" }],
                ]),
                new Map([
                    ["this._onDirty", () => "dirty_camera_transform(camera)"],
                ]),
            );
        });
        if (!componentBodies.every((body) => body === componentBodies[0]))
            this.context.contractError(
                observable,
                "Observable vector component setters differ.",
            );
        const bulk = this.context.findNodes(
            observable,
            (node): node is ts.MethodDeclaration =>
                ts.isMethodDeclaration(node) &&
                this.context.propertyName(node.name) === "set",
        )[0];
        if (!bulk?.body)
            this.context.contractError(
                observable,
                "Missing observable bulk setter.",
            );
        const bulkBody = this.lower(
            observable,
            bulk.body.statements,
            new Map(
                axes.flatMap((axis): [string, PinnedBinding][] => [
                    [
                        `this._${axis}`,
                        { cpp: `(camera.*vector).${axis}`, type: "scalar" },
                    ],
                    [axis, { cpp: `value.${axis}`, type: "scalar" }],
                ]),
            ),
            new Map([
                ["this._onDirty", () => "dirty_camera_transform(camera)"],
            ]),
        );
        const freeModule = "src/camera/free-camera.ts";
        const { file: freeFile, declaration: freeFactory } =
            this.context.functionDeclaration(freeModule, "_createFreeCamera");
        this.context.assertExpressionShape(
            this.context.variableInitializer(freeFactory, "onDirty"),
            "() => wm.markLocalDirty()",
            "Free camera dirty callback",
        );
        const freeSetters = ["_yaw", "_pitch"].map((field) => {
            const define = this.context.findNodes(
                freeFactory,
                (node): node is ts.CallExpression =>
                    ts.isCallExpression(node) &&
                    this.context.propertyPath(node.expression)?.join(".") ===
                        "Object.defineProperty" &&
                    sameSource(node.arguments[1], stringLiteral(field)),
            )[0];
            const descriptor = define?.arguments[2];
            if (!descriptor || !ts.isObjectLiteralExpression(descriptor))
                this.context.contractError(
                    freeFactory,
                    `Expected free camera ${field} descriptor.`,
                );
            const setter = descriptor.properties.find(
                (node): node is ts.MethodDeclaration =>
                    ts.isMethodDeclaration(node) &&
                    this.context.propertyName(node.name) === "set",
            );
            if (!setter?.body)
                this.context.contractError(
                    descriptor,
                    `Expected free camera ${field} setter.`,
                );
            return this.lower(
                freeFile,
                setter.body.statements,
                new Map([
                    [
                        field,
                        { cpp: "camera.*field", type: "scalar", mutable: true },
                    ],
                    ["v", { cpp: "value", type: "scalar" }],
                ]),
                new Map([["onDirty", () => "dirty_camera_transform(camera)"]]),
            );
        });
        if (freeSetters[0] !== freeSetters[1])
            this.context.contractError(
                freeFactory,
                "Free camera scalar setters differ.",
            );
        return `// ${this.context.provenance(ARC, "createArcRotateCamera", OBSERVABLE)}
void dirty_camera_transform(CameraRecord& camera) {
${this.dirty()}
}
void clamp_installed_camera_limits(CameraRecord& camera) {
    if (camera.limits_installed) clamp_camera_to_limits(camera);
}
void write_camera_scalar(CameraRecord& camera, double CameraRecord::*field, double value) {
    if (field == &CameraRecord::free_yaw || field == &CameraRecord::free_pitch) {
${freeSetters[0]}
        return;
    }
    if (field != &CameraRecord::alpha && field != &CameraRecord::beta && field != &CameraRecord::radius) {
        camera.*field = value;
        return;
    }
${scalar}
}
void write_camera_vector_component(CameraRecord& camera, Vec3d CameraRecord::*vector,
    double Vec3d::*component, double value) {
${componentBodies[0]}
}
void write_camera_target_component(CameraRecord& camera, double Vec3d::*component, double value) {
    if (camera.target_object)
        camera.target_object->write(component, value);
    else
        write_camera_vector_component(camera, &CameraRecord::target, component, value);
}
void set_camera_vector(CameraRecord& camera, Vec3d CameraRecord::*vector, Vec3d value) {
${bulkBody}
}
void set_camera_target(CameraRecord& camera, Vec3d value) {
    if (camera.target_object)
        camera.target_object->set(value);
    else
        set_camera_vector(camera, &CameraRecord::target, value);
}`;
    }

    /** Lower the actual pin body in place: its camera writes go through the
     * setters their bindings name, and numeric lowering keeps every
     * condition, intermediate and store order. */
    private controlBody(name: string, adapter: ControlAdapter = {}): string {
        const file = this.context.sourceFile(CONTROLS);
        const declaration = this.context.findNodes(
            file,
            (node): node is ts.FunctionDeclaration =>
                ts.isFunctionDeclaration(node) && node.name?.text === name,
        )[0];
        if (!declaration?.body)
            this.context.contractError(file, `Missing ${name}.`);
        const { declaration: attach } = this.context.functionDeclaration(
            CONTROLS,
            "attachControl",
        );
        // attachControl's own arrow helpers this body calls (`decayInertia`)
        // are declared ahead of it, as the closure has them.
        const helpers = new Set<ts.VariableStatement>();
        for (const call of this.context.findNodes(
            declaration.body,
            ts.isCallExpression,
        )) {
            const helper = ts.isIdentifier(call.expression)
                ? this.context.declarationOf(call.expression)
                : undefined;
            const statement = helper?.parent.parent;
            if (
                helper &&
                ts.isVariableDeclaration(helper) &&
                helper.initializer &&
                ts.isArrowFunction(
                    this.context.unwrapExpression(helper.initializer),
                ) &&
                statement &&
                ts.isVariableStatement(statement) &&
                statement.parent === attach.body
            )
                helpers.add(statement);
        }
        const statements = [...helpers, ...declaration.body.statements];
        const bindings = new Map<string, PinnedBinding>();
        bindings.set("Math.PI", { cpp: "pi_double", type: "scalar" });
        for (const property of [
            "inertialAlphaOffset",
            "inertialBetaOffset",
            "inertialRadiusOffset",
            "inertialPanningX",
            "inertialPanningY",
            "inertia",
            "panningInertia",
            "angularSensibility",
            "panningSensibility",
            "wheelPrecision",
        ]) {
            bindings.set(`camera.${property}`, {
                cpp: `camera.${snakeCase(property)}`,
                type: "scalar",
            });
        }
        for (const access of statements.flatMap((statement) =>
            this.context.findNodes(statement, ts.isPropertyAccessExpression),
        )) {
            const path = this.context.propertyPath(access);
            if (path?.length === 2 && path[0] === "camera") {
                const stored = cameraRecordRule(path[1]!);
                const setter = scalarFields.find((name) => name === path[1]);
                if (stored?.optional)
                    bindings.set(path.join("."), {
                        cpp: `*camera.${stored.field}`,
                        type: "scalar",
                        absentCpp: `!camera.${stored.field}.has_value()`,
                    });
                else if (stored)
                    bindings.set(path.join("."), {
                        cpp: `camera.${stored.field}`,
                        type: "scalar",
                        ...(setter
                            ? {
                                  store: (value: string) =>
                                      cameraScalarWrite(
                                          "camera",
                                          setter,
                                          value,
                                      ),
                              }
                            : {}),
                    });
            }
        }
        // The target vector is the camera's own: an alias of it
        // (`const target = camera.target`) writes through the same setters.
        bindings.set("camera.target", {
            cpp: "camera_target(camera)",
            type: "opaque",
        });
        for (const axis of axes)
            bindings.set(`camera.target.${axis}`, {
                cpp: cameraVectorComponentRead("camera", "target", axis),
                type: "scalar",
                store: (value) =>
                    cameraVectorComponentWrite("camera", "target", axis, value),
            });
        // The keyboard enabler and keyboard options are refused by the scene intrinsic.
        this.context.assertExpressionShape(
            this.context.variableInitializer(attach, "keyboardAttachment"),
            "_arcRotateKeyboardFactory?.(camera, canvas, options?.keyboard)",
            "Optional keyboard attachment",
        );
        bindings.set("keyboardAttachment", absentBinding());
        for (const constant of [
            "ROTATION_EPSILON",
            "RADIUS_EPSILON",
            "PANNING_EPSILON",
        ]) {
            bindings.set(constant, {
                cpp: this.context.doubleLiteral(
                    this.context.numericValue(
                        this.context.variableInitializer(attach, constant),
                        file,
                    ),
                ),
                type: "scalar",
            });
        }
        for (const [source, binding] of adapter.bindings ?? [])
            bindings.set(source, binding);
        const { bindings: _bindings, calls, ...scope } = adapter;
        return this.lower(file, statements, bindings, calls, scope);
    }

    public clamp(): string {
        return this.controlBody("clampCameraToLimits");
    }
    public inertia(): string {
        return this.controlBody("applyInertia");
    }

    /**
     * The native side of attachControl's closure: the drag flags are the
     * attachment's, the numbers and touches its gesture `state`'s
     * (`ARC_ROTATE_GESTURE`), and the optional `AttachControlOptions`
     * predicates its deferral hooks (the scene intrinsic compiles each as a
     * zero-argument predicate and refuses the other options, so the pointer
     * mappings are absent).
     */
    private gestureAdapter(): ControlAdapter {
        const hook = (member: string): string =>
            `(control.${member} && control.${member}())`;
        return {
            bindings: new Map<string, PinnedBinding>([
                ["isDragging", { cpp: "control.dragging", type: "bool" }],
                ["isPanning", { cpp: "control.panning", type: "bool" }],
                ["options?.pointerMappings", absentBinding()],
                ...ARC_ROTATE_GESTURE.map((name): [string, PinnedBinding] => [
                    name,
                    { cpp: `state.${name}`, type: "scalar" },
                ]),
                [
                    "activeTouches.size",
                    {
                        cpp: "static_cast<double>(state.activeTouches.size())",
                        type: "scalar",
                    },
                ],
                ["e", { cpp: "event", type: "opaque" }],
                ...cameraPointerBindings("e"),
            ]),
            calls: new Map<string, PinnedCallSpelling>([
                [
                    "options?.isExternalDragActive?.()",
                    () => hook("external_drag_active"),
                ],
                [
                    "options?.isExternalPickPending?.()",
                    () => hook("external_pick_pending"),
                ],
            ]),
            statement: cameraPlatformStatement(this.context, "e"),
        };
    }

    /** The gesture state attachControl's handlers share, from the pin's own initial values. */
    public gestureState(): string {
        const { file, declaration } = this.context.functionDeclaration(
            CONTROLS,
            "attachControl",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "activeTouches"),
            "new Map<number, { x: number; y: number }>()",
            "Arc rotate touch owner",
        );
        return `struct ArcRotateGesture {
${ARC_ROTATE_GESTURE.map(
    (name) =>
        `    double ${name} = ${this.context.doubleLiteral(this.context.numericValue(this.context.variableInitializer(declaration, name), file))};`,
).join("\n")}
    js::Map<double, Vec2d> activeTouches;
};`;
    }

    /**
     * attachControl's onPointerDown. The chosen `ArcRotatePointerAction` is a
     * JavaScript string, held as the optional string view it is (`undefined`
     * for a button that starts no gesture).
     */
    public pointerDown(): string {
        const adapter = this.gestureAdapter();
        const bindings = new Map(adapter.bindings);
        bindings.set('e.pointerType === "touch"', {
            cpp: 'event.pointer_type == "touch"',
            type: "bool",
        });
        bindings.set("options?.shouldHandlePointerDown", {
            cpp: "static_cast<bool>(control.should_handle_pointer_down)",
            type: "bool",
        });
        bindings.set("pointerAction", {
            cpp: "(*pointer_action)",
            type: "opaque",
            absentCpp: "!pointer_action.has_value()",
        });
        const calls = new Map(adapter.calls);
        calls.set(
            "options.shouldHandlePointerDown",
            () => "control.should_handle_pointer_down(event)",
        );
        const platform = adapter.statement!;
        return this.controlBody("onPointerDown", {
            bindings,
            calls,
            statement: (statement, lowerer, indent) => {
                const elided = platform(statement, lowerer, indent);
                if (elided) return elided;
                const declared = singleDeclaration(statement);
                return declared?.name === "pointerAction"
                    ? [
                          `${indent}const std::optional<std::string_view> pointer_action = ${lowerer.expression(declared.initializer)};`,
                      ]
                    : undefined;
            },
            expression: (node) =>
                ts.isStringLiteral(node)
                    ? `std::string_view{${stringLiteral(node.text)}}`
                    : ts.isIdentifier(node) && node.text === "undefined"
                      ? "std::optional<std::string_view>{}"
                      : undefined,
        });
    }

    public pointerMove(): string {
        return this.controlBody("onPointerMove", this.gestureAdapter());
    }

    public pointerUp(): string {
        return this.controlBody("onPointerUp", this.gestureAdapter());
    }

    /** attachControl's onWheel, over the DOM `deltaY` the platform reports. */
    public wheel(): string {
        const adapter = this.gestureAdapter();
        const bindings = new Map(adapter.bindings);
        bindings.set("e.deltaY", { cpp: "delta_y", type: "scalar" });
        return this.controlBody("onWheel", { ...adapter, bindings });
    }

    /**
     * attachControl's touch handlers and the two closure helpers they share.
     * `state.activeTouches` holds each touch's `{ x, y }`, and an iterator
     * over it pulls the touches in the order they landed.
     */
    private touchBody(name: string): string {
        const adapter = this.gestureAdapter();
        const values =
            "js::map_iterator<Vec2d, js::MapPart::values>(state.activeTouches)";
        const changed = "event.changed_touches.at(static_cast<std::size_t>(i))";
        // The locals holding a touch or an iterator, by their initializer.
        const locals = [
            ["e.changedTouches[i]!", "const PlatformTouchPoint&", changed],
            ["activeTouches.values()", "auto", values],
            [
                "iter.next().value!",
                "const Vec2d",
                "js::present(iter.next().value)",
            ],
            [
                "activeTouches.values().next().value!",
                "const Vec2d",
                `js::present(${values}.next().value)`,
            ],
        ] as const;
        const bindings = new Map(adapter.bindings);
        bindings.set("e.changedTouches.length", {
            cpp: "static_cast<double>(event.changed_touches.size())",
            type: "scalar",
        });
        for (const [member, field] of [
            ["identifier", "identifier"],
            ["clientX", "client_x"],
            ["clientY", "client_y"],
        ])
            bindings.set(`touch.${member}`, {
                cpp: `touch.${field}`,
                type: "scalar",
            });
        for (const point of ["p", "p0", "p1"])
            for (const axis of ["x", "y"])
                bindings.set(`${point}.${axis}`, {
                    cpp: `${point}.${axis}`,
                    type: "scalar",
                });
        const calls = new Map(adapter.calls);
        calls.set("trackTouches", () => "track_touches(state, event)");
        calls.set("pinchDistance", () => "pinch_distance(state)");
        calls.set(
            "activeTouches.set",
            (args) => `state.activeTouches.set(${args.join(", ")})`,
        );
        calls.set(
            "activeTouches.delete",
            (args) =>
                `static_cast<void>(state.activeTouches.erase(${args.join(", ")}))`,
        );
        const platform = adapter.statement!;
        return this.controlBody(name, {
            bindings,
            calls,
            callShapes: new Map([["trackTouches", "bool"]]),
            recordLiteral: (type, components) =>
                type === "vec2"
                    ? `Vec2d{${components.join(", ")}}`
                    : this.context.contractError(
                          this.context.sourceFile(CONTROLS),
                          `Unexpected ${type} record in ${name}.`,
                      ),
            returnValue: (node, lowerer) =>
                node ? lowerer.expression(node) : "",
            statement: (statement, lowerer, indent) => {
                const elided = platform(statement, lowerer, indent);
                if (elided) return elided;
                const declared = singleDeclaration(statement);
                const local =
                    declared &&
                    locals.find(([shape]) =>
                        this.context.expressionMatchesShape(
                            declared.initializer,
                            shape,
                        ),
                    );
                return local
                    ? [`${indent}${local[1]} ${declared.name} = ${local[2]};`]
                    : undefined;
            },
            expression: (node) =>
                this.context.expressionMatchesShape(
                    node,
                    "e.changedTouches[i]!.identifier",
                )
                    ? `${changed}.identifier`
                    : undefined,
        });
    }

    /** The closure's `trackTouches` and `pinchDistance`, over the gesture state. */
    public touchHelpers(): string {
        return `bool track_touches(ArcRotateGesture& state, const PlatformTouchEvent& event) {
${this.touchBody("trackTouches")}
}

double pinch_distance(const ArcRotateGesture& state) {
${this.touchBody("pinchDistance")}
}`;
    }
    public touchStart(): string {
        return this.touchBody("onTouchStart");
    }
    public touchMove(): string {
        return this.touchBody("onTouchMove");
    }
    public touchEnd(): string {
        return this.touchBody("onTouchEnd");
    }
}

/** The one named and initialized variable `statement` declares. */
function singleDeclaration(
    statement: ts.Statement,
): { name: string; initializer: ts.Expression } | undefined {
    const declaration = soleDeclaration(statement);
    return declaration?.initializer && ts.isIdentifier(declaration.name)
        ? { name: declaration.name.text, initializer: declaration.initializer }
        : undefined;
}
