#pragma once

/** The material values, images, textures and samplers the glTF material extensions read and write. */

#include <bblite/js_data.hpp>
#include <bblite/pal_image.hpp>
#include <bblite/pinned_records.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/gltf_document.hpp>

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::gltf_detail {
namespace {

class GltfPbrValue;
struct GltfPbrObject;

using GltfPbrArray = std::vector<GltfPbrValue>;

struct GltfMaterialImageSource {
    std::size_t index;
    std::shared_ptr<const pal::DecodedImage> decoded;
    explicit GltfMaterialImageSource(std::size_t value) : index(value) {}
    explicit GltfMaterialImageSource(std::shared_ptr<const pal::DecodedImage> value)
        : index(std::numeric_limits<std::size_t>::max()), decoded(std::move(value)) {}
    explicit GltfMaterialImageSource(pal::DecodedImage value)
        : GltfMaterialImageSource(std::make_shared<const pal::DecodedImage>(std::move(value))) {}
};

using GltfMaterialImage = std::shared_ptr<const GltfMaterialImageSource>;

struct GltfPbrFloat32View {
    const float* data = nullptr;
    std::size_t size = 0;
    bool operator==(const GltfPbrFloat32View&) const = default;
};

using GltfMaterialSampler = std::shared_ptr<const TextureSamplerState>;

struct GltfTextureIdentity {
    std::weak_ptr<GltfPbrObject> value;
};

struct GltfMaterialTexture {
    GltfMaterialImage image;
    bool srgb = false;
    std::optional<std::array<std::uint8_t, 4>> fallback{};
    std::optional<ts::JsonValue> info{};
    GltfMaterialSampler sampler = nullptr;
    std::shared_ptr<GltfTextureIdentity> identity =
        image || fallback ? std::make_shared<GltfTextureIdentity>() : nullptr;
    explicit operator bool() const { return image || fallback.has_value(); }
    GltfMaterialTexture clone() const {
        auto result = *this;
        if (result)
            result.identity = std::make_shared<GltfTextureIdentity>();
        return result;
    }
};

class GltfPbrValue {
    using Storage =
        std::variant<std::monostate, std::nullptr_t, bool, double, std::string,
                     std::shared_ptr<const ts::JsonValue>, std::shared_ptr<GltfPbrArray>,
                     std::shared_ptr<GltfPbrObject>, GltfMaterialImage, GltfPbrFloat32View,
                     std::shared_ptr<bbl::js::NumberStorage>>;
    Storage value_;
    template <class T, class... Args>
    explicit GltfPbrValue(std::in_place_type_t<T> type, Args&&... args)
        : value_(type, std::forward<Args>(args)...) {}
    template <class Predicate> bool any_element(Predicate predicate) const;
    GltfPbrValue& mutable_field(std::string_view key) const;

public:
    GltfPbrValue() = default;
    GltfPbrValue(const GltfPbrValue&) = default;
    GltfPbrValue(GltfPbrValue&&) = default;
    GltfPbrValue& operator=(const GltfPbrValue&) = default;
    GltfPbrValue& operator=(GltfPbrValue&&) = default;
    ~GltfPbrValue() {
        if (auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_))
            array->reset();
    }
    GltfPbrValue(std::nullptr_t) : value_(nullptr) {}
    GltfPbrValue(bool value) : value_(value) {}
    GltfPbrValue(double value) : value_(value) {}
    GltfPbrValue(const char* value) : value_(std::string{value}) {}
    GltfPbrValue(std::string value) : value_(std::move(value)) {}
    GltfPbrValue(GltfMaterialImage value)
        : value_(value ? Storage{std::move(value)} : Storage{nullptr}) {}
    GltfPbrValue(ts::JsonValue value);
    GltfPbrValue(const std::optional<ts::JsonValue>& value);
    GltfPbrValue(const std::vector<double>& value);
    GltfPbrValue(std::shared_ptr<bbl::js::NumberStorage> value)
        : value_(value ? Storage{std::move(value)} : Storage{nullptr}) {}
    GltfPbrValue(GltfMaterialTexture value);
    static GltfPbrValue object();
    static GltfPbrValue array(GltfPbrArray values);
    /** Borrowed only for the duration of a source writer call. */
    [[maybe_unused]] static GltfPbrValue float32(const std::vector<float>& values);
    bool undefined() const { return std::holds_alternative<std::monostate>(value_); }
    bool nullish() const { return undefined() || std::holds_alternative<std::nullptr_t>(value_); }
    bool is_number() const { return std::holds_alternative<double>(value_); }
    bool is_string() const { return std::holds_alternative<std::string>(value_); }
    bool is_array() const;
    bool truthy() const;
    explicit operator bool() const { return truthy(); }
    double number() const;
    const std::string& string() const;
    std::string text() const;
    std::optional<ts::JsonValue> source() const;
    const GltfMaterialTexture& texture() const;
    const GltfMaterialImage& image() const;
    std::size_t size() const;
    GltfPbrValue get(std::string_view key, bool optional = false) const;
    GltfPbrValue at(double index, bool optional = false) const;
    GltfPbrValue set(std::string_view key, GltfPbrValue value) const;
    void assign(std::string_view key, GltfPbrValue value) const;
    [[maybe_unused]] GltfPbrValue set_at(double index, GltfPbrValue value) const;
    void erase(std::string_view key) const;
    void merge(const GltfPbrValue& other) const;
    GltfPbrValue clone() const;
    bool equals(const GltfPbrValue& other) const;
    bool includes(const GltfPbrValue& value) const;
    GltfPbrArray elements() const;
    std::shared_ptr<bbl::js::NumberStorage> numeric_array() const;
    void push(GltfPbrValue value) const;
    GltfPbrValue add(const GltfPbrValue& other) const;
};

struct GltfPbrObject {
    std::map<std::string, GltfPbrValue, std::less<>> fields;
    std::optional<GltfMaterialTexture> texture;
};

using GltfMaterialImagePromise = GltfLoadPromise<GltfMaterialImage>;

using GltfMaterialImageCache = std::unordered_map<std::size_t, GltfMaterialImagePromise>;

[[maybe_unused]] std::optional<ts::JsonValue> gltf_material_at(const JsonArray& materials,
                                                               std::size_t index) {
    if (index >= materials.size() || materials[index].is_null())
        return std::nullopt;
    return materials[index];
}

[[maybe_unused]] ts::JsonValue gltf_material_object(const std::optional<ts::JsonValue>& value) {
    if (!value || value->is_null())
        return ts::JsonValue(ts::JsonValue::Storage{ts::JsonValue::Object{}});
    if (!value->is_object())
        throw std::runtime_error("Expected JSON object.");
    return *value;
}

[[maybe_unused]] bool gltf_material_truthy(const std::optional<ts::JsonValue>& value) {
    return value && value->truthy();
}

template <typename ResolveImage>
GltfMaterialImagePromise gltf_cached_material_image(GltfMaterialImageCache& cache,
                                                    std::size_t index,
                                                    ResolveImage& resolve_image) {
    auto& image = cache[index];
    if (!image)
        image = GltfMaterialImagePromise::settle([&] { return resolve_image(index); });
    return image;
}

template <std::floating_point Field>
void gltf_pbr_number(const GltfPbrValue& object, const char* key, Field& field) {
    const auto value = object.get(key, true);
    if (!value.nullish())
        field = static_cast<Field>(value.number());
}

[[maybe_unused]] void gltf_pbr_color(const GltfPbrValue& object, const char* key, Color3& field) {
    const auto value = object.get(key, true);
    if (value.nullish())
        return;
    if (!value.is_array() || value.size() != 3)
        throw std::runtime_error("Invalid glTF material color width.");
    field =
        Color3{static_cast<float>(value.at(0).number()), static_cast<float>(value.at(1).number()),
               static_cast<float>(value.at(2).number())};
}

// A key the material's layer omits reads the pin's own absent arm. A layer
// the material does not have is never read upstream, so its fields keep
// the pinned defaults the record was seeded with.
template <std::floating_point Field>
void gltf_pbr_number(const GltfPbrValue& object, const char* key, Field& field,
                     std::type_identity_t<Field> absent) {
    if (object.nullish())
        return;
    field = absent;
    gltf_pbr_number(object, key, field);
}

[[maybe_unused]] void gltf_pbr_color(const GltfPbrValue& object, const char* key, Color3& field,
                                     Color3 absent) {
    if (object.nullish())
        return;
    field = absent;
    gltf_pbr_color(object, key, field);
}

[[maybe_unused]] void gltf_pbr_transform(TextureTransform& transform, const GltfPbrValue& texture) {
    gltf_pbr_number(texture, "uScale", transform.u_scale);
    gltf_pbr_number(texture, "vScale", transform.v_scale);
    gltf_pbr_number(texture, "uOffset", transform.u_offset);
    gltf_pbr_number(texture, "vOffset", transform.v_offset);
    gltf_pbr_number(texture, "uAng", transform.rotation);
}

/** A material's reference to document image `index`, which load_gltf resolves lazily. */
[[maybe_unused]] GltfMaterialImage gltf_document_image(const JsonArray& images, std::size_t index) {
    if (index >= images.size())
        throw std::runtime_error("Invalid glTF material image index.");
    return std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{index});
}

