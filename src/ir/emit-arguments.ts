/**
 * The C++ of the arguments of a call: spreads, defaults and the arguments
 * passed past or short of a function's parameters.
 */
import ts from "typescript";
import { chainedLiteral } from "../cpp-in-place.js";
import {
    optionalOf,
    elementsOf,
    heldEquals,
    structOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrArgument,
    IrClosedMethodTarget,
    IrExpression,
    IrFunction,
    IrParameter,
} from "./model.js";
import { refuse } from "./refusal.js";
import { unview } from "./engine.js";
import { constantOf } from "./constant-folding.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    literalValuesCpp,
    held,
    type Spelled,
    type Operand,
    type Scope,
} from "./emit-spelled.js";

/** A value a call is given (`givenArguments`). */
interface GivenArgument {
    /** The argument giving it, and its place among the call's. */
    readonly argument: IrArgument;
    readonly from: number;
    /** Where the argument is spread, the value read off the C++ of what it spreads. */
    readonly lane?: (object: string) => Spelled;
}

/** How a call gives a defaulted parameter an argument (`defaultedArgument`). */
interface DefaultedArgument {
    /** What the argument is converted to before `spell`. */
    readonly as: Held;
    /** Whether its representation holds no undefined: the default is never taken. */
    readonly present: boolean;
    /** The parameter's `std::optional`, from the argument held as `as`. */
    readonly spell: (cpp: string) => string;
}

/** The body calling `fn` from a dynamic call: its cells of `environment`, its parameters of `arguments`. */
export function dynamicCallBody(
    this: ProgramEmitter,
    fn: IrFunction,
    node: ts.Node,
): string {
    const receiver =
        this.withSelf.has(fn) && !this.lexicalThis(fn) ? ["self_"] : [];
    const fnName = this.functionNames.get(fn)!;
    if (!this.storage.reachable(fn))
        return 'throw bbl::ir::Unsupported("Unreachable closure invoked.");';
    if (
        (this.storage.closedMethodOnly(fn) ||
            this.storage.neverCalledDynamically(fn)) &&
        (!this.storage.speculativeClosure(fn) ||
            this.hasUnboxableNativeSignature(fn) ||
            this.storage.settled(fn) !== undefined)
    )
        return `throw bbl::ir::Unsupported("Non-dynamically-called closure invoked dynamically. (${fnName})");`;
    return this.returnedValue(
        `${fnName}(${[
            ...this.closureEnvArgs(fn, "environment", "."),
            ...receiver,
            ...this.dynamicArguments(fn.parameters, "arguments"),
        ].join(", ")})`,
        held(this.resultRepresentation(fn)),
        node,
    );
}

// ── calls ─────────────────────────────────────────────────────────

/**
 * Each value the spread of `argument`, held natively, gives of what
 * `object` spells it: a tuple struct's lanes, or the elements of an array
 * the type says the length of, an optional one's undefined past its end.
 */
export function spreadLanes(
    this: ProgramEmitter,
    argument: IrExpression,
): readonly ((object: string) => Spelled)[] | undefined {
    const kind = this.unwrapNativeHeld(this.heldOf(argument));
    const { node } = argument;
    const id = structOf(kind);
    if (id !== undefined) {
        const { length } = this.nativeStruct(id);
        return length === undefined
            ? undefined
            : Array.from({ length }, (_, index) => {
                  const field = this.nativeField(id, String(index), node);
                  return (object) => ({
                      cpp: `${object}->${field.cpp}`,
                      held: field.held,
                  });
              });
    }
    const elements = elementsOf(kind);
    return (
        elements &&
        this.storage.spreadLanes(argument)?.map(
            ({ optional }, index) =>
                (object) =>
                    this.nativeElement(
                        object,
                        String(index),
                        elements,
                        optional && !optionalOf(elements)
                            ? {
                                  kind: "optional",
                                  absent: "undefined",
                                  value: elements,
                              }
                            : elements,
                        node,
                    ),
        )
    );
}

/**
 * Whether every spread argument in `args` can be expanded directly into
 * `parameters` without boxing: its lanes each into one of them
 * (`spreadLanes`), or its elements into a rest parameter's.
 */
