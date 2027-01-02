/**
 * The C++ of functions: parameters and receivers, how each local is held and
 * captured, bodies, generators and the entry.
 */
import ts from "typescript";
import { indent, indentUnit, stringLiteral } from "../cpp-literals.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import {
    optionalOf,
    closureOf,
    entriesOf,
    formatHeld,
    functionRefOf,
    indexedElements,
    membersOf,
    structOf,
    typedOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrBlock,
    IrClass,
    IrExpression,
    IrFunction,
    IrLocal,
    IrParameter,
    IrPrivateName,
    IrRepresentation,
    IrStatement,
} from "./model.js";
import { localInitializer, isNullishConstant } from "./model.js";
import { refuse, refuseEngine } from "./refusal.js";
import { unview } from "./engine.js";
import {
    evaluatedOnceCpp,
    STORED_ENGINE_HANDLE_CPP,
    installEngineReadsCpp,
} from "./engine-dispatch.js";
import { statelessFunction } from "./effects.js";
import {
    leavesFunction,
    mayFallThrough,
    walker,
    walkFunction,
} from "./walk.js";
import { placed } from "./emit-statements.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    held,
    containerOf,
    identifier,
    type Spelled,
    type Operand,
    type Scope,
    namedLocals,
    siteCachesName,
} from "./emit-spelled.js";

/**
 * Whether a function's code is strict: a module's, a class body's, or under
 * a "use strict" directive of its own or of an enclosing function's or the
 * file's (JavaScript's rule).
 */
function strictCode(declaration: ts.Node): boolean {
    const directive = (statements: ts.NodeArray<ts.Statement>): boolean => {
        for (const statement of statements) {
            if (
                !ts.isExpressionStatement(statement) ||
                !ts.isStringLiteral(statement.expression)
            )
                return false;
            if (statement.expression.text === "use strict") return true;
        }
        return false;
    };
    for (let at: ts.Node | undefined = declaration; at; at = at.parent) {
        if (ts.isClassLike(at)) return true;
        if (ts.isSourceFile(at))
            return ts.isExternalModule(at) || directive(at.statements);
        if (
            ts.isFunctionLike(at) &&
            "body" in at &&
            at.body !== undefined &&
            ts.isBlock(at.body) &&
            directive(at.body.statements)
        )
            return true;
    }
    return false;
}

/** A coroutine's input, passed on by its function: moved, the receiver copied. */
function movedInput(input: string): string {
    return input === "self" ? input : `bbl::js::take_temporary(${input})`;
}

/** The most statements a function every unit defines inline holds, those its loops and branches nest counted (`inlineLeaf`). */
const INLINE_LEAF_STATEMENTS = 20;

/** `return undefined` from a lambda returning `kind`. */
export function returnUndefined(
    this: ProgramEmitter,
    kind: Held,
    node: ts.Node,
): string {
    return kind === "void"
        ? "return;"
        : `return ${this.undefinedAs(kind, node)};`;
}

/**
 * Whether a function is a small leaf every unit defines `inline`, with
 * the shared declarations, so a call of it inlines across units: no
 * receiver, not async or a generator; numbers and booleans in, one
 * out; at most `INLINE_LEAF_STATEMENTS` statements of branches, loops,
 * returns and arithmetic over its own locals and the constants every
 * unit reads (`constants`), calling only `Math` and other such leaves.
 * A parameter's default is of those constants alone (`boundDefaults`).
 */
export function inlineLeaf(this: ProgramEmitter, fn: IrFunction): boolean {
    const known = this.inlineLeaves.get(fn);
    if (known !== undefined) return known;
    this.inlineLeaves.set(fn, false);
    const scalar = (kind: Held): boolean =>
        kind === "number" || kind === "boolean";
    const own = (local: IrLocal): boolean =>
        local.function === fn &&
        !local.captured &&
        scalar(this.localHeld(local));
    // `fixed`: of constants alone, the function's locals aside.
    const expression = (value: IrExpression, fixed = false): boolean => {
        if (!scalar(this.heldOf(value))) return false;
        switch (value.kind) {
            case "constant":
                return true;
            case "view":
                return expression(value.value, fixed);
            case "local":
                return (
                    (!fixed && own(value.local)) ||
                    this.constants.has(value.local)
                );
            case "unary":
                return (
                    value.operator !== "typeof" &&
                    value.operator !== "void" &&
                    expression(value.operand, fixed)
                );
            case "binary":
                return (
                    value.operator !== "in" &&
                    value.operator !== "instanceof" &&
                    expression(value.left, fixed) &&
                    expression(value.right, fixed)
                );
        }
        if (fixed) return false;
        switch (value.kind) {
            case "logical":
                return (
                    value.operator !== "??" &&
                    expression(value.left) &&
                    expression(value.right)
                );
            case "conditional":
                return (
                    expression(value.test) &&
                    expression(value.then) &&
                    expression(value.otherwise)
                );
            case "assign":
                return (
                    value.target.kind === "local" &&
                    own(value.target.local) &&
                    value.operator !== "??" &&
                    expression(value.value)
                );
            case "update":
                return value.target.kind === "local" && own(value.target.local);
            case "call": {
                const callee = value.callee;
                if (
                    value.optional ||
                    !value.arguments.every(
                        (argument) =>
                            !argument.spread && expression(argument.value),
                    )
                )
                    return false;
                if (callee.kind === "intrinsic")
                    return (
                        callee.receiver === undefined &&
                        callee.name.startsWith("Math.") &&
                        callee.name !== "Math.random"
                    );
                // A leaf's missing arguments are its defaults.
                return (
                    callee.kind === "function" &&
                    callee.receiver === undefined &&
                    value.arguments.length <=
                        callee.function.parameters.length &&
                    callee.function.parameters
                        .slice(value.arguments.length)
                        .every((parameter) => parameter.initializer) &&
                    this.inlineLeaf(callee.function)
                );
            }
            default:
                return false;
        }
    };
    let statements = 0;
    const block = (body: IrBlock): boolean =>
        body.statements.every((statement) => {
            if (++statements > INLINE_LEAF_STATEMENTS) return false;
            switch (statement.kind) {
                case "declare":
                    return (
                        own(statement.local) &&
                        (!statement.initializer ||
                            expression(statement.initializer))
                    );
                case "expression":
                    return expression(statement.value);
                case "return":
                    return (
                        statement.value !== undefined &&
                        expression(statement.value)
                    );
                case "if":
                    return (
                        expression(statement.test) &&
                        block(statement.then) &&
                        (!statement.otherwise || block(statement.otherwise))
                    );
                case "block":
                    return block(statement.body);
                case "loop":
                    return (
                        (!statement.test || expression(statement.test)) &&
                        (!statement.update || expression(statement.update)) &&
                        block(statement.body)
                    );
                case "break":
                case "continue":
                    return true;
                default:
                    return false;
            }
        });
    const answer =
        fn !== this.program.entry &&
        !fn.owner &&
        !fn.async &&
        !fn.generator &&
        !this.constructors.has(fn) &&
        !this.withSelf.has(fn) &&
        this.cellCaptures(fn).length === 0 &&
        this.storage.reachable(fn) &&
        scalar(held(this.resultRepresentation(fn))) &&
        fn.parameters.every(
            (parameter) =>
                !parameter.rest &&
                (!parameter.initializer ||
                    expression(parameter.initializer, true)) &&
                own(parameter.local),
        ) &&
        block(fn.body);
    this.inlineLeaves.set(fn, answer);
    return answer;
}