/** One staged glTF material settled off the realm, ready for store_material_record. */
struct GltfPreparedMaterial {
    MaterialRecord record;
    std::size_t source_material_index = 0;
    GltfPbrValue source_properties;
};

using PbrSceneHook = void (*)(Scene&, Engine&, const std::vector<MeshHandle>&);

/** The material inputs prepare_gltf settled off the realm, for load_gltf to consume. */
struct GltfPreparedMaterials {
    /** Each document image's embedded bytes; read non-destructively so shared images share COW storage without recopying. */
    std::vector<GltfLoadPromise<TextureData>> images;
    /** compositeOrm bitmaps by metallic-roughness and occlusion image index. */
    std::map<std::pair<std::size_t, std::size_t>,
             GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>>
        orm_composites;
    /** Staged planned materials, in mesh_plan.materials order. */
    std::vector<GltfLoadPromise<GltfPreparedMaterial>> staged_materials;
    /** Settled header validation for KHR_materials_variants scheduling metadata. */
    GltfLoadPromise<bool> variant_plan_check;
    /** Staged variant materials, in variant_plan.materials order. */
    std::vector<GltfLoadPromise<MaterialRecord>> staged_variant_materials;
    /** PBR scene hooks registered while staging materials off the realm, replayed in load_gltf. */
    std::vector<PbrSceneHook> scene_hooks;
    bool materials_staged = false;
};

