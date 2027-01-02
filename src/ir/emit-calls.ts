/**
 * The C++ of calls: of functions, methods, function values and classes'
 * private members, and the optional chain.
 */
import { site as irSite } from "./site.js";
import ts from "typescript";
import { undefinedOnly } from "../compiler/type-facts.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    IR_ERROR_CLASSES,
    IR_INTRINSICS,
    optionalOf,
    structuralListenerName,
    closureOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    functionRefOf,
    heldEquals,
    heldHandle,
    heldPromise,
    indexedElements,
    membersOf,
    structOf,
    typedOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrArgument,
    IrCallee,
    IrClosedMethodTarget,
    IrExpression,
    IrFunction,
    IrPrivateName,
} from "./model.js";
import { classMethod, getterProperty } from "./model.js";
import { refuse, refuseEngine } from "./refusal.js";
import { engineCallName, unview } from "./engine.js";
import { type EngineOperand } from "./emit-engine.js";
import { HELD_VIEW_DEFINITION } from "./synthetic-intrinsics.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import {
    constantIndex,
    nativeMapMethod,
    nativeWeakMapMethod,
    localClosure,
    presentEngineHandleKind,
} from "./storage.js";
import { constantOf } from "./constant-folding.js";
import { mayReadAbsent } from "./effects.js";
import {
    inPlaceCpp,
    namesStorage,
    renamed,
    type InPlace,
} from "../cpp-in-place.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    held,
    siteLiteral,
    isNeverSet,
    nativeHeld,
    alwaysPresent,
    asOperand,
    type Spelled,
    rebound,
    type Operand,
    type Scope,
    UNDEFINED_VALUE_CPP,
} from "./emit-spelled.js";

/** Whether a link of an optional chain, or one before it, is `?.`: where the chain may stop. */
function chainStops(link: IrExpression): boolean {
    switch (link.kind) {
        case "view":
            return chainStops(link.value);
        case "property":
        case "element":
        case "private":
            return link.optional || chainStops(link.object);
        case "call":
            return (
                link.optional ||
                ((link.callee.kind === "method" ||
                    link.callee.kind === "private" ||
                    link.callee.kind === "keyed-method" ||
                    link.callee.kind === "intrinsic") &&
                    (link.callee.optional ||
                        (link.callee.receiver !== undefined &&
                            chainStops(link.callee.receiver))))
            );
        default:
            return false;
    }
}

/** A call dispatched over the targets its callee may be. */
interface Dispatch {
    readonly args: readonly IrArgument[];
    /** The arguments as the site holds them, and their C++ where a target is called. */
    readonly operands: readonly Operand[];
    readonly values: readonly string[];
    /** What the site gives, which each branch returns. */
    readonly result: Held;
    /** Whether its targets give their settled results (their `_async` bodies). */
    readonly settled: boolean;
    readonly node: ts.Node;
}

/** The longest argument a speculative call of a function value spells in each target's branch and in its fallback; a longer one is evaluated once (`speculativeValueCall`). */
const SPECULATIVE_ARGUMENT_CHARACTERS = 96;

/** Whether a function the field a method call names holds reads the object as its `this`. */
export function readsReceiver(
    this: ProgramEmitter,
    call: IrExpression,
): boolean {
    return this.storage
        .fieldFunctions(call)
        .some((fn) => this.withSelf.has(fn) && !this.lexicalThis(fn));
}

/** The `this` a dynamic call of a method of `receiver` passes: none where a native object's reads none. */
export function methodReceiver(
    this: ProgramEmitter,
    call: IrExpression,
    receiver: Operand,
    node: ts.Node,
): string {
    return nativeHeld(this.unwrapNativeHeld(receiver.held)) &&
        !this.readsReceiver(call)
        ? UNDEFINED_VALUE_CPP
        : this.boxed(receiver, node);
}

/** A call of `fn`, the native closure the field `name` of `receiver` holds, which reads `this`. */
export function literalMethodCall(
    this: ProgramEmitter,
    fn: IrFunction,
    receiver: Operand,
    name: string,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): Spelled {
    const { operands, spell, bindOnce } = this.callArguments(
        fn.parameters,
        args,
        scope,
        node,
    );
    return this.sequenced(
        [receiver, ...operands],
        ([object, ...values]) => {
            const method = this.propertyRead(
                rebound(receiver, object!),
                name,
                node,
            );
            const cells = (closure: string): string[] =>
                this.closureEnvArgs(fn, closure, ".");
            const result = held(this.resultRepresentation(fn));
            const call = (cells: readonly string[]): string =>
                `${this.functionNames.get(fn)!}(${[
                    ...cells,
                    this.convert(
                        object!,
                        receiver.held,
                        this.selfHeld(fn),
                        node,
                    ),
                    ...spell(values),
                ].join(", ")})`;
            if (!optionalOf(method.held))
                // The object, held here, always holds this closure.
                return { cpp: call(cells(method.cpp)), held: result };
            const closure = this.temporary();
            const captured = cells(closure);
            const present = `bbl::ir::present_optional(${method.cpp}, ${siteLiteral(node)})`;
            return {
                cpp:
                    captured.length > 0
                        ? `[&](const auto ${closure}) -> ${this.heldType(result)} { return ${call(captured)}; }(${present})`
                        : `(static_cast<void>(${present}), ${call([])})`,
                held: result,
            };
        },
        new Set([0, ...(this.shiftBindOnce(bindOnce, 1) ?? [])]),
    );
}

/**
 * A call. `stack`: a call of `StackStructs.calls`, of its function's
 * body that returns its native struct by value (`Spelled.stack`).
 */