/**
 * Whether a function's body takes its defaulted parameters bound, as
 * numbers and booleans: a leaf (`inlineLeaf`), whose defaults are
 * constants. A call that gives each of them a number or a boolean calls
 * the body; any other calls the overload that binds the defaults
 * (`defaultsOverload`), as it would call another function.
 */
export function boundDefaults(this: ProgramEmitter, fn: IrFunction): boolean {
    return (
        fn.parameters.some((parameter) => parameter.initializer) &&
        this.inlineLeaf(fn)
    );
}

/** Whether a parameter is taken absent where its argument is undefined, its default bound by the prologue. */
export function defaultedInput(
    this: ProgramEmitter,
    parameter: IrParameter,
): boolean {
    return (
        parameter.initializer !== undefined &&
        !this.boundDefaults(parameter.local.function)
    );
}

/** The head of `defaultsOverload`. */
export function defaultsHead(this: ProgramEmitter, fn: IrFunction): string {
    const parameters = fn.parameters.map((parameter) => {
        const type = this.heldType(this.localHeld(parameter.local));
        const name = this.localName(parameter.local);
        return parameter.initializer
            ? `[[maybe_unused]] std::optional<${type}> ${name}_in`
            : `[[maybe_unused]] ${type} ${name}`;
    });
    return `${this.heldType(held(this.resultRepresentation(fn)))} ${this.functionNames.get(fn)!}(${parameters.join(", ")})`;
}

/**
 * The overload of a function whose body takes its defaults bound
 * (`boundDefaults`): each defaulted parameter as every call of a
 * defaulted parameter spells it, absent where undefined, the body
 * called with the default there.
 */
export function defaultsOverload(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
): string[] {
    const bound = fn.parameters.map((parameter) => {
        const name = this.localName(parameter.local);
        if (!parameter.initializer) return name;
        const kind = this.localHeld(parameter.local);
        return `${name}_in.has_value() ? *${name}_in : ${this.heldType(kind)}(${this.expression(parameter.initializer, kind, scope)})`;
    });
    return [
        `${this.defaultsHead(fn)} {`,
        `${indentUnit}return ${this.functionNames.get(fn)!}(${bound.join(", ")});`,
        "}",
        "",
    ];
}

/**
 * The locals a clause of a `switch` declares that its other clauses name:
 * every clause shares one scope.
 */
function clauseSharedLocals({
    cases,
}: IrStatement & { kind: "switch" }): readonly IrLocal[] {
    // The one clause that names each local, undefined where several do.
    const naming = new Map<IrLocal, IrBlock | undefined>();
    for (const { test, body } of cases) {
        const walk = walker((expression) => {
            for (const local of namedLocals(expression))
                naming.set(
                    local,
                    (naming.has(local) ? naming.get(local) : body) === body
                        ? body
                        : undefined,
                );
        });
        if (test) walk.expression(test);
        walk.block(body);
    }
    return cases.flatMap(({ body }) =>
        body.statements.flatMap((each) =>
            each.kind === "declare" &&
            naming.has(each.local) &&
            naming.get(each.local) !== body
                ? [each.local]
                : [],
        ),
    );
}

/**
 * The functions that take a receiver: methods; functions reading `this`
 * (an arrow's is its creator's, any other's its caller's); and
 * functions creating or calling an arrow that needs one. The same walk
 * finds the locals the clauses of a `switch` share (`clauseShared`).
 */
export function findReceivers(this: ProgramEmitter): void {
    const reached = new Map<IrFunction, IrFunction[]>();
    for (const fn of this.program.functions) {
        const targets: IrFunction[] = [];
        let usesThis = false;
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "this") usesThis = true;
                else if (expression.kind === "closure")
                    targets.push(expression.function);
                else if (
                    expression.kind === "call" &&
                    expression.callee.kind === "function"
                )
                    targets.push(expression.callee.function);
            },
            (statement) => {
                if (statement.kind !== "switch") return;
                for (const local of clauseSharedLocals(statement))
                    this.clauseShared.add(local);
            },
        );
        reached.set(fn, targets);
        if (fn.owner || usesThis) this.withSelf.add(fn);
    }
    for (let changed = true; changed;) {
        changed = false;
        for (const [fn, targets] of reached)
            if (
                !this.withSelf.has(fn) &&
                targets.some(
                    (target) =>
                        this.withSelf.has(target) && this.lexicalThis(target),
                )
            ) {
                this.withSelf.add(fn);
                changed = true;
            }
    }
    if (this.withSelf.has(this.program.entry))
        refuse(
            this.program.entry.declaration,
            "`this` at a module's top level is undefined; it is not spelled.",
        );
}

/**
 * Names each private name, finds the methods read as values, and the
 * store defining each field: the first in its class's constructor
 * (`this.#x`), or in the function declaring the class (`C.#x`, static).
 */