export function canExpandTupleSpreads(
    this: ProgramEmitter,
    parameters: readonly IrParameter[],
    args: readonly IrArgument[],
): boolean {
    const restAt = parameters.findIndex((parameter) => parameter.rest);
    const given = this.givenArguments(args, restAt);
    return (
        given !== undefined &&
        (restAt < 0 || !given.slice(restAt).some((each) => each.lane))
    );
}

/**
 * The values a call's arguments give, in order: an argument, or each
 * lane of a spread one (`spreadLanes`), whole where it starts in the
 * rest parameter at `restAt`. Undefined where a spread one's lanes are
 * not known.
 */
export function givenArguments(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    restAt = -1,
): GivenArgument[] | undefined {
    const given: GivenArgument[] = [];
    for (const [from, argument] of args.entries()) {
        if (!argument.spread || (restAt >= 0 && given.length >= restAt)) {
            given.push({ from, argument });
            continue;
        }
        const lanes = this.spreadLanes(argument.value);
        if (!lanes) return undefined;
        for (const lane of lanes) given.push({ from, argument, lane });
    }
    return given;
}

/** What a spread argument's lanes are read off, and whether they take it bound: each would evaluate it again. */
export function spreadOperand(
    this: ProgramEmitter,
    argument: IrExpression,
    scope: Scope,
): { readonly tuple: Operand; readonly once: boolean } {
    const tuple = this.presentNativeOperand(
        this.operand(argument, scope),
        argument.node,
    );
    return { tuple, once: !tuple.local || tuple.effects };
}

/**
 * How a call gives a defaulted parameter held as `paramKind` an argument
 * held as `argHeld`: absent where the argument is undefined, whatever
 * representation holds the undefined. `given` is an argument known only
 * to be the null constant, which is no undefined; `nothing`, one that
 * holds no object where it is dynamic (`presentArgument`).
 */
export function defaultedArgument(
    this: ProgramEmitter,
    argHeld: Held,
    paramKind: Held,
    node: ts.Node,
    { isNull = false, nothing = false } = {},
): DefaultedArgument {
    const type = this.heldType(paramKind);
    const engaged = (cpp: string): string => `std::optional<${type}>(${cpp})`;
    const present: DefaultedArgument = {
        as: paramKind,
        present: true,
        spell: engaged,
    };
    const dynamic: DefaultedArgument = {
        as: "value",
        present: false,
        spell: (cpp) => this.presentArgument(cpp, paramKind, node, nothing),
    };
    /** Read as it is held, absent where it holds undefined, else converted. */
    const tested: DefaultedArgument = {
        as: argHeld,
        present: false,
        spell: (cpp) => {
            const given = this.temporary();
            const absent = this.nullish(
                { cpp: given, held: argHeld },
                "undefined",
            );
            return `[&](const ${this.heldType(argHeld)}& ${given}) -> std::optional<${type}> { if (${absent.cpp}) return std::nullopt; return std::optional<${type}>(std::in_place, ${this.convert(given, argHeld, paramKind, node)}); }(${cpp})`;
        },
    };
    if (isNull) return present;
    if (typeof argHeld === "string")
        switch (argHeld) {
            case "value":
            case "void":
                return dynamic;
            case "json":
                return tested;
            case "number":
            case "string":
            case "boolean":
            case "bigint":
            case "dataview":
                return present;
        }
    switch (argHeld.kind) {
        case "optional":
            if (argHeld.absent === "null") return present;
            if (heldEquals(argHeld.value, paramKind))
                return { as: argHeld, present: false, spell: (cpp) => cpp };
            if (heldEquals(argHeld, paramKind))
                return {
                    as: argHeld,
                    present: false,
                    spell: (cpp) =>
                        `bbl::ir::present_optional_argument(${cpp})`,
                };
            return dynamic;
        case "variant":
            return argHeld.absent === "undefined" || argHeld.absent === "both"
                ? tested
                : present;
        // A struct reference to none reaches the prologue, which takes
        // the default there (`parameterPrologue`). A function declared
        // without a value is none until it is set, and a call of it
        // finds no function.
        case "struct":
        case "closure":
        case "function-ref":
        case "handle":
        case "array":
        case "map":
        case "entry":
        case "set":
        case "dictionary":
        case "typed":
        case "promise":
            return present;
    }
}

