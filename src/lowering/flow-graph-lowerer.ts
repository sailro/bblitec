/**
 * A glTF `KHR_interactivity` flow graph, lowered from the pin's own block
 * definitions.
 *
 * Upstream the graph is data the runtime interprets: `runtime.ts` pulls a
 * data input by running the producer block's `updateOutputs` on every read
 * and pushes a signal by calling each target's `execute`, and every block is
 * a `FgBlockDef` record of pure functions over `(block, ctx, env)`. The
 * graph itself is fixed by the asset, so this module PARTIALLY EVALUATES
 * each reached block's pinned body over the parsed graph
 * (`src/pinned-flow-graph.ts` ran the pin's parser) and emits one C++
 * function per block:
 *
 *   - Everything a body decides from the graph -- the socket a pull names,
 *     the producer it is wired to, a configuration value, the variables a
 *     `variable/set` writes, the accessor a pointer resolved to, the shape
 *     tests `fg-math` makes on its operands -- is decided here, by
 *     evaluating the pinned statements over plain data.
 *   - Everything that depends on run-time state -- a variable's value, a
 *     transport slot another block wrote, an accessor read, a pointer
 *     event's node -- is a residual C++ expression carrying the shape the
 *     graph gave it, and the arithmetic the pinned bodies perform on it is
 *     emitted from those same bodies.
 *
 * The runtime plumbing (`getDataValue`, `setDataValue`, `activateSignal`,
 * the scene coordinator and the pointer bridge) is dictionary traffic over
 * string keys with no arithmetic in it; it is restated here over the static
 * graph and its pinned bodies are asserted shape by shape, so a changed
 * pull, push or dispatch rule fails generation by name. A block type, a
 * pointer form or a construct this module does not evaluate refuses by
 * name rather than approximating.
 */
import ts from "typescript";
import { foldMathCall, MATH_MEMBERS } from "../compiler/math-intrinsics.js";
import {
    doubleLiteral,
    sanitizeCppIdentifier,
    snakeCase,
} from "../cpp-literals.js";
import type {
    FlowGraphAssetPrograms,
    FlowGraphBlock,
    FlowGraphProgram,
    FlowGraphSocket,
} from "../pinned-flow-graph.js";
import {
    type LoweredSource,
    LoweringContext,
    statementKind,
} from "./context.js";
import { CPP_RECORD, CPP_SCALAR } from "./cpp-types.js";
import {
    lowerFlowGraphDisposal,
    lowerFlowGraphMembership,
    lowerGltfFlowGraphLifecycle,
} from "./gltf/flow-graph-lifecycle.js";
import {
    PINNED_ARITHMETIC_OPERATORS,
    PINNED_RELATIONAL_OPERATORS,
    jsBitwiseCall,
    pinnedRemainderCall,
} from "./pinned-operators.js";
import {
    type Callable,
    type Classified,
    type Completion,
    Env,
    type Frame,
    type FunctionCallable,
    NORMAL,
    PartialEvaluator,
    type PinnedDeclaration,
    type RecordEntry,
    type ValueModel,
} from "./pinned-partial-evaluator.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import { recordAt } from "../compiler/record-access.js";
import { sameSource, soleBindingName } from "../compiler/syntax.js";

/** A graph-authored name as one C++ identifier fragment. */
function identifier(name: string): string {
    return snakeCase(sanitizeCppIdentifier(name));
}

const RUNTIME_MODULE = "src/flow-graph/runtime.ts";
const REGISTRY_MODULE = "src/flow-graph/block-registry.ts";
const BLOCK_TYPE_MODULE = "src/flow-graph/block-type.ts";
const POINTER_TEMPLATE_MODULE = "src/flow-graph/pointer-template.ts";
const PATH_CONVERTER_MODULE = "src/flow-graph/gltf/path-converter.ts";
const SCENE_MODULE = "src/flow-graph/scene-flow-graph.ts";
const POINTER_MODULE = "src/flow-graph/scene-flow-graph-pointer.ts";
const LOADER_MODULE = "src/loader-gltf/gltf-feature-interactivity.ts";

/**
 * The pin's event channel names (`FgEventType`) the lowering dispatches.
 * `Tick`, `CustomEvent` and `Key` blocks are refused by type below.
 */
const START_EVENT = "start";
const POINTER_EVENT = "pointer";

/** Read the start event reference string directly from `fireFlowGraphStart`. */
function pinnedStartEventReference(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        RUNTIME_MODULE,
        "fireFlowGraphStart",
    );
    const call = context.callExpression(declaration, "pumpFlowGraphLifecycle");
    const payload = call.arguments[2]
        ? context.unwrapExpression(call.arguments[2])
        : undefined;
    if (
        !sameSource(call.arguments[1], "FgEventType.Start") ||
        !payload ||
        !ts.isObjectLiteralExpression(payload)
    ) {
        context.contractError(
            call,
            "Expected fireFlowGraphStart to pump FgEventType.Start with an object payload.",
        );
    }
    return context.stringValue(
        context.propertyInitializer(payload, "event"),
        file,
    );
}

/** Read the pointer event reference and controllerIndex directly from `dispatchFlowGraphPointerPick`. */
function pinnedPointerDispatchPayload(context: LoweringContext): {
    controllerIndex: number;
    event: string;
} {
    const { file, declaration } = context.functionDeclaration(
        POINTER_MODULE,
        "dispatchFlowGraphPointerPick",
    );
    const call = context.callExpression(declaration, "pumpFlowGraphEvent");
    const payload = call.arguments[2]
        ? context.unwrapExpression(call.arguments[2])
        : undefined;
    if (
        !sameSource(call.arguments[1], "FgEventType.Pointer") ||
        !payload ||
        !ts.isObjectLiteralExpression(payload)
    ) {
        context.contractError(
            call,
            "Expected dispatchFlowGraphPointerPick to pump FgEventType.Pointer with an object payload.",
        );
    }
    // Verify `nodeIndex` is still carried in the payload literal.
    context.propertyInitializer(payload, "nodeIndex");
    return {
        controllerIndex: context.numericValue(
            context.propertyInitializer(payload, "controllerIndex"),
            file,
        ),
        event: context.stringValue(
            context.propertyInitializer(payload, "event"),
            file,
        ),
    };
}

/**
 * Lower the primary-button press condition (`onPointerDown`) and tap-release
 * rejection guard (`onPointerUp`) directly from `refreshFlowGraphPointerPicking`.
 */
function lowerPointerEventGuards(context: LoweringContext): {
    pressCondition: string;
    releaseRejectCondition: string;
} {
    const { file, declaration } = context.functionDeclaration(
        POINTER_MODULE,
        "refreshFlowGraphPointerPicking",
    );
    const handlerIfCondition = (name: string): ts.Expression => {
        const initializer = context.unwrapExpression(
            context.variableInitializer(declaration, name),
        );
        if (!ts.isArrowFunction(initializer) || !ts.isBlock(initializer.body)) {
            context.contractError(
                initializer,
                `Expected ${name} in refreshFlowGraphPointerPicking to be a block arrow function.`,
            );
        }
        const guard = initializer.body.statements.find(ts.isIfStatement);
        if (!guard) {
            context.contractError(
                initializer,
                `Expected ${name} in refreshFlowGraphPointerPicking to contain a guard if-statement.`,
            );
        }
        return guard.expression;
    };

    const downCondition = handlerIfCondition("onPointerDown");
    const downLowerer = new PinnedNumericLowerer(file, {
        bindings: new Map<string, PinnedBinding>([
            ["pointer.button", { cpp: "event.button", type: "scalar" }],
        ]),
        calls: new Map(),
    });
    const pressCondition = downLowerer.truthTest(downCondition);

    const upCondition = handlerIfCondition("onPointerUp");
    const upLowerer = new PinnedNumericLowerer(file, {
        bindings: new Map<string, PinnedBinding>([
            [
                "start",
                {
                    cpp: "start",
                    type: "opaque",
                    absentCpp: "!start.has_value()",
                },
            ],
            ["pointer.offsetX", { cpp: "event.client_x", type: "scalar" }],
            ["pointer.offsetY", { cpp: "event.client_y", type: "scalar" }],
            ["start.x", { cpp: "start->x", type: "scalar" }],
            ["start.y", { cpp: "start->y", type: "scalar" }],
        ]),
        calls: new Map(),
        expression: (expression) => {
            const unwrapped = context.unwrapExpression(expression);
            if (
                ts.isBinaryExpression(unwrapped) &&
                unwrapped.operatorToken.kind ===
                    ts.SyntaxKind.ExclamationEqualsEqualsToken &&
                sameSource(unwrapped.left, "start.pointerId") &&
                sameSource(unwrapped.right, "pointer.pointerId")
            ) {
                // Native mouse events carry one pointer, so press and release share identity.
                return "false";
            }
            return undefined;
        },
    });
    const releaseRejectCondition = upLowerer.truthTest(upCondition);
    return { pressCondition, releaseRejectCondition };
}

// ── Values ───────────────────────────────────────────────────────────────────

/** The shape a residual C++ expression carries. */
type Shape = "number" | "boolean" | "string" | "vec2" | "vec3" | "vec4";

type Val =
    /** A value generation knows: JSON data, a serialized record, a string. */
    | { k: "static"; value: unknown }
    /** A C++ expression of a known shape. */
    | { k: "residual"; cpp: string; shape: Shape }
    /** An object literal the body built, member by member. */
    | { k: "record"; members: Map<string, Val> }
    /** An array literal with at least one residual element. */
    | { k: "array"; elements: Val[] }
    | {
          k: "closure";
          node: ts.ArrowFunction | ts.FunctionExpression;
          env: FgEnv;
          file: ts.SourceFile;
          module: string;
      }
    | {
          k: "function";
          declaration: ts.FunctionDeclaration | ts.MethodDeclaration;
          file: ts.SourceFile;
          module: string;
          thisValue?: Val;
      }
    | { k: "opaque"; tag: OpaqueTag; data?: unknown };

type OpaqueTag =
    | "ctx"
    | "env"
    | "user-vars"
    | "accessor"
    | "accessor-get"
    | "accessor-set"
    | "def"
    | "math"
    | "string-ctor"
    | "number-ctor"
    | "array-ctor"
    | "object-ctor"
    | "typed-array-ctor"
    | "incoming-signal";

/** One native accessor, the port of a `path-converter.ts` resolution. */
interface NativeAccessor {
    pointer: string;
    /** The pin's `FgType` tag the accessor declares. */
    type: string;
    shape: Shape;
    get: () => Val;
    /** Absent where the pin's accessor has no setter. */
    set?: (value: Val, emit: (line: string) => void) => void;
}

const STATIC_UNDEFINED: Val = { k: "static", value: undefined };

/** What a name binds: its value, and whether a `let` may rebind it. */
interface Binding {
    value: Val;
    mutable: boolean;
}

type FgEnv = Env<Binding>;

function isNullish(value: Val): boolean {
    return (
        value.k === "static" &&
        (value.value === undefined || value.value === null)
    );
}

function staticBoolean(value: boolean): Val {
    return { k: "static", value };
}

function staticNumber(value: number): Val {
    return { k: "static", value };
}

// The graph's four-lane shape has no positional record in the shared
// registry (no pinned body the translators serve builds one), so its
// storage is spelled here beside the registry's.
const SHAPE_CPP: Record<Shape, string> = {
    number: CPP_SCALAR.number,
    boolean: CPP_SCALAR.boolean,
    string: CPP_SCALAR.string,
    vec2: CPP_RECORD.vec2.storage,
    vec3: CPP_RECORD.vec3.storage,
    vec4: "Vec4d",
};