export function call(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "call" },
    scope: Scope,
    awaited = false,
    stack = false,
): Spelled {
    const node = expression.node;
    const callee = expression.callee;
    if (
        expression.optional ||
        ((callee.kind === "method" ||
            callee.kind === "intrinsic" ||
            callee.kind === "keyed-method" ||
            callee.kind === "private") &&
            callee.optional)
    )
        return refuse(
            node,
            "An optional link outside its optional chain is not spelled.",
        );
    switch (callee.kind) {
        case "function": {
            const fn = callee.function;
            if (fn.owner && !callee.receiver)
                return refuse(
                    node,
                    "A method called by name is not spelled yet.",
                );
            // A function's own `this` is its caller's receiver: the class a
            // static method is called on, else undefined.
            const { value: receiver, awaitNode: receiverAwait } =
                this.trackAwait(() =>
                    this.withSelf.has(fn) && !this.lexicalThis(fn)
                        ? [
                              callee.receiver
                                  ? this.expression(
                                        callee.receiver,
                                        "value",
                                        scope,
                                    )
                                  : UNDEFINED_VALUE_CPP,
                          ]
                        : [],
                );
            const environment = this.environment(fn, scope, node);
            // A call of an async function whose promise stays native
            // (`IrStorage.settled`) calls its coroutine directly: either
            // awaited in place, or held as a native `bbl::js::Promise<T>`.
            const settledFn = this.storage.settled(fn) !== undefined;
            const name = stack
                ? this.stackResultName(fn)
                : awaited || settledFn
                  ? `${this.functionNames.get(fn)!}_async`
                  : this.functionNames.get(fn)!;
            const result = awaited
                ? this.settledHeld(fn)
                : settledFn
                  ? heldPromise(this.settledHeld(fn))
                  : held(this.resultRepresentation(fn));
            // What the call's C++ is of `result`: its promise, or the struct itself.
            const form = awaited
                ? { promise: true as const }
                : stack
                  ? { stack: true as const }
                  : {};
            // Spread arguments of non-tuple values bind through a dynamic array;
            // native tuple spreads expand directly into the function's parameters.
            if (
                expression.arguments.some((argument) => argument.spread) &&
                !this.canExpandTupleSpreads(fn.parameters, expression.arguments)
            ) {
                const { operands, array } = this.dynamicCallArguments(
                    expression.arguments,
                    scope,
                    node,
                );
                const values = this.temporary();
                const invoke = `${name}(${[
                    ...environment,
                    ...receiver,
                    ...this.dynamicArguments(fn.parameters, values),
                ].join(", ")})`;
                return {
                    cpp: this.immediate(
                        this.spelledType({
                            cpp: invoke,
                            held: result,
                            ...form,
                        }),
                        {
                            run: `const auto ${values} = ${array(operands.map((operand) => operand.cpp))};`,
                            value: invoke,
                        },
                        receiverAwait ??
                            operands.find((operand) => operand.awaitNode)
                                ?.awaitNode,
                    ),
                    held: result,
                    ...form,
                };
            }
            const { operands, spell, bindOnce } = this.callArguments(
                fn.parameters,
                expression.arguments,
                scope,
                node,
            );
            return this.sequenced(
                operands,
                (values) => ({
                    cpp: `${name}(${[...environment, ...receiver, ...spell(values)].join(", ")})`,
                    held: result,
                    ...form,
                }),
                bindOnce,
            );
        }
        case "super": {
            if (!scope.self)
                return refuse(node, "super() outside a constructor.");
            const { operands, spell, bindOnce } = this.callArguments(
                this.constructorParameters(callee.class),
                expression.arguments,
                scope,
                node,
            );
            return this.sequenced(
                operands,
                (values) => ({
                    cpp: `${this.constructorNames.get(callee.class)!}(${[...(callee.class.construct ? this.environment(callee.class.construct, scope, node) : []), "self", ...spell(values)].join(", ")})`,
                    held: "void",
                }),
                bindOnce,
            );
        }
        case "super-method":
            return this.superMethodCall(
                callee,
                expression.arguments,
                scope,
                node,
            );
        case "super-library": {
            if (!scope.self)
                return refuse(node, "super() outside a constructor.");
            if (!IR_ERROR_CLASSES.has(callee.name))
                return refuse(
                    node,
                    `super() of the library's ${callee.name} is not spelled yet.`,
                );
            if (expression.arguments.some((argument) => argument.spread))
                return refuse(
                    node,
                    "A spread argument of super() of a library error is not spelled.",
                );
            const { operands } = this.dynamicCallArguments(
                expression.arguments,
                scope,
                node,
            );
            const given = operands.map(({ cpp }) => cpp);
            return {
                cpp: `bbl::ir::construct_error(${["self", ...(given.length > 0 ? given : [UNDEFINED_VALUE_CPP])].join(", ")})`,
                held: "void",
            };
        }
        case "private":
            return this.privateMethodCall(
                this.operand(callee.receiver, scope),
                callee.name,
                expression.arguments,
                scope,
                node,
            );
        case "keyed-method":
            return this.keyedCall(
                this.operand(callee.receiver, scope),
                callee.key,
                expression.arguments,
                scope,
                node,
            );
        case "method": {
            const beforeRender = this.sceneBeforeRenderCall(
                callee.receiver,
                callee.name,
                expression.arguments,
                scope,
            );
            if (beforeRender) return beforeRender;
            const upload = this.deviceQueueWrite(expression, scope);
            if (upload) return upload;
            // An engine object's method yielding a value (a GPU
            // texture's view, a device's sampler).
            const engineValue =
                this.engineTypeOf(callee.receiver) &&
                this.engine(node, scope).valueMethod(
                    this.engineOperand(callee.receiver, scope),
                    callee.name,
                    expression.arguments.map((argument) =>
                        argument.spread
                            ? refuseEngine(
                                  argument.value.node,
                                  "A spread argument of an engine object's method is not spelled.",
                              )
                            : this.engineOperand(argument.value, scope),
                    ),
                    node,
                );
            if (engineValue)
                return this.engineResult(
                    engineValue,
                    this.heldOf(expression),
                    node,
                );
            // An engine object's method of no result, read as a value
            // (an arrow's body): its statement, then undefined.
            const statement = this.engineMethodCall(expression, scope);
            if (statement !== undefined)
                return {
                    cpp: inPlaceCpp({
                        type: "bbl::ir::Value",
                        body: {
                            run: statement,
                            value: UNDEFINED_VALUE_CPP,
                            nothing: true,
                        },
                    }),
                    held: "value",
                };
            // A method of the library class every value of the
            // receiver is constructed by (`libraryClass`): that class's.
            const library = this.storage.libraryClass(callee.receiver);
            const method = library && `${library}.prototype.${callee.name}`;
            if (method && IR_INTRINSICS.has(method))
                return this.intrinsicCall(
                    method,
                    this.receiverOperand(callee.receiver, scope),
                    expression.arguments,
                    scope,
                    expression,
                );
            const listener = structuralListenerName(
                expression,
                this.engineProgram?.facts,
            );
            if (listener) {
                return this.intrinsicCall(
                    listener,
                    this.receiverOperand(callee.receiver, scope),
                    expression.arguments,
                    scope,
                    expression,
                );
            }
            this.dynamicReceiver(callee.receiver, "A method call", node);
            return this.methodCall(
                this.operand(callee.receiver, scope),
                callee.receiver,
                callee.name,
                expression.arguments,
                scope,
                expression,
            );
        }
        case "value": {
            // A local the function declares holding a closure it never
            // replaces: that closure's definition, called directly.
            const closure = localClosure(callee.value, scope.function);
            if (closure)
                return this.call(
                    {
                        ...expression,
                        callee: { kind: "function", function: closure },
                    },
                    scope,
                );
            return this.valueCall(
                this.operand(callee.value, scope),
                expression.arguments,
                scope,
                node,
                expression,
            );
        }
        case "intrinsic": {
            const engineName = engineCallName(expression);
            if (engineName !== undefined)
                return this.engineCall(engineName, expression, scope);
            const timer = this.engineTimer(
                callee.name,
                expression.arguments,
                scope,
                expression,
            );
            if (timer) return timer;
            const beforeRender =
                callee.receiver && callee.name.startsWith("Array.prototype.")
                    ? this.sceneBeforeRenderCall(
                          callee.receiver,
                          callee.name.slice("Array.prototype.".length),
                          expression.arguments,
                          scope,
                      )
                    : undefined;
            if (beforeRender) return beforeRender;
            const assigned = this.engineObjectAssign(expression, scope);
            if (assigned) return assigned;
            const upload = this.deviceQueueWrite(expression, scope);
            if (upload) return upload;
            // The engine's erased surface canvas is no operand: its
            // methods' rows spell it over the engine.
            return this.intrinsicCall(
                this.engineProgram?.heldViewDefinitions?.has(expression)
                    ? HELD_VIEW_DEFINITION
                    : callee.name,
                !callee.receiver || this.erasedSurfaceCanvas(callee.receiver)
                    ? undefined
                    : callee.name.startsWith(OBJECT_METHODS)
                      ? {
                            ...checkedReceiver(
                                this,
                                this.receiverOperand(callee.receiver, scope),
                                callee.name.slice(OBJECT_METHODS.length),
                                node,
                            ),
                            effects: true,
                        }
                      : this.receiverOperand(
                            callee.receiver,
                            scope,
                            callee.name,
                        ),
                expression.arguments,
                scope,
                expression,
            );
        }
    }
}

/** The library methods every object has, by the prefix of their names. */
const OBJECT_METHODS = "Object.prototype.";

/** `receiver` as the object a call of its `name` reads the method of: a null or an undefined one throws there. */
function checkedReceiver(
    emitter: ProgramEmitter,
    receiver: Operand,
    name: string,
    node: ts.Node,
): Operand {
    return {
        ...receiver,
        cpp: `bbl::ir::checked_receiver(${emitter.boxed(receiver, node)}, ${stringLiteral(name)})`,
        held: "value",
    };
}

/**
 * `receiver.name(...)` through the receiver's shape and the site's
 * method cache; `receiverExpression` is the receiver's IR, which tells
 * an array's or a string's library member (the frontend's intrinsic)
 * from its element.
 */
export function methodCall(
    this: ProgramEmitter,
    receiver: Operand,
    receiverExpression: IrExpression,
    name: string,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
): Spelled {
    const node = site.node;
    receiver = this.presentNativeOperand(receiver, node);
    // A native map's method, named where the checker gives its receiver
    // no Map type (`let m: Map<K, V> | null = null` filled elsewhere):
    // the map's operation, as storage holds it.
    const mapEntries = entriesOf(receiver.held);
    if (
        mapEntries &&
        (mapEntries.weak ? nativeWeakMapMethod(name) : nativeMapMethod(name))
    )
        return this.intrinsicCall(
            `${mapEntries.weak ? "WeakMap" : "Map"}.prototype.${name}`,
            receiver,
            args,
            scope,
            site,
        );
    // A native class's method, called directly on its struct.
    const struct = structOf(receiver.held);
    if (struct !== undefined) {
        const method = this.structClass(struct)?.methods.get(name);
        // A field holding functions that read no `this`: called as a value.
        if (!method) {
            const field = this.propertyRead(receiver, name, node);
            const unwrappedField = this.unwrapNativeHeld(field.held);
            const closure = closureOf(unwrappedField);
            if (
                closure !== undefined &&
                this.withSelf.has(this.closureFunction(closure))
            )
                return this.literalMethodCall(
                    this.closureFunction(closure),
                    receiver,
                    name,
                    args,
                    scope,
                    node,
                );
            if (
                closure !== undefined ||
                functionRefOf(unwrappedField) !== undefined
            ) {
                const writes = receiver.effects && !receiver.onlyThrows;
                const effects =
                    receiver.effects ||
                    field.throws === true ||
                    mayReadAbsent(receiverExpression, true);
                return this.valueCall(
                    {
                        ...field,
                        node,
                        effects,
                        onlyThrows: effects && !writes,
                        constant: !effects && this.unchanging.has(field.cpp),
                    },
                    args,
                    scope,
                    node,
                );
            }
            const closed =
                field.held === "value" &&
                this.targetedMethodCall(receiver, name, args, scope, site);
            if (closed) return closed;
            const { operands, array } = this.dynamicCallArguments(
                args,
                scope,
                node,
            );
            if (!this.readsReceiver(site))
                return this.sequenced(operands, (values) => ({
                    cpp: `bbl::ir::call(${this.boxed(field, node)}, ${UNDEFINED_VALUE_CPP}, ${array(values)})`,
                    held: "value",
                }));
            return this.sequenced(
                [receiver, ...operands],
                ([object, ...values]) => {
                    const called = rebound(receiver, object!);
                    return {
                        cpp: `bbl::ir::call(${this.boxed(this.propertyRead(called, name, node), node)}, ${this.boxed(called, node)}, ${array(values)})`,
                        held: "value",
                    };
                },
                new Set([0]),
            );
        }
        if (this.cellCaptures(method).length > 0)
            return refuse(
                node,
                "A method capturing a local is not spelled yet.",
            );
        const { operands, spell, bindOnce } = this.callArguments(
            method.parameters,
            args,
            scope,
            node,
        );
        const shifted = this.shiftBindOnce(bindOnce, 1);
        const settledMethod = this.storage.settled(method) !== undefined;
        return this.sequenced(
            [receiver, ...operands],
            ([object, ...values]) => ({
                cpp: `${this.functionNames.get(method)!}${settledMethod ? "_async" : ""}(${[this.receiverArgument(receiver, object), ...spell(values)].join(", ")})`,
                held: settledMethod
                    ? heldPromise(this.settledHeld(method))
                    : held(this.resultRepresentation(method)),
            }),
            shifted,
        );
    }
    // A dynamic object defines the property a literal's getter is of.
    const getter = getterProperty(name);
    if (getter !== undefined) return this.propertyRead(receiver, getter, node);
    const receiverKind = this.storage.representation(receiverExpression).kind;
    if (
        (receiverKind === "array" || receiverKind === "string") &&
        !/^(?:0|[1-9]\d*)$/.test(name)
    )
        return refuse(
            node,
            `The library method ${receiverKind === "array" ? "Array" : "String"}.prototype.${name} is not spelled yet.`,
        );
    const closedTargets = this.storage.closedMethodTargets(site);
    if (closedTargets) {
        const closed = this.closedMethodCall(
            receiver,
            name,
            args,
            closedTargets,
            scope,
            site,
        );
        if (closed) return closed;
    }
    const { operands, array } = this.dynamicCallArguments(args, scope, node);
    // Arguments that run code may replace the method: it is read first, through MethodCache.
    if (operands.some((operand) => operand.effects)) {
        const speculative = this.speculativeReadFirstCall(
            receiver,
            name,
            args,
            scope,
            site,
        );
        if (speculative) return speculative;
        const cache = this.cache("MethodCache");
        return this.callReadFirst(
            this.boxed(receiver, node),
            (object) =>
                `bbl::ir::resolve_method(${object}, ${stringLiteral(name)}, ${cache})`,
            operands,
            array,
            [],
            receiver.awaitNode,
            true,
        );
    }
    const direct = this.classMethodCall(
        receiver,
        receiverExpression,
        name,
        args,
        scope,
        node,
    );
    if (direct) return direct;
    const speculativeTargets = this.storage.speculativeMethodTargets(site);
    if (speculativeTargets && speculativeTargets.length > 0) {
        const speculative = this.closedMethodCall(
            receiver,
            name,
            args,
            speculativeTargets,
            scope,
            site,
            true,
        );
        if (speculative) return speculative;
    }
    const cache = this.cache("MethodCache");
    return this.sequenced(
        [checkedReceiver(this, receiver, name, node), ...operands],
        ([object, ...values]) => ({
            cpp: `bbl::ir::call_method(${object!}, ${stringLiteral(name)}, ${cache}, ${array(values)})`,
            held: "value",
        }),
    );
}

