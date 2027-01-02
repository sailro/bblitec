// Loads the GLB named on the command line and prints each skeleton's bones
// and the node each further argument, a bone name, finds in it.
#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include <iostream>
#include <nlohmann/json.hpp>

// What a built program supplies: no PBR variants, no packaged assets, no stamp.
std::uint32_t bbl::pinned_pbr_material_features(const Engine&, MaterialHandle) { return 0; }
std::string bbl::asset_path(const std::string& relative_path) { return relative_path; }
const char* bbl::pal::bblite_build_stamp() { return ""; }

int main(int argc, char** argv) {
    bbl::Engine engine;
    const bbl::AssetHandle handle = bbl::load_gltf(engine, std::string{argv[1]});
    nlohmann::json skeletons = nlohmann::json::array();
    for (const bbl::SkeletonHandle skeleton : engine.assets.at(handle.value).skeletons) {
        nlohmann::json bones = nlohmann::json::array();
        for (const bbl::BoneHandle bone : engine.skeletons.at(skeleton.value).bones) {
            const bbl::BoneRecord& record = engine.bones.at(bone.value);
            bones.push_back({{"name", record.name}, {"node", record.node_index}});
        }
        nlohmann::json found = nlohmann::json::array();
        for (int index = 2; index < argc; ++index) {
            const bbl::BoneHandle bone =
                bbl::get_bone_by_name(engine, skeleton, std::string{argv[index]});
            found.push_back(bone.value < engine.bones.size()
                                ? nlohmann::json(engine.bones.at(bone.value).node_index)
                                : nlohmann::json(nullptr));
        }
        skeletons.push_back({{"bones", bones}, {"found", found}});
    }
    std::cout << skeletons.dump() << '\n';
}