const VECTOR_LANES: Record<"vec2" | "vec3" | "vec4", readonly string[]> = {
    vec2: ["x", "y"],
    vec3: ["x", "y", "z"],
    vec4: ["x", "y", "z", "w"],
};

/** The pin's `FgType` tag of a socket or variable, as a native shape. */
function shapeOfFgType(type: string): Shape | "int" | undefined {
    switch (type) {
        case "number":
            return "number";
        case "boolean":
            return "boolean";
        case "string":
        case "ref":
            return "string";
        case "FlowGraphInteger":
            return "int";
        case "Vector2":
            return "vec2";
        case "Vector3":
            return "vec3";
        case "Vector4":
        case "Quaternion":
            return "vec4";
        default:
            return undefined;
    }
}

/** A residual expression's shape, or the static value's. */
function shapeOf(
    value: Val,
): Shape | "int" | "record" | "array" | "undefined" | "null" | "other" {
    switch (value.k) {
        case "residual":
            return value.shape;
        case "static": {
            const raw = value.value;
            if (typeof raw === "number") return "number";
            if (typeof raw === "boolean") return "boolean";
            if (typeof raw === "string") return "string";
            if (raw === undefined) return "undefined";
            if (raw === null) return "null";
            if (Array.isArray(raw)) return "array";
            if (typeof raw === "object") {
                const record = raw as Record<string, unknown>;
                if (record.__fgInt === true) return "int";
                const lanes = Object.keys(record).sort().join(",");
                if (lanes === "x,y") return "vec2";
                if (lanes === "x,y,z") return "vec3";
                if (lanes === "w,x,y,z") return "vec4";
                return "record";
            }
            return "other";
        }
        case "record": {
            const names = [...value.members.keys()].sort().join(",");
            if (
                value.members.get("__fgInt")?.k === "static" &&
                (value.members.get("__fgInt") as { value: unknown }).value ===
                    true
            ) {
                return "int";
            }
            if (names === "x,y") return "vec2";
            if (names === "x,y,z") return "vec3";
            if (names === "w,x,y,z") return "vec4";
            return "record";
        }
        case "array":
            return "array";
        default:
            return "other";
    }
}

function cppOfStatic(value: unknown, at: () => never): string {
    if (typeof value === "number") return doubleLiteral(value);
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        const lanes = Object.keys(record).sort().join(",");
        const storage =
            lanes === "x,y"
                ? "FlowGraphVec2"
                : lanes === "x,y,z"
                  ? "FlowGraphVec3"
                  : lanes === "w,x,y,z"
                    ? "FlowGraphVec4"
                    : undefined;
        if (storage) {
            const names =
                VECTOR_LANES[
                    storage === "FlowGraphVec2"
                        ? "vec2"
                        : storage === "FlowGraphVec3"
                          ? "vec3"
                          : "vec4"
                ];
            return `${storage}{${names.map((lane) => cppOfStatic(record[lane], at)).join(", ")}}`;
        }
    }
    return at();
}

// ── The per-graph lowering ───────────────────────────────────────────────────

interface SlotState {
    member: string;
    /** `int` slots hold the `fgInt` record's `value` lane as a double. */
    shape: Shape | "int";
    /** A slot every store writes the same static value into. */
    staticValue?: unknown;
    stored: boolean;
}

interface VariableState {
    member: string;
    shape: Shape | "int";
}

interface EmittedFunction {
    name: string;
    signature: string;
    lines: string[];
}

/**
 * The residual body being emitted: its lines and the indentation of the
 * statement under evaluation. A nested residual `if` deepens the indent.
 */
class Emitter {
    public readonly lines: string[] = [];
    public indent = "    ";

    public emit(line: string): void {
        this.lines.push(`${this.indent}${line}`);
    }
}

class GraphLowering {
    private readonly blocks = new Map<string, FlowGraphBlock>();
    /** Output slots some consumer's input names, by `<block>:<socket>`. */
    private readonly consumed = new Set<string>();
    private readonly slots = new Map<string, SlotState>();
    private readonly variables = new Map<string, VariableState>();
    private readonly members: string[] = [];
    private readonly functions: EmittedFunction[] = [];
    private readonly lowered = new Map<string, string>();
    private readonly lowering = new Set<string>();
    private readonly accessors = new Map<string, NativeAccessor | null>();
    private readonly selectableNodes = new Map<number, string>();
    /** The module-scope environments, shared by every block's interpreter. */
    public readonly moduleEnvs = new Map<string, FgEnv>();
    private readonly startBlocks: FlowGraphBlock[] = [];
    private readonly pointerBlocks: FlowGraphBlock[] = [];

    public constructor(
        private readonly context: LoweringContext,
        private readonly owner: FlowGraphLowerer,
        private readonly program: FlowGraphProgram,
        public readonly namespace: string,
    ) {
        for (const block of program.blocks) this.blocks.set(block.id, block);
        for (const block of program.blocks) {
            for (const socket of block.dataIn) {
                if (socket.source) {
                    this.consumed.add(
                        `${socket.source.blockId}:${socket.source.socket}`,
                    );
                }
            }
        }
    }

    // ── Entry ─────────────────────────────────────────────────────────────

    public lower(): string {
        for (const [name, variable] of Object.entries(this.program.variables)) {
            const shape = shapeOfFgType(variable.type);
            if (!shape || shape === "string") {
                throw new Error(
                    `The flow-graph lowering does not store a ${variable.type} variable ('${name}').`,
                );
            }
            const member = `var_${identifier(name)}`;
            const seed = variable.value;
            this.variables.set(name, { member, shape });
            this.members.push(
                `${this.memberType(shape)} ${member} = ${this.memberInitializer(shape, seed)};`,
            );
        }
        for (const pointer of Object.keys(this.program.accessors))
            this.accessorFor(pointer);
        for (const block of this.program.blocks) {
            this.owner.blockDefinition(block.type);
            if (block.event === undefined) continue;
            if (block.event === START_EVENT) this.startBlocks.push(block);
            else if (block.event === POINTER_EVENT)
                this.pointerBlocks.push(block);
            else {
                throw new Error(
                    `The flow-graph lowering does not dispatch the '${block.event}' event ` +
                        `channel (block ${block.id}, ${block.type}).`,
                );
            }
        }
        // The pin fires every receiver of a channel in block order
        // (`pumpFlowGraphLifecycle` filters `rt.graph.blocks`).
        for (const block of this.startBlocks) this.ensureExecute(block.id);
        for (const block of this.pointerBlocks) this.ensureExecute(block.id);
        return this.emit();
    }

    private memberType(shape: Shape | "int"): string {
        return shape === "int" ? "double" : SHAPE_CPP[shape];
    }

    private memberInitializer(shape: Shape | "int", seed: unknown): string {
        if (shape === "int") {
            const record = seed as { value?: unknown } | undefined;
            return doubleLiteral(
                typeof record?.value === "number" ? record.value : 0,
            );
        }
        if (shape === "number")
            return doubleLiteral(typeof seed === "number" ? seed : 0);
        if (shape === "boolean") return seed ? "true" : "false";
        return cppOfStatic(seed, () => {
            throw new Error(`A ${shape} variable seed must be a vector.`);
        });
    }

    // ── Accessors: the port of path-converter.ts over static pointers ─────

    public accessorFor(pointer: string): NativeAccessor | null {
        const cached = this.accessors.get(pointer);
        if (cached !== undefined) return cached;
        const accessor = this.resolvePointer(pointer);
        this.accessors.set(pointer, accessor);
        return accessor;
    }

    /**
     * The native field behind a constant pointer, from what the pin's own
     * `resolvePointerAccessor` touched when `src/pinned-flow-graph.ts`
     * executed it over recording stand-ins: a node's `visible` (the pin's
     * cascade walks `children` on the way) and its closure-held
     * selectability, and a material's base-colour texture transform lanes
     * (`_uboVersion` is the pin's dirty bump; the native record is rebuilt
     * per draw). An accessor touching anything else -- node TRS, another
     * texture slot, camera or animation state -- refuses by name.
     */
    private resolvePointer(pointer: string): NativeAccessor | null {
        const accessor = this.program.accessors[pointer];
        if (accessor === undefined) {
            throw new Error(
                `The parser resolved no accessor for the pointer ${pointer}.`,
            );
        }
        // The pin binds nothing: the block reads the type's default with
        // `isValid` false, and a set fires `error`.
        if (accessor === null) return null;
        const { target, touches, type } = accessor;
        const members = touches.map((touch) => touch.path);
        const shape = shapeOfFgType(type);
        const refuse = (): never => {
            throw new Error(
                `The flow-graph lowering does not map the pin's accessor for ${pointer} ` +
                    `(${type}; ${target ? `${target.kind} ${target.index}` : "no target"}; ` +
                    `touches ${members.join(", ") || "nothing"}).`,
            );
        };
        if (
            !target ||
            touches.some(
                (touch) =>
                    touch.kind !== target.kind || touch.index !== target.index,
            )
        ) {
            return refuse();
        }
        if (target.kind === "node") {
            if (shape !== "boolean") return refuse();
            const node = target.index;
            if (members.length === 0) {
                // `resolveSelectability`: a closure the pick filter reads.
                let member = this.selectableNodes.get(node);
                if (!member) {
                    member = `selectable_${node}`;
                    this.selectableNodes.set(node, member);
                    this.members.push(`bool ${member} = true;`);
                }
                const cpp = `state.${member}`;
                return {
                    pointer,
                    type,
                    shape,
                    get: () => ({ k: "residual", cpp, shape }),
                    set: (value, emit) => {
                        emit(`${cpp} = ${this.booleanCpp(value)};`);
                    },
                };
            }
            if (
                !members.includes("visible") ||
                !members.every(
                    (member) =>
                        member === "visible" ||
                        member === "_visVersion" ||
                        member === "children.length",
                )
            ) {
                return refuse();
            }
            return {
                pointer,
                type,
                shape,
                get: () => ({
                    k: "residual",
                    cpp: `gltf_node_visible(host.engine, host.asset, ${node}u)`,
                    shape,
                }),
                ...(accessor.writable
                    ? {
                          set: (value: Val, emit: (line: string) => void) => {
                              emit(
                                  `set_gltf_node_visible(host.engine, host.asset, ${node}u, ${this.booleanCpp(value)});`,
                              );
                          },
                      }
                    : {}),
            };
        }
        if (shape !== "vec2") return refuse();
        const lanes = members.filter((member) => member !== "_uboVersion");
        const [slot, ...otherSlots] = [
            ...new Set(lanes.map((member) => member.split(".")[0])),
        ];
        if (slot === undefined || otherSlots.length > 0) return refuse();
        if (slot !== "baseColorTexture") {
            throw new Error(
                `The flow-graph lowering maps KHR_texture_transform pointers on ` +
                    `baseColorTexture only; ${pointer} touches ${slot}.`,
            );
        }
        const fields = new Set(lanes.map((member) => member.split(".")[1]));
        const pair = (u: string, v: string): boolean =>
            fields.size === 2 && fields.has(u) && fields.has(v);
        const native = pair("uOffset", "vOffset")
            ? ["u_offset", "v_offset"]
            : pair("uScale", "vScale")
              ? ["u_scale", "v_scale"]
              : refuse();
        const transform = `gltf_base_color_transform(host.engine, host.asset, ${target.index}u)`;
        return {
            pointer,
            type,
            shape,
            get: () => ({
                k: "record",
                members: new Map<string, Val>([
                    [
                        "x",
                        {
                            k: "residual",
                            cpp: `static_cast<double>(${transform}.${native[0]})`,
                            shape: "number",
                        },
                    ],
                    [
                        "y",
                        {
                            k: "residual",
                            cpp: `static_cast<double>(${transform}.${native[1]})`,
                            shape: "number",
                        },
                    ],
                ]),
            }),
            ...(accessor.writable
                ? {
                      set: (value: Val, emit: (line: string) => void) => {
                          const [x, y] = this.vec2Lanes(value);
                          emit(`{`);
                          emit(
                              `    TextureTransform& transform = ${transform};`,
                          );
                          emit(
                              `    transform.${native[0]} = static_cast<float>(${x});`,
                          );
                          emit(
                              `    transform.${native[1]} = static_cast<float>(${y});`,
                          );
                          emit(`}`);
                      },
                  }
                : {}),
        };
    }