struct GltfPbrContext {
    bool base_color_module = false;
    bool base_color_definition = false;
    std::function<GltfPbrValue(const GltfPbrValue&, bool)> texture{};
    std::function<GltfPbrValue(const GltfPbrValue&, bool, const GltfPbrValue&)> upload_image{};
    /** compositeOrm's bitmap of a material's metallic-roughness and occlusion images. */
    std::function<std::shared_ptr<const pal::DecodedImage>(const GltfMaterialImage&,
                                                           const GltfMaterialImage&)>
        composite_orm{};
    std::function<GltfPbrValue(const GltfPbrValue&, const GltfPbrValue&)> default_textures{};
    std::function<GltfPbrValue(const GltfPbrValue&, const GltfPbrValue&)> sampled_textures{};
    std::function<GltfPbrValue(const GltfPbrValue&, const GltfPbrValue&)> extended_textures{};
};

[[maybe_unused]] GltfPbrValue gltf_pbr_composite_orm(const GltfPbrContext& context,
                                                     const GltfPbrValue& mr,
                                                     const GltfPbrValue& occ) {
    if (!context.composite_orm)
        throw std::runtime_error("Missing glTF bitmap decoder.");
    return GltfPbrValue{
        std::make_shared<GltfMaterialImageSource>(context.composite_orm(mr.image(), occ.image()))};
}

/** One upload of a bitmap, as the texture value its material slots name. */
[[maybe_unused]] GltfMaterialTexture gltf_uploaded_texture(GltfMaterialImage image, bool srgb,
                                                           GltfMaterialSampler sampler) {
    return GltfMaterialTexture{std::move(image), srgb, std::nullopt, std::nullopt,
                               std::move(sampler)};
}

[[maybe_unused]] GltfMaterialTexture gltf_wrap_material_texture(GltfMaterialTexture texture,
                                                                std::optional<ts::JsonValue> info) {
    texture.info = std::move(info);
    return texture;
}

