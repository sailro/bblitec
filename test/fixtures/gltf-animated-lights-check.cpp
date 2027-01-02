// Runs the commands of the command line, and prints the lights' position and
// direction after each `tick` and `frame`, one JSON line each:
//   load <glb>      loads a file and starts its first clip
//   tick <ms>       advances the file by one delta
//   tick60 <count>  advances it by that many deltas of 1000 / 60 ms
//   frame <frame>   seeks the clip
#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include <cstdlib>
#include <iostream>
#include <nlohmann/json.hpp>

// What a built program supplies: no PBR variants, no packaged assets, no stamp.
std::uint32_t bbl::pinned_pbr_material_features(const Engine&, MaterialHandle) { return 0; }
std::string bbl::asset_path(const std::string& relative_path) { return relative_path; }
const char* bbl::pal::bblite_build_stamp() { return ""; }

int main(int argc, char** argv) {
    bbl::Engine engine;
    bbl::AssetHandle handle;
    const auto vec3 = [](const bbl::Vec3d& value) {
        return nlohmann::json{value.x, value.y, value.z};
    };
    for (int index = 1; index + 1 < argc; index += 2) {
        const std::string command{argv[index]};
        const char* const value = argv[index + 1];
        if (command == "load") {
            handle = bbl::load_gltf(engine, std::string{value});
            engine.assets.at(handle.value).set_clip_stopped(0, false);
            engine.assets.at(handle.value).set_clip_playing(0, true);
            continue;
        }
        const bbl::AssetRecord& asset = engine.assets.at(handle.value);
        if (command == "tick") {
            asset.animation_tick(std::strtod(value, nullptr));
        } else if (command == "tick60") {
            for (long count = std::strtol(value, nullptr, 10); count > 0; --count)
                asset.animation_tick(1000.0 / 60.0);
        } else if (command == "frame") {
            bbl::go_to_frame(engine, asset.animation_groups.at(0), std::strtod(value, nullptr),
                             true);
        } else {
            return 1;
        }
        nlohmann::json line = nlohmann::json::array();
        for (const bbl::LightHandle light_handle : asset.lights) {
            const bbl::LightRecord& light = engine.lights.at(light_handle.value);
            line.push_back(
                {{"position", vec3(light.position)}, {"direction", vec3(light.direction)}});
        }
        std::cout << line.dump() << '\n';
    }
}
