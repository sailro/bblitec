/**
 * The top-level constants of a program: which initializers need no code
 * at run time, and which locals no code reads before their declaration ran
 * (`initializedConstants`).
 */
import { foldBinary, foldUnary } from "./fold.js";
import { unionMembers, valueKindOf } from "../compiler/type-facts.js";
import { type IntrinsicConstant } from "./intrinsics.js";
import type {
    IrArgument,
    IrClass,
    IrExpression,
    IrFunction,
    IrLocal,
    IrPlace,
    IrProgram,
    IrStatement,
} from "./model.js";
import { classMethod, isCopy } from "./model.js";
import { unview } from "./engine.js";
import {
    accessorNames,
    keyMayRunAccessor,
    primitiveType,
    primitiveValue,
} from "./effects.js";
import { walker, walkFunction } from "./walk.js";
import { isArrayOrTupleType } from "./emit-spelled.js";

/** The constant an expression is, seen through views. */
export function constantOf(
    expression: IrExpression,
): { readonly value: IntrinsicConstant } | undefined {
    if (expression.kind === "constant") return { value: expression.value };
    return expression.kind === "view"
        ? constantOf(expression.value)
        : undefined;
}

/**
 * Whether a top-level initializer computes its value from constants and
 * the plain globals `plain` alone, throwing nothing: arithmetic of numbers.
 */
function plainInitializer(
    expression: IrExpression,
    plain: ReadonlySet<IrLocal>,
): boolean {
    if (constantOf(expression) !== undefined) return true;
    const number = (value: IrExpression) =>
        unionMembers(value.type).every(
            (member) => valueKindOf(member) === "number",
        );
    switch (expression.kind) {
        case "view":
            return plainInitializer(expression.value, plain);
        case "local":
            return plain.has(expression.local);
        case "unary":
            return (
                ["-", "+", "~", "!"].includes(expression.operator) &&
                number(expression.operand) &&
                plainInitializer(expression.operand, plain)
            );
        case "binary":
            return (
                expression.operator !== "in" &&
                expression.operator !== "instanceof" &&
                number(expression.left) &&
                number(expression.right) &&
                plainInitializer(expression.left, plain) &&
                plainInitializer(expression.right, plain)
            );
        default:
            return false;
    }
}

/**
 * The value a top-level initializer of constants has at generation
 * (`plainInitializer`'s numbers and booleans, through the operators whose
 * result the language fixes bit for bit): `known` holds the earlier
 * constants'. Undefined where it is not a finite number or a boolean, or
 * an operator's result is the platform's (`**`).
 */
function foldedConstant(
    expression: IrExpression,
    known: ReadonlyMap<IrLocal, number | boolean>,
): number | boolean | undefined {
    const settled = (value: unknown): number | boolean | undefined =>
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value))
            ? value
            : undefined;
    switch (expression.kind) {
        case "constant":
            return typeof expression.value === "number" ||
                typeof expression.value === "boolean"
                ? settled(expression.value)
                : undefined;
        case "view":
            return foldedConstant(expression.value, known);
        case "local":
            return known.get(expression.local);
        case "unary": {
            const operand = foldedConstant(expression.operand, known);
            return operand === undefined
                ? undefined
                : settled(foldUnary(expression.operator, operand));
        }
        case "binary": {
            const left = foldedConstant(expression.left, known);
            const right = foldedConstant(expression.right, known);
            return typeof left === "number" &&
                typeof right === "number" &&
                expression.operator !== "**"
                ? settled(foldBinary(expression.operator, left, right))
                : undefined;
        }
        default:
            return undefined;
    }
}

/**
 * What a function's own code, or one top-level statement, does that decides
 * which code may have run by a point of the program (`initializedConstants`).
 */
interface RunSummary {
    readonly reads: ReadonlySet<IrLocal>;
    /** The program functions it runs by name: called or constructed. */
    readonly runs: ReadonlySet<IrFunction>;
    /** The function values it makes: a call of a value may run one later. */
    readonly makes: ReadonlySet<IrFunction>;
    /** The classes it makes an instance of, or reads as a value: their members become callable. */
    readonly classes: ReadonlySet<IrClass>;
    /**
     * Whether it may run a function value it does not name: a call of a
     * method or a value, an accessor's read or store, an iteration, a
     * conversion of an object, a library call handed one.
     */
    readonly opaque: boolean;
}

