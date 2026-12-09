#pragma once

/**
 * The IR's dedicated workers (`new Worker(url, { type: "module" })`): a
 * program value crossing realms as a structured clone (`CloneCodec<Value>`),
 * a Worker and the worker's global as message targets, an OffscreenCanvas
 * held as an engine object. Included by a program of a worker application.
 */

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_async_engine.hpp>
#include <bblite/pal_canvas.hpp>
#include <bblite/pal_worker.hpp>

#include <memory>
#include <string>
#include <vector>

namespace bbl::js {

/**
 * A program value as HTML's structured clone serializes it: a primitive, an
 * array, an object's own enumerable properties (aliases and cycles kept),
 * an OffscreenCanvas its transfer list holds; a function or another engine
 * object is a DataCloneError.
 */
template <> struct CloneCodec<ir::Value> {
    using Canvas = std::shared_ptr<pal::OffscreenCanvas>;
    static pal::CloneId write(pal::CloneWriter& writer, const ir::Value& value) {
        if (value.is<ir::Undefined>() || value.is<ir::Hole>())
            return writer.add(pal::CloneUndefined{});
        if (value.is<Null>())
            return writer.add(pal::CloneNull{});
        if (const auto* flag = value.get_if<bool>())
            return writer.add(*flag);
        if (const auto* number = value.get_if<double>())
            return writer.add(*number);
        if (const auto* text = value.get_if<std::string>())
            return writer.add(*text);
        if (const auto* array = value.get_if<Array<ir::Value>>())
            return clone_write(writer, *array);
        if (const auto* object = value.get_if<ir::EngineObject>()) {
            if (const auto* canvas = object->get_if<Canvas>())
                return clone_write(writer, *canvas);
            throw pal::DataCloneError("This engine object cannot be structured-cloned.");
        }
        if (const auto* reference = value.get_if<ir::ObjectRef>()) {
            const ir::Object& object = **reference;
            const auto [id, fresh] = writer.remember(&object);
            if (!fresh)
                return id;
            pal::CloneObject clone;
            for (const auto& [key, slot] : ir::own_keys(object))
                clone.properties.emplace_back(key,
                                              write(writer, ir::own_value(value, object, slot)));
            writer.replace(id, std::move(clone));
            return id;
        }
        throw pal::DataCloneError("This value cannot be structured-cloned.");
    }
    static ir::Value read(pal::CloneReader& reader, pal::CloneId id) {
        if (const auto* known = reader.recalled<ir::Value>(id))
            return *known;
        const auto& node = reader.node(id);
        if (std::holds_alternative<pal::CloneUndefined>(node))
            return ir::Value();
        if (std::holds_alternative<pal::CloneNull>(node))
            return ir::Value(Null{});
        if (const auto* flag = std::get_if<bool>(&node))
            return ir::Value(*flag);
        if (const auto* number = std::get_if<double>(&node))
            return ir::Value(*number);
        if (const auto* text = std::get_if<std::string>(&node))
            return ir::Value(*text);
        if (std::holds_alternative<pal::CloneTransfer>(node))
            return ir::box_engine(clone_read<Canvas>(reader, id));
        if (const auto* array = std::get_if<pal::CloneArray>(&node)) {
            Array<ir::Value> elements(array->elements.size());
            ir::Value value(elements);
            reader.remember(id, value);
            for (std::size_t index = 0; index < elements.size(); ++index)
                elements[index] = read(reader, array->elements[index]);
            return value;
        }
        if (const auto* object = std::get_if<pal::CloneObject>(&node)) {
            ir::Value value = ir::make_literal();
            reader.remember(id, value);
            for (const auto& [key, property] : object->properties) {
                ir::PropertyCache cache;
                ir::define(value, key, read(reader, property), cache);
            }
            return value;
        }
        throw pal::DataCloneError("This message value is not received as a program value.");
    }
};

} // namespace bbl::js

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

/** `new Worker(url, { type: "module" })`: the worker running the module's `initialize`. */
[[nodiscard]] inline Value create_worker(pal::WorkerEntry entry) {
    return box_engine(pal::WorkerRealm::current().create_worker(entry));
}

