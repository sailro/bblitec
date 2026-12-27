#pragma once

// The generic JSON data bridge: `JSON.stringify` over the plain-data model
// and `JSON.parse` into the one dynamic value a JSON document can hold.
//
// Neither half knows any application. `JSON.stringify` writes through
// `json_write` overloads -- one per plain-data container here, one per
// reached generated struct emitted beside the struct itself -- so the key
// order follows JavaScript's own enumerable properties. Index keys precede
// other keys, which retain insertion order. The
// bytes are observable (they are what a save round-trips and what a debug
// capture shows), which is why nlohmann's `std::map`-backed object is not
// the writer.
//
// `JSON.parse` is nlohmann's parser -- it owns the grammar and throws on a
// syntax error, exactly as the browser's does -- lifted into `JsonValue`,
// which answers the JavaScript questions a document is interrogated with:
// truthiness, a missing property, `Array.isArray`, `typeof`, a strict
// comparison. A missing or wrong-typed field reads as `undefined` rather
// than throwing, so a source-level shape guard decides the same way it does
// in the browser.
//
// Included only by a scene that reaches JSON (`jsonReached`), so the
// plain-data header every scene includes carries no parser for it.

#include <bblite/js_blob.hpp>
#include <bblite/js_data.hpp>
#include <bblite/js_structured_clone.hpp>

#include <algorithm>
#include <cmath>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <limits>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <typeinfo>
#include <vector>

#if __has_include(<nlohmann/json.hpp>)
#ifndef JSON_USE_IMPLICIT_CONVERSIONS
#define JSON_USE_IMPLICIT_CONVERSIONS 0
#endif
#include <nlohmann/json.hpp>
#define BBLITE_HAS_NLOHMANN_JSON 1
#else
#define BBLITE_HAS_NLOHMANN_JSON 0
#endif

#if BBLITE_HAS_YYJSON
#include <unordered_map>
#include <yyjson.h>
#endif

namespace bbl::js {

// ── JSON.stringify ────────────────────────────────────────────────────

/**
 * The document writer. Values are pushed in the order the caller emits
 * them, which is how a generated struct codec reproduces JavaScript's
 * object key order: the declaration order of the record it was lowered
 * from.
 *
 * `indent` is `JSON.stringify`'s third argument: 0 is the compact form,
 * n > 0 the pretty form with n spaces per level.
 */
class JsonWriter {
public:
    JsonWriter() = default;
    explicit JsonWriter(int indent) : indent_(indent > 0 ? indent : 0) {}

    void begin_object() {
        separate();
        text_.push_back('{');
        levels_.push_back(true);
    }

    void end_object() {
        const bool empty = levels_.empty() || levels_.back();
        if (!levels_.empty())
            levels_.pop_back();
        if (!empty)
            newline_indent(levels_.size());
        text_.push_back('}');
    }

    void begin_array() {
        separate();
        text_.push_back('[');
        levels_.push_back(true);
    }

    void end_array() {
        const bool empty = levels_.empty() || levels_.back();
        if (!levels_.empty())
            levels_.pop_back();
        if (!empty)
            newline_indent(levels_.size());
        text_.push_back(']');
    }

    /** Names the next object member; the value write follows. */
    void key(std::string_view name) {
        separate();
        write_string(name);
        text_.push_back(':');
        if (indent_ > 0)
            text_.push_back(' ');
        pending_key_ = true;
    }

    void number(double value) {
        separate();
        // `JSON.stringify` writes a non-finite number as null; every finite
        // one goes through the single formatter every string coercion in
        // this runtime shares, so the digits match the browser's.
        if (!std::isfinite(value)) {
            text_.append("null");
            return;
        }
        NumberTextBuffer buffer{};
        text_.append(format_number(value, buffer));
    }

    void boolean(bool value) {
        separate();
        text_.append(value ? "true" : "false");
    }

    void string(std::string_view value) {
        separate();
        write_string(value);
    }

    void null_value() {
        separate();
        text_.append("null");
    }

    [[nodiscard]] const std::string& text() const { return text_; }
    [[nodiscard]] std::string take() { return std::move(text_); }

private:
    /**
     * Emits the comma and the line break that precede a value. A value
     * that follows its own key is already positioned, so the key consumes
     * the separator instead.
     */
    void separate() {
        if (pending_key_) {
            pending_key_ = false;
            return;
        }
        if (levels_.empty())
            return;
        if (!levels_.back()) {
            text_.push_back(',');
        }
        levels_.back() = false;
        newline_indent(levels_.size());
    }

    /** A line break plus the indent for `levels` open containers. */
    void newline_indent(std::size_t levels) {
        if (indent_ <= 0)
            return;
        text_.push_back('\n');
        text_.append(levels * static_cast<std::size_t>(indent_), ' ');
    }

    void write_string(std::string_view value) {
        text_.push_back('"');
        for (const char raw : value) {
            const auto byte = static_cast<unsigned char>(raw);
            switch (byte) {
            case '"':
                text_.append("\\\"");
                continue;
            case '\\':
                text_.append("\\\\");
                continue;
            case '\b':
                text_.append("\\b");
                continue;
            case '\f':
                text_.append("\\f");
                continue;
            case '\n':
                text_.append("\\n");
                continue;
            case '\r':
                text_.append("\\r");
                continue;
            case '\t':
                text_.append("\\t");
                continue;
            default:
                break;
            }
            if (byte < 0x20u) {
                static constexpr char kHex[] = "0123456789abcdef";
                text_.append("\\u00");
                text_.push_back(kHex[(byte >> 4) & 0xFu]);
                text_.push_back(kHex[byte & 0xFu]);
                continue;
            }
            // Everything at or above 0x20 is written through: JSON.stringify
            // escapes no printable ASCII beyond quote and backslash, and
            // leaves UTF-8 sequences as they are.
            text_.push_back(raw);
        }
        text_.push_back('"');
    }

