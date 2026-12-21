#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_json.hpp>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#ifndef JSON_USE_IMPLICIT_CONVERSIONS
#define JSON_USE_IMPLICIT_CONVERSIONS 0
#endif
#include <nlohmann/json.hpp>
#if defined(BBLITE_HAS_YYJSON) && BBLITE_HAS_YYJSON
#include <yyjson.h>
#endif

namespace bbl::ts {

namespace detail {
class JsonValueSaxConsumer;
struct YyjsonConverter;
}

using ArrayBuffer = js::ArrayBuffer;
using Uint8Array = js::U8Array;
using DataView = js::DataView;

class TextDecoder {
public:
    [[nodiscard]] std::string decode(const Uint8Array& bytes) const {
        return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.length());
    }
};

class JsonValue {
public:
    using Array = std::vector<JsonValue>;

    /**
     * Contiguous sorted key-value store matching `std::map<std::string, JsonValue, std::less<>>`
     * lookup and sorted-key iteration semantics without per-entry heap node allocations.
     */
    class Object {
    public:
        using value_type = std::pair<std::string, JsonValue>;
        using iterator = std::vector<value_type>::iterator;
        using const_iterator = std::vector<value_type>::const_iterator;

        Object();
        Object(const Object&);
        Object(Object&&) noexcept;
        Object& operator=(const Object&);
        Object& operator=(Object&&) noexcept;
        ~Object();

        [[nodiscard]] iterator begin() noexcept;
        [[nodiscard]] iterator end() noexcept;
        [[nodiscard]] const_iterator begin() const noexcept;
        [[nodiscard]] const_iterator end() const noexcept;
        [[nodiscard]] const_iterator cbegin() const noexcept;
        [[nodiscard]] const_iterator cend() const noexcept;
        [[nodiscard]] std::size_t size() const noexcept;
        [[nodiscard]] bool empty() const noexcept;
        void reserve(std::size_t capacity);

        [[nodiscard]] const_iterator find(std::string_view key) const noexcept;
        [[nodiscard]] bool contains(std::string_view key) const noexcept;
        [[nodiscard]] std::size_t count(std::string_view key) const noexcept;
        [[nodiscard]] const JsonValue& at(std::string_view key) const;
        std::pair<iterator, bool> emplace(std::string key, JsonValue value);

        friend bool operator==(const Object& left, const Object& right);

    private:
        friend class JsonValue;
        friend class detail::JsonValueSaxConsumer;
        friend struct detail::YyjsonConverter;

        void push_unsorted(std::string key, JsonValue value);
        void finalize();

        std::vector<value_type> entries_;
    };

    using Storage = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;

    JsonValue() : storage_(nullptr) {}
    explicit JsonValue(Storage storage) : storage_(std::move(storage)) {}

    [[nodiscard]] const Object& as_object() const { return require<Object>("object"); }
    [[nodiscard]] const Array& as_array() const { return require<Array>("array"); }
    [[nodiscard]] const std::string& as_string() const { return require<std::string>("string"); }
    [[nodiscard]] double as_number() const { return require<double>("number"); }
    [[nodiscard]] bool as_boolean() const { return require<bool>("boolean"); }
    [[nodiscard]] bool is_null() const { return std::holds_alternative<std::nullptr_t>(storage_); }
    [[nodiscard]] bool is_number() const { return std::holds_alternative<double>(storage_); }
    [[nodiscard]] bool is_boolean() const { return std::holds_alternative<bool>(storage_); }
    [[nodiscard]] bool is_string() const { return std::holds_alternative<std::string>(storage_); }
    [[nodiscard]] bool is_array() const { return std::holds_alternative<Array>(storage_); }
    [[nodiscard]] bool is_object() const { return std::holds_alternative<Object>(storage_); }
    [[nodiscard]] std::string stringify() const {
        js::JsonWriter writer;
        write_json(writer);
        return writer.take();
    }
    [[nodiscard]] bool truthy() const {
        if (const auto* value = std::get_if<bool>(&storage_))
            return *value;
        if (const auto* value = std::get_if<double>(&storage_))
            return *value != 0 && !std::isnan(*value);
        if (const auto* value = std::get_if<std::string>(&storage_))
            return !value->empty();
        return !is_null();
    }

    friend bool operator==(const JsonValue& left, const JsonValue& right);