GltfPbrValue::GltfPbrValue(ts::JsonValue value) {
    if (value.is_null())
        value_ = nullptr;
    else if (value.is_number())
        value_ = value.as_number();
    else if (value.is_boolean())
        value_ = value.as_boolean();
    else if (value.is_string())
        value_ = std::string(value.as_string_view());
    else
        value_ = std::make_shared<const ts::JsonValue>(std::move(value));
}

GltfPbrValue::GltfPbrValue(const std::optional<ts::JsonValue>& value) {
    if (value)
        *this = GltfPbrValue{*value};
}

GltfPbrValue::GltfPbrValue(const std::vector<double>& value)
    : value_(std::make_shared<GltfPbrArray>()) {
    auto& array = *std::get<std::shared_ptr<GltfPbrArray>>(value_);
    array.reserve(value.size());
    for (double lane : value)
        array.emplace_back(lane);
}

GltfPbrValue::GltfPbrValue(GltfMaterialTexture value) {
    if (!value)
        return;
    if (auto shared = value.identity->value.lock()) {
        value_ = std::move(shared);
        return;
    }
    auto object = std::make_shared<GltfPbrObject>();
    value.identity->value = object;
    object->texture = std::move(value);
    value_ = std::move(object);
}

GltfPbrValue GltfPbrValue::object() {
    return GltfPbrValue{std::in_place_type<std::shared_ptr<GltfPbrObject>>,
                        std::make_shared<GltfPbrObject>()};
}

GltfPbrValue GltfPbrValue::array(GltfPbrArray values) {
    return GltfPbrValue{std::in_place_type<std::shared_ptr<GltfPbrArray>>,
                        std::make_shared<GltfPbrArray>(std::move(values))};
}

GltfPbrValue GltfPbrValue::float32(const std::vector<float>& values) {
    return GltfPbrValue{std::in_place_type<GltfPbrFloat32View>, values.data(), values.size()};
}

bool GltfPbrValue::is_array() const {
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_))
        return (*source)->is_array();
    return std::holds_alternative<std::shared_ptr<GltfPbrArray>>(value_) ||
           std::holds_alternative<std::shared_ptr<bbl::js::NumberStorage>>(value_);
}

bool GltfPbrValue::truthy() const {
    if (nullish())
        return false;
    if (const auto* value = std::get_if<bool>(&value_))
        return *value;
    if (const auto* value = std::get_if<double>(&value_))
        return *value != 0 && !std::isnan(*value);
    if (const auto* value = std::get_if<std::string>(&value_))
        return !value->empty();
    return true;
}

double GltfPbrValue::number() const {
    if (const auto* value = std::get_if<double>(&value_))
        return *value;
    if (const auto* value = std::get_if<bool>(&value_))
        return *value ? 1.0 : 0.0;
    if (undefined())
        return std::numeric_limits<double>::quiet_NaN();
    if (nullish())
        return 0.0;
    throw std::runtime_error("Expected a numeric glTF material property.");
}

const std::string& GltfPbrValue::string() const {
    if (const auto* value = std::get_if<std::string>(&value_))
        return *value;
    throw std::runtime_error("Expected a string glTF material property.");
}

std::string GltfPbrValue::text() const {
    if (is_string())
        return string();
    if (is_number())
        return bbl::js::number_to_string(number());
    if (undefined())
        return "undefined";
    if (nullish())
        return "null";
    if (const auto* value = std::get_if<bool>(&value_))
        return *value ? "true" : "false";
    throw std::runtime_error("Unsupported glTF object string conversion.");
}

std::optional<ts::JsonValue> GltfPbrValue::source() const {
    if (nullish())
        return std::nullopt;
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_))
        return **source;
    throw std::runtime_error("Expected a source glTF texture descriptor.");
}

const GltfMaterialTexture& GltfPbrValue::texture() const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_))
        if ((*object)->texture)
            return *(*object)->texture;
    throw std::runtime_error("Expected a glTF material texture.");
}

const GltfMaterialImage& GltfPbrValue::image() const {
    if (const auto* image = std::get_if<GltfMaterialImage>(&value_))
        return *image;
    throw std::runtime_error("Expected a glTF material bitmap.");
}