    std::string text_;
    std::vector<bool> levels_;
    int indent_ = 0;
    bool pending_key_ = false;
};

class JsonValue;

inline void json_write(JsonWriter& writer, double value) { writer.number(value); }

inline void json_write(JsonWriter& writer, bool value) { writer.boolean(value); }

inline void json_write(JsonWriter& writer, Undefined) { writer.null_value(); }

inline void json_write(JsonWriter& writer, Null) { writer.null_value(); }

inline void json_write(JsonWriter& writer, const std::string& value) { writer.string(value); }

inline void json_write(JsonWriter& writer, const JsonValue& value);
template <typename... T>
inline void json_write(JsonWriter& writer, const std::variant<T...>& value);

/** A dictionary's own property names, in property order. */
template <typename Map>
[[nodiscard]] inline bbl::js::Array<std::string> property_names(const Map& map) {
    bbl::js::Array<std::string> names;
    for_each_property_entry(map,
                            [&](const std::string& name, const auto&) { names.push_back(name); });
    return names;
}

/** Whether a number-keyed dictionary owns property `name`. */
template <typename Map>
[[nodiscard]] inline bool has_number_property(const Map& map, const std::string& name) {
    const auto key = number_property_key(name);
    return key.has_value() && map.has(*key);
}

/** Sort references, avoiding repeated linear lookups in parsed object storage. */
template <typename Entries, typename Visitor>
inline void json_for_each_object_entry(const Entries& entries, Visitor&& visitor) {
    using Entry = std::remove_cvref_t<decltype(*entries.begin())>;
    std::vector<const Entry*> ordered;
    ordered.reserve(entries.size());
    for (const auto& entry : entries)
        ordered.push_back(&entry);
    std::stable_sort(ordered.begin(), ordered.end(), [](const Entry* left, const Entry* right) {
        return json_property_key_less(json_object_key(left->first), json_object_key(right->first));
    });
    for (const Entry* entry : ordered)
        visitor(entry->first, entry->second);
}

template <typename T> inline void json_write(JsonWriter& writer, const Array<T>& values) {
    writer.begin_array();
    for (std::size_t index = 0; index < values.size(); ++index) {
        json_write(writer, values[index]);
    }
    writer.end_array();
}

/**
 * An absent optional is the compiler's `undefined`. JavaScript drops an
 * `undefined` object member and writes `null` for an `undefined` array
 * slot, so the omission is decided by the object codec (which tests
 * `has_value()` before naming the key) and this overload serves the array
 * and top-level positions, where `null` is what JavaScript emits.
 */
template <typename T> inline void json_write(JsonWriter& writer, const Nullable<T>& value) {
    if (!value.has_value()) {
        writer.null_value();
        return;
    }
    json_write(writer, *value);
}

template <std::size_t N> inline void json_write(JsonWriter& writer, const Tuple<N>& values) {
    writer.begin_array();
    for (std::size_t index = 0; index < N; ++index) {
        writer.number(values[index]);
    }
    writer.end_array();
}

/**
 * A reference-backed record. An empty handle is the source's `null`, which
 * is what JavaScript writes for it.
 */
template <typename T> inline void json_write(JsonWriter& writer, const Ref<T>& value) {
    if (!value) {
        writer.null_value();
        return;
    }
    json_write(writer, *value);
}

/**
 * A `Map` is the lowering of a JavaScript record/index signature, and its
 * storage is insertion-ordered. Serialization orders its property keys as
 * JavaScript does, without changing the dictionary's storage.
 */
template <typename K, typename V>
inline void json_write(JsonWriter& writer, const Map<K, V>& entries) {
    writer.begin_object();
    json_for_each_object_entry(entries, [&](const K& key, const V& value) {
        if constexpr (std::is_same_v<V, JsonValue>) {
            if (value.is_undefined())
                return;
        }
        writer.key(json_object_key(key));
        json_write(writer, value);
    });
    writer.end_object();
}

/** A typed array is an object of its indices (`{"0":1,"1":2}`), as JavaScript writes it. */
template <typename T> inline void json_write(JsonWriter& writer, const TypedArray<T>& values) {
    writer.begin_object();
    for (std::size_t index = 0; index < values.size(); ++index) {
        writer.key(std::to_string(index));
        writer.number(static_cast<double>(values.load(index)));
    }
    writer.end_object();
}

template <typename... T>
inline void json_write(JsonWriter& writer, const std::variant<T...>& value) {
    std::visit([&](const auto& member) { json_write(writer, member); }, value);
}

template <typename T> [[nodiscard]] inline std::string json_stringify(const T& value) {
    JsonWriter writer;
    json_write(writer, value);
    return writer.take();
}

template <typename T> [[nodiscard]] inline std::string json_stringify(const T& value, int indent) {
    JsonWriter writer(indent);
    json_write(writer, value);
    return writer.take();
}

// ── JSON.parse ────────────────────────────────────────────────────────

/**
 * One node of a parsed document, answering the JavaScript questions a
 * `JSON.parse` result is interrogated with. Reads never throw: a missing
 * property and an out-of-range index are `undefined`, exactly as they are
 * in the browser, so a source-level shape guard reaches the same verdict.
 */
struct JsonNativeObject {
    virtual ~JsonNativeObject() = default;
    [[nodiscard]] virtual JsonValue get(std::string_view key) const = 0;
    [[nodiscard]] virtual bbl::js::Array<std::string> own_keys() const = 0;
    [[nodiscard]] virtual const std::type_info& type() const = 0;
    [[nodiscard]] virtual const void* identity() const = 0;
    [[nodiscard]] virtual bool has_own(std::string_view key) const {
        for (const auto& name : own_keys())
            if (name == key)
                return true;
        return false;
    }
    [[nodiscard]] virtual bool has_property(std::string_view key) const { return has_own(key); }
    [[nodiscard]] virtual std::string to_string() const { return "[object Object]"; }
    /** A boxed function (`JsonNativeBox<Callback<Sig>>`): `typeof` reads "function". */
    [[nodiscard]] virtual bool callable() const { return false; }
    /** A boxed typed array (`JsonTypedArrayBox`): `ArrayBuffer.isView` is true. */
    [[nodiscard]] virtual bool array_buffer_view() const { return false; }
    virtual void set(std::string_view, const JsonValue&) {
        throw std::runtime_error("Dynamic property assignment requires an owned object.");
    }
    virtual void remove(std::string_view) {
        throw std::runtime_error("Dynamic property deletion requires an owned object.");
    }
    /** Defines an own property (a value, or an accessor slot) in place. */
    virtual void define(std::string_view, const JsonValue&) {
        throw std::runtime_error("Dynamic property definition requires an owned object.");
    }
    /** `Object.getPrototypeOf`: a record view's or a dictionary's is `Object.prototype`. */
    [[nodiscard]] virtual Prototype prototype() const {
        throw std::runtime_error(
            "Object.getPrototypeOf: this object's prototype is not represented.");
    }
    virtual void gc_trace(const TraceVisitor& visitor) const = 0;
};

struct JsonNativeArray {
    virtual ~JsonNativeArray() = default;
    [[nodiscard]] virtual std::size_t size() const = 0;
    [[nodiscard]] virtual JsonValue at(std::size_t index) const = 0;
    [[nodiscard]] virtual const void* identity() const = 0;
    virtual void gc_trace(const TraceVisitor& visitor) const = 0;
};

class JsonArrayView;

/** The native objects an array or object of a document, or a dynamic one, was read as, one for each type. */
class NativeTwins {
public:
    template <typename T> [[nodiscard]] const T* get() const noexcept {
        for (const Base* twin = first_.get(); twin; twin = twin->next.get())
            if (twin->tag == &type_tag<T>)
                return &static_cast<const Held<T>*>(twin)->value;
        return nullptr;
    }
    template <typename T> void add(T value) {
        auto twin = std::make_unique<Held<T>>(std::move(value));
        twin->next = std::move(first_);
        first_ = std::move(twin);
    }
    template <typename T> void remove() {
        for (auto* link = &first_; *link; link = &(*link)->next)
            if ((*link)->tag == &type_tag<T>) {
                const auto removed = std::exchange(*link, nullptr);
                *link = std::move(removed->next);
                return;
            }
    }
    void gc_trace(const TraceVisitor& visitor) const {
        for (const Base* twin = first_.get(); twin; twin = twin->next.get())
            twin->trace(visitor);
    }

private:
    // Writable, so /OPT:ICF folds no two types' tags onto one address.
    template <typename T> static inline char type_tag = 0;
    struct Base {
        const void* tag;
        std::unique_ptr<Base> next;
        explicit Base(const void* type) noexcept : tag(type) {}
        virtual ~Base() = default;
        virtual void trace(const TraceVisitor& visitor) const = 0;
    };
    template <typename T> struct Held final : Base {
        T value;
        explicit Held(T held) : Base(&type_tag<T>), value(std::move(held)) {}
        void trace(const TraceVisitor& visitor) const override { visitor(value); }
    };
    std::unique_ptr<Base> first_;
};

/** The native array or tuple a document's array was read as, which holds its elements from then on. */
template <typename Member> struct ArrayMirror {
    virtual ~ArrayMirror() = default;
    [[nodiscard]] virtual std::size_t size() const = 0;
    /** The element at `index`, given the one the document last held there. */
    virtual void read(std::size_t index, Member& element) const = 0;
    /** Stores the element at `index`, which it has. */
    virtual void write(std::size_t index, const Member& element) = 0;
    virtual void gc_trace(const TraceVisitor& visitor) const = 0;
};

/** The members of an array or object native ones are read from: a copy is of its members alone. */
template <typename Member> struct TwinnedMembers : std::vector<Member> {
    using std::vector<Member>::vector;
    NativeTwins twins;
    /** An array's: what reads and refuses a use of it (`js::Array`). */
    std::unique_ptr<ArrayMirror<Member>> mirror;
    void refresh_size() {
        if (const auto count = mirror->size(); count != this->size())
            this->resize(count);
    }
    void refresh(std::size_t index) {
        refresh_size();
        if (index < this->size())
            mirror->read(index, (*this)[index]);
    }
    void refresh() {
        refresh_size();
        for (std::size_t index = 0; index < this->size(); ++index)
            mirror->read(index, (*this)[index]);
    }
    TwinnedMembers() = default;
    TwinnedMembers(std::vector<Member> members) : std::vector<Member>(std::move(members)) {}
    TwinnedMembers(const TwinnedMembers& other) : std::vector<Member>(other) {}
    TwinnedMembers(TwinnedMembers&& other) noexcept = default;
    TwinnedMembers& operator=(const TwinnedMembers& other) {
        std::vector<Member>::operator=(other);
        return *this;
    }
    TwinnedMembers& operator=(TwinnedMembers&& other) noexcept = default;
    ~TwinnedMembers() = default;
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(static_cast<const std::vector<Member>&>(*this));
        twins.gc_trace(visitor);
        if (mirror)
            mirror->gc_trace(visitor);
    }
};
template <> struct ArrayStorage<JsonValue> {
    using type = TwinnedMembers<JsonValue>;
};

class JsonValue {
public:
    enum class Kind : std::uint8_t {
        undefined,
        null,
        boolean,
        number,
        string,
        array,
        object,
    };

    using Array = TwinnedMembers<JsonValue>;
    using Entry = std::pair<std::string, JsonValue>;
    using Object = TwinnedMembers<Entry>;

    JsonValue() = default;

    [[nodiscard]] static JsonValue null_value() {
        JsonValue value;
        value.kind_ = Kind::null;
        return value;
    }

    [[nodiscard]] static JsonValue from_boolean(bool boolean) {
        JsonValue value;
        value.kind_ = Kind::boolean;
        value.boolean_ = boolean;
        return value;
    }

    [[nodiscard]] static JsonValue from_number(double number) {
        JsonValue value;
        value.kind_ = Kind::number;
        value.number_ = number;
        return value;
    }

    [[nodiscard]] static JsonValue from_string(std::string text) {
        JsonValue value;
        value.kind_ = Kind::string;
        value.string_ = std::move(text);
        return value;
    }

    [[nodiscard]] static JsonValue from_array(Array elements) {
        JsonValue value;
        value.kind_ = Kind::array;
        value.array_ = make_gc_shared<Array>(std::move(elements));
        return value;
    }

    [[nodiscard]] static JsonValue from_object(Object entries) {
        JsonValue value;
        value.kind_ = Kind::object;
        value.object_ = make_gc_shared<Object>(std::move(entries));
        return value;
    }

    template <typename T> [[nodiscard]] static JsonValue from_native(T value);

    template <typename Getter>
    [[nodiscard]] static JsonValue from_record_view(Getter getter,
                                                    bbl::js::Array<std::string> keys);

    template <typename Getter>
    [[nodiscard]] static JsonValue from_tuple_view(Getter getter, std::size_t length);

    template <typename Getter>
    [[nodiscard]] static JsonValue from_module_namespace(ModuleNamespace module, Getter getter,
                                                         bbl::js::Array<std::string> keys);

    /**
     * Defines an enumerable accessor property on an owned object: a new key
     * is appended, an existing one keeps its place. A non-configurable
     * property refuses a definition that changes it (`Accessor::define`).
     */
    void define_accessor(std::string_view key, Callback<JsonValue()> getter,
                         Callback<void(JsonValue)> setter, bool configurable) const;

    /**
     * Defines an enumerable data property on an owned object, as
     * `define_accessor` does an accessor. A read-only one throws on
     * assignment; a non-configurable one on deletion.
     */
    void define_value(std::string_view key, JsonValue value, bool writable = true,
                      bool configurable = true) const;

    /** A property's value: a slot's getter result or data, else the stored value. */
    [[nodiscard]] JsonValue property_value() const;
    /** A write through a property slot, true when this value is one. */
    bool set_slot(const JsonValue& value) const;
    /** Throws for a non-configurable property slot. */
    void check_slot_removal(std::string_view key) const;
    /**
     * Applies a definition (`replacement`, a value or a property slot) to
     * this non-configurable property slot, true when it did: false leaves a
     * plain value or a configurable slot for the caller to replace.
     */
    bool redefine_slot(const JsonValue& replacement) const;
    [[nodiscard]] bool nonconfigurable_slot() const;
    /** Whether this value is a property slot, read through `property_value`. */
    [[nodiscard]] bool is_property_slot() const;

    /** An own object's definition of `key`, in the place of one it replaces. */
    void define_entry(std::string_view key, JsonValue value) const;
    /** A property slot holding `replacement` with these attributes. */
    [[nodiscard]] static JsonValue property_slot(Accessor<JsonValue> replacement, bool configurable,
                                                 bool writable);

    [[nodiscard]] static JsonValue from_proxy_view(JsonValue target,
                                                   Callback<JsonValue(std::string)> read,
                                                   Callback<bool(std::string, JsonValue)> write,
                                                   Callback<bool(std::string)> erase);

    [[nodiscard]] static JsonValue from_array_reference(const bbl::js::Array<JsonValue>& elements) {
        JsonValue value;
        value.kind_ = Kind::array;
        value.array_ = elements.retained_storage();
        return value;
    }

    template <typename Sequence> [[nodiscard]] static JsonValue from_sequence(Sequence elements);

    [[nodiscard]] bbl::js::Array<JsonValue> array_value() const {
        if (!is_array())
            throw std::runtime_error("Value is not an array.");
        if (!array_)
            throw std::runtime_error(
                "Typed array storage cannot be reinterpreted as dynamic mutable storage.");
        return bbl::js::Array<JsonValue>(array_);
    }

    template <typename T> [[nodiscard]] bool instance_of() const {
        return native_ && native_->type() == typeid(T);
    }

    /** The class instance this value holds, asserted to be one. */
    template <typename T> [[nodiscard]] const T& asserted_instance() const;

    void gc_trace(const TraceVisitor& visitor) const {
        visitor(array_);
        visitor(object_);
        visitor(native_);
        visitor(native_array_);
    }

    [[nodiscard]] bool strict_equals(const JsonValue& other) const {
        if (kind_ != other.kind_)
            return false;
        switch (kind_) {
        case Kind::undefined:
        case Kind::null:
            return true;
        case Kind::boolean:
            return boolean_ == other.boolean_;
        case Kind::number:
            return number_ == other.number_;
        case Kind::string:
            return string_ == other.string_;
        case Kind::array:
            return array_identity() == other.array_identity();
        case Kind::object:
            if (native_ || other.native_)
                return native_ && other.native_ && native_->identity() == other.native_->identity();
            return object_ == other.object_;
        }
        return false;
    }