/**
 * A call of a native object's function field held dynamically: the bodies
 * storage names for the site, called directly; undefined where it names
 * none this call takes.
 */
export function targetedMethodCall(
    this: ProgramEmitter,
    receiver: Operand,
    name: string,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
): Spelled | undefined {
    const closed = this.storage.closedMethodTargets(site);
    const targets = closed ?? this.storage.speculativeMethodTargets(site);
    return (
        targets &&
        this.closedMethodCall(
            receiver,
            name,
            args,
            targets,
            scope,
            site,
            !closed,
        )
    );
}

/**
 * The native objects a closed-set call's receiver is one of: each
 * struct's class method, or its function field, neither where nothing
 * sets the field. Undefined for another receiver.
 */
export function receiverMembers(
    this: ProgramEmitter,
    receiver: Held,
    name: string,
):
    | readonly {
          readonly held: Held;
          readonly method?: IrFunction;
          readonly field?: { readonly cpp: string; readonly held: Held };
      }[]
    | undefined {
    const members = (variantOf(receiver)?.members ?? [receiver]).map(
        (member) => {
            const id = structOf(member);
            if (id === undefined) return undefined;
            const method = this.structClass(id)?.methods.get(name);
            if (method) return { held: member, method };
            const struct = this.nativeStruct(id);
            const own = this.structField(id, name);
            if (isNeverSet(struct, own?.field)) return { held: member };
            if (!own) return undefined;
            const given = this.storedHeld(own.field.representation);
            const closure = closureOf(given);
            return given === "value" ||
                functionRefOf(given) !== undefined ||
                (closure !== undefined &&
                    !this.withSelf.has(this.closureFunction(closure)))
                ? {
                      held: member,
                      field: {
                          cpp: `object->${own.cpp}`,
                          held: given,
                      },
                  }
                : undefined;
        },
    );
    return members.some((each) => !each)
        ? undefined
        : members.map((each) => each!);
}

/**
 * Closed-set polymorphic method dispatch over known class methods and
 * tagged object-literal closures, keeping native struct arguments unboxed.
 */
export function closedMethodCall(
    this: ProgramEmitter,
    receiver: Operand,
    name: string,
    args: readonly IrArgument[],
    targets: readonly IrClosedMethodTarget[],
    scope: Scope,
    site: IrExpression,
    speculative = false,
): Spelled | undefined {
    if (targets.length === 0 || args.some((argument) => argument.spread))
        return undefined;
    const node = site.node;
    const argOperands = args.map((argument) =>
        this.operand(argument.value, scope),
    );
    const key = stringLiteral(name);
    const settledTargets =
        !speculative &&
        targets.every((t) => this.storage.settled(t.fn) !== undefined) &&
        targets.every((t) =>
            heldEquals(
                this.settledHeld(t.fn),
                this.settledHeld(targets[0]!.fn),
            ),
        );
    const result = settledTargets
        ? heldPromise(this.settledHeld(targets[0]!.fn))
        : this.heldOf(site);
    const returnType = this.heldType(result);
    // Whether the site may call a method no target is, dynamically.
    const dynamic =
        this.crossesDynamicCall(argOperands, result) &&
        (speculative || !this.storage.sealedMethod(site));
    if (speculative) {
        targets = this.speculativeClosureTargets(targets, argOperands, result);
        if (targets.length === 0) return undefined;
    }
    const members = this.receiverMembers(receiver.held, name);
    if (
        members?.every(
            ({ method }) =>
                !method ||
                (this.storage.settled(method) !== undefined) === settledTargets,
        )
    )
        return this.memberDispatch(
            receiver,
            members,
            args,
            argOperands,
            targets,
            result,
            settledTargets,
            dynamic,
            site,
        );
    const receiverChecked: Operand = {
        ...checkedReceiver(this, receiver, name, node),
        effects: true,
    };
    const sealedSingle =
        !speculative && targets.length === 1 && this.storage.sealedMethod(site)
            ? targets[0]
            : undefined;
    const sealedZeroEnvClosure =
        sealedSingle?.kind === "closure" &&
        this.cellCaptures(sealedSingle.fn).length === 0 &&
        !(
            this.withSelf.has(sealedSingle.fn) &&
            this.lexicalThis(sealedSingle.fn)
        );
    const directSealed =
        sealedSingle !== undefined &&
        (sealedSingle.kind === "class-method" || sealedZeroEnvClosure);
    const sealedClosureSlot =
        !directSealed &&
        sealedSingle?.kind === "closure" &&
        site.kind === "call" &&
        site.callee.kind === "method"
            ? this.fieldSlot({ object: site.callee.receiver, name })
            : undefined;
    const cache =
        directSealed || sealedClosureSlot ? "" : this.cache("MethodCache");
    const { operands, bindOnce } = this.bindOmittedArguments(
        argOperands,
        targets,
        node,
    );
    return this.sequenced(
        [receiverChecked, ...operands],
        ([receiverValue, ...values]) => {
            const dispatch: Dispatch = {
                args,
                operands,
                values,
                result,
                settled: settledTargets,
                node,
            };
            if (directSealed && sealedSingle) {
                const { fn, kind } = sealedSingle;
                const takesSelf =
                    kind === "class-method" ||
                    (this.withSelf.has(fn) && !this.lexicalThis(fn));
                const call = this.targetCall(
                    fn,
                    takesSelf ? [receiverValue!] : [],
                    dispatch,
                );
                return {
                    cpp: takesSelf
                        ? call
                        : `(static_cast<void>(${receiverValue!}), ${call})`,
                    held: result,
                };
            }
            const closureBranch = (fn: IrFunction, guarded: string) =>
                this.taggedClosureBranch(
                    fn,
                    { guarded, env: "env", self: "object" },
                    dispatch,
                );
            if (sealedClosureSlot && sealedSingle)
                return {
                    cpp: `[&](const bbl::ir::Value& object) -> ${returnType} { ${this.dispatched([closureBranch(sealedSingle.fn, `bbl::ir::field_in(object, ${sealedClosureSlot}, ${key})`)], dispatch, undefined)} }(${receiverValue!})`,
                    held: result,
                };
            const branches = targets.map(({ fn, kind }) =>
                kind === "class-method"
                    ? this.guardedMethod(
                          fn,
                          "object",
                          (self) => this.targetCall(fn, [self], dispatch),
                          `resolved_.thunk == &${this.functionNames.get(fn)!}_thunk`,
                      )
                    : closureBranch(fn, "resolved_"),
            );
            return {
                cpp: `[&](const bbl::ir::Value& object) -> ${returnType} { const auto resolved_ = bbl::ir::resolve_method(object, ${key}, ${cache}); ${this.dispatched(
                    branches,
                    dispatch,
                    dynamic
                        ? (pack) =>
                              `bbl::ir::call_resolved_method(resolved_, object, ${pack})`
                        : undefined,
                )} }(${receiverValue!})`,
                held: result,
            };
        },
        bindOnce,
    );
}

