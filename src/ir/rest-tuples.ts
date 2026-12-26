/**
 * A rest parameter whose type is a tuple of a fixed length
 * (`(...args: Parameters<typeof build>) => build(...args)`), read only as the
 * arguments it stands for: spelled as one parameter per element, so that
 * storage and emission know one form of a closure and no array is made.
 */
import ts from "typescript";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import type {
    IrArgument,
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
} from "./model.js";
import { boundedTupleElements, absentOf } from "../compiler/type-facts.js";
import { rewriteFunction, rewriter, walkFunction } from "./walk.js";

type TupleElement = NonNullable<
    ReturnType<typeof boundedTupleElements>
>[number];

const isOptional = ({ flags }: TupleElement): boolean =>
    (flags & ts.ElementFlags.Optional) !== 0;

const admitsNone = ({ type }: TupleElement): boolean =>
    ["undefined", "both"].includes(absentOf(type));

/** Whether the function a call names takes its own arguments as a list, whose length then tells an absent one. */
function takesList(
    checker: ts.TypeChecker,
    call: IrExpression & { kind: "call" },
): boolean {
    const { callee } = call;
    if (callee.kind === "function")
        return callee.function.parameters.at(-1)?.rest === true;
    const method =
        callee.kind === "method"
            ? checker
                  .getNonNullableType(callee.receiver.type)
                  .getProperty(callee.name)
            : undefined;
    const type =
        callee.kind === "value"
            ? callee.value.type
            : method && checker.getTypeOfSymbol(method);
    const signatures =
        type && checker.getNonNullableType(type).getCallSignatures();
    return (
        !signatures?.length ||
        signatures.some((signature) => {
            const declared = signature.parameters.at(-1)?.valueDeclaration;
            return (
                declared !== undefined &&
                ts.isParameter(declared) &&
                declared.dotDotDotToken !== undefined
            );
        })
    );
}

/** Gives each such function its parameters. */
export function spellRestTuples(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const elements = new Map<IrLocal, readonly TupleElement[]>();
    for (const fn of program.functions) {
        const last = fn.parameters.at(-1);
        if (!last?.rest || last.local.reassigned) continue;
        const types = boundedTupleElements(checker, last.local.type);
        if (types?.every((each) => !isOptional(each) || admitsNone(each)))
            elements.set(last.local, types);
    }
    if (elements.size === 0) return;

    // Every read of one is a call's last arguments, or one element.
    const reads = new Map<IrLocal, number>();
    const spelled = new Map<IrLocal, number>();
    const count = (
        counts: Map<IrLocal, number>,
        value: IrExpression,
        index?: number,
    ): void => {
        if (value.kind !== "local") return;
        const types = elements.get(value.local);
        if (types && (index === undefined || index < types.length))
            counts.set(value.local, (counts.get(value.local) ?? 0) + 1);
    };
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            count(reads, value);
            if (value.kind === "element" && value.index.kind === "constant") {
                const { value: index } = value.index;
                if (
                    typeof index === "number" &&
                    Number.isInteger(index) &&
                    index >= 0
                )
                    count(spelled, value.object, index);
            }
            if (value.kind !== "call") return;
            const last = value.arguments.at(-1);
            if (!last?.spread || last.value.kind !== "local") return;
            const types = elements.get(last.value.local);
            if (
                types &&
                (!types.some(isOptional) || !takesList(checker, value))
            )
                count(spelled, last.value);
        });

    const created = new CreatedFunctions(program);
    const parameters = new Map<IrLocal, readonly IrLocal[]>();
    for (const fn of program.functions) {
        const rest = fn.parameters.at(-1)?.local;
        const types = rest && elements.get(rest);
        if (!types || reads.get(rest) !== spelled.get(rest)) continue;
        fn.parameters.pop();
        parameters.set(
            rest,
            types.map(({ type }, index) => {
                const local = created.parameter(
                    fn,
                    `${rest.name}${index}`,
                    type,
                );
                local.captured = rest.captured;
                return local;
            }),
        );
    }
    if (parameters.size === 0) return;
    for (const fn of program.functions) spell(fn, parameters);
}

function spell(
    fn: IrFunction,
    parameters: ReadonlyMap<IrLocal, readonly IrLocal[]>,
): void {
    const captured = fn.captures.flatMap(
        (local) => parameters.get(local) ?? [local],
    );
    fn.captures.splice(0, fn.captures.length, ...captured);
    const replace = (value: IrExpression): IrExpression | undefined => {
        if (
            value.kind === "element" &&
            value.object.kind === "local" &&
            value.index.kind === "constant"
        ) {
            const locals = parameters.get(value.object.local);
            const local = locals?.[Number(value.index.value)];
            return local && readLocal(value.node, local);
        }
        if (value.kind !== "call") return undefined;
        const last = value.arguments.at(-1);
        const locals =
            last?.spread && last.value.kind === "local"
                ? parameters.get(last.value.local)
                : undefined;
        if (!locals) return undefined;
        const spread = locals.map((local): IrArgument => ({
            value: readLocal(last!.value.node, local),
            spread: false,
        }));
        return entered({
            ...value,
            arguments: [...value.arguments.slice(0, -1), ...spread],
        });
    };
    const entered = (value: IrExpression): IrExpression =>
        rewriter(replace).expression(value);
    rewriteFunction(fn, replace);
}