/** The `RunSummary` of the code `walk` visits. */
function runSummary(
    walk: (
        visit: (expression: IrExpression) => void,
        visitStatement: (statement: IrStatement) => void,
    ) => void,
    accessors: ReadonlySet<string>,
): RunSummary {
    const reads = new Set<IrLocal>();
    const runs = new Set<IrFunction>();
    const makes = new Set<IrFunction>();
    const classes = new Set<IrClass>();
    // A class named to test an instance against: its constructor goes nowhere.
    const named = new Set<IrExpression>();
    let opaque = false;
    const constructs = (cls: IrClass | undefined): void => {
        for (let current = cls; current; current = current.base)
            if (current.construct) runs.add(current.construct);
    };
    const stores = (target: IrPlace): void => {
        if (
            (target.kind === "property" && accessors.has(target.name)) ||
            (target.kind === "element" &&
                keyMayRunAccessor(target.index, accessors)) ||
            (target.kind === "private" &&
                target.name.member.kind === "accessor")
        )
            opaque = true;
    };
    // Whether the value a compound store converts first is a primitive:
    // only a local's type says what its place holds.
    const holdsPrimitive = (target: IrPlace): boolean =>
        (target.kind === "local" || target.kind === "static") &&
        primitiveType(target.local.type);
    const iterates = (value: IrExpression): void => {
        if (!isArrayOrTupleType(value.type)) opaque = true;
    };
    const spreads = (values: readonly IrArgument[]): void => {
        for (const value of values) if (value.spread) iterates(value.value);
    };
    const visit = (expression: IrExpression): void => {
        switch (expression.kind) {
            case "local":
                reads.add(expression.local);
                return;
            case "closure":
                makes.add(expression.function);
                return;
            case "class":
                if (!named.has(expression)) classes.add(expression.class);
                return;
            case "new":
                classes.add(expression.class);
                constructs(expression.class);
                spreads(expression.arguments);
                return;
            case "new-intrinsic":
                if (
                    expression.arguments.some(
                        (argument) =>
                            argument.spread || !primitiveValue(argument.value),
                    )
                )
                    opaque = true;
                return;
            case "call": {
                const callee = expression.callee;
                spreads(expression.arguments);
                if (callee.kind === "function") runs.add(callee.function);
                else if (callee.kind === "super") constructs(callee.class);
                else if (callee.kind === "super-method") {
                    const method = classMethod(callee.class, callee.name);
                    if (method) runs.add(method);
                    else opaque = true;
                } else if (callee.kind === "intrinsic") {
                    // A library operation calls what it is handed (a
                    // callback, an object's conversion), nothing else.
                    const receiver = callee.receiver;
                    if (
                        (receiver !== undefined &&
                            !primitiveValue(receiver) &&
                            unview(receiver).kind !== "global") ||
                        expression.arguments.some(
                            (argument) => !primitiveValue(argument.value),
                        )
                    )
                        opaque = true;
                } else opaque = true;
                return;
            }
            case "construct":
            case "await":
            case "yield":
            case "tagged-template":
            case "dynamic-import":
            case "super-property":
            case "iterated":
                opaque = true;
                return;
            case "property":
                if (accessors.has(expression.name)) opaque = true;
                return;
            case "element":
                if (keyMayRunAccessor(expression.index, accessors))
                    opaque = true;
                return;
            case "private": {
                const member = expression.name.member;
                if (member.kind === "accessor") opaque = true;
                else if (member.kind === "method") makes.add(member.function);
                return;
            }
            case "assign": {
                const operator = expression.operator;
                stores(expression.target);
                // A logical operator tests the place's value, no more.
                if (
                    operator !== undefined &&
                    operator !== "&&" &&
                    operator !== "||" &&
                    operator !== "??" &&
                    !(
                        primitiveValue(expression.value) &&
                        holdsPrimitive(expression.target)
                    )
                )
                    opaque = true;
                return;
            }
            case "update":
                stores(expression.target);
                if (!holdsPrimitive(expression.target)) opaque = true;
                return;
            case "delete":
                stores(expression.target);
                return;
            case "binary": {
                const operator = expression.operator;
                if (operator === "instanceof") {
                    const right = unview(expression.right);
                    if (right.kind === "class") named.add(right);
                } else if (operator === "in") {
                    if (!primitiveValue(expression.left)) opaque = true;
                } else if (
                    operator !== "===" &&
                    operator !== "!==" &&
                    !(
                        primitiveValue(expression.left) &&
                        primitiveValue(expression.right)
                    )
                )
                    opaque = true;
                return;
            }
            case "unary":
                if (
                    (expression.operator === "-" ||
                        expression.operator === "+" ||
                        expression.operator === "~") &&
                    !primitiveValue(expression.operand)
                )
                    opaque = true;
                return;
            case "template":
                if (!expression.values.every(primitiveValue)) opaque = true;
                return;
            case "array":
                spreads(expression.elements);
                return;
            case "object-members":
                for (const member of expression.members) {
                    if (isCopy(member)) opaque = true;
                    else if (member.kind === "accessor") {
                        if (member.get) makes.add(member.get);
                        if (member.set) makes.add(member.set);
                    } else if (
                        member.kind === "keyed" &&
                        !primitiveValue(member.key)
                    )
                        opaque = true;
                }
                return;
        }
    };
    walk(visit, (statement) => {
        if (statement.kind === "for-of") {
            if (statement.await) opaque = true;
            else iterates(statement.iterable);
        }
    });
    return { reads, runs, makes, classes, opaque };
}