/** `closedMethodCall` on a receiver held natively: its struct tells which `members` it is. */
export function memberDispatch(
    this: ProgramEmitter,
    receiver: Operand,
    members: NonNullable<ReturnType<ProgramEmitter["receiverMembers"]>>,
    args: readonly IrArgument[],
    argOperands: readonly Operand[],
    targets: readonly IrClosedMethodTarget[],
    result: Held,
    settled: boolean,
    dynamic: boolean,
    site: IrExpression,
): Spelled {
    const { node } = site;
    const { operands, bindOnce } = this.bindOmittedArguments(
        argOperands,
        targets,
        node,
    );
    const dispatched = (
        member: (typeof members)[number],
        values: readonly string[],
    ): string => {
        const dispatch: Dispatch = {
            args,
            operands,
            values,
            result,
            settled,
            node,
        };
        if (member.method)
            return `return ${this.targetCall(member.method, ["object"], dispatch)};`;
        if (!member.field)
            return "static_cast<void>(object); bbl::js::throw_not_a_function();";
        const { cpp: called, held: function_ } = member.field;
        const closure = closureOf(function_);
        if (closure !== undefined) {
            const fn = this.closureFunction(closure);
            return `return ${this.targetCall(fn, this.closureEnvArgs(fn, `(&${called})`), { ...dispatch, settled: false })};`;
        }
        const reference = functionRefOf(function_);
        if (reference)
            return `return ${this.convert(`${called}(${this.referenceArguments(reference, dispatch)})`, reference.result, result, node)};`;
        const self = this.methodReceiver(
            site,
            {
                ...receiver,
                cpp: "object",
                held: member.held,
            },
            node,
        );
        const branches = targets.flatMap((target) =>
            target.kind === "closure"
                ? [
                      this.taggedClosureBranch(
                          target.fn,
                          { guarded: called, env: "env", self },
                          dispatch,
                      ),
                  ]
                : [],
        );
        return this.dispatched(
            branches,
            dispatch,
            dynamic
                ? (pack) => `bbl::ir::call(${called}, ${self}, ${pack})`
                : undefined,
        );
    };
    const returned = this.heldType(result);
    const absent = variantOf(receiver.held)?.absent ?? "none";
    return this.sequenced(
        [{ ...receiver, effects: true }, ...operands],
        ([object, ...values]) => ({
            cpp:
                members.length === 1
                    ? `[&](const auto& object) -> ${returned} { ${dispatched(members[0]!, values)} }(${this.receiverArgument(receiver, object)})`
                    : `std::visit([&](const auto& object) -> ${returned} { using U = std::decay_t<decltype(object)>; ${members
                          .map(
                              (member) =>
                                  `if constexpr (std::is_same_v<U, ${this.heldType(member.held)}>) { ${dispatched(member, values)} }`,
                          )
                          .join(
                              " else ",
                          )}${absent === "none" ? "" : " else bbl::js::throw_nullish_access();"} }, ${this.receiverArgument(receiver, object)})`,
            held: result,
        }),
        bindOnce,
    );
}

/**
 * A return of `call` on the value `object` where it is an instance whose
 * `method` that is: of a native class, the struct it boxes; of another,
 * one `finds` tells.
 */
export function guardedMethod(
    this: ProgramEmitter,
    method: IrFunction,
    object: string,
    call: (self: string) => string,
    finds: string,
): string {
    const self = this.selfHeld(method);
    return self === "value"
        ? `if (${finds}) return ${call(object)};`
        : `if (const auto self_ = bbl::ir::native_if<${this.heldType(self)}>(${object}); self_ && *self_) return ${call("(*self_)")};`;
}

/** Whether a dynamic call takes the operands and gives `result`: each crosses `bbl::ir::Value`. */
export function crossesDynamicCall(
    this: ProgramEmitter,
    operands: readonly Operand[],
    result: Held,
): boolean {
    return (
        operands.every((operand) => this.isDynamicBoxable(operand.held)) &&
        this.isDynamicBoxable(result)
    );
}

/**
 * The closure targets a speculative site calls directly, its dynamic
 * call the fallback: the site's arguments and `result` cross that call,
 * and the target's typed body takes each argument as the site holds it
 * (a missing one undefined or its default) and gives `result`.
 */
export function speculativeClosureTargets(
    this: ProgramEmitter,
    targets: readonly IrClosedMethodTarget[],
    argOperands: readonly Operand[],
    result: Held,
): IrClosedMethodTarget[] {
    if (!this.crossesDynamicCall(argOperands, result)) return [];
    return targets.filter((target) => {
        if (target.kind !== "closure") return false;
        const fn = target.fn;
        const reference = this.targetReference(fn);
        const branchResult =
            reference?.result ?? held(this.resultRepresentation(fn));
        const resultOk =
            heldEquals(branchResult, result) ||
            result === "void" ||
            result === "value" ||
            branchResult === "value";
        if (!resultOk) return false;
        if (reference)
            return reference.parameters.every((parameter, index) =>
                this.takesArgument(parameter, argOperands[index]),
            );
        return fn.parameters.every(
            (parameter, index) =>
                (index >= argOperands.length &&
                    parameter.initializer !== undefined) ||
                this.takesArgument(
                    this.localHeld(parameter.local),
                    argOperands[index],
                ),
        );
    });
}

/** Whether a parameter held as `kind` takes a site's `argument` as the site holds it, a missing one as undefined. */
export function takesArgument(
    this: ProgramEmitter,
    kind: Held,
    argument: Operand | undefined,
): boolean {
    if (kind === "value") return true;
    const optional = optionalOf(kind);
    if (!argument) return optional?.absent === "undefined";
    if (heldEquals(argument.held, kind)) return true;
    if (argument.held === "value") return this.isDynamicBoxable(kind);
    return optional !== undefined && heldEquals(argument.held, optional.value);
}

/** The `FunctionRef` a dispatch target is called through, where one holds it. */
export function targetReference(
    this: ProgramEmitter,
    fn: IrFunction,
): ReturnType<typeof functionRefOf> {
    const shared = this.storage.functionReference(fn);
    return shared && functionRefOf(held(shared));
}

/** The arguments a `FunctionRef` takes from a site's, undefined for a missing one. */
export function referenceArguments(
    this: ProgramEmitter,
    reference: NonNullable<ReturnType<typeof functionRefOf>>,
    { operands, values, node }: Dispatch,
): string {
    return reference.parameters
        .map((kind, index) =>
            index < values.length
                ? this.convertSpelled(
                      rebound(operands[index]!, values[index]!),
                      kind,
                      node,
                  )
                : this.undefinedAs(kind, node),
        )
        .join(", ");
}

/**
 * The body of a dispatch target called with the site's arguments after
 * `leading` (its environment, its receiver), as the site's result.
 */
export function targetCall(
    this: ProgramEmitter,
    fn: IrFunction,
    leading: readonly string[],
    dispatch: Dispatch,
): string {
    const { settled, result, node } = dispatch;
    return this.convert(
        `${this.functionNames.get(fn)!}${settled ? "_async" : ""}(${[...leading, ...this.targetArguments(fn, dispatch)].join(", ")})`,
        settled ? result : held(this.resultRepresentation(fn)),
        result,
        node,
    );
}

/**
 * A dispatch target's parameters from a site's arguments: each as its
 * parameter holds it, a default's absence, undefined for a missing one.
 */
export function targetArguments(
    this: ProgramEmitter,
    fn: IrFunction,
    { args, operands, values, node }: Dispatch,
): string[] {
    return fn.parameters.map((parameter, index) => {
        const paramKind = this.localHeld(parameter.local);
        const argument = args[index];
        const constant = argument && constantOf(argument.value);
        if (
            index >= values.length ||
            (parameter.initializer &&
                constant !== undefined &&
                constant.value === undefined)
        ) {
            return parameter.initializer
                ? "std::nullopt"
                : this.undefinedAs(paramKind, node);
        }
        const given = rebound(operands[index]!, values[index]!);
        if (parameter.initializer) {
            const defaulted = this.defaultedArgument(
                given.held,
                paramKind,
                node,
                {
                    isNull: constant !== undefined && constant.value === null,
                },
            );
            return defaulted.spell(
                this.convertSpelled(given, defaulted.as, node),
            );
        }
        const converted = this.convertSpelled(given, paramKind, node);
        return this.referenceParameter(parameter)
            ? this.referenceArgument(
                  operands[index]!,
                  converted,
                  this.heldType(paramKind),
              )
            : converted;
    });
}

/**
 * A tagged closure target's guarded direct call: where `guarded` (a
 * function value or a resolved method) is `fn`'s closure, its typed
 * body run over that closure's environment (bound as `env`), `self` its
 * receiver where it takes one. A closure a `FunctionRef` holds is called
 * through it, as are the others it holds.
 */
export function taggedClosureBranch(
    this: ProgramEmitter,
    fn: IrFunction,
    site: {
        readonly guarded: string;
        readonly env: string;
        readonly self: string;
    },
    dispatch: Dispatch,
): string {
    const branch = (type: string, tag: string, call: string) =>
        `if ([[maybe_unused]] auto ${site.env} = bbl::ir::calls_tagged_closure<${type}>(${site.guarded}, ${tag})) return ${call};`;
    const shared = this.storage.functionReference(fn);
    const kind = shared && held(shared);
    const reference = kind && functionRefOf(kind);
    if (kind && reference) {
        const { result, node } = dispatch;
        const type = this.heldType(kind);
        this.reachesDynamic(kind, `called through a value at ${irSite(node)}`);
        return branch(
            type,
            `function_tag(std::type_identity<${type}>{})`,
            this.convert(
                `(*${site.env}.env)(${this.referenceArguments(reference, dispatch)})`,
                reference.result,
                result,
                node,
            ),
        );
    }
    return branch(
        this.closureEnvType(fn),
        `&${this.functionNames.get(fn)!}_tag`,
        this.targetCall(
            fn,
            [
                ...this.closureEnvArgs(fn, site.env),
                ...(this.withSelf.has(fn) && !this.lexicalThis(fn)
                    ? [site.self]
                    : []),
            ],
            dispatch,
        ),
    );
}

