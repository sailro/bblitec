/**
 * The C++ of the library: the global values, the intrinsic calls and the
 * constructions of its containers.
 */
import ts from "typescript";
import { absentOf, presentMembers } from "../compiler/type-facts.js";
import { engineOperation } from "../engine-operations.js";
import { isTopLevelWindow, libraryName } from "../compiler/symbols.js";
import { equalityOperator, outermostWrapper } from "../compiler/syntax.js";
import { namesStorage, readOften } from "../cpp-in-place.js";
import { stringLiteral } from "../cpp-literals.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import { canvasSizeCpp, IR_CANVAS_HEADER } from "../compiler/canvas.js";
import {
    IR_GLOBAL_FUNCTIONS,
    IR_GLOBAL_VALUES,
    IR_INTRINSICS,
    NATIVE_ARRAY_INTRINSICS,
    NATIVE_MAP_INTRINSICS,
    NATIVE_SET_INTRINSICS,
    NATIVE_SPREAD_INTRINSICS,
    optionalOf,
    NATIVE_TYPED_INTRINSICS,
    typedArrayMethod,
    dynamicTypedConstruction,
    nativeArrayConstruction,
    IR_BODY_HEADERS,
    offscreen2DCall,
    intrinsicInterface,
    dictionaryOf,
    elementsOf,
    entriesOf,
    formatHeld,
    heldEquals,
    heldOptional,
    heldStruct,
    membersOf,
    structOf,
    typedOf,
    variantOf,
    type Held,
    type IntrinsicConstant,
    type IntrinsicOperand,
    type IntrinsicSpelling,
    type NativeCallbackSpec,
} from "./intrinsics.js";
import {
    onlyTestsParameter,
    eventUseOfAny,
    type EventParameterUse,
} from "./event-records.js";
import type { IrLocal, IrArgument, IrExpression, IrFunction } from "./model.js";
import { refuse } from "./refusal.js";
import {
    callbackFunctions,
    engineCallName,
    generationValue,
    possibleValues,
    UNKNOWN_AT_GENERATION,
    unview,
    type GenerationValue,
} from "./engine.js";
import { hostAccessorCpp } from "../compiler/host-globals.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import { WINDOW_DOCUMENT_ENGINE_CPP } from "../compiler/ui-operations.js";
import { walkFunction } from "./walk.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
import {
    directCallback,
    dynamicArrayCallback,
    isLengthOnlyObject,
    mapEntryPairs,
    mapIteration,
} from "./storage.js";
import {
    filledWhole,
    isStaticNumberType,
    resolveDirectCallee,
} from "./storage-types.js";
import { constantOf } from "./constant-folding.js";
import { STRING_UNIT_METHODS } from "./emit-functions.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    literalValuesCpp,
    held,
    addKeyCpp,
    orderedFieldNames,
    ownKeyOrder,
    containerOf,
    identifier,
    asOperand,
    type Spelled,
    rebound,
    type Operand,
    type Scope,
} from "./emit-spelled.js";

function absentOfConstant(
    constant: { readonly value: IntrinsicConstant } | undefined,
): "null" | "undefined" | undefined {
    if (constant === undefined) return undefined;
    if (constant.value === null) return "null";
    if (constant.value === undefined) return "undefined";
    return undefined;
}

/** The library lookups that read their receiver and run no program code. */
const BORROWING_LOOKUPS: ReadonlySet<string> = new Set([
    "Map.prototype.get",
    "Map.prototype.has",
    "Set.prototype.has",
]);

/**
 * The library operations that read every property of their arguments (a
 * dynamic access): an engine object, whose properties are the engine's, is
 * refused as their argument (`dynamicReceiver`).
 */
const PROPERTY_READING_INTRINSICS: ReadonlySet<string> = new Set([
    "console.log",
    "console.error",
    "console.warn",
    "console.info",
    "JSON.stringify",
    "Object.keys",
    "Object.values",
    "Object.entries",
    "Object.assign",
    "structuredClone",
]);

// ── objects, arrays, closures ─────────────────────────────────────

/**
 * A library global read as a value: a function of the intrinsic of its
 * name (`Number` in `xs.map(Number)`), made once so it keeps one identity.
 */
export function globalValue(
    this: ProgramEmitter,
    name: string,
    node: ts.Node,
    scope: Scope,
    windowValue: boolean,
): Spelled {
    const value = IR_GLOBAL_VALUES.get(name)?.(
        this.intrinsicSpelling(node, scope),
    );
    if (value) return value;
    const known = this.globalValues.get(name);
    if (known) return { cpp: known, held: "value" };
    if (name.startsWith("babylon-lite#")) {
        const exported = name.slice("babylon-lite#".length);
        if (toneMappingExportNames().includes(exported))
            return { cpp: stringLiteral(exported), held: "string" };
    }
    // A host accessor (`devicePixelRatio`), the realm's current value.
    const accessor = hostAccessorCpp(
        name,
        this.engineProgram?.facts.realm === true,
    );
    if (accessor) return { cpp: accessor, held: "number" };
    // The Window, a top-level browsing context's every name of it
    // (`isTopLevelWindow`), compared by identity (`event.source !==
    // window.parent`), carrying program properties or forwarded as an
    // EventTarget: one object for all of them. Any other use reads
    // members the object does not hold, so it refuses.
    if (isTopLevelWindow(name)) {
        const comparison = outermostWrapper(node).parent;
        if (
            !windowValue &&
            (!ts.isBinaryExpression(comparison) ||
                !equalityOperator(comparison.operatorToken.kind))
        )
            return refuse(
                node,
                `The Window (${name}) read as a value other than an identity comparison's operand is not spelled yet.`,
            );
        const window = "bbl::ir::window_object()";
        return { cpp: window, held: "value" };
    }
    const arity = IR_GLOBAL_FUNCTIONS.get(name);
    const speller = IR_INTRINSICS.get(name);
    if (arity === undefined || !speller)
        return refuse(
            node,
            `The library global ${name} read as a value is not spelled yet.`,
        );
    const spelled = speller(
        {
            name,
            // Read as a value, the global is a function the program calls.
            construct: false,
            receiver: undefined,
            arguments:
                arity === "variadic"
                    ? [
                          {
                              cpp: "bbl::ir::Value(arguments.to_array())",
                              held: "value",
                              spread: true,
                              constant: undefined,
                          },
                      ]
                    : Array.from({ length: arity }, (_, index) => ({
                          cpp: `bbl::ir::argument(arguments, ${index})`,
                          held: "value" as const,
                          spread: false,
                          constant: undefined,
                      })),
        },
        this.intrinsicSpelling(node, undefined),
    );
    return {
        cpp: this.firstUseGlobal(
            name,
            `global_${this.globalValues.size}_${identifier(name)}`,
            `bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, [[maybe_unused]] bbl::ir::Args arguments) -> bbl::ir::Value { return ${this.convertSpelled(spelled, "value", node)}; }))`,
        ),
        held: "value",
    };
}

