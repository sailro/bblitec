// Builds each scene of the JSON file named on the command line, exports it and
// prints, one JSON line per scene, the GLB's bytes or the error it threw.
#include <bblite/runtime.hpp>
#include <bblite/thin_instance_data.hpp>
#include <fstream>
#include <iostream>
#include <nlohmann/json.hpp>

namespace {

using json = nlohmann::json;

template <class Value> Value read(const json& from, const char* key, Value fallback) {
    return from.contains(key) ? from.at(key).get<Value>() : fallback;
}

bbl::Vec3 vec3(const json& from, const char* key, std::array<float, 3> fallback) {
    const auto v = read(from, key, fallback);
    return {v[0], v[1], v[2]};
}

template <class Record> void place(Record& record, const json& from) {
    const auto position = read(from, "position", std::array<double, 3>{});
    const auto rotation = read(from, "rotation", std::array<float, 4>{0, 0, 0, 1});
    record.position = {position[0], position[1], position[2]};
    record.rotation_quaternion = {rotation[0], rotation[1], rotation[2], rotation[3]};
    record.has_rotation_quaternion = true;
    record.scaling = vec3(from, "scaling", {1, 1, 1});
}

bbl::TextureData texture(const json& from) {
    bbl::TextureData data;
    const auto pixels = from.at("pixels").get<std::vector<std::uint8_t>>();
    data.bytes.assign(pixels.begin(), pixels.end());
    data.rgba_width = from.at("width").get<std::uint32_t>();
    data.rgba_height = from.at("height").get<std::uint32_t>();
    data.srgb = read(from, "srgb", false);
    return data;
}

bbl::MaterialHandle material(bbl::Engine& engine, const json& from) {
    bbl::MaterialHandle handle;
    if (read(from, "standard", false)) {
        handle = bbl::create_standard_material(engine);
        bbl::MaterialRecord& record = engine.materials.at(handle.value);
        const bbl::Vec3 diffuse = vec3(from, "diffuse", {1, 1, 1});
        record.diffuse_color = {diffuse.x, diffuse.y, diffuse.z};
        record.specular_power = read(from, "specularPower", record.specular_power);
        record.bump_scale = read(from, "bumpLevel", record.bump_scale);
        if (from.contains("bumpTexture"))
            record.bump_texture = texture(from.at("bumpTexture"));
    } else {
        bbl::PbrMaterialOptions options{};
        options.base_color_factor = {1, 1, 1, 1};
        options.metallic_factor = read(from, "metallicFactor", 1.0);
        options.roughness_factor = read(from, "roughnessFactor", 1.0);
        options.alpha = 1;
        options.reflectance = read(from, "reflectance", 0.04f);
        options.index_of_refraction = 1.5f;
        options.occlusion_strength = 1;
        options.metallic_f0_factor = 1;
        handle = bbl::create_pbr_material(engine, options);
        if (from.contains("emissive")) {
            const bbl::Vec3 color = vec3(from, "emissive", {});
            bbl::set_pbr_emissive(engine, handle, {color.x, color.y, color.z});
        }
        if (from.contains("unlit")) {
            const bbl::Vec3 tint = vec3(from, "unlit", {});
            bbl::set_pbr_unlit(engine, handle, bbl::Color3{tint.x, tint.y, tint.z});
        }
        if (read(from, "clearCoat", false))
            bbl::set_pbr_clearcoat(engine, handle, true, 1, 0, 1.5f, 1);
        bbl::MaterialRecord& record = engine.materials.at(handle.value);
        if (from.contains("ormTexture")) {
            const bbl::TextureData orm = texture(from.at("ormTexture"));
            if (read(from.at("ormTexture"), "baked", false))
                record.orm_fallback = {orm.bytes[0], orm.bytes[1], orm.bytes[2], orm.bytes[3]};
            else
                record.metallic_roughness_texture = orm;
        }
        if (from.contains("normalTexture"))
            record.normal_texture = texture(from.at("normalTexture"));
    }
    bbl::MaterialRecord& record = engine.materials.at(handle.value);
    record.name = read(from, "name", std::string{});
    record.alpha = read(from, "alpha", 1.0f);
    if (from.contains("extras"))
        record.gltf_extras_json = from.at("extras").dump();
    if (from.contains("baseColorTexture"))
        record.base_color_texture = texture(from.at("baseColorTexture"));
    if (read(from, "renderTarget", false))
        record.base_color_texture.render_source = std::make_shared<bbl::RenderTextureData>();
    return handle;
}

std::uint32_t geometry(bbl::Engine& engine, const json& from) {
    bbl::ModelGeometry out;
    const auto lane = [&](const char* key) { return read(from, key, std::vector<float>{}); };
    const auto positions = lane("positions"), normals = lane("normals"), uvs = lane("uvs"),
               uvs2 = lane("uvs2"), tangents = lane("tangents"), colors = lane("colors");
    out.vertices.resize(positions.size() / 3);
    for (std::size_t i = 0; i < out.vertices.size(); ++i) {
        bbl::ModelVertex& vertex = out.vertices[i];
        vertex.position = {positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]};
        vertex.normal = {normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]};
        if (!uvs.empty())
            vertex.uv = {uvs[i * 2], uvs[i * 2 + 1]};
        if (!uvs2.empty())
            vertex.uv2 = {uvs2[i * 2], uvs2[i * 2 + 1]};
        if (!tangents.empty())
            vertex.tangent = {tangents[i * 4], tangents[i * 4 + 1], tangents[i * 4 + 2],
                              tangents[i * 4 + 3]};
        if (!colors.empty())
            vertex.color = {colors[i * 4], colors[i * 4 + 1], colors[i * 4 + 2], colors[i * 4 + 3]};
    }
    out.indices = from.at("indices").get<std::vector<std::uint32_t>>();
    out.has_uvs = !uvs.empty();
    out.cpu_uv2s = !uvs2.empty();
    out.has_tangents = out.cpu_tangents = !tangents.empty();
    out.has_vertex_colors = out.cpu_colors = !colors.empty();
    engine.geometries.push_back(std::move(out));
    return static_cast<std::uint32_t>(engine.geometries.size() - 1);
}

