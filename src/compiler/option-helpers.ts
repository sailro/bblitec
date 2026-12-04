import type { LoweringServices } from "./lowering-services.js";
// Shared option-lowering helpers.
//
// The option compilers agree on three small contracts: an options
// object may only carry the properties the reached lowering reads, a
// count lowers to a positive integer literal (or the engine's own
// msaaSamples), and an optional flag folds to a static boolean. They
// are declared once here so every per-domain option module states the
// same rule instead of carrying its own copy.
import ts from "typescript";
import { jsonScalarLiteral, notJson, plainDataMembers } from "./syntax.js";

export interface ObjectValidationContext extends Pick<
    LoweringServices,
    "propertyName" | "fail" | "objectProperties"
> {}







/** What evaluating an option the pin never reads needs. */
export interface DiscardOptionContext extends Pick<
    LoweringServices,
    | "evaluationOrder"
    | "objectProperties"
    | "compileValue"
    | "emitDiscardedValue"
    | "fail"
> {}


/** What the static folds read, as a lowering context carries it. */
export interface PositiveIntegerContext extends Pick<
    LoweringServices,
    "resolveStaticExpression" | "libraryGlobal" | "fail" | "checker"
> {}




/** The sample counts WebGPU takes, as the pin types them (`1 | 4`). */
export function isSampleCount(count: number): count is 1 | 4 {
    return count === 1 || count === 4;
}



/** A positive count as its native literal (`512u`); `fail` refuses another number. */
export function positiveCountLiteral(
    value: number,
    fail: (message: string) => never,
): string {
    if (!Number.isInteger(value) || value <= 0)
        fail("Expected a positive integer literal.");
    // The literal is a 32-bit native count.
    if (value > 0xffff_ffff)
        fail(
            `A count of ${value} exceeds the 32-bit native count (4294967295).`,
        );
    return `${value}u`;
}

export interface StaticBooleanContext extends Pick<
    LoweringServices,
    "resolveStaticExpression" | "compileBoolean" | "fail"
> {}






/**
 * A number an option carries as a value rather than as an expression.
 *
 * Most options lower to a native expression, but some have to be *known* at
 * generation: a shader the pin composes from an option's value, and the
 * effect parameter table a post-process record carries, are both settled
 * before any native code exists. Anything `staticNumberValue` cannot fold is
 * refused rather than defaulted.
 */
/** A value an option needs static that is not, by its `label`, in either pipeline. */
export const STATIC_NUMBER_REFUSAL = (label: string): string =>
    `${label} must be a static number.`;


/** What reading a JSON literal out of the source needs. */
interface StaticJsonContext extends Pick<
    LoweringServices,
    "resolveStaticExpression"
> {}

/**
 * One JSON value out of the source, or `notJson`.
 *
 * Two families read a document straight out of the scene's own text — a node
 * material's graph and a node particle's — and both draw the same line: a
 * literal is data and cannot drift, so it is folded, while anything the
 * source computes is a module generation runs instead. With `leaf`, a part
 * that is not JSON holds what `leaf` reads it as, `notJson` where nothing.
 */
function staticJsonValue(
    context: StaticJsonContext,
    expression: ts.Expression,
    leaf?: (expression: ts.Expression) => unknown,
): unknown {
    const value = staticJsonData(context, expression, leaf);
    return value === notJson && leaf ? leaf(expression) : value;
}

function staticJsonData(
    context: StaticJsonContext,
    expression: ts.Expression,
    leaf: ((expression: ts.Expression) => unknown) | undefined,
): unknown {
    const node = context.resolveStaticExpression(expression);
    if (ts.isObjectLiteralExpression(node)) {
        // A `__proto__` setter, spread, method or run-time key is no JSON.
        const members = plainDataMembers(node);
        if (!members) return notJson;
        const value: Record<string, unknown> = {};
        for (const { kind, key, value: initializer } of members) {
            if (kind !== "property") return notJson;
            const member = staticJsonValue(context, initializer, leaf);
            if (member === notJson) return notJson;
            // An own `["__proto__"]` key is data; `=` would set the prototype.
            Object.defineProperty(value, key, {
                value: member,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
        return value;
    }
    if (ts.isArrayLiteralExpression(node)) {
        const values: unknown[] = [];
        for (const element of node.elements) {
            if (
                ts.isSpreadElement(element) ||
                ts.isOmittedExpression(element)
            ) {
                return notJson;
            }
            const member = staticJsonValue(context, element, leaf);
            if (member === notJson) return notJson;
            values.push(member);
        }
        return values;
    }
    return jsonScalarLiteral(node);
}


/**
 * The member of the pinned `enumName` an expression names: the member it
 * reads (`PhysicsShapeType.SPHERE`), else the one whose value it has where
 * the caller knows it (`value`).
 */
export function pinnedEnumMemberNamed(
    symbols: {
        importedName(node: ts.Node): string | undefined;
        pinnedEnumMemberForValue(
            expression: ts.Expression,
            enumName: string,
            value: number,
        ): string | undefined;
    },
    expression: ts.Expression,
    enumName: string,
    value: number | undefined,
): string | undefined {
    return (
        pinnedEnumMember(symbols, expression, enumName) ??
        (value === undefined
            ? undefined
            : symbols.pinnedEnumMemberForValue(expression, enumName, value))
    );
}

/** The member of the pinned `enumName` an expression reads, or undefined when it reads none. */
function pinnedEnumMember(
    symbols: { importedName(node: ts.Node): string | undefined },
    expression: ts.Expression,
    enumName: string,
): string | undefined {
    return ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        symbols.importedName(expression.expression) === enumName
        ? expression.name.text
        : undefined;
}