    [[nodiscard]] friend bool operator==(const JsonValue& left, const JsonValue& right) {
        return left.strict_equals(right);
    }

    /** The native object this value boxes; null for a document or a primitive. */
    [[nodiscard]] const void* native_identity() const {
        return kind_ == Kind::object && native_ ? native_->identity() : nullptr;
    }

    /** SameValueZero, the key equality of Map and Set: NaN is one key. */
    [[nodiscard]] bool same_value_zero(const JsonValue& other) const {
        return strict_equals(other) || (kind_ == Kind::number && other.kind_ == Kind::number &&
                                        std::isnan(number_) && std::isnan(other.number_));
    }

    /** The hash a Map or Set files this key under, consistent with `same_value_zero`. */
    [[nodiscard]] std::size_t key_hash() const noexcept {
        switch (kind_) {
        case Kind::undefined:
            return 1;
        case Kind::null:
            return 2;
        case Kind::boolean:
            return boolean_ ? 4 : 3;
        case Kind::number:
            return detail::number_key_hash(number_);
        case Kind::string:
            return static_cast<std::size_t>(hash_bytes(string_.data(), string_.size()));
        case Kind::array:
        case Kind::object:
            return reinterpret_cast<std::uintptr_t>(reference_identity());
        }
        return 0;
    }

    /** The array or object this value refers to, which every reference to it shares; null for a primitive. */
    [[nodiscard]] const void* reference_identity() const {
        if (kind_ == Kind::array)
            return array_identity();
        if (kind_ == Kind::object)
            return native_ ? native_->identity() : static_cast<const void*>(object_.get());
        return nullptr;
    }

    /** The key Map.prototype.set and Set.prototype.add store: -0 becomes +0. */
    [[nodiscard]] JsonValue stored_key() const {
        return kind_ == Kind::number && number_ == 0.0 ? from_number(0.0) : *this;
    }

    /**
     * The parsed object or array this value holds, as the identity a weak
     * collection keys it by; null for a primitive. A native view has no
     * stable owner to key.
     */
    [[nodiscard]] std::shared_ptr<const void> shared_identity() const {
        if (native_ || native_array_)
            throw std::runtime_error("A native JSON view has no weak identity.");
        if (kind_ == Kind::array)
            return array_;
        if (kind_ == Kind::object)
            return object_;
        return {};
    }

    /** Whether an owned object's property `key` is a slot (`property_value`). */
    [[nodiscard]] bool own_accessor(std::string_view key) const {
        return object_ && std::any_of(object_->begin(), object_->end(), [&](const Entry& entry) {
                   return entry.first == key && entry.second.is_property_slot();
               });
    }

    /** An owned array's elements; null for another value. */
    [[nodiscard]] Array* own_elements() const noexcept { return array_.get(); }

    /** What this array or object was read as natively; null for a value no document holds. */
    [[nodiscard]] NativeTwins* twins() const noexcept {
        return array_ ? &array_->twins : object_ ? &object_->twins : nullptr;
    }

    [[nodiscard]] Kind kind() const { return kind_; }
    [[nodiscard]] bool is_undefined() const { return kind_ == Kind::undefined; }
    [[nodiscard]] bool is_null() const { return kind_ == Kind::null; }
    [[nodiscard]] bool is_boolean() const { return kind_ == Kind::boolean; }
    [[nodiscard]] bool is_number() const { return kind_ == Kind::number; }
    [[nodiscard]] bool is_string() const { return kind_ == Kind::string; }
    [[nodiscard]] bool is_array() const { return kind_ == Kind::array; }
    /** `ArrayBuffer.isView`: a typed array the document holds as itself. */
    [[nodiscard]] bool is_array_buffer_view() const {
        return native_ && native_->array_buffer_view();
    }
    [[nodiscard]] bool is_object() const { return kind_ == Kind::object; }
    [[nodiscard]] bool is_callable() const { return native_ && native_->callable(); }

    /** `typeof value` -- the operator, spelled the way JavaScript spells it. */
    [[nodiscard]] std::string type_of() const {
        switch (kind_) {
        case Kind::undefined:
            return "undefined";
        case Kind::boolean:
            return "boolean";
        case Kind::number:
            return "number";
        case Kind::string:
            return "string";
        case Kind::object:
            if (is_callable())
                return "function";
            break;
        case Kind::null:
        case Kind::array:
            break;
        }
        return "object";
    }

    [[nodiscard]] bool truthy() const {
        switch (kind_) {
        case Kind::undefined:
        case Kind::null:
            return false;
        case Kind::boolean:
            return boolean_;
        case Kind::number:
            return number_ != 0.0 && !std::isnan(number_);
        case Kind::string:
            return !string_.empty();
        case Kind::array:
        case Kind::object:
            break;
        }
        return true;
    }

    /** `value.length` for an array; `undefined` elsewhere reads as NaN. */
    [[nodiscard]] double length() const {
        if (kind_ != Kind::array) {
            return std::numeric_limits<double>::quiet_NaN();
        }
        return static_cast<double>(array_size());
    }

    [[nodiscard]] JsonValue at(double index) const {
        if (is_object() || is_string())
            return get(bbl::js::number_to_string(index));
        if (kind_ != Kind::array || !(index >= 0.0) || index >= static_cast<double>(array_size()))
            return {};
        const auto slot = static_cast<std::size_t>(index);
        if (static_cast<double>(slot) != index)
            return {};
        return native_array_ ? native_array_->at(slot) : bbl::js::Array<JsonValue>(array_)[slot];
    }

    [[nodiscard]] JsonValue get(std::string_view key) const {
        if (is_array() || is_string()) {
            if (key == "length")
                return from_number(
                    is_array() ? length() : static_cast<double>(string_code_units(string_).size()));
            const auto index = json_property_index(key);
            if (!index)
                return {};
            if (is_array())
                return at(static_cast<double>(*index));
            const auto units = string_code_units(string_);
            return *index < units.size()
                       ? from_string(string_char_at(string_, static_cast<double>(*index)))
                       : JsonValue{};
        }
        if (kind_ != Kind::object)
            return {};
        if (native_)
            return native_->get(key);
        for (const Entry& entry : *object_) {
            if (entry.first == key)
                return entry.second.property_value();
        }
        return {};
    }

    /**
     * `Object.getPrototypeOf(value)`: its kind's prototype, in a program that gives no object
     * another one. Null and undefined throw the TypeError `ToObject` throws.
     */
    [[nodiscard]] Prototype prototype() const {
        switch (kind_) {
        case Kind::undefined:
        case Kind::null:
            throw_nullish_access("Cannot convert undefined or null to object");
        case Kind::boolean:
            return Prototype::boolean;
        case Kind::number:
            return Prototype::number;
        case Kind::string:
            return Prototype::string;
        case Kind::array:
            return Prototype::array;
        case Kind::object:
            break;
        }
        return native_ ? native_->prototype() : Prototype::object;
    }

    /** JavaScript member reads reject nullish receivers; dictionary lookups use get/at. */
    [[nodiscard]] JsonValue read_property(std::string_view key) const {
        if (is_null() || is_undefined())
            throw_nullish_access();
        return get(key);
    }

    [[nodiscard]] JsonValue read_index(double index) const {
        if (is_null() || is_undefined())
            throw_nullish_access();
        return at(index);
    }

    template <typename Visitor> void for_each_entry(Visitor&& visitor) const {
        if (native_) {
            for (const auto& key : own_keys())
                visitor(key, native_->get(key));
        } else if (kind_ == Kind::object) {
            json_for_each_object_entry(*object_, [&](const auto& key, const JsonValue& value) {
                if (value.is_property_slot())
                    visitor(key, value.property_value());
                else
                    visitor(key, value);
            });
        }
    }

    void set(std::string_view key, JsonValue value) const {
        if (is_array()) {
            const auto index = json_property_index(key);
            if (array_ && array_->mirror)
                array_->refresh_size();
            if (!array_ || !index || *index > array_->size() ||
                (array_->mirror && *index == array_->size()))
                throw std::runtime_error(
                    "Dynamic array assignment requires an owned dense array index.");
            if (array_->mirror)
                array_->mirror->write(*index, value);
            else if (*index == array_->size())
                array_->push_back(std::move(value));
            else
                (*array_)[*index] = std::move(value);
            return;
        }
        if (kind_ != Kind::object)
            throw std::runtime_error("Dynamic property assignment requires an owned object.");
        if (native_) {
            native_->set(key, value);
            return;
        }
        for (Entry& entry : *object_) {
            if (entry.first != key)
                continue;
            if (!entry.second.set_slot(value))
                entry.second = std::move(value);
            return;
        }
        object_->emplace_back(std::string(key), std::move(value));
    }

    /** Deletes an owned object's own property. */
    void remove(std::string_view key) const {
        if (kind_ != Kind::object)
            throw std::runtime_error("Dynamic property deletion requires an owned object.");
        if (native_) {
            native_->remove(key);
            return;
        }
        const auto found = std::find_if(object_->begin(), object_->end(),
                                        [&](const Entry& entry) { return entry.first == key; });
        if (found == object_->end())
            return;
        found->second.check_slot_removal(key);
        object_->erase(found);
    }

    /** Object.assign keeps the target identity; arguments are already evaluated. */
    void assign(std::initializer_list<JsonValue> sources) const {
        if (kind_ != Kind::object)
            throw std::runtime_error("Object.assign requires an owned dynamic object target.");
        const auto copy_entry = [this](std::string_view key, const JsonValue& value) {
            if (key == "__proto__" && !has_own(key))
                throw std::runtime_error("Object.assign prototype mutation is not represented.");
            set(key, value);
        };
        for (const auto& source : sources) {
            if (source.is_null() || source.is_undefined())
                continue;
            if (source.kind_ == Kind::object && !source.native_)
                json_for_each_object_entry(*source.object_,
                                           [&](const auto& key, const JsonValue& value) {
                                               if (value.is_property_slot())
                                                   copy_entry(key, value.property_value());
                                               else
                                                   copy_entry(key, value);
                                           });
            else
                for (const auto& key : source.own_keys())
                    if (source.has_own(key))
                        copy_entry(key, source.get(key));
        }
    }

    /** Object rest is a shallow copy; its nested objects keep their identity. */
    [[nodiscard]] JsonValue object_rest(std::initializer_list<std::string_view> excluded) const {
        Object entries;
        const auto included = [&](std::string_view key) {
            return std::find(excluded.begin(), excluded.end(), key) == excluded.end();
        };
        if (kind_ == Kind::object && !native_) {
            entries.reserve(object_->size());
            json_for_each_object_entry(*object_, [&](const auto& key, const auto& stored) {
                if (included(key))
                    entries.emplace_back(key, stored.property_value());
            });
        } else {
            for (const auto& key : own_keys())
                if (included(key) && has_own(key))
                    entries.emplace_back(key, get(key));
        }
        return from_object(std::move(entries));
    }

    [[nodiscard]] JsonArrayView elements() const;

