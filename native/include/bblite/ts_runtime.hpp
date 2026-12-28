#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_json.hpp>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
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
#if BBLITE_HAS_YYJSON
#include <array>
#include <atomic>
#include <deque>
#include <functional>
#include <mutex>
#include <yyjson.h>
#endif

namespace bbl::ts {

namespace detail {
class JsonValueSaxConsumer;
#if BBLITE_HAS_YYJSON
struct YyjsonDocCache;

/**
 * Read-only view into an immutable `yyjson_doc`. Roots and copies that escape
 * the document cache hold a `std::shared_ptr` to keep the document alive;
 * shallow child views stored inside `YyjsonDocCache`'s own containers leave
 * `owner` null so the cache never retains a cycle to itself.
 */
struct YyjsonNode {
    std::shared_ptr<const YyjsonDocCache> owner;
    const YyjsonDocCache* cache = nullptr;
    yyjson_val* val = nullptr;

    YyjsonNode() = default;
    YyjsonNode(std::shared_ptr<const YyjsonDocCache> doc_owner, const YyjsonDocCache* doc_cache,
               yyjson_val* node_val) noexcept
        : owner(std::move(doc_owner)), cache(doc_cache), val(node_val) {}
    YyjsonNode(const YyjsonNode& other);
    YyjsonNode(YyjsonNode&& other) noexcept
        : owner(std::move(other.owner)), cache(other.cache), val(other.val) {
        other.cache = nullptr;
        other.val = nullptr;
    }
    YyjsonNode& operator=(const YyjsonNode& other);
    YyjsonNode& operator=(YyjsonNode&& other) noexcept {
        if (this != &other) {
            owner = std::move(other.owner);
            cache = other.cache;
            val = other.val;
            other.cache = nullptr;
            other.val = nullptr;
        }
        return *this;
    }
    ~YyjsonNode() = default;
};
#endif
} // namespace detail

using ArrayBuffer = js::ArrayBuffer;
using Uint8Array = js::U8Array;
using DataView = js::DataView;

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
#if BBLITE_HAS_YYJSON
        friend struct detail::YyjsonDocCache;
#endif

        void push_unsorted(std::string key, JsonValue value);
        void finalize();

        std::vector<value_type> entries_;
    };

    using Storage = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;

    JsonValue() : storage_(nullptr) {}
    explicit JsonValue(Storage storage);
    JsonValue(const JsonValue&);
    JsonValue(JsonValue&&) noexcept;
    JsonValue& operator=(const JsonValue&);
    JsonValue& operator=(JsonValue&&) noexcept;
    ~JsonValue();

    [[nodiscard]] const Object& as_object() const;
    [[nodiscard]] const Array& as_array() const;
    [[nodiscard]] const std::string& as_string() const;
    [[nodiscard]] std::string_view as_string_view() const;
    [[nodiscard]] double as_number() const;
    [[nodiscard]] bool as_boolean() const;
    [[nodiscard]] bool is_null() const noexcept;
    [[nodiscard]] bool is_number() const noexcept;
    [[nodiscard]] bool is_boolean() const noexcept;
    [[nodiscard]] bool is_string() const noexcept;
    [[nodiscard]] bool is_array() const noexcept;
    [[nodiscard]] bool is_object() const noexcept;

    /**
     * Readers that build no `Object` or `Array`: a parsed document is read in
     * place, and a value handed out keeps that document alive on its own (owned
     * storage hands out a copy from `member` and `array_at`, a reference to
     * the visitors). An object answers as `as_object()` does, keys sorted and
     * the last duplicate winning; a visited key lives as long as its document.
     */
    [[nodiscard]] std::optional<JsonValue> member(std::string_view key) const;
    [[nodiscard]] bool has_member(std::string_view key) const;
    [[nodiscard]] std::size_t object_size() const;
    /** Calls `fn(std::string_view key, const JsonValue& value)` per member. */
    template <class Fn> void for_each_member(Fn&& fn) const;
    [[nodiscard]] std::size_t array_size() const;
    /** Constant time only where every element is a scalar: iterate with `for_each_element`. */
    [[nodiscard]] JsonValue array_at(std::size_t index) const;
    /** Calls `fn(const JsonValue& element)` per element, in order. */
    template <class Fn> void for_each_element(Fn&& fn) const;

    [[nodiscard]] std::string stringify() const {
        js::JsonWriter writer;
        write_json(writer);
        return writer.take();
    }
    [[nodiscard]] bool truthy() const;

    friend bool operator==(const JsonValue& left, const JsonValue& right);

    static JsonValue from_native(const nlohmann::json& value);

