// Enum-like intrinsic options: a string the pin's table names a native
// spelling for (an address mode, a filter, a depth compare, a topology).
// One reader for all of them: a generation-known string looks its entry
// up, a `?:` lowers each arm, and a run-time member of a string literal
// union selects among its members' entries. A string outside the table
// refuses with the reader's own message.
import type ts from "typescript";
import { unlessRuntimeValue } from "./compile-error.js";
import type { LoweringServices } from "./lowering-services.js";

/** Each accepted string's native spelling. */
export type OptionTable = Readonly<Record<string, string>>;

/** What a reader names its option and the strings it accepts. */
export interface TableOption {
    readonly table: OptionTable;
    /** The refusal of a string outside the table. */
    readonly refusal: string | ((key: string) => string);
    /** The option's name in a run-time refusal: "texture address mode". */
    readonly name: string;
    /** The label of a run-time selection's temporary. */
    readonly label: string;
}

/** A string's entry, or the option's refusal at `node`. */
export function tableEntry(
    context: Pick<LoweringServices, "fail">,
    option: TableOption,
    key: string,
    node: ts.Node,
): string {
    return tableEntryOr(option, key, (message) => context.fail(node, message));
}

/** A string's entry, or the option's refusal through `fail`. */
export function tableEntryOr(
    option: TableOption,
    key: string,
    fail: (message: string) => never,
): string {
    return Object.prototype.hasOwnProperty.call(option.table, key)
        ? option.table[key]!
        : fail(
              typeof option.refusal === "string"
                  ? option.refusal
                  : option.refusal(key),
          );
}

/**
 * The generation-known string an option expression names, checked against
 * the table: for an option a generation-time decision reads.
 */
export function staticTableOption(
    context: Pick<LoweringServices, "compileStringLiteral" | "fail">,
    option: TableOption,
    expression: ts.Expression,
): string {
    const key =
        unlessRuntimeValue(() => context.compileStringLiteral(expression)) ??
        context.fail(
            expression,
            `A ${option.name} must be a generation-known string.`,
        );
    tableEntry(context, option, key, expression);
    return key;
}

/** The native spelling of a generation-known option string. */
export function staticTableEntry(
    context: Pick<LoweringServices, "compileStringLiteral" | "fail">,
    option: TableOption,
    expression: ts.Expression,
): string {
    return tableEntry(
        context,
        option,
        staticTableOption(context, option, expression),
        expression,
    );
}
