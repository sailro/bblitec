// How long a scene keeps the environments its renderables sample, and how
// often a renderer starts again for what a scene draws around itself: the
// generated scene core and HDR loader under the frame loop's own restart test
// (scene-restart.hpp) and the renderers' own upload plan
// (pal_scene_environments.hpp), without a device.
#include "no-image-decoder.hpp"
#include "pal_composited_scenes.hpp"
#include "pal_scene_environments.hpp"

#include <bblite/material_rebuild.hpp>
#include <bblite/pal.hpp>

#include <cassert>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

namespace bbl::pal {
#include "scene-restart.hpp"

/** A compiled environment package of one texel a face, all of `url`'s last character. */
std::vector<std::uint8_t> read_binary_file(const std::string& url) {
    std::vector<std::uint8_t> bytes{0x42, 0x42, 0x4c, 0x48, 0x44, 0x52, 0x31, 0x00,
                                    1,    0,    0,    0,    1,    0,    0,    0};
    bytes.resize(bytes.size() + 9 * 3 * sizeof(float) + 6 * 8,
                 static_cast<std::uint8_t>(url.back()));
    return bytes;
}

/** One variant a material: each composes with its first build. */
std::optional<std::size_t> composed_pbr_variant(const Scene& scene, MeshHandle mesh) {
    return handle_at(scene.engine->meshes, mesh).material.value;
}
} // namespace bbl::pal

namespace bbl {
std::uint32_t pinned_pbr_material_features(const Engine&, MaterialHandle) { return 0; }
} // namespace bbl

using namespace bbl;

namespace {
struct Program {
    Engine engine;
    std::vector<std::shared_ptr<Scene>> scenes;
    /** The faces the last start uploaded, by the first byte of each. */
    std::string uploaded;

    std::shared_ptr<Scene> scene() {
        scenes.push_back(std::make_shared<Scene>(create_scene_context(engine)));
        return scenes.back();
    }

    MaterialHandle pbr(bool gamma_albedo = false) {
        MaterialRecord& material = engine.materials.emplace_back();
        material.source_pbr_group_builder = true;
        material.source_gamma_albedo = gamma_albedo;
        return {static_cast<std::uint32_t>(engine.materials.size() - 1)};
    }

    MeshHandle mesh(MaterialHandle material) {
        engine.meshes.emplace_back().material = material;
        return {static_cast<std::uint32_t>(engine.meshes.size() - 1)};
    }

    static void load(Scene& scene, char name, bool skybox = false) {
        HdrEnvironmentOptions options;
        options.environment_url = name;
        options.use_cubemap_skybox = skybox;
        load_hdr_environment(scene, options);
    }