    /** Own enumerable properties: index keys precede other keys in insertion order. */
    [[nodiscard]] bbl::js::Array<std::string> own_keys() const {
        if (is_null() || is_undefined())
            throw std::runtime_error("Cannot enumerate null or undefined.");
        bbl::js::Array<std::string> result;
        if (is_array() || is_string()) {
            const auto count = is_array() ? array_size() : string_code_units(string_).size();
            for (std::size_t index = 0; index < count; ++index)
                result.push_back(std::to_string(index));
        } else if (is_object()) {
            if (native_)
                result = native_->own_keys();
            else
                for (const auto& entry : *object_)
                    result.push_back(entry.first);
            std::stable_sort(result.begin(), result.end(), json_property_key_less);
        }
        return result;
    }

    /** The keys `for...in` walks: none for null or undefined, which it skips. */
    [[nodiscard]] bbl::js::Array<std::string> for_in_keys() const {
        return is_null() || is_undefined() ? bbl::js::Array<std::string>{} : own_keys();
    }

    [[nodiscard]] bbl::js::Array<JsonValue> own_values() const {
        bbl::js::Array<JsonValue> result;
        if (is_object()) {
            for_each_entry([&](const auto&, const JsonValue& value) { result.push_back(value); });
        } else {
            for (const auto& key : own_keys())
                result.push_back(get(key));
        }
        return result;
    }

    [[nodiscard]] bool has_own(std::string_view key) const {
        if (is_null() || is_undefined())
            throw std::runtime_error("Cannot inspect null or undefined.");
        if (is_object()) {
            if (native_) {
                return native_->has_own(key);
            }
            for (const auto& entry : *object_)
                if (entry.first == key)
                    return true;
        } else if (is_array() || is_string()) {
            if (key == "length")
                return true;
            const auto index = json_property_index(key);
            return index &&
                   *index < (is_array() ? array_size() : string_code_units(string_).size());
        }
        return false;
    }

    [[nodiscard]] bool has_property(std::string_view key) const {
        if (!is_object() && !is_array())
            throw std::runtime_error("The right side of in must be an object.");
        if (native_ ? native_->has_property(key) : has_own(key))
            return true;
        if (object_prototype_has_property(key))
            return true;
        if (is_array()) {
            for (const auto name :
                 {"at",       "concat",        "copyWithin",  "fill",     "find",      "findIndex",
                  "findLast", "findLastIndex", "lastIndexOf", "pop",      "push",      "reverse",
                  "shift",    "unshift",       "slice",       "sort",     "splice",    "includes",
                  "indexOf",  "join",          "keys",        "entries",  "values",    "forEach",
                  "filter",   "flat",          "flatMap",     "map",      "every",     "some",
                  "reduce",   "reduceRight",   "toReversed",  "toSorted", "toSpliced", "with"})
                if (key == name)
                    return true;
        }
        return false;
    }

    /** `Number(value)`, over the kinds a JSON document can hold. */
    [[nodiscard]] double to_number() const {
        switch (kind_) {
        case Kind::undefined:
            return std::numeric_limits<double>::quiet_NaN();
        case Kind::null:
            return 0.0;
        case Kind::boolean:
            return boolean_ ? 1.0 : 0.0;
        case Kind::number:
            return number_;
        case Kind::string:
            return number_from_string(string_);
        case Kind::array:
            // ToPrimitive joins with commas, then ToNumber reads that
            // string -- so [] is 0 and [3] is 3, as in the browser.
            return number_from_string(to_string());
        case Kind::object:
            break;
        }
        return std::numeric_limits<double>::quiet_NaN();
    }

    /** `String(value)`, over the kinds a JSON document can hold. */
    [[nodiscard]] std::string to_string() const {
        switch (kind_) {
        case Kind::undefined:
            return "undefined";
        case Kind::null:
            return "null";
        case Kind::boolean:
            return boolean_ ? "true" : "false";
        case Kind::number:
            return number_to_string(number_);
        case Kind::string:
            return string_;
        case Kind::array: {
            std::string joined;
            const auto count = array_size();
            for (std::size_t index = 0; index < count; ++index) {
                if (index != 0)
                    joined.push_back(',');
                const JsonValue element = at(static_cast<double>(index));
                // Array#join spells null and undefined as empty.
                if (element.is_null() || element.is_undefined())
                    continue;
                joined.append(element.to_string());
            }
            return joined;
        }
        case Kind::object:
            break;
        }
        return native_ ? native_->to_string() : "[object Object]";
    }

    [[nodiscard]] const std::string& string_value() const {
        if (kind_ != Kind::string) {
            throw std::runtime_error("JSON value is not a string.");
        }
        return string_;
    }

    [[nodiscard]] bool strict_equals(double other) const {
        return kind_ == Kind::number && number_ == other;
    }

    [[nodiscard]] bool strict_equals(std::string_view other) const {
        return kind_ == Kind::string && string_ == other;
    }
    [[nodiscard]] bool strict_equals(const char* other) const {
        return strict_equals(std::string_view(other));
    }

    [[nodiscard]] bool strict_equals(bool other) const {
        return kind_ == Kind::boolean && boolean_ == other;
    }

    /** `Array#every` over an array; anything else has no elements to test. */
    template <typename Predicate> [[nodiscard]] bool every(Predicate predicate) const {
        if (kind_ != Kind::array)
            return true;
        const auto count = array_size();
        for (std::size_t index = 0; index < count; ++index) {
            const JsonValue element = at(static_cast<double>(index));
            if (!predicate(element))
                return false;
        }
        return true;
    }

    /** `Array#some` over an array. */
    template <typename Predicate> [[nodiscard]] bool some(Predicate predicate) const {
        return !every(
            [&](const JsonValue& element) { return !static_cast<bool>(predicate(element)); });
    }

private:
    friend class JsonValueParser;
    template <typename Key> static void set_entry(Object& entries, Key&& key, JsonValue value) {
        for (Entry& entry : entries) {
            if (entry.first == key) {
                entry.second = std::move(value);
                return;
            }
        }
        entries.emplace_back(std::forward<Key>(key), std::move(value));
    }
    [[nodiscard]] std::size_t array_size() const {
        return native_array_ ? native_array_->size() : bbl::js::Array<JsonValue>(array_).size();
    }
    [[nodiscard]] const void* array_identity() const {
        return native_array_ ? native_array_->identity() : array_.get();
    }
    Kind kind_ = Kind::undefined;
    bool boolean_ = false;
    double number_ = 0.0;
    std::string string_;
    std::shared_ptr<Array> array_;
    std::shared_ptr<Object> object_;
    std::shared_ptr<JsonNativeObject> native_;
    std::shared_ptr<JsonNativeArray> native_array_;
};

/** An observing range retains its owner and reads each slot when visited. */
class JsonArrayView {
    JsonValue value_;

public:
    /** The elements' type, which the array searches (`includes`, `indexOf`) compare. */
    using value_type = JsonValue;
    explicit JsonArrayView(JsonValue value) : value_(std::move(value)) {}
    [[nodiscard]] std::size_t size() const {
        return value_.is_array() ? static_cast<std::size_t>(value_.length()) : 0;
    }
    [[nodiscard]] bool empty() const { return size() == 0; }
    [[nodiscard]] JsonValue operator[](std::size_t index) const {
        return value_.at(static_cast<double>(index));
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(value_); }
    struct Sentinel {};
    struct Iterator {
        const JsonArrayView* owner;
        std::size_t index;
        [[nodiscard]] JsonValue operator*() const { return (*owner)[index]; }
        Iterator& operator++() {
            ++index;
            return *this;
        }
        [[nodiscard]] bool operator!=(Sentinel) const { return index < owner->size(); }
    };
    [[nodiscard]] Iterator begin() const { return {this, 0}; }
    [[nodiscard]] Sentinel end() const { return {}; }
};

inline JsonArrayView JsonValue::elements() const { return JsonArrayView(*this); }

/** A dynamic array slice owns its slots and retains nested value identities. */
[[nodiscard]] inline Array<JsonValue> array_slice(const JsonArrayView& values, double begin_value,
                                                  double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    Array<JsonValue> result;
    result.reserve(end - begin);
    for (auto index = begin; index < end; ++index)
        result.push_back(values[index]);
    return result;
}

/** Object spread copies own enumerable properties while retaining nested values. */
inline void json_spread_into(Map<std::string, JsonValue>& target, const JsonValue& source) {
    if (source.is_null() || source.is_undefined())
        return;
    if (source.is_object()) {
        source.for_each_entry(
            [&](const std::string& key, const JsonValue& value) { target.set(key, value); });
    } else {
        for (const auto& key : source.own_keys())
            target.set(key, source.get(key));
    }
}

inline void json_flatten_into(bbl::js::Array<JsonValue>& output, const JsonValue& value,
                              double depth) {
    if (depth > 0 && value.is_array()) {
        const auto values = value.elements();
        const auto length = values.size();
        for (std::size_t index = 0; index < length; ++index) {
            json_flatten_into(output, values[index], depth - 1);
        }
    } else
        output.push_back(value);
}

[[nodiscard]] inline JsonValue json_value(const JsonValue& value) { return value; }
/** A source catch retains the thrown value independently of property reflection. */
[[nodiscard]] inline JsonValue caught_value(const std::exception_ptr& exception) {
    try {
        std::rethrow_exception(exception);
    } catch (const ThrownString& value) {
        return JsonValue::from_string(value.value);
    } catch (const UnrepresentedThrownValue& value) {
        refuse_thrown_value_read(value);
    } catch (const std::exception&) {
        return JsonValue::from_native(Error(exception));
    }
}

/** Dynamic throws admit the same Error and string payloads as typed throws. */
[[nodiscard]] inline std::exception_ptr thrown_exception(const JsonValue& value) {
    if (value.is_string())
        return std::make_exception_ptr(ThrownString(value.string_value()));
    return value.asserted_instance<Error>();
}

/** Error narrowing retains the owner; other dynamic values have no Error record. */
[[nodiscard]] inline Error json_error(const JsonValue& value) {
    return value.instance_of<Error>() ? value.asserted_instance<Error>() : Error{};
}

[[nodiscard]] inline JsonValue json_value(const Error& value) {
    // An authored error's view reads the own properties its owner represents.
    if (value.object())
        return JsonValue::from_native(value);
    try {
        std::rethrow_exception(value);
    } catch (const ThrownString& value) {
        return JsonValue::from_string(value.value);
    } catch (const AggregateError&) {
        throw std::runtime_error(
            "AggregateError reflection requires represented property descriptors.");
    } catch (const UnrepresentedThrownValue& value) {
        refuse_thrown_value_read(value);
    } catch (const std::exception&) {
        // Any other builtin Error serializes through its native view.
        return JsonValue::from_native(value);
    }
}
[[nodiscard]] inline JsonValue json_value(Undefined) { return {}; }