/** The serialized message of `message`, its transfer list's OffscreenCanvases transferred. */
[[nodiscard]] inline pal::SerializedMessage serialized_message(const Value& message,
                                                               const Value& transfer) {
    std::vector<pal::Transferable*> transfers;
    if (!transfer.is<Undefined>()) {
        const auto* list = transfer.get_if<Array<Value>>();
        if (!list)
            throw Unsupported("A transfer list other than an array is not represented.");
        for (const Value& entry : *list) {
            const auto* object = entry.get_if<EngineObject>();
            if (const auto* canvas =
                    object ? object->get_if<std::shared_ptr<pal::OffscreenCanvas>>() : nullptr;
                canvas && *canvas) {
                transfers.push_back(canvas->get());
                continue;
            }
            if (const auto* port = object ? object->get_if<MessagePortRef>() : nullptr;
                port && *port) {
                transfers.push_back(port->get());
                continue;
            }
            throw Unsupported(
                "A transfer of other than an OffscreenCanvas or MessagePort is not represented.");
        }
    }
    try {
        return js::serialize_message(message, transfers);
    } catch (const pal::DataCloneError& error) {
        throw js::make_dom_exception(error.what(), "DataCloneError");
    }
}

/** `worker.postMessage(message, transfer)`, `port.postMessage`, or the worker global's (`is_worker_global`). */
inline void post_message(const Value& target, const Value& message, const Value& transfer) {
    auto serialized = serialized_message(message, transfer);
    if (is_worker_global(target)) {
        pal::WorkerRealm::current().post_message(std::move(serialized));
        return;
    }
    if (const auto* object = target.get_if<EngineObject>()) {
        if (const auto* port = object->get_if<MessagePortRef>(); port && *port) {
            (*port)->post_message(std::move(serialized));
            return;
        }
    }
    unbox_engine<WorkerRef>(target, "a Worker")->post_message(std::move(serialized));
}

/** A message event as the program reads it: its `data`, the message received. */
[[nodiscard]] inline Value message_event_value(const pal::WorkerMessage& message) {
    static const Shape& shape = Shape::literal({"data"});
    return make_object(shape, {message->data<Value>()});
}

/** `port.onmessage = listener`: installs or clears the message handler and starts the port. */
inline void set_message_port_onmessage(const MessagePortRef& port, Value listener) {
    if (!port)
        return;
    if (is_nullish(listener)) {
        port->set_message_handler({});
        return;
    }
    auto callback = event_reading_listener<pal::WorkerMessage>(
        std::move(listener),
        [](const pal::WorkerMessage& message) { return message_event_value(message); });
    port->set_message_handler(std::move(callback));
}

/** A worker's error event as the program reads it: its message and location. */
[[nodiscard]] inline Value worker_error_value(const pal::WorkerErrorEvent& event) {
    static const Shape& shape = Shape::literal({"message", "filename", "lineno", "colno"});
    return make_object(shape, {Value(event.message), Value(event.filename),
                               Value(static_cast<double>(event.line)),
                               Value(static_cast<double>(event.column))});
}

/**
 * A `message` listener of a Worker, or of the worker global
 * (`is_worker_global`): `listener` called with the message event
 * (`message_event_value`).
 */
inline void add_message_listener(const Value& target, Value listener) {
    auto callback = event_reading_listener<pal::WorkerMessage>(
        std::move(listener),
        [](const pal::WorkerMessage& message) { return message_event_value(message); });
    if (is_worker_global(target))
        pal::WorkerRealm::current().add_message_listener(std::move(callback));
    else
        unbox_engine<WorkerRef>(target, "a Worker")->add_message_listener(std::move(callback));
}

/** A Worker's `error` listener: `listener` called with the error event (`worker_error_value`). */
inline void add_worker_error_listener(const Value& worker, Value listener) {
    const auto convert = [](const pal::WorkerErrorEvent& event) {
        return worker_error_value(event);
    };
    unbox_engine<WorkerRef>(worker, "a Worker")
        ->add_error_listener(pal::Worker::ErrorCallback(
            EventReadingListener<pal::WorkerErrorEvent, decltype(convert)>{std::move(listener),
                                                                           convert}));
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
        std::move(options), pal::window_canvas(unbox_engine<UiElementHandle>(canvas, "a canvas")));
}

} // namespace bbl::ir