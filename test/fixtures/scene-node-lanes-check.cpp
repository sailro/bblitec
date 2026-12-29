#include "no-image-decoder.hpp"
#include <bblite/runtime.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <string>
#include <vector>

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

[[maybe_unused]] void fail(const char* what) {
    std::printf("failed: %s\n", what);
    ++failures;
}

/** One node of the pin's tree. */
struct ExpectedNode {
    const char* name;
    std::size_t children;
    bool mesh;
    std::array<double, 16> world;
};

/** The tree under `root`, depth first, is the pin's: names, kinds, child counts, links and worlds. */
[[maybe_unused]] void check_tree(Engine& engine, const SceneNodeHandle& root,
                                 const std::vector<ExpectedNode>& expected) {
    std::size_t next = 0;
    const auto visit = [&](const auto& self, const SceneNodeHandle& node) -> void {
        if (next >= expected.size())
            return fail("the tree has the pin's node count");
        const ExpectedNode& pin = expected[next++];
        const auto* mesh = std::get_if<MeshHandle>(&node);
        same_name(mesh
                      ? handle_at(engine.meshes, *mesh).name
                      : handle_at(engine.transform_nodes, std::get<TransformNodeHandle>(node)).name,
                  pin.name);
        if ((mesh != nullptr) != pin.mesh)
            fail("the node is of the pin's kind");
        same_world(world_of(engine, node), pin.world, pin.name);
        const SceneNodeChildrenView children(engine, node);
        if (children.size() != pin.children)
            return fail("the node has the pin's child count");
        for (std::size_t index = 0; index < children.size(); ++index)
            self(self, children[index]);
    };
    visit(visit, root);
    if (next != expected.size())
        fail("the tree has the pin's node count");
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
    try {
        run_script();
    } catch (const std::exception& error) {
        fail(error.what());
    }
    if (failures)
        return 1;
    std::puts("scene-node-lanes-check: ok");
}
