// An options literal's conditional spread (`...(test ? { a } : {})`), as
// both pipelines resolve it: each arm resolved as a plain literal, and an
// option the arms resolve apart selected by the spread's test where it is
// read.

/** The refusals of an options literal's conditional spread. */
export const CONDITIONAL_OPTIONS = {
    predicate:
        "Conditional static options require a side-effect-free predicate independent of earlier option evaluations.",
    plainValues: "Options under a conditional spread take plain values.",
    fixed: (name: string): string =>
        `Option '${name}' decides generated resources: a run-time condition cannot select it.`,
} as const;

/**
 * The options two arms resolve to under the test `condition` (C++): one
 * they spell alike as it is, another selected by the test; `fixed` options
 * decide generated artifacts and refuse to differ.
 */
export function selectConditionalOptions(
    condition: string,
    then: Readonly<Record<string, string>>,
    otherwise: Readonly<Record<string, string>>,
    fixed: readonly string[],
    fail: (message: string) => never,
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(then).map(([name, selected]) => {
            const other = otherwise[name]!;
            if (selected !== other && fixed.includes(name))
                fail(CONDITIONAL_OPTIONS.fixed(name));
            return [
                name,
                selected === other
                    ? selected
                    : `(${condition} ? ${selected} : ${other})`,
            ];
        }),
    );
}