    static JsonValue from_native(const nlohmann::json& value);

private:
    void write_json(js::JsonWriter& writer) const;

    template <typename T> [[nodiscard]] const T& require(const char* expected) const {
        const T* value = std::get_if<T>(&storage_);
        if (!value)
            throw std::runtime_error(std::string("Expected JSON ") + expected + ".");
        return *value;
    }

    Storage storage_;
};

inline JsonValue::Object::Object() = default;
inline JsonValue::Object::Object(const Object&) = default;
inline JsonValue::Object::Object(Object&&) noexcept = default;
inline JsonValue::Object& JsonValue::Object::operator=(const Object&) = default;
inline JsonValue::Object& JsonValue::Object::operator=(Object&&) noexcept = default;
inline JsonValue::Object::~Object() = default;

inline JsonValue::Object::iterator JsonValue::Object::begin() noexcept { return entries_.begin(); }
inline JsonValue::Object::iterator JsonValue::Object::end() noexcept { return entries_.end(); }
inline JsonValue::Object::const_iterator JsonValue::Object::begin() const noexcept {
    return entries_.begin();
}
inline JsonValue::Object::const_iterator JsonValue::Object::end() const noexcept {
    return entries_.end();
}
inline JsonValue::Object::const_iterator JsonValue::Object::cbegin() const noexcept {
    return entries_.cbegin();
}
inline JsonValue::Object::const_iterator JsonValue::Object::cend() const noexcept {
    return entries_.cend();
}
inline std::size_t JsonValue::Object::size() const noexcept { return entries_.size(); }
inline bool JsonValue::Object::empty() const noexcept { return entries_.empty(); }
inline void JsonValue::Object::reserve(std::size_t capacity) { entries_.reserve(capacity); }

inline JsonValue::Object::const_iterator
JsonValue::Object::find(std::string_view key) const noexcept {
    if (entries_.size() <= 8u) {
        for (auto it = entries_.begin(); it != entries_.end(); ++it) {
            if (it->first == key)
                return it;
        }
        return entries_.end();
    }
    const auto it = std::lower_bound(
        entries_.begin(), entries_.end(), key,
        [](const value_type& entry, std::string_view target) noexcept {
            return entry.first < target;
        });
    if (it != entries_.end() && it->first == key)
        return it;
    return entries_.end();
}

inline bool JsonValue::Object::contains(std::string_view key) const noexcept {
    return find(key) != entries_.end();
}

inline std::size_t JsonValue::Object::count(std::string_view key) const noexcept {
    return contains(key) ? 1u : 0u;
}

inline const JsonValue& JsonValue::Object::at(std::string_view key) const {
    const auto found = find(key);
    if (found == entries_.end())
        throw std::out_of_range("JsonValue::Object missing key '" + std::string(key) + "'.");
    return found->second;
}

inline std::pair<JsonValue::Object::iterator, bool>
JsonValue::Object::emplace(std::string key, JsonValue value) {
    const auto it = std::lower_bound(
        entries_.begin(), entries_.end(), std::string_view(key),
        [](const value_type& entry, std::string_view target) noexcept {
            return entry.first < target;
        });
    if (it != entries_.end() && it->first == key)
        return {it, false};
    return {entries_.emplace(it, std::move(key), std::move(value)), true};
}

inline void JsonValue::Object::push_unsorted(std::string key, JsonValue value) {
    entries_.emplace_back(std::move(key), std::move(value));
}

inline void JsonValue::Object::finalize() {
    if (entries_.size() <= 1u)
        return;
    // Fast path: check if already strictly sorted (common in glTF JSON).
    bool strictly_sorted = true;
    for (std::size_t i = 1; i < entries_.size(); ++i) {
        if (!(entries_[i - 1].first < entries_[i].first)) {
            strictly_sorted = false;
            break;
        }
    }
    if (strictly_sorted)
        return;
    std::stable_sort(entries_.begin(), entries_.end(),
                     [](const value_type& a, const value_type& b) noexcept {
                         return a.first < b.first;
                     });
    std::size_t write = 0;
    for (std::size_t read = 0; read < entries_.size(); ++read) {
        if (read + 1 < entries_.size() && entries_[read].first == entries_[read + 1].first)
            continue;
        if (write != read)
            entries_[write] = std::move(entries_[read]);
        ++write;
    }
    entries_.resize(write);
}