    /** `toVec2(v)`: `{ x: o.x ?? 0, y: o.y ?? 0 }` over the value a set carries. */
    private vec2Lanes(value: Val): [string, string] {
        const lane = (name: string): string => {
            const member = this.member(value, name);
            if (isNullish(member)) return "0.0";
            return this.numberCpp(member);
        };
        return [lane("x"), lane("y")];
    }

    public booleanCpp(value: Val): string {
        if (value.k === "static") return value.value ? "true" : "false";
        if (value.k === "residual" && value.shape === "boolean")
            return value.cpp;
        throw new Error("A boolean accessor write takes a boolean.");
    }

    public numberCpp(value: Val): string {
        if (value.k === "static" && typeof value.value === "number")
            return doubleLiteral(value.value);
        if (value.k === "residual" && value.shape === "number")
            return value.cpp;
        if (value.k === "record" && shapeOf(value) === "int")
            return this.numberCpp(value.members.get("value")!);
        throw new Error("Expected a number.");
    }

    // ── Block functions ───────────────────────────────────────────────────

    private block(id: string): FlowGraphBlock {
        const block = this.blocks.get(id);
        if (!block) throw new Error(`The flow graph has no block '${id}'.`);
        return block;
    }

    private functionName(kind: "update" | "execute", id: string): string {
        return `${kind}_${identifier(id)}`;
    }

    /** The producer's `updateOutputs`, emitted once; every pull calls it. */
    private ensureUpdate(id: string): string {
        const key = `update:${id}`;
        const existing = this.lowered.get(key);
        if (existing) return existing;
        if (this.lowering.has(key)) {
            throw new Error(
                `The flow graph's data edges form a cycle through block '${id}'; ` +
                    "the pin breaks one with the socket default, which this port does not emulate.",
            );
        }
        this.lowering.add(key);
        const block = this.block(id);
        const definition = this.owner.blockDefinition(block.type);
        if (!definition.updateOutputs) {
            throw new Error(
                `Block '${id}' (${block.type}) has no updateOutputs and is pulled from.`,
            );
        }
        const name = this.functionName("update", id);
        this.lowered.set(key, name);
        const emitter = new Emitter();
        this.runBlockMethod(
            definition,
            "updateOutputs",
            block,
            emitter,
            undefined,
        );
        this.functions.push({
            name,
            signature: `void ${name}([[maybe_unused]] State& state, [[maybe_unused]] FlowGraphHost& host)`,
            lines: emitter.lines,
        });
        this.lowering.delete(key);
        return name;
    }

    private isPointerBlock(block: FlowGraphBlock): boolean {
        return block.event === POINTER_EVENT;
    }

    /** A target's `execute`, emitted once; every push calls it. */
    private ensureExecute(id: string): string {
        const key = `execute:${id}`;
        const existing = this.lowered.get(key);
        if (existing) return existing;
        const block = this.block(id);
        const definition = this.owner.blockDefinition(block.type);
        if (!definition.execute) {
            throw new Error(
                `Block '${id}' (${block.type}) has no execute and is signalled.`,
            );
        }
        const name = this.functionName("execute", id);
        // Flow edges may cycle (a loop is a signal cascade); the prototype
        // is declared ahead, so a call into a body still being emitted is
        // an ordinary call.
        this.lowered.set(key, name);
        const emitter = new Emitter();
        const payload = this.eventPayload(block);
        this.runBlockMethod(definition, "execute", block, emitter, payload);
        const parameters = [
            "[[maybe_unused]] State& state",
            "[[maybe_unused]] FlowGraphHost& host",
            ...(this.isPointerBlock(block)
                ? ["[[maybe_unused]] const FlowGraphPointerEvent& payload"]
                : []),
        ];
        this.functions.push({
            name,
            signature: `void ${name}(${parameters.join(", ")})`,
            lines: emitter.lines,
        });
        return name;
    }

    /** `ctx.executionVariables["<id>:lastEvent"]`, as the lifecycle pump set it. */
    private eventPayload(block: FlowGraphBlock): Val | undefined {
        if (block.event === START_EVENT) {
            return {
                k: "static",
                value: { event: pinnedStartEventReference(this.context) },
            };
        }
        if (block.event === POINTER_EVENT) {
            return {
                k: "record",
                members: new Map<string, Val>([
                    [
                        "nodeIndex",
                        {
                            k: "residual",
                            cpp: "payload.node_index",
                            shape: "number",
                        },
                    ],
                    [
                        "controllerIndex",
                        {
                            k: "residual",
                            cpp: "payload.controller_index",
                            shape: "number",
                        },
                    ],
                    [
                        "event",
                        {
                            k: "static",
                            value: pinnedPointerDispatchPayload(this.context)
                                .event,
                        },
                    ],
                ]),
            };
        }
        return undefined;
    }

    private runBlockMethod(
        definition: BlockDefinition,
        method: "updateOutputs" | "execute",
        block: FlowGraphBlock,
        emitter: Emitter,
        payload: Val | undefined,
    ): void {
        const declaration = definition[method]!;
        const interpreter = new Interpreter(this, this.context, emitter);
        const env: FgEnv = new Env(interpreter.moduleEnv(definition.module));
        const params = declaration.parameters.map((parameter) =>
            soleBindingName(parameter.name),
        );
        const values: Val[] = [
            { k: "static", value: block },
            { k: "opaque", tag: "ctx", data: { block, payload } },
            { k: "opaque", tag: "env" },
            { k: "opaque", tag: "incoming-signal" },
        ];
        params.forEach((name, index) =>
            env.declare(name, {
                value: values[index] ?? STATIC_UNDEFINED,
                mutable: false,
            }),
        );
        const thisValue: Val = { k: "opaque", tag: "def", data: definition };
        const completion = interpreter.statements(
            declaration.body!.statements,
            env,
            definition.file,
            definition.module,
            thisValue,
            "emit",
        );
        if (completion.kind === "break") {
            this.context.contractError(
                declaration,
                "A block body broke out of nothing.",
            );
        }
    }

    // ── The restated runtime: pull, store, push ───────────────────────────

    /**
     * `getDataValue(ctx, env, block, socket)`: the socket's wired producer
     * runs, its transport slot is read, and the value is coerced to the
     * socket's type -- or the socket default where nothing is wired.
     */
    public pull(
        block: FlowGraphBlock,
        socket: string,
        interpreter: Interpreter,
        emitter: Emitter,
    ): Val {
        const input = block.dataIn.find(
            (candidate) => candidate.name === socket,
        );
        if (!input) return STATIC_UNDEFINED;
        let raw: Val;
        if (input.source) {
            const producerId = input.source.blockId;
            if (!this.blocks.has(producerId)) {
                raw = this.socketDefault(input, interpreter);
            } else {
                if (input.source.scale !== undefined) {
                    throw new Error(
                        `The flow-graph lowering does not scale a connected value (block ${block.id}, socket ${socket}).`,
                    );
                }
                const update = this.ensureUpdate(producerId);
                emitter.emit(`${update}(state, host);`);
                const key = `${producerId}:${input.source.socket}`;
                const slot = this.slots.get(key);
                raw = slot?.stored
                    ? this.readSlot(slot)
                    : this.socketDefault(input, interpreter);
            }
        } else {
            raw = this.socketDefault(input, interpreter);
        }
        return interpreter.callPinned(
            "src/flow-graph/rich-type.ts",
            "coerceValue",
            [raw, { k: "static", value: input.type }],
        );
    }

    private socketDefault(
        input: FlowGraphSocket,
        interpreter: Interpreter,
    ): Val {
        if (input.defaultValue !== undefined && input.defaultValue !== null) {
            return { k: "static", value: input.defaultValue };
        }
        return interpreter.callPinned(
            "src/flow-graph/rich-type.ts",
            "defaultForType",
            [{ k: "static", value: input.type }],
        );
    }

    private readSlot(slot: SlotState): Val {
        if (slot.staticValue !== undefined) {
            return { k: "static", value: slot.staticValue };
        }
        const cpp = `state.${slot.member}`;
        if (slot.shape === "int") {
            return {
                k: "record",
                members: new Map<string, Val>([
                    ["value", { k: "residual", cpp, shape: "number" }],
                    ["__fgInt", staticBoolean(true)],
                ]),
            };
        }
        if (
            slot.shape === "vec2" ||
            slot.shape === "vec3" ||
            slot.shape === "vec4"
        ) {
            return {
                k: "record",
                members: new Map(
                    VECTOR_LANES[slot.shape].map((lane): [string, Val] => [
                        lane,
                        {
                            k: "residual",
                            cpp: `${cpp}.${lane}`,
                            shape: "number",
                        },
                    ]),
                ),
            };
        }
        return { k: "residual", cpp, shape: slot.shape };
    }

    /** `setDataValue(ctx, block, socket, value)`: the transport slot write. */
    public store(
        block: FlowGraphBlock,
        socket: string,
        value: Val,
        emitter: Emitter,
    ): void {
        const key = `${block.id}:${socket}`;
        if (!this.consumed.has(key)) return;
        const shape = shapeOf(value);
        let slot = this.slots.get(key);
        if (
            value.k === "static" &&
            (shape === "number" ||
                shape === "boolean" ||
                shape === "string" ||
                shape === "int" ||
                shape === "vec2" ||
                shape === "vec3" ||
                shape === "vec4")
        ) {
            if (slot && slot.staticValue !== value.value) {
                throw new Error(
                    `Block ${block.id} writes '${socket}' with different values on different paths.`,
                );
            }
            if (!slot) {
                slot = {
                    member: "",
                    shape: shape === "int" ? "int" : shape,
                    staticValue: value.value,
                    stored: true,
                };
                this.slots.set(key, slot);
            }
            return;
        }
        if (
            shape !== "number" &&
            shape !== "boolean" &&
            shape !== "int" &&
            shape !== "vec2" &&
            shape !== "vec3" &&
            shape !== "vec4"
        ) {
            throw new Error(
                `Block ${block.id} writes a ${shape} into '${socket}', which this port does not transport.`,
            );
        }
        if (!slot) {
            const member = `slot_${identifier(block.id)}_${identifier(socket)}`;
            slot = { member, shape, stored: true };
            this.slots.set(key, slot);
            this.members.push(`${this.memberType(shape)} ${member}{};`);
        } else if (slot.staticValue !== undefined || slot.shape !== shape) {
            throw new Error(
                `Block ${block.id} writes '${socket}' with different shapes on different paths.`,
            );
        }
        emitter.emit(`state.${slot.member} = ${this.storeCpp(value, shape)};`);
    }

