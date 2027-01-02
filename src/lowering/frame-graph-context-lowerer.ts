import { renderingContextKind } from "./rendering-context-kind.js";
import type { LoweredSource, LoweringContext } from "./context.js";

const modulePath = "src/frame-graph/frame-graph-context.ts";

/** Lowers the pin's scene-less RenderingContext ownership and registration. */
export class FrameGraphContextLowerer {
    public constructor(private readonly context: LoweringContext) {
        for (const symbol of [
            "createFrameGraphContext",
            "registerFrameGraphContext",
        ]) {
            this.context.functionDeclaration(modulePath, symbol);
        }
    }

    public lower(): LoweredSource {
        return {
            modulePath,
            symbolName: "createFrameGraphContext,registerFrameGraphContext",
            header: "",
            source: `// ${this.context.provenance(
                modulePath,
                "createFrameGraphContext,registerFrameGraphContext",
            )}
#include <bblite/runtime.hpp>
#include <bblite/units/frame_graph_context.hpp>

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace bbl {
using namespace frame_graph_context_detail;

void register_frame_graph_context(FrameGraphContext& context) {
    require_context_engine(context);
    const auto found = std::find(
        context.engine->frame_graph_contexts().begin(),
        context.engine->frame_graph_contexts().end(),
        &context);
    if (found == context.engine->frame_graph_contexts().end()) {
        context.engine->rendering_contexts.push_back(${renderingContextKind(this.context, "src/frame-graph/frame-graph-context.ts")}, &context);
    }
}

} // namespace bbl
#include <bblite/detail/frame_graph_context_impl.inl>
`,
        };
    }
}
