#pragma once

// The runtime the IR pipeline's emission spells (src/ir/emit-cpp.ts).
// Objects are dynamic first: one managed allocation with one identity and a
// runtime shape (a hidden class: property names to slots, transitions shared
// by the objects that add the same properties in the same order), read and
// written through an inline cache at each access site. A slot holds a
// `Value`; numbers, strings, booleans and BigInts whose representation is
// exact are held unboxed by the generated code and boxed at the boundary.
// Arrays, function objects, thrown errors, strings and cycle collection are
// bbl::js's own.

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
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

namespace bbl::ir {

using js::Array;
using js::BigInt;
using js::Callback;
using js::Null;
using js::Undefined;

class Value;
struct Object;
struct Class;
class Shape;
/** A reference to an object; empty only inside a `Value` being built. */
using ObjectRef = std::shared_ptr<Object>;
/** A function object: called with its receiver (`this`) and its arguments. */
using Function = Callback<Value(Value, Array<Value>)>;

/**
 * What emission spelled but this runtime does not represent for the value
 * met at run time. It is no JavaScript exception: a source `catch` never
 * receives it, and it ends the program as an uncaught error.
 */
class Unsupported final : public std::logic_error {
public:
    using std::logic_error::logic_error;
};

/**
 * An array's hole (`[1, , 3]`, a write past the end, `delete xs[i]`): an
 * element slot that holds nothing. A read sees undefined; `in`, the
 * callbacks of `forEach`, `map` and `filter`, and `console.log` see a hole.
 * It never leaves an array.
 */
struct Hole {
    friend bool operator==(Hole, Hole) = default;
};

class Value {
public:
    using Storage = std::variant<Undefined, Null, bool, double, std::string, BigInt, ObjectRef,
                                 Array<Value>, Function, Hole>;

    Value() = default;
    explicit Value(Undefined) {}
    explicit Value(Null) : storage_(Null{}) {}
    explicit Value(bool value) : storage_(value) {}
    explicit Value(double value) : storage_(value) {}
    explicit Value(std::string value) : storage_(std::move(value)) {}
    explicit Value(const char*) = delete;
    explicit Value(BigInt value) : storage_(std::move(value)) {}
    explicit Value(ObjectRef value) {
        if (!value)
            throw std::logic_error("An object value without its object.");
        storage_ = std::move(value);
    }
    explicit Value(Array<Value> value) : storage_(std::move(value)) {}
    explicit Value(Hole) : storage_(Hole{}) {}
    explicit Value(Function value) {
        if (!value)
            throw std::logic_error("A function value without its function.");
        storage_ = std::move(value);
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
                if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Null> ||
                              std::is_same_v<Held, Hole>)
                    return true;
                else
                    return held == *other;
            },
            left.storage_);
    }

private:
    Storage storage_;
};

/**
 * A `let`, `const` or class binding a closure or a function may read before
 * its declaration runs: reading or writing it then is JavaScript's
 * ReferenceError (its temporal dead zone).
 */
template <typename T> class Binding {
public:
    Binding() = default;
    explicit Binding(T value) : value_(std::move(value)), initialized_(true) {}
    /** The bound value, to read or to write. */
    [[nodiscard]] T& ref(const char* name) {
        if (!initialized_)
            throw js::NamedError("ReferenceError",
                                 std::string("Cannot access '") + name + "' before initialization");
        return value_;
    }
    /** The declaration's run: the binding's first value. */
    void init(T value) {
        value_ = std::move(value);
        initialized_ = true;
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(value_); }

private:
    T value_{};
    bool initialized_ = false;
};

// ── shapes, classes, objects ─────────────────────────────────────────

/** A method of a class, called with the receiver and the arguments as dynamic values. */
using MethodThunk = Value (*)(const Value& self, Array<Value> arguments);

struct Method {
    std::string_view name;
    MethodThunk thunk;
};

/** An accessor a class defines: its getter and its setter, either absent (null). */
struct Accessor {
    std::string_view name;
    MethodThunk get;
    MethodThunk set;
};

/** A class: its instances' prototype chain, as the methods and accessors each class defines. */
struct Class {
    std::string_view name;
    const Class* base;
    std::vector<Method> methods;
    std::vector<Accessor> accessors;
};

/** The accessor `key` an instance of `cls` runs: its class's or the nearest base's. */
[[nodiscard]] inline const Accessor* find_accessor(const Class* cls, std::string_view key) {
    for (; cls; cls = cls->base)
        for (const auto& accessor : cls->accessors)
            if (accessor.name == key)
                return &accessor;
    return nullptr;
}

/** The method `key` an instance of `cls` runs: its class's or the nearest base's. */
[[nodiscard]] inline const Method* find_method(const Class* cls, std::string_view key) {
    for (; cls; cls = cls->base)
        for (const auto& method : cls->methods)
            if (method.name == key)
                return &method;
    return nullptr;
}

[[nodiscard]] inline bool derives(const Class* cls, const Class& from) {
    for (; cls; cls = cls->base)
        if (cls == &from)
            return true;
    return false;
}

/**
 * A hidden class: an object's own properties, in the order they were
 * added, each with its slot. Objects of one class that add the same
 * properties in the same order share their shapes; shapes live as long as
 * the program.
 */
class Shape {
public:
    struct Property {
        std::string key;
        bool enumerable;
        /** An own accessor: its slot holds the getter and the setter (`accessor_pair`). */
        bool accessor = false;
        friend bool operator==(const Property&, const Property&) = default;
    };

    Shape(const Shape&) = delete;
    Shape& operator=(const Shape&) = delete;

    /** The shape every object of `cls` starts with; null is an object literal's. */
    [[nodiscard]] static const Shape& root(const Class* cls) {
        static std::map<const Class*, std::unique_ptr<Shape>> roots;
        auto& root = roots[cls];
        if (!root)
            root.reset(new Shape(cls, {}));
        return *root;
    }

    /** The shape this one transitions to when a property is added. */
    [[nodiscard]] const Shape& with(std::string_view key, bool enumerable = true,
                                    bool accessor = false) const {
        const Property added{std::string(key), enumerable, accessor};
        for (const auto& [property, shape] : transitions_)
            if (property == added)
                return *shape;
        auto properties = properties_;
        properties.push_back(added);
        transitions_.emplace_back(added,
                                  std::unique_ptr<Shape>(new Shape(class_, std::move(properties))));
        return *transitions_.back().second;
    }

    /**
     * An object's own copy of this shape, once a property is deleted or
     * redefined: no transition reaches it and no inline cache keeps it.
     */
    [[nodiscard]] std::unique_ptr<Shape> dictionary() const {
        auto copy = std::unique_ptr<Shape>(new Shape(class_, properties_));
        copy->dictionary_ = true;
        return copy;
    }

    [[nodiscard]] bool is_dictionary() const { return dictionary_; }
    /** A dictionary shape's own properties, which its object changes in place. */
    [[nodiscard]] std::vector<Property>& dictionary_properties() {
        if (!dictionary_)
            throw std::logic_error("Only a dictionary shape changes in place.");
        return properties_;
    }

    /** The shape of a literal's properties, added in order. */
    [[nodiscard]] static const Shape& literal(std::initializer_list<std::string_view> keys) {
        const Shape* shape = &root(nullptr);
        for (const auto key : keys)
            shape = &shape->with(key);
        return *shape;
    }