private:
#if BBLITE_HAS_YYJSON
    friend struct detail::YyjsonDocCache;
    friend JsonValue json_parse(std::string_view text);
    using InternalStorage =
        std::variant<std::nullptr_t, bool, double, std::string, Array, Object, detail::YyjsonNode>;

    explicit JsonValue(detail::YyjsonNode node) noexcept : storage_(std::move(node)) {}
    /** A `shared` child owns its document; one the cache stores must not. */
    [[nodiscard]] static JsonValue from_yyjson_child(const detail::YyjsonDocCache* cache,
                                                     yyjson_val* value, bool shared = false);
    /** The node of a parsed container of `type`, or null for owned storage. */
    [[nodiscard]] const detail::YyjsonNode* yyjson_container(yyjson_type type,
                                                             const char* expected) const;
#else
    using InternalStorage = Storage;
#endif

    void write_json(js::JsonWriter& writer) const;

    template <typename T> [[nodiscard]] const T& require(const char* expected) const {
        const T* value = std::get_if<T>(&storage_);
        if (!value)
            throw std::runtime_error(std::string("Expected JSON ") + expected + ".");
        return *value;
    }

    InternalStorage storage_;
};

inline bool operator==(const JsonValue::Object& left, const JsonValue::Object& right);

#if BBLITE_HAS_YYJSON

namespace detail {

/**
 * Shared immutable `yyjson_doc` owner with thread-safe, pointer-stable,
 * shallow lazy materialization for reference-returning accessors (`as_object`,
 * `as_array`, `as_string`). Parsed documents allocate zero DOM nodes until
 * accessed, and each accessed container materializes only one level deep.
 */
struct YyjsonDocCache final : std::enable_shared_from_this<YyjsonDocCache> {
    // `doc` is declared first so it is destroyed last, after owned containers.
    std::unique_ptr<yyjson_doc, js::detail::YyjsonDocDeleter> doc;
    yyjson_val* root = nullptr;
    std::size_t val_count = 0;

    mutable std::atomic<std::atomic<const void*>*> slots{nullptr};
    mutable std::mutex mutex;
    mutable std::unique_ptr<std::atomic<const void*>[]> slots_storage;
    mutable std::deque<std::string> owned_strings;
    mutable std::deque<JsonValue::Array> owned_arrays;
    mutable std::deque<JsonValue::Object> owned_objects;

    explicit YyjsonDocCache(std::unique_ptr<yyjson_doc, js::detail::YyjsonDocDeleter> parsed);

    YyjsonDocCache(const YyjsonDocCache&) = delete;
    YyjsonDocCache& operator=(const YyjsonDocCache&) = delete;
    ~YyjsonDocCache();

    [[nodiscard]] std::size_t slot_index(const yyjson_val* val) const {
        if (!val || !root || val < root)
            throw std::logic_error("JSON node pointer is outside its yyjson document.");
        const auto index = static_cast<std::size_t>(val - root);
        if (index >= val_count)
            throw std::logic_error("JSON node index exceeds yyjson document value count.");
        return index;
    }

    [[nodiscard]] std::atomic<const void*>* ensure_slots_locked() const {
        if (!slots_storage) {
            slots_storage = std::make_unique<std::atomic<const void*>[]>(val_count);
            slots.store(slots_storage.get(), std::memory_order_release);
        }
        return slots_storage.get();
    }

    [[nodiscard]] const std::string& materialize_string(yyjson_val* val) const;
    [[nodiscard]] const JsonValue::Array& materialize_array(yyjson_val* val) const;
    [[nodiscard]] const JsonValue::Object& materialize_object(yyjson_val* val) const;
};

inline YyjsonNode::YyjsonNode(const YyjsonNode& other)
    : owner(other.owner ? other.owner : (other.cache ? other.cache->shared_from_this() : nullptr)),
      cache(other.cache), val(other.val) {}

inline YyjsonNode& YyjsonNode::operator=(const YyjsonNode& other) {
    if (this != &other) {
        // Acquire new owner before releasing the old one in case `other` is a
        // non-owning child living inside `*this`'s own document cache.
        std::shared_ptr<const YyjsonDocCache> next_owner =
            other.owner ? other.owner : (other.cache ? other.cache->shared_from_this() : nullptr);
        const YyjsonDocCache* next_cache = other.cache;
        yyjson_val* next_val = other.val;
        owner = std::move(next_owner);
        cache = next_cache;
        val = next_val;
    }
    return *this;
}

} // namespace detail