export function findPrivateNames(this: ProgramEmitter): void {
    const byDeclaration = new Map<ts.Node, IrFunction>(
        this.program.functions.map((fn) => [fn.declaration, fn]),
    );
    const declaring = (cls: IrClass): IrFunction | undefined => {
        for (let at = cls.declaration.parent; at; at = at.parent) {
            const fn = byDeclaration.get(at);
            if (fn) return fn;
        }
        return undefined;
    };
    for (const cls of this.program.classes) {
        for (const name of cls.privates)
            this.privateNames.set(
                name,
                `private_${cls.id}_${name.static ? "static_" : ""}${identifier(name.name.slice(1))}`,
            );
        const fields = cls.privates.filter(
            (name) => name.member.kind === "field",
        );
        if (fields.length === 0) continue;
        const defined = new Set<IrPrivateName>();
        const define = (fn: IrFunction | undefined, statics: boolean) => {
            if (!fn) return;
            walkFunction(fn, (expression) => {
                if (
                    expression.kind !== "assign" ||
                    expression.target.kind !== "private"
                )
                    return;
                const target = expression.target;
                const name = target.name;
                if (
                    name.class !== cls ||
                    name.static !== statics ||
                    name.member.kind !== "field" ||
                    defined.has(name) ||
                    target.object.kind !== (statics ? "class" : "this")
                )
                    return;
                defined.add(name);
                this.privateDefinitions.add(target);
            });
        };
        define(cls.construct, false);
        define(declaring(cls), true);
        for (const name of fields)
            if (!defined.has(name))
                refuse(
                    cls.declaration,
                    `The store defining ${cls.name}'s ${name.name} is not found.`,
                );
    }
    for (const fn of this.program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "private" &&
                expression.name.member.kind === "method"
            )
                this.privateMethodValues.add(expression.name);
        });
}

/** A class's private names, and the method value of each private method read as one. */
export function privateDefinitionsOf(
    this: ProgramEmitter,
    cls: IrClass,
): string[] {
    return cls.privates.flatMap((name) => {
        const spelled = this.privateNames.get(name)!;
        const lines = [
            `inline const bbl::ir::PrivateName ${spelled}{${stringLiteral(name.name)}, &${this.classNames.get(cls)!}, ${name.static}, bbl::ir::PrivateName::Member::${name.member.kind}};`,
        ];
        if (
            name.member.kind !== "method" ||
            !this.privateMethodValues.has(name)
        )
            return lines;
        const fn = name.member.function;
        if (this.cellCaptures(fn).length > 0 || !this.withSelf.has(fn))
            refuse(
                fn.declaration,
                "A private method read as a value that captures a local or takes no receiver is not spelled yet.",
            );
        return [
            ...lines,
            ...this.methodThunk(fn),
            `inline const bbl::ir::Method ${spelled}_method{${stringLiteral(name.name)}, &${this.functionNames.get(fn)!}_thunk};`,
        ];
    });
}

/** Whether the function's `this` is its creator's (an arrow function's). */
export function lexicalThis(this: ProgramEmitter, fn: IrFunction): boolean {
    return !fn.owner && ts.isArrowFunction(fn.declaration);
}

/** The captured locals a function receives: cells, and values (`capturedValue`); the top level's are globals. */
export function cellCaptures(this: ProgramEmitter, fn: IrFunction): IrLocal[] {
    // One nothing calls has a body that reads none.
    if (!this.storage.reachable(fn)) return [];
    return fn.captures.filter(
        (local) => this.celled(local) || this.capturedValue(local),
    );
}

export function resultRepresentation(
    this: ProgramEmitter,
    fn: IrFunction,
): IrRepresentation {
    const representation = this.storage.representation(fn);
    if (representation.kind !== "function")
        return refuse(
            fn.declaration,
            `A function's representation is ${representation.kind}, not a function.`,
        );
    return representation.result;
}

export function parameterType(
    this: ProgramEmitter,
    parameter: IrParameter,
): string {
    if (this.referenceParameter(parameter))
        return `const ${this.heldType(this.localHeld(parameter.local))}&`;
    const type = this.heldType(this.localHeld(parameter.local));
    return this.defaultedInput(parameter) ? `std::optional<${type}>` : type;
}

/**
 * Whether a parameter takes its argument by reference (a dynamic value,
 * a string, a native struct or closure, a native container its function
 * only reads (`readOnlyContainer`); another's elements are written
 * through a handle of its own):
 * nothing reassigns or captures it, and its function returns before
 * its caller goes on (no coroutine keeps it). A caller passes such a
 * parameter a copy of storage the call could change
 * (`referenceArgument`).
 */
export function referenceParameter(
    this: ProgramEmitter,
    parameter: IrParameter,
): boolean {
    const local = parameter.local;
    return (
        !parameter.rest &&
        !parameter.initializer &&
        !local.reassigned &&
        !this.celled(local) &&
        !local.function.async &&
        !local.function.generator &&
        (this.localHeld(local) === "value" ||
            this.localHeld(local) === "string" ||
            structOf(this.localHeld(local)) !== undefined ||
            closureOf(this.localHeld(local)) !== undefined ||
            functionRefOf(this.localHeld(local)) !== undefined ||
            this.readOnlyContainer(local))
    );
}

/**
 * Whether a function parameter is only called while its function runs,
 * by it or by one it hands it to: its argument need not outlive the call.
 */
export function onlyCalled(
    this: ProgramEmitter,
    parameter: IrParameter,
): boolean {
    const { local } = parameter;
    const known = this.onlyCalledLocals.get(local);
    if (known !== undefined) return known;
    this.onlyCalledLocals.set(local, false);
    if (
        local.captured ||
        functionRefOf(this.localHeld(local)) === undefined ||
        !this.referenceParameter(parameter)
    )
        return false;
    let reads = 0;
    const calls = new Set<IrExpression>();
    const isLocal = (value: IrExpression): boolean => {
        const read = unview(value);
        return read.kind === "local" && read.local === local;
    };
    walkFunction(local.function, (expression) => {
        if (expression.kind === "local" && expression.local === local) reads++;
        if (expression.kind !== "call") return;
        const { callee } = expression;
        if (callee.kind === "value" && isLocal(callee.value))
            calls.add(unview(callee.value));
        if (callee.kind !== "function") return;
        for (const [index, argument] of expression.arguments.entries()) {
            if (argument.spread) break;
            const taken = callee.function.parameters[index];
            if (taken && isLocal(argument.value) && this.onlyCalled(taken))
                calls.add(unview(argument.value));
        }
    });
    const only = reads === calls.size;
    this.onlyCalledLocals.set(local, only);
    return only;
}

