#pragma once

// The runtime the IR pipeline's emission spells (src/ir/emit-cpp.ts). An
// object is one managed allocation that keeps its creation site's layout for
// its whole life; a static type several layouts reach reads it through a
// switch on the layout id. A value the analysis gives no one representation
// is a `Value`. Numbers, strings, arrays, function objects, thrown errors and
// cycle collection are bbl::js's own.

#include <bblite/js_bigint.hpp>
#include <bblite/js_data.hpp>
#include <bblite/js_json.hpp>
#include <bblite/uncaught_error.hpp>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <initializer_list>
#include <limits>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::ir {

using js::Array;
using js::BigInt;
using js::Callback;
using js::Null;
using js::Undefined;

class Value;
struct Object;
/** A reference to an object of any layout; empty is an absent object. */
using ObjectRef = std::shared_ptr<Object>;
/** A function value a dynamic call reaches: its arguments and its result are dynamic. */
using DynamicFunction = Callback<Value(Array<Value>)>;

/**
 * What emission spelled but this runtime does not represent for the value
 * met at run time. It is no JavaScript exception: a source `catch` never
 * receives it, and it ends the program as an uncaught error.
 */
class Unsupported final : public std::logic_error {
public:
    using std::logic_error::logic_error;
};

/** How a read through a layout's table treats an array whose elements are typed. */
enum class Read : std::uint8_t {
    /** As the value it is: an array keeps one identity, so a typed one refuses. */
    identity,
    /** As a copy, for output that never observes identity (console, JSON). */
    snapshot,
};

/** One layout's run-time description, for the reads no static type spells. */
struct Layout {
    std::uint32_t id;
    /** The class whose instances take the layout; empty for an object literal. */
    std::string_view class_name;
    /** Own properties in creation order; the first `enumerable` are the object's keys. */
    std::span<const std::string_view> fields;
    std::size_t enumerable;
    /** The class's methods, own and inherited, which a dynamic read does not hold. */
    std::span<const std::string_view> methods;
    Value (*get)(const Object& object, std::size_t field, Read read);
    void (*set)(Object& object, std::size_t field, const Value& value);
};

/** The base of every object: its layout, fixed at creation. */
struct Object {
    explicit Object(const Layout& layout) : layout(&layout) {}
    const Layout* layout;
};

/**
 * Allocates one object: the struct emission generates for its layout, given
 * fully initialized so a literal's fields evaluate in source order. A layout
 * whose fields hold references joins cycle collection (`make_gc_shared`).
 */
template <typename L> [[nodiscard]] ObjectRef make_object(L&& object) {
    return js::make_gc_shared<std::remove_cvref_t<L>>(std::forward<L>(object));
}

/** The layout id a closed-world switch reads; a read through null or undefined throws. */
[[nodiscard]] inline std::uint32_t layout_of(const ObjectRef& object) {
    if (!object)
        js::throw_nullish_access();
    return object->layout->id;
}

/** An object switch reached a layout outside the view's: the analysis missed a flow. */
[[noreturn]] inline void unexpected_layout() {
    throw std::logic_error("An object reached a view whose layouts do not include its own.");
}

/** The object as the struct of layout `L`, the one layout its view reaches. */
template <typename L> [[nodiscard]] L& as(const ObjectRef& object) {
    if (!object)
        js::throw_nullish_access();
    if (object->layout != &L::info)
        unexpected_layout();
    return static_cast<L&>(*object);
}

/** A function whose result is typed ran off its end, which returns undefined. */
[[noreturn]] inline void missing_return() {
    throw Unsupported("A function whose result is typed returned undefined.");
}

class Value {
public:
    using Storage = std::variant<Undefined, Null, bool, double, std::string, BigInt, ObjectRef,
                                 Array<Value>, DynamicFunction>;

    Value() = default;
    explicit Value(Undefined) {}
    explicit Value(Null) : storage_(Null{}) {}
    explicit Value(bool value) : storage_(value) {}
    explicit Value(double value) : storage_(value) {}
    explicit Value(std::string value) : storage_(std::move(value)) {}
    explicit Value(const char*) = delete;
    explicit Value(BigInt value) : storage_(std::move(value)) {}
    /** An object; an empty reference is null. */
    explicit Value(ObjectRef value) {
        if (value)
            storage_ = std::move(value);
        else
            storage_ = Null{};
    }
    explicit Value(Array<Value> value) : storage_(std::move(value)) {}
    /** A function; an empty one is null. */
    explicit Value(DynamicFunction value) {
        if (value)
            storage_ = std::move(value);
        else
            storage_ = Null{};
    }

    [[nodiscard]] const Storage& storage() const { return storage_; }
    template <typename T> [[nodiscard]] const T* get_if() const {
        return std::get_if<T>(&storage_);
    }
    template <typename T> [[nodiscard]] bool is() const {
        return std::holds_alternative<T>(storage_);
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(storage_); }

    /** Strict equality (`===`): NaN equals nothing, objects compare by identity. */
    [[nodiscard]] friend bool operator==(const Value& left, const Value& right) {
        return std::visit(
            [&](const auto& held) {
                using Held = std::decay_t<decltype(held)>;
                const auto* other = right.get_if<Held>();
                if (!other)
                    return false;
                if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Null>)
                    return true;
                else
                    return held == *other;
            },
            left.storage_);
    }

private:
    Storage storage_;
};

// ── builtin errors ────────────────────────────────────────────────────

/** `new Error(message)` and its subclasses: own `message`, `name` from the constructor. */
struct ErrorObject final : Object {
    ErrorObject(std::string name, std::string message);
    std::string name;
    std::string message;
};

namespace detail {
inline constexpr std::string_view error_fields[] = {"message", "name"};
inline Value error_get(const Object& object, std::size_t field, Read);
inline void error_set(Object& object, std::size_t field, const Value& value);
} // namespace detail

/** The builtin errors' layout: its own properties are not enumerable. */
inline const Layout error_layout{
    std::numeric_limits<std::uint32_t>::max(), "Error", detail::error_fields, 0, {},
    &detail::error_get, &detail::error_set,
};

inline ErrorObject::ErrorObject(std::string error_name, std::string error_message)
    : Object(error_layout), name(std::move(error_name)), message(std::move(error_message)) {}

