import ts from "typescript";
import { EmissionMap } from "./emission-transaction.js";
import type { DataLowerer } from "./data-lowering.js";
import { isStringValue, type Value } from "./types.js";
import { compileDateLocaleString } from "./locale.js";
import { isLibraryStatic } from "./symbols.js";
import { nativeFunctionValue } from "./native-function-values.js";
import { EPOCH_MILLISECONDS_CPP } from "./clocks.js";

/**
 * `Date.now` read as a value (`deps.stamp ?? Date.now`): a function reading
 * the wall clock, which the library's reads without its receiver.
 */
export function dateNowFunctionValue(
    context: Parameters<typeof nativeFunctionValue>[0],
    expression: ts.Expression,
): Value | undefined {
    if (
        (ts.isPropertyAccessExpression(expression) &&
            expression.name.text !== "now") ||
        !isLibraryStatic(context.checker, expression, "Date", "now")
    )
        return undefined;
    return nativeFunctionValue(
        context,
        expression,
        {
            kind: "function",
            parameters: [],
            result: { kind: "number" },
            identity: true,
        },
        `return ${EPOCH_MILLISECONDS_CPP};`,
    );
}

/** The default Intl formatter captures its host time zone at construction. */
export function compileDateTimeFormat(
    lowerer: DataLowerer,
    expression: ts.CallExpression | ts.NewExpression,
): Value | undefined {
    if (
        !isLibraryStatic(
            lowerer.context.checker,
            lowerer.context.unwrap(expression.expression),
            "Intl",
            "DateTimeFormat",
        )
    )
        return undefined;
    if (expression.arguments?.length)
        lowerer.context.fail(
            expression,
            "Intl.DateTimeFormat currently supports the default locale and options.",
        );
    lowerer.context.reachJsData();
    return {
        kind: "data",
        cpp: "bbl::js::make_date_time_format()",
        dataType: { kind: "date-time-format" },
        impure: true,
    };
}

export function compileDateTimeFormatMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value {
    if (method !== "resolvedOptions")
        lowerer.context.fail(
            call,
            `Intl.DateTimeFormat.${method} is not lowered.`,
        );
    lowerer.context.expectArgumentCount(call, 0, 0);
    const timeZone = lowerer.context.bindings.pinValueToTemporary(
        { kind: "string", cpp: `*(${owner.cpp})` },
        "resolved_time_zone",
    );
    return { kind: "record", cpp: "", recordProperties: { timeZone } };
}

/** Date instances retain identity and a mutable, clipped millisecond value. */
export function compileDateNew(
    lowerer: DataLowerer,
    expression: ts.NewExpression,
): Value | undefined {
    const context = lowerer.context;
    if (context.libraryGlobal(expression.expression) !== "Date")
        return undefined;
    const args = expression.arguments ?? [];
    if (args.some(ts.isSpreadElement) || args.length > 7)
        context.fail(
            expression,
            "Date construction takes a year and up to six numeric fields as separate arguments.",
        );
    context.reachJsData();
    // `new Date(year, month, ...)`: the `Date.UTC` fields read as local time.
    if (args.length > 1) {
        context.reachFeature("data:locale", expression);
        return {
            kind: "data",
            cpp: `bbl::js::make_date(bbl::pal::utc_from_local(bbl::js::date_utc(${dateFieldsCpp(lowerer, args)})))`,
            dataType: { kind: "date" },
            impure: true,
        };
    }
    const value = args[0] ? context.compileValue(args[0]) : undefined;
    const timestamp = !value
        ? "bbl::js::epoch_milliseconds()"
        : value.dataType?.kind === "date"
          ? `*(${value.cpp})`
          : value.kind === "number"
            ? context.castNumber(value, "double")
            : isStringValue(value)
              ? dateStringValue(lowerer, value, args[0]!)
              : context.fail(
                    args[0]!,
                    "Date construction requires a numeric timestamp, standardized date-time string or Date value.",
                );
    return {
        kind: "data",
        cpp: `bbl::js::make_date(${timestamp})`,
        dataType: { kind: "date" },
        impure: true,
    };
}