/**
 * A library global read as a value: a namespace-scope function holding
 * it, made on the first read, since making it may throw; its call.
 */
export function firstUseGlobal(
    this: ProgramEmitter,
    name: string,
    variable: string,
    value: string,
): string {
    this.globalDefinitions.push({
        name: variable,
        decl: `inline const bbl::ir::Value& ${variable}() { struct Slot { bbl::ir::Value value{${value}}; }; return bbl::js::realm_scratch<Slot>().value; }`,
    });
    const read = `${variable}()`;
    this.globalValues.set(name, read);
    return read;
}

/**
 * What an intrinsic's row spells with: conversions and refusals at
 * `node`, the reach's records of `call`, the intrinsic's call.
 */
export function intrinsicSpelling(
    this: ProgramEmitter,
    node: ts.Node,
    scope: Scope | undefined,
    call?: IrExpression,
): IntrinsicSpelling {
    const engine = this.engineProgram?.facts.engineLocal;
    // The engine whose surface canvas the call's receiver is, outside
    // a realm (`EngineFacts.surfaceCanvases`).
    const surfaceCanvasEngine = (): string | undefined => {
        const receiver =
            call?.kind === "call" && call.callee.kind === "intrinsic"
                ? call.callee.receiver
                : undefined;
        return engine && receiver && this.erasedSurfaceCanvas(receiver)
            ? this.hostEngineReference(engine, scope, node)
            : undefined;
    };
    return {
        // A realm application's document is the window's, whose engine
        // exists before the program creates its own.
        engine: () =>
            this.engineProgram?.facts.realm
                ? WINDOW_DOCUMENT_ENGINE_CPP
                : engine && this.hostEngineReference(engine, scope, node),
        array: (operands) =>
            this.argumentArray(
                operands.map((operand) => ({
                    cpp: this.convert(
                        operand.cpp,
                        operand.held,
                        "value",
                        node,
                        absentOfConstant(operand.constant),
                    ),
                    spread: operand.spread,
                    ...(operand.awaitNode
                        ? { awaitNode: operand.awaitNode }
                        : {}),
                })),
            ),
        convert: (operand, target) =>
            this.convert(
                operand.cpp,
                operand.held,
                target,
                node,
                absentOfConstant(operand.constant),
                operand.element,
            ),
        string: (operand) => this.stringOf(operand, node),
        number: (operand) => this.numeric(operand, node),
        refuse: (message) => refuse(node, message),
        realm: () => this.engineProgram?.facts.realm ?? false,
        programEngine: () =>
            engine && this.hostEngineReference(engine, scope, node),
        argument: (index) =>
            call?.kind === "call" || call?.kind === "new-intrinsic"
                ? call.arguments[index]?.value
                : undefined,
        engineCanvasReceiver: () => {
            const receiver =
                call?.kind === "call" && call.callee.kind === "intrinsic"
                    ? call.callee.receiver && unview(call.callee.receiver)
                    : undefined;
            return (
                receiver?.kind === "local" &&
                (this.engineProgram?.facts.engineCanvases.has(receiver.local) ??
                    false)
            );
        },
        workerEntry: () =>
            ts.isNewExpression(node)
                ? this.engineProgram?.workers?.register(node)
                : undefined,
        workerModule: () =>
            this.engineProgram?.workers?.namespace !== undefined,
        receiverInterface: () => {
            const receiver =
                call?.kind === "call" && call.callee.kind === "intrinsic"
                    ? call.callee.receiver
                    : undefined;
            return intrinsicInterface(receiver);
        },
        surfaceCanvasEngine,
        surfaceClientBox: () => {
            const host = surfaceCanvasEngine();
            if (!host) return undefined;
            return {
                width: canvasSizeCpp(host, { axis: "width", client: true }),
                height: canvasSizeCpp(host, {
                    axis: "height",
                    client: true,
                }),
            };
        },
        markupQuery: () =>
            this.engineProgram &&
            call &&
            this.engine(node, scope).markupQuery(call),
        authoredMarkup: () =>
            this.engineProgram &&
            call &&
            this.engine(node, scope).authoredMarkup(call),
        selectorAlternatives: () =>
            this.engineProgram &&
            call &&
            this.engine(node, scope).selectorAlternatives(call),
        packagedFetch: () =>
            this.engineProgram &&
            call &&
            this.engine(node, scope).packagedFetch(call),
        styleAttribute: () =>
            this.engineProgram &&
            call &&
            this.engine(node, scope).styleAttribute(call),
        cppType: (kind) => this.heldType(kind),
        auditedStyle: () =>
            this.engineProgram !== undefined &&
            call !== undefined &&
            this.engine(node, scope).auditedStyle?.(call) === true,
        runtimeLocation: () => this.engineProgram?.runtimeLocation,
        documentUrl: () => this.engineProgram?.documentUrl,
        nonNullStruct: (kind) => this.nonNullStruct(kind),
        absentIsNull: (kind) => this.absentIsNull(kind),
    };
}

/** Whether an array's element held as `kind` is null where it is none, so that a hole is no such element. */
export function absentIsNull(this: ProgramEmitter, kind: Held): boolean {
    const id = structOf(kind);
    return (
        (id !== undefined && this.nativeStruct(id).absent === "null") ||
        optionalOf(kind)?.absent === "null"
    );
}

/**
 * Whether `local` refuses a hole of an array's elements held as `element`:
 * they are null where they are none. An object `local`'s type does not admit
 * null is given the reference to none, which its use refuses.
 */
export function refusesHole(
    this: ProgramEmitter,
    local: IrLocal,
    element: Held,
): boolean {
    return (
        this.absentIsNull(element) &&
        (structOf(element) === undefined || absentOf(local.type) !== "none")
    );
}

/** Whether `kind` is a native struct whose group admits neither `null` nor `undefined` (so a null `Ref` in an array is a hole). */
export function nonNullStruct(this: ProgramEmitter, kind: Held): boolean {
    const id = structOf(kind);
    return id !== undefined && this.nativeStruct(id).absent === "none";
}

/**
 * Possible generation-time values of `expression`: direct `possibleValues`,
 * or for a non-reassigned function parameter, the union of constant values
 * passed at every direct call site of its function.
 */