#endif

inline JsonValue::JsonValue(const JsonValue&) = default;
inline JsonValue::JsonValue(JsonValue&&) noexcept = default;
inline JsonValue& JsonValue::operator=(const JsonValue& other) {
    if (this != &other) {
        JsonValue copy(other);
        storage_ = std::move(copy.storage_);
    }
    return *this;
}
inline JsonValue& JsonValue::operator=(JsonValue&&) noexcept = default;
inline JsonValue::~JsonValue() = default;

inline JsonValue::Object::Object() = default;
inline JsonValue::Object::Object(const Object&) = default;
inline JsonValue::Object::Object(Object&&) noexcept = default;
inline JsonValue::Object& JsonValue::Object::operator=(const Object&) = default;
inline JsonValue::Object& JsonValue::Object::operator=(Object&&) noexcept = default;
inline JsonValue::Object::~Object() = default;

#if BBLITE_HAS_YYJSON

inline JsonValue::JsonValue(Storage storage)
    : storage_(std::visit(
          [](auto&& value) -> InternalStorage {
              return InternalStorage{std::forward<decltype(value)>(value)};
          },
          std::move(storage))) {}

inline JsonValue JsonValue::from_yyjson_child(const detail::YyjsonDocCache* cache,
                                              yyjson_val* value, bool shared) {
    if (!value)
        throw std::runtime_error("JSON parse error: null value node.");
    switch (yyjson_get_type(value)) {
    case YYJSON_TYPE_NULL:
        return JsonValue();
    case YYJSON_TYPE_BOOL: {
        JsonValue result;
        result.storage_.emplace<bool>(yyjson_get_bool(value));
        return result;
    }
    case YYJSON_TYPE_NUM: {
        JsonValue result;
        result.storage_.emplace<double>(js::detail::yyjson_number_to_double(value));
        return result;
    }
    case YYJSON_TYPE_STR:
    case YYJSON_TYPE_ARR:
    case YYJSON_TYPE_OBJ:
        return JsonValue(
            detail::YyjsonNode{shared ? cache->shared_from_this() : nullptr, cache, value});
    default:
        throw std::runtime_error("Unsupported JSON value kind.");
    }
}

#else

inline JsonValue::JsonValue(Storage storage) : storage_(std::move(storage)) {}