    private storeCpp(value: Val, shape: Shape | "int"): string {
        if (shape === "int") return this.numberCpp(value);
        if (shape === "number") return this.numberCpp(value);
        if (shape === "boolean") return this.booleanCpp(value);
        if (shape === "vec2" || shape === "vec3" || shape === "vec4") {
            const lanes = VECTOR_LANES[shape].map((lane) =>
                this.numberCpp(this.member(value, lane)),
            );
            return `${SHAPE_CPP[shape]}{${lanes.join(", ")}}`;
        }
        throw new Error(`No storage for a ${shape}.`);
    }

    public member(value: Val, name: string): Val {
        if (value.k === "record")
            return value.members.get(name) ?? STATIC_UNDEFINED;
        if (value.k === "static") {
            const raw = value.value;
            if (
                typeof raw === "object" &&
                raw !== null &&
                !Array.isArray(raw)
            ) {
                return {
                    k: "static",
                    value: (raw as Record<string, unknown>)[name],
                };
            }
            if (Array.isArray(raw) && name === "length")
                return staticNumber(raw.length);
            return STATIC_UNDEFINED;
        }
        if (
            value.k === "residual" &&
            (value.shape === "vec2" ||
                value.shape === "vec3" ||
                value.shape === "vec4")
        ) {
            if (VECTOR_LANES[value.shape].includes(name)) {
                return {
                    k: "residual",
                    cpp: `${value.cpp}.${name}`,
                    shape: "number",
                };
            }
            return STATIC_UNDEFINED;
        }
        if (value.k === "array" && name === "length")
            return staticNumber(value.elements.length);
        if (value.k === "residual") return STATIC_UNDEFINED;
        throw new Error(`No member '${name}' on a ${value.k}.`);
    }

    /** `activateSignal(ctx, env, block, socket)`: each target's `execute`. */
    public push(block: FlowGraphBlock, socket: string, emitter: Emitter): void {
        const output = block.signalOut.find(
            (candidate) => candidate.name === socket,
        );
        if (!output) return;
        for (const target of output.targets) {
            const targetBlock = this.blocks.get(target.blockId);
            if (!targetBlock) continue;
            if (!targetBlock.signalIn.includes(target.socket)) {
                throw new Error(
                    `Block ${block.id} signals '${target.socket}' on ${target.blockId}, which declares no such input.`,
                );
            }
            const execute = this.ensureExecute(target.blockId);
            if (this.isPointerBlock(targetBlock)) {
                throw new Error(
                    `Block ${block.id} signals the event block ${target.blockId}.`,
                );
            }
            emitter.emit(`${execute}(state, host);`);
        }
    }

    /** `ctx.userVariables[name]` as a read. */
    public readVariable(name: string): Val {
        const variable = this.variables.get(name);
        if (!variable)
            throw new Error(`The flow graph declares no variable '${name}'.`);
        const cpp = `state.${variable.member}`;
        if (variable.shape === "int") {
            return {
                k: "record",
                members: new Map<string, Val>([
                    ["value", { k: "residual", cpp, shape: "number" }],
                    ["__fgInt", staticBoolean(true)],
                ]),
            };
        }
        if (
            variable.shape === "vec2" ||
            variable.shape === "vec3" ||
            variable.shape === "vec4"
        ) {
            return {
                k: "record",
                members: new Map(
                    VECTOR_LANES[variable.shape].map((lane): [string, Val] => [
                        lane,
                        {
                            k: "residual",
                            cpp: `${cpp}.${lane}`,
                            shape: "number",
                        },
                    ]),
                ),
            };
        }
        return { k: "residual", cpp, shape: variable.shape };
    }

    /** `ctx.userVariables[name] = value`. */
    public writeVariable(name: string, value: Val, emitter: Emitter): void {
        const variable = this.variables.get(name);
        if (!variable)
            throw new Error(`The flow graph declares no variable '${name}'.`);
        emitter.emit(
            `state.${variable.member} = ${this.storeCpp(value, variable.shape)};`,
        );
    }

    // ── Emission ──────────────────────────────────────────────────────────

    private emit(): string {
        const prototypes = this.functions.map((fn) => `${fn.signature};`);
        const bodies = this.functions.map(
            (fn) => `${fn.signature} {\n${fn.lines.join("\n")}\n}`,
        );
        const startCalls = this.startBlocks.map(
            (block) =>
                `        ${this.functionName("execute", block.id)}(state, host);`,
        );
        const pointerCalls = this.pointerBlocks.map(
            (block) =>
                `        ${this.functionName("execute", block.id)}(state, host, payload);`,
        );
        const selectableCases = [...this.selectableNodes].map(
            ([node, member]) =>
                `            case ${node}u: return state.${member};`,
        );
        return `namespace ${this.namespace} {

/** The graph's variables, transport slots and selectability flags. */
struct State {
${this.members.map((member) => `    ${member}`).join("\n")}
};

${prototypes.join("\n")}

${bodies.join("\n\n")}

struct Runtime final : FlowGraphRuntime {
    State state{};
    FlowGraphHost host;

    Runtime(Engine& engine, AssetHandle asset)
        : host{engine, asset} {
        asset_scope = asset;
    }

    bool uses_pointer_event() const override {
        return ${this.pointerBlocks.length > 0 ? "true" : "false"};
    }

    void fire_start() override {
${startCalls.length > 0 ? startCalls.join("\n") : "        // No event/onStart receiver."}
    }

    void pointer([[maybe_unused]] const FlowGraphPointerEvent& payload) override {
${pointerCalls.length > 0 ? pointerCalls.join("\n") : "        // No event/onSelect receiver."}
    }

    void dispose() override {
${lowerFlowGraphDisposal(
    this.context,
    [...this.slots.values()]
        .filter((slot) => slot.member)
        .map((slot) => slot.member),
)}
    }

    bool node_selectable([[maybe_unused]] std::size_t node_index) const override {
${
    selectableCases.length > 0
        ? `        switch (node_index) {\n${selectableCases.join("\n")}\n            default: return true;\n        }`
        : "        return true;"
}
    }
};

} // namespace ${this.namespace}`;
    }
}

// ── The interpreter over pinned bodies ───────────────────────────────────────

/**
 * The flow graph's value model over the shared partial evaluator: static
 * data folds, residual operands emit C++, and the block-runtime calls
 * resolve through the graph.
 */
class Interpreter implements ValueModel<Val, Binding> {
    public readonly evaluator: PartialEvaluator<Val, Binding>;

    public constructor(
        private readonly graph: GraphLowering,
        private readonly context: LoweringContext,
        private readonly emitter: Emitter,
    ) {
        this.evaluator = new PartialEvaluator(context, this, graph.moduleEnvs);
    }

    private fail(node: ts.Node, what: string): never {
        return this.context.contractError(
            node,
            `The flow-graph lowering does not evaluate this ${what}.`,
        );
    }

    public moduleEnv(module: string): FgEnv {
        return this.evaluator.moduleEnv(module);
    }

    public statements(
        list: readonly ts.Statement[],
        env: FgEnv,
        file: ts.SourceFile,
        module: string,
        thisValue: Val | undefined,
        mode: "emit" | "inline",
    ): Completion<Val> {
        return this.evaluator.statements(list, {
            env,
            file,
            module,
            thisValue,
            mode,
        });
    }

    /** A pinned function called by name, from outside a body. */
    public callPinned(module: string, name: string, args: Val[]): Val {
        return this.evaluator.callPinned(module, name, args);
    }

    // ── The value model ───────────────────────────────────────────────────

    public raw(value: unknown): Val {
        return { k: "static", value };
    }

    public classify(value: Val): Classified {
        switch (value.k) {
            case "static":
                return { k: "value", raw: value.value };
            case "residual":
                return {
                    k: "residual",
                    typeofName:
                        value.shape === "boolean" ||
                        value.shape === "number" ||
                        value.shape === "string"
                            ? value.shape
                            : "object",
                    truthiness: (at) => {
                        if (value.shape === "boolean")
                            return { k: "residual", cpp: value.cpp };
                        if (value.shape === "number") {
                            return {
                                k: "residual",
                                cpp: `(${value.cpp} != 0.0 && !std::isnan(${value.cpp}))`,
                            };
                        }
                        if (value.shape === "string")
                            return this.fail(
                                at,
                                "truthiness of a run-time string",
                            );
                        return { k: "static", value: true };
                    },
                };
            case "record":
            case "array":
            case "opaque":
                return { k: "object" };
            case "closure":
            case "function":
                return { k: "function" };
        }
    }

    public declared(_name: string, value: Val, mutable: boolean): Binding {
        return { value, mutable };
    }

    public parameter(value: Val): Binding {
        return { value, mutable: true };
    }

    public valueOf(binding: Binding): Val {
        return binding.value;
    }

    public assign(
        binding: Binding | undefined,
        value: Val,
        target: ts.Identifier,
    ): void {
        if (!binding?.mutable)
            this.fail(target, "assignment to a non-let binding");
        binding.value = value;
    }

    public builtin(name: string): Val | undefined {
        switch (name) {
            case "undefined":
                return STATIC_UNDEFINED;
            case "NaN":
                return staticNumber(Number.NaN);
            case "Infinity":
                return staticNumber(Number.POSITIVE_INFINITY);
            case "Math":
                return { k: "opaque", tag: "math" };
            case "String":
                return { k: "opaque", tag: "string-ctor" };
            case "Number":
                return { k: "opaque", tag: "number-ctor" };
            case "Array":
                return { k: "opaque", tag: "array-ctor" };
            default:
                return undefined;
        }
    }

    public functionValue(fn: PinnedDeclaration): Val {
        return {
            k: "function",
            declaration: fn.declaration,
            file: fn.file,
            module: fn.module,
        };
    }

    public closure(
        node: ts.ArrowFunction | ts.FunctionExpression,
        frame: Frame<Val, Binding>,
    ): Val {
        return {
            k: "closure",
            node,
            env: frame.env,
            file: frame.file,
            module: frame.module,
        };
    }

    public callable(value: Val): Callable<Val, Binding> | undefined {
        if (value.k === "closure") {
            return {
                k: "closure",
                node: value.node,
                env: value.env,
                file: value.file,
                module: value.module,
            };
        }
        if (value.k === "function") {
            return {
                k: "function",
                declaration: value.declaration,
                file: value.file,
                module: value.module,
                thisValue: value.thisValue,
            };
        }
        return undefined;
    }

    public record(entries: readonly RecordEntry<Val>[]): Val {
        return {
            k: "record",
            members: new Map(entries.map((entry) => [entry.name, entry.value])),
        };
    }

    public refuse(node: ts.Node, what: string): never {
        return this.fail(node, what);
    }