export function possibleArgumentValues(
    this: ProgramEmitter,
    expression: IrExpression,
): readonly GenerationValue[] | undefined {
    const direct = possibleValues(expression);
    if (direct && direct.length > 0) return direct;
    const read = unview(expression);
    if (read.kind !== "local" || read.local.reassigned) return direct;
    const local = read.local;
    const fn = local.function;
    const paramIndex = fn.parameters.findIndex((p) => p.local === local);
    if (paramIndex < 0) return direct;
    if (!this.parameterCallArgs) this.parameterCallArgs = new Map();
    if (this.parameterCallArgs.has(local)) {
        const cached = this.parameterCallArgs.get(local);
        return cached ?? direct;
    }
    const collected = new Set<GenerationValue>();
    let calls = 0;
    let allKnown = true;
    for (const caller of this.program.functions) {
        if (!allKnown) break;
        walkFunction(caller, (expr) => {
            if (!allKnown || expr.kind !== "call") return;
            const { callee } = expr;
            if (callee.kind === "function" && callee.receiver) return;
            if (resolveDirectCallee(expr) !== fn) return;
            calls++;
            const arg = expr.arguments[paramIndex];
            if (!arg || arg.spread) {
                allKnown = false;
                return;
            }
            const vals = possibleValues(arg.value);
            if (!vals || vals.length === 0) {
                allKnown = false;
                return;
            }
            for (const v of vals) collected.add(v);
        });
    }
    const result =
        allKnown && calls > 0 && collected.size > 0 ? [...collected] : null;
    this.parameterCallArgs.set(local, result);
    return result ?? direct;
}

/**
 * A method call's receiver. A promise a call the native runtime
 * completes at once returns (`loadGltf(url).then(...)`) is held as its
 * result: the promise is the one resolved with it. A string's, whose
 * library method `method` reads one UTF-16 position, is the function's
 * `bbl::js::StringIndex` over it where it has one.
 */
export function receiverOperand(
    this: ProgramEmitter,
    receiver: IrExpression,
    scope: Scope,
    method?: string,
): Operand {
    const operand = this.operand(receiver, scope);
    const units =
        method !== undefined && STRING_UNIT_METHODS.has(method)
            ? this.stringUnits(scope.function, receiver)
            : undefined;
    if (units !== undefined) return { ...operand, cpp: units };
    const unwrapped = unview(receiver);
    const name = engineCallName(unwrapped);
    return name !== undefined &&
        this.engineProgram?.heldResults?.get(unwrapped) !== "value" &&
        engineOperation(name)?.synchronous &&
        libraryName(receiver.type) === "Promise"
        ? {
              ...operand,
              cpp: `bbl::ir::promise_resolve(${this.boxed(operand, receiver.node)})`,
              held: "value",
          }
        : operand;
}

/**
 * `Object.values` of a native struct (its fields in key order) or a
 * native dictionary, as the native array `result`.
 */
export function nativeValues(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    result: Held,
    scope: Scope,
    node: ts.Node,
): Spelled {
    const elements = elementsOf(result)!;
    const object = this.presentNativeOperand(
        this.operand(args[0]!.value, scope),
        node,
    );
    const values = dictionaryOf(object.held);
    if (values) {
        const listed = `bbl::ir::record_values(${object.cpp})`;
        if (heldEquals(values, elements)) return { cpp: listed, held: result };
        const made = this.temporary();
        const each = this.temporary();
        return {
            cpp: this.immediate(
                this.heldType(result),
                {
                    run: `${this.heldType(result)} ${made}; for (const auto& ${each} : ${listed}) ${made}.push_back(${this.convert(each, values, elements, node)});`,
                    value: made,
                    made: true,
                },
                object.awaitNode,
            ),
            held: result,
        };
    }
    const struct = structOf(object.held);
    if (struct === undefined)
        return refuse(
            node,
            `Object.values of a ${formatHeld(object.held)} as a native array is not spelled.`,
        );
    const reread = !object.awaitNode && namesStorage(object.cpp);
    const value = reread ? object.cpp : this.temporary();
    const structMeta = this.nativeStruct(struct);
    const type = this.heldType(result);
    const fields = orderedFieldNames(structMeta).map((name) => {
        const field = this.nativeField(struct, name, node);
        return {
            name,
            present: this.structHasKey(struct, value, name),
            cpp: this.convert(
                `${value}->${field.cpp}`,
                field.held,
                elements,
                node,
            ),
        };
    });
    const listed = this.temporary();
    const key = this.temporary();
    const unnamed = this.temporary();
    if (structMeta.keyed) this.keysFrom.asked.add(struct);
    const whole =
        !structMeta.keyed && fields.every(({ present }) => present === "true");
    const run = [
        ...(reread ? [] : [`const auto ${value} = ${object.cpp};`]),
        ...(whole
            ? []
            : [
                  `${type} ${listed};`,
                  structMeta.keyed
                      ? `for (const auto& ${key} : ${value}->keys_->properties()) { ${fields
                            .map(
                                ({ name, cpp }) =>
                                    `if (${key}.key == ${stringLiteral(name)}) ${listed}.push_back(${cpp});`,
                            )
                            .concat(
                                this.isDynamicBoxable(elements)
                                    ? `if (const auto ${unnamed} = bbl::ir::unnamed_member(${value}->keys_, ${key}.key)) ${listed}.push_back(${this.convert(`(*${unnamed})`, "value", elements, node)});`
                                    : [],
                            )
                            .join(" else ")} }`
                      : fields
                            .map(
                                ({ present, cpp }) =>
                                    `if (${present}) ${listed}.push_back(${cpp});`,
                            )
                            .join(" "),
              ]),
    ].join(" ");
    return {
        cpp: this.immediate(
            type,
            {
                run,
                ...(whole
                    ? {
                          value: `${type}{${fields.map(({ cpp }) => cpp).join(", ")}}`,
                      }
                    : { value: listed, made: true }),
            },
            object.awaitNode,
        ),
        held: result,
    };
}

/**
 * `new Set(...)` as the native set `result`: empty, from a native array,
 * set, typed array, map/set iterator (`mapIteration`), or any dynamic
 * iterable whose items unbox to the set's native member type.
 */