function dateStringValue(
    lowerer: DataLowerer,
    value: Value,
    node: ts.Node,
): string {
    lowerer.context.reachJsData();
    lowerer.context.reachFeature("data:locale", node);
    return `bbl::pal::parse_date(${lowerer.compileKnownValueForSink(value, { kind: "string" }, node)})`;
}

export function compileDateParse(
    lowerer: DataLowerer,
    call: ts.CallExpression,
): Value {
    lowerer.context.expectArgumentCount(call, 1, 1);
    const argument = call.arguments[0]!;
    const value = lowerer.context.compileValue(argument);
    if (!isStringValue(value))
        lowerer.context.fail(
            argument,
            "Date.parse requires a standardized date-time string; other coercions are not represented.",
        );
    return {
        kind: "number",
        cpp: dateStringValue(lowerer, value, argument),
        dataType: { kind: "number" },
    };
}

/** The calendar and clock fields the `get<Field>`/`getUTC<Field>` getters read. */
const DATE_FIELDS: ReadonlyMap<string, string> = new EmissionMap([
    ["FullYear", "year"],
    ["Month", "month"],
    ["Date", "date"],
    ["Day", "weekday"],
    ["Hours", "hours"],
    ["Minutes", "minutes"],
    ["Seconds", "seconds"],
    ["Milliseconds", "milliseconds"],
]);

/** How many fields each `set<Field>`/`setUTC<Field>` setter takes, from its own on. */
const DATE_SETTER_ARITY: ReadonlyMap<string, number> = new EmissionMap([
    ["FullYear", 3],
    ["Month", 2],
    ["Date", 1],
    ["Hours", 4],
    ["Minutes", 3],
    ["Seconds", 2],
    ["Milliseconds", 1],
]);

/**
 * A Date field method: a getter (`getUTC<Field>` reads the time value as
 * UTC, `get<Field>` as local time in the host time zone, which the locale
 * PAL resolves), or a setter taking up to `arity` fields from its own on,
 * which replace those of the time value read the same way.
 */
export interface DateFieldMethod {
    readonly setter: boolean;
    readonly utc: boolean;
    readonly field: string;
    readonly arity: number;
}

/** The Date method names `dateFieldMethod` classifies, a getter's and a setter's for each field. */
export const DATE_FIELD_METHODS: readonly string[] = [...DATE_FIELDS.keys()]
    .flatMap((name) => [
        `get${name}`,
        `getUTC${name}`,
        `set${name}`,
        `setUTC${name}`,
    ])
    .filter((method) => dateFieldMethod(method) !== undefined);

/** `method` as a Date field getter or setter, or undefined for another method. */
export function dateFieldMethod(method: string): DateFieldMethod | undefined {
    const setter = method.startsWith("set");
    if (!setter && !method.startsWith("get")) return undefined;
    const utc = method.startsWith(setter ? "setUTC" : "getUTC");
    const name = method.slice(utc ? 6 : 3);
    const field = DATE_FIELDS.get(name);
    const arity = setter ? DATE_SETTER_ARITY.get(name) : 0;
    return field === undefined || arity === undefined
        ? undefined
        : { setter, utc, field, arity };
}

/**
 * A Date field method's call on `date` (the C++ of a `bbl::js::Date`): a
 * getter's read, or a setter's store of `fields` (numbers), which returns
 * the new time value.
 */
export function dateFieldMethodCpp(
    method: DateFieldMethod,
    date: string,
    fields: readonly string[],
): string {
    const field = `bbl::js::DateField::${method.field}`;
    return method.setter
        ? `bbl::${method.utc ? "js::date_set_utc" : "pal::date_set_local"}(${date}, ${field}, {${fields.join(", ")}})`
        : `bbl::${method.utc ? "js::date_utc_field" : "pal::date_local_field"}(${date}, ${field})`;
}

