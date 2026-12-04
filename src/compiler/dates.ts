import { EmissionMap } from "./emission-transaction.js";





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