export function nativeSetConstruction(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    result: Held,
    scope: Scope,
    node: ts.Node,
): Spelled {
    const member = membersOf(result)!;
    const memberType = this.heldType(member);
    const setType = this.heldType(result);
    if (args.length === 0) return { cpp: `${setType}()`, held: result };
    const [arg] = args;
    if (args.length > 1 || !arg || arg.spread)
        return refuse(
            node,
            "new Set with spread or multiple arguments as a native set is not spelled.",
        );
    const iter = mapIteration(arg.value);
    if (iter) {
        const recHeld = this.unwrapNativeHeld(this.heldOf(iter.receiver));
        if (iter.part === "members") {
            const recMembers = membersOf(recHeld);
            if (recMembers && heldEquals(recMembers, member)) {
                const rec = this.presentNativeOperand(
                    this.operand(iter.receiver, scope),
                    node,
                );
                return {
                    cpp: `bbl::ir::native_set_from_range<${memberType}>(${rec.cpp})`,
                    held: result,
                    ...(rec.awaitNode ? { awaitNode: rec.awaitNode } : {}),
                };
            }
        } else {
            const map = entriesOf(recHeld);
            if (map && !map.weak) {
                const rec = this.presentNativeOperand(
                    this.operand(iter.receiver, scope),
                    node,
                );
                const partField = iter.part === "keys" ? "first" : "second";
                const partHeld = iter.part === "keys" ? map.key : map.value;
                return {
                    cpp: `bbl::ir::native_set_from_projected<${memberType}>(${rec.cpp}, [&](const auto& entry) { return ${this.convert(`entry.${partField}`, partHeld, member, node)}; })`,
                    held: result,
                    ...(rec.awaitNode ? { awaitNode: rec.awaitNode } : {}),
                };
            }
        }
    }
    const source = this.operand(arg.value, scope);
    const unwrapped = this.unwrapNativeHeld(source.held);
    const arrayElem = elementsOf(unwrapped);
    if (arrayElem && heldEquals(arrayElem, member)) {
        const present = this.presentNativeOperand(source, node);
        return {
            cpp: `${setType}(${present.cpp})`,
            held: result,
            ...(present.awaitNode ? { awaitNode: present.awaitNode } : {}),
        };
    }
    const setElem = membersOf(unwrapped);
    if (setElem && heldEquals(setElem, member)) {
        const present = this.presentNativeOperand(source, node);
        return {
            cpp: `bbl::ir::native_set_from_range<${memberType}>(${present.cpp})`,
            held: result,
            ...(present.awaitNode ? { awaitNode: present.awaitNode } : {}),
        };
    }
    if (typedOf(unwrapped) !== undefined && member === "number") {
        const present = this.presentNativeOperand(source, node);
        return {
            cpp: `bbl::ir::native_set_from_range<double>(${present.cpp})`,
            held: result,
            ...(present.awaitNode ? { awaitNode: present.awaitNode } : {}),
        };
    }
    return {
        cpp: `bbl::ir::native_set_from_iterable<${memberType}>(${this.boxed(source, node)}, [&](const bbl::ir::Value& item) { return ${this.convert("item", "value", member, node)}; })`,
        held: result,
        ...(source.awaitNode ? { awaitNode: source.awaitNode } : {}),
    };
}

/** `new Map([[k1, v1], ...])` constructing a native `bbl::js::Map<K, V>`. */
export function nativeMapFromEntries(
    this: ProgramEmitter,
    pairs: readonly (readonly [IrExpression, IrExpression])[],
    result: Held,
    scope: Scope,
    node: ts.Node,
): Spelled {
    const { key, value } = entriesOf(result)!;
    const mapType = this.heldType(result);
    const flatOperands = pairs.flatMap(([k, v]) => [
        this.operand(k, scope),
        this.operand(v, scope),
    ]);
    const name = this.temporary();
    return this.sequenced(flatOperands, (values) => {
        const inserts: string[] = [];
        for (let i = 0; i < pairs.length; ++i) {
            const kOp = flatOperands[i * 2]!;
            const vOp = flatOperands[i * 2 + 1]!;
            const kCpp = this.convertSpelled(
                rebound(kOp, values[i * 2]!),
                key,
                node,
            );
            const vCpp = this.convertSpelled(
                rebound(vOp, values[i * 2 + 1]!),
                value,
                node,
            );
            inserts.push(`${name}.set(${kCpp}, ${vCpp});`);
        }
        return {
            cpp: this.immediate(
                mapType,
                {
                    run: `${mapType} ${name}; ${inserts.join(" ")}`,
                    value: name,
                    made: true,
                },
                undefined,
            ),
            held: result,
        };
    });
}

/** `Array.from(source, mapFn?)` as a native array: of a native array or set, a native map's keys or values, or a dynamic iterable. */
export function nativeArrayFromIterable(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    result: Held,
    scope: Scope,
    site: IrExpression,
): Spelled {
    const node = site.node;
    const outElem = elementsOf(result)!;
    const outElemType = this.heldType(outElem);
    const mapFn = site.kind === "call" ? directCallback(site) : undefined;
    const sourceExpr = args[0]!.value;
    const iter = mapIteration(sourceExpr);
    const given = this.presentNativeOperand(
        this.operand(iter?.receiver ?? sourceExpr, scope),
        node,
    );
    const native =
        iter !== undefined ||
        elementsOf(given.held) !== undefined ||
        membersOf(given.held) !== undefined;
    const source = native
        ? given
        : {
              ...given,
              cpp: this.convertSpelled(given, "value", node),
              held: "value" as const,
          };
    // A map's keys or values are read off its entries; a set's members
    // and any other source are its items.
    const entryPart =
        iter === undefined || iter.part === "members"
            ? undefined
            : iter.part === "keys"
              ? "first"
              : "second";
    const received = iter && this.unwrapNativeHeld(this.heldOf(iter.receiver));
    const item =
        received === undefined
            ? (elementsOf(source.held) ?? membersOf(source.held) ?? "value")
            : entryPart === undefined
              ? membersOf(received)!
              : entryPart === "first"
                ? entriesOf(received)!.key
                : entriesOf(received)!.value;
    const lambda =
        mapFn &&
        this.directLambda(
            mapFn,
            item,
            outElem,
            scope,
            args[1]!.value.node,
            undefined,
            undefined,
            iter === undefined &&
                elementsOf(source.held) !== undefined &&
                !this.storage.dense(sourceExpr),
        );
    const projected = (project: string): string =>
        `bbl::ir::${native ? "native_from_projected" : "native_from_value"}<${outElemType}>(${source.cpp}, ${project})`;
    const cpp = entryPart
        ? projected(
              lambda
                  ? `[&](const auto& entry, double index) { return (${lambda})(entry.${entryPart}, index); }`
                  : `[&](const auto& entry, double) { return ${this.convert(`entry.${entryPart}`, item, outElem, node)}; }`,
          )
        : lambda
          ? projected(lambda)
          : native && heldEquals(item, outElem)
            ? `bbl::ir::native_from_range<${outElemType}>(${source.cpp})`
            : projected(
                  `[&](const ${this.heldType(item)}& item, double) { return ${this.convert("item", item, outElem, node)}; }`,
              );
    return {
        cpp,
        held: result,
        ...(source.awaitNode ? { awaitNode: source.awaitNode } : {}),
    };
}

/**
 * A library operation, spelled by `speller` (its row of
 * `IR_INTRINSICS`): one over dynamic values making a native array
 * (`IrStorage.converted`) makes a dynamic one, new and held nowhere
 * else, of the same elements.
 */
export function intrinsicCall(
    this: ProgramEmitter,
    name: string,
    receiver: Operand | undefined,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
    speller = IR_INTRINSICS.get(name),
): Spelled {
    // A native array's construction and methods are the native array's.
    const made = this.madeOf(site);
    const element = this.storage.converted(site) ? elementsOf(made) : undefined;
    if (element === undefined)
        return this.spelledIntrinsic(
            name,
            receiver,
            args,
            scope,
            site,
            made,
            speller,
        );
    const given = this.spelledIntrinsic(
        name,
        receiver,
        args,
        scope,
        site,
        "value",
        speller,
    );
    return {
        ...given,
        cpp: `bbl::ir::native_from_value<${this.heldType(element)}>(${this.convertSpelled(given, "value", site.node)}, [&](const bbl::ir::Value& item, double) { return ${this.convert("item", "value", element, site.node)}; })`,
        held: made,
    };
}