    [[nodiscard]] std::optional<std::uint32_t> find(std::string_view key) const {
        for (std::size_t slot = 0; slot < properties_.size(); ++slot)
            if (properties_[slot].key == key)
                return static_cast<std::uint32_t>(slot);
        return std::nullopt;
    }

    [[nodiscard]] const std::vector<Property>& properties() const { return properties_; }
    [[nodiscard]] const Class* owner() const { return class_; }

private:
    Shape(const Class* cls, std::vector<Property> properties)
        : class_(cls), properties_(std::move(properties)) {}

    const Class* class_;
    std::vector<Property> properties_;
    mutable std::vector<std::pair<Property, std::unique_ptr<Shape>>> transitions_;
    bool dictionary_ = false;
};

/** An object: its shape and a slot per property the shape names. */
struct Object {
    Object(const Shape& object_shape, std::vector<Value> values)
        : shape(&object_shape), slots(std::move(values)) {}
    const Shape* shape;
    std::vector<Value> slots;
    /** The object's own shape once it is in dictionary mode; `shape` points to it. */
    std::unique_ptr<Shape> dictionary;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(slots); }

    /** The object's properties, in its own shape from now on. */
    std::vector<Shape::Property>& own_properties() {
        if (!dictionary) {
            dictionary = shape->dictionary();
            shape = dictionary.get();
        }
        return dictionary->dictionary_properties();
    }
};

/** A literal: its properties' values, in the order of its shape. */
[[nodiscard]] inline Value make_object(const Shape& shape, std::initializer_list<Value> values) {
    if (values.size() != shape.properties().size())
        throw std::logic_error("An object literal gives one value per property of its shape.");
    return Value(js::make_gc_shared<Object>(shape, std::vector<Value>(values)));
}

/** A new instance of `cls`, before its constructor adds its properties. */
[[nodiscard]] inline Value make_instance(const Class& cls) {
    return Value(js::make_gc_shared<Object>(Shape::root(&cls), std::vector<Value>{}));
}

/** The class an object was created as, or null for a literal or another value. */
[[nodiscard]] inline const Class* class_of(const Value& value) {
    const auto* object = value.get_if<ObjectRef>();
    return object ? (*object)->shape->owner() : nullptr;
}

/** `value instanceof cls`: the class chain of the object's class. */
[[nodiscard]] inline bool instance_of(const Value& value, const Class& cls) {
    return derives(class_of(value), cls);
}

/** A read's inline cache: the shape last seen at the site and its property's slot. */
struct PropertyCache {
    const Shape* shape = nullptr;
    /** For a write that added the property: the shape it transitioned to. */
    const Shape* next = nullptr;
    std::uint32_t slot = 0;
};

/** A method call's inline cache: the shape last seen and what it called. */
struct MethodCache {
    const Shape* shape = nullptr;
    /** The class method, or null where the call reads an own property holding a function. */
    MethodThunk thunk = nullptr;
    std::uint32_t slot = 0;
};

// ── builtin errors ────────────────────────────────────────────────────

inline const Class error_class{"Error", nullptr, {}, {}};
inline const Class type_error_class{"TypeError", &error_class, {}, {}};
inline const Class range_error_class{"RangeError", &error_class, {}, {}};

/** `new Error(message)` and its subclasses: own `message` and `name`, neither enumerable. */
[[nodiscard]] inline Value make_error(std::string_view name, std::string message) {
    const Class& cls = name == "TypeError"    ? type_error_class
                       : name == "RangeError" ? range_error_class
                                              : error_class;
    const Shape& shape = Shape::root(&cls).with("message", false).with("name", false);
    return Value(js::make_gc_shared<Object>(
        shape, std::vector<Value>{Value(std::move(message)), Value(std::string(name))}));
}

[[nodiscard]] inline bool is_error(const Value& value) { return instance_of(value, error_class); }

// ── conversions between unboxed values and Value ─────────────────────

[[nodiscard]] inline Value box(const Value& value) { return value; }
[[nodiscard]] inline Value box(double value) { return Value(value); }
[[nodiscard]] inline Value box(bool value) { return Value(value); }
[[nodiscard]] inline Value box(std::string value) { return Value(std::move(value)); }
[[nodiscard]] inline Value box(BigInt value) { return Value(std::move(value)); }

[[nodiscard]] inline std::string type_name(const Value& value) {
    return std::visit(
        [](const auto& held) -> std::string {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Hole>)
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

/**
 * The unboxed value of a representation the analysis proved exact. Another
 * value there is a broken invariant, never converted silently.
 */
template <typename T> [[nodiscard]] T unbox(const Value& value) {
    static_assert(std::is_same_v<T, double> || std::is_same_v<T, bool> ||
                      std::is_same_v<T, std::string> || std::is_same_v<T, BigInt>,
                  "Only numbers, strings, booleans and BigInts are held unboxed.");
    if (const auto* held = value.get_if<T>())
        return *held;
    const char* expected = std::is_same_v<T, double>        ? "number"
                           : std::is_same_v<T, bool>        ? "boolean"
                           : std::is_same_v<T, std::string> ? "string"
                                                            : "bigint";
    throw std::logic_error(std::string("A value whose representation is ") + expected +
                           " holds a " + type_name(value) + ".");
}

/** A defaulted parameter's argument: absent where it is undefined, else held as `T`. */
template <typename T> [[nodiscard]] std::optional<T> present(const Value& value) {
    if (value.is<Undefined>())
        return std::nullopt;
    if constexpr (std::is_same_v<T, Value>)
        return value;
    else
        return unbox<T>(value);
}

/** A library position argument whose undefined is the end (`endsWith`, `slice`'s end). */
[[nodiscard]] inline double end_position(const Value& value);

/** The argument at `index` of a dynamic call; undefined past the given ones. */
[[nodiscard]] inline Value argument(const Array<Value>& arguments, std::size_t index) {
    return index < arguments.size() ? arguments[index] : Value();
}

// ── JavaScript operations over Value ─────────────────────────────────

[[nodiscard]] inline bool truthy(bool value) { return value; }
[[nodiscard]] inline bool truthy(double value) { return js::number_truthy(value); }
[[nodiscard]] inline bool truthy(const std::string& value) { return !value.empty(); }
[[nodiscard]] inline bool truthy(const BigInt& value) { return !value.is_zero(); }
[[nodiscard]] inline bool truthy(const Value& value) {
    return std::visit(
        [](const auto& held) {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Null> ||
                          std::is_same_v<Held, Hole>)
                return false;
            else if constexpr (std::is_same_v<Held, bool> || std::is_same_v<Held, double> ||
                               std::is_same_v<Held, std::string> || std::is_same_v<Held, BigInt>)
                return truthy(held);
            else
                return true;
        },
        value.storage());
}

[[nodiscard]] inline bool is_nullish(const Value& value) {
    return value.is<Undefined>() || value.is<Null>() || value.is<Hole>();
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
            if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Function> ||
                          std::is_same_v<Held, Hole>)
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
            else
                return js::number_from_string(to_string(value));
        },
        value.storage());
}

namespace detail {
[[nodiscard]] inline std::optional<std::size_t> own_slot(const Object& object,
                                                         std::string_view key) {
    return object.shape->find(key);
}
} // namespace detail