/**
 * A dispatch's statements: its targets' `branches`, then, where none is
 * taken, `dynamic`'s call of the arguments boxed, or a refusal.
 */
export function dispatched(
    this: ProgramEmitter,
    branches: readonly string[],
    dispatch: Dispatch,
    dynamic: ((pack: string) => string) | undefined,
): string {
    const { operands, values, result, node } = dispatch;
    return `${branches.join(" ")} ${
        dynamic
            ? `return ${this.convert(dynamic(this.boxedPack(operands, values, node)), "value", result, node)};`
            : `throw bbl::ir::Unsupported("Unexpected receiver in closed-set interface method call.");`
    }`;
}

/** A dynamic call's arguments, each boxed: `values` the C++ of what `operands` hold. */
export function boxedPack(
    this: ProgramEmitter,
    operands: readonly Operand[],
    values: readonly string[],
    node: ts.Node,
): string {
    return this.argumentPack(
        values.map((value, index) => ({
            cpp: this.convertSpelled(
                rebound(operands[index]!, value),
                "value",
                node,
            ),
            spread: false,
        })),
    );
}

/**
 * A call of a function value held dynamically whose closures storage
 * names (`speculativeValueTargets`): where the value is one of them,
 * its typed body called directly, its arguments and result as the site
 * holds them (no box); another function, the dynamic call. Undefined
 * for a call no target takes.
 */
export function speculativeValueCall(
    this: ProgramEmitter,
    callee: Operand,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
): Spelled | undefined {
    const candidates = this.storage.speculativeValueTargets(site);
    if (!candidates || callee.held !== "value") return undefined;
    const speculated = this.speculativeArguments(candidates, args, scope, site);
    if (!speculated || callee.awaitNode !== undefined) return undefined;
    const { targets, result } = speculated;
    const node = site.node;
    const { operands, bindOnce } = this.bindOmittedArguments(
        speculated.operands,
        targets,
        node,
    );
    // Each target's branch and the fallback spell every argument: a
    // long one (a nested call) is evaluated once.
    const once = new Set(bindOnce);
    operands.forEach((operand, index) => {
        if (
            operand.cpp.length > SPECULATIVE_ARGUMENT_CHARACTERS &&
            !operand.constant &&
            operand.local === undefined
        )
            once.add(index + 1);
    });
    const called = this.temporary();
    return this.sequenced(
        [callee, ...operands],
        ([function_, ...values]) => ({
            cpp: `[&](const bbl::ir::Value& ${called}) -> ${this.heldType(result)} { ${this.speculativeDispatch(
                targets,
                { guarded: called, self: UNDEFINED_VALUE_CPP },
                { args, operands, values, result, settled: false, node },
                (pack) =>
                    `bbl::ir::call(${called}, ${UNDEFINED_VALUE_CPP}, ${pack})`,
            )} }(${function_!})`,
            held: result,
        }),
        once.size > 0 ? once : undefined,
    );
}

/**
 * `receiver.name(...)` whose arguments run code, at a site storage
 * names closures for (`speculativeMethodTargets`): the receiver, the
 * method read off it (`resolve_method`), the arguments in order, as
 * JavaScript evaluates them; then, where the method read is one of the
 * closures, its typed body called directly, another method as read
 * (`call_resolved_method`). Undefined for a call no target takes.
 */
export function speculativeReadFirstCall(
    this: ProgramEmitter,
    receiver: Operand,
    name: string,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
): Spelled | undefined {
    const candidates = this.storage.speculativeMethodTargets(site);
    if (!candidates || receiver.awaitNode !== undefined) return undefined;
    const speculated = this.speculativeArguments(candidates, args, scope, site);
    if (!speculated) return undefined;
    const { operands, targets, result } = speculated;
    const node = site.node;
    const object = this.temporary();
    const method = this.temporary();
    const { names, declarations } = this.boundOperands(operands);
    return {
        cpp: this.immediate(
            this.heldType(result),
            [
                this.evaluatedOnce(
                    "bbl::ir::Value",
                    object,
                    this.boxed(receiver, node),
                    { isConst: true },
                ),
                `const bbl::ir::ResolvedMethod ${method} = bbl::ir::resolve_method(${object}, ${stringLiteral(name)}, ${this.cache("MethodCache")});`,
                ...declarations,
                this.speculativeDispatch(
                    targets,
                    { guarded: method, self: object },
                    {
                        args,
                        operands,
                        values: names,
                        result,
                        settled: false,
                        node,
                    },
                    (pack) =>
                        `bbl::ir::call_resolved_method(${method}, ${object}, ${pack})`,
                ),
            ].join(" "),
            undefined,
        ),
        held: result,
    };
}

/**
 * The arguments of a call a speculative site may dispatch, each as the
 * site holds it (one that gives nothing, boxed), with the closure
 * targets that take them (`speculativeClosureTargets`) and the site's
 * result. Undefined where an argument awaits (the dispatch is a
 * lambda, where a coroutine cannot suspend: `immediate`), so the call
 * keeps its dynamic form, or where no target takes them.
 */
export function speculativeArguments(
    this: ProgramEmitter,
    candidates: readonly IrClosedMethodTarget[],
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
):
    | {
          readonly operands: Operand[];
          readonly targets: IrClosedMethodTarget[];
          readonly result: Held;
      }
    | undefined {
    if (args.some((argument) => argument.spread)) return undefined;
    const { value: operands, awaitNode } = this.trackAwait(() =>
        args.map((argument): Operand => {
            const operand = this.operand(argument.value, scope);
            return operand.held === "void"
                ? {
                      ...operand,
                      cpp: this.boxed(operand, site.node),
                      held: "value",
                  }
                : operand;
        }),
    );
    if (awaitNode !== undefined) return undefined;
    const result = this.heldOf(site);
    const targets = this.speculativeClosureTargets(
        candidates,
        operands,
        result,
    );
    return targets.length === 0 ? undefined : { operands, targets, result };
}

/**
 * A speculative dispatch's statements: for each target, where `guarded`
 * (a function value or a resolved method) is its closure, its typed
 * body called with the arguments as the site holds them (no box) and
 * `self` as its receiver; else `dynamic`'s call of the arguments boxed.
 */
export function speculativeDispatch(
    this: ProgramEmitter,
    targets: readonly IrClosedMethodTarget[],
    callee: { readonly guarded: string; readonly self: string },
    dispatch: Dispatch,
    dynamic: (pack: string) => string,
): string {
    const branches = targets.map(({ fn }) =>
        this.taggedClosureBranch(
            fn,
            { ...callee, env: this.temporary() },
            dispatch,
        ),
    );
    return this.dispatched(branches, dispatch, dynamic);
}

/**
 * `receiver.name(...)` on an instance of a program class (its static
 * type) whose `name` is a method taking each argument as passed: its
 * typed body called with the arguments as they are where the site's
 * cache finds that method (`calls_method`), else `call_method`'s
 * boxed call, as an override or an own property of the receiver
 * answers. Undefined for another call.
 */
export function classMethodCall(
    this: ProgramEmitter,
    receiver: Operand,
    receiverExpression: IrExpression,
    name: string,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): Spelled | undefined {
    const declarations =
        receiverExpression.type.getSymbol()?.getDeclarations() ?? [];
    const cls = this.program.classes.find((candidate) =>
        declarations.includes(candidate.declaration),
    );
    const method = cls && classMethod(cls, name);
    if (
        !method ||
        args.length !== method.parameters.length ||
        args.some((argument) => argument.spread) ||
        method.parameters.some((parameter) => parameter.rest) ||
        this.cellCaptures(method).length > 0
    )
        return undefined;
    const { operands, spell, bindOnce } = this.callArguments(
        method.parameters,
        args,
        scope,
        node,
    );
    if (
        bindOnce !== undefined ||
        operands.length !== args.length ||
        operands.some((operand) => operand.effects)
    )
        return undefined;
    const values = spell(operands.map((operand) => operand.cpp));
    const key = stringLiteral(name);
    const cache = this.cache("MethodCache");
    const fn = this.functionNames.get(method)!;
    const result = held(this.resultRepresentation(method));
    const pack = this.boxedPack(
        operands,
        operands.map(({ cpp }) => cpp),
        node,
    );
    const call = this.guardedMethod(
        method,
        "object",
        (self) => `${fn}(${[self, ...values].join(", ")})`,
        `bbl::ir::calls_method(object, ${key}, ${cache}, &${fn}_thunk)`,
    );
    const slow = `bbl::ir::call_method(object, ${key}, ${cache}, ${pack})`;
    const receiverCpp = checkedReceiver(this, receiver, name, node).cpp;
    // The method's result held as its body holds it: an override's,
    // which the boxed call returns, is converted, checked, to it.
    if (result !== "value")
        return {
            cpp: `[&](const bbl::ir::Value& object) -> ${this.heldType(result)} { ${call} return ${this.convert(slow, "value", result, node)}; }(${receiverCpp})`,
            held: result,
        };
    return {
        cpp: `[&](const bbl::ir::Value& object) -> bbl::ir::Value { ${call} return ${slow}; }(${receiverCpp})`,
        held: "value",
    };
}