[[nodiscard]] inline ObjectRef make_error(std::string name, std::string message) {
    return js::make_gc_shared<ErrorObject>(std::move(name), std::move(message));
}

[[nodiscard]] inline const ErrorObject* error_object(const Value& value) {
    const auto* object = value.get_if<ObjectRef>();
    return object && (*object)->layout == &error_layout
               ? static_cast<const ErrorObject*>(object->get())
               : nullptr;
}

// ── conversions between typed storage and Value ──────────────────────

template <typename T> struct IsArray : std::false_type {};
template <typename T> struct IsArray<Array<T>> : std::true_type {};
template <typename T> struct IsCallback : std::false_type {};
template <typename Sig> struct IsCallback<Callback<Sig>> : std::true_type {};

[[nodiscard]] inline Value box(const Value& value) { return value; }
[[nodiscard]] inline Value box(double value) { return Value(value); }
[[nodiscard]] inline Value box(bool value) { return Value(value); }
[[nodiscard]] inline Value box(std::string value) { return Value(std::move(value)); }
[[nodiscard]] inline Value box(BigInt value) { return Value(std::move(value)); }
/** An object; an empty reference is null. */
[[nodiscard]] inline Value box(const ObjectRef& value) { return Value(value); }

/** An array keeps one identity: only an array of dynamic values is one as a `Value`. */
template <typename T> [[nodiscard]] Value box(const Array<T>& values) {
    if constexpr (std::is_same_v<T, Value>)
        return Value(values);
    else
        throw Unsupported("An array of typed elements read as a dynamic value would lose its "
                          "identity; the analysis gives such an array dynamic elements.");
}

template <typename R, typename... P> [[nodiscard]] Value box(const Callback<R(P...)>& function);

/** An absent object or function its representation spells undefined. */
template <typename T> [[nodiscard]] Value box_or_undefined(const T& value) {
    return value ? box(value) : Value();
}

[[nodiscard]] inline std::string type_name(const Value& value) {
    return std::visit(
        [](const auto& held) -> std::string {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined>)
                return "undefined";
            else if constexpr (std::is_same_v<Held, Null>)
                return "null";
            else if constexpr (std::is_same_v<Held, bool>)
                return "boolean";
            else if constexpr (std::is_same_v<Held, double>)
                return "number";
            else if constexpr (std::is_same_v<Held, std::string>)
                return "string";
            else if constexpr (std::is_same_v<Held, BigInt>)
                return "bigint";
            else if constexpr (std::is_same_v<Held, ObjectRef>)
                return "object";
            else if constexpr (std::is_same_v<Held, Array<Value>>)
                return "array";
            else
                return "function";
        },
        value.storage());
}

[[noreturn]] inline void read_mismatch(const char* expected, const Value& value) {
    throw std::logic_error(std::string("A dynamic value read as a ") + expected + " holds a " +
                           type_name(value) + ".");
}

template <typename T> struct Unbox {
    static T from(const Value& value) {
        if constexpr (std::is_same_v<T, Value>) {
            return value;
        } else if constexpr (std::is_same_v<T, ObjectRef>) {
            if (const auto* object = value.get_if<ObjectRef>())
                return *object;
            if (value.is<Null>() || value.is<Undefined>())
                return {};
            read_mismatch("object", value);
        } else {
            static_assert(std::is_same_v<T, double> || std::is_same_v<T, bool> ||
                              std::is_same_v<T, std::string> || std::is_same_v<T, BigInt>,
                          "A Value unboxes to a representation emission spells.");
            if (const auto* held = value.get_if<T>())
                return *held;
            if constexpr (std::is_same_v<T, double>)
                read_mismatch("number", value);
            else if constexpr (std::is_same_v<T, bool>)
                read_mismatch("boolean", value);
            else if constexpr (std::is_same_v<T, std::string>)
                read_mismatch("string", value);
            else
                read_mismatch("bigint", value);
        }
    }
};

template <typename T> struct Unbox<Array<T>> {
    static Array<T> from(const Value& value) {
        if constexpr (std::is_same_v<T, Value>) {
            if (const auto* values = value.get_if<Array<Value>>())
                return *values;
            read_mismatch("array", value);
        } else {
            throw Unsupported("A dynamic array read as an array of typed elements would lose its "
                              "identity; the analysis gives such an array dynamic elements.");
        }
    }
};

template <typename T> [[nodiscard]] T unbox(const Value& value) { return Unbox<T>::from(value); }

template <typename R, typename... P> struct Unbox<Callback<R(P...)>> {
    static Callback<R(P...)> from(const Value& value) {
        if (value.is<Null>() || value.is<Undefined>())
            return {};
        const auto* function = value.get_if<DynamicFunction>();
        if (!function)
            read_mismatch("function", value);
        if constexpr (std::is_same_v<Callback<R(P...)>, DynamicFunction>) {
            return *function;
        } else {
            return js::adapt_callback<Callback<R(P...)>>(
                *function, [](auto& target, P... arguments) -> R {
                    Value result = target(Array<Value>{box(std::move(arguments))...});
                    if constexpr (std::is_void_v<R>)
                        static_cast<void>(result);
                    else
                        return unbox<R>(result);
                });
        }
    }
};

namespace detail {
template <typename T> [[nodiscard]] T argument(const Array<Value>& arguments, std::size_t index) {
    return unbox<T>(index < arguments.size() ? arguments[index] : Value());
}

template <typename R, typename... P, std::size_t... I>
[[nodiscard]] Value call_typed(const Callback<R(P...)>& target, const Array<Value>& arguments,
                               std::index_sequence<I...>) {
    if constexpr (std::is_void_v<R>) {
        target(argument<P>(arguments, I)...);
        return Value();
    } else {
        return box(target(argument<P>(arguments, I)...));
    }
}
} // namespace detail

/** A typed function as a dynamic one: the same identity, its arguments unboxed. */
template <typename R, typename... P> [[nodiscard]] Value box(const Callback<R(P...)>& function) {
    if (!function)
        return Value(Null{});
    if constexpr (std::is_same_v<Callback<R(P...)>, DynamicFunction>) {
        return Value(function);
    } else {
        return Value(js::adapt_callback<DynamicFunction>(
            function, [](auto& target, Array<Value> arguments) -> Value {
                return detail::call_typed(target, arguments, std::index_sequence_for<P...>{});
            }));
    }
}