inline bool operator==(const JsonValue::Object& left, const JsonValue::Object& right) {
    return left.entries_ == right.entries_;
}

inline bool operator==(const JsonValue& left, const JsonValue& right) {
    return left.storage_ == right.storage_;
}

inline JsonValue JsonValue::from_native(const nlohmann::json& value) {
    if (value.is_null())
        return JsonValue();
    if (value.is_boolean())
        return JsonValue(Storage{value.get<bool>()});
    if (value.is_number())
        return JsonValue(Storage{value.get<double>()});
    if (value.is_string())
        return JsonValue(Storage{value.get<std::string>()});
    if (value.is_array()) {
        Array result;
        result.reserve(value.size());
        for (const nlohmann::json& element : value)
            result.push_back(from_native(element));
        return JsonValue(Storage{std::move(result)});
    }
    if (value.is_object()) {
        Object result;
        result.reserve(value.size());
        for (auto iterator = value.begin(); iterator != value.end(); ++iterator) {
            result.push_unsorted(iterator.key(), from_native(iterator.value()));
        }
        result.finalize();
        return JsonValue(Storage{std::move(result)});
    }
    throw std::runtime_error("Unsupported JSON value kind.");
}

inline void JsonValue::write_json(js::JsonWriter& writer) const {
    if (is_null())
        writer.null_value();
    else if (is_boolean())
        writer.boolean(as_boolean());
    else if (is_number())
        writer.number(as_number());
    else if (is_string())
        writer.string(as_string());
    else if (is_array()) {
        writer.begin_array();
        for (const auto& value : as_array())
            value.write_json(writer);
        writer.end_array();
    } else {
        writer.begin_object();
        for (const auto& [key, value] : as_object()) {
            writer.key(key);
            value.write_json(writer);
        }
        writer.end_object();
    }
}

#if defined(BBLITE_HAS_YYJSON) && BBLITE_HAS_YYJSON

namespace detail {

/** Strict RFC 8259 yyjson DOM -> `JsonValue` converter with explicit recursion guard. */
struct YyjsonConverter {
    static constexpr std::size_t max_depth = 512u;

    [[nodiscard]] static JsonValue convert(yyjson_val* value, std::size_t depth) {
        if (depth > max_depth)
            throw std::runtime_error("JSON parse error: maximum nesting depth exceeded.");
        if (!value)
            throw std::runtime_error("JSON parse error: null value node.");
        switch (yyjson_get_type(value)) {
        case YYJSON_TYPE_NULL:
            return JsonValue();
        case YYJSON_TYPE_BOOL:
            return JsonValue(JsonValue::Storage{yyjson_get_bool(value)});
        case YYJSON_TYPE_NUM:
            return JsonValue(JsonValue::Storage{yyjson_get_num(value)});
        case YYJSON_TYPE_STR: {
            const char* ptr = yyjson_get_str(value);
            const std::size_t len = yyjson_get_len(value);
            return JsonValue(JsonValue::Storage{std::string(ptr ? ptr : "", len)});
        }
        case YYJSON_TYPE_ARR: {
            JsonValue::Array arr;
            const std::size_t count = yyjson_arr_size(value);
            if (count > 0) {
                arr.reserve(count);
                std::size_t idx = 0;
                std::size_t max = 0;
                yyjson_val* elem = nullptr;
                yyjson_arr_foreach(value, idx, max, elem) {
                    arr.push_back(convert(elem, depth + 1));
                }
            }
            return JsonValue(JsonValue::Storage{std::move(arr)});
        }
        case YYJSON_TYPE_OBJ: {
            JsonValue::Object obj;
            const std::size_t count = yyjson_obj_size(value);
            if (count > 0) {
                obj.reserve(count);
                std::size_t idx = 0;
                std::size_t max = 0;
                yyjson_val* key = nullptr;
                yyjson_val* val = nullptr;
                yyjson_obj_foreach(value, idx, max, key, val) {
                    const char* key_ptr = yyjson_get_str(key);
                    const std::size_t key_len = yyjson_get_len(key);
                    obj.push_unsorted(std::string(key_ptr ? key_ptr : "", key_len),
                                      convert(val, depth + 1));
                }
                obj.finalize();
            }
            return JsonValue(JsonValue::Storage{std::move(obj)});
        }
        default:
            throw std::runtime_error("Unsupported JSON value kind.");
        }
    }
};

} // namespace detail