#endif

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
    const auto it = std::lower_bound(entries_.begin(), entries_.end(), key,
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

inline std::pair<JsonValue::Object::iterator, bool> JsonValue::Object::emplace(std::string key,
                                                                               JsonValue value) {
    const auto it = std::lower_bound(entries_.begin(), entries_.end(), std::string_view(key),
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
    std::stable_sort(
        entries_.begin(), entries_.end(),
        [](const value_type& a, const value_type& b) noexcept { return a.first < b.first; });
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

#if BBLITE_HAS_YYJSON

namespace detail {

[[nodiscard]] inline std::string_view yyjson_string_view(yyjson_val* value) noexcept {
    const char* text = yyjson_get_str(value);
    return std::string_view(text ? text : "", yyjson_get_len(value));
}

/** The member `key` names as `JsonValue::Object` resolves it: its last duplicate. */
[[nodiscard]] inline yyjson_val* find_yyjson_member(yyjson_val* object,
                                                    std::string_view key) noexcept {
    yyjson_val* found = nullptr;
    std::size_t idx = 0;
    std::size_t max = 0;
    yyjson_val* name = nullptr;
    yyjson_val* item = nullptr;
    yyjson_obj_foreach(object, idx, max, name, item) {
        if (yyjson_string_view(name) == key)
            found = item;
    }
    return found;
}

/**
 * Calls `fn(std::string_view key, yyjson_val* value)` per member as
 * `JsonValue::Object` holds them: keys sorted, the last duplicate winning.
 * Nothing is copied, and only an unsorted object of more than 16 members
 * allocates.
 */
template <class Fn> void for_each_yyjson_member(yyjson_val* object, Fn&& fn) {
    using Entry = std::pair<std::string_view, yyjson_val*>;
    const std::size_t count = yyjson_obj_size(object);
    std::size_t idx = 0;
    std::size_t max = 0;
    yyjson_val* name = nullptr;
    yyjson_val* item = nullptr;
    bool strictly_sorted = true;
    std::string_view previous;
    yyjson_obj_foreach(object, idx, max, name, item) {
        const std::string_view key = yyjson_string_view(name);
        if (idx > 0 && !(previous < key)) {
            strictly_sorted = false;
            break;
        }
        previous = key;
    }
    if (strictly_sorted) {
        yyjson_obj_foreach(object, idx, max, name, item) { fn(yyjson_string_view(name), item); }
        return;
    }
    std::array<Entry, 16> few{};
    std::vector<Entry> many;
    Entry* entries = few.data();
    if (count > few.size()) {
        many.resize(count);
        entries = many.data();
    }
    yyjson_obj_foreach(object, idx, max, name, item) {
        entries[idx] = Entry{yyjson_string_view(name), item};
    }
    // A document stores an object's members in their source order, so the
    // value address orders the duplicates of a key as a stable sort would.
    std::sort(entries, entries + count, [](const Entry& left, const Entry& right) noexcept {
        return left.first != right.first ? left.first < right.first
                                         : std::less<yyjson_val*>{}(left.second, right.second);
    });
    for (std::size_t index = 0; index < count; ++index) {
        if (index + 1 < count && entries[index].first == entries[index + 1].first)
            continue;
        fn(entries[index].first, entries[index].second);
    }
}

inline YyjsonDocCache::YyjsonDocCache(
    std::unique_ptr<yyjson_doc, js::detail::YyjsonDocDeleter> parsed)
    : doc(std::move(parsed)), root(doc ? yyjson_doc_get_root(doc.get()) : nullptr),
      val_count(doc ? yyjson_doc_get_val_count(doc.get()) : 0u) {}

inline YyjsonDocCache::~YyjsonDocCache() = default;

inline const std::string& YyjsonDocCache::materialize_string(yyjson_val* val) const {
    const std::size_t index = slot_index(val);
    if (auto* table = slots.load(std::memory_order_acquire)) {
        if (const void* cached = table[index].load(std::memory_order_acquire))
            return *static_cast<const std::string*>(cached);
    }
    std::string candidate(yyjson_string_view(val));
    std::lock_guard lock(mutex);
    auto* table = ensure_slots_locked();
    if (const void* existing = table[index].load(std::memory_order_relaxed))
        return *static_cast<const std::string*>(existing);
    owned_strings.push_back(std::move(candidate));
    const std::string* result = &owned_strings.back();
    table[index].store(result, std::memory_order_release);
    return *result;
}

inline const JsonValue::Array& YyjsonDocCache::materialize_array(yyjson_val* val) const {
    const std::size_t index = slot_index(val);
    if (auto* table = slots.load(std::memory_order_acquire)) {
        if (const void* cached = table[index].load(std::memory_order_acquire))
            return *static_cast<const JsonValue::Array*>(cached);
    }
    JsonValue::Array candidate;
    const std::size_t count = yyjson_arr_size(val);
    if (count > 0) {
        candidate.reserve(count);
        std::size_t idx = 0;
        std::size_t max = 0;
        yyjson_val* elem = nullptr;
        yyjson_arr_foreach(val, idx, max, elem) {
            candidate.push_back(JsonValue::from_yyjson_child(this, elem));
        }
    }
    std::lock_guard lock(mutex);
    auto* table = ensure_slots_locked();
    if (const void* existing = table[index].load(std::memory_order_relaxed))
        return *static_cast<const JsonValue::Array*>(existing);
    owned_arrays.push_back(std::move(candidate));
    const JsonValue::Array* result = &owned_arrays.back();
    table[index].store(result, std::memory_order_release);
    return *result;
}

inline const JsonValue::Object& YyjsonDocCache::materialize_object(yyjson_val* val) const {
    const std::size_t index = slot_index(val);
    if (auto* table = slots.load(std::memory_order_acquire)) {
        if (const void* cached = table[index].load(std::memory_order_acquire))
            return *static_cast<const JsonValue::Object*>(cached);
    }
    JsonValue::Object candidate;
    const std::size_t count = yyjson_obj_size(val);
    if (count > 0) {
        candidate.reserve(count);
        std::size_t idx = 0;
        std::size_t max = 0;
        yyjson_val* key = nullptr;
        yyjson_val* item = nullptr;
        yyjson_obj_foreach(val, idx, max, key, item) {
            const char* key_ptr = yyjson_get_str(key);
            const std::size_t key_len = yyjson_get_len(key);
            candidate.push_unsorted(std::string(key_ptr ? key_ptr : "", key_len),
                                    JsonValue::from_yyjson_child(this, item));
        }
        candidate.finalize();
    }
    std::lock_guard lock(mutex);
    auto* table = ensure_slots_locked();
    if (const void* existing = table[index].load(std::memory_order_relaxed))
        return *static_cast<const JsonValue::Object*>(existing);
    owned_objects.push_back(std::move(candidate));
    const JsonValue::Object* result = &owned_objects.back();
    table[index].store(result, std::memory_order_release);
    return *result;
}

inline void write_yyjson(js::JsonWriter& writer, yyjson_val* value, std::size_t depth) {
    constexpr std::size_t max_depth = 512u;
    if (depth > max_depth)
        throw std::runtime_error("JSON stringify error: maximum nesting depth exceeded.");
    if (!value)
        throw std::runtime_error("JSON stringify error: null value node.");
    switch (yyjson_get_type(value)) {
    case YYJSON_TYPE_NULL:
        writer.null_value();
        return;
    case YYJSON_TYPE_BOOL:
        writer.boolean(yyjson_get_bool(value));
        return;
    case YYJSON_TYPE_NUM:
        writer.number(js::detail::yyjson_number_to_double(value));
        return;
    case YYJSON_TYPE_STR:
        writer.string(yyjson_string_view(value));
        return;
    case YYJSON_TYPE_ARR: {
        writer.begin_array();
        std::size_t idx = 0;
        std::size_t max = 0;
        yyjson_val* elem = nullptr;
        yyjson_arr_foreach(value, idx, max, elem) { write_yyjson(writer, elem, depth + 1); }
        writer.end_array();
        return;
    }
    case YYJSON_TYPE_OBJ:
        writer.begin_object();
        for_each_yyjson_member(value, [&](std::string_view key, yyjson_val* item) {
            writer.key(key);
            write_yyjson(writer, item, depth + 1);
        });
        writer.end_object();
        return;
    default:
        throw std::runtime_error("Unsupported JSON value kind.");
    }
}

} // namespace detail

#endif

inline bool JsonValue::is_null() const noexcept {
    if (std::holds_alternative<std::nullptr_t>(storage_))
        return true;
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_))
        return node->val && yyjson_is_null(node->val);
#endif
    return false;
}

inline bool JsonValue::is_number() const noexcept {
    if (std::holds_alternative<double>(storage_))
        return true;
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_))
        return node->val && yyjson_is_num(node->val);
