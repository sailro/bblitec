#pragma once

/** The graph a subtree's visibility walks. */

#include <bblite/js_gc.hpp>
#include <bblite/runtime.hpp>

#include <variant>
#include <vector>

namespace bbl::upstream {

inline const MeshHandle* visibility_mesh(const MeshHandle& node) { return &node; }

template <class... Kinds> const MeshHandle* visibility_mesh(const std::variant<Kinds...>& node) {
    return std::get_if<MeshHandle>(&node);
}

// A mesh's children are meshes.
struct MeshVisibilityGraph {
    using Node = MeshHandle;
    Engine& engine;
    MeshVisibility& visible(MeshHandle mesh) { return bbl::handle_at(engine.meshes, mesh).visible; }
    const std::vector<MeshHandle>& children(MeshHandle mesh) {
        return bbl::handle_at(engine.meshes, mesh).children;
    }
};

} // namespace bbl::upstream
