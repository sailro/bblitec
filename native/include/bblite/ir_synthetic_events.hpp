#pragma once

#include <bblite/ir_engine.hpp>
#include <bblite/pal_synthetic_events.hpp>

namespace bbl::ir {
namespace detail {

inline const OwnedDomEvent& owned_event(const Value& self) {
    return host_of<OwnedDomEvent>(self, "Event");
}

template <auto Action> Value event_action(const Value& self, Array<Value>) {
    (owned_event(self).*Action)();
    return {};
}

// Event methods and live properties share the payload with the PAL, even after dispatch.
inline const Class event_class{
    "Event",
    nullptr,
    {{"preventDefault", &event_action<&OwnedDomEvent::prevent_default>},
     {"stopPropagation", &event_action<&OwnedDomEvent::stop_propagation>},
     {"stopImmediatePropagation", &event_action<&OwnedDomEvent::stop_immediate_propagation>},
     {"composedPath",
      [](const Value& self, Array<Value>) {
          return event_composed_path_value(owned_event(self).event());
      }}},
    {{"defaultPrevented",
      [](const Value& self, Array<Value>) {
          return Value(owned_event(self).is_default_prevented());
      },
      nullptr},
     {"eventPhase",
      [](const Value& self, Array<Value>) { return Value(owned_event(self).dom->phase); }, nullptr},
     {"target",
      [](const Value& self, Array<Value>) {
          return event_target_value(owned_event(self).target());
      },
      nullptr},
     {"currentTarget",
      [](const Value& self, Array<Value>) {
          return event_target_value(owned_event(self).target(true));
      },
      nullptr}},
    nullptr,
    {}};

// The PAL reads just the members of this event's init dictionary. Do not spread
// or stringify the object: unrelated getters and cyclic properties are legal.
inline js::JsonValue event_options(Value init, Value& related_target, Array<Value>& samples) {
    if (is_nullish(init))
        return {};
    return js::JsonValue::from_record_view(
        [init = std::move(init), &related_target, &samples](std::string_view key) {
            const auto value = get(init, key);
            if (key == "bubbles" || key == "cancelable" || key == "composed")
                return to_json(truthy(value));
            if (key == "coalescedEvents" && !value.is<Undefined>()) {
                // Web IDL copies the sequence, not its PointerEvent objects.
                if (is_nullish(value) || type_of(value) != "object")
                    throw js::NamedError("TypeError", "Expected a sequence of PointerEvents.");
                Iteration entries(value);
                while (auto entry = entries.next()) {
                    if (owned_event(*entry).event().payload_kind != DomInputEventKind::Pointer)
                        throw js::NamedError("TypeError", "Expected a PointerEvent.");
                    samples.push_back(*entry);
                }
                return js::JsonValue{};
            }
            if (key == "relatedTarget" && !is_nullish(value)) {
                related_target = value;
                return js::JsonValue::from_native(
                    unbox_engine<DomEventTargetValue>(value, "an EventTarget"));
            }
            if (!is_nullish(value) && !value.is<double>() && !value.is<bool>() &&
                !value.is<std::string>())
                throw Unsupported("An event init member requires a primitive value.");
            return to_json(value);
        },
        {});
}

} // namespace detail

template <class Fields>
[[nodiscard]] Value make_synthetic_event(std::string type, const Value& init,
                                         DomInputEventKind kind, bool keyboard, Fields fields) {
    // Retain the original JS identity before dispatch binds an owning document.
    Value related_target(Null{});
    Array<Value> samples;
    const auto options = detail::event_options(init, related_target, samples);
    const auto event = keyboard ? synthetic_keyboard_event_from_options(std::move(type), options)
                                : synthetic_event_from_options(std::move(type), kind, options);
    const auto out = detail::make_builtin(detail::event_class, HostObject(event));
    const auto put = [&](std::string_view key, Value value) {
        PropertyCache cache;
        define(out, key, value, cache);
    };
    put(native_event_key, box_engine(event.event_ref()));
    put("type", Value(event.dom->type));
    put("isTrusted", Value(false));
    put("timeStamp", Value(event.dom->time_stamp));
    put("bubbles", Value(event.dom->bubbles));
    put("cancelable", Value(event.dom->cancelable));
    put("composed", Value(event.dom->composed));
    if (event.event().has_mouse_payload())
        put("relatedTarget", std::move(related_target));
    if (kind == DomInputEventKind::Pointer)
        put("getCoalescedEvents",
            Value(Function(js::make_closure(
                std::move(samples), [](const Array<Value>& points, Value, Array<Value>) {
                    return Value(Array<Value>(points.begin(), points.end()));
                }))));
    fields(event, put);
    return out;
}

template <typename Dispatch>
[[nodiscard]] bool dispatch_constructed_event(const Value& record, Dispatch dispatch) {
    const auto& event = detail::owned_event(record);
    const auto previous = detail::constructed_event;
    detail::constructed_event = {event.dom.get(), &record};
    const auto restore = js::finally([&]() noexcept { detail::constructed_event = previous; });
    return dispatch(event);
}

[[nodiscard]] inline bool dispatch_event(Engine& engine, DomEventTarget target, Value record) {
    return dispatch_constructed_event(record, [&](const OwnedDomEvent& event) {
        return dispatch_synthetic_event(engine, target, event);
    });
}

/** Read the base dictionary before detail. The dispatch and every listener share
 * the Event's live flags and the original detail, including cyclic objects. */
[[nodiscard]] inline bool dispatch_custom_event(Engine& engine, DomEventTarget target,
                                                std::string type, const Value& init) {
    if (!is_nullish(init) && type_of(init) != "object" && !init.is<Function>())
        throw js::NamedError("TypeError", "CustomEvent requires an event init dictionary.");
    PlatformCustomEvent custom;
    const auto record =
        make_synthetic_event(std::move(type), init, DomInputEventKind::Event, false,
                             [&](const OwnedDomEvent& event, const auto& put) {
                                 event.set_owner(engine);
                                 custom.dom = event.dom;
                                 Value detail = is_nullish(init) ? Value() : get(init, "detail");
                                 if (detail.is<Undefined>())
                                     detail = Value(Null{});
                                 // The PAL routes by DOM state. IR listeners receive this record directly,
                                 // not a JSON conversion of the detail.
                                 put("detail", std::move(detail));
                             });
    return dispatch_constructed_event(record, [&](const OwnedDomEvent&) {
        return bbl::dispatch_custom_event(engine, target, custom);
    });
}

[[nodiscard]] inline bool dispatch_event(Engine& engine, const Value& receiver, Value record) {
    const auto target = dom_instance_target(receiver, engine);
    if (!target || &dom_target_owner(*target) != &engine)
        throw js::NamedError("TypeError", "dispatchEvent requires a live EventTarget.");
    return dispatch_event(engine, target->target, std::move(record));
}

} // namespace bbl::ir