#endif
    return false;
}

inline bool JsonValue::is_boolean() const noexcept {
    if (std::holds_alternative<bool>(storage_))
        return true;
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_))
        return node->val && yyjson_is_bool(node->val);
#endif
    return false;
}

inline bool JsonValue::is_string() const noexcept {
    if (std::holds_alternative<std::string>(storage_))
        return true;
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_))
        return node->val && yyjson_is_str(node->val);
#endif
    return false;
}

inline bool JsonValue::is_array() const noexcept {
    if (std::holds_alternative<Array>(storage_))
        return true;
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_))
        return node->val && yyjson_is_arr(node->val);
#endif
    return false;
}

inline bool JsonValue::is_object() const noexcept {
    if (std::holds_alternative<Object>(storage_))
        return true;
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_))
        return node->val && yyjson_is_obj(node->val);
#endif
    return false;
}

inline const JsonValue::Object& JsonValue::as_object() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        if (node->cache && node->val && yyjson_is_obj(node->val))
            return node->cache->materialize_object(node->val);
        throw std::runtime_error("Expected JSON object.");
    }
#endif
    return require<Object>("object");
}

inline const JsonValue::Array& JsonValue::as_array() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        if (node->cache && node->val && yyjson_is_arr(node->val))
            return node->cache->materialize_array(node->val);
        throw std::runtime_error("Expected JSON array.");
    }