[[nodiscard]] inline JsonValue json_value(Null) { return JsonValue::null_value(); }
[[nodiscard]] inline JsonValue json_value(double value) { return JsonValue::from_number(value); }
[[nodiscard]] inline JsonValue json_value(bool value) { return JsonValue::from_boolean(value); }
[[nodiscard]] inline JsonValue json_value(const std::string& value) {
    return JsonValue::from_string(value);
}
[[nodiscard]] inline JsonValue json_value(const char* value) {
    return JsonValue::from_string(value);
}
[[nodiscard]] inline JsonValue json_value(const bbl::js::Array<JsonValue>& value) {
    return JsonValue::from_array_reference(value);
}
template <typename T> [[nodiscard]] JsonValue json_value(const bbl::js::Array<T>& value) {
    return JsonValue::from_sequence(value);
}
template <std::size_t N> [[nodiscard]] JsonValue json_value(const Tuple<N>& value) {
    return JsonValue::from_sequence(value);
}
/** A typed array is held as itself (`JsonTypedArrayBox`), an element of an array too. */
template <typename T> [[nodiscard]] JsonValue json_value(const TypedArray<T>& value) {
    return JsonValue::from_native(value);
}
[[nodiscard]] inline JsonValue json_value(const U8Array& value);
template <typename T> [[nodiscard]] JsonValue json_value(const std::optional<T>& value);
template <typename T> [[nodiscard]] JsonValue json_value(const Nullable<T>& value);
template <typename T> [[nodiscard]] JsonValue json_value(const Map<std::string, T>& value);
template <typename... T> [[nodiscard]] JsonValue json_value(const std::variant<T...>& value);
template <typename T> [[nodiscard]] JsonValue json_value(const Ref<T>& value) {
    return value ? JsonValue::from_native(value) : JsonValue::null_value();
}

template <typename T> JsonValue viewed_document(const ViewedObject& viewed) {
    return json_value(viewed.object<T>());
}

inline JsonValue ViewedObject::document() const {
    if (!document_)
        throw std::logic_error(
            "A view enumerates as an instance whose class has no document view.");
    return document_(*this);
}

/** `value === object` for a record stored by reference: whether `value` boxes that very record. */
template <typename T>
[[nodiscard]] bool json_holds_object(const JsonValue& value, const Ref<T>& object) {
    return object && value.native_identity() == static_cast<const void*>(object.get());
}

/** A boxed record's field holding a native handle, which no document view reflects. */
[[noreturn]] inline void refuse_native_handle_field(std::string_view key) {
    throw std::runtime_error("Dynamic object field '" + std::string(key) +
                             "' holds a native handle, which no document view reflects.");
}

/**
 * A boxed record's field that may hold a native handle: absent it reads
 * undefined and empty it reads null, as a document reflects them; a held
 * handle refuses (`refuse_native_handle_field`).
 */
template <typename T>
[[nodiscard]] JsonValue native_handle_field_json(std::string_view key, const T& field) {
    if constexpr (detail::is_tagged_v<T>) {
        if (!field.defined())
            return JsonValue{};
        return native_handle_field_json(key, field.value());
    } else if constexpr (IsNullable<T>::value) {
        if (!field.has_value())
            return JsonValue::null_value();
        return native_handle_field_json(key, *field);
    } else {
        refuse_native_handle_field(key);
    }
}

template <typename T> [[nodiscard]] JsonValue json_value(const std::optional<T>& value) {
    return value ? json_value(*value) : JsonValue{};
}
template <typename T> [[nodiscard]] JsonValue json_value(const Nullable<T>& value) {
    return value ? json_value(*value) : JsonValue{};
}
/** The caller's checked source type proves this optional carries null alone. */
template <typename T> [[nodiscard]] JsonValue json_value_or_null(const Nullable<T>& value) {
    return value ? json_value(*value) : JsonValue::null_value();
}
template <typename T> [[nodiscard]] JsonValue json_value(const Map<std::string, T>& value) {
    return JsonValue::from_native(value);
}
template <typename... T> [[nodiscard]] JsonValue json_value(const std::variant<T...>& value) {
    return std::visit([](const auto& member) { return json_value(member); }, value);
}

template <typename Sequence> struct JsonTypedArray final : JsonNativeArray {
    Sequence value;
    explicit JsonTypedArray(Sequence source) : value(std::move(source)) {}
    std::size_t size() const override { return value.size(); }
    JsonValue at(std::size_t index) const override { return json_value(value[index]); }
    const void* identity() const override { return value.identity(); }
    void gc_trace(const TraceVisitor& visitor) const override { visitor(value); }
};

template <typename Sequence> JsonValue JsonValue::from_sequence(Sequence elements) {
    JsonValue value;
    value.kind_ = Kind::array;
    value.native_array_ = make_gc_shared<JsonTypedArray<Sequence>>(std::move(elements));
    return value;
}

template <typename Getter> struct JsonTupleView final : JsonNativeArray {
    mutable Getter getter;
    std::size_t length;
    JsonTupleView(Getter read, std::size_t count) : getter(std::move(read)), length(count) {}
    std::size_t size() const override { return length; }
    JsonValue at(std::size_t index) const override { return getter(index); }
    const void* identity() const override { return this; }
    void gc_trace(const TraceVisitor& visitor) const override { visitor(getter); }
};

template <typename Getter> JsonValue JsonValue::from_tuple_view(Getter getter, std::size_t length) {
    JsonValue value;
    value.kind_ = Kind::array;
    value.native_array_ = make_gc_shared<JsonTupleView<Getter>>(std::move(getter), length);
    return value;
}

template <typename T>
[[nodiscard]] JsonValue json_value_property(const Map<std::string, T>& value,
                                            std::string_view key) {
    const std::string name(key);
    return value.has(name) ? json_value(value.at(name)) : JsonValue{};
}
/** Blob and File attributes are inherited, not own keys. */
[[nodiscard]] inline JsonValue json_value_property(const Blob& blob, std::string_view key) {
    if (key == "size")
        return JsonValue::from_number(static_cast<double>(blob.size()));
    if (key == "type")
        return JsonValue::from_string(blob.type());
    if (key == "name" && blob.name())
        return JsonValue::from_string(*blob.name());
    return {};
}
[[nodiscard]] inline bbl::js::Array<std::string> json_value_keys(const Blob&) { return {}; }

template <typename T>
[[nodiscard]] bbl::js::Array<std::string> json_value_keys(const Map<std::string, T>& value) {
    return map_keys(value);
}

/** Whether `T` is a string-keyed dictionary. */
template <typename T> inline constexpr bool is_dictionary_v = false;
template <typename T> inline constexpr bool is_dictionary_v<Map<std::string, T>> = true;
template <typename T> inline constexpr bool is_dictionary_v<Dictionary<std::string, T>> = true;

template <typename T> struct JsonNativeBox final : JsonNativeObject {
    T value;
    explicit JsonNativeBox(T source) : value(std::move(source)) {}
    JsonValue get(std::string_view key) const override {
        if constexpr (std::is_same_v<T, Map<std::string, JsonValue>>) {
            const std::string name(key);
            return value.has(name) ? value.at(name).property_value() : JsonValue{};
        } else
            return json_value_property(value, key);
    }
    bbl::js::Array<std::string> own_keys() const override { return json_value_keys(value); }
    const std::type_info& type() const override { return typeid(T); }
    const void* identity() const override {
        if constexpr (requires { value.identity(); })
            return value.identity();
        else
            return value.get();
    }
    void set(std::string_view key, const JsonValue& member) override {
        if constexpr (std::is_same_v<T, Map<std::string, JsonValue>>) {
            const std::string name(key);
            if (!value.has(name) || !value.at(name).set_slot(member))
                value.set(name, member);
        } else
            JsonNativeObject::set(key, member);
    }
    void remove(std::string_view key) override {
        if constexpr (std::is_same_v<T, Map<std::string, JsonValue>>) {
            const std::string name(key);
            if (value.has(name))
                value.at(name).check_slot_removal(key);
            static_cast<void>(value.erase(name));
        } else
            JsonNativeObject::remove(key);
    }
    void define(std::string_view key, const JsonValue& member) override {
        if constexpr (std::is_same_v<T, Map<std::string, JsonValue>>) {
            const std::string name(key);
            if (!value.has(name) || !value.at(name).redefine_slot(member))
                value.set(name, member);
        } else
            JsonNativeObject::define(key, member);
    }
    Prototype prototype() const override {
        if constexpr (is_dictionary_v<T>)
            return Prototype::object;
        else
            return JsonNativeObject::prototype();
    }
    void gc_trace(const TraceVisitor& visitor) const override { visitor(value); }
};

/**
 * A function a document holds: the callback, with no own keys. A call reads it
 * back with the signature the member's declared type gives (`json_call`).
 */
template <typename Sig> struct JsonNativeBox<Callback<Sig>> final : JsonNativeObject {
    Callback<Sig> value;
    explicit JsonNativeBox(Callback<Sig> source) : value(std::move(source)) {}
    JsonValue get(std::string_view) const override { return {}; }
    bbl::js::Array<std::string> own_keys() const override { return {}; }
    const std::type_info& type() const override { return typeid(Callback<Sig>); }
    const void* identity() const override { return value.weak_identity().lock().get(); }
    bool callable() const override { return true; }
    void gc_trace(const TraceVisitor& visitor) const override { visitor(value); }
};

/**
 * `member(...args)` on a dynamic value: the function it holds, called with the
 * signature its declared type gives. Any other member throws, as JavaScript
 * does for a value that is not a function.
 */
template <typename R, typename... Args>
R json_call(const JsonValue& member, std::string_view name, Args... args) {
    if (!member.instance_of<Callback<R(Args...)>>())
        throw NamedError("TypeError", std::string(name) + " is not a function");
    return member.asserted_instance<Callback<R(Args...)>>()(std::forward<Args>(args)...);
}

/** Error views retain the exception owner; its standard fields are not enumerable. */
template <> struct JsonNativeBox<Error> final : JsonNativeObject {
    Error value;
    explicit JsonNativeBox(Error source) : value(std::move(source)) {}
    JsonValue get(std::string_view key) const override {
        if (key == "name")
            return json_value(error_name(value));
        if (key == "message")
            return json_value(error_message(value));
        if (value.object() && key != "stack")
            return authored().get(key);
        if (key == "cause" && error_has_own(value, key))
            return json_value(error_cause(value));
        if (key == "errors" && error_has_own(value, key))
            throw std::runtime_error("AggregateError.errors requires a retained error-array view.");
        return {};
    }
    bbl::js::Array<std::string> own_keys() const override {
        if (value.object())
            return authored().own_keys();
        return {};
    }
    bool has_own(std::string_view key) const override {
        if (value.object())
            return authored().has_own(key);
        return error_has_own(value, key);
    }
    /** An authored error's own properties, which its owner must represent. */
    const JsonNativeObject& authored() const {
        if (!value.object()->properties)
            throw std::runtime_error(
                "Authored Error reflection requires represented property descriptors.");
        return *value.object()->properties;
    }
    bool has_property(std::string_view key) const override {
        return key == "name" || key == "message" || has_own(key);
    }
    std::string to_string() const override {
        return error_to_string(error_name(value), error_message(value));
    }
    const std::type_info& type() const override { return typeid(Error); }
    const void* identity() const override { return value.identity(); }
    void gc_trace(const TraceVisitor& visitor) const override { visitor(value); }
};

/**
 * A typed array a document holds, as itself: its indices and `length` read
 * as numbers, an index write stores as the array's element type converts
 * it, and `instanceof` or an assertion reads the array back.
 */