/** A copy of a typed array as dynamic values, for output that never observes identity. */
template <typename T> [[nodiscard]] Value snapshot(const T& value) {
    if constexpr (IsArray<T>::value && !std::is_same_v<T, Array<Value>>) {
        Array<Value> copy;
        copy.reserve(value.size());
        for (const auto& element : value)
            copy.push_back(snapshot(element));
        return Value(std::move(copy));
    } else {
        return box(value);
    }
}

/** A field read through a layout's table (`Layout::get`). */
template <typename T> [[nodiscard]] Value read_field(const T& value, Read read) {
    return read == Read::snapshot ? snapshot(value) : box(value);
}

namespace detail {
inline Value error_get(const Object& object, std::size_t field, Read) {
    const auto& error = static_cast<const ErrorObject&>(object);
    return Value(field == 0 ? error.message : error.name);
}

inline void error_set(Object& object, std::size_t field, const Value& value) {
    auto& error = static_cast<ErrorObject&>(object);
    (field == 0 ? error.message : error.name) = unbox<std::string>(value);
}
} // namespace detail

// ── JavaScript operations over Value ─────────────────────────────────

[[nodiscard]] inline bool truthy(bool value) { return value; }
[[nodiscard]] inline bool truthy(double value) { return js::number_truthy(value); }
[[nodiscard]] inline bool truthy(const std::string& value) { return !value.empty(); }
[[nodiscard]] inline bool truthy(const BigInt& value) { return !value.is_zero(); }
[[nodiscard]] inline bool truthy(const ObjectRef& value) { return value != nullptr; }
template <typename T> [[nodiscard]] bool truthy(const Array<T>&) { return true; }
template <typename Sig> [[nodiscard]] bool truthy(const Callback<Sig>& value) {
    return static_cast<bool>(value);
}
[[nodiscard]] inline bool truthy(const Value& value) {
    return std::visit(
        [](const auto& held) {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Null>)
                return false;
            else
                return truthy(held);
        },
        value.storage());
}

[[nodiscard]] inline bool is_nullish(const Value& value) {
    return value.is<Undefined>() || value.is<Null>();
}

/** `typeof`. */
[[nodiscard]] inline std::string type_of(const Value& value) {
    if (value.is<Null>() || value.is<ObjectRef>() || value.is<Array<Value>>())
        return "object";
    return type_name(value);
}

[[nodiscard]] inline std::string to_string(const Value& value);

/** ToNumber. */
[[nodiscard]] inline double to_number(const Value& value) {
    return std::visit(
        [&](const auto& held) -> double {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined>)
                return std::numeric_limits<double>::quiet_NaN();
            else if constexpr (std::is_same_v<Held, Null>)
                return 0.0;
            else if constexpr (std::is_same_v<Held, bool>)
                return held ? 1.0 : 0.0;
            else if constexpr (std::is_same_v<Held, double>)
                return held;
            else if constexpr (std::is_same_v<Held, std::string>)
                return js::number_from_string(held);
            else if constexpr (std::is_same_v<Held, BigInt>)
                throw js::NamedError("TypeError", "Cannot convert a BigInt value to a number");
            else if constexpr (std::is_same_v<Held, DynamicFunction>)
                return std::numeric_limits<double>::quiet_NaN();
            else
                return js::number_from_string(to_string(value));
        },
        value.storage());
}

namespace detail {
/** The string an element contributes to `join` and to an array's ToString. */
template <typename T> [[nodiscard]] std::string join_part(const T& element) {
    if constexpr (std::is_same_v<T, std::string>)
        return element;
    else if constexpr (std::is_same_v<T, double>)
        return js::number_to_string(element);
    else if constexpr (std::is_same_v<T, Value>)
        return is_nullish(element) ? std::string() : to_string(element);
    else if constexpr (std::is_same_v<T, ObjectRef>)
        return element ? to_string(Value(element)) : std::string();
    else
        return to_string(box(element));
}
} // namespace detail

/** `Array.prototype.join`. */
template <typename T>
[[nodiscard]] std::string array_join(const Array<T>& values, const std::string& separator = ",") {
    return js::array_join(values, separator,
                          [](const T& element) { return detail::join_part(element); });
}

/** ToString. */
[[nodiscard]] inline std::string to_string(const Value& value) {
    return std::visit(
        [&](const auto& held) -> std::string {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined>)
                return "undefined";
            else if constexpr (std::is_same_v<Held, Null>)
                return "null";
            else if constexpr (std::is_same_v<Held, bool>)
                return held ? "true" : "false";
            else if constexpr (std::is_same_v<Held, double>)
                return js::number_to_string(held);
            else if constexpr (std::is_same_v<Held, std::string>)
                return held;
            else if constexpr (std::is_same_v<Held, BigInt>)
                return held.to_string();
            else if constexpr (std::is_same_v<Held, ObjectRef>) {
                if (const auto* error = error_object(value))
                    return js::error_to_string(error->name, error->message);
                return "[object Object]";
            } else if constexpr (std::is_same_v<Held, Array<Value>>)
                return array_join(held);
            else
                throw Unsupported("A function's string form is its source text, which this "
                                  "runtime does not keep.");
        },
        value.storage());
}

[[nodiscard]] inline std::string to_string(double value) { return js::number_to_string(value); }
[[nodiscard]] inline std::string to_string(bool value) { return value ? "true" : "false"; }
[[nodiscard]] inline std::string to_string(const std::string& value) { return value; }
[[nodiscard]] inline std::string to_string(const BigInt& value) { return value.to_string(); }

namespace detail {
/** A ToPrimitive operand of `+` and the relational operators: objects read as strings. */
[[nodiscard]] inline Value primitive(const Value& value) {
    if (value.is<ObjectRef>() || value.is<Array<Value>>() || value.is<DynamicFunction>())
        return Value(to_string(value));
    return value;
}

[[noreturn]] inline void mixed_bigint() {
    throw js::NamedError("TypeError", "Cannot mix BigInt and other types, use explicit conversions");
}
} // namespace detail

