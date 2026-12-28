#pragma once

// JavaScript semantics the record lowerer (src/lowering/pinned-record-lowerer.ts)
// spells over the runtime's containers: absence as null handles and empty
// nullable values, lazy `??`, Array/TypedArray reads past the end and a stable
// comparator sort. Closures are `js::Callback`s over environment structs,
// whose captured bindings a closure may read before their declaration are
// `js::LexicalBinding`s.

#include <bblite/js_binding.hpp>
#include <bblite/js_data.hpp>

#include <algorithm>
#include <cmath>
#include <functional>
#include <iostream>
#include <limits>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>

namespace bbl::pinned {

/** A JavaScript object the pin keeps only for its identity (`{}`). */
struct PlainObject {};

/**
 * `x !== undefined && x !== null`: presence of an optional or a handle. A
 * view held by value has no absent state.
 */
template <class T> [[nodiscard]] bool truthy_object(const T& value) {
    if constexpr (std::is_constructible_v<bool, const T&>)
        return static_cast<bool>(value);
    else
        return true;
}

/** JavaScript truthiness of a lowered value. */
[[nodiscard]] inline bool truthy(double value) { return js::number_truthy(value); }
[[nodiscard]] inline bool truthy(bool value) { return value; }
[[nodiscard]] inline bool truthy(const std::string& value) { return !value.empty(); }
/**
 * Every other value is an object, and an object is truthy; a runtime handle
 * that can be empty (`js::AbortSignal`, `js::Url`) is an absent object then.
 */
template <class T>
    requires(std::is_class_v<T> && !js::IsNullable<T>::value)
[[nodiscard]] bool truthy(const T& value) {
    if constexpr (std::is_constructible_v<bool, const T&>)
        return static_cast<bool>(value);
    else
        return true;
}
template <class T> [[nodiscard]] bool truthy(const std::shared_ptr<T>& value) {
    return static_cast<bool>(value);
}
template <class T> [[nodiscard]] bool truthy(const js::Ref<T>& value) {
    return static_cast<bool>(value);
}
template <class T> [[nodiscard]] bool truthy(const std::weak_ptr<T>& value) {
    return !value.expired();
}
template <class R, class... A> [[nodiscard]] bool truthy(const std::function<R(A...)>& value) {
    return static_cast<bool>(value);
}
template <class R, class... A> [[nodiscard]] bool truthy(const js::Callback<R(A...)>& value) {
    return static_cast<bool>(value);
}
template <class T> [[nodiscard]] bool truthy(const js::Nullable<T>& value) {
    return value.has_value() && truthy(*value);
}

/** `left ?? right`, with `right` evaluated only when `left` is absent. */
template <class R, class L, class F> [[nodiscard]] R nullish(const L& left, F right) {
    if constexpr (js::IsNullable<L>::value)
        return left.has_value() ? R(*left) : R(right());
    else
        return left ? R(left) : R(right());
}

/** `slot ??= make()`, yielding the slot's value. */
template <class L, class F> decltype(auto) nullish_assign(L& slot, F make) {
    if constexpr (js::IsNullable<L>::value) {
        if (!slot.has_value())
            slot = make();
        return (*slot);
    } else {
        if (!slot)
            slot = make();
        return (slot);
    }
}

/** `new Array(length)` and friends: a JavaScript array length or index. */
[[nodiscard]] inline std::size_t array_length(double value) {
    if (!(value >= 0.0 && value <= 4294967295.0) || std::trunc(value) != value)
        throw std::runtime_error("RangeError: invalid array length.");
    return static_cast<std::size_t>(value);
}

/** `array.sort(compare)`: the specified sort is stable over the comparator's sign. */
template <class T, class Compare>
js::Array<T>& array_sort(js::Array<T>& values, const Compare& compare) {
    std::vector<T> items(values.begin(), values.end());
    js::merge_sort(items, [&](const T& b, const T& a) { return compare(b, a) < 0.0; });
    std::ranges::move(items, values.begin());
    return values;
}

/** A value element read the pin may find absent: past the end is `undefined`. */
template <class T>
[[nodiscard]] js::Nullable<T> array_at_optional(const js::Array<T>& values, double index) {
    return js::array_has_index(values, index)
               ? js::Nullable<T>(values[static_cast<std::size_t>(index)])
               : js::Nullable<T>{};
}

/** An element that may itself be undefined (a capture) is the same `undefined` past the end. */
template <class T>
[[nodiscard]] js::Nullable<T> array_at_optional(const js::Array<js::Nullable<T>>& values,
                                                double index) {
    return js::array_has_index(values, index) ? values[static_cast<std::size_t>(index)]
                                              : js::Nullable<T>{};
}

/** `array.fill(value)`: every element. */
template <class T, class V> js::Array<T>& array_fill(js::Array<T>& values, const V& value) {
    for (std::size_t index = 0; index < values.size(); ++index)
        values[index] = value;
    return values;
}

/** A typed-array read, including views; past the end reads NaN. */
template <class T> [[nodiscard]] double typed_get(const js::TypedArray<T>& values, double index) {
    return js::array_has_index(values, index)
               ? static_cast<double>(values.load(static_cast<std::size_t>(index)))
               : std::numeric_limits<double>::quiet_NaN();
}

/** The same read over the lanes of a native vector. */
template <class T> [[nodiscard]] double typed_get(std::span<T> values, double index) {
    return js::array_has_index(values, index)
               ? static_cast<double>(values[static_cast<std::size_t>(index)])
               : std::numeric_limits<double>::quiet_NaN();
}

/** `typed.fill(value)`: every element, stored as its element type stores it. */
template <class Values>
Values& typed_fill(Values& values, double value, double start = 0.0,
                   double end = std::numeric_limits<double>::infinity()) {
    const auto [from, to] = js::relative_slice_bounds(values.size(), start, end);
    for (std::size_t index = from; index < to; ++index)
        js::typed_array_write(values, static_cast<double>(index), value);
    return values;
}
/** `new Float64Array(n).fill(value)`: the fresh array, filled. */
template <class T> js::TypedArray<T> typed_fill(js::TypedArray<T>&& values, double value) {
    typed_fill(values, value);
    return values;
}

/** A tuple read; past the end reads NaN. */
template <std::size_t N> [[nodiscard]] double tuple_at(const js::Tuple<N>& values, double index) {
    if (!js::array_has_index(values, index))
        return std::numeric_limits<double>::quiet_NaN();
    return values[static_cast<std::size_t>(index)];
}

inline void console_part(std::string& line, const std::string& value) { line += value; }
inline void console_part(std::string& line, const char* value) { line += value; }
inline void console_part(std::string& line, double value) { line += js::number_to_string(value); }
/** A caught value as `console.error` prints it: an Error's `name: message`. */
inline void console_part(std::string& line, const js::Error& value) {
    line += js::error_to_string(js::error_name(value), js::error_message(value));
}

/** `console.error/warn(...)`: the arguments' string forms, space separated, on stderr. */
template <class... Parts> void console_line(const Parts&... parts) {
    std::string line;
    bool first = true;
    ((line += first ? "" : " ", first = false, console_part(line, parts)), ...);
    std::cerr << line << '\n';
}

/**
 * A union read as another union of its member types: the held member, kept.
 * A narrowing's excluded members are the ones the checker proved absent, so
 * holding one is a broken invariant.
 */
template <class To, class... From>
[[nodiscard]] To variant_cast(const std::variant<From...>& value) {
    return std::visit(
        [](const auto& held) -> To {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (js::is_alternative_v<Held, To>)
                return To(std::in_place_type<Held>, held);
            else
                throw std::logic_error("A narrowed pinned union holds an excluded member.");
        },
        value);
}

} // namespace bbl::pinned