template <typename Values> struct JsonTypedArrayBox : JsonNativeObject {
    Values value;
    explicit JsonTypedArrayBox(Values source) : value(std::move(source)) {}
    JsonValue get(std::string_view key) const override {
        if (key == "length")
            return JsonValue::from_number(static_cast<double>(value.size()));
        if (key == "byteLength")
            return JsonValue::from_number(static_cast<double>(value.byte_length()));
        if (key == "byteOffset")
            return JsonValue::from_number(static_cast<double>(value.byte_offset()));
        const auto index = json_property_index(key);
        return index && *index < value.size()
                   ? JsonValue::from_number(static_cast<double>(value.load(*index)))
                   : JsonValue{};
    }
    bbl::js::Array<std::string> own_keys() const override {
        bbl::js::Array<std::string> keys;
        keys.reserve(value.size());
        for (std::size_t index = 0; index < value.size(); ++index)
            keys.push_back(std::to_string(index));
        return keys;
    }
    bool has_own(std::string_view key) const override {
        const auto index = json_property_index(key);
        return index && *index < value.size();
    }
    bool has_property(std::string_view key) const override {
        return key == "length" || key == "byteLength" || key == "byteOffset" || has_own(key);
    }
    bool array_buffer_view() const override { return true; }
    void set(std::string_view key, const JsonValue& member) override {
        const auto index = json_property_index(key);
        if (!index)
            throw std::runtime_error("A typed array's named property is not represented.");
        typed_array_write(value, static_cast<double>(*index), member.to_number());
    }
    std::string to_string() const override {
        return array_join(typed_array_numbers(value), ",",
                          [](double element) { return number_to_string(element); });
    }
    const std::type_info& type() const override { return typeid(Values); }
    const void* identity() const override { return value.identity(); }
    void gc_trace(const TraceVisitor&) const override {}
};

template <typename T> struct JsonNativeBox<TypedArray<T>> final : JsonTypedArrayBox<TypedArray<T>> {
    using JsonTypedArrayBox<TypedArray<T>>::JsonTypedArrayBox;
};
template <> struct JsonNativeBox<U8Array> final : JsonTypedArrayBox<U8Array> {
    using JsonTypedArrayBox::JsonTypedArrayBox;
};

template <typename T> JsonValue JsonValue::from_native(T source) {
    JsonValue value;
    value.kind_ = Kind::object;
    value.native_ = make_gc_shared<JsonNativeBox<T>>(std::move(source));
    return value;
}

inline JsonValue json_value(const U8Array& value) { return JsonValue::from_native(value); }

/**
 * Any other value has no storage as that instance and throws TypeError here,
 * where JavaScript throws only once a private member of the class is read.
 */
template <typename T> const T& JsonValue::asserted_instance() const {
    if (instance_of<T>())
        return static_cast<const JsonNativeBox<T>&>(*native_).value;
    // An authored Error record is held as the Error it is (`json_authored_error`).
    if constexpr (is_ref_v<T> && requires(const T& record) {
                      record->message;
                      record->name;
                  })
        if (instance_of<Error>())
            if (const auto object = std::dynamic_pointer_cast<TypedErrorObject<T>>(
                    static_cast<const JsonNativeBox<Error>&>(*native_).value.object()))
                return object->value;
    throw_not_an_instance();
}

/**
 * An authored Error record a document holds: the Error it is, whose own
 * properties other than its name and message read through the record's
 * view (`json_value_property`).
 */
template <typename T>
[[nodiscard]] JsonValue json_authored_error(const Ref<T>& record, std::string base) {
    if (!record)
        return JsonValue::null_value();
    return JsonValue::from_native(
        make_object_error(record, std::move(base), make_gc_shared<JsonNativeBox<Ref<T>>>(record)));
}

template <typename Getter> struct JsonRecordView final : JsonNativeObject {
    mutable Getter getter;
    bbl::js::Array<std::string> keys;
    JsonRecordView(Getter read, bbl::js::Array<std::string> names)
        : getter(std::move(read)), keys(std::move(names)) {}
    JsonValue get(std::string_view key) const override { return getter(key); }
    bbl::js::Array<std::string> own_keys() const override { return {keys.begin(), keys.end()}; }
    const std::type_info& type() const override { return typeid(JsonRecordView); }
    const void* identity() const override { return this; }
    Prototype prototype() const override { return Prototype::object; }
    void gc_trace(const TraceVisitor& visitor) const override {
        visitor(getter);
        visitor(keys);
    }
};

template <typename Getter>
JsonValue JsonValue::from_record_view(Getter getter, bbl::js::Array<std::string> keys) {
    JsonValue value;
    value.kind_ = Kind::object;
    value.native_ = make_gc_shared<JsonRecordView<Getter>>(std::move(getter), std::move(keys));
    return value;
}

/**
 * A module namespace object (ECMA-262 module namespace exotic object): its export names in
 * code-unit order, each read live through `getter`, one object per module. Writing, defining
 * or deleting an export throws TypeError, as module (strict) code does.
 */
template <typename Getter> struct JsonModuleNamespaceView final : JsonNativeObject {
    ModuleNamespace module;
    mutable Getter getter;
    bbl::js::Array<std::string> keys;
    JsonModuleNamespaceView(ModuleNamespace namespace_object, Getter read,
                            bbl::js::Array<std::string> names)
        : module(namespace_object), getter(std::move(read)), keys(std::move(names)) {}
    JsonValue get(std::string_view key) const override { return getter(key); }
    bbl::js::Array<std::string> own_keys() const override { return {keys.begin(), keys.end()}; }
    const std::type_info& type() const override { return typeid(JsonModuleNamespaceView); }
    const void* identity() const override { return module.identity(); }
    std::string to_string() const override {
        throw NamedError("TypeError",
                         "Cannot convert a module namespace object to a primitive value");
    }
    void set(std::string_view key, const JsonValue&) override {
        throw NamedError("TypeError", "Cannot assign to export '" + std::string(key) +
                                          "' of a module namespace object");
    }
    void remove(std::string_view key) override {
        if (has_own(key))
            throw NamedError("TypeError", "Cannot delete export '" + std::string(key) +
                                              "' of a module namespace object");
    }
    void define(std::string_view key, const JsonValue&) override {
        throw NamedError("TypeError", "Cannot redefine export '" + std::string(key) +
                                          "' of a module namespace object");
    }
    void gc_trace(const TraceVisitor& visitor) const override {
        visitor(getter);
        visitor(keys);
    }
};

template <typename Getter>
JsonValue JsonValue::from_module_namespace(ModuleNamespace module, Getter getter,
                                           bbl::js::Array<std::string> keys) {
    JsonValue value;
    value.kind_ = Kind::object;
    value.native_ =
        make_gc_shared<JsonModuleNamespaceView<Getter>>(module, std::move(getter), std::move(keys));
    return value;
}

/**
 * A Proxy over a dynamic object: its handler's traps read, write and delete
 * properties, and a falsish `set` or `deleteProperty` result throws, as it
 * does in strict code. The keys and presence no trap answers are the
 * target's own, read live.
 */
struct JsonProxyView final : JsonNativeObject {
    JsonValue target;
    mutable Callback<JsonValue(std::string)> read;
    Callback<bool(std::string, JsonValue)> write;
    Callback<bool(std::string)> erase;
    JsonProxyView(JsonValue object, Callback<JsonValue(std::string)> get,
                  Callback<bool(std::string, JsonValue)> set, Callback<bool(std::string)> remove)
        : target(std::move(object)), read(std::move(get)), write(std::move(set)),
          erase(std::move(remove)) {}
    JsonValue get(std::string_view key) const override { return read(std::string(key)); }
    bbl::js::Array<std::string> own_keys() const override { return target.own_keys(); }
    bool has_own(std::string_view key) const override { return target.has_own(key); }
    void set(std::string_view key, const JsonValue& value) override {
        if (!write(std::string(key), value))
            throw NamedError("TypeError", "'set' on proxy: trap returned falsish for property '" +
                                              std::string(key) + "'");
    }
    void remove(std::string_view key) override {
        if (!erase(std::string(key)))
            throw NamedError("TypeError",
                             "'deleteProperty' on proxy: trap returned falsish for property '" +
                                 std::string(key) + "'");
    }
    const std::type_info& type() const override { return typeid(JsonProxyView); }
    const void* identity() const override { return this; }
    void gc_trace(const TraceVisitor& visitor) const override {
        visitor(target);
        visitor(read);
        visitor(write);
        visitor(erase);
    }
};

inline JsonValue JsonValue::from_proxy_view(JsonValue target, Callback<JsonValue(std::string)> read,
                                            Callback<bool(std::string, JsonValue)> write,
                                            Callback<bool(std::string)> erase) {
    JsonValue value;
    value.kind_ = Kind::object;
    value.native_ = make_gc_shared<JsonProxyView>(std::move(target), std::move(read),
                                                  std::move(write), std::move(erase));
    return value;
}

/**
 * An own property of a dynamic object, held as the entry's value, whose
 * attributes a plain entry does not keep: an accessor, or a data property
 * that is read-only or non-configurable. Its `Accessor` applies the
 * descriptor rules a native record's property slot does.
 */
struct JsonPropertySlot final : JsonNativeObject {
    mutable Accessor<JsonValue> property;
    explicit JsonPropertySlot(Accessor<JsonValue> defined) : property(std::move(defined)) {}
    JsonValue get(std::string_view) const override { return {}; }
    bbl::js::Array<std::string> own_keys() const override { return {}; }
    const std::type_info& type() const override { return typeid(JsonPropertySlot); }
    const void* identity() const override { return this; }
    void gc_trace(const TraceVisitor& visitor) const override { property.gc_trace(visitor); }
};

inline bool JsonValue::is_property_slot() const { return instance_of<JsonPropertySlot>(); }

inline JsonValue JsonValue::property_value() const {
    if (!is_property_slot())
        return *this;
    return static_cast<const JsonPropertySlot&>(*native_).property.get();
}

inline bool JsonValue::set_slot(const JsonValue& value) const {
    if (!is_property_slot())
        return false;
    static_cast<const JsonPropertySlot&>(*native_).property.set(value);
    return true;
}

inline bool JsonValue::nonconfigurable_slot() const {
    return is_property_slot() &&
           !static_cast<const JsonPropertySlot&>(*native_).property.configurable();
}

inline void JsonValue::check_slot_removal(std::string_view key) const {
    if (nonconfigurable_slot())
        throw NamedError("TypeError",
                         "Cannot delete property '" + std::string(key) + "' of #<Object>");
}

inline JsonValue JsonValue::property_slot(Accessor<JsonValue> replacement, bool configurable,
                                          bool writable) {
    Accessor<JsonValue> defined;
    defined.define(std::move(replacement), configurable, false, writable);
    JsonValue slot;
    slot.kind_ = Kind::object;
    slot.native_ = make_gc_shared<JsonPropertySlot>(std::move(defined));
    return slot;
}

inline void JsonValue::define_accessor(std::string_view key, Callback<JsonValue()> getter,
                                       Callback<void(JsonValue)> setter, bool configurable) const {
    define_entry(key, property_slot(Accessor<JsonValue>(std::move(getter), std::move(setter)),
                                    configurable, true));
}

inline bool JsonValue::redefine_slot(const JsonValue& replacement) const {
    if (!nonconfigurable_slot())
        return false;
    const Accessor<JsonValue> defined =
        replacement.is_property_slot()
            ? static_cast<const JsonPropertySlot&>(*replacement.native_).property
            : Accessor<JsonValue>(replacement);
    static_cast<const JsonPropertySlot&>(*native_).property.define(defined, defined.configurable(),
                                                                   false, defined.writable());
    return true;
}