/**
 * A direct call's arguments in its callee's parameters: a default's
 * absence, a rest array, undefined for a missing one; extra arguments
 * are evaluated and dropped.
 */
export function callArguments(
    this: ProgramEmitter,
    parameters: readonly IrParameter[],
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): {
    readonly operands: Operand[];
    readonly spell: (values: string[]) => string[];
    readonly bindOnce?: ReadonlySet<number>;
} {
    const operands: Operand[] = [];
    const slots: ((values: string[]) => string)[] = [];
    const bindOnce = new Set<number>();
    const take = (
        argument: IrArgument,
        kind: Held,
        reference = false,
        called = false,
    ): number => {
        const made = unview(argument.value);
        if (
            called &&
            made.kind === "closure" &&
            !this.withSelf.has(made.function)
        ) {
            operands.push(
                this.operandOf(
                    made,
                    this.nativeClosure(made, kind, scope, true),
                ),
            );
            return operands.length - 1;
        }
        const spelled = this.operand(argument.value, scope);
        const cpp = this.converted(spelled, kind, argument.value.node);
        operands.push({
            ...spelled,
            cpp: reference
                ? this.referenceArgument(spelled, cpp, this.heldType(kind))
                : cpp,
            held: kind,
        });
        return operands.length - 1;
    };
    const restAt = parameters.findIndex((parameter) => parameter.rest);
    const given =
        this.givenArguments(args, restAt) ??
        refuse(node, "A spread argument is not spelled yet.");
    // The operand each argument read by lanes is, evaluated where it
    // stands among the others.
    const tuples = new Map<number, number>();
    const whole = new Set(
        given.filter(({ lane }) => !lane).map(({ from }) => from),
    );
    let reached = 0;
    const reach = (end: number): void => {
        for (; reached < end; reached++) {
            const { value, spread } = args[reached]!;
            if (!spread || whole.has(reached)) continue;
            const { tuple, once } = this.spreadOperand(value, scope);
            if (once) bindOnce.add(operands.length);
            tuples.set(reached, operands.length);
            operands.push(tuple);
        }
    };
    // A call giving each defaulted parameter of a function whose body
    // takes them bound (`boundDefaults`) as it holds it, or nothing,
    // calls the body: with the default, a constant, for nothing.
    const defaulted = parameters.find((parameter) => parameter.initializer);
    let body =
        defaulted !== undefined && this.boundDefaults(defaulted.local.function);
    const absent = (parameter: IrParameter, kind: Held): string =>
        body && parameter.initializer
            ? `${this.heldType(kind)}(${this.expression(parameter.initializer, kind, scope)})`
            : "std::nullopt";
    let next = 0;
    for (const parameter of parameters) {
        if (parameter.rest) {
            reach(args.length);
            const rest = given
                .slice(next)
                .map(({ argument, lane }) =>
                    lane
                        ? refuse(
                              node,
                              "A tuple spread across a rest parameter is not spelled yet.",
                          )
                        : argument,
                );
            next = given.length;
            const kind = this.localHeld(parameter.local);
            if (rest.some((each) => each.spread)) {
                const list = operands.length;
                operands.push(
                    this.operandOf(
                        {
                            kind: "array",
                            elements: rest,
                            type: parameter.local.type,
                            node,
                        },
                        this.listOf(rest, kind, scope),
                    ),
                );
                slots.push((values) => values[list]!);
                continue;
            }
            const element = elementsOf(kind) ?? "value";
            const indices = rest.map((each) => take(each, element));
            slots.push((values) => {
                const given = indices.map((index) => values[index]!);
                return elementsOf(kind) === undefined
                    ? `bbl::ir::make_array(${literalValuesCpp(given)})`
                    : `${this.heldType(kind)}{${given.join(", ")}}`;
            });
            continue;
        }
        const kind = this.localHeld(parameter.local);
        const item = given[next++];
        if (!item) {
            slots.push(() =>
                parameter.initializer
                    ? absent(parameter, kind)
                    : this.undefinedAs(kind, node),
            );
            continue;
        }
        reach(item.from + 1);
        const { argument, lane } = item;
        if (lane) {
            const tuple = tuples.get(item.from)!;
            if (parameter.initializer) body = false;
            const laneHeld = lane("").held;
            const defaulted = parameter.initializer
                ? this.defaultedArgument(laneHeld, kind, node)
                : undefined;
            slots.push((values) => {
                const converted = this.convertSpelled(
                    lane(values[tuple]!),
                    defaulted ? defaulted.as : kind,
                    argument.value.node,
                );
                return defaulted ? defaulted.spell(converted) : converted;
            });
            continue;
        }
        const constant = constantOf(argument.value);
        if (
            parameter.initializer &&
            constant !== undefined &&
            constant.value === undefined
        ) {
            slots.push(() => absent(parameter, kind));
            continue;
        }
        const defaulted = parameter.initializer
            ? this.defaultedArgument(this.heldOf(argument.value), kind, node, {
                  isNull: constant !== undefined && constant.value === null,
                  nothing: this.storage.holdsNothing(argument.value),
              })
            : undefined;
        const index = take(
            argument,
            defaulted ? defaulted.as : kind,
            this.referenceParameter(parameter),
            this.onlyCalled(parameter),
        );
        if (defaulted && !defaulted.present) body = false;
        slots.push((values) =>
            !defaulted
                ? values[index]!
                : body
                  ? `${this.heldType(kind)}(${values[index]!})`
                  : defaulted.spell(values[index]!),
        );
    }
    for (const { from, argument, lane } of given.slice(next)) {
        reach(from + 1);
        if (lane) continue;
        const op = this.operand(argument.value, scope);
        if (op.effects || (!op.constant && op.local === undefined)) {
            bindOnce.add(operands.length);
            operands.push(
                op.held === "void"
                    ? { ...op, cpp: this.boxed(op, node), held: "value" }
                    : op,
            );
        }
    }
    reach(args.length);
    return {
        operands,
        spell: (values) => slots.map((slot) => slot(values)),
        ...(bindOnce.size > 0 ? { bindOnce } : {}),
    };
}