std::size_t GltfPbrValue::size() const {
    if (const auto* view = std::get_if<GltfPbrFloat32View>(&value_))
        return view->size;
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) {
        if ((*source)->is_array())
            return (*source)->array_size();
        return (*source)->object_size();
    }
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_))
        return (*array)->size();
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_))
        return (*array)->size();
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_))
        return (*object)->fields.size();
    if (const auto* text = std::get_if<std::string>(&value_))
        return text->size();
    throw std::runtime_error("Expected a glTF material array or object.");
}

GltfPbrValue GltfPbrValue::get(std::string_view key, bool optional) const {
    if (nullish()) {
        if (optional)
            return {};
        throw std::runtime_error("Cannot read an absent glTF material object.");
    }
    if (key == "length" && (is_array() || std::holds_alternative<std::string>(value_) ||
                            std::holds_alternative<GltfPbrFloat32View>(value_)))
        return GltfPbrValue{double(size())};
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) {
        if ((*source)->is_object()) {
            if (auto found = (*source)->member(key))
                return GltfPbrValue{std::move(*found)};
        }
        return {};
    }
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) {
        const auto found = (*object)->fields.find(key);
        return found == (*object)->fields.end() ? GltfPbrValue{} : found->second;
    }
    return {};
}

GltfPbrValue GltfPbrValue::at(double index, bool optional) const {
    if (nullish()) {
        if (optional)
            return {};
        throw std::runtime_error("Cannot index an absent glTF material array.");
    }
    if (!std::isfinite(index) || index < 0 || std::floor(index) != index || index >= double(size()))
        return {};
    const auto offset = static_cast<std::size_t>(index);
    if (const auto* view = std::get_if<GltfPbrFloat32View>(&value_))
        return GltfPbrValue{double(view->data[offset])};
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_))
        return GltfPbrValue{(*source)->array_at(offset)};
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_))
        return (**array)[offset];
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_))
        return (*array)->slot(offset) == bbl::js::Slot::element ? GltfPbrValue{(**array)[offset]}
                                                                : GltfPbrValue{};
    throw std::runtime_error("Expected an indexed glTF material array.");
}

GltfPbrValue& GltfPbrValue::mutable_field(std::string_view key) const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) {
        auto& fields = (*object)->fields;
        const auto found = fields.lower_bound(key);
        if (found != fields.end() && found->first == key)
            return found->second;
        return fields.try_emplace(found, std::string{key})->second;
    }
    throw std::runtime_error("Expected a mutable glTF material object.");
}

GltfPbrValue GltfPbrValue::set(std::string_view key, GltfPbrValue value) const {
    auto result = value;
    assign(key, std::move(value));
    return result;
}

void GltfPbrValue::assign(std::string_view key, GltfPbrValue value) const {
    mutable_field(key) = std::move(value);
}

GltfPbrValue GltfPbrValue::set_at(double index, GltfPbrValue value) const {
    if (!std::isfinite(index) || index < 0 || std::floor(index) != index || index >= 4294967295.0)
        throw std::runtime_error("Unrepresented glTF array property index.");
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) {
        const auto offset = static_cast<std::size_t>(index);
        if ((*array)->size() <= offset)
            (*array)->resize(offset + 1);
        (**array)[offset] = value;
        return value;
    }
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) {
        bbl::js::Array<double> numbers(*array);
        bbl::js::array_index_write(numbers, static_cast<std::size_t>(index)) = value.number();
        return value;
    }
    throw std::runtime_error("Expected a mutable glTF material array.");
}

void GltfPbrValue::erase(std::string_view key) const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) {
        const auto found = (*object)->fields.find(key);
        if (found != (*object)->fields.end())
            (*object)->fields.erase(found);
        return;
    }
    throw std::runtime_error("Expected a mutable glTF material object.");
}

void GltfPbrValue::merge(const GltfPbrValue& other) const {
    if (other.nullish())
        return;
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&other.value_)) {
        (*source)->for_each_member([&](std::string_view key, const ts::JsonValue& value) {
            assign(key, GltfPbrValue{value});
        });
        return;
    }
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&other.value_)) {
        for (const auto& [key, value] : (*object)->fields)
            assign(key, value);
        return;
    }
    if (std::holds_alternative<bool>(other.value_) || std::holds_alternative<double>(other.value_))
        return;
    throw std::runtime_error("Expected glTF material object spread properties.");
}