inline void JsonValue::define_value(std::string_view key, JsonValue value, bool writable,
                                    bool configurable) const {
    define_entry(
        key, writable && configurable
                 ? std::move(value)
                 : property_slot(Accessor<JsonValue>(std::move(value)), configurable, writable));
}

inline void JsonValue::define_entry(std::string_view key, JsonValue value) const {
    if (kind_ != Kind::object)
        throw std::runtime_error("Dynamic property definition requires an object.");
    if (native_) {
        native_->define(key, value);
        return;
    }
    for (Entry& entry : *object_) {
        if (entry.first != key)
            continue;
        if (!entry.second.redefine_slot(value))
            entry.second = std::move(value);
        return;
    }
    object_->emplace_back(std::string(key), std::move(value));
}

inline void json_write(JsonWriter& writer, const JsonValue& value) {
    switch (value.kind()) {
    case JsonValue::Kind::undefined:
    case JsonValue::Kind::null:
        writer.null_value();
        return;
    case JsonValue::Kind::boolean:
        writer.boolean(value.strict_equals(true));
        return;
    case JsonValue::Kind::number:
        writer.number(value.to_number());
        return;
    case JsonValue::Kind::string:
        writer.string(value.string_value());
        return;
    case JsonValue::Kind::array:
        writer.begin_array();
        for (const JsonValue& element : value.elements()) {
            // An array writes a function as null, as it writes undefined.
            if (element.is_callable())
                writer.null_value();
            else
                json_write(writer, element);
        }
        writer.end_array();
        return;
    case JsonValue::Kind::object:
        break;
    }
    writer.begin_object();
    value.for_each_entry([&](const std::string& key, const JsonValue& entry) {
        if (entry.is_undefined() || entry.is_callable())
            return;
        writer.key(key);
        json_write(writer, entry);
    });
    writer.end_object();
}

/** `JSON.stringify(value)`: `undefined` for an undefined or callable value, its text otherwise. */
[[nodiscard]] inline JsonValue json_stringify_value(const JsonValue& value, int indent = 0) {
    if (value.is_undefined() || value.is_callable())
        return {};
    return json_value(indent > 0 ? json_stringify(value, indent) : json_stringify(value));
}

#if BBLITE_HAS_YYJSON
namespace detail {

struct YyjsonDocDeleter {
    void operator()(yyjson_doc* doc) const noexcept { yyjson_doc_free(doc); }
};

[[nodiscard]] inline double yyjson_number_to_double(yyjson_val* value) noexcept {
    // yyjson parses `-0` as YYJSON_SUBTYPE_SINT with i64 == 0, whereas `0` is
    // YYJSON_SUBTYPE_UINT and `-0.0` is YYJSON_SUBTYPE_REAL. Preserve `-0.0`
    // explicitly because `yyjson_get_num` casts signed 0 to `+0.0`.
    if (yyjson_get_subtype(value) == YYJSON_SUBTYPE_SINT) {
        const std::int64_t signed_value = yyjson_get_sint(value);
        return signed_value == 0 ? -0.0 : static_cast<double>(signed_value);
    }
    return yyjson_get_num(value);
}

struct JsJsonYyjsonConverter {
    static constexpr std::size_t max_depth = 512u;

    [[nodiscard]] static JsonValue convert(yyjson_val* value, std::size_t depth) {
        if (depth > max_depth)
            throw NamedError("SyntaxError", "JSON parse error: maximum nesting depth exceeded.");
        if (!value)
            throw NamedError("SyntaxError", "JSON parse error: null value node.");
        switch (yyjson_get_type(value)) {
        case YYJSON_TYPE_NULL:
            return JsonValue::null_value();
        case YYJSON_TYPE_BOOL:
            return JsonValue::from_boolean(yyjson_get_bool(value));
        case YYJSON_TYPE_NUM:
            return JsonValue::from_number(yyjson_number_to_double(value));
        case YYJSON_TYPE_STR: {
            const char* ptr = yyjson_get_str(value);
            const std::size_t len = yyjson_get_len(value);
            return JsonValue::from_string(std::string(ptr ? ptr : "", len));
        }
        case YYJSON_TYPE_ARR: {
            JsonValue::Array elements;
            const std::size_t count = yyjson_arr_size(value);
            if (count > 0) {
                elements.reserve(count);
                std::size_t idx = 0;
                std::size_t max = 0;
                yyjson_val* elem = nullptr;
                yyjson_arr_foreach(value, idx, max, elem) {
                    elements.push_back(convert(elem, depth + 1));
                }
            }
            return JsonValue::from_array(std::move(elements));
        }
        case YYJSON_TYPE_OBJ: {
            JsonValue::Object entries;
            const std::size_t count = yyjson_obj_size(value);
            if (count > 0) {
                entries.reserve(count);
                constexpr std::size_t hash_threshold = 32u;
                std::unordered_map<std::string_view, std::size_t> key_indices;
                if (count > hash_threshold)
                    key_indices.reserve(count);
                std::size_t idx = 0;
                std::size_t max = 0;
                yyjson_val* key = nullptr;
                yyjson_val* item = nullptr;
                yyjson_obj_foreach(value, idx, max, key, item) {
                    const char* key_ptr = yyjson_get_str(key);
                    const std::size_t key_len = yyjson_get_len(key);
                    const std::string_view key_sv(key_ptr ? key_ptr : "", key_len);
                    JsonValue converted = convert(item, depth + 1);
                    // A repeated key keeps its first position and takes the last value.
                    JsonValue::Entry* repeated = nullptr;
                    if (count > hash_threshold) {
                        const auto [it, inserted] = key_indices.emplace(key_sv, entries.size());
                        if (!inserted)
                            repeated = &entries[it->second];
                    } else {
                        const auto found = std::find_if(entries.begin(), entries.end(),
                                                        [key_sv](const JsonValue::Entry& entry) {
                                                            return entry.first == key_sv;
                                                        });
                        if (found != entries.end())
                            repeated = &*found;
                    }
                    if (repeated)
                        repeated->second = std::move(converted);
                    else
                        entries.emplace_back(std::string(key_sv), std::move(converted));
                }
            }
            return JsonValue::from_object(std::move(entries));
        }
        default:
            throw NamedError("SyntaxError", "Unsupported JSON value kind.");
        }
    }
};

} // namespace detail
#elif BBLITE_HAS_NLOHMANN_JSON
class JsonValueParser {
    struct Frame {
        bool object;
        std::string key;
        JsonValue::Array elements;
        JsonValue::Object entries;
    };

    std::vector<Frame> frames_;
    JsonValue result_;

    bool append(JsonValue value) {
        if (frames_.empty()) {
            result_ = std::move(value);
        } else if (Frame& frame = frames_.back(); frame.object) {
            JsonValue::set_entry(frame.entries, std::move(frame.key), std::move(value));
        } else {
            frame.elements.push_back(std::move(value));
        }
        return true;
    }

public:
    bool null() { return append(JsonValue::null_value()); }
    bool boolean(bool value) { return append(JsonValue::from_boolean(value)); }
    bool number_integer(nlohmann::json::number_integer_t value) {
        // The JSON lexer sends positive integer tokens to number_unsigned;
        // a signed integer token starts with '-', so its zero is exactly -0.
        return append(JsonValue::from_number(value == 0 ? -0.0 : static_cast<double>(value)));
    }
    bool number_unsigned(nlohmann::json::number_unsigned_t value) {
        return append(JsonValue::from_number(static_cast<double>(value)));
    }
    bool number_float(nlohmann::json::number_float_t value, const std::string&) {
        return append(JsonValue::from_number(value));
    }
    bool string(std::string& value) { return append(JsonValue::from_string(std::move(value))); }
    bool binary(nlohmann::json::binary_t&) {
        throw std::runtime_error("Binary values are not JSON.");
    }
    bool start_object(std::size_t) {
        frames_.push_back(Frame{true, {}, {}, {}});
        return true;
    }
    bool key(std::string& value) {
        frames_.back().key = std::move(value);
        return true;
    }
    bool end_object() {
        JsonValue value = JsonValue::from_object(std::move(frames_.back().entries));
        frames_.pop_back();
        return append(std::move(value));
    }
    bool start_array(std::size_t) {
        frames_.push_back(Frame{false, {}, {}, {}});
        return true;
    }
    bool end_array() {
        JsonValue value = JsonValue::from_array(std::move(frames_.back().elements));
        frames_.pop_back();
        return append(std::move(value));
    }
    template <typename Exception>
    bool parse_error(std::size_t, const std::string&, const Exception& error) {
        throw NamedError("SyntaxError", error.what());
    }
    [[nodiscard]] JsonValue take_result() { return std::move(result_); }
};
#endif

/**
 * `JSON.parse(text)`. Uses yyjson when available, else nlohmann::json SAX;
 * a malformed document throws the browser's SyntaxError (named so, its
 * message the parser's): a surrounding `try`/`catch` in the source sees it
 * exactly where it would there.
 */
[[nodiscard]] inline JsonValue json_parse(const std::string& text) {
#if BBLITE_HAS_YYJSON
    if (text.empty())
        throw NamedError("SyntaxError", "JSON parse error: unexpected end of input at position 0.");
    yyjson_read_err err{};
    std::unique_ptr<yyjson_doc, detail::YyjsonDocDeleter> doc(yyjson_read_opts(
        const_cast<char*>(text.data()), text.size(), YYJSON_READ_NOFLAG, nullptr, &err));
    if (!doc) {
        throw NamedError("SyntaxError", std::string("JSON parse error: ") +
                                            (err.msg ? err.msg : "invalid JSON") + " at position " +
                                            std::to_string(err.pos) + ".");
    }
    return detail::JsJsonYyjsonConverter::convert(yyjson_doc_get_root(doc.get()), 0);
#elif BBLITE_HAS_NLOHMANN_JSON
    JsonValueParser parser;
    nlohmann::json::sax_parse(text, &parser);
    return parser.take_result();
#else
    static_cast<void>(text);
    throw std::logic_error("JSON.parse requires the json dependency feature.");
#endif
}

/**
 * `JSON.parse(text, reviver)`: InternalizeJSONProperty over the parsed
 * document, each value's members revived before the value, the root under
 * the key "". An undefined result deletes an object member; deleting an
 * array element would leave a hole, which is not represented.
 */
template <typename Reviver>
[[nodiscard]] JsonValue json_parse_revived(const std::string& text, const Reviver& reviver) {
    const auto internalize = [&reviver](const auto& self, const JsonValue& holder) -> void {
        const auto revive = [&](const std::string& key) {
            const JsonValue value = holder.get(key);
            self(self, value);
            return reviver(key, value);
        };
        if (holder.is_array()) {
            const auto count = static_cast<std::size_t>(holder.length());
            for (std::size_t index = 0; index < count; ++index) {
                const auto key = std::to_string(index);
                JsonValue revived = revive(key);
                if (revived.is_undefined())
                    throw std::runtime_error(
                        "A JSON.parse reviver deleting an array element leaves a hole, which is "
                        "not represented.");
                holder.set(key, std::move(revived));
            }
        } else if (holder.is_object()) {
            for (const auto& key : holder.own_keys()) {
                JsonValue revived = revive(key);
                if (revived.is_undefined())
                    holder.remove(key);
                else
                    holder.set(key, std::move(revived));
            }
        }
    };
    const JsonValue root = json_parse(text);
    internalize(internalize, root);
    return reviver(std::string{}, root);
}