    public expression(
        node: ts.Expression,
        frame: Frame<Val, Binding>,
        evaluator: PartialEvaluator<Val, Binding>,
    ): Val | undefined {
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
        ) {
            const left = evaluator.expression(node.left, frame);
            if (shapeOf(left) === "other")
                this.fail(node, "instanceof over an unknown value");
            return staticBoolean(false);
        }
        return undefined;
    }

    public elements(value: Val): Val[] | undefined {
        return value.k === "array" ? value.elements : undefined;
    }

    public array(elements: Val[]): Val {
        return { k: "array", elements };
    }

    public negate(operand: Val): Val {
        return {
            k: "residual",
            cpp: `(-${this.graph.numberCpp(operand)})`,
            shape: "number",
        };
    }

    public hasMember(
        owner: Val,
        name: string,
        at: ts.Node,
    ): boolean | undefined {
        if (owner.k === "record") return owner.members.has(name);
        if (owner.k === "residual") {
            if (
                owner.shape === "vec2" ||
                owner.shape === "vec3" ||
                owner.shape === "vec4"
            ) {
                return VECTOR_LANES[owner.shape].includes(name);
            }
            return this.fail(at, "in over a run-time scalar");
        }
        return undefined;
    }

    public equality(
        left: Val,
        right: Val,
        equal: boolean,
        node: ts.BinaryExpression,
    ): Val {
        // A residual is never nullish, and only scalars compare by
        // value; a residual against a static of another kind is a
        // question about kinds the shapes already answer.
        if (isNullish(left) || isNullish(right)) return staticBoolean(!equal);
        const leftShape = shapeOf(left);
        const rightShape = shapeOf(right);
        if (leftShape !== rightShape) return staticBoolean(!equal);
        if (leftShape === "number" || leftShape === "boolean") {
            const cpp = `(${this.renderShape(left, leftShape)} ${equal ? "==" : "!="} ${this.renderShape(right, leftShape)})`;
            return { k: "residual", cpp, shape: "boolean" };
        }
        return this.fail(node, `equality over ${leftShape}`);
    }

    public binary(
        kind: ts.SyntaxKind,
        left: Val,
        right: Val,
        node: ts.BinaryExpression,
    ): Val {
        const a = this.graph.numberCpp(left);
        const b = this.graph.numberCpp(right);
        const operator = PINNED_ARITHMETIC_OPERATORS.get(kind);
        if (operator)
            return {
                k: "residual",
                cpp: `(${a} ${operator} ${b})`,
                shape: "number",
            };
        const compare = PINNED_RELATIONAL_OPERATORS.get(kind);
        if (compare)
            return {
                k: "residual",
                cpp: `(${a} ${compare} ${b})`,
                shape: "boolean",
            };
        if (kind === ts.SyntaxKind.PercentToken) {
            return {
                k: "residual",
                cpp: pinnedRemainderCall(a, b),
                shape: "number",
            };
        }
        const bitwise = jsBitwiseCall(kind, a, b);
        if (bitwise)
            return {
                k: "residual",
                cpp: `static_cast<double>(${bitwise})`,
                shape: "number",
            };
        return this.fail(node, "binary operator");
    }

    public readonly residual: NonNullable<
        ValueModel<Val, Binding>["residual"]
    > = {
        not: (cpp) => ({ k: "residual", cpp: `(!${cpp})`, shape: "boolean" }),
        select: (cpp, whenTrue, whenFalse, at) => {
            const shape = this.commonShape(whenTrue, whenFalse, at);
            return {
                k: "residual",
                cpp: `(${cpp} ? ${this.renderShape(whenTrue, shape)} : ${this.renderShape(whenFalse, shape)})`,
                shape,
            };
        },
        join: (or, leftCpp, left, right, node) => {
            const rightKnown = this.evaluator.truthiness(right, node.right);
            if (shapeOf(left) !== "boolean" || shapeOf(right) !== "boolean") {
                this.fail(
                    node,
                    "value-selecting boolean join over run-time operands",
                );
            }
            const rightCpp =
                rightKnown.k === "static"
                    ? rightKnown.value
                        ? "true"
                        : "false"
                    : rightKnown.cpp;
            return {
                k: "residual",
                cpp: `(${leftCpp} ${or ? "||" : "&&"} ${rightCpp})`,
                shape: "boolean",
            };
        },
        ifStatement: (cpp, statement, branch) => {
            this.emitter.emit(`if (${cpp}) {`);
            this.emitter.indent += "    ";
            this.emitBranchCompletion(
                branch(statement.thenStatement),
                statement,
            );
            this.emitter.indent = this.emitter.indent.slice(4);
            if (statement.elseStatement) {
                this.emitter.emit("} else {");
                this.emitter.indent += "    ";
                this.emitBranchCompletion(
                    branch(statement.elseStatement),
                    statement,
                );
                this.emitter.indent = this.emitter.indent.slice(4);
            }
            this.emitter.emit("}");
            return NORMAL;
        },
    };

    /** A run-time branch may leave the block function, but not with a value. */
    private emitBranchCompletion(
        completion: Completion<Val>,
        statement: ts.IfStatement,
    ): void {
        if (completion.kind === "return") {
            if (
                completion.value.k !== "static" ||
                completion.value.value !== undefined
            ) {
                this.fail(statement, "value return inside a run-time branch");
            }
            this.emitter.emit("return;");
        } else if (completion.kind === "break") {
            this.fail(statement, "break inside a run-time branch");
        }
    }

    private commonShape(left: Val, right: Val, at: ts.Node): Shape {
        const shapes = new Set([shapeOf(left), shapeOf(right)]);
        if (shapes.size === 1) {
            const [shape] = shapes;
            if (shape === "number" || shape === "boolean" || shape === "string")
                return shape;
        }
        return this.fail(at, `conditional over ${[...shapes].join(" and ")}`);
    }

    private renderShape(value: Val, shape: Shape): string {
        if (shape === "number") return this.graph.numberCpp(value);
        if (shape === "boolean") return this.graph.booleanCpp(value);
        if (value.k === "static")
            return cppOfStatic(value.value, () => {
                throw new Error("Unrenderable static.");
            });
        if (value.k === "residual") return value.cpp;
        throw new Error(`Cannot render a ${value.k} as ${shape}.`);
    }

    public member(owner: Val, name: string, at: ts.Node): Val {
        if (owner.k === "opaque") {
            switch (owner.tag) {
                case "ctx":
                    if (name === "userVariables")
                        return { k: "opaque", tag: "user-vars" };
                    // No admitted block type registers a pending task, so
                    // the list the pin scans for interpolations is empty.
                    if (name === "pending") return { k: "static", value: [] };
                    if (name === "rightHanded") return staticBoolean(true);
                    return this.fail(at, `read of ctx.${name}`);
                case "accessor": {
                    const accessor = owner.data as NativeAccessor;
                    if (name === "type")
                        return { k: "static", value: accessor.type };
                    if (name === "get")
                        return {
                            k: "opaque",
                            tag: "accessor-get",
                            data: accessor,
                        };
                    if (name === "set") {
                        return accessor.set
                            ? {
                                  k: "opaque",
                                  tag: "accessor-set",
                                  data: accessor,
                              }
                            : STATIC_UNDEFINED;
                    }
                    if (name === "target")
                        return this.fail(at, "read of an accessor target");
                    return STATIC_UNDEFINED;
                }
                case "def": {
                    const definition = owner.data as BlockDefinition;
                    if (name === "updateOutputs" || name === "execute") {
                        const declaration = definition[name];
                        if (!declaration) return STATIC_UNDEFINED;
                        return {
                            k: "function",
                            declaration,
                            file: definition.file,
                            module: definition.module,
                            thisValue: owner,
                        };
                    }
                    if (name === "type")
                        return { k: "static", value: definition.type };
                    return this.fail(at, `read of def.${name}`);
                }
                case "math":
                    return { k: "opaque", tag: "math", data: name };
                case "number-ctor":
                    return { k: "opaque", tag: "number-ctor", data: name };
                case "array-ctor":
                    return { k: "opaque", tag: "array-ctor", data: name };
                default:
                    return this.fail(at, `read of ${owner.tag}.${name}`);
            }
        }
        if (owner.k === "closure" || owner.k === "function")
            this.fail(at, "member of a function");
        return this.graph.member(owner, name);
    }

    public element(owner: Val, index: Val, at: ts.Node): Val {
        if (owner.k === "opaque" && owner.tag === "user-vars") {
            if (index.k !== "static" || typeof index.value !== "string") {
                this.fail(at, "variable read by a run-time name");
            }
            return this.graph.readVariable(index.value);
        }
        if (index.k !== "static")
            this.fail(at, "element access by a run-time index");
        const key = index.value;
        if (owner.k === "static") {
            const raw = owner.value;
            if (Array.isArray(raw) && typeof key === "number")
                return { k: "static", value: raw[key] };
            if (typeof raw === "object" && raw !== null) {
                return {
                    k: "static",
                    value: (raw as Record<string, unknown>)[String(key)],
                };
            }
            return STATIC_UNDEFINED;
        }
        if (owner.k === "array" && typeof key === "number")
            return owner.elements[key] ?? STATIC_UNDEFINED;
        if (owner.k === "record")
            return owner.members.get(String(key)) ?? STATIC_UNDEFINED;
        return this.fail(at, "element access");
    }

    public assignTarget(
        target: ts.Expression,
        value: Val,
        frame: Frame<Val, Binding>,
        evaluator: PartialEvaluator<Val, Binding>,
    ): Val | undefined {
        if (ts.isElementAccessExpression(target)) {
            const owner = evaluator.expression(target.expression, frame);
            const index = evaluator.expression(
                target.argumentExpression,
                frame,
            );
            if (owner.k === "opaque" && owner.tag === "user-vars") {
                if (index.k !== "static" || typeof index.value !== "string") {
                    this.fail(target, "variable write by a run-time name");
                }
                this.graph.writeVariable(index.value, value, this.emitter);
                return value;
            }
        }
        return undefined;
    }

    // ── Calls ─────────────────────────────────────────────────────────────

    public methodCall(
        owner: Val,
        method: string,
        args: () => Val[],
        node: ts.CallExpression,
        frame: Frame<Val, Binding>,
    ): Val | undefined {
        if (owner.k === "opaque" && owner.tag === "math") {
            return this.mathCall(method, args(), node);
        }
        if (owner.k === "opaque" && owner.tag === "number-ctor") {
            const [value] = args();
            if (!value) this.fail(node, "Number call");
            if (value.k === "static") {
                const raw = value.value;
                if (method === "isNaN") return staticBoolean(Number.isNaN(raw));
                if (method === "isFinite")
                    return staticBoolean(Number.isFinite(raw));
                if (method === "isInteger")
                    return staticBoolean(Number.isInteger(raw));
            } else if (value.k === "residual" && value.shape === "number") {
                if (method === "isNaN")
                    return {
                        k: "residual",
                        cpp: `std::isnan(${value.cpp})`,
                        shape: "boolean",
                    };
                if (method === "isFinite")
                    return {
                        k: "residual",
                        cpp: `std::isfinite(${value.cpp})`,
                        shape: "boolean",
                    };
            }
            return this.fail(node, `Number.${method}`);
        }
        if (owner.k === "opaque" && owner.tag === "array-ctor") {
            if (method === "isArray") {
                const [value] = args();
                return staticBoolean(
                    value !== undefined &&
                        (value.k === "array" ||
                            (value.k === "static" &&
                                Array.isArray(value.value))),
                );
            }
            return this.fail(node, `Array.${method}`);
        }
        if (owner.k === "opaque" && owner.tag === "accessor-get") {
            return (owner.data as NativeAccessor).get();
        }
        if (owner.k === "static" && Array.isArray(owner.value)) {
            return this.arrayMethod(
                owner.value.map((element): Val => ({
                    k: "static",
                    value: element,
                })),
                method,
                args(),
                node,
                frame,
            );
        }
        if (owner.k === "array") {
            return this.arrayMethod(
                owner.elements,
                method,
                args(),
                node,
                frame,
            );
        }
        if (owner.k === "record") {
            const member = owner.members.get(method);
            if (member?.k === "opaque" && member.tag === "accessor-get")
                return (member.data as NativeAccessor).get();
            if (member?.k === "opaque" && member.tag === "accessor-set") {
                const [value] = args();
                (member.data as NativeAccessor).set!(
                    value ?? STATIC_UNDEFINED,
                    (line) => this.emitter.emit(line),
                );
                return STATIC_UNDEFINED;
            }
        }
        if (owner.k === "opaque" && owner.tag === "accessor") {
            const accessor = owner.data as NativeAccessor;
            if (method === "get") return accessor.get();
            if (method === "set") {
                if (!accessor.set)
                    this.fail(node, "set on a read-only accessor");
                const [value] = args();
                accessor.set(value ?? STATIC_UNDEFINED, (line) =>
                    this.emitter.emit(line),
                );
                return STATIC_UNDEFINED;
            }
        }
        return undefined;
    }

    private arrayMethod(
        elements: readonly Val[],
        method: string,
        args: Val[],
        node: ts.CallExpression,
        frame: Frame<Val, Binding>,
    ): Val {
        const predicate = (element: Val, index: number): boolean => {
            const result = this.evaluator.invoke(
                args[0]!,
                [element, staticNumber(index)],
                node,
                frame,
                method,
            );
            const known = this.evaluator.truthiness(result, node);
            if (known.k !== "static")
                this.fail(node, `run-time ${method} predicate`);
            return known.value;
        };
        switch (method) {
            case "some":
                return staticBoolean(elements.some(predicate));
            case "every":
                return staticBoolean(elements.every(predicate));
            case "find": {
                const found = elements.find(predicate);
                return found ?? STATIC_UNDEFINED;
            }
            case "includes": {
                const [needle] = args;
                return staticBoolean(
                    elements.some(
                        (element) =>
                            element.k === "static" &&
                            needle?.k === "static" &&
                            element.value === needle.value,
                    ),
                );
            }
            case "map": {
                const mapped = elements.map((element, index) =>
                    this.evaluator.invoke(
                        args[0]!,
                        [element, staticNumber(index)],
                        node,
                        frame,
                        method,
                    ),
                );
                return mapped.every((element) => element.k === "static")
                    ? {
                          k: "static",
                          value: mapped.map(
                              (element) =>
                                  (element as { value: unknown }).value,
                          ),
                      }
                    : { k: "array", elements: mapped };
            }
            default:
                return this.fail(node, `array method ${method}`);
        }
    }

    private mathCall(method: string, args: Val[], node: ts.Node): Val {
        const numbers = args.map((argument) =>
            argument.k === "static" && typeof argument.value === "number"
                ? argument.value
                : undefined,
        );
        const folded = numbers.every(
            (value): value is number => value !== undefined,
        )
            ? foldMathCall(method, numbers)
            : undefined;
        if (folded !== undefined) return staticNumber(folded);
        const spell = MATH_MEMBERS.get(method)?.cpp;
        if (!spell) this.fail(node, `Math.${method}`);
        return {
            k: "residual",
            cpp: spell(
                args.map((argument) => this.graph.numberCpp(argument)),
                numbers,
            ),
            shape: "number",
        };
    }

    public invoke(target: Val, args: Val[], site: ts.Node): Val | undefined {
        // `unary(a, Math.abs)`: a Math member handed on as the callback.
        if (
            target.k === "opaque" &&
            target.tag === "math" &&
            typeof target.data === "string"
        ) {
            return this.mathCall(target.data, args, site);
        }
        if (target.k === "opaque" && target.tag === "string-ctor") {
            const [value] = args;
            if (value?.k === "static")
                return { k: "static", value: String(value.value) };
            return this.fail(site, "String over a run-time value");
        }
        if (target.k === "opaque" && target.tag === "number-ctor") {
            const [value] = args;
            if (value?.k === "static") return staticNumber(Number(value.value));
            return this.fail(site, "Number over a run-time value");
        }
        return undefined;
    }

    /**
     * The runtime plumbing, restated over the static graph. Each restated
     * body is asserted once against the pin (`FlowGraphLowerer.assertRuntime`).
     */
    public intercept(
        target: FunctionCallable<Val>,
        args: Val[],
        node: ts.Node,
    ): Val | undefined {
        const declared = target.declaration.name;
        const name =
            declared && ts.isIdentifier(declared) ? declared.text : undefined;
        if (target.module === RUNTIME_MODULE) {
            // `getDataValue(ctx, env, block, socket)` and
            // `activateSignal(ctx, env, block, socket)` take the block
            // third; `setDataValue(ctx, block, socket, value)` and
            // `getExecVar(ctx, block, key, def)` take it second.
            const block = this.blockArgument(
                name === "getDataValue" || name === "activateSignal"
                    ? args[2]
                    : args[1],
                node,
            );
            switch (name) {
                case "getDataValue": {
                    const socket = this.stringArgument(args[3], node);
                    return this.graph.pull(block, socket, this, this.emitter);
                }
                case "setDataValue": {
                    const socket = this.stringArgument(args[2], node);
                    this.graph.store(
                        block,
                        socket,
                        args[3] ?? STATIC_UNDEFINED,
                        this.emitter,
                    );
                    return STATIC_UNDEFINED;
                }
                case "activateSignal": {
                    const socket = this.stringArgument(args[3], node);
                    this.graph.push(block, socket, this.emitter);
                    return STATIC_UNDEFINED;
                }
                case "getExecVar": {
                    const key = this.stringArgument(args[2], node);
                    const ctx = args[0];
                    if (
                        key !== "lastEvent" ||
                        ctx?.k !== "opaque" ||
                        ctx.tag !== "ctx"
                    ) {
                        this.fail(node, `execution variable '${key}'`);
                    }
                    const payload = (ctx.data as { payload?: Val }).payload;
                    return payload ?? args[3] ?? STATIC_UNDEFINED;
                }
                default:
                    return this.fail(node, `runtime call ${name}`);
            }
        }
        if (target.module === POINTER_TEMPLATE_MODULE) {
            if (
                name === "resolveBlockPointer" ||
                name === "resolveBlockAccessor"
            ) {
                const block = this.blockArgument(args[0], node);
                const config = block.config;
                if (typeof config.pointerTemplate === "string") {
                    this.fail(node, "pointer with a data-driven segment");
                }
                if (typeof config.accessor !== "string")
                    return { k: "static", value: null };
                const accessor = this.graph.accessorFor(config.accessor);
                if (!accessor) return { k: "static", value: null };
                const accessorValue: Val = {
                    k: "opaque",
                    tag: "accessor",
                    data: accessor,
                };
                if (name === "resolveBlockAccessor") return accessorValue;
                return {
                    k: "record",
                    members: new Map<string, Val>([
                        ["pointer", { k: "static", value: accessor.pointer }],
                        ["accessor", accessorValue],
                    ]),
                };
            }
        }
        return undefined;
    }

    private blockArgument(
        value: Val | undefined,
        node: ts.Node,
    ): FlowGraphBlock {
        if (
            value?.k === "static" &&
            typeof value.value === "object" &&
            value.value !== null &&
            "dataIn" in value.value
        ) {
            return value.value as FlowGraphBlock;
        }
        return this.fail(node, "block argument");
    }

    private stringArgument(value: Val | undefined, node: ts.Node): string {
        if (value?.k === "static" && typeof value.value === "string")
            return value.value;
        return this.fail(node, "socket name");
    }
}

