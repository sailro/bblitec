/** Resolve serialized source captures against their retained native owners. */
export const gltfAnimationPointerOwnersCpp = `ts::JsonValue gltf_pointer_field(const ts::JsonValue& object, std::string_view key) {
    auto found = object.member(key);
    if (!found) throw std::out_of_range("Missing source pointer field '" + std::string(key) + "'.");
    return std::move(*found);
}
struct GltfAnimationPointerCaptureOwners {
    std::function<GltfPbrValue(std::size_t)> node;
    std::function<GltfPbrValue(std::size_t, const std::vector<std::string>&)> material;
    GltfPbrValue document;
    GltfPbrValue context;
    std::function<GltfPbrValue(const std::string&, GltfPbrValue)> bind_closure;
};
GltfPbrValue read_gltf_animation_pointer_capture(const ts::JsonValue& source, const GltfAnimationPointerCaptureOwners& owners) {
    const ts::JsonValue kind_value = gltf_pointer_field(source, "kind");
    const std::string_view kind = kind_value.as_string_view();
    const auto index = [&]() {
        const auto value = gltf_pointer_field(source, "index").as_number();
        if (!std::isfinite(value) || value < 0 || value > 9007199254740991.0 || std::floor(value) != value ||
            value >= static_cast<double>(std::numeric_limits<std::size_t>::max()))
            throw std::runtime_error("Invalid source pointer capture index.");
        return static_cast<std::size_t>(value);
    };
    if (kind == "undefined") return {};
    if (kind == "literal") {
        const ts::JsonValue value = gltf_pointer_field(source, "value");
        if (value.is_array() || value.is_object()) throw std::runtime_error("Invalid source pointer literal.");
        return GltfPbrValue{value};
    }
    if (kind == "document") return owners.document;
    if (kind == "context") return owners.context;
    if (kind == "node") return owners.node(index());
    if (kind == "material") {
        std::vector<std::string> path;
        gltf_pointer_field(source, "path").for_each_element([&](const ts::JsonValue& part) { path.emplace_back(part.as_string_view()); });
        return owners.material(index(), path);
    }
    if (kind == "array") {
        auto values = GltfPbrValue::array({});
        gltf_pointer_field(source, "values").for_each_element([&](const ts::JsonValue& item) {
            values.push(read_gltf_animation_pointer_capture(item, owners));
        });
        return values;
    }
    if (kind == "closure") {
        auto captures = GltfPbrValue::object();
        gltf_pointer_field(source, "values").for_each_member([&](std::string_view name, const ts::JsonValue& value) {
            captures.set(name, read_gltf_animation_pointer_capture(value, owners));
        });
        const ts::JsonValue site = gltf_pointer_field(source, "site");
        return owners.bind_closure(std::string(site.as_string_view()), std::move(captures));
    }
    throw std::runtime_error("Unrepresented source pointer capture kind.");
}`;