/**
 * Whether a local holds a native array or typed array of no containers,
 * a set or a map, or none, that its function reads only: its elements,
 * its length, a loop over it, a lookup, a test of whether it is there,
 * or an argument of a program function's call (which copies the handle
 * where it writes). A typed array's elements are stored through
 * whichever handle, which none of their stores changes.
 */
export function readOnlyContainer(
    this: ProgramEmitter,
    local: IrLocal,
): boolean {
    const known = this.readOnlyContainers.get(local);
    if (known !== undefined) return known;
    const container = this.unwrapNativeHeld(this.localHeld(local));
    const elements = indexedElements(container);
    if (
        elements === undefined
            ? !entriesOf(container) && !membersOf(container)
            : containerOf(elements)
    ) {
        this.readOnlyContainers.set(local, false);
        return false;
    }
    let count = 0;
    const reads = new Set<IrExpression>();
    const read = (value: IrExpression | undefined): void => {
        const inner = value && unview(value);
        if (inner?.kind === "local" && inner.local === local) reads.add(inner);
    };
    walkFunction(
        local.function,
        (expression) => {
            read(this.typedElementStore(expression));
            switch (expression.kind) {
                case "local":
                    if (expression.local === local) count++;
                    break;
                case "element":
                    read(expression.object);
                    break;
                case "property":
                    if (
                        expression.name === "length" ||
                        expression.name === "size"
                    )
                        read(expression.object);
                    break;
                case "call":
                    if (expression.callee.kind === "function") {
                        for (const argument of expression.arguments)
                            if (!argument.spread) read(argument.value);
                    } else if (
                        expression.callee.kind === "intrinsic" &&
                        /^(?:Map|Set)\.prototype\.(?:has|get)$/.test(
                            expression.callee.name,
                        )
                    )
                        read(expression.callee.receiver);
                    break;
                case "unary":
                    if (expression.operator === "!") read(expression.operand);
                    break;
                case "conditional":
                    read(expression.test);
                    break;
                case "logical":
                    if (expression.operator === "&&") read(expression.left);
                    break;
                case "binary":
                    if (isNullishConstant(expression.right))
                        read(expression.left);
                    break;
            }
        },
        (statement) => {
            if (statement.kind === "for-of") read(statement.iterable);
            else if (statement.kind === "if") read(statement.test);
        },
    );
    const only = count === reads.size;
    this.readOnlyContainers.set(local, only);
    return only;
}

/** The typed array an assignment or an update stores an element of, if it does. */
export function typedElementStore(
    this: ProgramEmitter,
    expression: IrExpression,
): IrExpression | undefined {
    return (expression.kind === "assign" || expression.kind === "update") &&
        expression.target.kind === "element" &&
        typedOf(this.heldOf(expression.target.object)) !== undefined
        ? expression.target.object
        : undefined;
}

/**
 * An argument for a reference parameter, `cpp` of C++ type `type` read
 * off `operand` (the argument, or the closure whose capture it is): a
 * read of a place the call could overwrite or reallocate (a global, a
 * cell, a struct field, an array element) is copied; for an rvalue
 * temporary, C++17 copy elision makes this free. A literal is one already,
 * and nothing replaces what a name that keeps its value holds
 * (`unchanging`).
 */
export function referenceArgument(
    this: ProgramEmitter,
    operand: Pick<Operand, "local" | "cpp" | "simple">,
    cpp: string,
    type: string,
): string {
    const local = operand.local;
    if (operand.simple && operand.cpp === cpp) return cpp;
    if (this.unchanging.has(operand.cpp) || this.unchanging.has(cpp))
        return cpp;
    return !local || this.globals.has(local) || this.celled(local)
        ? `${type}(${cpp})`
        : cpp;
}

/**
 * The receiver a method's or an accessor's body takes by reference
 * (`selfParameter`), `cpp` read off `receiver`: the body may replace
 * the place holding it (`referenceArgument`).
 */
export function receiverArgument(
    this: ProgramEmitter,
    receiver: Spelled & Pick<Operand, "local">,
    cpp: string = receiver.cpp,
): string {
    return this.referenceArgument(receiver, cpp, this.heldType(receiver.held));
}

export function parameterName(
    this: ProgramEmitter,
    parameter: IrParameter,
): string {
    const name = this.localName(parameter.local);
    return this.defaultedInput(parameter) || this.celled(parameter.local)
        ? `${name}_in`
        : name;
}

/** Whether a captured value is a native container, or none (`capturedValue`), written through its handle. */
export function capturedContainer(
    this: ProgramEmitter,
    local: IrLocal,
): boolean {
    const kind = this.unwrapNativeHeld(this.localHeld(local));
    return !this.celled(local) && containerOf(kind);
}

/**
 * Whether `fn` only reads `local`'s elements and length, loops over
 * it (`for...of`, not `for await`) or stores its elements, a typed
 * array's (`typedElementStore`): no other store, call or use.
 */
export function readsOnly(
    this: ProgramEmitter,
    local: IrLocal,
    fn: IrFunction,
): boolean {
    let reads = 0;
    const elementReads = new Set<IrExpression>();
    const read = (object: IrExpression): void => {
        const value = unview(object);
        if (value.kind === "local" && value.local === local)
            elementReads.add(value);
    };
    walkFunction(
        fn,
        (expression) => {
            if (expression.kind === "local" && expression.local === local)
                reads++;
            if (
                (expression.kind === "element" && !expression.optional) ||
                (expression.kind === "property" && expression.name === "length")
            )
                read(expression.object);
            const stored = this.typedElementStore(expression);
            if (stored) read(stored);
        },
        (statement) => {
            if (statement.kind === "for-of" && !statement.await)
                read(statement.iterable);
        },
    );
    return reads === elementReads.size;
}

export function cellType(this: ProgramEmitter, local: IrLocal): string {
    const type = this.heldType(this.localHeld(local));
    return this.celled(local)
        ? `bbl::js::Ref<bbl::ir::Binding<${type}>>`
        : type;
}

/**
 * A function's parameter list: its cells, its receiver, its parameters,
 * each maybe unused: a read emission folds to what generation knows
 * reads none of them.
 */