/** A class's accessors and private members, which its tables name whatever holds its instances. */
export function listedMembers(cls: IrClass): IrFunction[] {
    return [
        ...[...cls.accessors.values()].flatMap(({ get, set }) => [get, set]),
        ...cls.privates.flatMap(({ member }) =>
            member.kind === "method"
                ? [member.function]
                : member.kind === "accessor"
                  ? [member.get, member.set]
                  : [],
        ),
    ].filter((fn) => fn !== undefined);
}

/**
 * The top-level constants (nothing reassigns them) no code reads before
 * their declaration ran: `initialized`, of an initializer of constants and
 * earlier such constants (`plainInitializer`), each with its value where
 * generation knows it (`foldedConstant`); `settled`, of another.
 *
 * The top level runs in order, and each of its statements, like each
 * function it runs, is taken whole (`RunSummary`). A function runs once the
 * top level calls it by name, directly or through a function that ran; a
 * function value runs once code that may call any (`opaque`) follows its
 * making. The value of a function a top-level binding nothing reassigns
 * holds is made where the binding is read, and a class's members where the
 * class is constructed or read as a value: code that ran before a module
 * was reached names none of its functions, so what it calls reads none of
 * that module's constants, while a module of an import cycle, or a function
 * declaration called ahead of the statements it reads, still reaches them.
 *
 * An initializer other than a plain one runs code, which may read the
 * constant it initializes, and may throw: the top level stops there, its
 * constant never initialized, while the function values made by then still
 * run (a queued job, a listener). A settled constant is one that neither
 * the code that ran by the end of its declaration nor any of those
 * function values, through what they run and make, reads (`later`).
 */
