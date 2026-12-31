/** A billboard system's calls. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_surface.hpp>

#include <algorithm>
#include <stdexcept>

namespace bbl {

// setBillboardShaderParams: the fx UBO the pipeline binds reads these four
// floats each frame. A system without a custom shader has no fx block to
// read them, which is the pin's own "no visual effect unless".
void set_billboard_shader_params(
    Engine& engine,
    BillboardSystemHandle system,
    Vec4 params) {
    if (system.value >= engine.billboard_systems.size()) {
        throw std::runtime_error("Invalid billboard system handle.");
    }
    bbl::handle_at(engine.billboard_systems, system).shader_params = params;
}

// render/alpha-to-coverage.ts setAlphaToCoverage: membership of the enabled
// set, a flag on the record because the record IS the target. The pin reads
// it when a scene binds the system's renderable (render-task-base.ts
// _buildBindings -> billboard-pipeline.ts getOrCreateBillboardPipeline), and
// only for a cutout system on a multisampled target; a native pass resolves
// it the same way when it is built. A registered scene rebinds a renderable
// it already draws only when a later scene mutation bumps its renderable
// version, which the native passes do not track, so the one change that
// binding would observe refuses; every other change is the pin's no-op or
// is read when the renderable binds.
void set_billboard_alpha_to_coverage(
    Engine& engine,
    BillboardSystemHandle system,
    bool enabled) {
    if (system.value >= engine.billboard_systems.size()) {
        throw std::runtime_error("Invalid billboard system handle.");
    }
    BillboardSystemRecord& record = bbl::handle_at(engine.billboard_systems, system);
    if (record.alpha_to_coverage == enabled) return;
    const bool observable = record.depth_mode == BillboardDepthMode::cutout &&
        upstream::preferred_sample_count(engine.options.msaa_samples) > 1u;
    if (observable)
        for (const auto& registered : engine.scenes()) {
            if (!registered) continue;
            const auto& drawn = registered->state->billboard_renderables;
            if (std::any_of(drawn.begin(), drawn.end(),
                            [&](BillboardSystemHandle member) { return member.value == system.value; })) {
                throw std::runtime_error(
                    "setAlphaToCoverage: alpha-to-coverage is immutable WebGPU pipeline state, so call "
                    "this before registerScene; a cutout billboard system a registered multisampled "
                    "scene draws takes the change only when that scene rebinds its renderables, which "
                    "is not represented.");
            }
        }
    record.alpha_to_coverage = enabled;
}

// A new member becomes pickable immediately and drawable at the next build.
void add_billboard_system(
    Scene& scene,
    BillboardSystemHandle system) {
    if (!scene.engine) {
        throw std::runtime_error("Scene has no engine.");
    }
    if (system.value >= scene.engine->billboard_systems.size()) {
        throw std::runtime_error("Invalid billboard system handle.");
    }
    if (add_scene_renderable(scene, scene.state->billboard_members, system.value, [system](SceneState& state) {
        state.billboard_renderables.push_back(system);
    })) scene.billboard_systems.push_back(system);
}

} // namespace bbl
