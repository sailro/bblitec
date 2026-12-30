#pragma once

/**
 * The IR's dedicated workers (`new Worker(url, { type: "module" })`): a
 * program value crossing realms as a structured clone (`CloneCodec<Value>`),
 * a Worker and the worker's global as message targets, an OffscreenCanvas
 * held as an engine object. Included by a program of a worker application.
 */

#include <bblite/ir_clone.hpp>
#include <bblite/pal_async_engine.hpp>
#include <bblite/pal_canvas.hpp>
#include <bblite/pal_worker.hpp>

#include <memory>
#include <string>
#include <vector>

namespace bbl::ir {

/** A Worker the program holds (`new Worker`), as an engine object. */
using WorkerRef = std::shared_ptr<pal::Worker>;
using MessagePortRef = std::shared_ptr<pal::MessagePort>;

/** A worker module's global (`self`), as an engine object: its realm's messaging target. */
struct WorkerGlobal {
    friend bool operator==(WorkerGlobal, WorkerGlobal) { return true; }
};

/** Whether a messaging target is the worker global (`self`), not a Worker. */
[[nodiscard]] inline bool is_worker_global(const Value& target) {
    const auto* object = target.get_if<EngineObject>();
    return object && object->get_if<WorkerGlobal>();
}

inline void set_message_port_onmessage(const MessagePortRef& port, Value listener);
inline void add_message_listener(const Value& target, Value listener);
inline void add_worker_error_listener(const Value& worker, Value listener);

namespace detail {

[[nodiscard]] inline std::optional<bool> worker_object_has(const EngineObject& object,
                                                           std::string_view key) {
    if (object.get_if<WorkerRef>() || object.get_if<WorkerGlobal>())
        return key == "onerror" || key == "onmessage" || key == "onmessageerror";
    if (object.get_if<MessagePortRef>())
        return key == "onmessage" || key == "onmessageerror";
    return std::nullopt;
}

inline bool worker_object_set(const EngineObject& object, std::string_view key,
                              const Value& value) {
    if (object.get_if<WorkerRef>()) {
        if (key == "onerror") {
            if (!is_nullish(value))
                add_worker_error_listener(Value(object), value);
            return true;
        }
        if (key == "onmessage") {
            if (!is_nullish(value))
                add_message_listener(Value(object), value);
            return true;
        }
        if (key == "onmessageerror")
            return true;
    }
    if (const auto* port = object.get_if<MessagePortRef>()) {
        if (key == "onmessage") {
            set_message_port_onmessage(*port, value);
            return true;
        }
        if (key == "onmessageerror")
            return true;
    }
    if (object.get_if<WorkerGlobal>()) {
        if (key == "onmessage") {
            if (!is_nullish(value))
                add_message_listener(Value(object), value);
            return true;
        }
        if (key == "onerror" || key == "onmessageerror")
            return true;
    }
    return false;
}

} // namespace detail

inline void install_worker_object_reads() {
    auto& reads = engine_object_reads();
    reads.worker_has = &detail::worker_object_has;
    reads.worker_set = &detail::worker_object_set;
}

/** `new Worker(url, { type: "module" })`: the worker running the module's `initialize`. */
[[nodiscard]] inline Value create_worker(pal::WorkerEntry entry) {
    install_worker_object_reads();
    return box_engine(pal::WorkerRealm::current().create_worker(entry));
}

/** `worker.postMessage(message, transfer)`, `port.postMessage`, or the worker global's (`is_worker_global`). */
inline void post_message(const Value& target, const Value& message, const Value& transfer) {
    install_worker_object_reads();
    if (const auto* object = target.get_if<EngineObject>()) {
        if (const auto* port = object->get_if<MessagePortRef>(); port && *port) {
            with_message_transfers(transfer, [&](const auto& transfers) {
                (*port)->post_message(message, transfers);
            });
            return;
        }
    }
    auto serialized = serialized_message(message, transfer);
    if (is_worker_global(target)) {
        pal::WorkerRealm::current().post_message(std::move(serialized));
        return;
    }
    unbox_engine<WorkerRef>(target, "a Worker")->post_message(std::move(serialized));
}

namespace detail {
/** The boxed object of `held` while it lives: a listener its target owns must not keep it. */
template <typename Object> [[nodiscard]] auto weak_target(const std::shared_ptr<Object>& held) {
    return [target = std::weak_ptr<Object>(held)] { return box_engine(target.lock()); };
}
/** A `message` listener whose events' target `target` gives: a message's data and its event. */
template <typename Target>
[[nodiscard]] pal::Worker::MessageCallback message_listener(Value listener, Target target) {
    return event_reading_listener<pal::WorkerMessage>(
        std::move(listener), [target = std::move(target)](const pal::WorkerMessage& message) {
            static const Shape& shape = event_shape({"data", "type", "target"});
            const Value receiver = target();
            return event_object(shape, *message, event_path({receiver}), message->data<Value>(),
                                Value(std::string("message")), receiver);
        });
}
} // namespace detail

/** `port.onmessage = listener`: installs or clears the message handler and starts the port. */
inline void set_message_port_onmessage(const MessagePortRef& port, Value listener) {
    install_worker_object_reads();
    if (!port)
        return;
    if (is_nullish(listener)) {
        port->set_message_handler({});
        return;
    }
    port->set_message_handler(
        detail::message_listener(std::move(listener), detail::weak_target(port)));
}

/**
 * A `message` listener of a Worker, or of the worker global
 * (`is_worker_global`): `listener` called with the message event
 * (`message_listener`).
 */
inline void add_message_listener(const Value& target, Value listener) {
    install_worker_object_reads();
    if (is_worker_global(target)) {
        pal::WorkerRealm::current().add_message_listener(detail::message_listener(
            std::move(listener), [] { return box_engine(WorkerGlobal{}); }));
        return;
    }
    const auto worker = unbox_engine<WorkerRef>(target, "a Worker");
    worker->add_message_listener(
        detail::message_listener(std::move(listener), detail::weak_target(worker)));
}

/** A Worker's `error` listener: `listener` called with the event, its message and location. */
inline void add_worker_error_listener(const Value& target, Value listener) {
    const auto worker = unbox_engine<WorkerRef>(target, "a Worker");
    const auto convert = [target =
                              detail::weak_target(worker)](const pal::WorkerErrorEvent& event) {
        static const Shape& shape =
            detail::event_shape({"message", "filename", "lineno", "colno", "type", "target"});
        const Value receiver = target();
        return detail::event_object(
            shape, event, detail::event_path({receiver}), Value(event.message),
            Value(event.filename), Value(static_cast<double>(event.line)),
            Value(static_cast<double>(event.column)), Value(std::string("error")), receiver);
    };
    worker->add_error_listener(
        pal::Worker::ErrorCallback(EventReadingListener<pal::WorkerErrorEvent, decltype(convert)>{
            std::move(listener), convert}));
}

/** `canvas.transferControlToOffscreen()` of a retained window canvas. */
[[nodiscard]] inline Value transfer_control_to_offscreen(UiElementHandle canvas) {
    return box_engine(pal::window_canvas(canvas)->transfer_control_to_offscreen());
}

/**
 * A realm engine (`createEngine`) on `canvas`: a retained window canvas, or
 * an OffscreenCanvas a worker received.
 */
[[nodiscard]] inline std::shared_ptr<Engine> create_realm_engine(EngineOptions options,
                                                                 const Value& canvas) {
    if (const auto* object = canvas.get_if<EngineObject>()) {
        if (const auto* offscreen = object->get_if<std::shared_ptr<pal::OffscreenCanvas>>())
            return pal::create_realm_engine(std::move(options), *offscreen);
    }
    return pal::create_realm_engine(
        std::move(options), pal::window_canvas(unbox_engine<UiElementRef>(canvas, "a canvas")));
}

} // namespace bbl::ir