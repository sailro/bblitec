#pragma once

#include <bblite/js_error.hpp>
#include <bblite/thin_instance_data.hpp>

#include <array>
#include <cstddef>
#include <cstring>
#include <type_traits>

namespace bbl {

inline ThinInstancePoolData& thin_instance_data(const std::shared_ptr<ThinInstancePoolData>& pool) {
    if (!pool)
        throw js::NamedError("TypeError", "Cannot read properties of undefined.");
    return *pool;
}

inline js::NumericArrayView thin_instance_matrix_values(const ThinInstancePoolData& pool) {
    return std::visit([](const auto& values) { return js::NumericArrayView(values); },
                      pool.matrices);
}

/** Preserve the ordinary typed-array set conversion and overlap handling. */
template <typename Target, typename Source>
void thin_instance_array_set(Target& target, const Source& source, double offset) {
    if constexpr (std::is_same_v<Target, ThinInstanceMatrices>) {
        std::visit([&](auto& values) { thin_instance_array_set(values, source, offset); }, target);
    } else if constexpr (std::is_same_v<Source, ThinInstanceMatrices>) {
        std::visit([&](const auto& values) { thin_instance_array_set(target, values, offset); },
                   source);
    } else if constexpr (std::is_same_v<Target, Source>) {
        js::typed_array_set(target, source, offset);
    } else {
        using Elem = typename Target::value_type;
        if constexpr (requires { target.buffer().require_attached(); }) {
            if (source.size() <= 16) {
                if constexpr (requires { source.buffer().require_attached(); })
                    source.buffer().require_attached();
                auto target_bytes = target.buffer();
                target_bytes.require_attached();
                const std::size_t count = source.size();
                const std::size_t start = js::typed_array_set_start(target.size(), count, offset);
                if (count == 0)
                    return;
                std::array<Elem, 16> converted;
                for (std::size_t i = 0; i < count; ++i)
                    converted[i] = js::numeric_store_value<Elem>(
                        static_cast<double>(js::typed_array_load(source, i)));
                std::memcpy(target_bytes.data() + target.byte_offset() + start * sizeof(Elem),
                            converted.data(), count * sizeof(Elem));
                return;
            }
        }
        const auto converted = js::typed_array_from_values<Target>(source, [](double value) {
            return js::numeric_store_value<Elem>(value);
        });
        js::typed_array_set(target, converted, offset);
    }
}

inline void thin_instance_array_copy_within(ThinInstanceMatrices& values, double target,
                                            double start, double end) {
    std::visit([&](auto& lanes) { js::array_copy_within(lanes, target, start, end); }, values);
}

} // namespace bbl