/** Bind side-effectful or non-local surplus arguments in order, boxing void results. */
export function bindSurplusArguments(
    this: ProgramEmitter,
    rawArgs: readonly Operand[],
    paramCount: number,
    offset: number,
    node: ts.Node,
): {
    readonly operands: Operand[];
    readonly bindOnce: ReadonlySet<number> | undefined;
} {
    const bindOnce = new Set<number>();
    const operands = rawArgs.map((operand, index) => {
        if (
            index >= paramCount &&
            (operand.effects ||
                (!operand.constant && operand.local === undefined))
        ) {
            bindOnce.add(index + offset);
            if (operand.held === "void")
                return {
                    ...operand,
                    cpp: this.boxed(operand, node),
                    held: "value" as const,
                };
        }
        return operand;
    });
    return {
        operands,
        bindOnce: bindOnce.size > 0 ? bindOnce : undefined,
    };
}

/**
 * A dispatch's arguments after its receiver or callee, those past the
 * parameters of its target taking the fewest bound as surplus
 * (`bindSurplusArguments`): a branch whose target omits one spells none
 * of it, so one that runs code is evaluated once, before the dispatch.
 */
export function bindOmittedArguments(
    this: ProgramEmitter,
    rawArgs: readonly Operand[],
    targets: readonly IrClosedMethodTarget[],
    node: ts.Node,
): {
    readonly operands: Operand[];
    readonly bindOnce: ReadonlySet<number> | undefined;
} {
    return this.bindSurplusArguments(
        rawArgs,
        Math.min(
            ...targets.map(
                ({ fn }) => (this.targetReference(fn) ?? fn).parameters.length,
            ),
        ),
        1,
        node,
    );
}

/** Shift a `bindOnce` index set when leading operands (callee / receiver) are prepended. */
export function shiftBindOnce(
    this: ProgramEmitter,
    bindOnce: ReadonlySet<number> | undefined,
    offset: number,
): ReadonlySet<number> | undefined {
    if (!bindOnce || bindOnce.size === 0) return undefined;
    return new Set([...bindOnce].map((index) => index + offset));
}