/** `intrinsicCall`, giving its result as `result`. */
export function spelledIntrinsic(
    this: ProgramEmitter,
    name: string,
    receiver: Operand | undefined,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
    result: Held,
    speller = IR_INTRINSICS.get(name),
): Spelled {
    const node = site.node;
    const header = IR_BODY_HEADERS.get(name);
    if (header) this.bodyHeaders.push(header);
    if (
        site.kind === "call" &&
        site.callee.kind === "intrinsic" &&
        offscreen2DCall(name, site.callee.receiver)
    )
        this.bodyHeaders.push(IR_CANVAS_HEADER);
    if (receiver) receiver = this.presentNativeOperand(receiver, node);
    const keyed = args.length === 1 ? args[0]! : undefined;
    if (name === "JSON.parse" && result === "json" && keyed && !keyed.spread) {
        const text = this.operand(keyed.value, scope);
        return {
            cpp: `bbl::js::json_parse(${this.stringOf(text, node)})`,
            held: "json",
            ...(text.awaitNode ? { awaitNode: text.awaitNode } : {}),
        };
    }
    if (
        name === "JSON.stringify" &&
        args.length >= 1 &&
        args.length <= 3 &&
        args.every((each) => !each.spread) &&
        this.unwrapNativeHeld(this.heldOf(args[0]!.value)) === "json"
    ) {
        const source = this.presentNativeOperand(
            this.operand(args[0]!.value, scope),
            node,
        );
        const indentOp = args[2]
            ? this.operand(args[2].value, scope)
            : undefined;
        const indentCpp = indentOp ? `, ${this.numeric(indentOp, node)}` : "";
        const awaitNode = source.awaitNode ?? indentOp?.awaitNode;
        return {
            cpp: `bbl::ir::json_stringify_native(${source.cpp}${indentCpp})`,
            held: heldOptional("undefined", "string"),
            ...(awaitNode ? { awaitNode } : {}),
        };
    }
    if (
        name === "Array.isArray" &&
        keyed &&
        !keyed.spread &&
        (this.unwrapNativeHeld(this.heldOf(keyed.value)) === "json" ||
            this.readsDocument(keyed.value))
    ) {
        // A member is tested as the document holds it, whatever its type
        // says it is read as.
        const target = this.presentNativeOperand(
            this.unconverted(unview(keyed.value), scope),
            node,
        );
        return {
            cpp: `${asOperand(target, CPP_PRECEDENCE.postfix)}.is_array()`,
            held: "boolean",
            ...(target.awaitNode ? { awaitNode: target.awaitNode } : {}),
        };
    }
    if (
        name === "Object.values" &&
        keyed &&
        !keyed.spread &&
        this.unwrapNativeHeld(this.heldOf(keyed.value)) === "json"
    ) {
        const object = this.presentNativeOperand(
            this.operand(keyed.value, scope),
            node,
        );
        return elementsOf(result) === "json"
            ? {
                  cpp: `${asOperand(object, CPP_PRECEDENCE.postfix)}.own_values()`,
                  held: result,
                  ...(object.awaitNode ? { awaitNode: object.awaitNode } : {}),
              }
            : {
                  cpp: `bbl::ir::json_values_value(${object.cpp})`,
                  held: "value",
                  ...(object.awaitNode ? { awaitNode: object.awaitNode } : {}),
              };
    }
    if (name === "Object.values" && elementsOf(result))
        return this.nativeValues(args, result, scope, node);
    if (name === "Object.keys" && keyed && !keyed.spread) {
        const unwrapped = this.unwrapNativeHeld(this.heldOf(keyed.value));
        if (unwrapped === "json") {
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            return elementsOf(result) === "string"
                ? {
                      cpp: `bbl::ir::json_keys(${object.cpp})`,
                      held: result,
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  }
                : {
                      cpp: `bbl::ir::json_keys_value(${object.cpp})`,
                      held: "value",
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  };
        }
        if (dictionaryOf(unwrapped) !== undefined) {
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            return elementsOf(result) === "string"
                ? {
                      cpp: `bbl::ir::record_keys(${object.cpp})`,
                      held: result,
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  }
                : {
                      cpp: `bbl::ir::record_keys_value(${object.cpp})`,
                      held: "value",
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  };
        }
        const struct = structOf(unwrapped);
        if (struct !== undefined) {
            const ordered = orderedFieldNames(this.nativeStruct(struct));
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            return elementsOf(result) === "string"
                ? {
                      cpp: `(static_cast<void>(${object.cpp}), ${this.heldType(result)}{${ordered.map((key) => `std::string(${stringLiteral(key)})`).join(", ")}})`,
                      held: result,
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  }
                : {
                      cpp: `(static_cast<void>(${object.cpp}), bbl::ir::make_array(${literalValuesCpp(ordered.map((key) => `bbl::ir::Value(std::string(${stringLiteral(key)}))`))}))`,
                      held: "value",
                      ...(object.awaitNode
                          ? { awaitNode: object.awaitNode }
                          : {}),
                  };
        }
        if (
            (unwrapped === "value" ||
                variantOf(unwrapped) ||
                elementsOf(unwrapped)) &&
            elementsOf(result) === "string"
        )
            return {
                cpp: `bbl::ir::key_names(${this.expression(keyed.value, "value", scope)})`,
                held: result,
            };
    }
    if (name === "Object.entries" && keyed && !keyed.spread) {
        const unwrapped = this.unwrapNativeHeld(this.heldOf(keyed.value));
        if (unwrapped === "json") {
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            return {
                cpp: `bbl::ir::json_entries_value(${object.cpp})`,
                held: "value",
                ...(object.awaitNode ? { awaitNode: object.awaitNode } : {}),
            };
        }
        const dictValue = dictionaryOf(unwrapped);
        if (dictValue !== undefined) {
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            return {
                cpp: `bbl::ir::record_entries(${object.cpp}, [&](const ${this.heldType(dictValue)}& entry_value) { return ${this.convert("entry_value", dictValue, "value", node)}; })`,
                held: "value",
                ...(object.awaitNode ? { awaitNode: object.awaitNode } : {}),
            };
        }
        const struct = structOf(unwrapped);
        if (struct !== undefined) {
            const object = this.presentNativeOperand(
                this.operand(keyed.value, scope),
                node,
            );
            const ordered = orderedFieldNames(this.nativeStruct(struct));
            const entries = (obj: string): string[] =>
                ordered.map((key) => {
                    const field = this.nativeField(struct, key, node);
                    const val = this.boxed(
                        { cpp: `${obj}->${field.cpp}`, held: field.held },
                        node,
                    );
                    return `bbl::ir::make_array({bbl::ir::Value(std::string(${stringLiteral(key)})), ${val}})`;
                });
            return {
                cpp: readOften(
                    object.cpp,
                    this.temporary(),
                    (obj) =>
                        `static_cast<void>(bbl::ir::present_object(${obj}, "Cannot convert undefined or null to object")), bbl::ir::make_array(${literalValuesCpp(entries(obj))})`,
                ),
                held: "value",
                ...(object.awaitNode ? { awaitNode: object.awaitNode } : {}),
            };
        }
    }
    if (
        !receiver &&
        name === "Object.assign" &&
        args.length >= 2 &&
        args.every((arg) => !arg.spread)
    ) {
        const dstHeld = this.heldOf(args[0]!.value);
        const dstStruct = structOf(this.unwrapNativeHeld(dstHeld));
        const srcStructs = args
            .slice(1)
            .map((arg) =>
                structOf(this.unwrapNativeHeld(this.heldOf(arg.value))),
            );
        if (
            dstStruct !== undefined &&
            srcStructs.every((s) => s !== undefined)
        ) {
            const { value: ops, awaitNode } = this.trackAwait(() =>
                args.map((arg) => this.operand(arg.value, scope)),
            );
            const unwrapLayers = (
                name: string,
                h: Held,
            ): { guard: string; ref: string; inner: Held } => {
                const checks: string[] = [];
                let expr = name;
                let cur = h;
                while (optionalOf(cur) !== undefined) {
                    checks.push(`${expr}.has_value()`);
                    expr = `(*${expr})`;
                    cur = optionalOf(cur)!.value;
                }
                checks.push(expr);
                return {
                    guard: checks.join(" && "),
                    ref: expr,
                    inner: cur,
                };
            };
            const dstName = this.temporary();
            const srcNames = ops.slice(1).map(() => this.temporary());
            const dst = unwrapLayers(dstName, ops[0]!.held);
            const own = this.copiedInto(dstStruct);
            const bodyStmts: string[] = [
                `if (!(${dst.guard})) bbl::ir::throw_value(bbl::ir::make_error("TypeError", "Cannot convert undefined or null to object"));`,
            ];
            for (let i = 0; i < srcStructs.length; i++) {
                const srcStruct = srcStructs[i]!;
                const src = unwrapLayers(srcNames[i]!, ops[i + 1]!.held);
                const { fields, keyed } = this.nativeStruct(srcStruct);
                const copied = new Map(
                    fields
                        .filter((each) => !each.neverSet && own.has(each.name))
                        .map((each) => [each.name, each]),
                );
                const copies = ownKeyOrder([...copied.keys()]).map((key) => {
                    const target = this.nativeField(dstStruct, key, node);
                    const read = this.nativeField(srcStruct, key, node);
                    const set = copied.get(key)!.unset
                        ? this.setField(srcStruct, src.ref, key, node)
                        : undefined;
                    const { cpp, held } = set ?? {
                        cpp: `${src.ref}->${read.cpp}`,
                        held: read.held,
                    };
                    const copy = `${dst.ref}->${target.cpp} = ${this.convert(cpp, held, target.held, node)};${!keyed && this.addsKey(dstStruct, key) ? ` ${addKeyCpp(dst.ref, key)}` : ""}`;
                    return set ? `if (${set.test}) { ${copy} }` : copy;
                });
                if (keyed && this.nativeStruct(dstStruct).keyed)
                    copies.unshift(
                        this.keysCopy(
                            { struct: dstStruct, ref: dst.ref },
                            { struct: srcStruct, ref: src.ref },
                        ),
                    );
                bodyStmts.push(`if (${src.guard}) { ${copies.join(" ")} }`);
            }
            bodyStmts.push(`return ${dst.ref};`);
            const returnType = this.heldType(dst.inner);
            let cpp: string;
            if (awaitNode === undefined) {
                const initStmts = [
                    `auto ${dstName} = ${ops[0]!.cpp};`,
                    ...ops
                        .slice(1)
                        .map(
                            (op, i) => `const auto ${srcNames[i]} = ${op.cpp};`,
                        ),
                    ...bodyStmts,
                ];
                cpp = this.immediate(
                    returnType,
                    initStmts.join(" "),
                    undefined,
                );
            } else {
                // Evaluate arguments in the enclosing coroutine in strict
                // left-to-right order via braced std::tuple initialization.
                const tupName = this.temporary();
                const tupTypes = ops
                    .map((op) => this.heldType(op.held))
                    .join(", ");
                const bindStmts = [
                    `auto& ${dstName} = std::get<0>(${tupName});`,
                    ...srcNames.map(
                        (n, i) =>
                            `const auto& ${n} = std::get<${i + 1}>(${tupName});`,
                    ),
                    ...bodyStmts,
                ];
                cpp = `[&](std::tuple<${tupTypes}> ${tupName}) -> ${returnType} { ${bindStmts.join(" ")} }({${ops.map((op) => op.cpp).join(", ")}})`;
            }
            return {
                cpp,
                held: dst.inner,
                ...(awaitNode ? { awaitNode } : {}),
            };
        }
    }
    if (!receiver && name === "Set" && membersOf(result) !== undefined)
        return this.nativeSetConstruction(args, result, scope, node);
    if (
        !receiver &&
        name === "Map" &&
        entriesOf(result) !== undefined &&
        !entriesOf(result)!.weak &&
        args.length === 1 &&
        !args[0]!.spread
    ) {
        const pairs = mapEntryPairs(args[0]!.value);
        if (pairs) return this.nativeMapFromEntries(pairs, result, scope, node);
    }
    if (
        !receiver &&
        name === "Array.from" &&
        elementsOf(result) !== undefined &&
        args.length >= 1 &&
        args.length <= 2 &&
        !args[0]!.spread &&
        !isLengthOnlyObject(args[0]!.value)
    )
        return this.nativeArrayFromIterable(args, result, scope, site);
    if (
        !receiver &&
        name === "Object.freeze" &&
        args.length === 1 &&
        !args[0]!.spread
    ) {
        const argHeld = this.unwrapNativeHeld(this.heldOf(args[0]!.value));
        if (
            structOf(argHeld) !== undefined ||
            elementsOf(argHeld) !== undefined ||
            dictionaryOf(argHeld) !== undefined
        ) {
            const given = this.operand(args[0]!.value, scope);
            const struct = structOf(argHeld);
            if (struct === undefined || !this.nativeStruct(struct).frozen)
                return given;
            const object = this.temporary();
            const reference = optionalOf(given.held) ? `(*${object})` : object;
            return {
                held: given.held,
                cpp: `[&]() { const auto ${object} = ${given.cpp}; if (${reference === object ? "" : `${object}.has_value() && `}${reference}) ${reference}->frozen_ = true; return ${object}; }()`,
            };
        }
    }
    if (!receiver && containerOf(result)) {
        const sourceIsNumber =
            args.length === 1 &&
            args[0] !== undefined &&
            !args[0].spread &&
            isStaticNumberType(args[0].value.type);
        speller = nativeArrayConstruction(
            name,
            result,
            this.heldType(result),
            sourceIsNumber,
            filledWhole(site.node),
        );
        if (!speller)
            return refuse(
                node,
                `${name} as a native array is not spelled yet.`,
            );
    }
    // A native DataView: of a typed array's buffer, or of an ArrayBuffer.
    if (!receiver && result === "dataview")
        return this.nativeDataView(args, scope, node);
    // A native typed array viewing a native typed array's buffer.
    const viewedTyped =
        !receiver &&
        typedOf(result) !== undefined &&
        typedArrayClassElementCpp(name) !== undefined &&
        args.length <= 3 &&
        args.every((argument) => !argument.spread)
            ? this.nativeBufferOwner(args[0])
            : undefined;
    if (viewedTyped)
        return this.nativeTypedView(
            viewedTyped,
            args.slice(1),
            result,
            scope,
            node,
        );
    // A dynamic typed array of a native array's or typed array's elements.
    const [source] = args;
    const dynamicTyped =
        !receiver &&
        result === "value" &&
        args.length === 1 &&
        source &&
        !source.spread &&
        (elementsOf(this.unwrapNativeHeld(this.heldOf(source.value))) !==
            undefined ||
            typedOf(this.unwrapNativeHeld(this.heldOf(source.value))) !==
                undefined)
            ? dynamicTypedConstruction(name)
            : undefined;
    if (dynamicTyped) speller = dynamicTyped;
    // A dynamic array's map calls its callback as a native one's does.
    if (
        receiver &&
        (elementsOf(receiver.held) ||
            (name === "Array.prototype.map" && elementsOf(result)))
    ) {
        speller = NATIVE_ARRAY_INTRINSICS.get(name);
        if (!speller)
            return refuse(
                node,
                `${name} of a native array is not spelled yet.`,
            );
    }
    if (PROPERTY_READING_INTRINSICS.has(name))
        for (const argument of args)
            this.dynamicReceiver(
                argument.value,
                `A call of '${name}'`,
                argument.value.node,
            );
    if (!speller)
        return refuse(
            node,
            `The library operation ${name} is not spelled yet.`,
        );
    // A native array or set operation calls its callback directly, and
    // `Array.from({ length }, f)` takes the length alone.
    if (receiver && typedOf(receiver.held)) {
        // Another method runs on a value sharing its elements.
        speller =
            NATIVE_TYPED_INTRINSICS.get(typedArrayMethod(name)?.method ?? "") ??
            speller;
    }
    if (receiver && entriesOf(receiver.held)) {
        speller = NATIVE_MAP_INTRINSICS.get(name);
        if (!speller)
            return refuse(node, `${name} of a native map is not spelled yet.`);
    }
    if (receiver && membersOf(receiver.held)) {
        speller = NATIVE_SET_INTRINSICS.get(name);
        if (!speller)
            return refuse(node, `${name} of a native set is not spelled yet.`);
    }
    const native =
        elementsOf(result) !== undefined ||
        (receiver !== undefined &&
            (elementsOf(receiver.held) !== undefined ||
                membersOf(receiver.held) !== undefined ||
                entriesOf(receiver.held) !== undefined));
    const directDynamicArray =
        !native &&
        receiver !== undefined &&
        receiver.held === "value" &&
        site.kind === "call" &&
        dynamicArrayCallback(site) !== undefined;
    const callback =
        (native || directDynamicArray) && site.kind === "call"
            ? directCallback(site)
            : undefined;
    const array =
        site.kind === "call" && "receiver" in site.callee
            ? site.callee.receiver
            : undefined;
    const operands = args.map((argument, index): Operand => {
        const read = unview(argument.value);
        if (callback && read.kind === "closure" && read.function === callback) {
            const role =
                ELEMENT_CALLBACK_ROLES.get(name) ??
                refuse(node, `The callback of ${name} is not spelled yet.`);
            const reduceAcc =
                role.returns !== "accumulator"
                    ? undefined
                    : directDynamicArray
                      ? "value"
                      : result !== "void"
                        ? result
                        : args[1]
                          ? this.heldOf(args[1].value)
                          : "value";
            const returned = held(this.resultRepresentation(callback));
            // The list a `flatMap` callback returns, which the result
            // takes the elements of.
            const chunk =
                elementsOf(returned) === undefined ? result : returned;
            const elementHeld = receiver
                ? (elementsOf(receiver.held) ??
                  membersOf(receiver.held) ??
                  entriesOf(receiver.held)?.value ??
                  "value")
                : undefined;
            return {
                cpp: this.directLambda(
                    callback,
                    elementHeld,
                    role.returns === "accumulator"
                        ? reduceAcc!
                        : role.returns === "list"
                          ? directDynamicArray
                              ? "value"
                              : chunk
                          : role.returns === "element"
                            ? directDynamicArray
                                ? "value"
                                : (elementsOf(result) ?? "value")
                            : role.returns,
                    scope,
                    argument.value.node,
                    role.second === "element"
                        ? elementHeld
                        : role.second === "key"
                          ? entriesOf(receiver!.held)!.key
                          : undefined,
                    reduceAcc,
                    role.second === undefined &&
                        receiver !== undefined &&
                        elementsOf(receiver.held) !== undefined &&
                        !(
                            array !== undefined &&
                            this.storage.dense(array) &&
                            !this.storage.shortens(callback)
                        ),
                ),
                held:
                    role.returns === "list" && !directDynamicArray
                        ? chunk
                        : "value",
                node: argument.value.node,
                // A lambda: it reads what it captures where it is called.
                effects: false,
                constant: true,
            };
        }
        if (callback && !receiver && index === 0 && read.kind === "object")
            return this.operand(read.fields[0]!, scope);
        const whole = this.operand(argument.value, scope);
        const spelled = argument.skipsHoles
            ? this.withoutHoles(whole, node)
            : whole;
        if (dynamicTyped && index === 0)
            return this.presentNativeOperand(spelled, argument.value.node);
        // A native array spread into a native array's push or splice, or
        // into Math.min or Math.max, as it is.
        if (
            argument.spread &&
            elementsOf(this.unwrapNativeHeld(spelled.held)) &&
            ((receiver && elementsOf(receiver.held)) ||
                NATIVE_SPREAD_INTRINSICS.has(name))
        )
            return this.presentNativeOperand(spelled, argument.value.node);
        return argument.spread
            ? {
                  ...spelled,
                  cpp: this.spreadSnapshot(this.boxed(spelled, node)),
                  held: "value",
                  effects: true,
              }
            : spelled;
    });
    const spelling = this.intrinsicSpelling(node, scope, site);
    const intrinsic = (
        operand: Operand,
        cpp: string,
        argument: IrArgument | undefined,
    ): IntrinsicOperand => {
        const closure = argument && unview(argument.value);
        // Lazily resolve callback/event metadata: only listener and timer
        // intrinsics inspect these, avoiding program scans on array/map ops.
        let resolvedChoices: readonly IrFunction[] | undefined | null = null;
        const getChoices = (): readonly IrFunction[] | undefined => {
            if (resolvedChoices === null) {
                resolvedChoices =
                    argument && callbackFunctions(argument.value, this.program);
            }
            return resolvedChoices;
        };
        const getCalled = (): IrFunction | undefined => {
            const choices = getChoices();
            return choices?.length === 1 ? choices[0] : undefined;
        };
        let resolvedEventUse: EventParameterUse | undefined | null = null;
        const getEventUse = (): EventParameterUse | undefined => {
            if (resolvedEventUse === null) {
                const choices = getChoices();
                resolvedEventUse =
                    choices && eventUseOfAny(choices, this.program);
            }
            return resolvedEventUse;
        };

        const known = argument
            ? generationValue(argument.value)
            : UNKNOWN_AT_GENERATION;
        const { program, storage } = this;
        return {
            cpp,
            held: operand.held,
            ...(operand.awaitNode ? { awaitNode: operand.awaitNode } : {}),
            ...(operand.element && cpp === operand.cpp
                ? { element: operand.element }
                : {}),
            spread: argument?.spread ?? false,
            constant: argument ? constantOf(argument.value) : undefined,
            ...(known !== UNKNOWN_AT_GENERATION &&
            typeof known === "object" &&
            known !== null
                ? { known }
                : {}),
            ...(closure?.kind === "closure"
                ? { closureParameters: closure.function.parameters.length }
                : {}),
            ...(this.isNativeCallable(operand.held)
                ? {
                      nativeCallback: (spec: NativeCallbackSpec) =>
                          this.nativeCallbackOf(
                              {
                                  cpp,
                                  held: operand.held,
                                  value: argument?.value,
                              },
                              spec,
                              operand.node,
                          ),
                  }
                : {}),
            get functionParameters(): number | undefined {
                const called = getCalled();
                if (called) return called.parameters.length;
                const choices = getChoices();
                // Of functions the run selects among, known only
                // where none takes a parameter.
                const none = choices
                    ? choices.every((each) => each.parameters.length === 0)
                    : argument !== undefined &&
                      storage.parametersOf(argument.value) === 0;
                return none ? 0 : undefined;
            },
            get stringifiesNothing(): boolean {
                return (
                    argument !== undefined &&
                    storage.stringifiesNothing(argument.value)
                );
            },
            get hiddenEvent(): "tested boolean" | "other" | undefined {
                const signatures = argument
                    ? presentMembers(argument.value.type).flatMap((each) =>
                          each.getCallSignatures(),
                      )
                    : [];
                if (
                    signatures.length === 0 ||
                    signatures.some((each) => each.parameters.length > 0)
                )
                    return undefined;
                const taking = storage.functionsTaking(argument!.value);
                if (taking.length === 0) return undefined;
                return taking.every(
                    (fn) =>
                        presentMembers(fn.parameters[0]!.local.type).every(
                            (each) => each.flags & ts.TypeFlags.BooleanLike,
                        ) && onlyTestsParameter(fn, program),
                )
                    ? "tested boolean"
                    : "other";
            },
            get eventUse(): EventParameterUse | undefined {
                return getEventUse();
            },
            ...(argument
                ? {
                      possible: () =>
                          this.possibleArgumentValues(argument.value),
                  }
                : {}),
        };
    };
    return this.sequenced(
        receiver ? [receiver, ...operands] : operands,
        (values) => {
            const offset = receiver ? 1 : 0;
            // A lookup that runs no program code reads a receiver read in
            // place, its arguments writing nothing.
            const borrowed =
                receiver?.borrowed !== undefined &&
                values[0] === receiver.cpp &&
                BORROWING_LOOKUPS.has(name) &&
                operands.every((operand) => !operand.effects)
                    ? { borrowed: receiver.borrowed }
                    : {};
            return speller(
                {
                    name,
                    result,
                    construct: ts.isNewExpression(node),
                    receiver: receiver
                        ? {
                              ...intrinsic(receiver, values[0]!, undefined),
                              ...borrowed,
                          }
                        : undefined,
                    arguments: operands.map((operand, index) =>
                        intrinsic(
                            operand,
                            values[index + offset]!,
                            args[index],
                        ),
                    ),
                },
                spelling,
            );
        },
    );
}

