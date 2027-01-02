import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** The text of a native file under `native/include/bblite`, such as `units/vat.hpp`. */
export function nativeUnitSource(path: string): string {
    return readFileSync(resolve("native/include/bblite", path), "utf8");
}

/**
 * The native files holding the bodies a lowered unit's text leaves to its
 * includes: the `units/` headers and the `detail/` implementations it names.
 */
export function unitNativeSources(source: string): string {
    return [
        ...source.matchAll(
            /#include <bblite\/(units\/\w+\.hpp|detail\/\w+_impl\.inl)>/g,
        ),
    ]
        .map(([, path]) => nativeUnitSource(path!))
        .join("\n");
}
