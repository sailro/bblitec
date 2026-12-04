
/** Reached mutable query state invalidates earlier deployment-query folds. */
export class RuntimeSearchParamsRequired extends Error {
    constructor(readonly location = false) {
        super("Query state requires retained runtime storage.");
    }
}


/**
 * `new URLSearchParams(search).get(key)` for a query generation knows,
 * folded by the platform's own parser, so it answers exactly what the
 * reference page sees.
 */
export function foldedSearchParamGet(
    search: string,
    key: string,
): string | null {
    return new URLSearchParams(search).get(key);
}

/** `new URLSearchParams(search).has(key, value?)`, folded as {@link foldedSearchParamGet}. */
export function foldedSearchParamHas(
    search: string,
    key: string,
    value?: string,
): boolean {
    const parameters = new URLSearchParams(search);
    return value === undefined
        ? parameters.has(key)
        : parameters.has(key, value);
}