/** `Array.prototype.join`; null and undefined elements join as empty strings. */
[[nodiscard]] inline std::string array_join(const Array<Value>& values,
                                            const std::string& separator = ",") {
    return js::array_join(values, separator, [](const Value& element) {
        return is_nullish(element) ? std::string() : to_string(element);
    });
}

/** ToString. */
[[nodiscard]] inline std::string to_string(const Value& value) {
    return std::visit(
        [&](const auto& held) -> std::string {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Hole>)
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
                if (is_error(value)) {
                    const auto message = detail::own_slot(*held, "message");
                    const auto name = detail::own_slot(*held, "name");
                    return js::error_to_string(name ? to_string(held->slots[*name]) : "Error",
                                               message ? to_string(held->slots[*message]) : "");
                }
                return "[object Object]";
            } else if constexpr (std::is_same_v<Held, Array<Value>>)
                return array_join(held);
            else
                throw Unsupported("A function's string form is its source text, which this runtime "
                                  "does not keep.");
        },
        value.storage());
}

[[nodiscard]] inline std::string to_string(double value) { return js::number_to_string(value); }
[[nodiscard]] inline std::string to_string(bool value) { return value ? "true" : "false"; }
[[nodiscard]] inline std::string to_string(const BigInt& value) { return value.to_string(); }

[[nodiscard]] inline double end_position(const Value& value) {
    return value.is<Undefined>() ? std::numeric_limits<double>::infinity() : to_number(value);
}

/** `Number.isFinite`, `Number.isNaN`, `Number.isInteger`, `Number.isSafeInteger`: no conversion. */
[[nodiscard]] inline bool number_is_finite(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && std::isfinite(*number);
}
[[nodiscard]] inline bool number_is_nan(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && std::isnan(*number);
}
[[nodiscard]] inline bool number_is_integer(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && js::number_is_integer(*number);
}
[[nodiscard]] inline bool number_is_safe_integer(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && js::number_is_safe_integer(*number);
}
/** The global `isFinite` and `isNaN`: of the value's ToNumber. */
[[nodiscard]] inline bool is_finite(const Value& value) { return std::isfinite(to_number(value)); }
[[nodiscard]] inline bool is_nan(const Value& value) { return std::isnan(to_number(value)); }
/** `Array.isArray`. */
[[nodiscard]] inline bool is_array(const Value& value) { return value.is<Array<Value>>(); }

namespace detail {
/** A ToPrimitive operand of `+` and the relational operators: objects read as strings. */
[[nodiscard]] inline Value primitive(const Value& value) {
    if (value.is<ObjectRef>() || value.is<Array<Value>>() || value.is<Function>())
        return Value(to_string(value));
    return value;
}

[[noreturn]] inline void mixed_bigint() {
    throw js::NamedError("TypeError",
                         "Cannot mix BigInt and other types, use explicit conversions");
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

/** `<`, `<=`, `>`, `>=` over strings: UTF-16 code unit order. */
[[nodiscard]] inline bool string_less(const std::string& left, const std::string& right) {
    return js::string_code_units(left) < js::string_code_units(right);
}

/** IsLessThan: empty where an operand is NaN (`undefined` in the specification). */
[[nodiscard]] inline std::optional<bool> less_than(const Value& left, const Value& right) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    const auto* ls = l.get_if<std::string>();
    const auto* rs = r.get_if<std::string>();
    if (ls && rs)
        return string_less(*ls, *rs);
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

// ── calls ─────────────────────────────────────────────────────────────

/** A call of a function value with its receiver (`this`) and its arguments. */
[[nodiscard]] inline Value call(const Value& callee, const Value& self, Array<Value> arguments) {
    const auto* function = callee.get_if<Function>();
    if (!function)
        throw js::NamedError("TypeError", type_of(callee) + " is not a function");
    return (*function)(self, std::move(arguments));
}

/** The function value a read of a class method yields: one per method, so it keeps one identity. */
[[nodiscard]] inline Value method_value(const Method& method) {
    static std::map<const Method*, Value> made;
    auto found = made.find(&method);
    if (found == made.end()) {
        const MethodThunk thunk = method.thunk;
        found =
            made.emplace(&method,
                         Value(Function(js::make_closure(
                             std::tuple<MethodThunk>{thunk},
                             [](auto& environment, Value self, Array<Value> arguments) -> Value {
                                 return std::get<0>(environment)(self, std::move(arguments));
                             }))))
                .first;
    }
    return found->second;
}

// ── property access ───────────────────────────────────────────────────

namespace detail {
[[noreturn]] inline void nullish_property(const Value& object, std::string_view key,
                                          const char* verb) {
    throw js::NamedError("TypeError", "Cannot " + std::string(verb) + " properties of " +
                                          to_string(object) + " (" + verb + "ing '" +
                                          std::string(key) + "')");
}

/** An array index key: canonical decimal digits. */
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
    throw Unsupported("A read of '" + std::string(key) + "' on " + receiver +
                      " is not represented.");
}

/**
 * A key read on a primitive, an array or a function that none of its own
 * properties holds: a member of its prototype (`members`) is not
 * represented; Object.prototype's is its function; any other is undefined.
 */
[[nodiscard]] inline Value prototype_read(const char* receiver,
                                          std::initializer_list<std::string_view> members,
                                          std::string_view key);

/** What reading an element slot gives: a hole reads undefined. */
[[nodiscard]] inline Value read_slot(const Value& slot) { return slot.is<Hole>() ? Value() : slot; }

/**
 * A member of `Object.prototype` read as a value (`o.toString`): its
 * function, one per name. `toString`, `hasOwnProperty` and `valueOf` run;
 * calling another refuses.
 */
[[nodiscard]] inline Value object_prototype_member(std::string_view key);

/** An array element; past the end or at a hole, undefined. */
[[nodiscard]] inline Value array_element(const Array<Value>& values, double index) {
    return js::array_has_index(values, index) ? read_slot(values[js::array_index(index)]) : Value();
}

/** An array element write: past the end, the slots between are holes. */
inline void store_element(Array<Value> values, double index, const Value& value) {
    if (js::array_has_index(values, index)) {
        values[js::array_index(index)] = value;
        return;
    }
    const auto position = js::array_length_value(index);
    while (values.size() < position)
        values.push_back(Value(Hole{}));
    values.push_back(value);
}

/** The getter and the setter an own accessor's slot holds. */
[[nodiscard]] inline Value accessor_pair(Value get, Value set) {
    return Value(Array<Value>{std::move(get), std::move(set)});
}

/** A read of an own accessor: its getter's result, undefined without one. */
[[nodiscard]] inline Value read_accessor(const Value& object, const Value& pair) {
    const auto& halves = *pair.get_if<Array<Value>>();
    return halves[0].is<Function>() ? call(halves[0], object, {}) : Value();
}

/** A write of an own accessor: its setter's call, a TypeError without one. */
inline void write_accessor(const Value& object, std::string_view key, const Value& pair,
                           const Value& value) {
    const auto& halves = *pair.get_if<Array<Value>>();
    if (!halves[1].is<Function>())
        throw js::NamedError("TypeError", "Cannot set property " + std::string(key) +
                                              " of #<Object> which has only a getter");
    static_cast<void>(call(halves[1], object, Array<Value>{value}));
}

/** A class accessor's run: its getter, or its setter with `value`. */
[[nodiscard]] inline Value read_class_accessor(const Value& object, const Accessor& accessor) {
    return accessor.get ? accessor.get(object, {}) : Value();
}
inline void write_class_accessor(const Value& object, const Accessor& accessor,
                                 const Value& value) {
    if (!accessor.set)
        throw js::NamedError("TypeError", "Cannot set property " + std::string(accessor.name) +
                                              " which has only a getter");
    static_cast<void>(accessor.set(object, Array<Value>{value}));
}
} // namespace detail

/** The value of an own property: its slot, or its getter's result for an accessor. */
[[nodiscard]] inline Value own_value(const Value& object, const Object& target,
                                     std::uint32_t slot) {
    return target.shape->properties()[slot].accessor
               ? detail::read_accessor(object, target.slots[slot])
               : target.slots[slot];
}

/**
 * `object.key`, the cached shape's data slot first; then the class chain's
 * accessors, as the prototype chain holds them; then the object's own
 * properties. A missing property is undefined, a class method its function
 * value. A cache keeps only a data slot of a shared shape.
 */
[[nodiscard]] inline Value get(const Value& object, std::string_view key, PropertyCache& cache) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (target.shape == cache.shape && cache.next == nullptr)
            return target.slots[cache.slot];
        if (const auto* accessor = find_accessor(target.shape->owner(), key))
            return detail::read_class_accessor(object, *accessor);
        if (const auto slot = target.shape->find(key)) {
            if (target.shape->properties()[*slot].accessor)
                return detail::read_accessor(object, target.slots[*slot]);
            if (!target.shape->is_dictionary())
                cache = {target.shape, nullptr, *slot};
            return target.slots[*slot];
        }
        if (const auto* method = find_method(target.shape->owner(), key))
            return method_value(*method);
        if (js::object_prototype_has_property(key))
            return detail::object_prototype_member(key);
        return Value();
    }
    if (is_nullish(object))
        detail::nullish_property(object, key, "read");
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (key == "length")
            return Value(js::array_length(*values));
        if (const auto index = detail::index_key(key))
            return detail::array_element(*values, static_cast<double>(*index));
        return detail::prototype_read("an array",
                                      {"at",        "concat",     "copyWithin",     "entries",
                                       "every",     "fill",       "filter",         "find",
                                       "findIndex", "findLast",   "findLastIndex",  "flat",
                                       "flatMap",   "forEach",    "includes",       "indexOf",
                                       "join",      "keys",       "lastIndexOf",    "map",
                                       "pop",       "push",       "reduce",         "reduceRight",
                                       "reverse",   "shift",      "slice",          "some",
                                       "sort",      "splice",     "toLocaleString", "toReversed",
                                       "toSorted",  "toSpliced",  "unshift",        "values",
                                       "with",      "constructor"},
                                      key);
    }
    if (const auto* text = object.get_if<std::string>()) {
        if (key == "length")
            return Value(js::string_length(*text));
        if (const auto index = detail::index_key(key)) {
            const auto unit = js::string_index(*text, static_cast<double>(*index));
            return unit.has_value() ? Value(*unit) : Value();
        }
        return detail::prototype_read("a string",
                                      {"at",
                                       "charAt",
                                       "charCodeAt",
                                       "codePointAt",
                                       "concat",
                                       "endsWith",
                                       "includes",
                                       "indexOf",
                                       "lastIndexOf",
                                       "localeCompare",
                                       "match",
                                       "matchAll",
                                       "normalize",
                                       "padEnd",
                                       "padStart",
                                       "repeat",
                                       "replace",
                                       "replaceAll",
                                       "search",
                                       "slice",
                                       "split",
                                       "startsWith",
                                       "substr",
                                       "substring",
                                       "toLocaleLowerCase",
                                       "toLocaleUpperCase",
                                       "toLowerCase",
                                       "toString",
                                       "toUpperCase",
                                       "trim",
                                       "trimEnd",
                                       "trimStart",
                                       "valueOf",
                                       "constructor"},
                                      key);
    }
    if (object.is<Function>())
        return detail::prototype_read(
            "a function",
            {"name", "length", "call", "apply", "bind", "toString", "prototype", "constructor"},
            key);
    if (object.is<BigInt>())
        return detail::prototype_read(
            "a bigint", {"toString", "toLocaleString", "valueOf", "constructor"}, key);
    if (object.is<bool>())
        return detail::prototype_read("a boolean", {"toString", "valueOf", "constructor"}, key);
    return detail::prototype_read("a number",
                                  {"toExponential", "toFixed", "toLocaleString", "toPrecision",
                                   "toString", "valueOf", "constructor"},
                                  key);
}

