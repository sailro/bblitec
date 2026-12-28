#include <bblite/pal_image.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <string>

namespace bbl::pal {
DecodedImage decode_image(std::span<const std::uint8_t>) { std::abort(); }
} // namespace bbl::pal

using namespace bbl;

namespace {
int failures = 0;

[[maybe_unused]] void near(double actual, double expected, const char* what) {
    if (std::abs(actual - expected) <= 2e-6 * std::max(1.0, std::abs(expected)))
        return;
    std::printf("%s: %.9g, the pin has %.9g\n", what, actual, expected);
    ++failures;
}

[[maybe_unused]] std::array<float, 16> world_of(Engine& engine, const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return upstream::mesh_world_matrix(engine, handle_at(engine.meshes, *mesh));
    return upstream::transform_node_world(engine, std::get<TransformNodeHandle>(node));
}

[[maybe_unused]] void same_world(const std::array<float, 16>& actual,
                                 const std::array<double, 16>& expected, const char* what) {
    for (std::size_t cell = 0; cell < 16; ++cell)
        near(actual[cell], expected[cell],
             (std::string(what) + "[" + std::to_string(cell) + "]").c_str());
}

[[maybe_unused]] void same_name(const std::string& actual, const char* expected) {
    if (actual == expected)
        return;
    std::printf("name: %s, the pin has %s\n", actual.c_str(), expected);
    ++failures;
}

[[maybe_unused]] SceneNodeHandle make_mesh(Engine& engine) {
    return store_mesh_record(engine, MeshRecord{});
}

[[maybe_unused]] SceneNodeHandle make_node(Engine& engine) {
    return create_transform_node(engine, "node", {}, {0, 0, 0, 1}, {1, 1, 1});
}

/** `setParent(child, parent)` over whichever records the nodes are; none detaches. */
[[maybe_unused]] void reparent(Engine& engine, const SceneNodeHandle& child,
                               const SceneNodeHandle* parent) {
    if (const auto* mesh = std::get_if<MeshHandle>(&child)) {
        if (!parent)
            set_mesh_parent(engine, *mesh, MeshHandle{});
        else if (const auto* under = std::get_if<MeshHandle>(parent))
            set_mesh_parent(engine, *mesh, *under);
        else
            set_mesh_parent(engine, *mesh, std::get<TransformNodeHandle>(*parent));
        return;
    }
    reparent_transform_node(engine, std::get<TransformNodeHandle>(child),
                            parent ? std::get<TransformNodeHandle>(*parent)
                                   : TransformNodeHandle{});
}

template <typename Read> [[maybe_unused]] void refused(const Read& read, const char* what) {
    try {
        read();
    } catch (const std::out_of_range&) {
        return;
    }
    std::printf("%s: a retired handle reached the later record\n", what);
    ++failures;
}
} // namespace

#include "scene-node-lanes.hpp"

int main() {
    run_script();
    if (failures)
        return 1;
    std::puts("scene-node-lanes-check: ok");
}
