/**
 * The native structs emission holds on the stack (`native_N`, no
 * `bbl::js::make_ref`): an object whose identity nothing can observe.
 *
 * - A local nothing reassigns or captures, declared with an object literal
 *   or with a call returning a new one, where every read of it is the
 *   object of a field read or store: no value, argument, comparison,
 *   element, closure or other place holds the object.
 * - A function called by name whose every `return` gives an object
 *   literal, and whose body ends on no path without one or a `throw`: a
 *   call of it whose result only such a local or a field read takes calls
 *   its body, which returns the struct by value. Every other call, and the
 *   function as a value, keeps the reference its allocating wrapper
 *   returns.
 *
 * Both are decided per call site and per local: no caller changes what
 * another one gets.
 */
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrNativeStruct,
    IrProgram,
    IrRepresentation,
    IrStorage,
} from "./model.js";
import { unview } from "./model.js";
import { walkFunction, walker } from "./walk.js";

/** The most fields a struct held on the stack has: one returned by value stays a short copy. */
const STACK_STRUCT_FIELDS = 8;

export interface StackStructs {
    /** The locals declared as a struct on the stack. */
    readonly locals: ReadonlySet<IrLocal>;
    /** The calls that call their function's body, which returns its struct by value. */
    readonly calls: ReadonlySet<IrExpression>;
    /** The functions some call of `calls` calls: each defines that body and its allocating wrapper. */
    readonly functions: ReadonlySet<IrFunction>;
}

/** What emission alone knows of a program's functions, locals and reads. */
export interface StackStructEmission {
    /** Whether `fn` is defined as a function a call calls by name: no entry, constructor or function emission absorbs. */
    defined(fn: IrFunction): boolean;
    /** Whether `fn`'s body is spelled: no function emission absorbs. */
    spelled(fn: IrFunction): boolean;
    /** Whether `fn`'s body leaves by `return` or `throw` on every path: its end, which returns undefined, is never reached. */
    exits(fn: IrFunction): boolean;
    /** Whether `local` is a variable of its function's body: no global, no engine object. */
    variable(local: IrLocal): boolean;
    /** Whether a property of `object` is its struct's field: no engine spelling reads or stores it. */
    fieldOwner(object: IrExpression): boolean;
}