namespace detail {
/** Adds a data property: a transition of a shared shape, or in place in a dictionary. */
inline void add_property(Object& target, std::string_view key, const Value& value, bool accessor,
                         PropertyCache* cache) {
    if (target.dictionary) {
        target.own_properties().push_back({std::string(key), true, accessor});
    } else {
        const Shape& next = target.shape->with(key, true, accessor);
        if (cache)
            *cache = {target.shape, &next, static_cast<std::uint32_t>(target.slots.size())};
        target.shape = &next;
    }
    target.slots.push_back(value);
}
} // namespace detail

/**
 * `object.key = value`: the cached slot, or the cached transition that adds
 * the property; a class accessor's or an own accessor's setter.
 */
inline void set(const Value& object, std::string_view key, const Value& value,
                PropertyCache& cache) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        Object& target = **reference;
        if (target.shape == cache.shape) {
            if (cache.next) {
                target.shape = cache.next;
                target.slots.push_back(value);
            } else {
                target.slots[cache.slot] = value;
            }
            return;
        }
        if (const auto* accessor = find_accessor(target.shape->owner(), key)) {
            detail::write_class_accessor(object, *accessor, value);
            return;
        }
        if (const auto slot = target.shape->find(key)) {
            if (target.shape->properties()[*slot].accessor) {
                detail::write_accessor(object, key, target.slots[*slot], value);
                return;
            }
            if (!target.shape->is_dictionary())
                cache = {target.shape, nullptr, *slot};
            target.slots[*slot] = value;
            return;
        }
        detail::add_property(target, key, value, false,
                             target.shape->is_dictionary() ? nullptr : &cache);
        return;
    }
    if (is_nullish(object))
        detail::nullish_property(object, key, "set");
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (const auto index = detail::index_key(key)) {
            detail::store_element(*values, static_cast<double>(*index), value);
            return;
        }
        if (key == "length") {
            // Shrinking drops the tail; growing adds holes.
            const auto length = js::array_length_value(to_number(value));
            auto storage = *values;
            if (length < storage.size())
                storage.resize(length);
            while (storage.size() < length)
                storage.push_back(Value(Hole{}));
            return;
        }
        throw Unsupported("Setting '" + std::string(key) + "' on an array is not represented.");
    }
    throw js::NamedError("TypeError", "Cannot create property '" + std::string(key) + "' on " +
                                          type_name(object));
}

/** A property key: its string. */
[[nodiscard]] inline std::string property_key(const Value& key) { return to_string(key); }

