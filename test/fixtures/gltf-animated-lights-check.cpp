// Loads the GLB named on the command line, ticks its first clip by each
// further argument in milliseconds, and prints the lights' kind, position and
// direction after every tick, one JSON line each.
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
    const bbl::AssetHandle handle = bbl::load_gltf(engine, std::string{argv[1]});
    const bbl::AssetRecord& asset = engine.assets.at(handle.value);
    asset.set_clip_stopped(0, false);
    asset.set_clip_playing(0, true);
    const auto vec3 = [](const bbl::Vec3& value) {
        return nlohmann::json{value.x, value.y, value.z};
    };
    for (int index = 2; index < argc; ++index) {
        asset.animation_tick(std::strtod(argv[index], nullptr));
        nlohmann::json line = nlohmann::json::array();
        for (const bbl::LightHandle light_handle : asset.lights) {
            const bbl::LightRecord& light = engine.lights.at(light_handle.value);
            line.push_back(
                {{"position", vec3(light.position)}, {"direction", vec3(light.direction)}});
        }
        std::cout << line.dump() << '\n';
    }
}