/** A Date field getter or setter (`dateFieldMethod`). */
function compileDateField(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value | undefined {
    const spec = dateFieldMethod(method);
    if (!spec) return undefined;
    const context = lowerer.context;
    if (!spec.setter) {
        context.expectArgumentCount(call, 0, 0);
        if (!spec.utc) context.reachFeature("data:locale", call);
        return {
            kind: "number",
            cpp: dateFieldMethodCpp(spec, owner.cpp, []),
            dataType: { kind: "number" },
        };
    }
    if (call.arguments.some(ts.isSpreadElement))
        context.fail(
            call,
            `Date.${method} takes its fields as separate arguments.`,
        );
    context.expectArgumentCount(call, 1, spec.arity);
    if (!spec.utc) context.reachFeature("data:locale", call);
    const receiver = context.bindings.pinValueToTemporary(
        owner,
        "date_receiver",
    );
    const fields = call.arguments.map((argument) =>
        lowerer.compileNumberArgument(argument, ""),
    );
    return {
        kind: "number",
        cpp: dateFieldMethodCpp(spec, receiver.cpp, fields),
        dataType: { kind: "number" },
        impure: true,
    };
}

/**
 * `Date.UTC(year, month?, ...)`: each argument converts to a number in
 * order; an omitted month is 0, an omitted day 1 and an omitted time field 0.
 */
export function compileDateUtc(
    lowerer: DataLowerer,
    call: ts.CallExpression,
): Value {
    const context = lowerer.context;
    if (call.arguments.length > 7 || call.arguments.some(ts.isSpreadElement))
        context.fail(
            call,
            "Date.UTC takes a year and up to six numeric fields as separate arguments.",
        );
    context.reachJsData();
    return {
        kind: "number",
        cpp: `bbl::js::date_utc(${dateFieldsCpp(lowerer, call.arguments)})`,
        dataType: { kind: "number" },
    };
}

/** `Date.UTC`'s seven fields: each argument as a number, a missing one defaulted. */
function dateFieldsCpp(
    lowerer: DataLowerer,
    args: readonly ts.Expression[],
): string {
    return dateUtcArgumentsCpp(
        args.map((argument) => lowerer.compileNumberArgument(argument, "")),
    );
}

/**
 * `bbl::js::date_utc`'s seven arguments from up to seven given fields (the
 * C++ of numbers): a missing year is NaN, a missing month 0, a missing day
 * 1 and a missing time field 0.
 */
export function dateUtcArgumentsCpp(fields: readonly string[]): string {
    const defaults = ["std::numeric_limits<double>::quiet_NaN()", "0.0", "1.0"];
    return Array.from(
        { length: 7 },
        (_, index) => fields[index] ?? defaults[index] ?? "0.0",
    ).join(", ");
}

export function compileDateMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value {
    const context = lowerer.context;
    context.reachJsData();
    const field = compileDateField(lowerer, call, owner, method);
    if (field) return field;
    switch (method) {
        case "getTimezoneOffset":
            context.expectArgumentCount(call, 0, 0);
            context.reachFeature("data:locale", call);
            return {
                kind: "number",
                cpp: `bbl::pal::date_time_zone_offset(${owner.cpp})`,
                dataType: { kind: "number" },
            };
        case "toISOString":
            context.expectArgumentCount(call, 0, 0);
            return {
                kind: "string",
                cpp: `bbl::js::date_iso_string(${owner.cpp})`,
            };
        case "getTime":
        case "valueOf":
            context.expectArgumentCount(call, 0, 0);
            return { kind: "number", cpp: `*(${owner.cpp})` };
        case "setTime": {
            context.expectArgumentCount(call, 1, 1);
            const receiver = context.bindings.pinValueToTemporary(
                owner,
                "date_receiver",
            );
            const timestamp = context.compileNumber(
                call.arguments[0]!,
                "double",
            );
            return {
                kind: "number",
                cpp: `(*(${receiver.cpp}) = bbl::js::date_time_clip(${timestamp}))`,
                impure: true,
            };
        }
        default:
            return (
                compileDateLocaleString(lowerer, call, owner, method) ??
                context.fail(call, `Date.${method} is not lowered.`)
            );
    }
}