// ── The subsystem lowerer ────────────────────────────────────────────────────

interface BlockDefinition {
    type: string;
    module: string;
    file: ts.SourceFile;
    updateOutputs?: ts.MethodDeclaration;
    execute?: ts.MethodDeclaration;
}

/**
 * The block types this port lowers: the pin's own `FgBlockType` values the
 * calculator's graph reaches. Every other registered type -- the async
 * delays, animation and interpolation blocks, custom events, tick, the
 * editor-only forms -- refuses by name at `blockDefinition`.
 */
const ADMITTED_BLOCK_TYPES: ReadonlySet<string> = new Set([
    "SceneReadyEvent",
    "OnSelect",
    "Sequence",
    "GetVariable",
    "SetVariable",
    "GetProperty",
    "SetProperty",
    "Add",
    "Subtract",
    "Multiply",
    "Divide",
    "Modulo",
    "Abs",
    "Floor",
    "LessThan",
    "Clamp",
    "CombineVector2",
    "ExtractVector2",
]);

export class FlowGraphLowerer {
    private readonly definitions = new Map<string, BlockDefinition>();
    private registry?: Map<string, { module: string; exportName: string }>;

    public constructor(
        private readonly context: LoweringContext,
        private readonly assets: readonly FlowGraphAssetPrograms[],
    ) {}

    public lower(): LoweredSource {
        this.assertRuntime();
        const graphs: Array<{
            asset: string;
            namespace: string;
            source: string;
        }> = [];
        this.assets.forEach((asset, assetIndex) => {
            asset.graphs.forEach((program) => {
                const namespace = `flow_graph_${assetIndex}_${program.graphIndex}`;
                const lowering = new GraphLowering(
                    this.context,
                    this,
                    program,
                    namespace,
                );
                graphs.push({
                    asset: asset.asset,
                    namespace,
                    source: lowering.lower(),
                });
            });
        });
        return {
            modulePath: SCENE_MODULE,
            symbolName: "attachFlowGraph",
            header: this.header(),
            source: this.source(graphs),
        };
    }

    // ── Pinned tables ─────────────────────────────────────────────────────

    /** `getBlockDef`'s switch: block type to the module and export it imports. */
    private registryEntries(): Map<
        string,
        { module: string; exportName: string }
    > {
        if (this.registry) return this.registry;
        const { declaration } = this.context.functionDeclaration(
            REGISTRY_MODULE,
            "getBlockDef",
        );
        const typeFile = this.context.sourceFile(BLOCK_TYPE_MODULE);
        const typeInitializer = this.context.moduleScopeConstant(
            typeFile,
            "FgBlockType",
        );
        const typeTable = typeInitializer
            ? this.context.unwrapExpression(typeInitializer)
            : undefined;
        if (!typeTable || !ts.isObjectLiteralExpression(typeTable)) {
            this.context.contractError(
                typeFile,
                "FgBlockType is no longer an object literal.",
            );
        }
        const types = new Map<string, string>();
        for (const property of typeTable.properties) {
            if (
                ts.isPropertyAssignment(property) &&
                ts.isIdentifier(property.name)
            ) {
                const value = this.context.unwrapExpression(
                    property.initializer,
                );
                if (ts.isStringLiteral(value))
                    types.set(property.name.text, value.text);
            }
        }
        const switchStatement = this.context.findNodes(
            declaration,
            ts.isSwitchStatement,
        )[0];
        if (!switchStatement)
            this.context.contractError(
                declaration,
                "getBlockDef is no longer a switch.",
            );
        const entries = new Map<
            string,
            { module: string; exportName: string }
        >();
        for (const clause of switchStatement.caseBlock.clauses) {
            if (!ts.isCaseClause(clause)) continue;
            const label = this.context.unwrapExpression(clause.expression);
            if (
                !ts.isPropertyAccessExpression(label) ||
                !ts.isIdentifier(label.expression) ||
                label.expression.text !== "FgBlockType"
            ) {
                this.context.contractError(
                    clause,
                    "A getBlockDef case is not an FgBlockType member.",
                );
            }
            const type = types.get(label.name.text);
            if (!type)
                this.context.contractError(
                    clause,
                    `FgBlockType.${label.name.text} is not declared.`,
                );
            // `async () => (await import("./x.js")).xDef`: the loader arm
            // wraps the awaited import in an arrow the block registry
            // calls on demand.
            const returned = clause.statements.find(ts.isReturnStatement);
            if (!returned)
                this.context.contractError(
                    clause,
                    "A getBlockDef arm does not return a loader.",
                );
            entries.set(
                type,
                this.context.dynamicImportExport(REGISTRY_MODULE, returned),
            );
        }
        this.registry = entries;
        return entries;
    }