/**
 * `super.name(...)`: the method of the base class (or the nearest class
 * it extends that has one), found statically, called on the receiver.
 */
export function superMethodCall(
    this: ProgramEmitter,
    callee: IrCallee & { kind: "super-method" },
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): Spelled {
    const method = classMethod(callee.class, callee.name);
    if (!method)
        return refuse(
            node,
            `super.${callee.name}() names no method of ${callee.class.name} or its bases.`,
        );
    if (this.cellCaptures(method).length > 0)
        return refuse(node, "A method capturing a local is not spelled yet.");
    const receiver = this.operand(callee.receiver, scope);
    const { operands, spell, bindOnce } = this.callArguments(
        method.parameters,
        args,
        scope,
        node,
    );
    const result = held(this.resultRepresentation(method));
    return this.sequenced(
        [
            { ...receiver, cpp: this.boxed(receiver, node), held: "value" },
            ...operands,
        ],
        ([self, ...values]) => ({
            cpp: `${this.functionNames.get(method)!}(${[self!, ...spell(values)].join(", ")})`,
            held: result,
        }),
        this.shiftBindOnce(bindOnce, 1),
    );
}

/** `receiver[key](...)`: the receiver, the key, then the call reading the function first. */
export function keyedCall(
    this: ProgramEmitter,
    receiver: Operand,
    key: IrExpression,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): Spelled {
    const name = this.operand(key, scope);
    const value = this.temporary();
    const { operands, array } = this.dynamicCallArguments(args, scope, node);
    return this.callReadFirst(
        this.boxed(receiver, node),
        (object) => `bbl::ir::keyed_method(${object}, ${value})`,
        operands,
        array,
        [
            this.evaluatedOnce(
                "bbl::ir::Value",
                value,
                this.boxed(name, node),
                { isConst: true },
            ),
        ],
        receiver.awaitNode ?? name.awaitNode,
    );
}

/**
 * A call on `receiver` of the function `read` takes off it, read before
 * the arguments run, as JavaScript reads it: the receiver, `prelude`
 * (a key), the function, the arguments in order, then the call.
 */
export function callReadFirst(
    this: ProgramEmitter,
    receiver: string,
    read: (object: string) => string,
    operands: readonly Operand[],
    array: (values: readonly string[]) => string,
    prelude: readonly string[] = [],
    preludeAwait?: ts.Node,
    resolvedMethod = false,
): Spelled {
    const object = this.temporary();
    const method = this.temporary();
    const values = operands.map(() => this.temporary());
    return {
        cpp: this.immediate(
            "bbl::ir::Value",
            {
                run: [
                    this.evaluatedOnce("bbl::ir::Value", object, receiver, {
                        isConst: true,
                    }),
                    ...prelude,
                    `const ${resolvedMethod ? "bbl::ir::ResolvedMethod" : "bbl::ir::Value"} ${method} = ${read(object)};`,
                    ...operands.map((operand, index) =>
                        this.evaluatedOnce(
                            "bbl::ir::Value",
                            values[index]!,
                            operand.cpp,
                            { isConst: true },
                        ),
                    ),
                ].join(" "),
                value: `${resolvedMethod ? "bbl::ir::call_resolved_method" : "bbl::ir::call"}(${method}, ${object}, ${array(values)})`,
            },
            preludeAwait ??
                operands.find((operand) => operand.awaitNode)?.awaitNode,
        ),
        held: "value",
    };
}

/**
 * A call of a function value, with undefined as its receiver; `site` is
 * the call where it is one storage may name closures for
 * (`speculativeValueCall`).
 */
export function valueCall(
    this: ProgramEmitter,
    callee: Operand,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
    site?: IrExpression,
): Spelled {
    // A native closure or FunctionRef (or optional thereof): called directly without Value/Array boxing.
    const unwrappedCallee = this.unwrapNativeHeld(callee.held);
    const optionalCallee = optionalOf(callee.held) !== undefined;
    const presentCallee = (cpp: string): string => {
        let present = cpp;
        for (
            let absent = optionalOf(callee.held);
            absent;
            absent = optionalOf(absent.value)
        )
            present = `bbl::ir::present_optional(${present}, ${siteLiteral(node)})`;
        return present;
    };
    const fnRef = functionRefOf(unwrappedCallee);
    if (fnRef !== undefined) {
        const given =
            this.givenArguments(args) ??
            refuse(node, "A spread argument is not spelled yet.");
        const spread = new Set<number>();
        const rawArgs = args.map((argument, from) => {
            if (!argument.spread) return this.operand(argument.value, scope);
            const { tuple, once } = this.spreadOperand(argument.value, scope);
            if (once) spread.add(from + 1);
            return tuple;
        });
        const { operands: argOperands, bindOnce: surplus } =
            this.bindSurplusArguments(
                rawArgs,
                fnRef.parameters.length,
                1,
                node,
            );
        const extraBindOnce =
            spread.size > 0
                ? new Set([...spread, ...(surplus ?? [])])
                : surplus;
        const taken = this.storage.taken(args) ?? Infinity;
        return this.sequenced(
            [callee, ...argOperands],
            ([fnValue, ...values]) => {
                const fnExpr = presentCallee(fnValue!);
                const passed = fnRef.parameters.map((paramKind, index) => {
                    const value = given[index];
                    const unread = (): string =>
                        this.unreadArgument(paramKind, node);
                    if (value && index >= taken)
                        return argOperands[value.from]!.effects
                            ? `(static_cast<void>(${values[value.from]!}), ${unread()})`
                            : unread();
                    if (value) {
                        const cpp = values[value.from]!;
                        return this.convertSpelled(
                            value.lane?.(cpp) ??
                                rebound(argOperands[value.from]!, cpp),
                            paramKind,
                            node,
                        );
                    }
                    return unread();
                });
                return {
                    cpp: `${fnExpr}(${passed.join(", ")})`,
                    held: fnRef.result,
                };
            },
            extraBindOnce,
        );
    }
    const native = closureOf(unwrappedCallee);
    if (native !== undefined) {
        const fn = this.closureFunction(native);
        const settledFn = this.storage.settled(fn) !== undefined;
        const captures = this.cellCaptures(fn);
        const { operands, spell, bindOnce } = this.callArguments(
            fn.parameters,
            args,
            scope,
            node,
        );
        const shifted = this.shiftBindOnce(bindOnce, 1);
        const bindCallee =
            captures.length > 1 &&
            callee.local === undefined &&
            !callee.constant &&
            ((callee.effects && !callee.onlyThrows) ||
                !namesStorage(callee.cpp));
        const calleeBindOnce = bindCallee
            ? new Set([0, ...(shifted ?? [])])
            : shifted;
        return this.sequenced(
            [callee, ...operands],
            ([environment, ...values]) => {
                const boundCallee = environment !== callee.cpp;
                const envExpr = presentCallee(environment!);
                // The body takes its captures by reference
                // (`parameterList`), and may replace the closure it is
                // called through; a callee already bound to a temporary
                // owns its captures.
                const call = `${this.functionNames.get(fn)!}${settledFn ? "_async" : ""}(${[
                    ...captures.map((local, index) => {
                        const capture = `${envExpr}.c${index}`;
                        return boundCallee
                            ? capture
                            : this.referenceArgument(
                                  callee,
                                  capture,
                                  this.cellType(local),
                              );
                    }),
                    ...spell(values),
                ].join(", ")})`;
                const mustEvalCallee =
                    captures.length === 0 &&
                    (optionalCallee ||
                        callee.effects ||
                        (!callee.constant && callee.local === undefined));
                return {
                    cpp: mustEvalCallee
                        ? `(static_cast<void>(${envExpr}), ${call})`
                        : call,
                    held: settledFn
                        ? heldPromise(this.settledHeld(fn))
                        : held(this.resultRepresentation(fn)),
                };
            },
            calleeBindOnce,
        );
    }
    const speculative =
        site && this.speculativeValueCall(callee, args, scope, site);
    if (speculative) return speculative;
    const { operands, array } = this.dynamicCallArguments(args, scope, node);
    return this.sequenced(
        [
            { ...callee, cpp: this.boxed(callee, node), held: "value" },
            ...operands,
        ],
        ([function_, ...values]) => ({
            cpp: `bbl::ir::call(${function_!}, bbl::ir::Value(), ${array(values)})`,
            held: "value",
        }),
    );
}

/**
 * `object.#x` (`object` a value's C++, evaluated once): a field's
 * value, a method's function, a getter's result run on the object.
 */
export function privateRead(
    this: ProgramEmitter,
    object: string,
    name: IrPrivateName,
    scope: Scope,
    node: ts.Node,
): Spelled {
    const spelled = this.privateNames.get(name)!;
    const member = name.member;
    if (member.kind === "field")
        return {
            cpp: `bbl::ir::private_get(${object}, ${spelled})`,
            held: "value",
        };
    if (member.kind === "method")
        return {
            cpp: `bbl::ir::private_method(${object}, ${spelled}, ${spelled}_method)`,
            held: "value",
        };
    if (!member.get)
        return {
            cpp: `bbl::ir::private_unusable(${object}, ${spelled}, false)`,
            held: "value",
        };
    const got = this.privateMemberCall(
        member.get,
        object,
        name,
        [],
        scope,
        node,
    );
    return {
        cpp: this.convertSpelled(got, "value", node),
        held: "value",
    };
}