/** `object[index]` for a number index: an array's element directly. */
[[nodiscard]] inline Value element(const Value& object, double index) {
    if (const auto* values = object.get_if<Array<Value>>())
        return detail::array_element(*values, index);
    PropertyCache cache;
    return get(object, js::number_to_string(index), cache);
}

/** `object[key]`. */
[[nodiscard]] inline Value element(const Value& object, const Value& key) {
    if (const auto* index = key.get_if<double>())
        return element(object, *index);
    PropertyCache cache;
    return get(object, property_key(key), cache);
}

/** `object[index] = value` for a number index. */
inline void set_element(const Value& object, double index, const Value& value) {
    if (const auto* values = object.get_if<Array<Value>>()) {
        detail::store_element(*values, index, value);
        return;
    }
    PropertyCache cache;
    set(object, js::number_to_string(index), value, cache);
}

/** `object[key] = value`. */
inline void set_element(const Value& object, const Value& key, const Value& value) {
    if (const auto* index = key.get_if<double>()) {
        set_element(object, *index, value);
        return;
    }
    PropertyCache cache;
    set(object, property_key(key), value, cache);
}

/** `key in object`. */
[[nodiscard]] inline bool has_property(const Value& object, const Value& key) {
    const std::string name = property_key(key);
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        return target.shape->find(name).has_value() || find_method(target.shape->owner(), name) ||
               find_accessor(target.shape->owner(), name) ||
               js::object_prototype_has_property(name);
    }
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (name == "length")
            return true;
        if (const auto index = detail::index_key(name))
            return *index < values->size() && !(*values)[*index].is<Hole>();
        throw Unsupported("'in' over an array's prototype members is not represented.");
    }
    throw js::NamedError("TypeError", "Cannot use 'in' operator to search for '" + name + "' in " +
                                          to_string(object));
}

/**
 * A method call's receiver, checked before the arguments run: a call on
 * null or undefined is a TypeError before them, as JavaScript reads the
 * method first.
 */
[[nodiscard]] inline Value checked_receiver(Value receiver, std::string_view key) {
    if (is_nullish(receiver))
        detail::nullish_property(receiver, key, "read");
    return receiver;
}

namespace detail {
/** Text this short is indexed directly; longer text through `utf16_units`. */
inline constexpr std::size_t short_text = 64;

/**
 * The UTF-16 units of the long text last indexed: a loop over a long
 * non-ASCII string reads them instead of counting units from its start each
 * time. The cache holds the text it was built from and compares it whole.
 */
[[nodiscard]] inline const std::u16string& utf16_units(const std::string& text) {
    thread_local std::string cached_text;
    thread_local std::u16string cached_units;
    if (cached_text.size() != text.size() || cached_text != text) {
        cached_text = text;
        cached_units = js::string_code_units(text);
    }
    return cached_units;
}
} // namespace detail

/** `text[index]`: the UTF-16 code unit as a string, undefined out of range. */
[[nodiscard]] inline Value string_element(const std::string& text, double index) {
    if (text.size() <= detail::short_text) {
        const auto unit = js::string_index(text, index);
        return unit.has_value() ? Value(*unit) : Value();
    }
    const auto& units = detail::utf16_units(text);
    if (!js::array_has_index(units, index))
        return Value();
    return Value(js::string_from_code_units(std::u16string(1, units[js::array_index(index)])));
}

/** `String.prototype.charCodeAt`: NaN out of range. */
[[nodiscard]] inline double string_char_code_at(const std::string& text, double index) {
    if (text.size() <= detail::short_text)
        return js::string_char_code_at(text, index);
    const double position = js::to_integer_or_infinity(index);
    const auto& units = detail::utf16_units(text);
    return js::array_has_index(units, position)
               ? static_cast<double>(units[js::array_index(position)])
               : std::numeric_limits<double>::quiet_NaN();
}

/** `object.key(...arguments)`: a class method or an own property holding a function, through the site's cache. */
[[nodiscard]] inline Value call_method(const Value& object, std::string_view key,
                                       MethodCache& cache, Array<Value> arguments) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (target.shape != cache.shape) {
            const auto slot = target.shape->find(key);
            const bool data = slot && !target.shape->properties()[*slot].accessor;
            // An accessor (a class's or the object's own) gives the function to call.
            if (find_accessor(target.shape->owner(), key) || (slot && !data)) {
                PropertyCache property;
                return call(get(object, key, property), object, std::move(arguments));
            }
            if (data)
                cache = {target.shape, nullptr, *slot};
            else if (const auto* method = find_method(target.shape->owner(), key))
                cache = {target.shape, method->thunk, 0};
            else
                throw js::NamedError("TypeError",
                                     "object." + std::string(key) + " is not a function");
            if (target.shape->is_dictionary()) {
                const MethodCache once = cache;
                cache = {};
                return once.thunk ? once.thunk(object, std::move(arguments))
                                  : call(target.slots[once.slot], object, std::move(arguments));
            }
        }
        if (cache.thunk)
            return cache.thunk(object, std::move(arguments));
        return call(target.slots[cache.slot], object, std::move(arguments));
    }
    // Another receiver's property (an array's element) is read, then called with it as `this`.
    PropertyCache property;
    return call(get(object, key, property), object, std::move(arguments));
}

namespace detail {
[[nodiscard]] inline Value object_prototype_member(std::string_view key) {
    static std::map<std::string, Value, std::less<>> made;
    auto found = made.find(key);
    if (found == made.end())
        found =
            made.emplace(
                    std::string(key),
                    Value(Function(js::make_closure(
                        std::tuple<std::string>{std::string(key)},
                        [](auto& environment, Value self, Array<Value> arguments) -> Value {
                            const std::string& name = std::get<0>(environment);
                            if (name == "toString")
                                return Value(self.is<ObjectRef>() && !is_error(self)
                                                 ? std::string("[object Object]")
                                                 : to_string(self));
                            if (name == "valueOf")
                                return self;
                            if (name == "hasOwnProperty") {
                                const auto* reference = self.get_if<ObjectRef>();
                                return Value(reference &&
                                             (*reference)
                                                 ->shape->find(to_string(argument(arguments, 0)))
                                                 .has_value());
                            }
                            throw Unsupported("Object.prototype." + name + " is not represented.");
                        }))))
                .first;
    return found->second;
}
} // namespace detail

namespace detail {
[[nodiscard]] inline Value prototype_read(const char* receiver,
                                          std::initializer_list<std::string_view> members,
                                          std::string_view key) {
    if (std::find(members.begin(), members.end(), key) != members.end())
        unrepresented_member(receiver, key);
    if (js::object_prototype_has_property(key))
        return object_prototype_member(key);
    return Value();
}
} // namespace detail

// ── object literals, rest, delete, classes as values ────────────────

/**
 * A literal's data member (`a: v`, later ones overwriting): defines the own
 * property, an accessor of the same key replaced by data.
 */
inline void define(const Value& object, std::string_view key, const Value& value,
                   PropertyCache& cache) {
    Object& target = **object.get_if<ObjectRef>();
    if (target.shape == cache.shape) {
        if (cache.next) {
            target.shape = cache.next;
            target.slots.push_back(value);
        } else {
            target.slots[cache.slot] = value;
        }
        return;
    }
    if (const auto slot = target.shape->find(key)) {
        if (target.shape->properties()[*slot].accessor)
            target.own_properties()[*slot].accessor = false;
        else if (!target.shape->is_dictionary())
            cache = {target.shape, nullptr, *slot};
        target.slots[*slot] = value;
        return;
    }
    detail::add_property(target, key, value, false,
                         target.shape->is_dictionary() ? nullptr : &cache);
}