inline JsonValue json_parse(std::string_view text) {
    if (text.empty())
        throw std::runtime_error("JSON parse error: unexpected end of input at position 0.");
    yyjson_read_err err{};
    std::unique_ptr<yyjson_doc, decltype(&yyjson_doc_free)> doc(
        yyjson_read_opts(const_cast<char*>(text.data()), text.size(), YYJSON_READ_NOFLAG, nullptr,
                         &err),
        &yyjson_doc_free);
    if (!doc) {
        throw std::runtime_error(std::string("JSON parse error: ") +
                                 (err.msg ? err.msg : "invalid JSON") + " at position " +
                                 std::to_string(err.pos) + ".");
    }
    return detail::YyjsonConverter::convert(yyjson_doc_get_root(doc.get()), 0);
}

#else

namespace detail {

/** Direct nlohmann::json SAX consumer building `JsonValue` in one pass with no intermediate DOM. */
class JsonValueSaxConsumer {
public:
    using number_integer_t = nlohmann::json::number_integer_t;
    using number_unsigned_t = nlohmann::json::number_unsigned_t;
    using number_float_t = nlohmann::json::number_float_t;
    using string_t = nlohmann::json::string_t;
    using binary_t = nlohmann::json::binary_t;

    JsonValueSaxConsumer() { stack_.reserve(16); }

    bool null() { return push_value(JsonValue()); }
    bool boolean(bool val) { return push_value(JsonValue(JsonValue::Storage{val})); }
    bool number_integer(number_integer_t val) {
        return push_value(JsonValue(JsonValue::Storage{static_cast<double>(val)}));
    }
    bool number_unsigned(number_unsigned_t val) {
        return push_value(JsonValue(JsonValue::Storage{static_cast<double>(val)}));
    }
    bool number_float(number_float_t val, const string_t&) {
        return push_value(JsonValue(JsonValue::Storage{static_cast<double>(val)}));
    }
    bool string(string_t& val) {
        return push_value(JsonValue(JsonValue::Storage{std::move(val)}));
    }
    bool binary(binary_t&) { throw std::runtime_error("Unsupported JSON value kind."); }

    bool start_object(std::size_t elements) {
        Frame frame;
        frame.is_object = true;
        if (elements != static_cast<std::size_t>(-1))
            frame.object.reserve(elements);
        stack_.push_back(std::move(frame));
        return true;
    }
    bool key(string_t& val) {
        stack_.back().pending_key = std::move(val);
        return true;
    }
    bool end_object() {
        auto object = std::move(stack_.back().object);
        stack_.pop_back();
        object.finalize();
        return push_value(JsonValue(JsonValue::Storage{std::move(object)}));
    }

    bool start_array(std::size_t elements) {
        Frame frame;
        frame.is_object = false;
        if (elements != static_cast<std::size_t>(-1))
            frame.array.reserve(elements);
        stack_.push_back(std::move(frame));
        return true;
    }
    bool end_array() {
        auto array = std::move(stack_.back().array);
        stack_.pop_back();
        return push_value(JsonValue(JsonValue::Storage{std::move(array)}));
    }

    template <typename Exception>
    bool parse_error(std::size_t, const std::string&, const Exception& ex) {
        throw ex;
    }

    [[nodiscard]] JsonValue take_root() { return std::move(root_); }

private:
    struct Frame {
        bool is_object = false;
        std::string pending_key;
        JsonValue::Array array;
        JsonValue::Object object;
    };

    bool push_value(JsonValue value) {
        if (stack_.empty()) {
            root_ = std::move(value);
            return true;
        }
        auto& top = stack_.back();
        if (top.is_object)
            top.object.push_unsorted(std::move(top.pending_key), std::move(value));
        else
            top.array.push_back(std::move(value));
        return true;
    }

    std::vector<Frame> stack_;
    JsonValue root_;
};

} // namespace detail

inline JsonValue json_parse(std::string_view text) {
    detail::JsonValueSaxConsumer consumer;
    nlohmann::json::sax_parse(text, &consumer);
    return consumer.take_root();
}

#endif

template <typename T> class Promise {
public:
    explicit Promise(T value) : value_(std::move(value)) {}
    T& value() { return value_; }

private:
    T value_;
};

template <typename T> T await(Promise<T> promise) { return std::move(promise.value()); }

} // namespace bbl::ts
