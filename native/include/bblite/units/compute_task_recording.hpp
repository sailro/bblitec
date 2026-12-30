#pragma once

/** The reads of a compute dispatch's cached bind groups and offsets. */

#include <cstddef>
#include <optional>

namespace bbl {

template <class Values> auto compute_cached_at(const Values& values, std::size_t index) {
    return index < values.size() ? values[index] : typename Values::value_type{};
}

template <class Values>
auto compute_cached_at(const std::optional<Values>& values, std::size_t index) {
    return values ? compute_cached_at(*values, index) : typename Values::value_type{};
}

template <class Value, class Fallback> Value compute_optional_or(Value value, Fallback fallback) {
    return value ? value : Value(fallback());
}

} // namespace bbl
