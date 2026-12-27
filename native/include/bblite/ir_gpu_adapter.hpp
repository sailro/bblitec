#pragma once

// `navigator.gpu` as the IR program's object, over the realm's selected adapter.

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_worker.hpp>

#include <optional>
#include <string>
#include <string_view>

namespace bbl::ir {

namespace detail {
[[nodiscard]] inline js::Nullable<std::string> adapter_option(const Value& options,
                                                              std::string_view name) {
    const Value value = is_nullish(options) ? Value() : get(options, name);
    if (value.is<Undefined>())
        return std::nullopt;
    return to_string(value);
}

[[nodiscard]] inline bool adapter_flag(const Value& options, std::string_view name) {
    return !is_nullish(options) && truthy(get(options, name));
}

/** One adapter's object: each read of its `info` is the same object. */
[[nodiscard]] inline Value adapter_object(const js::Nullable<pal::GpuAdapterHandle>& adapter) {
    if (!adapter)
        return Value(js::Null{});
    static const Shape& info_shape =
        Shape::literal({"vendor", "architecture", "device", "description"});
    static const Shape& adapter_shape = Shape::literal({"info"});
    const pal::GpuAdapterInfo& info = *(*adapter)->info;
    return make_object(adapter_shape,
                       {make_object(info_shape, {Value(info.vendor), Value(info.architecture),
                                                 Value(info.device), Value(info.description)})});
}
} // namespace detail

/** `navigator.gpu.requestAdapter(options)`: the adapter the native host selected, or null. */
[[nodiscard]] inline Value request_adapter(const Value& options) {
    auto* const realm = pal::WorkerRealm::current_if_any();
    if (!realm)
        return promise_reject(
            make_error("Error", "A GPU adapter is requested in an application realm."));
    return promise_value(
        realm->request_graphics_adapter(detail::adapter_option(options, "powerPreference"),
                                        detail::adapter_flag(options, "forceFallbackAdapter"),
                                        detail::adapter_option(options, "featureLevel"),
                                        detail::adapter_flag(options, "xrCompatible")),
        &detail::adapter_object);
}

/** `navigator.gpu`, the realm's one object. */
[[nodiscard]] inline Value navigator_gpu() {
    struct GpuObject {
        Value made;
    };
    Value& made = js::realm_scratch<GpuObject>().made;
    if (made.is<Undefined>()) {
        static const Shape& shape = Shape::literal({"requestAdapter"});
        made = make_object(
            shape,
            {Value(Function(js::make_closure(std::tuple<>{}, [](auto&, Value, Args args) -> Value {
                return request_adapter(argument(args, 0));
            })))});
    }
    return made;
}

} // namespace bbl::ir
