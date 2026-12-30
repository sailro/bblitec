#pragma once

/** The property owners of KHR_animation_pointer channels. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/gltf_document.hpp>
#include <bblite/units/gltf_materials.hpp>

#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <cmath>
#include <initializer_list>
#include <string>
#include <vector>

namespace bbl::gltf_detail {

inline GltfPbrValue gltf_pointer_material_value(const ts::JsonValue& value) {
    const ts::JsonValue kind_value = required(value, "kind");
    const std::string_view kind = kind_value.as_string_view();
    if (kind == "undefined")
        return {};
    if (kind == "literal")
        return GltfPbrValue{required(value, "value")};
    if (kind == "number") {
        const ts::JsonValue number = required(value, "value");
        if (number.is_number())
            return GltfPbrValue{number.as_number()};
        const std::string_view special = number.as_string_view();
        if (special == "-0")
            return GltfPbrValue{-0.0};
        if (special == "NaN")
            return GltfPbrValue{std::numeric_limits<double>::quiet_NaN()};
        if (special == "Infinity")
            return GltfPbrValue{std::numeric_limits<double>::infinity()};
        if (special == "-Infinity")
            return GltfPbrValue{-std::numeric_limits<double>::infinity()};
    }
    if (kind == "array") {
        auto result = GltfPbrValue::array({});
        required(value, "values").for_each_element([&](const ts::JsonValue& item) {
            result.push(gltf_pointer_material_value(item));
        });
        return result;
    }
    if (kind == "object") {
        auto result = GltfPbrValue::object();
        required(value, "fields")
            .for_each_member([&](std::string_view key, const ts::JsonValue& item) {
                result.set(key, gltf_pointer_material_value(item));
            });
        return result;
    }
    throw std::runtime_error("Invalid source pointer material value.");
}

inline std::optional<double> gltf_pointer_number(const GltfPbrValue& owner, const char* key,
                                                 int lane = -1) {
    auto value = owner.get(key, true);
    if (lane >= 0)
        value = value.at(static_cast<double>(lane), true);
    return value.nullish() ? std::nullopt : std::optional<double>{value.number()};
}

inline bool gltf_pointer_number_changed(const std::optional<double>& value,
                                        const std::optional<double>& previous) {
    if (value.has_value() != previous.has_value())
        return true;
    return value && std::bit_cast<std::uint64_t>(*value) != std::bit_cast<std::uint64_t>(*previous);
}

inline void gltf_pointer_material_patch(GltfPbrValue props, const ts::JsonValue& value) {
    const ts::JsonValue path = required(value, "path");
    const std::size_t depth = path.array_size();
    if (depth == 0)
        throw std::runtime_error("Invalid source pointer material patch path.");
    for (std::size_t index = 0; index + 1 < depth; ++index) {
        const ts::JsonValue step = path.array_at(index);
        props = props.get(step.as_string_view());
    }
    const ts::JsonValue leaf = path.array_at(depth - 1);
    const std::string_view key = leaf.as_string_view();
    const ts::JsonValue operation_value = required(value, "operation");
    const std::string_view operation = operation_value.as_string_view();
    if (operation == "set")
        props.set(key, gltf_pointer_material_value(required(value, "value")));
    else if (operation == "clone")
        props.set(key, props.get(key).clone());
    else if (operation == "erase")
        props.erase(key);
    else
        throw std::runtime_error("Invalid source pointer material patch operation.");
}

struct GltfAnimationPointerLight {
    LightHandle handle;
    GltfPbrValue props = GltfPbrValue::object();
    std::array<double, 9> observed{};
    std::array<std::optional<double>, 9> observed_source{};
    GltfAnimationPointerLight(const Engine& engine, LightHandle light, const ts::JsonValue& source)
        : handle(light) {
        props.set("lightType", GltfPbrValue{required(source, "kind")});
        props.set("intensity", GltfPbrValue{required(source, "intensity")});
        for (const auto* key : {"diffuse", "specular"}) {
            auto color = GltfPbrValue::array({});
            required(source, key).for_each_element([&](const ts::JsonValue& value) {
                color.push(GltfPbrValue{value.as_number()});
            });
            props.set(key, color);
        }
        if (const auto range = source.member("range"))
            props.set("range", GltfPbrValue{*range});
        if (const auto spot = source.member("spot"))
            props.set("angle", GltfPbrValue{required(*spot, "angle")});
        if (required(source, "bumpVersion").as_boolean())
            props.set("_bumpLightVersion", GltfPbrValue{true});
        props.set("__nativeLight", GltfPbrValue{static_cast<double>(handle.value)});
        observe(bbl::handle_at(engine.lights, handle));
    }
    void observe(const LightRecord& light) {
        observed_source = source();
        observe_native(light);
    }
    void observe_native(const LightRecord& light) {
        observed = {light.intensity,
                    light.range,
                    light.angle,
                    light.diffuse_color.r,
                    light.diffuse_color.g,
                    light.diffuse_color.b,
                    light.specular_color.r,
                    light.specular_color.g,
                    light.specular_color.b};
    }
    std::array<std::optional<double>, 9> source() const {
        return {
            gltf_pointer_number(props, "intensity"),   gltf_pointer_number(props, "range"),
            gltf_pointer_number(props, "angle"),       gltf_pointer_number(props, "diffuse", 0),
            gltf_pointer_number(props, "diffuse", 1),  gltf_pointer_number(props, "diffuse", 2),
            gltf_pointer_number(props, "specular", 0), gltf_pointer_number(props, "specular", 1),
            gltf_pointer_number(props, "specular", 2)};
    }
    void refresh(const Engine& engine) {
        const auto& light = bbl::handle_at(engine.lights, handle);
        const std::array<double, 9> current = {light.intensity,
                                               light.range,
                                               light.angle,
                                               light.diffuse_color.r,
                                               light.diffuse_color.g,
                                               light.diffuse_color.b,
                                               light.specular_color.r,
                                               light.specular_color.g,
                                               light.specular_color.b};
        for (std::size_t index = 0; index < current.size(); ++index) {
            if (std::bit_cast<std::uint64_t>(current[index]) ==
                std::bit_cast<std::uint64_t>(observed[index]))
                continue;
            if (index < 3)
                props.set(std::array<const char*, 3>{"intensity", "range", "angle"}[index],
                          GltfPbrValue{current[index]});
            else
                props.get(index < 6 ? "diffuse" : "specular")
                    .set_at(static_cast<double>((index - 3) % 3), GltfPbrValue{current[index]});
        }
    }
    void publish(Engine& engine,
                 const std::function<void(Engine&, LightHandle, double)>& set_angle) {
        auto& light = bbl::handle_at(engine.lights, handle);
        const auto values = source();
        const std::array<std::pair<std::size_t, float*>, 4> float_fields = {
            {{1, &light.range},
             {6, &light.specular_color.r},
             {7, &light.specular_color.g},
             {8, &light.specular_color.b}}};
        for (const auto& [index, field] : float_fields) {
            if (gltf_pointer_number_changed(values[index], observed_source[index]) && values[index])
                *field = static_cast<float>(*values[index]);
        }
        // Preserve this imported-light adapter's established Float32 boundary;
        // source setters write the wider fields directly.
        const std::array<std::pair<std::size_t, double*>, 4> double_fields = {
            {{0, &light.intensity},
             {3, &light.diffuse_color.r},
             {4, &light.diffuse_color.g},
             {5, &light.diffuse_color.b}}};
        for (const auto& [index, field] : double_fields) {
            if (gltf_pointer_number_changed(values[index], observed_source[index]) && values[index])
                *field = static_cast<float>(*values[index]);
        }
        if (const auto angle = props.get("angle");
            !angle.nullish() && std::bit_cast<std::uint64_t>(angle.number()) !=
                                    std::bit_cast<std::uint64_t>(light.angle)) {
            if (!set_angle)
                throw std::runtime_error("Missing source spot angle setter.");
            set_angle(engine, handle, angle.number());
        }
        observed_source = values;
        observe_native(light);
    }
};

struct GltfAnimationPointerEffects {
    std::function<GltfPbrValue(GltfPbrValue, GltfPbrValue)> set_visibility;
    std::function<GltfPbrValue(GltfPbrValue, GltfPbrValue)> lookup_light;
    std::function<GltfPbrValue(GltfPbrValue)> bump_light_version;
    std::function<GltfPbrValue(GltfPbrValue)> invoke_closure;
};

using GltfAnimationPointerFunction = GltfPbrValue (*)(const GltfAnimationPointerEffects&,
                                                      const GltfPbrValue&, GltfPbrValue,
                                                      GltfPbrValue);

inline GltfPbrValue gltf_pointer_path(GltfPbrValue value, std::initializer_list<const char*> path) {
    for (const auto* key : path)
        value = value.get(key, true);
    return value;
}

/** The retained native owners a serialized capture names. */
struct GltfAnimationPointerCaptureOwners {
    std::function<GltfPbrValue(std::size_t)> node;
    std::function<GltfPbrValue(std::size_t, const std::vector<std::string>&)> material;
    GltfPbrValue document;
    GltfPbrValue context;
    std::function<GltfPbrValue(const std::string&, GltfPbrValue)> bind_closure;
};