/** `left + right`. */
[[nodiscard]] inline Value add(const Value& left, const Value& right) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    if (l.is<std::string>() || r.is<std::string>())
        return Value(js::concat(to_string(l), to_string(r)));
    const auto* lb = l.get_if<BigInt>();
    const auto* rb = r.get_if<BigInt>();
    if (lb && rb)
        return Value(*lb + *rb);
    if (lb || rb)
        detail::mixed_bigint();
    return Value(to_number(l) + to_number(r));
}

/** `-`, `*`, `/`, `%` and `**` over dynamic operands: BigInt with BigInt, else numbers. */
template <typename Numbers, typename BigInts>
[[nodiscard]] Value arithmetic(const Value& left, const Value& right, Numbers numbers,
                               BigInts bigints) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    const auto* lb = l.get_if<BigInt>();
    const auto* rb = r.get_if<BigInt>();
    if (lb && rb)
        return Value(bigints(*lb, *rb));
    if (lb || rb)
        detail::mixed_bigint();
    return Value(numbers(to_number(l), to_number(r)));
}

/** IsLessThan: empty where an operand is NaN (`undefined` in the specification). */
[[nodiscard]] inline std::optional<bool> less_than(const Value& left, const Value& right) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    const auto* ls = l.get_if<std::string>();
    const auto* rs = r.get_if<std::string>();
    if (ls && rs)
        return js::string_code_units(*ls) < js::string_code_units(*rs);
    const auto* lb = l.get_if<BigInt>();
    const auto* rb = r.get_if<BigInt>();
    if (lb && rb)
        return *lb < *rb;
    if (lb || rb)
        throw Unsupported("Comparing a BigInt with another type is not represented.");
    const double a = to_number(l), b = to_number(r);
    if (std::isnan(a) || std::isnan(b))
        return std::nullopt;
    return a < b;
}

/** `<`, `<=`, `>`, `>=` over strings: UTF-16 code unit order. */
[[nodiscard]] inline bool string_less(const std::string& left, const std::string& right) {
    return js::string_code_units(left) < js::string_code_units(right);
}

[[nodiscard]] inline bool less(const Value& left, const Value& right) {
    return less_than(left, right).value_or(false);
}
[[nodiscard]] inline bool greater(const Value& left, const Value& right) {
    return less_than(right, left).value_or(false);
}
[[nodiscard]] inline bool less_equal(const Value& left, const Value& right) {
    const auto result = less_than(right, left);
    return result.has_value() && !*result;
}
[[nodiscard]] inline bool greater_equal(const Value& left, const Value& right) {
    const auto result = less_than(left, right);
    return result.has_value() && !*result;
}

/** `==`. */
[[nodiscard]] inline bool loose_equals(const Value& left, const Value& right) {
    if (left.storage().index() == right.storage().index())
        return left == right;
    if (is_nullish(left) || is_nullish(right))
        return is_nullish(left) && is_nullish(right);
    if (left.is<bool>())
        return loose_equals(Value(to_number(left)), right);
    if (right.is<bool>())
        return loose_equals(left, Value(to_number(right)));
    const bool left_primitive = left.is<double>() || left.is<std::string>() || left.is<BigInt>();
    const bool right_primitive =
        right.is<double>() || right.is<std::string>() || right.is<BigInt>();
    if (left_primitive && right_primitive) {
        if (left.is<BigInt>() || right.is<BigInt>())
            throw Unsupported("Loose equality of a BigInt with another type is not represented.");
        return to_number(left) == to_number(right);
    }
    if (left_primitive)
        return loose_equals(left, detail::primitive(right));
    if (right_primitive)
        return loose_equals(detail::primitive(left), right);
    return false;
}

// ── property access through dynamic values ───────────────────────────

namespace detail {
[[nodiscard]] inline std::optional<std::size_t> field_index(const Layout& layout,
                                                            std::string_view key) {
    for (std::size_t index = 0; index < layout.fields.size(); ++index)
        if (layout.fields[index] == key)
            return index;
    return std::nullopt;
}

[[nodiscard]] inline bool has_method(const Layout& layout, std::string_view key) {
    return std::find(layout.methods.begin(), layout.methods.end(), key) != layout.methods.end();
}

[[noreturn]] inline void nullish_property(const Value& object, std::string_view key,
                                          const char* verb) {
    throw js::NamedError("TypeError", "Cannot " + std::string(verb) + " properties of " +
                                          to_string(object) + " (" + verb + "ing '" +
                                          std::string(key) + "')");
}

[[nodiscard]] inline std::optional<std::size_t> index_key(std::string_view key) {
    if (key.empty() || key.size() > 10 || (key.size() > 1 && key[0] == '0'))
        return std::nullopt;
    std::size_t index = 0;
    for (const char digit : key) {
        if (digit < '0' || digit > '9')
            return std::nullopt;
        index = index * 10 + static_cast<std::size_t>(digit - '0');
    }
    return index;
}

[[noreturn]] inline void unrepresented_member(const char* receiver, std::string_view key) {
    throw Unsupported("A dynamic read of '" + std::string(key) + "' on " + receiver +
                      " is not represented.");
}
} // namespace detail

/** `object[key]` for a string key. */
[[nodiscard]] inline Value get(const Value& object, std::string_view key) {
    if (is_nullish(object))
        detail::nullish_property(object, key, "read");
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const auto& layout = *(*reference)->layout;
        if (const auto field = detail::field_index(layout, key))
            return layout.get(**reference, *field, Read::identity);
        if (detail::has_method(layout, key) || js::object_prototype_has_property(key))
            detail::unrepresented_member("an object's prototype", key);
        return Value();
    }
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (key == "length")
            return Value(js::array_length(*values));
        if (const auto index = detail::index_key(key))
            return *index < values->size() ? (*values)[*index] : Value();
        detail::unrepresented_member("an array", key);
    }
    if (const auto* text = object.get_if<std::string>()) {
        if (key == "length")
            return Value(js::string_length(*text));
        if (const auto index = detail::index_key(key)) {
            const auto unit = js::string_index(*text, static_cast<double>(*index));
            return unit.has_value() ? Value(*unit) : Value();
        }
        detail::unrepresented_member("a string", key);
    }
    detail::unrepresented_member(type_name(object) == "function" ? "a function" : "a primitive",
                                 key);
}

