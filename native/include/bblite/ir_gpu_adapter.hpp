#pragma once

// `navigator.gpu` and `GPUAdapter` as the IR program's objects, over the realm's selected adapter.

#include <bblite/ir_engine.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal_async_engine.hpp>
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

/** The realm's `GPUAdapter.prototype`, whose `requestDevice` a program may replace, and the engine's request. */
struct GpuAdapterRequests {
    Value prototype;
    /** The adapter an engine asks for its device, until its native `requestDevice` answers. */
    Value adapter;
    Engine* engine = nullptr;
};

/** `GPUAdapter.prototype.requestDevice`: the device the native host made for the asking engine. */
[[nodiscard]] inline Value request_device(const Value& self) {
    auto& requests = js::realm_scratch<GpuAdapterRequests>();
    if (!requests.engine || !strict_equals(self, requests.adapter))
        return promise_reject(make_dom_exception(
            "The native host makes a GPU device for an engine only.", "OperationError"));
    const Value device = box_engine(gpu_device_identity(*requests.engine));
    requests.adapter = Value();
    requests.engine = nullptr;
    return promise_resolve(device);
}

[[nodiscard]] inline Value gpu_adapter_prototype() {
    Value& made = js::realm_scratch<GpuAdapterRequests>().prototype;
    if (made.is<Undefined>()) {
        static const Shape& shape = Shape::literal({"requestDevice"});
        made = make_object(
            shape,
            {Value(Function(js::make_closure(std::tuple<>{}, [](auto&, Value self, Args) -> Value {
                return request_device(self);
            })))});
    }
    return made;
}

/** An adapter's class: its method is the one its prototype holds when it is called. */
inline const Class gpu_adapter_class{
    "GPUAdapter",
    nullptr,
    {Method{"requestDevice",
            [](const Value& self, Args arguments) -> Value {
                return call(get(gpu_adapter_prototype(), "requestDevice"), self, arguments);
            }}},
    {},
    nullptr,
    {}};

/** One adapter's object: each read of its `info` is the same object. */
[[nodiscard]] inline Value adapter_object(const js::Nullable<pal::GpuAdapterHandle>& adapter) {
    if (!adapter)
        return Value(js::Null{});
    static const Shape& info_shape =
        Shape::literal({"vendor", "architecture", "device", "description"});
    static const Shape& adapter_shape = Shape::root(&gpu_adapter_class).with("info", true);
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

/**
 * `GPUAdapter`, the realm's one object. The pinned createEngine asks its adapter for its device
 * through the prototype; the native engine has its device when it is created, so its creation
 * makes that request for the program that reads the interface.
 */
[[nodiscard]] inline Value gpu_adapter_interface() {
    struct AdapterInterface {
        Value made;
    };
    Value& made = js::realm_scratch<AdapterInterface>().made;
    if (made.is<Undefined>()) {
        static const Shape& shape = Shape::literal({"prototype"});
        made = make_object(shape, {detail::gpu_adapter_prototype()});
        pal::engine_device_request() = [](Engine& engine) {
            const Value adapter =
                detail::adapter_object(pal::WorkerRealm::current().graphics_adapter());
            if (is_nullish(adapter))
                return;
            auto& requests = js::realm_scratch<detail::GpuAdapterRequests>();
            requests.adapter = adapter;
            requests.engine = &engine;
            static_cast<void>(call(get(adapter, "requestDevice"), adapter, {}));
        };
    }
    return made;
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