/** Resolves a serialized source capture against its owners. */
inline GltfPbrValue
read_gltf_animation_pointer_capture(const ts::JsonValue& source,
                                    const GltfAnimationPointerCaptureOwners& owners) {
    const ts::JsonValue kind_value = required(source, "kind");
    const std::string_view kind = kind_value.as_string_view();
    const auto index = [&]() {
        const auto value = required(source, "index").as_number();
        if (!std::isfinite(value) || value < 0 || value > 9007199254740991.0 ||
            std::floor(value) != value ||
            value >= static_cast<double>(std::numeric_limits<std::size_t>::max()))
            throw std::runtime_error("Invalid source pointer capture index.");
        return static_cast<std::size_t>(value);
    };
    if (kind == "undefined")
        return {};
    if (kind == "literal") {
        const ts::JsonValue value = required(source, "value");
        if (value.is_array() || value.is_object())
            throw std::runtime_error("Invalid source pointer literal.");
        return GltfPbrValue{value};
    }
    if (kind == "document")
        return owners.document;
    if (kind == "context")
        return owners.context;
    if (kind == "node")
        return owners.node(index());
    if (kind == "material") {
        std::vector<std::string> path;
        required(source, "path").for_each_element([&](const ts::JsonValue& part) {
            path.emplace_back(part.as_string_view());
        });
        return owners.material(index(), path);
    }
    if (kind == "array") {
        auto values = GltfPbrValue::array({});
        required(source, "values").for_each_element([&](const ts::JsonValue& item) {
            values.push(read_gltf_animation_pointer_capture(item, owners));
        });
        return values;
    }
    if (kind == "closure") {
        auto captures = GltfPbrValue::object();
        required(source, "values")
            .for_each_member([&](std::string_view name, const ts::JsonValue& value) {
                captures.set(name, read_gltf_animation_pointer_capture(value, owners));
            });
        const ts::JsonValue site = required(source, "site");
        return owners.bind_closure(std::string(site.as_string_view()), std::move(captures));
    }
    throw std::runtime_error("Unrepresented source pointer capture kind.");
}

} // namespace bbl::gltf_detail