export function parameterList(this: ProgramEmitter, fn: IrFunction): string {
    return [
        // A call's cells outlive it; a coroutine's are its own. A captured
        // container's value is a handle its elements are written through,
        // unless the function only reads them.
        ...this.cellCaptures(fn).map((local) =>
            fn.async ||
            fn.generator ||
            (this.capturedContainer(local) && !this.readsOnly(local, fn))
                ? `[[maybe_unused]] ${this.cellType(local)} ${this.localName(local)}`
                : `[[maybe_unused]] const ${this.cellType(local)}& ${this.localName(local)}`,
        ),
        ...this.selfParameter(fn),
        ...fn.parameters.map(
            (parameter) =>
                `[[maybe_unused]] ${this.parameterType(parameter)} ${this.parameterName(parameter)}`,
        ),
    ].join(", ");
}

/**
 * A method's receiver parameter, none for a function: by reference, but
 * by value for an async function or a generator, whose coroutine outlives
 * the call's argument (a listener its target releases, a temporary).
 */
export function selfParameter(this: ProgramEmitter, fn: IrFunction): string[] {
    if (!this.withSelf.has(fn)) return [];
    const type = this.heldType(this.selfHeld(fn));
    return [
        fn.async || fn.generator
            ? `[[maybe_unused]] ${type} self`
            : `[[maybe_unused]] const ${type}& self`,
    ];
}

export function functionHead(this: ProgramEmitter, fn: IrFunction): string {
    return `${this.heldType(held(this.resultRepresentation(fn)))} ${this.functionNames.get(fn)!}(${this.parameterList(fn)})`;
}

/** The body of a function of `StackStructs.functions`, which returns its native struct by value. */
export function stackResultName(this: ProgramEmitter, fn: IrFunction): string {
    return `${this.functionNames.get(fn)!}_struct`;
}

export function stackResultHead(this: ProgramEmitter, fn: IrFunction): string {
    return `${this.stackStructType(held(this.resultRepresentation(fn)))} ${this.stackResultName(fn)}(${this.parameterList(fn)})`;
}

/** A function's inputs as its parameter list names them: its cells, its receiver, its parameters. */
export function inputNames(this: ProgramEmitter, fn: IrFunction): string[] {
    return [
        ...this.cellCaptures(fn).map((local) => this.localName(local)),
        ...(this.withSelf.has(fn) ? ["self"] : []),
        ...fn.parameters.map((parameter) => this.parameterName(parameter)),
    ];
}

/** What an async function's coroutine settles its promise with: its native result (`IrStorage.settled`), else a value. */
export function settledHeld(this: ProgramEmitter, fn: IrFunction): Held {
    const settled = this.storage.settled(fn);
    return settled ? held(settled) : "value";
}

/** An async function's coroutine, which takes its inputs by value (`selfParameter`). */
export function coroutineHead(this: ProgramEmitter, fn: IrFunction): string {
    return `bbl::js::Promise<${this.heldType(this.settledHeld(fn))}> ${this.functionNames.get(fn)!}_async(${this.parameterList(fn)})`;
}

/** The scope of the function whose emission starts: its names and caches are its own. */
export function enteredScope(
    this: ProgramEmitter,
    fn: IrFunction,
    result: Held,
): Scope {
    if (this.program.modules.length > 1) {
        this.scopePrefix = `${fn.id}_`;
        this.temporaries = 0;
        this.labels = 0;
        this.conversions.clear();
        this.firstCache = this.caches.length;
    }
    return this.scopeOf(fn, result);
}

export function scopeOf(
    this: ProgramEmitter,
    fn: IrFunction,
    result: Held,
): Scope {
    return {
        function: fn,
        result,
        self: this.withSelf.has(fn),
        visible: new Set([
            ...fn.locals,
            ...fn.parameters.map((parameter) => parameter.local),
            ...fn.captures,
        ]),
        targets: [],
        finallies: [],
        async: fn.async,
        generator: fn.generator,
        strictness: strictCode(fn.declaration)
            ? ""
            : ", bbl::ir::Strictness::sloppy",
    };
}

/** The parameters' defaults and cells, bound before the body runs. */
export function parameterPrologue(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
): string[] {
    return fn.parameters.flatMap((parameter) => {
        const local = parameter.local;
        const defaulted = this.defaultedInput(parameter);
        if (!defaulted && !this.celled(local)) return [];
        const kind = this.localHeld(local);
        const input = this.parameterName(parameter);
        // Forwarding an optional struct can supply an empty reference
        // inside an engaged argument. Only undefined selects the default.
        const struct = structOf(kind);
        const supplied =
            struct !== undefined &&
            this.nativeStruct(struct).absent === "undefined"
                ? `${input}.has_value() && *${input}`
                : `${input}.has_value()`;
        const value = defaulted
            ? `${supplied} ? bbl::js::take_temporary(*${input}) : ${this.heldType(kind)}(${this.expression(parameter.initializer!, kind, scope)})`
            : `bbl::js::take_temporary(${input})`;
        return [this.declaration(local, value)];
    });
}

/**
 * A local's declaration. A top-level binding (a global) and a captured
 * local (a cell) are `bbl::ir::Binding`s, which a read before the
 * declaration runs refuses: the global is initialized here, the cell
 * created here, uninitialized where `value` is undefined (its block
 * creates it, `block`).
 */