/** `object[key] = value` for a string key; the closed world adds no property. */
inline Value set(const Value& object, std::string_view key, Value value) {
    if (is_nullish(object))
        detail::nullish_property(object, key, "set");
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const auto& layout = *(*reference)->layout;
        if (const auto field = detail::field_index(layout, key)) {
            layout.set(**reference, *field, value);
            return value;
        }
        throw Unsupported("Adding property '" + std::string(key) +
                          "' to an object whose layout lacks it is not represented.");
    }
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (const auto index = detail::index_key(key)) {
            auto storage = *values;
            if (*index < storage.size())
                storage[*index] = value;
            else if (*index == storage.size())
                storage.push_back(value);
            else
                throw Unsupported("A write past an array's end leaves holes, which its storage "
                                  "does not represent.");
            return value;
        }
        throw Unsupported("Setting '" + std::string(key) + "' on an array is not represented.");
    }
    throw js::NamedError("TypeError", "Cannot create property '" + std::string(key) + "' on " +
                                          type_name(object));
}

/** A property key: an array index stays a number, anything else is its string. */
[[nodiscard]] inline std::string property_key(const Value& key) { return to_string(key); }

/** `object[key]`. */
[[nodiscard]] inline Value get_element(const Value& object, const Value& key) {
    return get(object, property_key(key));
}

/** `object[key] = value`. */
inline Value set_element(const Value& object, const Value& key, Value value) {
    return set(object, property_key(key), std::move(value));
}

/** `key in object`. */
[[nodiscard]] inline bool has_property(const Value& object, const Value& key) {
    const std::string name = property_key(key);
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const auto& layout = *(*reference)->layout;
        return detail::field_index(layout, name).has_value() || detail::has_method(layout, name) ||
               js::object_prototype_has_property(name);
    }
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (name == "length")
            return true;
        if (const auto index = detail::index_key(name))
            return *index < values->size();
        throw Unsupported("'in' over an array's prototype members is not represented.");
    }
    throw js::NamedError("TypeError", "Cannot use 'in' operator to search for '" + name +
                                          "' in " + to_string(object));
}

/** `object instanceof C`, C's layouts and its subclasses' given (closed world). */
[[nodiscard]] inline bool is_instance(const ObjectRef& object,
                                      std::initializer_list<std::uint32_t> layouts) {
    return object && std::find(layouts.begin(), layouts.end(), object->layout->id) != layouts.end();
}
[[nodiscard]] inline bool is_instance(const Value& value,
                                      std::initializer_list<std::uint32_t> layouts) {
    const auto* object = value.get_if<ObjectRef>();
    return object && is_instance(*object, layouts);
}

/** A call through a dynamic value. */
[[nodiscard]] inline Value call(const Value& callee, Array<Value> arguments) {
    const auto* function = callee.get_if<DynamicFunction>();
    if (!function)
        throw js::NamedError("TypeError", to_string(callee) + " is not a function");
    return (*function)(std::move(arguments));
}

// ── arrays ────────────────────────────────────────────────────────────

/** `values[index]`: past the end, undefined, which only dynamic elements hold. */
template <typename T>
[[nodiscard]] T element(const Array<T>& values, double index, const char* site) {
    if constexpr (std::is_same_v<T, Value>) {
        static_cast<void>(site);
        return js::array_has_index(values, index) ? values[js::array_index(index)] : Value();
    } else {
        return js::array_index_checked(values, index, site);
    }
}

/** The element a compound assignment reads and writes; it exists. */
template <typename T> [[nodiscard]] T& element_slot(Array<T>& values, double index, const char* site) {
    return js::array_index_checked(values, index, site);
}

/** `values[index] = value`: an index at the end appends; past it would leave holes. */
template <typename T> T set_element(Array<T> values, double index, T value) {
    if (js::array_has_index(values, index))
        values[js::array_index(index)] = value;
    else if (index == js::array_length(values))
        values.push_back(value);
    else
        throw Unsupported("A write past an array's end leaves holes, which its storage does not "
                          "represent.");
    return value;
}

/** `Array.prototype.push`: the new length. */
template <typename T>
double array_push(Array<T> values, std::type_identity_t<std::initializer_list<T>> items) {
    for (const auto& item : items)
        values.push_back(item);
    return js::array_length(values);
}

/** `Array.prototype.pop`: past the last element, undefined, which only dynamic elements hold. */
template <typename T> T array_pop(Array<T> values) {
    if (values.empty()) {
        if constexpr (std::is_same_v<T, Value>)
            return Value();
        else
            throw Unsupported("pop() of an empty array of typed elements returns undefined, which "
                              "its element storage does not hold.");
    }
    T last = values.back();
    values.pop_back();
    return last;
}

namespace detail {
/** A callback of `map`, `filter` and `forEach`, given the arguments it declares. */
template <typename R, typename... P, typename T>
R invoke_element(const Callback<R(P...)>& callback, const Array<T>& values, std::size_t index) {
    static_assert(sizeof...(P) <= 3, "An element callback takes the element, its index and the array.");
    if constexpr (sizeof...(P) == 0)
        return callback();
    else if constexpr (sizeof...(P) == 1)
        return callback(values[index]);
    else if constexpr (sizeof...(P) == 2)
        return callback(values[index], static_cast<double>(index));
    else
        return callback(values[index], static_cast<double>(index), values);
}

/** An iteration bounded by the length it started with, refusing a shrink (holes). */
template <typename T, typename Visit> void each_element(const Array<T>& values, Visit visit) {
    const std::size_t length = values.size();
    for (std::size_t index = 0; index < length; ++index) {
        if (index >= values.size())
            throw Unsupported("An array shrank while a callback iterated it, leaving holes.");
        visit(index);
    }
}
} // namespace detail

template <typename T, typename R, typename... P>
[[nodiscard]] Array<R> array_map(Array<T> values, Callback<R(P...)> callback) {
    Array<R> result;
    result.reserve(values.size());
    detail::each_element(values, [&](std::size_t index) {
        result.push_back(detail::invoke_element(callback, values, index));
    });
    return result;
}