/**
 * A private method's or accessor's function run on `object` (a value's
 * C++, evaluated once), its class checked first.
 */
export function privateMemberCall(
    this: ProgramEmitter,
    fn: IrFunction,
    object: string,
    name: IrPrivateName,
    args: readonly string[],
    scope: Scope,
    node: ts.Node,
): Spelled {
    const branded = `bbl::ir::private_brand(${object}, ${this.privateNames.get(name)!})`;
    const takesSelf = this.withSelf.has(fn) && !this.lexicalThis(fn);
    const call = `${this.functionNames.get(fn)!}(${[
        ...this.environment(fn, scope, node),
        ...(takesSelf ? [branded] : []),
        ...args,
    ].join(", ")})`;
    return {
        cpp: takesSelf ? call : `(static_cast<void>(${branded}), ${call})`,
        held: held(this.resultRepresentation(fn)),
    };
}

/** `receiver.#m(...)`: a private method called directly, or a field's function called on the receiver. */
export function privateMethodCall(
    this: ProgramEmitter,
    receiver: Operand,
    name: IrPrivateName,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): Spelled {
    const boxed: Operand = {
        ...receiver,
        cpp: this.boxed(receiver, node),
        held: "value",
    };
    const member = name.member;
    if (member.kind === "method") {
        const fn = member.function;
        const { operands, spell, bindOnce } = this.callArguments(
            fn.parameters,
            args,
            scope,
            node,
        );
        return this.sequenced(
            [boxed, ...operands],
            ([self, ...values]) =>
                this.privateMemberCall(
                    fn,
                    self!,
                    name,
                    spell(values),
                    scope,
                    node,
                ),
            this.shiftBindOnce(bindOnce, 1),
        );
    }
    if (member.kind === "accessor")
        return refuse(
            node,
            "A call of the function a private getter returns is not spelled yet.",
        );
    const { operands, array } = this.dynamicCallArguments(args, scope, node);
    return this.sequenced([boxed, ...operands], ([self, ...values]) => ({
        cpp: `bbl::ir::private_call(${self!}, ${this.privateNames.get(name)!}, ${array(values)})`,
        held: "value",
    }));
}

/**
 * A step of an optional chain: a statement, which declares `held.name` to
 * hold what `held.cpp` gives where that may be read again, or the test under
 * which the chain stops, undefined.
 */
type ChainStep =
    | {
          readonly run: string;
          readonly held?: { readonly name: string; readonly cpp: string };
      }
    | { readonly stops: string };

/**
 * An optional chain (`a?.b.c`, `o?.m()`, `f?.()`): its links evaluated in
 * order into temporaries; where an optional link finds what it tests null
 * or undefined, the chain is undefined and the links after it, their keys
 * and arguments, do not run. A link that names storage nothing writes
 * before the chain ends is read there again, with no temporary.
 */
export function optionalChain(
    this: ProgramEmitter,
    value: IrExpression,
    kind: Held,
    scope: Scope,
    node: ts.Node,
): Spelled {
    const steps: ChainStep[] = [];
    const { value: result, awaitNode } = this.trackAwait(() =>
        this.chainLink(value, kind, scope, steps),
    );
    const writes = this.expressionHasEffects(value);
    const rereads: ((cpp: string) => string)[] = [];
    const reread = (cpp: string): string =>
        rereads.reduce((read, each) => each(read), cpp);
    const ordered: ChainStep[] = [];
    for (const step of steps) {
        if ("stops" in step) {
            ordered.push({ stops: reread(step.stops) });
            continue;
        }
        const cpp = step.held && reread(step.held.cpp);
        if (
            step.held &&
            cpp !== undefined &&
            (writes
                ? /^\w+$/.test(cpp) && this.unchanging.has(cpp)
                : namesStorage(cpp))
        ) {
            const { name } = step.held;
            rereads.push((read) => renamed(read, name, cpp));
        } else ordered.push({ run: reread(step.run) });
    }
    // Each test's rest is the branch it leaves.
    const undefinedValue =
        kind === "void" ? "static_cast<void>(0)" : this.undefinedAs(kind, node);
    let run: string[] = [];
    let body: InPlace = {
        value: reread(this.convertSpelled(result, kind, node)),
        ...(result.cpp === UNDEFINED_VALUE_CPP ? { nothing: true } : {}),
    };
    for (const step of ordered.reverse())
        if ("run" in step) run.unshift(step.run);
        else {
            body = {
                test: step.stops,
                then: { value: undefinedValue, nothing: true },
                otherwise: { ...body, run: run.join(" ") },
            };
            run = [];
        }
    return {
        cpp: this.immediate(
            this.heldType(kind),
            { ...body, run: run.join(" ") },
            awaitNode,
        ),
        held: kind,
    };
}

/**
 * One link of an optional chain, its objects' links first: its value as
 * storage holds it. `statements` evaluates the links before it; a link
 * that is no property, element or call of the chain is its base.
 */
