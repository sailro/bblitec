




/**
 * The default-library Error constructors a scene throws, holds and
 * catches. Owned exception pointers preserve identity, names and represented
 * error causes through native throws, catches and promise rejections.
 */
export const ERROR_CONSTRUCTORS: ReadonlySet<string> = new Set([
    "Error",
    "RangeError",
    "TypeError",
    "SyntaxError",
    "ReferenceError",
    "EvalError",
    "URIError",
    "AggregateError",
]);







