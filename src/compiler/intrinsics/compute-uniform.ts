import {
    computeUniformLayout,
    type ComputeUniformField,
} from "../../pinned-compute-uniform.js";
import { doubleLiteral, stringLiteral } from "../../cpp-literals.js";

/** Why a uniform layout's fields refuse: they are not generation-known strings. */
export const COMPUTE_UNIFORM_FIELDS_REFUSAL =
    "Compute uniform field names and types must be generation-known strings.";

/**
 * A uniform layout's native value (`computeUniformLayout`'s), or the
 * pin's error, thrown where the program creates it.
 */
export function computeUniformLayoutCpp(
    fields: readonly ComputeUniformField[],
): string {
    const result = computeUniformLayout(fields);
    const type = "std::shared_ptr<const bbl::ComputeUniformLayout>";
    if ("error" in result)
        return `([]() -> ${type} { throw std::runtime_error(${stringLiteral(result.error)}); })()`;
    const entries = result.layout.fields.map(
        ([name, field]) =>
            `{${stringLiteral(name)}, {${stringLiteral(field.type)}, ${[field.offset, field.byteLength, field.elementCount, field.rowCount, field.columnStride, field.scalar, field.kind].map(doubleLiteral).join(", ")}}}`,
    );
    return `std::make_shared<const bbl::ComputeUniformLayout>(bbl::ComputeUniformLayout{${doubleLiteral(result.layout.byteLength)}, {${entries.join(", ")}}})`;
}