export function declaration(
    this: ProgramEmitter,
    local: IrLocal,
    value: string | undefined,
): string {
    const name = this.localName(local);
    // The program's engine is the `bbl::Engine` its creation returns, which
    // the engine's operations take by reference (`engineReference`).
    if (this.isEngineLocal(local)) {
        if (!value)
            refuseEngine(
                local.declaration,
                "The engine held in a local declared without createEngine's result is not spelled yet.",
            );
        this.engineDeclared = true;
        this.engineBlock = this.openBlocks.at(-1);
        // The engine answers the dynamic reads of the engine objects the
        // program holds as values while it lives (`install_engine_object_reads`).
        const created = this.outlivesCreation(local)
            ? `${STORED_ENGINE_HANDLE_CPP} = bbl::StoredEngine(std::make_shared<bbl::Engine>(${value})); [[maybe_unused]] auto& ${name} = *${STORED_ENGINE_HANDLE_CPP};`
            : `auto ${name} = ${value}; ${STORED_ENGINE_HANDLE_CPP} = bbl::StoredEngine(${name});`;
        return `${created} const auto ${name}_reads = ${installEngineReadsCpp(`*${STORED_ENGINE_HANDLE_CPP}`, this.engineProgram!.documentUrl, `&${STORED_ENGINE_HANDLE_CPP}`)};`;
    }
    const type = this.heldType(this.localHeld(local));
    if (this.globals.has(local))
        return placed(value ?? `${type}{}`, (stored) =>
            this.statics.has(local)
                ? `${name} = ${stored};`
                : `${name}.init(${stored});`,
        ).join("\n");
    if (this.celled(local))
        return `auto ${name} = bbl::js::make_ref<bbl::ir::Binding<${type}>>(${value ?? ""});`;
    if (value === undefined) return `[[maybe_unused]] ${type} ${name}{};`;
    // A value nothing reassigns, named by storage that keeps it: that
    // storage, by reference.
    const declared = evaluatedOnceCpp(type, name, value, {
        maybeUnused: true,
        unchanging:
            !local.reassigned &&
            type === "bbl::ir::Value" &&
            this.unchanging.has(value),
        copyVariable: this.variableNames.has(value),
    });
    const element = this.typedHandles.get(local);
    if (element !== undefined)
        return `${declared} [[maybe_unused]] bbl::js::TypedArray<${element}> ${name}_typed = bbl::ir::typed_array<${element}>(${name}, "A typed array");`;
    return this.hasStringIndex(local.function, local)
        ? `${declared} ${this.stringIndex(local)}`
        : declared;
}

export function functionBody(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
): string[] {
    if (!this.storage.reachable(fn))
        return ['throw bbl::ir::Unsupported("Unreachable function invoked.");'];
    this.findStringIndexes(fn);
    this.findTypedHandles(fn);
    return [
        ...this.cellCaptures(fn).flatMap((local) =>
            this.hasStringIndex(fn, local) ? [this.stringIndex(local)] : [],
        ),
        ...fn.parameters.flatMap((parameter) =>
            !this.defaultedInput(parameter) &&
            this.hasStringIndex(fn, parameter.local)
                ? [this.stringIndex(parameter.local)]
                : [],
        ),
        ...this.parameterPrologue(fn, scope),
        ...this.bodyStatements(fn, scope),
    ];
}

/** The string methods reading one UTF-16 position, which a `bbl::js::StringIndex` answers. */
export const STRING_UNIT_METHODS: ReadonlySet<string> = new Set([
    "String.prototype.charAt",
    "String.prototype.charCodeAt",
    "String.prototype.codePointAt",
]);

/** The object `expression` reads the `length` of, or the string it calls one of `STRING_UNIT_METHODS` on. */
function readString(expression: IrExpression): IrExpression | undefined {
    if (expression.kind === "property")
        return expression.name === "length" && !expression.optional
            ? expression.object
            : undefined;
    return expression.kind === "call" &&
        expression.callee.kind === "intrinsic" &&
        STRING_UNIT_METHODS.has(expression.callee.name)
        ? expression.callee.receiver
        : undefined;
}

/**
 * The C++ naming the `bbl::js::StringIndex` through which `fn` reads
 * `text`, the string of an element, a length or a unit method's read;
 * undefined where it has none (`findStringIndexes`).
 */
export function stringUnits(
    this: ProgramEmitter,
    fn: IrFunction,
    text: IrExpression,
): string | undefined {
    const read = unview(text);
    return read.kind === "local" && this.hasStringIndex(fn, read.local)
        ? `${this.localName(read.local)}_units`
        : undefined;
}

/** Whether `fn` reads `local`'s UTF-16 code units through a `bbl::js::StringIndex`. */
export function hasStringIndex(
    this: ProgramEmitter,
    fn: IrFunction,
    local: IrLocal,
): boolean {
    return this.stringIndexes.get(fn)?.has(local) ?? false;
}

/**
 * The string locals, which nothing reassigns, that a function reads
 * through a `bbl::js::StringIndex` declared in it, so that their UTF-16
 * units and their length are counted once: its own it indexes by number
 * (`text[i]`), and those, its own or captured by value, that one of its
 * loops indexes, reads the length of or calls a unit method on
 * (`readString`) at each turn. Another read has none: it would count the
 * whole string again for one read.
 */
export function findStringIndexes(this: ProgramEmitter, fn: IrFunction): void {
    const captures = new Set(this.cellCaptures(fn));
    const locals = new Set<IrLocal>();
    const indexed = (expression: IrExpression): IrExpression | undefined =>
        expression.kind === "element" &&
        !expression.optional &&
        this.heldOf(expression.index) === "number"
            ? expression.object
            : undefined;
    const add = (
        text: IrExpression | undefined,
        admits: (local: IrLocal) => boolean,
    ): void => {
        const read = text && unview(text);
        if (
            read?.kind === "local" &&
            admits(read.local) &&
            !read.local.reassigned &&
            !this.celled(read.local) &&
            !this.globals.has(read.local) &&
            this.localHeld(read.local) === "string"
        )
            locals.add(read.local);
    };
    /** The reads of a loop's `parts`, each of its turns', of the strings declared outside it. */
    const addLoop = (
        own: IrLocal | undefined,
        parts: readonly (IrExpression | undefined)[],
        body: IrBlock,
    ): void => {
        const declared = new Set<IrLocal>(own ? [own] : []);
        const texts: IrExpression[] = [];
        const turn = walker(
            (expression) => {
                const text = indexed(expression) ?? readString(expression);
                if (text) texts.push(text);
            },
            (statement) => {
                if (
                    statement.kind === "declare" ||
                    statement.kind === "for-of" ||
                    statement.kind === "for-in"
                )
                    declared.add(statement.local);
            },
        );
        for (const part of parts) if (part) turn.expression(part);
        turn.block(body);
        for (const text of texts)
            add(
                text,
                (local) =>
                    !declared.has(local) &&
                    (local.function === fn || captures.has(local)),
            );
    };
    walkFunction(
        fn,
        (expression) =>
            add(indexed(expression), (local) => local.function === fn),
        (statement) => {
            if (statement.kind === "loop")
                addLoop(
                    undefined,
                    [statement.test, statement.update],
                    statement.body,
                );
            else if (statement.kind === "for-of" || statement.kind === "for-in")
                addLoop(statement.local, [], statement.body);
        },
    );
    if (locals.size) this.stringIndexes.set(fn, locals);
}