    /** One block type's pinned definition record and its two methods. */
    public blockDefinition(type: string): BlockDefinition {
        const cached = this.definitions.get(type);
        if (cached) return cached;
        if (!ADMITTED_BLOCK_TYPES.has(type)) {
            throw new Error(
                `The flow-graph lowering does not lower the '${type}' block type; ` +
                    "the admitted set is the calculator's own.",
            );
        }
        const entry = this.registryEntries().get(type);
        if (!entry)
            throw new Error(`getBlockDef has no arm for block type '${type}'.`);
        const file = this.context.sourceFile(entry.module);
        const initializer = this.context.moduleScopeConstant(
            file,
            entry.exportName,
        );
        if (!initializer || !ts.isObjectLiteralExpression(initializer)) {
            this.context.contractError(
                file,
                `Expected '${entry.exportName}' to be a block definition literal.`,
            );
        }
        const method = (name: string): ts.MethodDeclaration | undefined => {
            const found = initializer.properties.find(
                (property): property is ts.MethodDeclaration =>
                    ts.isMethodDeclaration(property) &&
                    ts.isIdentifier(property.name) &&
                    property.name.text === name,
            );
            if (found && !found.body)
                this.context.contractError(
                    found,
                    `${entry.exportName}.${name} has no body.`,
                );
            const assigned = initializer.properties.find(
                (property) =>
                    ts.isPropertyAssignment(property) &&
                    ts.isIdentifier(property.name) &&
                    property.name.text === name,
            );
            if (assigned)
                this.context.contractError(
                    assigned,
                    `${entry.exportName}.${name} is not a method declaration.`,
                );
            return found;
        };
        const updateOutputs = method("updateOutputs");
        const execute = method("execute");
        const definition: BlockDefinition = {
            type,
            module: entry.module,
            file,
            ...(updateOutputs ? { updateOutputs } : {}),
            ...(execute ? { execute } : {}),
        };
        for (const name of ["onTick", "cancelPending"]) {
            if (
                initializer.properties.some(
                    (property) =>
                        property.name &&
                        ts.isIdentifier(property.name) &&
                        property.name.text === name,
                )
            ) {
                throw new Error(
                    `Block type '${type}' declares ${name}; async blocks are not lowered.`,
                );
            }
        }
        this.definitions.set(type, definition);
        return definition;
    }

    // ── Contracts over the restated runtime ───────────────────────────────

    /**
     * The pinned bodies this module restates rather than evaluates, each
     * asserted at the shapes the restatement depends on.
     */
    private assertRuntime(): void {
        const runtime = (name: string): ts.FunctionDeclaration =>
            this.context.functionDeclaration(RUNTIME_MODULE, name).declaration;
        const shape = (
            owner: ts.Node,
            expected: string,
            label: string,
            count = 1,
        ): void => this.context.expectShapeCount(owner, expected, label, count);
        const pull = runtime("getDataValue");
        shape(
            pull,
            "block.dataIn.find((s) => s.name === socket)",
            "getDataValue socket lookup",
        );
        shape(
            pull,
            "def?.updateOutputs?.(producer, ctx, env)",
            "getDataValue producer recompute",
        );
        // Four default arms: guarded cycle, unwritten slot, missing
        // producer, unwired socket.
        shape(
            pull,
            "input.defaultValue ?? defaultForType(input.type)",
            "getDataValue default",
            4,
        );
        shape(
            pull,
            "raw *= input.source.scale",
            "getDataValue connected scale",
        );
        shape(
            pull,
            "coerceValue(raw, input.type)",
            "getDataValue consumer coercion",
        );
        shape(
            runtime("setDataValue"),
            "ctx.connectionValues[`${block.id}:${socket}`] = value",
            "setDataValue slot",
        );
        const push = runtime("activateSignal");
        shape(
            push,
            "env.defs[targetBlock.type]?.execute?.(targetBlock, ctx, env, target.socket)",
            "activateSignal target execute",
        );
        shape(
            push,
            "isFgEventTransitivePropagationStopped(env.events)",
            "activateSignal propagation stop",
            2,
        );
        shape(
            runtime("getExecVar"),
            "slot in ctx.executionVariables ? (ctx.executionVariables[slot] as T) : def",
            "getExecVar read",
        );
        const lifecycle = runtime("pumpFlowGraphLifecycle");
        shape(
            lifecycle,
            "ctx.executionVariables[`${block.id}:lastEvent`] = eventPayload",
            "lifecycle payload",
        );
        shape(
            lifecycle,
            "env.defs[block.type]?.execute?.(block, ctx, env, event)",
            "lifecycle execute",
        );
        pinnedStartEventReference(this.context);
        const startAll = runtime("startFlowGraphs");
        shape(
            startAll,
            "runtimes.filter(subscribeFlowGraph)",
            "startFlowGraphs subscribe-first",
        );
        shape(
            startAll,
            "pendingStart.filter(isActive).forEach(fireFlowGraphStart)",
            "startFlowGraphs start-second",
        );
        shape(
            runtime("pumpFlowGraphEvent"),
            "rt.started",
            "pumpFlowGraphEvent started guard",
        );

        const coordinator = this.context.functionDeclaration(
            SCENE_MODULE,
            "ensureFlowGraphCoordinator",
        ).declaration;
        shape(
            coordinator,
            "scene._beforeRender.unshift(tick)",
            "coordinator tick registration",
        );
        shape(
            coordinator,
            "scene._disposables.push(dispose)",
            "coordinator dispose registration",
        );
        shape(
            coordinator,
            "startFlowGraphs(runtimes, isAttached)",
            "coordinator start",
        );
        // The tick the native coordinator restates: snapshot, flush the
        // event buses, subscribe-then-start, then the tick and task pumps
        // per attached runtime. An arm added here has to be read.
        const tick = this.context.unwrapExpression(
            this.context.variableInitializer(coordinator, "tick"),
        );
        if (!ts.isArrowFunction(tick) || !ts.isBlock(tick.body)) {
            this.context.contractError(
                coordinator,
                "The coordinator's tick is no longer an arrow function with a block body.",
            );
        }
        this.context.assertStatementInventory(
            tick,
            tick.body.statements,
            "ensureFlowGraphCoordinator.tick",
            "the coordinator restates a body",
            [
                "variable statement",
                "variable statement",
                "expression statement",
                "variable statement",
                "expression statement",
                "for-of statement",
                "for-of statement",
            ],
            (statement) =>
                ts.isForOfStatement(statement)
                    ? "for-of statement"
                    : statementKind(statement),
        );
        const bridge = this.context.functionDeclaration(
            POINTER_MODULE,
            "refreshFlowGraphPointerPicking",
        ).declaration;
        lowerPointerEventGuards(this.context);
        shape(
            bridge,
            "pickAsync(picker, pointer.offsetX, pointer.offsetY, { filter: (mesh) => isFlowGraphMeshSelectable(scene, mesh) })",
            "pointer pick",
        );
        const selectable = this.context.functionDeclaration(
            POINTER_MODULE,
            "isFlowGraphMeshSelectable",
        ).declaration;
        shape(
            selectable,
            "runtimes.length > 0 && !runtimes.some((runtime) => runtime.env.accessors[selectablePointer]?.get() === false)",
            "mesh selectability",
        );
        pinnedPointerDispatchPayload(this.context);
        const forMesh = this.context.functionDeclaration(
            POINTER_MODULE,
            "runtimesForMesh",
        ).declaration;
        shape(
            forMesh,
            "runtime.env._assetScope === mesh._flowGraphAssetScope",
            "runtimes by asset scope",
        );

        const uv = this.context.functionDeclaration(
            PATH_CONVERTER_MODULE,
            "resolveMaterialUvTransform",
        ).declaration;
        shape(
            uv,
            "{ x: tex?.uScale ?? 1, y: tex?.vScale ?? 1 }",
            "material scale read",
        );
        shape(
            uv,
            "{ x: tex?.uOffset ?? 0, y: tex?.vOffset ?? 0 }",
            "material offset read",
        );
        shape(
            uv,
            "resolved.writer(Float32Array.of(p.x, p.y), 0)",
            "material transform write",
        );
        const visibility = this.context.functionDeclaration(
            PATH_CONVERTER_MODULE,
            "resolveVisibility",
        ).declaration;
        shape(visibility, "node.visible !== false", "visibility read");
        shape(
            visibility,
            "resolved.writer(Float32Array.of(v ? 1 : 0), 0)",
            "visibility write",
        );
        const selectability = this.context.functionDeclaration(
            PATH_CONVERTER_MODULE,
            "resolveSelectability",
        ).declaration;
        shape(selectability, "selectable = !!v", "selectability write");
    }

    // ── Emission ──────────────────────────────────────────────────────────

    private header(): string {
        const controllerIndex = this.context.doubleLiteral(
            pinnedPointerDispatchPayload(this.context).controllerIndex,
        );
        return `// ${this.context.provenance(RUNTIME_MODULE, "FgRuntime")}
#pragma once

#include <bblite/runtime.hpp>

#include <cstddef>
#include <memory>
#include <string>

namespace bbl {

/** The pointer channel payload: the picked glTF node and pinned controller index. */
struct FlowGraphPointerEvent {
    double node_index = 0.0;
    double controller_index = ${controllerIndex};
};

/** What a graph's accessors resolve against: the engine and its asset. */
struct FlowGraphHost {
    Engine& engine;
    AssetHandle asset;
};

/**
 * One attached graph (the pin's FgRuntime): its own state plus the drive
 * the scene coordinator and the pointer bridge call.
 */
struct FlowGraphRuntime {
    virtual ~FlowGraphRuntime() = default;
    /** subscribeFlowGraph ran: receivers are live, onStart fired once. */
    bool started = false;
    /** env._assetScope: the asset whose meshes this graph's picks name. */
    AssetHandle asset_scope{};
    virtual bool uses_pointer_event() const = 0;
    virtual void fire_start() = 0;
    virtual void pointer(const FlowGraphPointerEvent& payload) = 0;
    virtual void dispose() = 0;
    /** The KHR_node_selectability accessor's value, true where none exists. */
    virtual bool node_selectable(std::size_t node_index) const = 0;
};

} // namespace bbl
`;
    }

