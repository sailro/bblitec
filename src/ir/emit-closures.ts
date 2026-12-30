/**
 * The C++ of function values: closures, their environments, and the native
 * callbacks made of them.
 */
import ts from "typescript";
import {
    optionalOf,
    closureOf,
    elementsOf,
    functionRefOf,
    heldEquals,
    structOf,
    variantOf,
    type Held,
    type NativeCallbackSpec,
} from "./intrinsics.js";
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrParameter,
} from "./model.js";
import { refuse } from "./refusal.js";
import { functionIndex } from "./storage.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    unboxedTypes,
    held,
    dynamicInvoker,
    type Spelled,
    type Scope,
    UNDEFINED_VALUE_CPP,
} from "./emit-spelled.js";

/** The function a native closure calls, by its index in the program. */
export function closureFunction(
    this: ProgramEmitter,
    index: number,
): IrFunction {
    return this.program.functions[index]!;
}

/** Registers and returns the nominal environment struct name `env_N` for `fn`. */
export function closureEnvType(this: ProgramEmitter, fn: IrFunction): string {
    const index = functionIndex(this.program, fn);
    this.usedClosureEnvs.add(index);
    return `env_${index}`;
}

/** What `fn` captured, read back from its environment struct at `env` in the order its body takes them. */
export function closureEnvArgs(
    this: ProgramEmitter,
    fn: IrFunction,
    env: string,
    access: "->" | "." = "->",
): string[] {
    const count =
        this.cellCaptures(fn).length +
        (this.withSelf.has(fn) && this.lexicalThis(fn) ? 1 : 0);
    return Array.from(
        { length: count },
        (_, index) => `${env}${access}c${index}`,
    );
}

/**
 * A callback native code calls directly (`directCallback`): a lambda of
 * an element held as `element` (undefined where none is given) and its
 * index, calling `fn`'s definition, its result held as `result`
 * (`truthy`: its truthiness; `void`: dropped).
 */
export function directLambda(
    this: ProgramEmitter,
    fn: IrFunction,
    element: Held | undefined,
    result: Held | "truthy",
    scope: Scope,
    node: ts.Node,
    // What the second parameter is given: an index, a comparator's other
    // element, or a map's key.
    second: Held = "number",
    // For reduce/reduceRight: `(acc, element, index)` signature.
    accumulator?: Held,
    // Whether the elements are an array's, whose slots may be empty.
    slots = false,
): string {
    const receiver =
        this.withSelf.has(fn) && !this.lexicalThis(fn)
            ? [UNDEFINED_VALUE_CPP]
            : [];
    // A callback that holds undefined, or reads its number so, is given
    // the slot, which an empty one has no element for.
    const taker = fn.parameters[accumulator === undefined ? 0 : 1]?.local;
    const given =
        slots &&
        element &&
        (structOf(element) === undefined || this.absentIsNull(element))
            ? this.slotElement(taker, element, node)
            : undefined;
    const elementType =
        given !== undefined
            ? `bbl::js::ElementSlot<${this.heldType(element!)}>`
            : element
              ? `const ${this.heldType(element)}&`
              : "const bbl::ir::Value&";
    if (accumulator !== undefined) {
        const parameters = fn.parameters.map((parameter, index) => {
            const kind = this.localHeld(parameter.local);
            if (index === 0)
                return this.convert("acc", accumulator, kind, node);
            if (index === 1)
                return given !== undefined
                    ? given
                    : element
                      ? this.convert("element", element, kind, node)
                      : this.undefinedAs(kind, node);
            return this.convert("index", "number", kind, node);
        });
        const call = `${this.functionNames.get(fn)!}(${[...this.environment(fn, scope, node), ...receiver, ...parameters].join(", ")})`;
        const returned = held(this.resultRepresentation(fn));
        const target = result === "truthy" ? accumulator : result;
        const body =
            target === "void"
                ? `${call};`
                : `return ${this.convert(call, returned, target, node)};`;
        return `[&]([[maybe_unused]] const ${this.heldType(accumulator)}& acc, [[maybe_unused]] ${elementType} element, [[maybe_unused]] double index) { ${body} }`;
    }
    const parameters = fn.parameters.map((parameter, index) => {
        const kind = this.localHeld(parameter.local);
        return index === 1
            ? this.convert("index", second, kind, node)
            : given !== undefined
              ? given
              : element
                ? this.convert("element", element, kind, node)
                : this.undefinedAs(kind, node);
    });
    const call = `${this.functionNames.get(fn)!}(${[...this.environment(fn, scope, node), ...receiver, ...parameters].join(", ")})`;
    const returned = held(this.resultRepresentation(fn));
    const body =
        result === "void"
            ? `${call};`
            : `return ${result === "truthy" ? this.truthy({ cpp: call, held: returned }).cpp : this.convert(call, returned, result, node)};`;
    return `[&]([[maybe_unused]] ${elementType} element, [[maybe_unused]] ${second === "number" ? "double" : `const ${this.heldType(second)}&`} index) { ${body} }`;
}