/** A literal's accessor member (`get k() {}`, `set k(v) {}`): its getter and setter functions. */
inline void define_accessor(const Value& object, std::string_view key, Value get, Value set) {
    Object& target = **object.get_if<ObjectRef>();
    Value pair = detail::accessor_pair(std::move(get), std::move(set));
    if (const auto slot = target.shape->find(key)) {
        if (!target.shape->properties()[*slot].accessor)
            target.own_properties()[*slot].accessor = true;
        target.slots[*slot] = std::move(pair);
        return;
    }
    detail::add_property(target, key, pair, true, nullptr);
}

/** An empty object literal, its members defined after. */
[[nodiscard]] inline Value make_literal() {
    return Value(js::make_gc_shared<Object>(Shape::root(nullptr), std::vector<Value>{}));
}

[[nodiscard]] inline std::vector<std::pair<std::string, std::uint32_t>>
own_keys(const Object& object);

/**
 * Each own enumerable property of `source` (an object's, by its getters; an
 * array's or a string's elements), in its order, skipping `excluded`.
 */
template <typename Visit>
void each_own_property(const Value& source, std::initializer_list<std::string_view> excluded,
                       Visit visit) {
    const auto kept = [&](std::string_view key) {
        return std::find(excluded.begin(), excluded.end(), key) == excluded.end();
    };
    if (const auto* reference = source.get_if<ObjectRef>()) {
        for (const auto& [key, slot] : own_keys(**reference))
            if (kept(key))
                visit(key, own_value(source, **reference, slot));
    } else if (const auto* values = source.get_if<Array<Value>>()) {
        for (std::size_t index = 0; index < values->size(); ++index)
            if (!(*values)[index].is<Hole>() && kept(std::to_string(index)))
                visit(std::to_string(index), (*values)[index]);
    } else if (const auto* text = source.get_if<std::string>()) {
        const auto characters = js::string_split(*text, "");
        for (std::size_t index = 0; index < characters.size(); ++index)
            if (kept(std::to_string(index)))
                visit(std::to_string(index), Value(characters[index]));
    }
}

/** A literal's `...source`: its own enumerable properties; null or undefined has none. */
inline void define_spread(const Value& object, const Value& source) {
    each_own_property(source, {}, [&](const std::string& key, const Value& value) {
        PropertyCache cache;
        define(object, key, value, cache);
    });
}

/** `const { a, ...rest } = source`: a new object of the properties `excluded` does not name. */
[[nodiscard]] inline Value object_rest(const Value& source,
                                       std::initializer_list<std::string_view> excluded) {
    if (is_nullish(source))
        throw js::NamedError("TypeError", "Cannot destructure '" + to_string(source) +
                                              "' as it is " + to_string(source) + ".");
    Value rest = make_literal();
    each_own_property(source, excluded, [&](const std::string& key, const Value& value) {
        PropertyCache cache;
        define(rest, key, value, cache);
    });
    return rest;
}

/**
 * `delete object[key]`: the object's own property goes, its object to
 * dictionary mode; an array's element becomes a hole. A property it does
 * not own is no change. Its value is true.
 */
inline bool remove(const Value& object, std::string_view key) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        Object& target = **reference;
        if (const auto slot = target.shape->find(key)) {
            auto& properties = target.own_properties();
            properties.erase(properties.begin() + static_cast<std::ptrdiff_t>(*slot));
            target.slots.erase(target.slots.begin() + static_cast<std::ptrdiff_t>(*slot));
        }
        return true;
    }
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (const auto index = detail::index_key(key)) {
            if (*index < values->size()) {
                auto storage = *values;
                storage[*index] = Value(Hole{});
            }
            return true;
        }
        if (key == "length")
            throw js::NamedError("TypeError", "Cannot delete property 'length' of [object Array]");
        return true;
    }
    if (is_nullish(object))
        throw js::NamedError("TypeError", "Cannot convert undefined or null to object");
    if (const auto* text = object.get_if<std::string>()) {
        const auto index = detail::index_key(key);
        if (key == "length" || (index && static_cast<double>(*index) < js::string_length(*text)))
            throw js::NamedError("TypeError", "Cannot delete property '" + std::string(key) +
                                                  "' of [object String]");
    }
    return true;
}

/** `delete object[key]` for a computed key. */
inline bool remove_element(const Value& object, const Value& key) {
    return remove(object, property_key(key));
}

/** A class's construction from dynamic arguments: its instance, constructed. */
using ConstructThunk = Value (*)(Array<Value> arguments);

namespace detail {
/** The constructions of the classes read as values, by their function's identity. */
inline std::map<std::size_t, ConstructThunk>& constructors() {
    static std::map<std::size_t, ConstructThunk> table;
    return table;
}
} // namespace detail

/**
 * A program class read as a value: one function per class, so it keeps one
 * identity; called without `new` it is JavaScript's TypeError, constructed
 * by `construct`.
 */
[[nodiscard]] inline Value class_value(const Class& cls, ConstructThunk construction) {
    static std::map<const Class*, Value> made;
    auto found = made.find(&cls);
    if (found == made.end()) {
        found = made.emplace(&cls, Value(Function(js::make_closure(
                                       std::tuple<const Class*>{&cls},
                                       [](auto& environment, Value, Array<Value>) -> Value {
                                           throw js::NamedError(
                                               "TypeError",
                                               "Class constructor " +
                                                   std::string(std::get<0>(environment)->name) +
                                                   " cannot be invoked without 'new'");
                                       }))))
                    .first;
        detail::constructors()[found->second.get_if<Function>()->identity()] = construction;
    }
    return found->second;
}

/** `new target(...arguments)` where `target` is a constructor held in a value. */
[[nodiscard]] inline Value construct(const Value& target, Array<Value> arguments) {
    if (const auto* function = target.get_if<Function>()) {
        const auto found = detail::constructors().find(function->identity());
        if (found != detail::constructors().end())
            return found->second(std::move(arguments));
        throw Unsupported("new of a function that is no program class is not represented.");
    }
    throw js::NamedError("TypeError", type_of(target) + " is not a constructor");
}

/**
 * `super.key` read on `receiver`: the property of the prototype chain from
 * `cls` (the calling member's class's base): an accessor run on the
 * receiver, or a method's function value.
 */
[[nodiscard]] inline Value super_property(const Class& cls, std::string_view key,
                                          const Value& receiver) {
    if (const auto* accessor = find_accessor(&cls, key))
        return detail::read_class_accessor(receiver, *accessor);
    if (const auto* method = find_method(&cls, key))
        return method_value(*method);
    return Value();
}

/** `#name in object`: whether the object was constructed with the private field. */
[[nodiscard]] inline bool has_private(const Value& object, std::string_view key) {
    const auto* reference = object.get_if<ObjectRef>();
    if (!reference)
        throw js::NamedError("TypeError", "Cannot use 'in' operator to search for '" +
                                              std::string(key) + "' in " + to_string(object));
    return (*reference)->shape->find(key).has_value();
}