export function findStackStructs(
    program: IrProgram,
    storage: IrStorage,
    emission: StackStructEmission,
): StackStructs {
    const structs = new Map(
        storage.nativeStructs().map((struct) => [struct.id, struct]),
    );
    /**
     * The struct a representation holds a reference to, where its objects
     * may live on the stack. Its places may hold none (its group's absent
     * value): a literal, and a call returning only literals, give one.
     */
    const stackStruct = (
        representation: IrRepresentation,
    ): IrNativeStruct | undefined => {
        if (representation.kind !== "struct") return undefined;
        const struct = structs.get(representation.id);
        // A literal's struct, no class's (accessors, methods on `this`) nor
        // a tuple's (read by index).
        return struct?.literalOnly === true &&
            struct.length === undefined &&
            struct.fields.length <= STACK_STRUCT_FIELDS
            ? struct
            : undefined;
    };
    const structOf = (
        value: IrExpression | IrLocal,
    ): IrNativeStruct | undefined => stackStruct(storage.representation(value));
    const resultOf = (fn: IrFunction): IrNativeStruct | undefined => {
        const representation = storage.representation(fn);
        return representation.kind === "function"
            ? stackStruct(representation.result)
            : undefined;
    };
    /** `value` under its views, where each of them holds `struct` as it does: no view converts it. */
    const under = (
        value: IrExpression,
        struct: IrNativeStruct,
    ): IrExpression | undefined => {
        let current = value;
        for (;;) {
            if (structOf(current) !== struct) return undefined;
            if (current.kind !== "view") return current;
            current = current.value;
        }
    };
    /** Whether `name` is a member of `struct` its objects hold. */
    const holds = (struct: IrNativeStruct, name: string): boolean =>
        struct.fields.some((field) => field.name === name && !field.neverSet);

    const returning = new Map<IrFunction, boolean>();
    /**
     * Whether every `return` of `fn` gives an object literal its result's
     * struct holds, none through a `finally` block (whose pending return
     * holds a reference), and its body's end gives no undefined.
     */
    const returnsLiteral = (fn: IrFunction): boolean => {
        const known = returning.get(fn);
        if (known !== undefined) return known;
        const struct = resultOf(fn);
        let answer =
            struct !== undefined &&
            !fn.async &&
            !fn.generator &&
            emission.defined(fn) &&
            emission.exits(fn) &&
            storage.reachable(fn);
        let returns = 0;
        if (struct !== undefined && answer)
            walkFunction(
                fn,
                () => undefined,
                (statement) => {
                    if (statement.kind === "try" && statement.finalizer)
                        answer = false;
                    if (statement.kind !== "return") return;
                    returns++;
                    if (
                        !statement.value ||
                        under(statement.value, struct)?.kind !== "object"
                    )
                        answer = false;
                },
            );
        answer &&= returns > 0;
        returning.set(fn, answer);
        return answer;
    };
    const locals = new Set<IrLocal>();
    const calls = new Set<IrExpression>();
    const functions = new Set<IrFunction>();
    /**
     * Whether `value` is, under its views, a call giving a new `struct`
     * its function's body returns by value: the call then calls that body.
     */
    const callsBody = (
        value: IrExpression,
        struct: IrNativeStruct,
    ): boolean => {
        const call = under(value, struct);
        if (
            call?.kind !== "call" ||
            call.optional ||
            call.callee.kind !== "function" ||
            call.arguments.some((argument) => argument.spread) ||
            resultOf(call.callee.function) !== struct ||
            !returnsLiteral(call.callee.function)
        )
            return false;
        calls.add(call);
        functions.add(call.callee.function);
        return true;
    };
    for (const fn of program.functions) {
        // The top level runs once, and a coroutine's frame is not a stack.
        if (
            fn === program.entry ||
            program.startup.includes(fn) ||
            fn.async ||
            fn.generator ||
            !emission.spelled(fn) ||
            !storage.reachable(fn)
        )
            continue;
        /** Each declared local's initializer; none for one declared twice or without one. */
        const initializers = new Map<IrLocal, IrExpression | undefined>();
        const reads = new Map<IrLocal, number>();
        const written = new Set<IrLocal>();
        /** The objects of the field reads and, with `store`, of the field stores. */
        const fieldObjects: {
            readonly object: IrExpression;
            readonly name: string;
            readonly store: boolean;
        }[] = [];
        /** The links of the optional chains, which bind and test their objects. */
        const chained = new Set<IrExpression>();
        walkFunction(
            fn,
            (expression) => {
                switch (expression.kind) {
                    case "local":
                        reads.set(
                            expression.local,
                            (reads.get(expression.local) ?? 0) + 1,
                        );
                        break;
                    case "property":
                        if (!expression.optional)
                            fieldObjects.push({
                                object: expression.object,
                                name: expression.name,
                                store: false,
                            });
                        break;
                    case "assign":
                    case "update": {
                        const target = expression.target;
                        if (target.kind === "property")
                            fieldObjects.push({
                                object: target.object,
                                name: target.name,
                                store: true,
                            });
                        else if (target.kind === "local")
                            written.add(target.local);
                        break;
                    }
                    case "optional-chain":
                        walker((link) => chained.add(link)).expression(
                            expression.value,
                        );
                        break;
                }
            },
            (statement) => {
                if (statement.kind === "declare")
                    initializers.set(
                        statement.local,
                        initializers.has(statement.local)
                            ? undefined
                            : statement.initializer,
                    );
            },
        );
        const fieldReads = new Map<IrLocal, number>();
        for (const { object, name, store } of fieldObjects) {
            const base = unview(object);
            if (chained.has(base) || !emission.fieldOwner(object)) continue;
            const struct = structOf(base);
            if (!struct || !holds(struct, name)) continue;
            if (base.kind !== "local") {
                // `f(x).field`: the call's struct is read once and dropped.
                // A store through it holds the reference its place binds.
                if (!store) callsBody(object, struct);
                continue;
            }
            if (
                under(object, struct) === base &&
                structOf(base.local) === struct
            )
                fieldReads.set(
                    base.local,
                    (fieldReads.get(base.local) ?? 0) + 1,
                );
        }
        for (const [local, initializer] of initializers) {
            const struct = structOf(local);
            if (
                !initializer ||
                !struct ||
                local.reassigned ||
                local.captured ||
                written.has(local) ||
                !emission.variable(local) ||
                reads.get(local) !== fieldReads.get(local)
            )
                continue;
            if (
                under(initializer, struct)?.kind === "object" ||
                callsBody(initializer, struct)
            )
                locals.add(local);
        }
    }
    return { locals, calls, functions };
}