#endif
    return require<Array>("array");
}

inline const std::string& JsonValue::as_string() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        if (node->cache && node->val && yyjson_is_str(node->val))
            return node->cache->materialize_string(node->val);
        throw std::runtime_error("Expected JSON string.");
    }
#endif
    return require<std::string>("string");
}

inline std::string_view JsonValue::as_string_view() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        if (node->val && yyjson_is_str(node->val))
            return detail::yyjson_string_view(node->val);
        throw std::runtime_error("Expected JSON string.");
    }
#endif
    return require<std::string>("string");
}

inline double JsonValue::as_number() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        if (node->val && yyjson_is_num(node->val))
            return js::detail::yyjson_number_to_double(node->val);
        throw std::runtime_error("Expected JSON number.");
    }
#endif
    return require<double>("number");
}

inline bool JsonValue::as_boolean() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        if (node->val && yyjson_is_bool(node->val))
            return yyjson_get_bool(node->val);
        throw std::runtime_error("Expected JSON boolean.");
    }
#endif
    return require<bool>("boolean");
}

#if BBLITE_HAS_YYJSON
inline const detail::YyjsonNode* JsonValue::yyjson_container(yyjson_type type,
                                                             const char* expected) const {
    const auto* node = std::get_if<detail::YyjsonNode>(&storage_);
    if (node && !(node->cache && node->val && yyjson_get_type(node->val) == type))
        throw std::runtime_error(std::string("Expected JSON ") + expected + ".");
    return node;
}
#endif

inline std::optional<JsonValue> JsonValue::member(std::string_view key) const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_OBJ, "object")) {
        if (yyjson_val* found = detail::find_yyjson_member(node->val, key))
            return from_yyjson_child(node->cache, found, true);
        return std::nullopt;
    }
#endif
    const Object& object = require<Object>("object");
    const auto found = object.find(key);
    if (found == object.end())
        return std::nullopt;
    return found->second;
}

inline bool JsonValue::has_member(std::string_view key) const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_OBJ, "object"))
        return detail::find_yyjson_member(node->val, key) != nullptr;
#endif
    return require<Object>("object").contains(key);
}

inline std::size_t JsonValue::object_size() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_OBJ, "object")) {
        std::size_t count = 0;
        detail::for_each_yyjson_member(node->val, [&](std::string_view, yyjson_val*) { ++count; });
        return count;
    }
#endif
    return require<Object>("object").size();
}

template <class Fn> void JsonValue::for_each_member(Fn&& fn) const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_OBJ, "object")) {
        detail::for_each_yyjson_member(node->val, [&](std::string_view key, yyjson_val* item) {
            fn(key, from_yyjson_child(node->cache, item, true));
        });
        return;
    }
#endif
    for (const auto& [key, value] : require<Object>("object"))
        fn(std::string_view(key), value);
}

inline std::size_t JsonValue::array_size() const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_ARR, "array"))
        return yyjson_arr_size(node->val);
#endif
    return require<Array>("array").size();
}

inline JsonValue JsonValue::array_at(std::size_t index) const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_ARR, "array")) {
        if (yyjson_val* found = yyjson_arr_get(node->val, index))
            return from_yyjson_child(node->cache, found, true);
        throw std::out_of_range("JSON array index is out of range.");
    }
#endif
    const Array& array = require<Array>("array");
    if (index >= array.size())
        throw std::out_of_range("JSON array index is out of range.");
    return array[index];
}

template <class Fn> void JsonValue::for_each_element(Fn&& fn) const {
#if BBLITE_HAS_YYJSON
    if (const auto* node = yyjson_container(YYJSON_TYPE_ARR, "array")) {
        std::size_t idx = 0;
        std::size_t max = 0;
        yyjson_val* element = nullptr;
        yyjson_arr_foreach(node->val, idx, max, element) {
            fn(from_yyjson_child(node->cache, element, true));
        }
        return;
    }
#endif
    for (const JsonValue& element : require<Array>("array"))
        fn(element);
}

