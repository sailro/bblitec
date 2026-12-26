/**
 * Library operations given a function that already exists
 * (`rows.map(migrate)`, `rows.sort(this.order)`, `lanes.every(Number.isFinite)`)
 * called with one the call creates, which calls it: `rows.map((row, index)
 * => migrate(row, index))`. Storage and emission then know one form, a
 * closure native code calls with each element as storage holds it.
 */
import ts from "typescript";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { unview } from "./model.js";
import type {
    IrCallee,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
} from "./model.js";
import {
    askedTypeAt,
    callbackArgument,
    callbackParameters,
    ownTypeAt,
} from "./storage-types.js";
import { walkFunction } from "./walk.js";

/** Gives each library operation a callback of its own, whatever function it is given. */
export function createCallbacks(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const created = new CreatedFunctions(program);
    const functionType = ({ declaration }: IrFunction): ts.Type =>
        ownTypeAt(checker, declaration);
    // Those a place whose type names fewer parameters may hold all the
    // same, which the operation gives what the place's type leaves out.
    const closures = new Set<IrFunction>();
    /** The function each local nothing reassigns is declared with. */
    const declared = new Map<IrLocal, IrFunction>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (
                    value.kind === "closure" &&
                    value.function.parameters.length > 1
                )
                    closures.add(value.function);
            },
            (statement) => {
                if (statement.kind !== "declare" || !statement.initializer)
                    return;
                const initializer = unview(statement.initializer);
                if (
                    !statement.local.reassigned &&
                    initializer.kind === "closure"
                )
                    declared.set(statement.local, initializer.function);
            },
        );
    const takesMore = (type: ts.Type, count: number): boolean =>
        [...closures].some(
            (fn) =>
                fn.parameters.length > count &&
                checker.isTypeAssignableTo(functionType(fn), type),
        );

    /** What a callback calls: a function the program declares, by name, a local's, a library's. */
    const calleeOf = (
        value: IrExpression,
        known: IrFunction | undefined,
    ): IrCallee | undefined => {
        const read = unview(value);
        if (read.kind === "global")
            return { kind: "intrinsic", name: read.name, optional: false };
        if (
            known &&
            ts.isFunctionDeclaration(known.declaration) &&
            known.captures.length === 0
        )
            return { kind: "function", function: known };
        return read.kind === "local" && !read.local.reassigned
            ? { kind: "value", value }
            : undefined;
    };

    /** Gives `at` a callback of its own, which calls the function it is given. */
    const createCallback = (at: IrExpression & { kind: "call" }): void => {
        const given = callbackArgument(at);
        if (at.callee.kind !== "intrinsic" || !given) return;
        const { value, index } = given;
        const { node } = value;
        const read = unview(value);
        if (read.kind === "closure" || !ts.isExpression(node)) return;
        const asked = askedTypeAt(checker, node);
        const [context, ...contexts] = asked
            ? checker.getNonNullableType(asked).getCallSignatures()
            : [];
        const signatures = value.type.getCallSignatures();
        // TypeScript infers from the last overload of a function given.
        const signature = signatures.at(-1);
        const overloaded = signatures.length > 1;
        if (
            !context ||
            contexts.length > 0 ||
            !signature ||
            (overloaded && read.kind !== "global") ||
            checker.getNonNullableType(value.type) !== value.type
        )
            return;
        const known =
            read.kind === "local" ? declared.get(read.local) : undefined;
        const count = (known ?? signature).parameters.length;
        if (
            count > callbackParameters(at.callee.name) ||
            count > context.parameters.length ||
            signature.declaration?.parameters.some(
                (each) =>
                    ts.isParameter(each) && each.dotDotDotToken !== undefined,
            ) ||
            (!known && read.kind !== "global" && takesMore(value.type, count))
        )
            return;
        const direct = calleeOf(value, known);
        const { receiver } = at.callee;
        // Another function is evaluated once, among the operation's operands.
        if (
            !direct &&
            (!receiver ||
                at.callee.optional ||
                at.optional ||
                at.arguments.some((argument) => argument.spread))
        )
            return;

        const held = direct
            ? undefined
            : created.create("operation", node, at.type);
        /** The operation's receiver and arguments, in the order they are evaluated. */
        const operands = held && [
            receiver!,
            ...at.arguments.map((argument) => argument.value),
        ];
        const [source, ...taken] =
            operands?.map((operand, position) =>
                readLocal(
                    operand.node,
                    created.parameter(
                        held!,
                        position === 0 ? "source" : "given",
                        operand.type,
                    ),
                ),
            ) ?? [];
        const callee = direct ?? { kind: "value", value: taken[index]! };
        const fn = created.create("callback", node, context.getReturnType());
        const elements = context.parameters
            .slice(0, count)
            .map((each) =>
                created.parameter(
                    fn,
                    each.getName(),
                    checker.getTypeOfSymbol(each),
                ),
            );
        const called =
            callee.kind === "value" ? unview(callee.value) : undefined;
        if (called?.kind === "local") {
            fn.captures.push(called.local);
            called.local.captured = true;
        }
        fn.body.statements.push({
            kind: "return",
            value: {
                node,
                type: (overloaded ? context : signature).getReturnType(),
                kind: "call",
                callee,
                arguments: elements.map((local) => ({
                    value: readLocal(node, local),
                    spread: false,
                })),
                optional: false,
            },
        });
        const operation = {
            ...at,
            callee: {
                ...at.callee,
                ...(source && { receiver: source }),
            },
            arguments: at.arguments.map((argument, position) =>
                position === index
                    ? {
                          value: {
                              node,
                              type: value.type,
                              kind: "closure" as const,
                              function: fn,
                          },
                          spread: false,
                      }
                    : held
                      ? { value: taken[position]!, spread: false }
                      : argument,
            ),
        };
        if (!held) {
            Object.assign(at, operation);
            return;
        }
        held.body.statements.push({ kind: "return", value: operation });
        Object.assign(at, {
            node,
            callee: { kind: "function", function: held },
            arguments: operands!.map((each) => ({
                value: each,
                spread: false,
            })),
        });
    };

    for (const fn of program.functions) {
        const calls: (IrExpression & { kind: "call" })[] = [];
        walkFunction(fn, (value) => {
            if (value.kind === "call") calls.push(value);
        });
        for (const call of calls) createCallback(call);
    }
    created.add();
}
