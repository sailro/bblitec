#pragma once

// A frame-graph context as the IR program holds it: registration publishes
// the context's address (`Engine::rendering_contexts`), which the program's
// locals do not outlive, so its engine owns it.

#include <bblite/runtime.hpp>

#include <memory>

namespace bbl::ir {

/** `createFrameGraphContext`'s context, owned by its engine. */
[[nodiscard]] inline std::shared_ptr<FrameGraphContext> held_frame_graph_context(Engine& engine) {
    auto context = std::make_shared<FrameGraphContext>(create_frame_graph_context(engine));
    engine.native_resource_owners.push_back(context);
    return context;
}

}  // namespace bbl::ir