inline bool JsonValue::truthy() const {
    if (is_null())
        return false;
    if (is_boolean())
        return as_boolean();
    if (is_number()) {
        const double value = as_number();
        return value != 0 && !std::isnan(value);
    }
    if (is_string())
        return !as_string_view().empty();
    return true;
}

inline bool operator==(const JsonValue& left, const JsonValue& right) {
#if BBLITE_HAS_YYJSON
    if (const auto* left_node = std::get_if<detail::YyjsonNode>(&left.storage_)) {
        if (const auto* right_node = std::get_if<detail::YyjsonNode>(&right.storage_)) {
            if (left_node->val && left_node->val == right_node->val)
                return true;
        }
    }
    if (left.is_null())
        return right.is_null();
    if (left.is_boolean())
        return right.is_boolean() && left.as_boolean() == right.as_boolean();
    if (left.is_number())
        return right.is_number() && left.as_number() == right.as_number();
    if (left.is_string())
        return right.is_string() && left.as_string_view() == right.as_string_view();
    if (left.is_array())
        return right.is_array() && left.as_array() == right.as_array();
    if (left.is_object())
        return right.is_object() && left.as_object() == right.as_object();
    return false;
#else
    return left.storage_ == right.storage_;
#endif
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
#if BBLITE_HAS_YYJSON
    if (const auto* node = std::get_if<detail::YyjsonNode>(&storage_)) {
        detail::write_yyjson(writer, node->val, 0);
        return;
    }
#endif
    if (is_null())
        writer.null_value();
    else if (is_boolean())
        writer.boolean(as_boolean());
    else if (is_number())
        writer.number(as_number());
    else if (is_string())
        writer.string(as_string_view());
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

#if BBLITE_HAS_YYJSON

inline JsonValue json_parse(std::string_view text) {
    if (text.empty())
        throw std::runtime_error("JSON parse error: unexpected end of input at position 0.");
    yyjson_read_err err{};
    std::unique_ptr<yyjson_doc, js::detail::YyjsonDocDeleter> doc(yyjson_read_opts(
        const_cast<char*>(text.data()), text.size(), YYJSON_READ_NOFLAG, nullptr, &err));
    if (!doc) {
        throw std::runtime_error(std::string("JSON parse error: ") +
                                 (err.msg ? err.msg : "invalid JSON") + " at position " +
                                 std::to_string(err.pos) + ".");
    }
    yyjson_val* root = yyjson_doc_get_root(doc.get());
    if (!root)
        throw std::runtime_error("JSON parse error: null value node.");
    switch (yyjson_get_type(root)) {
    case YYJSON_TYPE_NULL:
        return JsonValue();
    case YYJSON_TYPE_BOOL: {
        JsonValue result;
        result.storage_.emplace<bool>(yyjson_get_bool(root));
        return result;
    }
    case YYJSON_TYPE_NUM: {
        JsonValue result;
        result.storage_.emplace<double>(js::detail::yyjson_number_to_double(root));
        return result;
    }
    case YYJSON_TYPE_STR:
    case YYJSON_TYPE_ARR:
    case YYJSON_TYPE_OBJ: {
        auto cache = std::make_shared<detail::YyjsonDocCache>(std::move(doc));
        const detail::YyjsonDocCache* raw_cache = cache.get();
        return JsonValue(detail::YyjsonNode{std::move(cache), raw_cache, root});
    }
    default:
        throw std::runtime_error("Unsupported JSON value kind.");
    }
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
        return push_value(
            JsonValue(JsonValue::Storage{val == 0 ? -0.0 : static_cast<double>(val)}));
    }
    bool number_unsigned(number_unsigned_t val) {
        return push_value(JsonValue(JsonValue::Storage{static_cast<double>(val)}));
    }
    bool number_float(number_float_t val, const string_t&) {
        return push_value(JsonValue(JsonValue::Storage{static_cast<double>(val)}));
    }
    bool string(string_t& val) { return push_value(JsonValue(JsonValue::Storage{std::move(val)})); }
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
    // The library's lexer ends its input at a NUL, which JSON has nowhere.
    if (const auto nul = text.find('\0'); nul != std::string_view::npos)
        throw std::runtime_error("JSON parse error: unexpected character at position " +
                                 std::to_string(nul) + ".");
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