/** `new C(...)`: the arguments, then an instance of C, then C's constructor over it. */
export function construction(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "new" },
    scope: Scope,
): Spelled {
    const node = expression.node;
    const cls = expression.class;
    // Spread arguments construct through the class's dynamic construction,
    // unless every spread is a native tuple into a native class constructor.
    const native = this.nativeClass(cls);
    if (
        expression.arguments.some((argument) => argument.spread) &&
        !(
            native !== undefined &&
            this.canExpandTupleSpreads(
                this.constructorParameters(cls),
                expression.arguments,
            )
        )
    ) {
        const { operands, array } = this.dynamicCallArguments(
            expression.arguments,
            scope,
            node,
        );
        return {
            cpp: `${this.constructorNames.get(cls)!}_new(${array(operands.map((operand) => operand.cpp))})`,
            held: "value",
        };
    }
    const { operands, spell, bindOnce } = this.callArguments(
        this.constructorParameters(cls),
        expression.arguments,
        scope,
        node,
    );
    // A native class's instance is its struct, made empty for its
    // constructor to fill.
    const kind: Held = native === undefined ? "value" : heldStruct(native);
    const instance =
        native === undefined
            ? `bbl::ir::make_instance(${this.classNames.get(cls)!})`
            : `bbl::js::make_ref<native_${native}>()`;
    const construct = this.constructorNames.get(cls)!;
    const captured = cls.construct
        ? this.environment(cls.construct, scope, node)
        : [];
    return this.sequenced(
        operands,
        (values) => {
            const given = spell(values);
            if (captured.length === 0)
                return {
                    cpp: `bbl::ir::constructed(${[instance, construct, ...given].join(", ")})`,
                    held: kind,
                };
            const object = this.temporary();
            return {
                cpp: this.immediate(
                    this.heldType(kind),
                    {
                        run: `auto ${object} = ${instance}; ${construct}(${[...captured, object, ...given].join(", ")});`,
                        value: object,
                        made: true,
                    },
                    operands.find(
                        (operand, index) =>
                            operand.awaitNode && operand.cpp === values[index],
                    )?.awaitNode,
                ),
                held: kind,
            };
        },
        bindOnce,
    );
}