GltfPbrValue GltfPbrValue::clone() const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) {
        GltfPbrValue result;
        auto copied = std::make_shared<GltfPbrObject>(**object);
        if (copied->texture) {
            copied->texture = copied->texture->clone();
            copied->texture->identity->value = copied;
        }
        result.value_ = std::move(copied);
        return result;
    }
    auto result = GltfPbrValue::object();
    result.merge(*this);
    return result;
}

bool GltfPbrValue::equals(const GltfPbrValue& other) const {
    if (value_.index() != other.value_.index())
        return false;
    return value_ == other.value_;
}

// Read-only native scans; source callbacks use the owning elements() snapshot.
template <class Predicate> bool GltfPbrValue::any_element(Predicate predicate) const {
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) {
        for (const auto& element : **array)
            if (predicate(element))
                return true;
    } else if (const auto* numbers =
                   std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) {
        for (std::size_t index = 0; index < (*numbers)->size(); ++index)
            if (predicate(at(double(index))))
                return true;
    } else if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_);
               source && (*source)->is_array()) {
        bool matched = false;
        (*source)->for_each_element([&](const ts::JsonValue& element) {
            if (!matched && predicate(GltfPbrValue{element}))
                matched = true;
        });
        return matched;
    } else {
        throw std::runtime_error("Expected a glTF material array.");
    }
    return false;
}

bool GltfPbrValue::includes(const GltfPbrValue& value) const {
    return any_element([&value](const GltfPbrValue& element) {
        return element.equals(value) ||
               (element.is_number() && value.is_number() && std::isnan(element.number()) &&
                std::isnan(value.number()));
    });
}

GltfPbrArray GltfPbrValue::elements() const {
    if (!is_array())
        throw std::runtime_error("Expected a glTF material array.");
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_))
        return **array;
    GltfPbrArray result;
    result.reserve(size());
    any_element([&result](const GltfPbrValue& element) {
        result.push_back(element);
        return false;
    });
    return result;
}

void GltfPbrValue::push(GltfPbrValue value) const {
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) {
        (*array)->push_back(std::move(value));
        return;
    }
    throw std::runtime_error("Expected a mutable glTF material array.");
}

std::shared_ptr<bbl::js::NumberStorage> GltfPbrValue::numeric_array() const {
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_))
        return *array;
    if (!is_array())
        throw std::runtime_error("Expected a numeric glTF material array.");
    auto result = std::make_shared<bbl::js::NumberStorage>();
    result->reserve(size());
    any_element([&result](const GltfPbrValue& value) {
        result->push_back(value.number());
        return false;
    });
    return result;
}

GltfPbrValue GltfPbrValue::add(const GltfPbrValue& other) const {
    if (is_string() && other.is_string())
        return GltfPbrValue{string() + other.string()};
    return GltfPbrValue{number() + other.number()};
}

// Retain the selected array; callbacks observe live elements within its initial length.
template <class Callback> GltfPbrValue gltf_pbr_map(GltfPbrValue array, Callback callback) {
    if (!array.is_array())
        throw std::runtime_error("Expected a glTF material array.");
    const auto length = array.size();
    GltfPbrArray result;
    result.reserve(length);
    for (std::size_t index = 0; index < length; ++index)
        result.push_back(callback(array.at(double(index))));
    return GltfPbrValue::array(std::move(result));
}

template <class Callback> GltfPbrValue gltf_pbr_some(GltfPbrValue array, Callback callback) {
    if (!array.is_array())
        throw std::runtime_error("Expected a glTF material array.");
    const auto length = array.size();
    for (std::size_t index = 0; index < length; ++index)
        if (callback(array.at(double(index))).truthy())
            return GltfPbrValue{true};
    return GltfPbrValue{false};
}

[[maybe_unused]] GltfPbrValue gltf_pbr_includes(const GltfPbrValue& array,
                                                const GltfPbrValue& value) {
    if (array.is_string())
        return GltfPbrValue{array.string().find(value.string()) != std::string::npos};
    return GltfPbrValue{array.includes(value)};
}