/**
 * `super(message)` of a class extending a library error class: the
 * instance's own `message` and `name`, neither enumerable, as the error
 * constructor defines them.
 */
inline void construct_error(const Value& self, std::string_view name, const Value& message) {
    Object& target = **self.get_if<ObjectRef>();
    for (const auto& [key, value] :
         {std::pair<std::string_view, Value>{
              "message", is_nullish(message) ? Value(std::string()) : Value(to_string(message))},
          std::pair<std::string_view, Value>{"name", Value(std::string(name))}}) {
        if (target.dictionary)
            target.own_properties().push_back({std::string(key), false, false});
        else
            target.shape = &target.shape->with(key, false);
        target.slots.push_back(value);
    }
}

/** `object[key](...arguments)` for a key only the run time knows. */
[[nodiscard]] inline Value call_keyed(const Value& object, const Value& key,
                                      Array<Value> arguments) {
    MethodCache cache;
    return call_method(object, property_key(key), cache, std::move(arguments));
}

// ── arrays ────────────────────────────────────────────────────────────

/** An array literal's value. */
[[nodiscard]] inline Value make_array(std::initializer_list<Value> values) {
    return Value(Array<Value>(values));
}

/** The array a value holds; another value is a TypeError. */
[[nodiscard]] inline Array<Value> array_of(const Value& value) {
    if (const auto* values = value.get_if<Array<Value>>())
        return *values;
    throw js::NamedError("TypeError", type_of(value) + " is not an array");
}

[[nodiscard]] inline Array<Value> iteration(const Value& value);

/** An element `for...of` reads: a hole reads undefined. */
[[nodiscard]] inline Value read_element(const Array<Value>& values, std::size_t index) {
    return detail::read_slot(values[index]);
}

/** `[...values, ...]`: appends a spread value's elements, a hole as undefined. */
inline void append_spread(Array<Value>& target, const Value& spread) {
    for (const auto& element : iteration(spread))
        target.push_back(detail::read_slot(element));
}

/** `Array.prototype.push`: the new length. */
inline double array_push(const Value& array, std::initializer_list<Value> items) {
    auto values = array_of(array);
    for (const auto& item : items)
        values.push_back(item);
    return js::array_length(values);
}

/** `Array.prototype.pop`. */
inline Value array_pop(const Value& array) {
    auto values = array_of(array);
    if (values.empty())
        return Value();
    Value last = detail::read_slot(values.back());
    values.pop_back();
    return last;
}

namespace detail {
/**
 * The elements a callback visits, bounded by the length the iteration
 * started with; a hole, and an index the array no longer has, are skipped.
 */
template <typename Visit> void each_element(const Value& array, Visit visit) {
    const auto values = array_of(array);
    const std::size_t length = values.size();
    for (std::size_t index = 0; index < length; ++index) {
        if (index >= values.size() || values[index].is<Hole>())
            continue;
        visit(index, values[index],
              Array<Value>{values[index], Value(static_cast<double>(index)), array});
    }
}
} // namespace detail

// The array and the callback are the call's arguments, held as they were passed:
// the callback may reassign the bindings they were read from.
/** `map`: the result has the array's length, a hole where the array has one. */
[[nodiscard]] inline Value array_map(const Value array, const Value callback) {
    Array<Value> result(array_of(array).size(), Value(Hole{}));
    detail::each_element(array, [&](std::size_t index, const Value&, Array<Value> arguments) {
        result[index] = call(callback, Value(), std::move(arguments));
    });
    return Value(std::move(result));
}

[[nodiscard]] inline Value array_filter(const Value array, const Value callback) {
    Array<Value> result;
    detail::each_element(array, [&](std::size_t, const Value& element, Array<Value> arguments) {
        if (truthy(call(callback, Value(), std::move(arguments))))
            result.push_back(element);
    });
    return Value(std::move(result));
}

inline void array_for_each(const Value array, const Value callback) {
    detail::each_element(array, [&](std::size_t, const Value&, Array<Value> arguments) {
        static_cast<void>(call(callback, Value(), std::move(arguments)));
    });
}

[[nodiscard]] inline double array_index_of(const Value& array, const Value& search) {
    return js::array_index_of(array_of(array), search);
}
[[nodiscard]] inline double array_index_of(const Value& array, const Value& search, double from) {
    return js::array_index_of(array_of(array), search, from);
}

[[nodiscard]] inline std::string array_join(const Value& array,
                                            const std::string& separator = ",") {
    return array_join(array_of(array), separator);
}

/** `String.prototype.split` with a string separator. */
[[nodiscard]] inline Value string_split(const std::string& text, const std::string& separator) {
    Array<Value> parts;
    for (const auto& part : js::string_split(text, separator))
        parts.push_back(Value(part));
    return Value(std::move(parts));
}

[[nodiscard]] inline Value array_slice(const Value& array, double begin, double end) {
    return Value(js::array_slice(array_of(array), begin, end));
}

/** What `for...of` walks: an array (live), a string's code points. */
[[nodiscard]] inline Array<Value> iteration(const Value& value) {
    if (const auto* values = value.get_if<Array<Value>>())
        return *values;
    if (const auto* text = value.get_if<std::string>()) {
        Array<Value> points;
        for (const auto& point : js::string_characters(*text))
            points.push_back(Value(point));
        return points;
    }
    throw js::NamedError("TypeError", type_of(value) + " is not iterable");
}

// ── keys ──────────────────────────────────────────────────────────────

/** An object's enumerable own keys, in JavaScript's order: array indices ascending, then insertion order. */
[[nodiscard]] inline std::vector<std::pair<std::string, std::uint32_t>>
own_keys(const Object& object) {
    std::vector<std::pair<std::string, std::uint32_t>> keys;
    const auto& properties = object.shape->properties();
    for (std::size_t slot = 0; slot < properties.size(); ++slot)
        if (properties[slot].enumerable)
            keys.emplace_back(properties[slot].key, static_cast<std::uint32_t>(slot));
    std::stable_sort(keys.begin(), keys.end(), [](const auto& left, const auto& right) {
        return js::json_property_key_less(left.first, right.first);
    });
    return keys;
}

/** `Object.keys`. */
[[nodiscard]] inline Value object_keys(const Value& value) {
    Array<Value> keys;
    if (const auto* reference = value.get_if<ObjectRef>()) {
        for (auto& [key, slot] : own_keys(**reference))
            keys.push_back(Value(std::move(key)));
    } else if (const auto* values = value.get_if<Array<Value>>()) {
        for (std::size_t index = 0; index < values->size(); ++index)
            if (!(*values)[index].is<Hole>())
                keys.push_back(Value(std::to_string(index)));
    } else if (is_nullish(value)) {
        js::throw_nullish_access("Cannot convert undefined or null to object");
    } else if (!value.is<double>() && !value.is<bool>() && !value.is<BigInt>()) {
        throw Unsupported("Object.keys of a " + type_name(value) + " is not represented.");
    }
    return Value(std::move(keys));
}