/** The `bbl::js::StringIndex` over a string local's code units (`findStringIndexes`). */
export function stringIndex(this: ProgramEmitter, local: IrLocal): string {
    const name = this.localName(local);
    return `bbl::js::StringIndex ${name}_units(${name});`;
}

/**
 * The typed arrays a function makes (`new Float32Array(n)`) and holds
 * as values in locals of its own that nothing reassigns or captures,
 * where it indexes them by number: each one's elements are read and
 * written through a native handle declared with the local
 * (`declaration`), which shares them. The value stays the one object
 * every other use takes, so its identity and its other properties are
 * the object's.
 */
export function findTypedHandles(this: ProgramEmitter, fn: IrFunction): void {
    const indexed = (object: IrExpression, index: IrExpression): void => {
        const read = unview(object);
        if (read.kind !== "local") return;
        const local = read.local;
        const made = localInitializer(local);
        const created = made && unview(made);
        const element =
            created?.kind === "new-intrinsic"
                ? typedArrayClassElementCpp(created.name)
                : undefined;
        if (
            element !== undefined &&
            local.function === fn &&
            !local.reassigned &&
            !local.captured &&
            !this.globals.has(local) &&
            this.localHeld(local) === "value" &&
            this.heldOf(index) === "number"
        )
            this.typedHandles.set(local, element);
    };
    walkFunction(fn, (expression) => {
        if (expression.kind === "element" && !expression.optional)
            indexed(expression.object, expression.index);
        else if (
            (expression.kind === "assign" || expression.kind === "update") &&
            expression.target.kind === "element"
        )
            indexed(expression.target.object, expression.target.index);
    });
}

/** The native handle of the typed array `object` reads off a local of the function being spelled (`findTypedHandles`); undefined for another object. */
export function typedHandle(
    this: ProgramEmitter,
    object: IrExpression,
    scope: Scope,
): string | undefined {
    const read = unview(object);
    return read.kind === "local" &&
        read.local.function === scope.function &&
        this.typedHandles.has(read.local)
        ? `${this.localName(read.local)}_typed`
        : undefined;
}

/** The statements of a block some path reaches: none after one that leaves the function. */
export function reachedStatements(
    this: ProgramEmitter,
    block: IrBlock,
): readonly IrStatement[] {
    const last = block.statements.findIndex(leavesFunction);
    return last < 0 ? block.statements : block.statements.slice(0, last + 1);
}

/** Whether `kind` can hold JavaScript `undefined`. */
export function holdsUndefined(this: ProgramEmitter, kind: Held): boolean {
    if (kind === "value") return true;
    const optional = optionalOf(kind);
    if (optional)
        return (
            optional.absent === "undefined" ||
            this.holdsUndefined(optional.value)
        );
    const struct = structOf(kind);
    if (struct !== undefined)
        return this.nativeStruct(struct).absent === "undefined";
    const variant = variantOf(kind);
    if (variant)
        return variant.absent === "undefined" || variant.absent === "both";
    return false;
}

/**
 * The body's statements, then its end: running off it returns undefined,
 * which only a result that can hold undefined admits. C++ makes a
 * coroutine of a body that says `co_`, so that an async function's or a
 * generator's ends in a `co_return` on every path: one that only throws
 * would throw at its call.
 */
export function bodyStatements(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
): string[] {
    const statements = this.block(fn.body, scope);
    const prologue: string[] = [];
    // Allocate real thread-local sites only after spelling succeeds. Engine
    // operands may be spelled twice, rewinding speculative cache allocations.
    for (const name of scope.selectorReads?.values() ?? [])
        prologue.push(
            `[[maybe_unused]] auto& ${name} = ${this.cache("PropertyCache")};`,
        );
    for (const [definition, name] of scope.dispatchers ?? [])
        prologue.push(`const auto ${name} = ${definition};`);
    const lines = prologue.length ? prologue.concat(statements) : statements;
    const unreached = scope.generator
        ? ["co_return;"]
        : scope.async
          ? [`co_return bbl::js::Promise<${this.heldType(scope.result)}>();`]
          : [];
    if (!mayFallThrough(fn.body))
        return this.reachedStatements(fn.body).at(-1)?.kind === "return"
            ? lines
            : [...lines, ...unreached];
    const exit = scope.async ? "co_return" : "return";
    const end = scope.generator
        ? ["co_return;"]
        : scope.result === "void"
          ? unreached
          : optionalOf(scope.result)?.absent === "undefined"
            ? [`${exit} std::nullopt;`]
            : !scope.stackResult && this.holdsUndefined(scope.result)
              ? [`${exit} ${this.undefinedAs(scope.result, fn.declaration)};`]
              : [
                    'throw bbl::ir::Unsupported("A function whose result is unboxed returned undefined.");',
                    ...unreached,
                ];
    return [...lines, ...end];
}

/**
 * A stateless function of numbers that builds a string (a Map key
 * spelled from coordinates) answers repeated arguments from its recent
 * results (`bbl::js::RecentStrings`): a string is a value, so reuse is
 * unobservable. Another function's body is `body`.
 */
export function recentStrings(
    this: ProgramEmitter,
    fn: IrFunction,
    body: string[],
): string[] {
    const remembered =
        held(this.resultRepresentation(fn)) === "string" &&
        fn.parameters.length > 0 &&
        fn.parameters.every(
            (parameter) =>
                !parameter.rest &&
                !parameter.initializer &&
                !this.celled(parameter.local) &&
                this.localHeld(parameter.local) === "number",
        ) &&
        this.cellCaptures(fn).length === 0 &&
        !this.withSelf.has(fn) &&
        statelessFunction(fn);
    if (!remembered) return body;
    const memo = this.temporary();
    return [
        `static thread_local bbl::js::RecentStrings<${fn.parameters.length}> ${memo};`,
        `return ${memo}.remember({${fn.parameters.map((parameter) => this.parameterName(parameter)).join(", ")}}, [&]() -> std::string {`,
        ...indent(body),
        "});",
    ];
}