/**
 * Arguments of a dynamic call, each boxed, and the `bbl::js::Array`
 * they make (their values as `sequenced` gives them): a spread
 * argument's iteration appended in its place.
 */
export function dynamicCallArguments(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): {
    readonly operands: Operand[];
    readonly array: (values: readonly string[]) => string;
} {
    const operands = args.map((argument): Operand => {
        const spelled = this.operand(argument.value, scope);
        const boxed = this.boxed(spelled, node);
        return {
            ...spelled,
            cpp: argument.spread ? this.spreadSnapshot(boxed) : boxed,
            held: "value",
            effects: spelled.effects || argument.spread,
        };
    });
    return {
        operands,
        array: (values) =>
            this.argumentPack(
                values.map((cpp, index) => ({
                    cpp,
                    spread: args[index]!.spread,
                    ...(cpp === operands[index]!.cpp &&
                    operands[index]!.awaitNode
                        ? { awaitNode: operands[index]!.awaitNode }
                        : {}),
                })),
            ),
    };
}

/** An array an operation flattens, its holes left out. */
export function withoutHoles(
    this: ProgramEmitter,
    list: Operand,
    node: ts.Node,
): Operand {
    const native = elementsOf(this.unwrapNativeHeld(list.held));
    return {
        cpp: native
            ? `bbl::js::array_without_holes(${this.presentNativeOperand(list, node).cpp})`
            : `bbl::ir::detail::without_holes(${this.boxed(list, node)})`,
        held: native ? this.unwrapNativeHeld(list.held) : "value",
        node: list.node,
        effects: list.effects,
        constant: false,
    };
}

/**
 * A spread argument's values, iterated where it stands: the arguments
 * after it run after its iteration, as JavaScript evaluates them.
 */
export function spreadSnapshot(this: ProgramEmitter, value: string): string {
    return `bbl::ir::Value(bbl::ir::collect(${value}))`;
}

/** Stack argument pack for dynamic calls (no heap Array unless a spread is present). */
export function argumentPack(
    this: ProgramEmitter,
    values: readonly {
        readonly cpp: string;
        readonly spread: boolean;
        readonly awaitNode?: ts.Node;
    }[],
): string {
    if (values.some((value) => value.spread)) return this.argumentArray(values);
    if (values.length === 0) return "bbl::ir::Args{}";
    return `std::array<bbl::ir::Value, ${values.length}>{${values.map((value) => value.cpp).join(", ")}}`;
}

/** A call's arguments (each a value's C++) as a `bbl::js::Array`, a spread's iteration appended. */
export function argumentArray(
    this: ProgramEmitter,
    values: readonly {
        readonly cpp: string;
        readonly spread: boolean;
        readonly awaitNode?: ts.Node;
    }[],
): string {
    if (!values.some((value) => value.spread))
        return `bbl::js::Array<bbl::ir::Value>{${values.map((value) => value.cpp).join(", ")}}`;
    return this.arrayOfValues(
        values,
        values.find((value) => value.awaitNode)?.awaitNode,
    );
}

/** A `bbl::js::Array` of values, a spread's iteration appended, in order. */
export function arrayOfValues(
    this: ProgramEmitter,
    values: readonly { readonly cpp: string; readonly spread: boolean }[],
    awaitNode: ts.Node | undefined,
): string {
    const chained = awaitNode
        ? undefined
        : chainedLiteral(
              "bbl::js::ArrayLiteral<bbl::ir::Value>()",
              values.map(({ cpp, spread }) =>
                  spread
                      ? `.spread(bbl::ir::collect(${cpp}))`
                      : `.with(${cpp})`,
              ),
          );
    if (chained) return chained;
    const array = this.temporary();
    return this.immediate(
        "bbl::js::Array<bbl::ir::Value>",
        {
            run: `bbl::js::Array<bbl::ir::Value> ${array}; ${values
                .map(({ cpp, spread }) =>
                    spread
                        ? `bbl::ir::append_spread(${array}, ${cpp});`
                        : `${array}.push_back(${cpp});`,
                )
                .join(" ")}`,
            value: array,
            made: true,
        },
        awaitNode,
    );
}
