/**
 * Whether a run-time text a markup is built of can hold markup of its own:
 * one that cannot is text wherever the markup puts it, and one that may is
 * parsed with the markup around it.
 */
import { holdsOnly } from "../compiler/type-facts.js";
import { passedArguments, unview } from "./engine.js";
import {
    localInitializer,
    type IrExpression,
    type IrFunction,
    type IrLocal,
} from "./model.js";
import { calledFunction } from "./storage-types.js";
import { returnedValues } from "./walk.js";

/** The library methods whose text holds no markup its receiver and arguments do not. */
const KEEPING_METHODS: ReadonlySet<string> = new Set([
    "Number.prototype.toExponential",
    "Number.prototype.toFixed",
    "Number.prototype.toLocaleString",
    "Number.prototype.toPrecision",
    "Number.prototype.toString",
    "String.prototype.at",
    "String.prototype.charAt",
    "String.prototype.concat",
    "String.prototype.padEnd",
    "String.prototype.padStart",
    "String.prototype.repeat",
    "String.prototype.slice",
    "String.prototype.substr",
    "String.prototype.substring",
    "String.prototype.toLowerCase",
    "String.prototype.toUpperCase",
    "String.prototype.trim",
    "String.prototype.trimEnd",
    "String.prototype.trimStart",
]);

/** Whether a text holds no tag and no character reference. */
const plain = (text: string): boolean => !/[<&]/.test(text);

/**
 * Whether the text of `value` holds no markup on any run, as its kind, the
 * strings generation knows it may be (`alternatives`) and what it is built of
 * show; false where they do not.
 */
export function markupFree(
    value: IrExpression,
    alternatives: (value: IrExpression) => readonly string[] | undefined,
): boolean {
    const reading = new Set<IrLocal | IrFunction>();
    const within = (
        owner: IrLocal | IrFunction,
        values: readonly IrExpression[] | undefined,
    ): boolean => {
        if (!values || values.length === 0 || reading.has(owner)) return false;
        reading.add(owner);
        try {
            return values.every(free);
        } finally {
            reading.delete(owner);
        }
    };
    const free = (expression: IrExpression): boolean => {
        const read = unview(expression);
        if (
            holdsOnly(read.type, [
                "number",
                "boolean",
                "bigint",
                "null",
                "undefined",
            ])
        )
            return true;
        const known = alternatives(read);
        if (known) return known.every(plain);
        switch (read.kind) {
            case "template":
                return read.strings.every(plain) && read.values.every(free);
            case "binary":
                return (
                    read.operator === "+" && free(read.left) && free(read.right)
                );
            case "logical":
                return free(read.left) && free(read.right);
            case "conditional":
                return free(read.then) && free(read.otherwise);
            case "local": {
                if (read.local.reassigned) return false;
                const initializer = localInitializer(read.local);
                return within(
                    read.local,
                    initializer ? [initializer] : passedArguments(read.local),
                );
            }
            case "call": {
                const { callee } = read;
                const called =
                    callee.kind === "function"
                        ? callee.function
                        : callee.kind === "value"
                          ? calledFunction(callee.value)
                          : undefined;
                if (called) return within(called, returnedValues(called));
                if (callee.kind !== "intrinsic") return false;
                const passed = read.arguments.every(
                    (argument) => !argument.spread && free(argument.value),
                );
                return callee.receiver
                    ? KEEPING_METHODS.has(callee.name) &&
                          passed &&
                          free(callee.receiver)
                    : callee.name === "String" && passed;
            }
            default:
                return false;
        }
    };
    return free(value);
}