template <typename T, typename R, typename... P>
[[nodiscard]] Array<T> array_filter(Array<T> values, Callback<R(P...)> callback) {
    Array<T> result;
    detail::each_element(values, [&](std::size_t index) {
        T element = values[index];
        if (truthy(detail::invoke_element(callback, values, index)))
            result.push_back(std::move(element));
    });
    return result;
}

template <typename T, typename R, typename... P>
void array_for_each(Array<T> values, Callback<R(P...)> callback) {
    detail::each_element(values, [&](std::size_t index) {
        static_cast<void>(detail::invoke_element(callback, values, index));
    });
}

// ── objects ───────────────────────────────────────────────────────────

/** The enumerable own keys, in JavaScript's order: array indices ascending, then creation order. */
[[nodiscard]] inline Array<std::string> object_keys(const Object& object) {
    const auto& layout = *object.layout;
    Array<std::string> keys;
    for (std::size_t index = 0; index < layout.enumerable; ++index)
        keys.push_back(std::string(layout.fields[index]));
    std::stable_sort(keys.begin(), keys.end(),
                     [](const std::string& left, const std::string& right) {
                         return js::json_property_key_less(left, right);
                     });
    return keys;
}

/** `Object.keys`. */
[[nodiscard]] inline Array<std::string> object_keys(const Value& value) {
    if (const auto* reference = value.get_if<ObjectRef>())
        return object_keys(**reference);
    if (const auto* values = value.get_if<Array<Value>>()) {
        Array<std::string> keys;
        for (std::size_t index = 0; index < values->size(); ++index)
            keys.push_back(std::to_string(index));
        return keys;
    }
    if (is_nullish(value))
        js::throw_nullish_access("Cannot convert undefined or null to object");
    throw Unsupported("Object.keys of a " + type_name(value) + " is not represented.");
}

namespace detail {
/** Each enumerable own property of an object, in key order, read for output. */
template <typename Visit> void each_property(const Object& object, Visit visit) {
    const auto& layout = *object.layout;
    for (const auto& key : object_keys(object))
        visit(key, layout.get(object, *field_index(layout, key), Read::snapshot));
}
} // namespace detail

// ── JSON.stringify ───────────────────────────────────────────────────

namespace detail {
inline void json_value(js::JsonWriter& writer, const Value& value,
                       std::vector<const void*>& open) {
    std::visit(
        [&](const auto& held) {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Null>)
                writer.null_value();
            else if constexpr (std::is_same_v<Held, bool>)
                writer.boolean(held);
            else if constexpr (std::is_same_v<Held, double>)
                writer.number(held);
            else if constexpr (std::is_same_v<Held, std::string>)
                writer.string(held);
            else if constexpr (std::is_same_v<Held, BigInt>)
                throw js::NamedError("TypeError", "Do not know how to serialize a BigInt");
            else if constexpr (std::is_same_v<Held, Undefined> ||
                               std::is_same_v<Held, DynamicFunction>)
                writer.null_value(); // An array slot; an object member is skipped first.
            else {
                const void* identity = nullptr;
                if constexpr (std::is_same_v<Held, ObjectRef>)
                    identity = held.get();
                else
                    identity = held.identity();
                if (std::find(open.begin(), open.end(), identity) != open.end())
                    throw js::NamedError("TypeError", "Converting circular structure to JSON");
                open.push_back(identity);
                if constexpr (std::is_same_v<Held, ObjectRef>) {
                    writer.begin_object();
                    each_property(*held, [&](const std::string& key, const Value& member) {
                        if (member.is<Undefined>() || member.is<DynamicFunction>())
                            return;
                        writer.key(key);
                        json_value(writer, member, open);
                    });
                    writer.end_object();
                } else {
                    writer.begin_array();
                    for (const auto& element : held)
                        json_value(writer, element, open);
                    writer.end_array();
                }
                open.pop_back();
            }
        },
        value.storage());
}
} // namespace detail

/** `JSON.stringify(value, null, indent)` of plain data. */
[[nodiscard]] inline std::string json_stringify(const Value& value, double indent = 0) {
    if (value.is<Undefined>() || value.is<DynamicFunction>())
        throw Unsupported("JSON.stringify of undefined or a function returns undefined, which a "
                          "string result does not hold.");
    js::JsonWriter writer(static_cast<int>(std::clamp(std::trunc(indent), 0.0, 10.0)));
    std::vector<const void*> open;
    detail::json_value(writer, value, open);
    return writer.take();
}

// ── console.log, as Node's util.inspect formats it ───────────────────

namespace detail {
struct Inspection {
    std::size_t indentation = 0;
    std::size_t current_depth = 0;
    std::vector<const void*> seen;
};

inline constexpr std::size_t inspect_depth = 2;
inline constexpr std::size_t break_length = 80;
inline constexpr std::size_t compact = 3;
inline constexpr std::size_t max_array_length = 100;

[[nodiscard]] inline std::size_t text_length(std::string_view text) {
    return js::string_unit_count(text);
}

[[nodiscard]] inline std::string hex_escape(char16_t unit, bool upper, std::size_t digits) {
    static constexpr char lower_digits[] = "0123456789abcdef";
    static constexpr char upper_digits[] = "0123456789ABCDEF";
    std::string text;
    for (std::size_t shift = digits; shift-- > 0;)
        text.push_back((upper ? upper_digits : lower_digits)[(unit >> (shift * 4)) & 0xFu]);
    return text;
}

/** Node's `strEscape`: a quoted string literal, control characters escaped. */
[[nodiscard]] inline std::string quote(const std::string& text) {
    char16_t quote_unit = u'\'';
    if (text.find('\'') != std::string::npos) {
        if (text.find('"') == std::string::npos)
            quote_unit = u'"';
        else if (text.find('`') == std::string::npos && text.find("${") == std::string::npos)
            quote_unit = u'`';
    }
    const auto units = js::string_code_units(text);
    std::u16string escaped;
    for (std::size_t index = 0; index < units.size(); ++index) {
        const char16_t unit = units[index];
        std::string replacement;
        if ((unit == u'\'' && quote_unit == u'\'') || unit == u'\\' || unit < 0x20u ||
            (unit > 0x7eu && unit < 0xa0u)) {
            switch (unit) {
            case u'\b': replacement = "\\b"; break;
            case u'\t': replacement = "\\t"; break;
            case u'\n': replacement = "\\n"; break;
            case u'\f': replacement = "\\f"; break;
            case u'\r': replacement = "\\r"; break;
            case u'\'': replacement = "\\'"; break;
            case u'\\': replacement = "\\\\"; break;
            default: replacement = "\\x" + hex_escape(unit, true, 2); break;
            }
        } else if (unit >= 0xd800u && unit <= 0xdfffu) {
            if (unit <= 0xdbffu && index + 1 < units.size() && units[index + 1] >= 0xdc00u &&
                units[index + 1] <= 0xdfffu) {
                escaped.push_back(unit);
                escaped.push_back(units[++index]);
                continue;
            }
            replacement = "\\u" + hex_escape(unit, false, 4);
        } else {
            escaped.push_back(unit);
            continue;
        }
        for (const char part : replacement)
            escaped.push_back(static_cast<char16_t>(part));
    }
    const std::string mark = quote_unit == u'\'' ? "'" : quote_unit == u'"' ? "\"" : "`";
    return mark + js::string_from_code_units(escaped) + mark;
}

[[nodiscard]] inline bool identifier_key(std::string_view key) {
    if (key.empty() || (key[0] >= '0' && key[0] <= '9'))
        return false;
    return std::all_of(key.begin(), key.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
               c == '_';
    });
}