export function initializedConstants(program: IrProgram): {
    readonly initialized: readonly IrLocal[];
    readonly settled: readonly IrLocal[];
    readonly values: ReadonlyMap<IrLocal, number | boolean>;
} {
    const accessors = accessorNames(program);
    const members = new Map<IrClass, Set<IrFunction>>();
    const member = (cls: IrClass, fn: IrFunction | undefined): void => {
        if (!fn) return;
        const known = members.get(cls);
        if (known) known.add(fn);
        else members.set(cls, new Set([fn]));
    };
    for (const fn of program.functions) if (fn.owner) member(fn.owner, fn);
    for (const cls of program.classes) {
        member(cls, cls.construct);
        for (const method of cls.methods.values()) member(cls, method);
        for (const method of cls.keyedMethods) member(cls, method.function);
        for (const fn of listedMembers(cls)) member(cls, fn);
    }
    const summaries = new Map<IrFunction, RunSummary>();
    const summaryOf = (fn: IrFunction): RunSummary => {
        let summary = summaries.get(fn);
        if (!summary) {
            summary = runSummary(
                (visit, visitStatement) =>
                    walkFunction(fn, visit, visitStatement),
                accessors,
            );
            summaries.set(fn, summary);
        }
        return summary;
    };
    // Whether a call of the function may run a function value: it, or a
    // function it runs by name, is opaque.
    const reaches = new Map<IrFunction, boolean>();
    const reachesOpaque = (fn: IrFunction): boolean => {
        const known = reaches.get(fn);
        if (known !== undefined) return known;
        const seen = new Set([fn]);
        const open = [fn];
        for (let at = open.pop(); at; at = open.pop()) {
            if (reaches.get(at) === true || summaryOf(at).opaque) {
                reaches.set(fn, true);
                return true;
            }
            if (reaches.get(at) === false) continue;
            for (const next of summaryOf(at).runs)
                if (!seen.has(next)) {
                    seen.add(next);
                    open.push(next);
                }
        }
        for (const closed of seen) reaches.set(closed, false);
        return false;
    };

    const read = new Set<IrLocal>();
    const ran = new Set<IrFunction>();
    const made = new Set<IrFunction>();
    const reached = new Set<IrClass>();
    /** The function values made and not run. */
    const waiting = new Set<IrFunction>();
    /** The function each top-level binding nothing reassigns holds. */
    const bound = new Map<IrLocal, IrFunction>();
    /** `bound` once every declaration ran. */
    const everBound = new Map<IrLocal, IrFunction>();
    for (const statement of program.entry.body.statements)
        if (
            statement.kind === "declare" &&
            statement.initializer &&
            !statement.local.reassigned
        ) {
            const initializer = unview(statement.initializer);
            if (initializer.kind === "closure")
                everBound.set(statement.local, initializer.function);
        }
    /**
     * What the function values made so far may read whenever they run: their
     * own reads, and those of every function they run by name or make, the
     * members of the classes they reach, the functions the bindings they
     * read ever hold.
     */
    const later = new Set<IrLocal>();
    const followed = new Set<IrFunction>();
    const followedClasses = new Set<IrClass>();
    const follow = (made: IrFunction): void => {
        const open = [made];
        const followClass = (cls: IrClass | undefined): void => {
            for (
                let current = cls;
                current && !followedClasses.has(current);
                current = current.base
            ) {
                followedClasses.add(current);
                for (const fn of members.get(current) ?? []) open.push(fn);
            }
        };
        for (let fn = open.pop(); fn; fn = open.pop()) {
            if (followed.has(fn)) continue;
            followed.add(fn);
            const summary = summaryOf(fn);
            for (const local of summary.reads) {
                later.add(local);
                const held = everBound.get(local);
                if (held) open.push(held);
            }
            for (const next of summary.makes) open.push(next);
            for (const next of summary.runs) open.push(next);
            for (const cls of summary.classes) followClass(cls);
            followClass(fn.owner);
        }
    };
    const make = (fn: IrFunction): void => {
        if (made.has(fn) || ran.has(fn)) return;
        made.add(fn);
        waiting.add(fn);
        follow(fn);
    };
    const reach = (cls: IrClass | undefined): void => {
        for (let current = cls; current; current = current.base) {
            if (reached.has(current)) return;
            reached.add(current);
            for (const fn of members.get(current) ?? []) make(fn);
        }
    };
    /**
     * Runs one top-level statement: what it does, then every function that
     * runs by name; where any of it is opaque, every function value made
     * by then, and what those run and make in turn.
     */
    const runStatement = (statement: RunSummary): void => {
        const open: IrFunction[] = [];
        let callsAny = false;
        const absorb = (summary: RunSummary): void => {
            for (const local of summary.reads) {
                read.add(local);
                const held = bound.get(local);
                if (held) make(held);
            }
            for (const fn of summary.makes) make(fn);
            for (const cls of summary.classes) reach(cls);
            for (const fn of summary.runs) open.push(fn);
            if (summary.opaque) callsAny = true;
        };
        absorb(statement);
        for (;;) {
            const fn = open.pop();
            if (fn) {
                waiting.delete(fn);
                if (ran.has(fn)) callsAny ||= reachesOpaque(fn);
                else {
                    ran.add(fn);
                    // A member runs on its class or an instance: `this`
                    // reaches the class's other members.
                    reach(fn.owner);
                    absorb(summaryOf(fn));
                }
            } else if (callsAny && waiting.size > 0) {
                for (const made of waiting) open.push(made);
                waiting.clear();
            } else return;
        }
    };

    const initialized = new Set<IrLocal>();
    const settled: IrLocal[] = [];
    const values = new Map<IrLocal, number | boolean>();
    for (const statement of program.entry.body.statements) {
        const constant =
            statement.kind === "declare" &&
            statement.initializer &&
            !statement.local.reassigned
                ? {
                      local: statement.local,
                      initializer: statement.initializer,
                  }
                : undefined;
        const closure = constant && unview(constant.initializer);
        if (constant && closure?.kind === "closure") {
            bound.set(constant.local, closure.function);
            // A function that ran read the binding ahead of it, and
            // holds this value when it runs again.
            if (read.has(constant.local)) make(closure.function);
            continue;
        }
        runStatement(
            runSummary(
                (visit, visitStatement) =>
                    walker(visit, visitStatement).block({
                        statements: [statement],
                    }),
                accessors,
            ),
        );
        if (!constant || read.has(constant.local)) continue;
        if (plainInitializer(constant.initializer, initialized)) {
            initialized.add(constant.local);
            const value = foldedConstant(constant.initializer, values);
            if (value !== undefined) values.set(constant.local, value);
        } else if (!later.has(constant.local)) settled.push(constant.local);
    }
    return { initialized: [...initialized], settled, values };
}
