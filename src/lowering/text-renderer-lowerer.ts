import { LoweringContext } from "./context.js";
import { lowerTextFunctions } from "./text-records.js";

/**
 * The standalone text renderer, lowered whole from the pin: its layers, its
 * per-layer GPU records, uploads and render bundles, its per-frame update
 * and record passes and its registration on the engine surface. The
 * backends call the lowered update and record for each registered renderer.
 */
export class TextRendererLowerer {
    public constructor(private readonly context: LoweringContext) {}

    public header(): string {
        const { declarations, definitions, includes } = lowerTextFunctions(
            this.context,
            "renderer",
            ["records", "gpu"],
        );
        return `#pragma once
#include <bblite/text_renderer.hpp>
#include <bblite/units/text_renderer.hpp>
#include <bblite/upstream_text_gpu.hpp>
#include <stdexcept>
${includes}
namespace bbl {
${declarations}
${definitions}
} // namespace bbl
`;
    }
}