bbl::LightHandle light(bbl::Engine& engine, const json& from) {
    const std::string kind = from.at("kind");
    const auto lanes = [&](const char* key, std::array<double, 3> fallback) {
        const auto value = read(from, key, fallback);
        return bbl::Vec3d{value[0], value[1], value[2]};
    };
    const bbl::Vec3d position = lanes("position", {});
    const bbl::Vec3d direction = lanes("direction", {0, -1, 0});
    const double intensity = read(from, "intensity", 1.0);
    bbl::LightHandle handle;
    if (kind == "hemispheric")
        handle = bbl::create_hemispheric_light(engine, direction, intensity);
    else if (kind == "directional")
        handle = bbl::create_directional_light(engine, direction, intensity);
    else if (kind == "point")
        handle = bbl::create_point_light(engine, position, intensity);
    else
        handle = bbl::create_spot_light(engine, position, direction, read(from, "angle", 1.0),
                                        read(from, "exponent", 1.0), intensity);
    bbl::LightRecord& record = engine.lights.at(handle.value);
    record.name = read(from, "name", std::string{});
    if (from.contains("diffuse")) {
        const auto color = from.at("diffuse").get<std::array<double, 3>>();
        record.diffuse_color = {color[0], color[1], color[2]};
    }
    if (from.contains("range"))
        record.range = from.at("range").get<double>();
    if (from.contains("parent"))
        record.parent_node = bbl::TransformNodeHandle{from.at("parent").get<std::uint32_t>()};
    return handle;
}

std::vector<std::uint8_t> export_scene(const json& from) {
    bbl::Engine engine;
    engine.options.width = 800;
    engine.options.height = 600;
    bbl::Scene scene = bbl::create_scene_context(engine);
    for (const json& definition : read(from, "nodes", json::array())) {
        bbl::TransformNodeRecord node;
        node.name = read(definition, "name", std::string{});
        place(node, definition);
        if (definition.contains("matrix")) {
            node.local_matrix = bbl::js::F32Array(16);
            for (std::size_t cell = 0; cell < 16; ++cell)
                (*node.local_matrix)[cell] = definition.at("matrix").at(cell).get<float>();
        }
        engine.transform_nodes.push_back(std::move(node));
    }
    std::vector<bbl::MaterialHandle> materials;
    for (const json& definition : read(from, "materials", json::array()))
        materials.push_back(material(engine, definition));
    for (const json& definition : read(from, "meshes", json::array())) {
        bbl::MeshRecord mesh;
        mesh.name = read(definition, "name", std::string{});
        mesh.geometry = geometry(engine, definition.at("geometry"));
        place(mesh, definition);
        if (definition.contains("material"))
            mesh.material = materials.at(definition.at("material").get<std::size_t>());
        const bbl::MeshHandle handle{static_cast<std::uint32_t>(engine.meshes.size())};
        if (definition.contains("parent")) {
            mesh.transform_parent = {definition.at("parent").get<std::uint32_t>()};
            engine.transform_nodes.at(mesh.transform_parent.value).children.emplace_back(handle);
        }
        if (definition.contains("topology"))
            mesh.topology_index = definition.at("topology").get<double>();
        if (definition.contains("thinInstances")) {
            mesh.thin_instances = std::make_shared<bbl::ThinInstancePoolData>();
            mesh.thin_instances->count = definition.at("thinInstances").get<double>();
        }
        if (read(definition, "loadedHierarchy", false))
            mesh.parent_world.emplace();
        if (read(definition, "providerParent", false))
            mesh.provider_world = [] { return std::array<float, 16>{}; };
        mesh.skeleton_attached = read(definition, "skinned", false);
        mesh.retains_u32_gpu_indices = read(definition, "gpuIndices", false);
        engine.meshes.push_back(std::move(mesh));
        scene.meshes.push_back(handle);
    }
    for (const json& definition : read(from, "lights", json::array()))
        scene.lights.push_back(light(engine, definition));
    if (from.contains("camera")) {
        const json& camera = from.at("camera");
        const auto target = read(camera, "target", std::array<double, 3>{});
        scene.camera = bbl::create_arc_rotate_camera(
            engine, camera.at("alpha").get<double>(), camera.at("beta").get<double>(),
            camera.at("radius").get<double>(), {target[0], target[1], target[2]});
        bbl::CameraRecord& record = engine.cameras.at(scene.camera.value);
        record.far_plane = read(camera, "farPlane", record.far_plane);
        if (camera.contains("orthoHalfHeight")) {
            record.orthographic = true;
            record.ortho_half_height = camera.at("orthoHalfHeight").get<double>();
        }
        record.has_parent_world = read(camera, "parented", false);
    }
    if (from.contains("animationGroup")) {
        bbl::AnimationGroupRecord group;
        group.name = from.at("animationGroup").get<std::string>();
        group.asset = 0;
        engine.animation_groups.push_back(std::move(group));
        scene.animation_groups.push_back({0});
    }
    return bbl::export_scene_as_glb_bytes(scene);
}

} // namespace

int main(int, char** argv) {
    std::ifstream file(argv[1]);
    for (const json& definition : json::parse(file)) {
        json line;
        try {
            line["glb"] = export_scene(definition);
        } catch (const std::exception& error) {
            line["error"] = error.what();
        }
        std::cout << line.dump() << '\n';
    }
}