/** What `for...in` walks: the enumerable keys; none for null or undefined. */
[[nodiscard]] inline Array<Value> for_in_keys(const Value& value) {
    if (is_nullish(value))
        return {};
    if (const auto* text = value.get_if<std::string>()) {
        Array<Value> keys;
        for (std::size_t index = 0; index < static_cast<std::size_t>(js::string_length(*text));
             ++index)
            keys.push_back(Value(std::to_string(index)));
        return keys;
    }
    return array_of(object_keys(value));
}

/**
 * Whether `for...in` still visits `key` of `object` at its turn: a key
 * deleted after the keys were taken is skipped.
 */
[[nodiscard]] inline bool still_enumerable(const Value& object, const Value& key) {
    const std::string name = to_string(key);
    if (const auto* reference = object.get_if<ObjectRef>())
        return (*reference)->shape->find(name).has_value();
    if (const auto* values = object.get_if<Array<Value>>()) {
        const auto index = detail::index_key(name);
        return index && *index < values->size() && !(*values)[*index].is<Hole>();
    }
    return true;
}

// ── JSON.stringify ───────────────────────────────────────────────────

namespace detail {
inline void json_value(js::JsonWriter& writer, const Value& value, std::vector<const void*>& open) {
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
            else if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Function> ||
                               std::is_same_v<Held, Hole>)
                writer.null_value(); // An array slot; an object member is skipped before.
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
                    for (const auto& [key, slot] : own_keys(*held)) {
                        const Value member = own_value(value, *held, slot);
                        if (member.is<Undefined>() || member.is<Function>())
                            continue;
                        writer.key(key);
                        json_value(writer, member, open);
                    }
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
    if (value.is<Undefined>() || value.is<Function>())
        throw Unsupported(
            "JSON.stringify of undefined or a function returns undefined, which a string "
            "result does not hold.");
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
            case u'\b':
                replacement = "\\b";
                break;
            case u'\t':
                replacement = "\\t";
                break;
            case u'\n':
                replacement = "\\n";
                break;
            case u'\f':
                replacement = "\\f";
                break;
            case u'\r':
                replacement = "\\r";
                break;
            case u'\'':
                replacement = "\\'";
                break;
            case u'\\':
                replacement = "\\\\";
                break;
            default:
                replacement = "\\x" + hex_escape(unit, true, 2);
                break;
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

[[nodiscard]] inline std::string format_string(const std::string& text, const Inspection& context) {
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
[[nodiscard]] inline std::vector<std::string>
group_array_elements(const Inspection& context, std::vector<std::string> output, bool numbers) {
    std::size_t total_length = 0, max_length = 0;
    std::size_t output_length = output.size();
    if (max_array_length < output.size())
        --output_length;
    constexpr std::size_t separator_space = 2;
    std::vector<std::size_t> data_length(output_length);
    for (std::size_t index = 0; index < output_length; ++index) {
        if (std::any_of(output[index].begin(), output[index].end(),
                        [](char c) { return static_cast<unsigned char>(c) >= 0x7fu; }))
            throw Unsupported(
                "console.log groups array entries by display width, which this runtime measures "
                "for ASCII text only.");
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
        const double biased_max =
            std::max(static_cast<double>(actual_max) - 3.0 - average_bias, 1.0);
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
    if (value.is<Function>())
        throw Unsupported(
            "console.log of a function prints its name, which this runtime does not keep.");
    if (is_error(value))
        throw Unsupported(
            "console.log of an Error prints its stack, which this runtime does not keep.");
    const auto* values = value.get_if<Array<Value>>();
    const auto* object = value.get_if<ObjectRef>();
    const void* identity = values ? values->identity() : static_cast<const void*>(object->get());
    if (std::find(context.seen.begin(), context.seen.end(), identity) != context.seen.end())
        throw Unsupported("console.log of a circular structure is not represented.");
    const Class* cls = object ? (*object)->shape->owner() : nullptr;
    const std::string class_name = cls ? std::string(cls->name) : "";
    const std::string open = values ? "[" : class_name.empty() ? "{" : class_name + " {";
    const auto keys =
        object ? own_keys(**object) : std::vector<std::pair<std::string, std::uint32_t>>{};
    if (values ? values->empty() : keys.empty())
        return open + (values ? "]" : "}");
    if (recurse_times > inspect_depth)
        return values ? "[Array]"
                      : "[" + (class_name.empty() ? std::string("Object") : class_name) + "]";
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
            if (element.is<Hole>()) {
                // A run of holes is one entry (Node's formatSpecialArray).
                std::size_t run = 1;
                while (index + run < values->size() && (*values)[index + run].is<Hole>())
                    ++run;
                output.push_back("<" + std::to_string(run) + " empty item" + (run > 1 ? "s" : "") +
                                 ">");
                index += run - 1;
                continue;
            }
            output.push_back(format_member(context, element, recurse_times));
        }
        if (values->size() > shown) {
            const std::size_t remaining = values->size() - shown;
            output.push_back("... " + std::to_string(remaining) + " more item" +
                             (remaining > 1 ? "s" : ""));
        }
    } else {
        for (const auto& [key, slot] : keys) {
            const auto& member = (*object)->slots[slot];
            std::string text;
            if ((*object)->shape->properties()[slot].accessor) {
                // An accessor prints its kind, not its value (Node's `getters: false`).
                const auto& halves = *member.get_if<Array<Value>>();
                const bool getter = halves[0].is<Function>(), setter = halves[1].is<Function>();
                text = getter && setter ? "[Getter/Setter]" : getter ? "[Getter]" : "[Setter]";
            } else {
                text = format_member(context, member, recurse_times);
            }
            output.push_back((identifier_key(key) ? key : quote(key)) + ": " + text);
        }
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
        const auto* text = value.get_if<std::string>();
        if (first && text && values.size() > 1)
            for (std::size_t index = 0; index + 1 < text->size(); ++index)
                if ((*text)[index] == '%' &&
                    std::string_view("sjdOoifc%").find((*text)[index + 1]) !=
                        std::string_view::npos)
                    throw Unsupported("console.log format specifiers are not represented.");
        if (!first)
            line += ' ';
        first = false;
        line += text ? *text : inspect(value);
    }
    line += '\n';
    std::fwrite(line.data(), 1, line.size(), stdout);
}

// ── exceptions ────────────────────────────────────────────────────────

/** A thrown JavaScript value; its `what()` is the uncaught report's text. */
class Thrown final : public std::exception {
public:
    explicit Thrown(Value thrown) : value(std::move(thrown)), text(describe(value)) {}
    const char* what() const noexcept override { return text.c_str(); }
    Value value;
    std::string text;

private:
    static std::string describe(const Value& value) {
        if (value.is<std::string>() || is_error(value))
            return to_string(value);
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
        return make_error(native.name, native.what());
    } catch (const std::exception& native) {
        return make_error("Error", native.what());
    }
}

/**
 * Runs the program's entry; an uncaught exception is reported and fails the
 * process. Output is written as it is, as Node writes it: Windows' text mode
 * would turn each line break into CR LF.
 */
template <typename Entry> [[nodiscard]] int run(Entry entry) {
#if defined(_WIN32)
    static_cast<void>(_setmode(_fileno(stdout), _O_BINARY));
#endif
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
namespace bbl::js::gc {
/** A binding owns an edge exactly when its value can. */
template <typename T> struct Traceable<ir::Binding<T>> : Traceable<T> {};
} // namespace bbl::js::gc