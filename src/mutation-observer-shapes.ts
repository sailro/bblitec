/**
 * `MutationObserver` as both pipelines lower it: a callback called without
 * mutation records, `observe(element, options)` of attribute changes
 * (optionally over the subtree, filtered by name), and `disconnect()`, over
 * the Window realm's `bbl::pal::MutationObserver`.
 */
export const MUTATION_OBSERVER_REFUSALS = {
    callback: "MutationObserver requires one callback.",
    method: "MutationObserver supports observe(element, attributes options) and disconnect().",
    element: "MutationObserver requires a retained Window element.",
    literal: "MutationObserver options must be an object literal.",
    named: "MutationObserver requires named options.",
    filter: "MutationObserver attribute filters must be static strings.",
    option: "MutationObserver currently admits attribute notification callbacks without mutation records or old values.",
    attributes: "MutationObserver requires attribute observation.",
} as const;

/** One named option of `observe`, its value where it is a literal the lowering reads. */
export interface ObserveOption {
    readonly name: string;
    /** A boolean literal, or an array literal's elements (a string each, undefined for another element). */
    readonly value: boolean | readonly (string | undefined)[] | undefined;
}

/** What `observe` watches. */
export interface MutationObservation {
    readonly filter: readonly string[] | undefined;
    readonly subtree: boolean;
}

/**
 * The observation `options` ask for, or the refusal of the first one the
 * lowering does not take (`index`; none where the options lack attributes).
 */
export function mutationObservation(
    options: readonly ObserveOption[],
): MutationObservation | { refusal: string; index: number | undefined } {
    let attributes = false;
    let subtree = false;
    let filter: readonly string[] | undefined;
    for (const [index, { name, value }] of options.entries()) {
        if (name === "attributes" && value === true) attributes = true;
        else if (name === "subtree" && typeof value === "boolean")
            subtree = value;
        else if (name === "attributeFilter" && Array.isArray(value)) {
            const names = value.filter(
                (item): item is string => item !== undefined,
            );
            if (names.length !== value.length)
                return { refusal: MUTATION_OBSERVER_REFUSALS.filter, index };
            filter = names;
        } else return { refusal: MUTATION_OBSERVER_REFUSALS.option, index };
    }
    if (!attributes && filter === undefined)
        return {
            refusal: MUTATION_OBSERVER_REFUSALS.attributes,
            index: undefined,
        };
    return { filter, subtree };
}

/** An observer made of a `js::Callback<void()>`. */
export function createMutationObserverCpp(callback: string): string {
    return `bbl::pal::create_mutation_observer(${callback})`;
}

/** `observer.observe(element, options)` of an observation. */
export function mutationObserveCpp(
    observer: string,
    element: string,
    { filter, subtree }: MutationObservation,
    cppString: (text: string) => string,
): string {
    return `${observer}->observe(${element}, ${filter === undefined ? "std::nullopt" : `std::vector<std::string>{${filter.map(cppString).join(",")}}`}, ${subtree})`;
}

/** `observer.disconnect()`. */
export function mutationDisconnectCpp(observer: string): string {
    return `${observer}->disconnect()`;
}
