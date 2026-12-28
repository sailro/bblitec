#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <cassert>
#define main generated_main
#include "program.hpp"
#undef main

namespace bbl {
Engine create_engine(EngineOptions) { return {}; }
void node_trs_written(Engine&, MeshHandle) {}
Vec4d node_rotation_quaternion(const Engine&, MeshHandle) { return {0, 0, 0, 1}; }
void start_engine(Engine& engine) {
    js::collect_cycles();
    assert(engine.animation_frame_once_callbacks.size() == 1);
    const auto callbacks = std::move(engine.animation_frame_once_callbacks);
    engine.animation_frame_once_callbacks.clear();
    callbacks.front()(100.0);
}
} // namespace bbl

int main() {
    const auto initial = bbl::js::managed_node_count();
    assert(generated_main() == 0);
    bbl::js::collect_cycles();
    assert(bbl::js::managed_node_count() == initial);
}