    /** Runs `frames` frames, `turn` at the start of each; how often a renderer started. */
    int starts(int frames, const std::function<void(int)>& turn = {}) {
        int count = 0;
        for (int frame = 0; frame < frames;) {
            std::vector<std::shared_ptr<Scene>> planned;
            (void)pal::visit_composited_scenes(engine, [&](const std::shared_ptr<Scene>& scene) {
                planned.push_back(scene);
                return true;
            });
            pal::SceneEnvironments<int> environments;
            uploaded.clear();
            for (const auto& upload : environments.plan(planned))
                uploaded += upload.source.specular_faces.empty()
                                ? '-'
                                : static_cast<char>(upload.source.specular_faces[0].bytes[0]);
            ++count;
            while (frame < frames &&
                   !pal::request_renderer_restart_if_scene_set_changed(engine, planned)) {
                if (turn)
                    turn(frame);
                for (const auto& scene : engine.scenes())
                    pal::update_scene(*scene, 16.0);
                if (engine.drain_material_jobs)
                    engine.drain_material_jobs(engine);
                ++frame;
            }
            assert(count <= frames + 1);
        }
        return count;
    }
};

/** Its environments something still samples. */
std::size_t held(const Scene& scene) {
    std::size_t count = 0;
    for (const auto& sampled : scene.state->sampled_environments)
        count += sampled.expired() ? 0 : 1;
    return count;
}

void reloads_release_what_nothing_samples() {
    Program program;
    const auto scene = program.scene();
    add_to_scene(*scene, program.mesh(program.pbr()));
    Program::load(*scene, 'a');
    register_scene(*scene);
    // Nothing rebuilt: the group keeps the first, whatever the scene holds.
    for (const char name : {'b', 'c', 'd', 'e'})
        Program::load(*scene, name);
    assert(held(*scene) == 1);
    assert(program.starts(1) == 1 && program.uploaded == "a");
    // Each rebuild moves the group to the environment of its time.
    for (const char name : {'f', 'g', 'h', 'i', 'j'}) {
        Program::load(*scene, name);
        rebuild_scene_renderables(*scene);
        assert(held(*scene) == 1);
    }
    assert(program.starts(1) == 1 && program.uploaded == "j");
    dispose_scene(*scene);
    assert(held(*scene) == 0);
}

void reloads_keep_what_a_renderable_samples() {
    Program program;
    const auto scene = program.scene();
    const auto drawn = program.mesh(program.pbr());
    add_to_scene(*scene, drawn);
    Program::load(*scene, 'a', true);
    // Replaced before the scene builds, its skybox still draws it.
    Program::load(*scene, 'b');
    register_scene(*scene);
    assert(scene->state->backgrounds.size() == 1);
    assert(program.starts(1) == 1 && program.uploaded == "ba");
    // What a node material's renderable does (`sample_node_environment`).
    scene->state->material_outputs.at(0)->environment = hold_environment(*scene->state);
    for (const char name : {'c', 'd', 'e', 'f'}) {
        Program::load(*scene, name);
        compose_pbr_environment(*scene->state);
        assert(held(*scene) == 3);
    }
    assert(program.starts(1) == 1 && program.uploaded == "fab");
    // The output leaves with its mesh, and its environment with it.
    remove_from_scene(*scene, drawn);
    assert(scene->state->material_outputs.empty() && held(*scene) == 2);
    assert(program.starts(1) == 1 && program.uploaded == "fa");
}

/** An environment loaded before the scene registers starts one renderer. */
void ordinary_programs_start_once() {
    {
        Program program;
        const auto scene = program.scene();
        add_to_scene(*scene, program.mesh(program.pbr()));
        Program::load(*scene, 'a', true);
        register_scene(*scene);
        assert(program.starts(4) == 1);
    }
    {
        // Scenes with an environment each, and one without.
        Program program;
        for (const char name : {'a', 'b', '-'}) {
            const auto scene = program.scene();
            add_to_scene(*scene, program.mesh(program.pbr()));
            if (name != '-')
                Program::load(*scene, name, true);
            register_scene(*scene);
        }
        assert(program.starts(4) == 1);
    }
    {
        // The first PBR model arrives in a built scene, then one whose
        // material widens the group, then `rebuildMaterial` and a rebuild of
        // every group.
        Program program;
        const auto scene = program.scene();
        Program::load(*scene, 'a');
        register_scene(*scene);
        const auto material = program.pbr();
        assert(program.starts(8, [&](int frame) {
            if (frame == 1)
                add_to_scene(*scene, program.mesh(material));
            if (frame == 2)
                add_to_scene(*scene, program.mesh(program.pbr(true)));
            if (frame == 3 || frame == 4)
                static_cast<void>(rebuild_material(program.engine, *scene, material, true));
            if (frame == 5)
                rebuild_scene_renderables(*scene);
        }) == 1);
    }
}

/** A late environment restarts the renderer when, and only when, something samples it. */
void late_environments_restart_once() {
    Program program;
    const auto scene = program.scene();
    add_to_scene(*scene, program.mesh(program.pbr()));
    Program::load(*scene, 'a');
    register_scene(*scene);
    assert(program.starts(6, [&](int frame) {
        if (frame == 1)
            Program::load(*scene, 'b');
    }) == 1);
    assert(program.uploaded == "a");
    assert(program.starts(6, [&](int frame) {
        if (frame == 1) {
            Program::load(*scene, 'c');
            rebuild_scene_renderables(*scene);
        }
        if (frame == 3)
            rebuild_scene_renderables(*scene);
    }) == 2);
    assert(program.uploaded == "c");
    // The scene's next build publishes a late skybox, which the renderer that
    // already started leaves to the one it restarts.
    assert(program.starts(6, [&](int frame) {
        if (frame == 1) {
            Program::load(*scene, 'd', true);
            unregister_scene(*scene);
            register_scene(*scene);
            assert(scene->state->backgrounds.size() == 1);
            assert(!scene->state->backgrounds[0]->uploaded());
        }
    }) == 2);
    assert(program.uploaded == "cd" && scene->state->backgrounds[0]->uploaded());
    // A scene no renderer draws restarts none.
    const auto hidden = program.scene();
    add_to_scene(*hidden, program.mesh(program.pbr()));
    register_scene(*hidden);
    unregister_scene(*hidden);
    assert(program.starts(4, [&](int frame) {
        if (frame == 1) {
            Program::load(*hidden, 'z');
            rebuild_scene_renderables(*hidden);
        }
    }) == 1);
}
} // namespace

int main() {
    try {
        reloads_release_what_nothing_samples();
        reloads_keep_what_a_renderable_samples();
        ordinary_programs_start_once();
        late_environments_restart_once();
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
        return 1;
    }
    std::puts("scene-surroundings-check: ok");
}
