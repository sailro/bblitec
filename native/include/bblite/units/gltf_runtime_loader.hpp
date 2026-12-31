#pragma once

/** The document a run-time glTF load reads. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/gltf_container.hpp>
#include <bblite/units/gltf_document.hpp>
#include <bblite/units/gltf_materials.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <limits>
#include <map>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::gltf_runtime_loader_detail {
namespace {
using namespace gltf_detail;

[[noreturn]] inline void refuse_runtime_gltf(const std::string& what) {
    throw std::runtime_error("loadGltf from bytes does not support " + what + ".");
}

[[maybe_unused]] bool gltf_has_entries(const ts::JsonValue& document, std::string_view key) {
    return !gltf_array_or_empty(document, key).empty();
}

template <typename Predicate>
bool gltf_array_any(const ts::JsonValue& owner, std::string_view key, const Predicate& predicate) {
    const JsonArray entries = gltf_array_or_empty(owner, key);
    return std::any_of(entries.begin(), entries.end(), predicate);
}

template <typename Predicate>
bool gltf_primitive_any(const ts::JsonValue& document, const Predicate& predicate) {
    return gltf_array_any(document, "meshes", [&](const ts::JsonValue& mesh) {
        return gltf_array_any(mesh, "primitives", predicate);
    });
}

[[maybe_unused]] bool gltf_document_uses(const ts::JsonValue& document,
                                         std::string_view extension) {
    return gltf_array_any(document, "extensionsUsed", [&](const ts::JsonValue& used) {
        return used.as_string_view() == extension;
    });
}

template <std::size_t Lanes>
std::array<double, Lanes> gltf_lanes(const ts::JsonValue& node, std::string_view key,
                                     std::array<double, Lanes> lanes) {
    const auto value = optional(node, key);
    if (!value)
        return lanes;
    if (value->array_size() != Lanes)
        throw std::runtime_error("Invalid glTF node transform.");
    for (std::size_t lane = 0; lane < Lanes; ++lane)
        lanes[lane] = value->array_at(lane).as_number();
    return lanes;
}

[[maybe_unused]] GltfPrimitiveStreams
runtime_primitive_streams(const std::vector<AccessorInfo>& accessors,
                          const ts::JsonValue& primitive) {
    const ts::JsonValue attributes = required(primitive, "attributes");
    const auto stream = [&](const ts::JsonValue& owner, const char* name) -> const AccessorInfo* {
        const auto index = optional(owner, name);
        return index ? &accessors.at(unsigned_value(*index)) : nullptr;
    };
    GltfPrimitiveStreams streams;
    streams.positions = &accessors.at(unsigned_value(required(attributes, "POSITION")));
    streams.normals = &accessors.at(unsigned_value(required(attributes, "NORMAL")));
    streams.tangents = stream(attributes, "TANGENT");
    streams.texcoords = stream(attributes, "TEXCOORD_0");
    streams.texcoords1 = stream(attributes, "TEXCOORD_1");
    streams.colors = stream(attributes, "COLOR_0");
    streams.indices = stream(primitive, "indices");
    for (const ts::JsonValue& target : gltf_array_or_empty(primitive, "targets")) {
        streams.morph_positions.push_back(stream(target, "POSITION"));
        streams.morph_normals.push_back(stream(target, "NORMAL"));
    }
    return streams;
}

/** The one runtime record per material the primitives name, as the pin's material cache keeps it. */
class RuntimeGltfMaterials {
    std::map<std::size_t, std::size_t> slots_;
    GltfMaterialSelection selection_;
    std::vector<MaterialHandle> handles_;

    static std::size_t source(const ts::JsonValue& primitive) {
        return unsigned_or(primitive, "material", std::numeric_limits<std::size_t>::max());
    }

public:
    void select(const ts::JsonValue& primitive) {
        if (!slots_.try_emplace(source(primitive), selection_.cores.size()).second)
            return;
        selection_.materials.push_back(selection_.cores.size());
        selection_.cores.push_back(source(primitive));
    }
    const GltfMaterialSelection& selection() const { return selection_; }
    void store(Engine& engine, GltfPreparedMaterials& prepared) {
        for (auto& staged : prepared.staged_materials) {
            MaterialRecord material = staged.take().record;
            material.runtime_gltf_material = true;
            // The composed rows sample occlusion through its own transform and
            // scale an emissive texture by the emissive colour, which the pin
            // leaves out where the file declares neither.
            if (!material.has_occlusion_transform)
                material.occlusion_transform = material.orm_transform;
            if (!material.has_emissive_color && material.emissive_texture.has_image())
                material.emissive_factor = Color3{1.0f, 1.0f, 1.0f};
            handles_.push_back(store_material_record(engine, std::move(material)));
        }
        if (!prepared.scene_hooks.empty())
            refuse_runtime_gltf("a material that installs a scene hook");
    }
    MaterialHandle of(const ts::JsonValue& primitive) const {
        return handles_.at(slots_.at(source(primitive)));
    }
};

} // namespace
} // namespace bbl::gltf_runtime_loader_detail