/**
 * A document's leading N elements as a fixed numeric tuple -- the lowering
 * of a `[number, number, number]` assertion over a parsed array. Each lane
 * is `Number(element)`, so a lane the document does not carry is NaN
 * rather than a read past the end.
 */
template <std::size_t N> [[nodiscard]] inline Tuple<N> json_tuple(const JsonValue& value) {
    Tuple<N> result;
    for (std::size_t index = 0; index < N; ++index) {
        result[index] = value.at(static_cast<double>(index)).to_number();
    }
    return result;
}

/** The same, as a growable numeric array of the document's own length. */
[[nodiscard]] inline Array<double> json_number_array(const JsonValue& value) {
    Array<double> result;
    result.reserve(value.elements().size());
    for (const JsonValue& element : value.elements()) {
        result.push_back(element.to_number());
    }
    return result;
}

/** The same, as strings. */
[[nodiscard]] inline Array<std::string> json_string_array(const JsonValue& value) {
    Array<std::string> result;
    result.reserve(value.elements().size());
    for (const JsonValue& element : value.elements()) {
        result.push_back(element.to_string());
    }
    return result;
}

/**
 * A parsed scalar as a primitive union stores it -- the lowering of an
 * assertion such as `value as number | string | boolean` behind the
 * source's typeof guard: the member the document's kind names. A kind the
 * union does not hold cannot be stored.
 */
template <typename Variant>
[[nodiscard]] inline Variant json_primitive_union(const JsonValue& value) {
    if constexpr (is_alternative_v<double, Variant>)
        if (value.is_number())
            return Variant(std::in_place_type<double>, value.to_number());
    if constexpr (is_alternative_v<std::string, Variant>)
        if (value.is_string())
            return Variant(std::in_place_type<std::string>, value.string_value());
    if constexpr (is_alternative_v<bool, Variant>)
        if (value.is_boolean())
            return Variant(std::in_place_type<bool>, value.truthy());
    throw NamedError("TypeError", "The parsed value is not one of the union's primitive kinds");
}

/**
 * The first `count` values array destructuring iterates (all of them for a
 * rest element): an array (its elements are shared), a string's code
 * points; any other parsed value is not iterable.
 */
[[nodiscard]] inline JsonValue
json_iterated(const JsonValue& value, std::size_t count = std::numeric_limits<std::size_t>::max()) {
    if (value.is_array())
        return value;
    if (!value.is_string())
        throw NamedError("TypeError", "The destructured value is not iterable");
    const std::string& text = value.string_value();
    JsonValue::Array points;
    for (std::size_t offset = 0; offset < text.size() && points.size() < count;) {
        const std::size_t size = string_sequence_size(text, offset);
        points.push_back(JsonValue::from_string(text.substr(offset, size)));
        offset += size;
    }
    return JsonValue::from_array(std::move(points));
}

/** What array destructuring's rest element collects of `json_iterated` values: a new array of those past `from`. */
[[nodiscard]] inline JsonValue json_iterated_rest(const JsonValue& iterated, std::size_t from) {
    JsonValue::Array rest;
    const auto length = static_cast<std::size_t>(iterated.length());
    for (std::size_t index = from; index < length; ++index)
        rest.push_back(iterated.at(static_cast<double>(index)));
    return JsonValue::from_array(std::move(rest));
}

template <typename T> struct JsonEntryNullable;
template <typename T> struct JsonEntryNullable<Nullable<T>> {
    using Value = T;
};

/** A parsed entry read as the field type a closed record declares; an entry
 * holding another type throws TypeError rather than reading as a coercion. */
template <typename T> [[nodiscard]] T json_entry_as(const JsonValue& value) {
    if constexpr (IsNullable<T>::value) {
        if (value.is_null() || value.is_undefined())
            return T{};
        return T{json_entry_as<typename JsonEntryNullable<T>::Value>(value)};
    } else {
        if constexpr (std::is_same_v<T, bool>) {
            if (value.is_boolean())
                return value.truthy();
        } else if constexpr (std::is_same_v<T, double>) {
            if (value.is_number())
                return value.to_number();
        } else {
            static_assert(std::is_same_v<T, std::string>, "Unsupported typed entry.");
            if (value.is_string())
                return value.string_value();
        }
        std::rethrow_exception(
            make_error("TypeError", "Record entry does not hold its field's declared type."));
    }
}

/** A closed record's field viewed through an open record of parsed values:
 * reads convert the entry (an absent one reads as undefined), writes store
 * the value as a parsed entry. */
template <typename T>
[[nodiscard]] auto json_entry_accessor(Map<std::string, JsonValue> record, std::string key) {
    using Entry = std::tuple<Map<std::string, JsonValue>, std::string>;
    auto entry = Entry{std::move(record), std::move(key)};
    return AccessorClosures{
        make_closure(entry,
                     [](Entry& view) -> T {
                         const auto found = std::get<0>(view).get(std::get<1>(view));
                         return json_entry_as<T>(found.has_value() ? *found : JsonValue{});
                     }),
        make_closure(entry, [](Entry& view, T value) {
            std::get<0>(view).set(std::get<1>(view), json_value(value));
        })};
}

/** A dynamic value a `DOMString?` attribute stores (`textContent`): null and undefined are empty. */
[[nodiscard]] inline std::string nullable_dom_string(const JsonValue& value) {
    return value.is_null() || value.is_undefined() ? std::string{} : value.to_string();
}

/** A dynamic value a `[LegacyNullToEmptyString] DOMString` attribute stores (`innerText`). */
[[nodiscard]] inline std::string legacy_null_dom_string(const JsonValue& value) {
    return value.is_null() ? std::string{} : value.to_string();
}

/** Each typed array class a document holds as itself (`json_value`), with the clone kind it is written as. */
template <typename Visitor> bool for_json_clone_view(Visitor&& visitor) {
    return visitor.template operator()<I8Array>(pal::CloneViewKind::int8) ||
           visitor.template operator()<U8Array>(pal::CloneViewKind::uint8) ||
           visitor.template operator()<I16Array>(pal::CloneViewKind::int16) ||
           visitor.template operator()<U16Array>(pal::CloneViewKind::uint16) ||
           visitor.template operator()<I32Array>(pal::CloneViewKind::int32) ||
           visitor.template operator()<U32Array>(pal::CloneViewKind::uint32) ||
           visitor.template operator()<F32Array>(pal::CloneViewKind::float32) ||
           visitor.template operator()<F64Array>(pal::CloneViewKind::float64) ||
           visitor.template operator()<TypedArray<ClampedByte>>(pal::CloneViewKind::uint8_clamped);
}

/**
 * A dynamic document clones as the JavaScript value it holds, aliases and
 * cycles kept, a typed array or a Blob it holds as itself included; it is
 * received as an owned document. A function throws DataCloneError, as does a Map, Set,
 * Date, ArrayBuffer or DataView received into one.
 */
template <> struct CloneCodec<JsonValue> {
    static pal::CloneId write(pal::CloneWriter& writer, const JsonValue& value) {
        switch (value.kind()) {
        case JsonValue::Kind::undefined:
            return writer.add(pal::CloneUndefined{});
        case JsonValue::Kind::null:
            return writer.add(pal::CloneNull{});
        case JsonValue::Kind::boolean:
            return writer.add(value.truthy());
        case JsonValue::Kind::number:
            return writer.add(value.to_number());
        case JsonValue::Kind::string:
            return writer.add(value.string_value());
        case JsonValue::Kind::array: {
            const auto [id, fresh] = writer.remember(value.reference_identity());
            if (!fresh)
                return id;
            pal::CloneArray array;
            const auto length = static_cast<std::size_t>(value.length());
            array.elements.reserve(length);
            for (std::size_t index = 0; index < length; ++index)
                array.elements.push_back(clone_write(writer, value.at(static_cast<double>(index))));
            writer.replace(id, std::move(array));
            return id;
        }
        case JsonValue::Kind::object:
            break;
        }
        if (value.is_callable())
            throw pal::DataCloneError("A function cannot be structured-cloned.");
        if (value.is_array_buffer_view()) {
            std::optional<pal::CloneId> view;
            for_json_clone_view([&]<typename View>(pal::CloneViewKind) {
                if (!value.instance_of<View>())
                    return false;
                view = clone_write(writer, value.asserted_instance<View>());
                return true;
            });
            if (!view)
                throw pal::DataCloneError("This document view has no structured-clone codec.");
            return *view;
        }
        if (value.instance_of<Blob>())
            return clone_write(writer, value.asserted_instance<Blob>());
        const auto [id, fresh] = writer.remember(value.reference_identity());
        if (!fresh)
            return id;
        pal::CloneObject object;
        value.for_each_entry([&](const auto& key, const JsonValue& member) {
            object.properties.emplace_back(std::string(key), clone_write(writer, member));
        });
        writer.replace(id, std::move(object));
        return id;
    }
    static JsonValue read(pal::CloneReader& reader, pal::CloneId id) {
        const auto& node = reader.node(id);
        if (std::holds_alternative<pal::CloneUndefined>(node))
            return {};
        if (std::holds_alternative<pal::CloneNull>(node))
            return JsonValue::null_value();
        if (const auto* boolean = std::get_if<bool>(&node))
            return JsonValue::from_boolean(*boolean);
        if (const auto* number = std::get_if<double>(&node))
            return JsonValue::from_number(*number);
        if (const auto* text = std::get_if<std::string>(&node))
            return JsonValue::from_string(*text);
        // A view is remembered as its own class: the document boxes it.
        if (const auto* view = std::get_if<pal::CloneView>(&node)) {
            std::optional<JsonValue> value;
            for_json_clone_view([&]<typename View>(pal::CloneViewKind kind) {
                if (kind != view->kind)
                    return false;
                value = json_value(clone_read<View>(reader, id));
                return true;
            });
            if (value)
                return *value;
        }
        if (std::holds_alternative<pal::CloneBlob>(node))
            return JsonValue::from_native(clone_read<Blob>(reader, id));
        if (const auto* recalled = reader.recalled<JsonValue>(id))
            return *recalled;
        if (const auto* array = std::get_if<pal::CloneArray>(&node)) {
            const auto elements = array->elements;
            auto value = JsonValue::from_array({});
            reader.remember(id, value);
            for (std::size_t index = 0; index < elements.size(); ++index)
                value.set(std::to_string(index), clone_read<JsonValue>(reader, elements[index]));
            return value;
        }
        if (const auto* object = std::get_if<pal::CloneObject>(&node)) {
            const auto properties = object->properties;
            auto value = JsonValue::from_object({});
            reader.remember(id, value);
            for (const auto& [key, member] : properties)
                value.set(key, clone_read<JsonValue>(reader, member));
            return value;
        }
        throw pal::DataCloneError(
            "A dynamic document receives no Map, Set, Date, ArrayBuffer or DataView.");
    }
};

} // namespace bbl::js