    private source(
        graphs: readonly { asset: string; namespace: string; source: string }[],
    ): string {
        const assets = new Map<string, string[]>();
        for (const graph of graphs) {
            const list = assets.get(graph.asset) ?? [];
            list.push(graph.namespace);
            assets.set(graph.asset, list);
        }
        const table = [...assets].map(
            ([asset, namespaces]) =>
                `    {${JSON.stringify(asset)}, {\n${namespaces
                    .map(
                        (namespace) =>
                            `        [](Engine& engine, AssetHandle asset) -> std::shared_ptr<FlowGraphRuntime> { return std::make_shared<${namespace}::Runtime>(engine, asset); },`,
                    )
                    .join("\n")}\n    }},`,
        );
        const pointerControllerIndex = this.context.doubleLiteral(
            pinnedPointerDispatchPayload(this.context).controllerIndex,
        );
        const pointerGuards = lowerPointerEventGuards(this.context);
        return `// ${this.context.provenance(SCENE_MODULE, "attachFlowGraph")}
// ${this.context.provenance(POINTER_MODULE, "enableFlowGraphPointerPicking")}
#include <bblite/upstream/flow_graph.hpp>
#include <bblite/pal.hpp>

#include <bblite/js_data.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <limits>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace bbl {

namespace {

// The accessors a graph resolves against (\`gltf_node_visible\`,
// \`set_gltf_node_visible\`, \`gltf_base_color_transform\`) are the loader
// unit's, beside the node and material tables it fills.

// BBLITE_RUNTIME_TRACE, read the way the PAL reads it: the attach, each
// pick the bridge takes and each node it dispatches print a line, so an
// input replay can assert what a tap selected by name.
bool flow_graph_trace_enabled() {
    static const bool enabled = [] {
        const std::string text = pal::environment_variable("BBLITE_RUNTIME_TRACE");
        return !text.empty() && text != "0" && text != "false" && text != "off";
    }();
    return enabled;
}

${graphs.map((graph) => graph.source).join("\n\n")}

// ── The scene coordinator and the pointer bridge ─────────────────────────────

${lowerFlowGraphMembership(this.context)}
${lowerGltfFlowGraphLifecycle(this.context)}

struct FlowGraphAssetGraphs {
    const char* asset;
    std::vector<FlowGraphFactory> factories;
};

// The graphs generation parsed, by the packaged asset the loader reads,
// built on first use: the factory lists allocate.
const auto& flow_graph_assets() {
    static const FlowGraphAssetGraphs graphs[] = {
${table.join("\n")}
    };
    return graphs;
}

struct FlowGraphPress {
    double x;
    double y;
};

// mesh._gltfNodeIndex and mesh._flowGraphAssetScope: the asset a mesh was
// loaded from and its node, through the loader's own node-then-primitive
// mesh order.
struct FlowGraphMeshNode {
    AssetHandle asset;
    std::size_t node;
};

std::optional<FlowGraphMeshNode> flow_graph_mesh_node(const Scene& scene, MeshHandle mesh) {
    for (const auto& runtime : scene.state->flow_graphs) {
        const AssetRecord& asset = ${recordAt("scene.engine->assets", "runtime->asset_scope")};
        for (std::size_t index = 0; index < asset.meshes.size() && index < asset.mesh_nodes.size(); ++index) {
            if (asset.meshes[index] == mesh && asset.mesh_nodes[index] != std::numeric_limits<std::size_t>::max()) {
                return FlowGraphMeshNode{runtime->asset_scope, asset.mesh_nodes[index]};
            }
        }
    }
    return std::nullopt;
}

// runtimesForMesh: the pointer-receiving graphs of the mesh's own asset,
// visited in place.
template <typename Visit>
void for_each_pointer_runtime(const Scene& scene, AssetHandle asset, const Visit& visit) {
    for (const auto& runtime : scene.state->flow_graphs) {
        if (runtime->uses_pointer_event() && runtime->asset_scope == asset) visit(*runtime);
    }
}

// ${this.context.provenance(POINTER_MODULE, "isFlowGraphMeshSelectable")}
bool is_flow_graph_mesh_selectable(const Scene& scene, const FlowGraphMeshNode& owner) {
    bool any = false;
    bool selectable = true;
    for_each_pointer_runtime(scene, owner.asset, [&](const FlowGraphRuntime& runtime) {
        any = true;
        if (!runtime.node_selectable(owner.node)) selectable = false;
    });
    return any && selectable;
}

// ${this.context.provenance(POINTER_MODULE, "dispatchFlowGraphPointerPick")}
void dispatch_flow_graph_pointer_pick(const Scene& scene, const PickingInfo& pick) {
    if (!pick.hit || pick.picked_kind != PickedNodeKind::mesh) return;
    const std::optional<FlowGraphMeshNode> owner = flow_graph_mesh_node(scene, picked_mesh(pick));
    if (!owner || !is_flow_graph_mesh_selectable(scene, *owner)) return;
    if (flow_graph_trace_enabled()) {
        std::fprintf(stderr, "[bblite trace] flow-graph pointer node=%zu\\n", owner->node);
    }
    for_each_pointer_runtime(scene, owner->asset, [&](FlowGraphRuntime& runtime) {
        // pumpFlowGraphEvent: a receiver that has not started yet is not live.
        if (runtime.started) runtime.pointer(FlowGraphPointerEvent{static_cast<double>(owner->node), ${pointerControllerIndex}});
    });
}

// ${this.context.provenance(POINTER_MODULE, "refreshFlowGraphPointerPicking")}
// The canvas listeners the pin installs once a pointer receiver is attached:
// a primary-button press records the point, a release within five pixels
// picks through the selectability filter and dispatches the hit. The pin's
// readback is a promise; here the pick is a wait on submitted work, so the
// cascade runs inside the release handler. The pin also drops a release
// from a pointer other than the pressing one; native mouse events carry
// one pointer, so the pair is always the same.
void refresh_flow_graph_pointer_picking(Scene& scene) {
    SceneState& state = *scene.state;
    bool uses_pointer = false;
    for (const auto& runtime : state.flow_graphs) uses_pointer |= runtime->uses_pointer_event();
    if (!uses_pointer) {
        const auto cleanup = state.flow_graph_pointer_cleanup;
        if (cleanup) cleanup();
        return;
    }
    if (state.flow_graph_pointer_cleanup) return;
    Engine& engine = *scene.engine;
    const GpuPickerHandle picker = create_gpu_picker(scene);
    const auto press = std::make_shared<std::optional<FlowGraphPress>>();
    const std::size_t identity = js::next_callback_identity();
    const std::weak_ptr<SceneState> weak = scene.state;
    on_mouse_down(engine, identity, [press](const PlatformMouseEvent& event) {
        if (${pointerGuards.pressCondition}) *press = FlowGraphPress{event.client_x, event.client_y};
    });
    on_mouse_up(engine, identity, [press, weak, picker](const PlatformMouseEvent& event) {
        const std::optional<FlowGraphPress> start = *press;
        press->reset();
        if (!start || ${pointerGuards.releaseRejectCondition}) return;
        const std::shared_ptr<SceneState> shared = weak.lock();
        if (!shared || shared->disposed || !shared->engine) return;
        Scene picked = Scene::from_state(shared);
        const Engine::PickFilter filter = [&picked](MeshHandle mesh) {
            const std::optional<FlowGraphMeshNode> owner = flow_graph_mesh_node(picked, mesh);
            return owner && is_flow_graph_mesh_selectable(picked, *owner);
        };
        const PickingInfo pick = gpu_pick(*picked.engine, picker, event.client_x, event.client_y, filter);
        if (flow_graph_trace_enabled()) {
            std::fprintf(
                stderr,
                "[bblite trace] flow-graph pick x=%g y=%g hit=%d mesh=%d\\n",
                event.client_x,
                event.client_y,
                pick.hit ? 1 : 0,
                pick.hit && pick.picked_kind == PickedNodeKind::mesh ? 1 : 0);
        }
        dispatch_flow_graph_pointer_pick(picked, pick);
    });
    on_mouse_cancel(engine, identity, [press](const PlatformMouseEvent&) { press->reset(); });
    state.flow_graph_pointer_cleanup = [&engine, weak, identity, picker]() {
        off_mouse_down(engine, identity);
        off_mouse_up(engine, identity);
        off_mouse_cancel(engine, identity);
        dispose_picker(engine, picker);
        if (const auto shared = weak.lock()) shared->flow_graph_pointer_cleanup = nullptr;
    };
}

// ${this.context.provenance(SCENE_MODULE, "ensureFlowGraphCoordinator")}
// The per-frame drive, registered ahead of every other before-render
// callback as the pin's unshift places it (\`on_before_render\`): the tick
// subscribes every runtime that has not started, then fires onStart for
// each -- startFlowGraphs's two loops. No admitted block receives the tick
// channel or registers a pending task, so the tick's event flush and its
// two later loops have nothing to run.
void ensure_flow_graph_coordinator(Scene& scene) {
    SceneState& state = *scene.state;
    if (state.flow_graph_tick) return;
    const std::weak_ptr<SceneState> weak = scene.state;
    state.flow_graph_tick = js::Callback<void(double)>{[weak](double) {
        const std::shared_ptr<SceneState> shared = weak.lock();
        if (!shared || shared->disposed) return;
        std::vector<std::shared_ptr<FlowGraphRuntime>> pending_start;
        const auto runtimes = shared->flow_graphs;
        for (const auto& runtime : runtimes) {
            if (runtime->started) continue;
            runtime->started = true;
            pending_start.push_back(runtime);
        }
        for (const auto& runtime : pending_start)
            if (std::find(shared->flow_graphs.begin(), shared->flow_graphs.end(), runtime) != shared->flow_graphs.end()) runtime->fire_start();
    }};
    state.flow_graph_dispose = js::Callback<void()>{[weak]() {
        const std::shared_ptr<SceneState> shared = weak.lock();
        if (!shared) return;
        auto runtimes = std::move(shared->flow_graphs);
        shared->flow_graphs.clear();
        for (const auto& runtime : runtimes) runtime->dispose();
        const auto cleanup = shared->flow_graph_pointer_cleanup;
        if (cleanup) cleanup();
        Scene scene = Scene::from_state(shared);
        remove_flow_graph_coordinator(scene);
    }};
    on_before_render(scene, state.flow_graph_tick);
    on_scene_dispose(scene, state.flow_graph_dispose);
}

} // namespace

// ${this.context.provenance(LOADER_MODULE, "feature")}
// The container's _sceneSetup: runFlowGraphs over the graphs generation
// parsed for this asset, each attached to the scene it was added to.
void attach_flow_graphs(Scene& scene, AssetHandle asset, const std::string& asset_name) {
    if (!scene.engine) {
        throw std::runtime_error("KHR_interactivity graphs attach to a scene bound to an engine.");
    }
    for (const FlowGraphAssetGraphs& entry : flow_graph_assets()) {
        if (asset_name != entry.asset) continue;
        setup_flow_graphs(scene, asset, entry.factories);
        if (flow_graph_trace_enabled()) {
            std::fprintf(
                stderr,
                "[bblite trace] flow-graph attach asset=%s runtimes=%zu\\n",
                entry.asset,
                ${recordAt("scene.engine->assets", "asset")}.flow_graph_runtimes.size());
        }
        return;
    }
    throw std::runtime_error("No flow graphs were generated for the asset " + asset_name + ".");
}

// ${this.context.provenance(POINTER_MODULE, "enableFlowGraphPointerPicking")}
void enable_flow_graph_pointer_picking(Scene& scene) {
    scene.state->flow_graph_pointer_refresh = true;
    refresh_flow_graph_pointer_picking(scene);
}

} // namespace bbl
`;
    }
}
