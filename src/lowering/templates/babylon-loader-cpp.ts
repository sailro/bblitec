import { CUBE_FACE_SUFFIXES } from "../../cube-face-suffixes.js";
import { GLTF_MESH_WALKS } from "../../gltf-document.js";

/** The generated `.babylon` loader's lowered passes. */
interface BabylonLoaderLoweredSegments {
    /**
     * `bake_local_matrix`, lowered whole from
     * `src/loader-babylon/bake-local-matrix.ts#bakeLocalMatrix`.
     */
    bakeLocalMatrix: string;
    materialProperties: string;
    textureSlots: string;
    cubeTexture: string;
    /** `defaultCubeFaceExtension`: the loader names no extension. */
    cubeFaceExtension: string;
    fileTextureLoad: string;
    submeshDefaults: string;
    hierarchy: string;
    /** The fold the pin makes of a mesh's `_cpuPositions` where it bounds them. */
    computeAabb: string;
    meshConstruction: string;
    sceneData: string;
    materialMaps: string;
}

export function babylonLoaderCpp(
    provenance: string,
    // The lowered `parseBabylonCamera`, or `undefined` for a scene whose
    // every `loadBabylon` passes `loadCamera: false`: the pin imports its
    // camera module only when the option is not false, so neither the parser
    // nor the camera selection is compiled then.
    cameraParser: string | undefined,
    lowered: BabylonLoaderLoweredSegments,
): string {
    return `// ${provenance}
#include <bblite/units/babylon_loader.hpp>
#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/mesh_vertex_packing.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <nlohmann/json.hpp>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace bbl {
using namespace babylon_detail;
namespace {

${cameraParser !== undefined ? `${cameraParser}\n\n` : ""}${lowered.computeAabb}

${lowered.bakeLocalMatrix}

${lowered.materialProperties}

${lowered.textureSlots}

${lowered.cubeTexture}

MaterialHandle load_material(
    Engine& engine,
    const Json& source,
    const std::string& base_path,
    const std::array<double, 3>& scene_ambient,
    std::unordered_map<std::string, std::uint32_t>& reflection_cubes,
    bool load_textures) {
    MaterialRecord material;
    material.standard_material = true;
    // loadBabylon copies RGB into a fresh array; exports may include an
    // unused fourth channel. Null/absent colors keep the factory default.
    if (const auto diffuse = source.find("diffuse");
        diffuse != source.end() && !diffuse->is_null()) {
        if (!diffuse->is_array() || diffuse->size() < 3 ||
            !(*diffuse)[0].is_number() || !(*diffuse)[1].is_number() || !(*diffuse)[2].is_number()) {
            throw std::runtime_error("Babylon material diffuse requires three numeric channels.");
        }
    }
    apply_babylon_material_properties(material, source, scene_ambient);
    project_material_source_colors(material);
    material.base_color_factor = Color4{
        material.diffuse_color.r,
        material.diffuse_color.g,
        material.diffuse_color.b,
        1.0f,
    };
    apply_babylon_texture_slots(material, source, base_path,
        [&](const char*, const std::string& path) { return ${lowered.fileTextureLoad}; }, load_textures);
    apply_babylon_cube_texture(material, source, load_textures, [&](const std::string& cube_name) {
            const auto existing = reflection_cubes.find(cube_name);
            if (existing != reflection_cubes.end()) {
                return existing->second;
            } else {
                constexpr std::array<const char*, ${CUBE_FACE_SUFFIXES.length}> suffixes{
${CUBE_FACE_SUFFIXES.map((suffix) => `                    "${suffix}${lowered.cubeFaceExtension}",`).join("\n")}
                };
                std::array<TextureData, 6> faces;
                for (std::size_t index = 0;
                     index < faces.size();
                     ++index) {
                    faces[index].bytes = pal::read_binary_file(
                        pal::join_path(
                            base_path,
                            cube_name + suffixes[index]));
                }
                engine.reflection_cubes.push_back(std::move(faces));
                const auto index =
                    static_cast<std::uint32_t>(
                        engine.reflection_cubes.size() - 1);
                reflection_cubes.emplace(
                    cube_name,
                    index);
                return index;
            }
    });
    return store_material_record(engine, std::move(material));
}

MaterialHandle default_material(Engine& engine) {
    MaterialRecord material;
    material.standard_material = true;
    apply_babylon_material_properties(material, Json::object(), {0, 0, 0});
    project_material_source_colors(material);
    return store_material_record(engine, std::move(material));
}

${lowered.submeshDefaults}

${lowered.hierarchy}

${lowered.meshConstruction}

${lowered.sceneData}

${lowered.materialMaps}

} // namespace

AssetHandle load_babylon(Engine& engine, const std::string& path, bool load_camera, bool load_textures) {
    const std::vector<std::uint8_t> bytes = pal::read_binary_file(path);
    const Json document = Json::parse(std::string(
        reinterpret_cast<const char*>(bytes.data()),
        bytes.size()));
    const std::string base_path = pal::parent_path(path);

    std::unordered_map<std::string, MaterialHandle> materials;
    std::unordered_map<std::string, std::vector<std::string>> multi_materials;
    load_babylon_material_maps(engine, document, base_path, babylon_scene_ambient(document), load_textures, materials, multi_materials);

    AssetRecord asset;
    std::vector<BabylonHierarchyNode> nodes;
    BabylonNodeMap node_map;
    std::unordered_map<std::string, std::vector<std::size_t>> meshes_by_id;
    std::vector<std::size_t> all_meshes;

    if (const auto meshes = document.find("meshes");
        meshes != document.end() && meshes->is_array()) {
        construct_babylon_meshes(engine, *meshes, materials, multi_materials, nodes, node_map, meshes_by_id, all_meshes);
        const auto roots = wire_babylon_hierarchy(*meshes, nodes, node_map, meshes_by_id, all_meshes);
        realize_babylon_hierarchy(engine, asset, nodes, roots);
    }

    load_babylon_lights(engine, asset, document);
    if (const auto color = babylon_clear_color(document)) {
        asset.clear_color = *color;
        asset.has_clear_color = true;
    }
${
    cameraParser !== undefined
        ? `    if (const auto camera = select_babylon_camera(engine, document, load_camera)) {
        asset.camera = *camera;
        asset.has_camera = true;
    }
`
        : `    // Every call site passes loadCamera: false, which the pin answers by
    // never importing its camera module.
    static_cast<void>(load_camera);
`
}
    if (const auto walks = document.find(${JSON.stringify(GLTF_MESH_WALKS)}); walks != document.end()) {
        install_asset_mesh_walks(asset, walks->get<std::vector<std::vector<double>>>());
    }
    engine.assets.push_back(std::move(asset));
    return AssetHandle{
        static_cast<std::uint32_t>(engine.assets.size() - 1)};
}

} // namespace bbl
`;
}