export function functionDefinition(
    this: ProgramEmitter,
    fn: IrFunction,
): string[] {
    const result = held(this.resultRepresentation(fn));
    // An async function's returns settle its coroutine's promise.
    const scope = this.enteredScope(
        fn,
        fn.async && !fn.generator ? this.settledHeld(fn) : result,
    );
    if (fn.generator && this.storage.reachable(fn))
        return this.generatorDefinition(fn, scope);
    // A body returning its struct by value, and the function allocating
    // it for the calls and values that hold a reference.
    if (this.stackStructs.functions.has(fn))
        return [
            `${this.stackResultHead(fn)} {`,
            ...indent(this.functionBody(fn, { ...scope, stackResult: true })),
            "}",
            "",
            `${this.functionHead(fn)} {`,
            `${indentUnit}return bbl::js::make_ref<${this.stackStructType(result)}>(${this.stackResultName(fn)}(${this.inputNames(fn).join(", ")}));`,
            "}",
            "",
        ];
    if (!fn.async || !this.storage.reachable(fn))
        return [
            `${this.functionHead(fn)} {`,
            ...indent(this.recentStrings(fn, this.functionBody(fn, scope))),
            "}",
            "",
            ...(this.boundDefaults(fn) ? this.defaultsOverload(fn, scope) : []),
        ];
    // An async function: a coroutine settling its promise, which the
    // function returns as an object; one each `await` of whose call
    // reads its native promise (`IrStorage.settled`) has no object.
    // The coroutine takes its receiver by value: it outlives the
    // call's argument.
    if (result !== "value" && !this.storage.settled(fn))
        refuse(
            fn.declaration,
            `An async function's result is held as ${formatHeld(result)}, not as its promise.`,
        );
    const coroutine = `${this.functionNames.get(fn)!}_async`;
    const inputs = this.inputNames(fn);
    return [
        `${this.coroutineHead(fn)} {`,
        ...indent(this.functionBody(fn, scope)),
        "}",
        "",
        ...(this.storage.settled(fn)
            ? []
            : [
                  `${this.functionHead(fn)} {`,
                  `${indentUnit}return bbl::ir::promise_object(${coroutine}(${inputs.map(movedInput).join(", ")}));`,
                  "}",
                  "",
              ]),
    ];
}

/**
 * A generator function: its call binds the parameters (their defaults
 * run then) and returns the object of a coroutine (`js::Iterator`, the
 * shared generator frame), which runs the body at its first `next()`.
 * The coroutine takes its inputs by value: it outlives the call.
 */
export function generatorDefinition(
    this: ProgramEmitter,
    fn: IrFunction,
    scope: Scope,
): string[] {
    if (scope.result !== "value")
        refuse(
            fn.declaration,
            `A generator function's result is held as ${formatHeld(scope.result)}, not as its generator object.`,
        );
    const coroutine = `${this.functionNames.get(fn)!}_generator`;
    // A parameter the prologue binds is passed bound: a local or its cell.
    const bound = (parameter: IrParameter) =>
        parameter.initializer !== undefined || this.celled(parameter.local);
    const inputs = [
        ...this.cellCaptures(fn).map((local) => this.localName(local)),
        ...(this.withSelf.has(fn) ? ["self"] : []),
        ...fn.parameters.map((parameter) =>
            bound(parameter)
                ? this.localName(parameter.local)
                : this.parameterName(parameter),
        ),
    ];
    const parameters = [
        ...this.cellCaptures(fn).map(
            (local) =>
                `[[maybe_unused]] ${this.cellType(local)} ${this.localName(local)}`,
        ),
        ...this.selfParameter(fn),
        ...fn.parameters.map((parameter) => {
            const local = parameter.local;
            if (!bound(parameter))
                return `[[maybe_unused]] ${this.parameterType(parameter)} ${this.parameterName(parameter)}`;
            const type = this.celled(local)
                ? this.cellType(local)
                : this.heldType(this.localHeld(local));
            return `[[maybe_unused]] ${type} ${this.localName(local)}`;
        }),
    ];
    const iteratorType = fn.async
        ? "bbl::js::AsyncIterator<bbl::ir::Value>"
        : "bbl::js::Iterator<bbl::ir::Value>";
    const maker = fn.async
        ? "bbl::ir::make_async_generator"
        : "bbl::ir::make_generator";
    return [
        `${iteratorType} ${coroutine}(${parameters.join(", ")}) {`,
        ...indent(this.bodyStatements(fn, scope)),
        "}",
        "",
        `${this.functionHead(fn)} {`,
        ...indent([
            ...this.parameterPrologue(fn, scope),
            `return ${maker}(${coroutine}(${inputs.map(movedInput).join(", ")}));`,
        ]),
        "}",
        "",
    ];
}

/** Statements clearing every non-lazy thread-local global on realm teardown. */
export function globalResets(this: ProgramEmitter): string[] {
    const resets: string[] = [];
    for (const local of this.globals)
        if (!this.lazyGlobal(local) && !this.constants.has(local))
            resets.push(`${this.localName(local)} = {};`);
    if (this.engineProgram?.facts.engineLocal)
        resets.push(`${STORED_ENGINE_HANDLE_CPP} = {};`);
    return resets;
}

/**
 * Wraps an already-emitted entry body with its realm-exit reset
 * registration: `resets`, by default a single unit's globals and inline
 * caches.
 */
export function wrapEntry(
    this: ProgramEmitter,
    body: readonly string[],
    resets: readonly string[] = [
        ...this.globalResets(),
        ...(this.caches.length > 0
            ? [`${siteCachesName("main.cpp")}::reset();`]
            : []),
    ],
): string[] {
    const entry = this.program.entry;
    const setup =
        resets.length > 0
            ? [`bbl::ir::on_realm_exit([] { ${resets.join(" ")} });`]
            : [];
    if (
        [...(this.engineProgram?.facts.engineLocals ?? [])].some((local) =>
            this.outlivesCreation(local),
        )
    )
        setup.push(
            `const auto engine_release = bbl::js::finally([]() noexcept { ${STORED_ENGINE_HANDLE_CPP} = {}; });`,
        );
    return [
        entry.async
            ? "bbl::js::Promise<bbl::ir::Value> entry() {"
            : "void entry() {",
        ...indent([...setup, ...body]),
        "}",
        "",
    ];
}

/** The entry; a module awaiting at its top level is a coroutine. */
export function entryDefinition(this: ProgramEmitter): string[] {
    const entry = this.program.entry;
    const scope = this.enteredScope(entry, entry.async ? "value" : "void");
    return this.wrapEntry(this.functionBody(entry, scope));
}
