/** Aliased option objects for source-lowered glTF material handlers. */
export const gltfMaterialValueRuntime = `class GltfPbrValue;
using GltfPbrArray = std::vector<GltfPbrValue>;
struct GltfPbrObject;
struct GltfPbrFloat32View {
    const float* data = nullptr;
    std::size_t size = 0;
    bool operator==(const GltfPbrFloat32View&) const = default;
};
class GltfPbrValue {
    using Storage = std::variant<std::monostate, std::nullptr_t, bool, double, std::string,
        std::shared_ptr<const ts::JsonValue>, std::shared_ptr<GltfPbrArray>, std::shared_ptr<GltfPbrObject>, GltfMaterialImage, GltfPbrFloat32View,
        std::shared_ptr<bbl::js::NumberStorage>>;
    Storage value_;
    template<class T, class... Args>
    explicit GltfPbrValue(std::in_place_type_t<T> type, Args&&... args)
        : value_(type, std::forward<Args>(args)...) {}
    template<class Predicate> bool any_element(Predicate predicate) const;
    GltfPbrValue& mutable_field(std::string_view key) const;
public:
    GltfPbrValue() = default;
    GltfPbrValue(const GltfPbrValue&) = default;
    GltfPbrValue(GltfPbrValue&&) = default;
    GltfPbrValue& operator=(const GltfPbrValue&) = default;
    GltfPbrValue& operator=(GltfPbrValue&&) = default;
    ~GltfPbrValue() {
        if (auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) array->reset();
    }
    GltfPbrValue(std::nullptr_t) : value_(nullptr) {}
    GltfPbrValue(bool value) : value_(value) {}
    GltfPbrValue(double value) : value_(value) {}
    GltfPbrValue(const char* value) : value_(std::string{value}) {}
    GltfPbrValue(std::string value) : value_(std::move(value)) {}
    GltfPbrValue(GltfMaterialImage value) : value_(value ? Storage{std::move(value)} : Storage{nullptr}) {}
    GltfPbrValue(ts::JsonValue value);
    GltfPbrValue(const std::optional<ts::JsonValue>& value);
    GltfPbrValue(const std::vector<double>& value);
    GltfPbrValue(std::shared_ptr<bbl::js::NumberStorage> value) : value_(value ? Storage{std::move(value)} : Storage{nullptr}) {}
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
GltfPbrValue::GltfPbrValue(ts::JsonValue value) {
    if (value.is_null()) value_ = nullptr;
    else if (value.is_number()) value_ = value.as_number();
    else if (value.is_boolean()) value_ = value.as_boolean();
    else if (value.is_string()) value_ = std::string(value.as_string_view());
    else value_ = std::make_shared<const ts::JsonValue>(std::move(value));
}
GltfPbrValue::GltfPbrValue(const std::optional<ts::JsonValue>& value) {
    if (value) *this = GltfPbrValue{*value};
}
GltfPbrValue::GltfPbrValue(const std::vector<double>& value) : value_(std::make_shared<GltfPbrArray>()) {
    auto& array = *std::get<std::shared_ptr<GltfPbrArray>>(value_);
    array.reserve(value.size());
    for (double lane : value) array.emplace_back(lane);
}
GltfPbrValue::GltfPbrValue(GltfMaterialTexture value) {
    if (!value) return;
    if (auto shared = value.identity->value.lock()) { value_ = std::move(shared); return; }
    auto object = std::make_shared<GltfPbrObject>();
    value.identity->value = object;
    object->texture = std::move(value);
    value_ = std::move(object);
}
GltfPbrValue GltfPbrValue::object() {
    return GltfPbrValue{std::in_place_type<std::shared_ptr<GltfPbrObject>>, std::make_shared<GltfPbrObject>()};
}
GltfPbrValue GltfPbrValue::array(GltfPbrArray values) {
    return GltfPbrValue{std::in_place_type<std::shared_ptr<GltfPbrArray>>, std::make_shared<GltfPbrArray>(std::move(values))};
}
GltfPbrValue GltfPbrValue::float32(const std::vector<float>& values) {
    return GltfPbrValue{std::in_place_type<GltfPbrFloat32View>, values.data(), values.size()};
}
bool GltfPbrValue::is_array() const {
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) return (*source)->is_array();
    return std::holds_alternative<std::shared_ptr<GltfPbrArray>>(value_) || std::holds_alternative<std::shared_ptr<bbl::js::NumberStorage>>(value_);
}
bool GltfPbrValue::truthy() const {
    if (nullish()) return false;
    if (const auto* value = std::get_if<bool>(&value_)) return *value;
    if (const auto* value = std::get_if<double>(&value_)) return *value != 0 && !std::isnan(*value);
    if (const auto* value = std::get_if<std::string>(&value_)) return !value->empty();
    return true;
}
double GltfPbrValue::number() const {
    if (const auto* value = std::get_if<double>(&value_)) return *value;
    if (const auto* value = std::get_if<bool>(&value_)) return *value ? 1.0 : 0.0;
    if (undefined()) return std::numeric_limits<double>::quiet_NaN();
    if (nullish()) return 0.0;
    throw std::runtime_error("Expected a numeric glTF material property.");
}
const std::string& GltfPbrValue::string() const {
    if (const auto* value = std::get_if<std::string>(&value_)) return *value;
    throw std::runtime_error("Expected a string glTF material property.");
}
std::string GltfPbrValue::text() const {
    if (is_string()) return string();
    if (is_number()) return bbl::js::number_to_string(number());
    if (undefined()) return "undefined";
    if (nullish()) return "null";
    if (const auto* value = std::get_if<bool>(&value_)) return *value ? "true" : "false";
    throw std::runtime_error("Unsupported glTF object string conversion.");
}
std::optional<ts::JsonValue> GltfPbrValue::source() const {
    if (nullish()) return std::nullopt;
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) return **source;
    throw std::runtime_error("Expected a source glTF texture descriptor.");
}
const GltfMaterialTexture& GltfPbrValue::texture() const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_))
        if ((*object)->texture) return *(*object)->texture;
    throw std::runtime_error("Expected a glTF material texture.");
}
const GltfMaterialImage& GltfPbrValue::image() const {
    if (const auto* image = std::get_if<GltfMaterialImage>(&value_)) return *image;
    throw std::runtime_error("Expected a glTF material bitmap.");
}
std::size_t GltfPbrValue::size() const {
    if (const auto* view = std::get_if<GltfPbrFloat32View>(&value_)) return view->size;
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) {
        if ((*source)->is_array()) return (*source)->array_size();
        return (*source)->object_size();
    }
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) return (*array)->size();
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) return (*array)->size();
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) return (*object)->fields.size();
    if (const auto* text = std::get_if<std::string>(&value_)) return text->size();
    throw std::runtime_error("Expected a glTF material array or object.");
}
GltfPbrValue GltfPbrValue::get(std::string_view key, bool optional) const {
    if (nullish()) {
        if (optional) return {};
        throw std::runtime_error("Cannot read an absent glTF material object.");
    }
    if (key == "length" && (is_array() || std::holds_alternative<std::string>(value_) || std::holds_alternative<GltfPbrFloat32View>(value_)))
        return GltfPbrValue{double(size())};
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) {
        if ((*source)->is_object()) {
            if (auto found = (*source)->member(key)) return GltfPbrValue{std::move(*found)};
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
        if (optional) return {};
        throw std::runtime_error("Cannot index an absent glTF material array.");
    }
    if (!std::isfinite(index) || index < 0 || std::floor(index) != index || index >= double(size())) return {};
    const auto offset = static_cast<std::size_t>(index);
    if (const auto* view = std::get_if<GltfPbrFloat32View>(&value_)) return GltfPbrValue{double(view->data[offset])};
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_)) return GltfPbrValue{(*source)->array_at(offset)};
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) return (**array)[offset];
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) return GltfPbrValue{(**array)[offset]};
    throw std::runtime_error("Expected an indexed glTF material array.");
}
GltfPbrValue& GltfPbrValue::mutable_field(std::string_view key) const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) {
        auto& fields = (*object)->fields;
        const auto found = fields.lower_bound(key);
        if (found != fields.end() && found->first == key) return found->second;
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
        if ((*array)->size() <= offset) (*array)->resize(offset + 1);
        (**array)[offset] = value;
        return value;
    }
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) {
        const auto offset = static_cast<std::size_t>(index);
        if ((*array)->size() <= offset) (*array)->resize(offset + 1, std::numeric_limits<double>::quiet_NaN());
        (**array)[offset] = value.number();
        return value;
    }
    throw std::runtime_error("Expected a mutable glTF material array.");
}
void GltfPbrValue::erase(std::string_view key) const {
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&value_)) {
        const auto found = (*object)->fields.find(key);
        if (found != (*object)->fields.end()) (*object)->fields.erase(found);
        return;
    }
    throw std::runtime_error("Expected a mutable glTF material object.");
}
void GltfPbrValue::merge(const GltfPbrValue& other) const {
    if (other.nullish()) return;
    if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&other.value_)) {
        (*source)->for_each_member([&](std::string_view key, const ts::JsonValue& value) { assign(key, GltfPbrValue{value}); });
        return;
    }
    if (const auto* object = std::get_if<std::shared_ptr<GltfPbrObject>>(&other.value_)) {
        for (const auto& [key, value] : (*object)->fields) assign(key, value);
        return;
    }
    if (std::holds_alternative<bool>(other.value_) || std::holds_alternative<double>(other.value_)) return;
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
    if (value_.index() != other.value_.index()) return false;
    return value_ == other.value_;
}
// Read-only native scans; source callbacks use the owning elements() snapshot.
template<class Predicate> bool GltfPbrValue::any_element(Predicate predicate) const {
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) {
        for (const auto& element : **array) if (predicate(element)) return true;
    } else if (const auto* numbers = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) {
        for (double element : **numbers) if (predicate(GltfPbrValue{element})) return true;
    } else if (const auto* source = std::get_if<std::shared_ptr<const ts::JsonValue>>(&value_); source && (*source)->is_array()) {
        bool matched = false;
        (*source)->for_each_element([&](const ts::JsonValue& element) {
            if (!matched && predicate(GltfPbrValue{element})) matched = true;
        });
        return matched;
    } else {
        throw std::runtime_error("Expected a glTF material array.");
    }
    return false;
}
bool GltfPbrValue::includes(const GltfPbrValue& value) const {
    return any_element([&value](const GltfPbrValue& element) {
        return element.equals(value) || (element.is_number() && value.is_number() && std::isnan(element.number()) && std::isnan(value.number()));
    });
}
GltfPbrArray GltfPbrValue::elements() const {
    if (!is_array()) throw std::runtime_error("Expected a glTF material array.");
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) return **array;
    GltfPbrArray result;
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) {
        result.reserve((*array)->size());
        for (double element : **array) result.emplace_back(element);
        return result;
    }
    const auto& source = *std::get<std::shared_ptr<const ts::JsonValue>>(value_);
    result.reserve(source.array_size());
    source.for_each_element([&](const ts::JsonValue& element) { result.emplace_back(element); });
    return result;
}
void GltfPbrValue::push(GltfPbrValue value) const {
    if (const auto* array = std::get_if<std::shared_ptr<GltfPbrArray>>(&value_)) { (*array)->push_back(std::move(value)); return; }
    throw std::runtime_error("Expected a mutable glTF material array.");
}
std::shared_ptr<bbl::js::NumberStorage> GltfPbrValue::numeric_array() const {
    if (const auto* array = std::get_if<std::shared_ptr<bbl::js::NumberStorage>>(&value_)) return *array;
    if (!is_array()) throw std::runtime_error("Expected a numeric glTF material array.");
    auto result = std::make_shared<bbl::js::NumberStorage>();
    result->reserve(size());
    any_element([&result](const GltfPbrValue& value) { result->push_back(value.number()); return false; });
    return result;
}
GltfPbrValue GltfPbrValue::add(const GltfPbrValue& other) const {
    if (is_string() && other.is_string()) return GltfPbrValue{string() + other.string()};
    return GltfPbrValue{number() + other.number()};
}
// Retain the selected array; callbacks observe live elements within its initial length.
template<class Callback> GltfPbrValue gltf_pbr_map(GltfPbrValue array, Callback callback) {
    if (!array.is_array()) throw std::runtime_error("Expected a glTF material array.");
    const auto length = array.size();
    GltfPbrArray result;
    result.reserve(length);
    for (std::size_t index = 0; index < length; ++index) result.push_back(callback(array.at(double(index))));
    return GltfPbrValue::array(std::move(result));
}
template<class Callback> GltfPbrValue gltf_pbr_some(GltfPbrValue array, Callback callback) {
    if (!array.is_array()) throw std::runtime_error("Expected a glTF material array.");
    const auto length = array.size();
    for (std::size_t index = 0; index < length; ++index)
        if (callback(array.at(double(index))).truthy()) return GltfPbrValue{true};
    return GltfPbrValue{false};
}
GltfPbrValue gltf_pbr_includes(const GltfPbrValue& array, const GltfPbrValue& value) {
    if (array.is_string()) return GltfPbrValue{array.string().find(value.string()) != std::string::npos};
    return GltfPbrValue{array.includes(value)};
}
[[maybe_unused]] GltfPbrValue gltf_pbr_stringify_source(const GltfPbrValue& value) {
    const auto source = value.source();
    if (!source) throw std::runtime_error("Expected source JSON for glTF serialization.");
    return GltfPbrValue{source->stringify()};
}`;