[[nodiscard]] inline std::string format_number(double value) {
    return value == 0.0 && std::signbit(value) ? "-0" : js::number_to_string(value);
}

[[nodiscard]] inline std::string format_string(const std::string& text,
                                               const Inspection& context) {
    const std::size_t length = text_length(text);
    if (length > 16 && length + context.indentation + 4 > break_length) {
        std::string joined;
        std::size_t begin = 0;
        while (begin < text.size()) {
            const auto newline = text.find('\n', begin);
            const auto end = newline == std::string::npos ? text.size() : newline + 1;
            if (!joined.empty())
                joined += " +\n" + std::string(context.indentation + 2, ' ');
            joined += quote(text.substr(begin, end - begin));
            begin = end;
        }
        return joined;
    }
    return quote(text);
}

/** Node's `groupArrayElements`, for the ASCII entries this runtime measures. */
[[nodiscard]] inline std::vector<std::string> group_array_elements(
    const Inspection& context, std::vector<std::string> output, bool numbers) {
    std::size_t total_length = 0, max_length = 0;
    std::size_t output_length = output.size();
    if (max_array_length < output.size())
        --output_length;
    constexpr std::size_t separator_space = 2;
    std::vector<std::size_t> data_length(output_length);
    for (std::size_t index = 0; index < output_length; ++index) {
        if (std::any_of(output[index].begin(), output[index].end(),
                        [](char c) { return static_cast<unsigned char>(c) >= 0x7fu; }))
            throw Unsupported("console.log groups array entries by display width, which this "
                              "runtime measures for ASCII text only.");
        const std::size_t length = output[index].size();
        data_length[index] = length;
        total_length += length + separator_space;
        max_length = std::max(max_length, length);
    }
    const std::size_t actual_max = max_length + separator_space;
    if (actual_max * 3 + context.indentation < break_length &&
        (static_cast<double>(total_length) / static_cast<double>(actual_max) > 5.0 ||
         max_length <= 6)) {
        const double average_bias =
            std::sqrt(static_cast<double>(actual_max) -
                      static_cast<double>(total_length) / static_cast<double>(output.size()));
        const double biased_max = std::max(static_cast<double>(actual_max) - 3.0 - average_bias, 1.0);
        const double columns = std::min(
            {js::round_js(std::sqrt(2.5 * biased_max * static_cast<double>(output_length)) /
                          biased_max),
             std::floor(static_cast<double>(break_length - context.indentation) /
                        static_cast<double>(actual_max)),
             static_cast<double>(compact * 4), 15.0});
        if (columns <= 1.0)
            return output;
        const auto column_count = static_cast<std::size_t>(columns);
        std::vector<std::size_t> max_line_length;
        for (std::size_t column = 0; column < column_count; ++column) {
            std::size_t line_length = 0;
            for (std::size_t index = column; index < output_length; index += column_count)
                line_length = std::max(line_length, data_length[index]);
            max_line_length.push_back(line_length + separator_space);
        }
        std::vector<std::string> grouped;
        for (std::size_t row = 0; row < output_length; row += column_count) {
            const std::size_t last = std::min(row + column_count, output_length);
            std::string line;
            std::size_t index = row;
            for (; index + 1 < last; ++index) {
                const std::string cell = output[index] + ", ";
                const std::size_t width = max_line_length[index - row];
                const std::string padding(width > cell.size() ? width - cell.size() : 0, ' ');
                line += numbers ? padding + cell : cell + padding;
            }
            if (numbers) {
                const std::size_t width = max_line_length[index - row] - separator_space;
                line += std::string(width > output[index].size() ? width - output[index].size() : 0,
                                    ' ') +
                        output[index];
            } else {
                line += output[index];
            }
            grouped.push_back(std::move(line));
        }
        if (max_array_length < output.size())
            grouped.push_back(output.back());
        return grouped;
    }
    return output;
}

/** Node's `reduceToSingleString` with `compact: 3` and `breakLength: 80`. */
[[nodiscard]] inline std::string reduce_to_single_string(const Inspection& context,
                                                         std::vector<std::string> output,
                                                         const std::string& open, char close,
                                                         bool array, bool numbers,
                                                         std::size_t recurse_times) {
    const std::size_t entries = output.size();
    if (array && entries > 6)
        output = group_array_elements(context, std::move(output), numbers);
    if (context.current_depth - recurse_times < compact && entries == output.size()) {
        const std::size_t start = output.size() + context.indentation + text_length(open) + 10;
        std::size_t total = output.size() + start;
        bool below = total + output.size() <= break_length;
        for (std::size_t index = 0; below && index < output.size(); ++index) {
            total += text_length(output[index]);
            below = total <= break_length;
        }
        if (below) {
            std::string joined;
            for (std::size_t index = 0; index < output.size(); ++index)
                joined += (index == 0 ? "" : ", ") + output[index];
            if (joined.find('\n') == std::string::npos)
                return open + " " + joined + " " + close;
        }
    }
    const std::string indentation = "\n" + std::string(context.indentation, ' ');
    std::string result = open + indentation + "  ";
    for (std::size_t index = 0; index < output.size(); ++index)
        result += (index == 0 ? "" : "," + indentation + "  ") + output[index];
    return result + indentation + close;
}