export function chainLink(
    this: ProgramEmitter,
    link: IrExpression,
    kind: Held,
    scope: Scope,
    statements: ChainStep[],
    mayBeNullish = false,
): Spelled {
    const node = link.node;
    const hold = (value: Spelled, mutable = false): Operand => {
        const name = this.temporary();
        const opt = optionalOf(value.held);
        const unwrapped = opt ? this.unwrapNativeHeld(value.held) : undefined;
        const mutableNativeOptional =
            mutable &&
            unwrapped !== undefined &&
            (elementsOf(unwrapped) !== undefined ||
                entriesOf(unwrapped) !== undefined ||
                membersOf(unwrapped) !== undefined ||
                dictionaryOf(unwrapped) !== undefined ||
                typedOf(unwrapped) !== undefined);
        statements.push(
            mutableNativeOptional
                ? { run: `[[maybe_unused]] auto ${name} = ${value.cpp};` }
                : {
                      run: this.evaluatedOnce("auto", name, value.cpp, {
                          maybeUnused: true,
                      }),
                      held: { name, cpp: value.cpp },
                  },
        );
        return {
            ...rebound(value, name),
            node,
            effects: false,
            constant: true,
        };
    };
    const stopsAt = (value: Spelled): void => {
        if (alwaysPresent(value)) return;
        statements.push({ stops: this.nullish(value, "nullish").cpp });
    };
    // A value `?.` stops at where absent: the present one past the test.
    const presentPast = (held: Operand): Operand => {
        stopsAt(held);
        let present: Operand = held;
        for (
            let optional = optionalOf(present.held);
            optional;
            optional = optionalOf(present.held)
        ) {
            const deref = `(*${present.cpp})`;
            if (this.unchanging.has(present.cpp)) this.unchanging.add(deref);
            present = {
                ...present,
                cpp: deref,
                held: optional.value,
            };
        }
        return present;
    };
    const object = (
        part: IrExpression,
        optional: boolean,
        mutable = false,
    ): Operand => {
        const held = hold(
            this.chainLink(part, kind, scope, statements, optional),
            mutable,
        );
        const present = optional ? presentPast(held) : held;
        // The present object of a dynamic one, as storage holds it.
        const native = this.unwrapNativeHeld(this.heldOf(part));
        return present.held === "value" &&
            nativeHeld(native) &&
            optional &&
            this.isDynamicBoxable(native)
            ? hold(
                  {
                      cpp: this.convert(present.cpp, "value", native, node),
                      held: native,
                  },
                  mutable,
              )
            : present;
    };
    const stored = this.heldOf(link);
    const as = (natural: Spelled): Spelled => {
        if (
            (mayBeNullish && natural.held === "value") ||
            heldEquals(natural.held, stored)
        )
            return natural;
        const opt = optionalOf(stored);
        if (opt && heldEquals(natural.held, opt.value)) return natural;
        return {
            ...this.borrowedElement(natural, stored, node),
            cpp: this.convertSpelled(natural, stored, node),
            held: stored,
        };
    };
    switch (link.kind) {
        case "view":
            return as(
                this.chainLink(
                    link.value,
                    kind,
                    scope,
                    statements,
                    mayBeNullish,
                ),
            );
        case "property": {
            // A read the property table spells through both links
            // (`engine._pbrFallbackTex?.texture`): the link is the
            // engine's, always present.
            const path = this.enginePathRead(link, scope);
            if (path) return as(path);
            const retagged =
                link.optional &&
                this.optionalRetagLink(link.object, link.name, scope, node);
            if (retagged) {
                const { owner } = retagged;
                statements.push(
                    {
                        run: `const auto ${owner.name} = ${owner.cpp};`,
                        held: owner,
                    },
                    { stops: `!(${retagged.found})` },
                );
                return as({ cpp: retagged.cpp, held: retagged.held });
            }
            // An engine object's property no `?.` stops before
            // (`container.animationGroups?.find(...)`): the engine's read.
            if (
                !link.optional &&
                !chainStops(link.object) &&
                this.engineTypeOf(link.object)
            )
                return as(this.spell(link, scope));
            // An engine object that may be absent (`info?.hit`): the
            // engine's read of the present one.
            // A DOM element's too (`overlay?.classList`).
            const present =
                (link.optional || chainStops(link.object)) &&
                (this.presentEngineTypeOf(link.object) ??
                    presentEngineHandleKind(link.object.type) ??
                    this.engineTypeOf(link.object));
            if (present) {
                const holder = object(link.object, link.optional);
                return as(
                    this.slotRead(
                        link,
                        this.engineResult(
                            this.engine(node, scope).read(
                                {
                                    cpp: this.convertSpelled(
                                        holder,
                                        heldHandle(present),
                                        node,
                                    ),
                                    expression: link.object,
                                    handle: present,
                                },
                                link.name,
                                link,
                            ),
                            stored,
                            node,
                        ),
                    ),
                );
            }
            // A lane of a vector of an engine object that may be absent
            // (`body?.position.y`): the engine's read of the present
            // one's lane.
            const vector = unview(link.object);
            const owner =
                !link.optional && vector.kind === "property" && vector.optional
                    ? this.presentEngineTypeOf(vector.object)
                    : undefined;
            if (owner && vector.kind === "property") {
                const holder = object(vector.object, true);
                const lane = this.engine(node, scope).vectorComponentRead(
                    {
                        cpp: this.convertSpelled(
                            holder,
                            heldHandle(owner),
                            node,
                        ),
                        expression: vector.object,
                        handle: owner,
                    },
                    vector.name,
                    link.name,
                );
                if (lane) return as(this.engineResult(lane, stored, node));
            }
            this.dynamicReceiver(link.object, "An optional read", node);
            return as(
                this.propertyRead(
                    object(link.object, link.optional),
                    link.name,
                    node,
                    link,
                    scope.selecting ? scope.selectorReads : undefined,
                ),
            );
        }
        case "private":
            return as(
                this.privateRead(
                    this.boxed(object(link.object, link.optional), node),
                    link.name,
                    scope,
                    node,
                ),
            );
        case "element": {
            this.dynamicReceiver(link.object, "An optional element read", node);
            const target = this.presentNativeOperand(
                object(link.object, link.optional),
                node,
            );
            const record = structOf(target.held);
            if (record !== undefined) {
                const at = constantIndex(link.index);
                if (at !== undefined && this.structField(record, String(at))) {
                    const field = this.nativeField(record, String(at), node);
                    return as({
                        cpp: `${asOperand(target, CPP_PRECEDENCE.postfix)}->${field.cpp}`,
                        held: field.held,
                    });
                }
                const idx = this.spell(link.index, scope);
                return as(
                    this.recordRead(
                        record,
                        target.cpp,
                        idx.cpp,
                        idx.held,
                        this.heldOf(link),
                        node,
                    ),
                );
            }
            const elements = indexedElements(target.held);
            if (elements) {
                const index = this.numeric(this.spell(link.index, scope), node);
                return as(
                    this.absentFunction(link, elements, target.cpp, index) ??
                        this.nativeElement(
                            target.cpp,
                            index,
                            elements,
                            this.heldOf(link),
                            node,
                        ),
                );
            }
            return as(
                this.elementRead(target, this.spell(link.index, scope), node),
            );
        }
        case "call": {
            const callee = link.callee;
            switch (callee.kind) {
                case "method": {
                    // An engine object's method returning nothing
                    // (`handle?.update(dt)`): the engine's statement once
                    // the receiver is there; the link is undefined.
                    const stored = this.storage.representation(callee.receiver);
                    const engineObject =
                        stored.kind === "handle"
                            ? stored.handle
                            : stored.kind === "resource"
                              ? stored.resource
                              : (this.engineTypeOf(callee.receiver) ??
                                this.presentEngineTypeOf(callee.receiver));
                    if (
                        engineObject === "light" &&
                        callee.name === "_bumpLightVersion"
                    ) {
                        const receiver = object(
                            callee.receiver,
                            callee.optional,
                        );
                        statements.push({
                            run: `static_cast<void>(${receiver.cpp});`,
                        });
                        return as({
                            cpp: UNDEFINED_VALUE_CPP,
                            held: "value",
                        });
                    }
                    if (
                        engineObject &&
                        undefinedOnly(link.type) &&
                        !link.optional
                    ) {
                        const receiver = object(
                            callee.receiver,
                            callee.optional,
                        );
                        const operand: EngineOperand = {
                            cpp: this.convertSpelled(
                                receiver,
                                heldHandle(engineObject),
                                node,
                            ),
                            expression: callee.receiver,
                            handle: engineObject,
                        };
                        statements.push({
                            run: this.engine(node, scope).method(
                                operand,
                                callee.name,
                                link.arguments.map((argument) => {
                                    if (argument.spread)
                                        refuseEngine(
                                            argument.value.node,
                                            "A spread argument of an engine object's method is not spelled.",
                                        );
                                    return this.engineOperand(
                                        argument.value,
                                        scope,
                                    );
                                }),
                                node,
                            ),
                        });
                        return as({
                            cpp: UNDEFINED_VALUE_CPP,
                            held: "value",
                        });
                    }
                    this.dynamicReceiver(
                        callee.receiver,
                        "An optional method call",
                        node,
                    );
                    const receiver = object(
                        callee.receiver,
                        callee.optional,
                        true,
                    );
                    const listener = structuralListenerName(
                        link,
                        this.engineProgram?.facts,
                    );
                    if (listener) {
                        return as(
                            this.intrinsicCall(
                                listener,
                                receiver,
                                link.arguments,
                                scope,
                                link,
                            ),
                        );
                    }
                    if (this.storage.uncalled(link)) {
                        statements.push({
                            run: `static_cast<void>(${receiver.cpp});`,
                        });
                        return as({
                            cpp: UNDEFINED_VALUE_CPP,
                            held: "value",
                        });
                    }
                    // A native class's method is always there.
                    const struct = structOf(
                        this.unwrapNativeHeld(receiver.held),
                    );
                    if (
                        !link.optional ||
                        (struct !== undefined &&
                            this.structClass(struct)?.methods.has(callee.name))
                    )
                        return as(
                            this.methodCall(
                                receiver,
                                callee.receiver,
                                callee.name,
                                link.arguments,
                                scope,
                                link,
                            ),
                        );
                    // `o.m?.()`: the method value is tested, then called on `o`;
                    // a native closure a native struct's field holds,
                    // reading no `this`, directly.
                    const method = presentPast(
                        hold(this.propertyRead(receiver, callee.name, node)),
                    );
                    const closure = closureOf(method.held);
                    if (
                        closure !== undefined &&
                        this.withSelf.has(this.closureFunction(closure))
                    )
                        return as(
                            this.literalMethodCall(
                                this.closureFunction(closure),
                                receiver,
                                callee.name,
                                link.arguments,
                                scope,
                                node,
                            ),
                        );
                    if (
                        closure !== undefined ||
                        functionRefOf(method.held) !== undefined
                    )
                        return as(
                            this.valueCall(method, link.arguments, scope, node),
                        );
                    const { operands, array } = this.dynamicCallArguments(
                        link.arguments,
                        scope,
                        node,
                    );
                    return as({
                        cpp: `bbl::ir::call(${this.boxed(method, node)}, ${this.methodReceiver(link, receiver, node)}, ${array(operands.map((operand) => operand.cpp))})`,
                        held: "value",
                    });
                }
                case "value": {
                    const closure = localClosure(callee.value, scope.function);
                    if (closure)
                        return as(
                            this.call(
                                {
                                    ...link,
                                    optional: false,
                                    callee: {
                                        kind: "function",
                                        function: closure,
                                    },
                                },
                                scope,
                            ),
                        );
                    return as(
                        this.valueCall(
                            object(callee.value, link.optional),
                            link.arguments,
                            scope,
                            node,
                        ),
                    );
                }
                case "keyed-method": {
                    const receiver = object(
                        callee.receiver,
                        callee.optional,
                        true,
                    );
                    if (!link.optional)
                        return as(
                            this.keyedCall(
                                receiver,
                                callee.key,
                                link.arguments,
                                scope,
                                node,
                            ),
                        );
                    const method = presentPast(
                        hold(
                            this.elementRead(
                                receiver,
                                this.spell(callee.key, scope),
                                node,
                            ),
                        ),
                    );
                    const { operands, array } = this.dynamicCallArguments(
                        link.arguments,
                        scope,
                        node,
                    );
                    return as({
                        cpp: `bbl::ir::call(${this.boxed(method, node)}, ${nativeHeld(this.unwrapNativeHeld(receiver.held)) ? UNDEFINED_VALUE_CPP : this.boxed(receiver, node)}, ${array(operands.map((operand) => operand.cpp))})`,
                        held: "value",
                    });
                }
                case "private": {
                    const receiver = object(
                        callee.receiver,
                        callee.optional,
                        true,
                    );
                    if (!link.optional || callee.name.member.kind === "method")
                        return as(
                            this.privateMethodCall(
                                receiver,
                                callee.name,
                                link.arguments,
                                scope,
                                node,
                            ),
                        );
                    // `o.#f?.()`: the field's or getter's value is tested, then called on `o`.
                    const self = this.boxed(receiver, node);
                    const method = presentPast(
                        hold(this.privateRead(self, callee.name, scope, node)),
                    );
                    const { operands, array } = this.dynamicCallArguments(
                        link.arguments,
                        scope,
                        node,
                    );
                    return as({
                        cpp: `bbl::ir::call(${this.boxed(method, node)}, ${self}, ${array(operands.map((operand) => operand.cpp))})`,
                        held: "value",
                    });
                }
                case "intrinsic": {
                    // An engine operation a chain's link calls (`pickSprite2D(...)?.spriteIndex`).
                    const engineName = engineCallName(link);
                    if (engineName !== undefined)
                        return as(this.engineCall(engineName, link, scope));
                    return as(
                        this.intrinsicCall(
                            callee.name,
                            callee.receiver &&
                                object(callee.receiver, callee.optional, true),
                            link.arguments,
                            scope,
                            link,
                        ),
                    );
                }
                default:
                    return this.spell(link, scope);
            }
        }
        default:
            return this.spell(link, scope);
    }
}