/**
 * An `ElementSlot` named `element` as the callback parameter `local`
 * takes it, an empty one as undefined; undefined where the parameter
 * holds no undefined, and takes the element.
 */
export function slotElement(
    this: ProgramEmitter,
    local: IrLocal | undefined,
    element: Held,
    node: ts.Node,
): string | undefined {
    if (!local) return "";
    const kind = this.localHeld(local);
    if (this.storage.unread(local)) return this.unreadArgument(kind, node);
    if (heldEquals(kind, element))
        return element === "number" && this.storage.lenientLocal(local)
            ? "element.number()"
            : this.refusesHole(local, element)
              ? "element.present()"
              : undefined;
    const absent = (variantOf(kind) ?? optionalOf(kind))?.absent;
    return kind === "value" || absent === "undefined" || absent === "both"
        ? this.convert(
              "element.optional()",
              { kind: "optional", absent: "undefined", value: element },
              kind,
              node,
          )
        : undefined;
}

/** The cells (and the receiver of an arrow function) a function takes from its creator's or caller's scope. */
export function environment(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
    node: ts.Node,
): string[] {
    const cells = this.cellCaptures(fn).map((local) => {
        if (!scope.visible.has(local))
            refuse(
                node,
                `'${local.name}', which '${fn.name || "a function"}' captures, is not in scope here.`,
            );
        return this.localName(local);
    });
    if (this.withSelf.has(fn) && this.lexicalThis(fn)) {
        if (!scope.self)
            refuse(
                node,
                `${fn.name || "A function"} reads an enclosing \`this\` that is not in scope.`,
            );
        cells.push("self");
    }
    return cells;
}

/**
 * A defaulted parameter's dynamic argument (`bbl::ir::present`):
 * absent where it is undefined, else held as the parameter is, a value
 * held other than unboxed converted as an undefaulted one is.
 */
export function presentArgument(
    this: ProgramEmitter,
    value: string,
    kind: Held,
    node: ts.Node,
    nothing = false,
): string {
    const type = this.heldType(kind);
    // Undefined, where no function reaches the argument.
    if (nothing && !this.isDynamicBoxable(kind))
        return `bbl::ir::present<${type}>(${value}, [&](const bbl::ir::Value& given) { return ${this.absentNative("given", kind, node)}; })`;
    return kind === "value" || unboxedTypes.has(kind)
        ? `bbl::ir::present<${type}>(${value})`
        : `bbl::ir::present<${type}>(${value}, [&](const bbl::ir::Value& given) { return ${this.convert("given", "value", kind, node)}; })`;
}

/** A call of `fn`'s definition with dynamic arguments: each unboxed to its parameter. */
export function dynamicArguments(
    this: ProgramEmitter,
    parameters: readonly IrParameter[],
    values: string,
): string[] {
    return parameters.map((parameter, index) => {
        const kind = this.localHeld(parameter.local);
        if (parameter.rest) {
            const rest = `bbl::js::Array<bbl::ir::Value>(${values}.begin() + std::min<std::ptrdiff_t>(${index}, std::ssize(${values})), ${values}.end())`;
            const element = elementsOf(kind);
            return element
                ? `bbl::ir::native_from_projected<${this.heldType(element)}>(${rest}, [&](const bbl::ir::Value& given, double) { return ${this.convert("given", "value", element, parameter.local.declaration)}; })`
                : this.convert(
                      `bbl::ir::Value(${rest})`,
                      "value",
                      kind,
                      parameter.local.declaration,
                  );
        }
        const value = `bbl::ir::argument(${values}, ${index})`;
        return parameter.initializer
            ? this.presentArgument(value, kind, parameter.local.declaration)
            : this.convert(value, "value", kind, parameter.local.declaration);
    });
}

/** Converts one native callback argument to `kind`, using `given.boxed` when boxing an escaped parameter. */
export function nativeCallbackArg(
    this: ProgramEmitter,
    given: NativeCallbackSpec["args"][number] | undefined,
    kind: Held,
    node: ts.Node,
): string {
    if (!given) return this.undefinedAs(kind, node);
    if (kind === "value" && given.boxed !== undefined) return given.boxed;
    return this.convertSpelled(given, kind, node);
}