[[nodiscard]] inline std::string format_value(Inspection& context, const Value& value,
                                              std::size_t recurse_times);

/** A property value, two columns deeper (`formatProperty`). */
[[nodiscard]] inline std::string format_member(Inspection& context, const Value& value,
                                               std::size_t recurse_times) {
    context.indentation += 2;
    std::string text = format_value(context, value, recurse_times);
    context.indentation -= 2;
    return text;
}

[[nodiscard]] inline std::string format_value(Inspection& context, const Value& value,
                                              std::size_t recurse_times) {
    if (const auto* text = value.get_if<std::string>())
        return format_string(*text, context);
    if (const auto* number = value.get_if<double>())
        return format_number(*number);
    if (const auto* boolean = value.get_if<bool>())
        return *boolean ? "true" : "false";
    if (const auto* bigint = value.get_if<BigInt>())
        return bigint->to_string() + "n";
    if (value.is<Undefined>())
        return "undefined";
    if (value.is<Null>())
        return "null";
    if (value.is<DynamicFunction>())
        throw Unsupported("console.log of a function prints its name, which this runtime does not "
                          "keep.");
    if (error_object(value))
        throw Unsupported("console.log of an Error prints its stack, which this runtime does not "
                          "keep.");
    const auto* values = value.get_if<Array<Value>>();
    const auto* object = value.get_if<ObjectRef>();
    const void* identity = values ? values->identity() : static_cast<const void*>(object->get());
    if (std::find(context.seen.begin(), context.seen.end(), identity) != context.seen.end())
        throw Unsupported("console.log of a circular structure is not represented.");
    const std::string class_name = object ? std::string((*object)->layout->class_name) : "";
    const std::string open = values ? "[" : class_name.empty() ? "{" : class_name + " {";
    if (values ? values->empty() : object_keys(**object).empty())
        return open + (values ? "]" : "}");
    if (recurse_times > inspect_depth)
        return values ? "[Array]" : "[" + (class_name.empty() ? std::string("Object") : class_name) + "]";
    ++recurse_times;
    context.seen.push_back(identity);
    context.current_depth = recurse_times;
    std::vector<std::string> output;
    bool numbers = true;
    if (values) {
        const std::size_t shown = std::min(values->size(), max_array_length);
        for (std::size_t index = 0; index < shown; ++index) {
            const auto& element = (*values)[index];
            numbers = numbers && (element.is<double>() || element.is<BigInt>());
            output.push_back(format_member(context, element, recurse_times));
        }
        if (values->size() > shown) {
            const std::size_t remaining = values->size() - shown;
            output.push_back("... " + std::to_string(remaining) + " more item" +
                             (remaining > 1 ? "s" : ""));
        }
    } else {
        each_property(**object, [&](const std::string& key, const Value& member) {
            output.push_back((identifier_key(key) ? key : quote(key)) + ": " +
                             format_member(context, member, recurse_times));
        });
    }
    context.seen.pop_back();
    return reduce_to_single_string(context, std::move(output), open, values ? ']' : '}',
                                   values != nullptr, numbers, recurse_times);
}
} // namespace detail

/** `util.inspect(value)` with Node's defaults. */
[[nodiscard]] inline std::string inspect(const Value& value) {
    detail::Inspection context;
    return detail::format_value(context, value, 0);
}

/** `console.log(...values)`: strings as they are, every other value inspected, on stdout. */
inline void console_log(std::initializer_list<Value> values) {
    std::string line;
    bool first = true;
    for (const auto& value : values) {
        if (first && values.size() > 1) {
            if (const auto* format = value.get_if<std::string>()) {
                for (std::size_t index = 0; index + 1 < format->size(); ++index)
                    if ((*format)[index] == '%' &&
                        std::string_view("sjdOoifc%").find((*format)[index + 1]) !=
                            std::string_view::npos)
                        throw Unsupported("console.log format specifiers are not represented.");
            }
        }
        if (!first)
            line += ' ';
        first = false;
        const auto* text = value.get_if<std::string>();
        line += text ? *text : inspect(value);
    }
    line += '\n';
    std::fwrite(line.data(), 1, line.size(), stdout);
}

// ── exceptions ────────────────────────────────────────────────────────

/** A thrown JavaScript value; its `what()` is the uncaught report's text. */
class Thrown final : public std::exception {
public:
    explicit Thrown(Value thrown)
        : value(std::move(thrown)),
          text(value.is<std::string>() || error_object(value) ? to_string(value)
                                                              : describe(value)) {}
    const char* what() const noexcept override { return text.c_str(); }
    Value value;
    std::string text;

private:
    static std::string describe(const Value& value) {
        try {
            return inspect(value);
        } catch (const Unsupported&) {
            return "a " + type_name(value);
        }
    }
};

/** `throw value`. */
[[noreturn]] inline void throw_value(Value value) { throw Thrown(std::move(value)); }

/**
 * The value a source `catch` binds: a thrown value as it was thrown, a native
 * error (a TypeError of a null read) as an Error object. A control transfer,
 * an unsupported operation and a broken invariant are no JavaScript exception
 * and propagate.
 */
[[nodiscard]] inline Value caught(const std::exception_ptr& error) {
    try {
        std::rethrow_exception(error);
    } catch (const Thrown& thrown) {
        return thrown.value;
    } catch (const js::AbruptCompletion&) {
        throw;
    } catch (const std::logic_error&) {
        throw;
    } catch (const js::ThrownString& thrown) {
        return Value(thrown.value);
    } catch (const js::NamedError& native) {
        return Value(make_error(native.name, native.what()));
    } catch (const std::exception& native) {
        return Value(make_error("Error", native.what()));
    }
}

/** Runs the program's entry; an uncaught exception is reported and fails the process. */
template <typename Entry> [[nodiscard]] int run(Entry entry) {
    try {
        entry();
    } catch (...) {
        std::fflush(stdout);
        return report_uncaught_error(std::current_exception());
    }
    std::fflush(stdout);
    return 0;
}

} // namespace bbl::ir