[[maybe_unused]] GltfPbrValue gltf_pbr_stringify_source(const GltfPbrValue& value) {
    const auto source = value.source();
    if (!source)
        throw std::runtime_error("Expected source JSON for glTF serialization.");
    return GltfPbrValue{source->stringify()};
}

[[maybe_unused]] GltfPbrValue gltf_sampler_document(const JsonArray& textures,
                                                    const JsonArray& samplers) {
    auto document = GltfPbrValue::object();
    auto texture_values = GltfPbrValue::array({});
    auto sampler_values = GltfPbrValue::array({});
    for (const auto& texture : textures)
        texture_values.push(GltfPbrValue{texture});
    for (const auto& sampler : samplers)
        sampler_values.push(GltfPbrValue{sampler});
    document.set("textures", texture_values);
    document.set("samplers", sampler_values);
    return document;
}

struct GltfTextureCache {
    bbl::js::Map<GltfMaterialImage, GltfMaterialTexture> linear;
    bbl::js::Map<GltfMaterialImage, GltfMaterialTexture> srgb;
    std::size_t size() const { return linear.size() + srgb.size(); }
};

using GltfSamplerTextures = bbl::js::Map<double, GltfMaterialTexture>;

using GltfLocalTextureCache = bbl::js::Map<GltfMaterialSampler, GltfSamplerTextures>;

using GltfTextureImageIds = bbl::js::Map<GltfMaterialImage, double>;

struct PbrSceneHookRegistry {
    std::optional<js::Set<PbrSceneHook>> hooks;
    std::vector<PbrSceneHook>* capture = nullptr;
};

[[maybe_unused]] std::optional<ts::JsonValue>
texture_transform_value(const std::optional<ts::JsonValue>& texture_info) {
    if (!texture_info)
        return std::nullopt;
    const auto extensions_value = optional(*texture_info, "extensions");
    if (!extensions_value)
        return std::nullopt;
    return optional(*extensions_value, "KHR_texture_transform");
}

/** A document image's bitmap for Canvas2D composition, as createImageBitmap decodes it. */
[[maybe_unused]] pal::DecodedImage decode_gltf_bitmap(const TextureData& texture) {
    if (!texture.compressed.mips.empty())
        throw std::runtime_error("Canvas2D composition of compressed glTF images is unsupported.");
    if (texture.rgba_width && texture.rgba_height) {
        return pal::DecodedImage{
            static_cast<int>(texture.rgba_width), static_cast<int>(texture.rgba_height),
            std::vector<std::uint8_t>(texture.bytes.begin(), texture.bytes.end())};
    }
    return pal::decode_image(
        std::span<const std::uint8_t>{texture.bytes.data(), texture.bytes.size()});
}

/** The materials a load builds, as the pin's caches collapse them. */
struct GltfMaterialSelection {
    /** Each core material's document index; the maximum is the pin's default material. */
    std::vector<std::size_t> cores;
    /** Each built material's core slot. */
    std::vector<std::size_t> materials;
    /** The document materials whose base colour an animation pointer writes. */
    std::set<std::size_t> base_color_definitions;
    /** The document reached the pin's base-colour pointer module. */
    bool base_color_module = false;
};

[[maybe_unused]] GltfMaterialSelection planned_gltf_materials(const ts::JsonValue& mesh_plan,
                                                              std::size_t material_count) {
    GltfMaterialSelection selection;
    required(mesh_plan, "cores").for_each_element([&](const ts::JsonValue& source) {
        const auto selected = source.as_number();
        const auto index = selected == -1.0 ? std::numeric_limits<std::size_t>::max()
                                            : gltf_checked_index(selected);
        if (selected != -1.0 && index >= material_count)
            throw std::runtime_error("Invalid glTF core material source.");
        selection.cores.push_back(index);
    });
    required(mesh_plan, "materials").for_each_element([&](const ts::JsonValue& core) {
        selection.materials.push_back(unsigned_value(core));
    });
    required(mesh_plan, "baseColorDefinitions").for_each_element([&](const ts::JsonValue& index) {
        selection.base_color_definitions.insert(unsigned_value(index));
    });
    selection.base_color_module = required(mesh_plan, "baseColorModule").as_boolean();
    return selection;
}

} // namespace
} // namespace bbl::gltf_detail