/**
 * Wraps a native closure (`heldClosure`) as a GC-traced
 * `bbl::js::make_closure(env, [](auto& environment, ...params) { ... })`
 * calling `fn` directly without `bbl::ir::Function` or `Array<Value>` boxing.
 */
export function nativeClosureCallback(
    this: ProgramEmitter,
    fn: IrFunction,
    envCpp: string,
    spec: NativeCallbackSpec,
    node: ts.Node,
): string {
    const fnName = this.functionNames.get(fn)!;
    const receiver =
        this.withSelf.has(fn) && !this.lexicalThis(fn)
            ? [UNDEFINED_VALUE_CPP]
            : [];
    const envArgs = this.closureEnvArgs(fn, "environment", ".");
    const callArgs = fn.parameters.map((parameter, index) => {
        const kind = this.localHeld(parameter.local);
        const given = spec.args[index];
        if (parameter.initializer) {
            if (!given) return "std::nullopt";
            const defaulted = this.defaultedArgument(given.held, kind, node);
            return defaulted.spell(
                this.nativeCallbackArg(given, defaulted.as, node),
            );
        }
        return this.nativeCallbackArg(given, kind, node);
    });
    return this.nativeCallbackClosure(
        envCpp,
        `${fnName}(${[...envArgs, ...receiver, ...callArgs].join(", ")})`,
        held(this.resultRepresentation(fn)),
        spec,
        node,
    );
}

/** Wraps a `bbl::js::FunctionRef<R(Args...)>` as a C++ `bbl::js::Closure` callback. */
export function nativeFunctionRefCallback(
    this: ProgramEmitter,
    fnRef: NonNullable<ReturnType<typeof functionRefOf>>,
    fnCpp: string,
    value: IrExpression | undefined,
    spec: NativeCallbackSpec,
    node: ts.Node,
): string {
    const taken =
        (value && this.storage.parametersOf(value)) ?? Number.POSITIVE_INFINITY;
    const callArgs = fnRef.parameters.map((paramKind, index) =>
        index >= taken
            ? this.unreadArgument(paramKind, node)
            : this.nativeCallbackArg(spec.args[index], paramKind, node),
    );
    return this.nativeCallbackClosure(
        fnCpp,
        `environment(${callArgs.join(", ")})`,
        fnRef.result,
        spec,
        node,
    );
}

/**
 * The `bbl::js::make_closure` over `envCpp` whose body is `invoke`
 * (reading `environment`), its `returned` value as `spec.result` asks.
 */
export function nativeCallbackClosure(
    this: ProgramEmitter,
    envCpp: string,
    invoke: string,
    returned: Held,
    spec: NativeCallbackSpec,
    node: ts.Node,
): string {
    const paramsCpp = [
        "[[maybe_unused]] auto& environment",
        ...spec.params.map(
            (param) => `[[maybe_unused]] ${param.type} ${param.name}`,
        ),
    ].join(", ");
    if (spec.result === "boolean")
        return `bbl::js::make_closure(${envCpp}, [](${paramsCpp}) -> bool { return ${this.truthy({ cpp: invoke, held: returned }).cpp}; })`;
    if (spec.result !== undefined && spec.result !== "void")
        return `bbl::js::make_closure(${envCpp}, [](${paramsCpp}) -> ${this.heldType(spec.result)} { return ${this.convert(invoke, returned, spec.result, node)}; })`;
    return `bbl::js::make_closure(${envCpp}, [](${paramsCpp}) { ${this.convert(invoke, returned, "void", node)}; })`;
}

/** Whether a value held as `kind` wraps as a native callback (`nativeCallbackOf`). */
export function isNativeCallable(this: ProgramEmitter, kind: Held): boolean {
    return closureOf(kind) !== undefined || functionRefOf(kind) !== undefined;
}

/** A native closure or `FunctionRef` value as the callback `spec` asks for. */
export function nativeCallbackOf(
    this: ProgramEmitter,
    callee: {
        readonly cpp: string;
        readonly held: Held;
        readonly value?: IrExpression | undefined;
    },
    spec: NativeCallbackSpec,
    node: ts.Node,
): string {
    const closure = closureOf(callee.held);
    return closure !== undefined
        ? this.nativeClosureCallback(
              this.closureFunction(closure),
              callee.cpp,
              spec,
              node,
          )
        : this.nativeFunctionRefCallback(
              functionRefOf(callee.held)!,
              callee.cpp,
              callee.value,
              spec,
              node,
          );
}

/** Whether `fn` emits a tag symbol and `make_tagged_closure` (closed or speculative). */
export function isTaggedClosure(this: ProgramEmitter, fn: IrFunction): boolean {
    return (
        this.storage.closedMethodClosure(fn) ||
        this.storage.speculativeClosure(fn) ||
        this.storage.boxedFunction(fn)
    );
}

