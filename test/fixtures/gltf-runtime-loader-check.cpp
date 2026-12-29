// Loads each GLB named on the command line from its bytes and prints, one
// JSON line per file, the records it made or the error it refused with.
#include <bblite/pal_image.hpp>
#include <bblite/runtime.hpp>
#include <fstream>
#include <iostream>
#include <iterator>
#include <nlohmann/json.hpp>

namespace {

nlohmann::json vec3(const bbl::Vec3& value) { return {value.x, value.y, value.z}; }

nlohmann::json describe(const bbl::Engine& engine, const bbl::AssetRecord& asset) {
    nlohmann::json meshes = nlohmann::json::array();
    for (const bbl::MeshHandle handle : asset.meshes) {
        const bbl::MeshRecord& mesh = engine.meshes.at(handle.value);
        const bbl::ModelGeometry& geometry = engine.geometries.at(mesh.geometry);
        const bbl::MaterialRecord& material = engine.materials.at(mesh.material.value);
        nlohmann::json vertices = nlohmann::json::array();
        for (const bbl::ModelVertex& vertex : geometry.vertices)
            vertices.push_back({{"position", vec3(vertex.position)},
                                {"normal", vec3(vertex.normal)},
                                {"uv", {vertex.uv.x, vertex.uv.y}}});
        meshes.push_back({
            {"name", mesh.name},
            {"node", mesh.scene_node_name},
            {"vertices", vertices},
            {"indices", geometry.indices},
            {"min", vec3(geometry.bounds_min)},
            {"max", vec3(geometry.bounds_max)},
            {"weights", mesh.morph_storage_weights},
            {"clockwise", mesh.clockwise_front_face},
            {"material", mesh.material.value},
            {"orm", material.metallic_roughness_texture.has_image()},
            {"metallic", material.metallic_factor},
            {"roughness", material.roughness_factor},
            {"ormTexel", material.orm_fallback.value_or(bbl::white_texel)},
            {"occlusionStrength", material.occlusion_strength},
            {"emissive",
             {material.emissive_factor.r, material.emissive_factor.g, material.emissive_factor.b}},
            {"unlit", material.unlit},
            {"extras", nlohmann::json::parse(material.gltf_extras_json.value_or("null"))},
            {"retainsU32Indices", mesh.retains_u32_gpu_indices},
        });
    }
    return {{"meshes", meshes}, {"nodes", asset.nodes.size()}};
}

} // namespace

int main(int argc, char** argv) {
    for (int index = 1; index < argc; ++index) {
        std::ifstream file(argv[index], std::ios::binary);
        const std::vector<std::uint8_t> bytes{std::istreambuf_iterator<char>(file),
                                              std::istreambuf_iterator<char>()};
        nlohmann::json line;
        try {
            bbl::Engine engine;
            // The pin's recovery capture, which keeps each mesh's GPU indices.
            auto registration = std::make_shared<bbl::DeviceRecoveryRegistration>();
            registration->kind = "scene";
            engine.device_recovery = std::make_shared<bbl::Engine::DeviceRecoveryState>();
            engine.device_recovery->registrations.push_back(std::move(registration));
            const bbl::AssetHandle asset = bbl::load_gltf_bytes(engine, bytes);
            line = describe(engine, engine.assets.at(asset.value));
        } catch (const std::exception& error) {
            line = {{"error", error.what()}};
        }
        std::cout << line.dump() << '\n';
    }
}