/**
 * A function value: a `bbl::ir::Function` whose environment holds the
 * function's cells (and an arrow's receiver), calling its definition.
 */
export function closure(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
    node: ts.Node,
): Spelled {
    if (fn.owner)
        return refuse(node, "A method read as a value is not spelled here.");
    const environment = this.environment(fn, scope, node);
    const tagged = this.isTaggedClosure(fn);
    const useNominalEnv = tagged || environment.length > 0;
    const envType = useNominalEnv ? this.closureEnvType(fn) : "std::tuple<>";
    const invoker = dynamicInvoker(this.dynamicCallBody(fn, node));
    const makeClosure = tagged
        ? `bbl::js::make_tagged_closure(&${this.functionNames.get(fn)!}_tag, ${envType}{${environment.join(", ")}}, ${invoker})`
        : `bbl::js::make_closure(${envType}{${environment.join(", ")}}, ${invoker})`;
    return {
        cpp: `bbl::ir::Value(bbl::ir::Function(${makeClosure}))`,
        held: "value",
    };
}

/**
 * The function `expression` makes, held as `kind`: natively, or as a
 * dynamic value. One `borrowed` by a call that only calls it
 * (`onlyCalled`) reads what it captures where it is.
 */
export function nativeClosure(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "closure" },
    kind: Held,
    scope: Scope,
    borrowed = false,
): Spelled {
    const { node } = expression;
    const fnRef = functionRefOf(kind);
    if (fnRef !== undefined) {
        const fn = expression.function;
        if (this.withSelf.has(fn))
            return refuse(
                node,
                "A native FunctionRef closure reads no `this`.",
            );
        const fnName = this.functionNames.get(fn)!;
        const envValues = this.environment(fn, scope, node);
        const fnRefType = this.heldType(kind);
        const retType = this.heldType(fnRef.result);
        const paramDecls = fnRef.parameters.map(
            (param, index) =>
                `[[maybe_unused]] ${this.heldType(param)} a${index}`,
        );
        const callArgs = fn.parameters.map((parameter, index) => {
            const paramKind = this.localHeld(parameter.local);
            const fromKind = fnRef.parameters[index]!;
            if (parameter.initializer) {
                const defaulted = this.defaultedArgument(
                    fromKind,
                    paramKind,
                    node,
                );
                return defaulted.spell(
                    this.convert(`a${index}`, fromKind, defaulted.as, node),
                );
            }
            return this.convert(`a${index}`, fromKind, paramKind, node);
        });
        const fnResult = held(this.resultRepresentation(fn));
        const envArgs = borrowed
            ? envValues
            : envValues.map((_, i) => `env->c${i}`);
        const invoke = `${fnName}(${[...envArgs, ...callArgs].join(", ")})`;
        const retStmt =
            fnRef.result === "void"
                ? `${this.convert(invoke, fnResult, "void", node)};`
                : `return ${this.unreadResult(fn.returnType, { cpp: invoke, held: fnResult }, fnRef.result) ?? this.convert(invoke, fnResult, fnRef.result, node)};`;
        if (envValues.length === 0) {
            const trampoline = `+[](${["[[maybe_unused]] void*", ...paramDecls].join(", ")}) -> ${retType} { ${retStmt} }`;
            return {
                cpp: `${fnRefType}::stateless(${trampoline})`,
                held: kind,
            };
        }
        if (borrowed)
            return {
                cpp: `bbl::js::borrow_function<${fnRefType}>([&](${paramDecls.join(", ")}) -> ${retType} { ${retStmt} })`,
                held: kind,
            };
        const envType = this.closureEnvType(fn);
        const trampoline = `+[](${["void* raw_env", ...paramDecls].join(", ")}) -> ${retType} { auto* env = static_cast<${envType}*>(raw_env); ${retStmt} }`;
        return {
            cpp: `${fnRefType}::make(${envType}{${envValues.join(", ")}}, ${trampoline})`,
            held: kind,
        };
    }
    if (closureOf(kind) === undefined)
        return this.closure(expression.function, scope, node);
    if (
        this.withSelf.has(expression.function) &&
        this.lexicalThis(expression.function)
    )
        return refuse(node, "A native arrow function reads no `this`.");
    return {
        cpp: `${this.heldType(kind)}{${this.environment(expression.function, scope, node).join(", ")}}`,
        held: kind,
    };
}

/** `return` of what a call gives, held as `result`, as a dynamic value. */
export function returnedValue(
    this: ProgramEmitter,
    cpp: string,
    result: Held,
    node: ts.Node,
): string {
    return `return ${this.convert(cpp, result, "value", node)};`;
}
