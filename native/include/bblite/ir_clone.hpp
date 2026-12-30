#pragma once

// One structured clone representation for local copies, messages and durable records.
#include <bblite/features/has_file_system.hpp>
#include <bblite/features/web_objects.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/js_structured_clone.hpp>
#if BBLITE_WEB_OBJECTS
#include <bblite/ir_web_streams.hpp>
#endif
#if BBLITE_HAS_FILE_SYSTEM
#include <bblite/ir_file_system.hpp>
#endif
#if BBLITE_WORKERS
#include <bblite/pal_canvas.hpp>
#include <bblite/pal_worker.hpp>
#endif

namespace bbl::js {

/**
 * A program value as HTML's structured clone serializes it: a primitive, an
 * array, an object's own enumerable properties (aliases and cycles kept),
 * an OffscreenCanvas its transfer list holds; a function or another engine
 * object is a DataCloneError.
 */
template <> struct CloneCodec<ir::Value> {
#if BBLITE_WORKERS
    using Canvas = std::shared_ptr<pal::OffscreenCanvas>;
    using Port = std::shared_ptr<pal::MessagePort>;
#endif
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
        if (const auto* bigint = value.get_if<BigInt>())
            return writer.add(pal::CloneBigInt{bigint->to_string()});
        if (const auto* array = value.get_if<Array<ir::Value>>()) {
            const auto [id, fresh] = writer.remember(array->identity());
            if (!fresh)
                return id;
            writer.retain(array->retained_storage());
            pal::CloneArray clone;
            clone.elements.resize(array->size(), pal::CloneArray::hole);
            pal::CloneObject properties;
            ir::detail::each_array_property(
                *array, ir::detail::Enumerability::at_snapshot,
                [&](std::size_t index, const ir::Value& member) {
                    clone.elements[index] = write(writer, member);
                },
                [&](const std::string& key, const ir::Value& member) {
                    properties.properties.emplace_back(key, write(writer, member));
                });
            if (!properties.properties.empty())
                clone.properties = writer.add(std::move(properties));
            writer.replace(id, std::move(clone));
            return id;
        }
        if (const auto* object = value.get_if<ir::EngineObject>()) {
            if (const auto* view = object->get_if<DataView>())
                return clone_write(writer, *view);
            if (object->kind() != ir::detail::NativeKind::handle) {
                const auto [id, fresh] = writer.remember(object->address());
                if (fresh)
                    writer.replace(id, writer.take(write(writer, *object->plain())));
                return id;
            }
        }
#if BBLITE_WORKERS
        if (const auto* object = value.get_if<ir::EngineObject>()) {
            if (const auto* canvas = object->get_if<Canvas>())
                return clone_write(writer, *canvas);
            if (const auto* port = object->get_if<Port>())
                return clone_write(writer, *port);
            throw pal::DataCloneError("This engine object cannot be structured-cloned.");
        }
#endif
        if (const auto* reference = value.get_if<ir::ObjectRef>()) {
            if (auto* node = reference->gc_node()) {
                writer.retain_pin(node,
                                  [](void* p) noexcept { static_cast<js::gc::Node*>(p)->unpin(); });
                node->pin();
            }
            const ir::Object& object = **reference;
#if BBLITE_WEB_OBJECTS
            if (const auto* host = std::get_if<ir::HostObject>(&object.internal)) {
                if (const auto* view = host->get_if<ir::DataViewState>())
                    return clone_write(writer, view->view);
                if (const auto* blob = host->get_if<Blob>())
                    return CloneCodec<Blob>::write(writer, *blob, &object);
#if BBLITE_HAS_FILE_SYSTEM
                if (const auto* entry = host->get_if<pal::FileSystemEntry>()) {
                    const auto [id, fresh] = writer.remember(&object);
                    if (fresh)
                        writer.replace(id, *entry);
                    return id;
                }
#endif
                throw pal::DataCloneError("This platform object cannot be structured-cloned.");
            }
#endif
            if (const auto* buffer = std::get_if<ArrayBuffer>(&object.internal))
                return clone_write(writer, *buffer);
            if (const auto* typed = std::get_if<ir::TypedArrayState>(&object.internal))
                return std::visit([&](const auto& numbers) { return clone_write(writer, numbers); },
                                  typed->numbers);
            if (const auto* date = std::get_if<ir::DateState>(&object.internal))
                return clone_write(writer, date->date);
            if (const auto* collection = std::get_if<ir::Collection>(&object.internal)) {
                const auto [id, fresh] = writer.remember(&object);
                if (!fresh)
                    return id;
                // Getters on a key or value can clear or grow the source.
                const auto entries = collection->entries;
                if (collection->kind == ir::Collection::Kind::map) {
                    pal::CloneMap clone;
                    for (const auto& [entry_key, entry_value] : entries)
                        if (!entry_key.is<ir::Hole>()) {
                            const auto key = write(writer, entry_key);
                            clone.entries.emplace_back(key, write(writer, entry_value));
                        }
                    writer.replace(id, std::move(clone));
                    return id;
                }
                if (collection->kind == ir::Collection::Kind::set) {
                    pal::CloneSet clone;
                    for (const auto& [entry_key, _] : entries)
                        if (!entry_key.is<ir::Hole>())
                            clone.elements.push_back(write(writer, entry_key));
                    writer.replace(id, std::move(clone));
                    return id;
                }
                throw pal::DataCloneError("A weak collection cannot be structured-cloned.");
            }
            if (ir::is_arguments(object))
                throw pal::DataCloneError("#<Object> could not be cloned.");
            const auto [id, fresh] = writer.remember(&object);
            if (!fresh)
                return id;
            pal::CloneObject clone;
            ir::detail::NamedKeys(object).each(
                value, [&](const std::string& key, const ir::Value& member) {
                    clone.properties.emplace_back(key, write(writer, member));
                });
            writer.replace(id, std::move(clone));
            return id;
        }
        throw pal::DataCloneError("This value cannot be structured-cloned.");
    }
    static void read_properties(pal::CloneReader& reader, const pal::CloneObject& object,
                                const ir::Value& value) {
        for (const auto& [key, property] : object.properties) {
            ir::PropertyCache cache;
            ir::define(value, key, read(reader, property), cache);
        }
    }
    static ir::Value read(pal::CloneReader& reader, pal::CloneId id) {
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
        if (const auto* bigint = std::get_if<pal::CloneBigInt>(&node)) {
            const auto parsed = BigInt::parse(bigint->decimal);
            if (!parsed)
                throw pal::DataCloneError("Invalid BigInt in structured clone.");
            return ir::Value(*parsed);
        }
        if (std::holds_alternative<pal::CloneBuffer>(node))
            return reader.wrapped(
                id, [&] { return ir::array_buffer_value(clone_read<ArrayBuffer>(reader, id)); });
        if (const auto* view = std::get_if<pal::CloneView>(&node)) {
            return reader.wrapped(id, [&] {
#if BBLITE_WEB_OBJECTS
                if (view->kind == pal::CloneViewKind::data_view) {
                    auto data = clone_read<DataView>(reader, id);
                    return ir::detail::make_builtin(
                        ir::data_view_class, ir::HostObject(ir::DataViewState{
                                                 std::move(data), read(reader, view->buffer)}));
                }
#endif
                ir::Value result;
                if (!for_json_clone_view([&]<typename View>(pal::CloneViewKind kind) {
                        if (kind != view->kind)
                            return false;
                        using T = typename View::value_type;
                        auto typed = clone_read<TypedArray<T>>(reader, id);
                        result = ir::detail::make_typed_object(ir::detail::TypedClass<T>::table,
                                                               std::move(typed),
                                                               read(reader, view->buffer));
                        return true;
                    }))
                    throw pal::DataCloneError("Unsupported program buffer view.");
                return result;
            });
        }
        if (std::holds_alternative<pal::CloneDate>(node))
            return reader.wrapped(id, [&] {
                return ir::detail::make_builtin(ir::date_class,
                                                ir::DateState{clone_read<Date>(reader, id)});
            });
#if BBLITE_WEB_OBJECTS
        if (std::holds_alternative<pal::CloneBlob>(node))
            return reader.wrapped(id, [&] { return ir::blob_value(clone_read<Blob>(reader, id)); });
#endif
        if (const auto* known = reader.recalled<ir::Value>(id))
            return *known;
#if BBLITE_HAS_FILE_SYSTEM
        if (const auto* entry = std::get_if<pal::FileSystemEntry>(&node)) {
            ir::Value value = ir::file_system_handle_value(*entry);
            reader.remember(id, value);
            return value;
        }
#endif
#if BBLITE_WORKERS
        if (std::holds_alternative<pal::CloneTransfer>(node)) {
            auto resource = reader.take_transfer(id);
            if (auto* payload = dynamic_cast<pal::TransferredPort*>(resource.get())) {
                ir::Value value = ir::box_engine(pal::MessagePort::receive(std::move(*payload)));
                reader.remember(id, value);
                return value;
            }
            if (auto* payload = dynamic_cast<pal::TransferredCanvas*>(resource.get())) {
                ir::Value value =
                    ir::box_engine(pal::OffscreenCanvas::receive(std::move(*payload)));
                reader.remember(id, value);
                return value;
            }
            throw pal::DataCloneError("Transferred resource is not a supported program value.");
        }
#endif
        if (const auto* array = std::get_if<pal::CloneArray>(&node)) {
            Array<ir::Value> elements(array->elements.size());
            ir::Value value(elements);
            reader.remember(id, value);
            for (std::size_t index = 0; index < elements.size(); ++index) {
                const auto child = array->elements[index];
                elements[index] =
                    child == pal::CloneArray::hole ? ir::Value(ir::Hole{}) : read(reader, child);
            }
            if (array->properties)
                read_properties(reader, reader.get<pal::CloneObject>(*array->properties),
                                ir::detail::array_properties(elements, true));
            return value;
        }
        if (const auto* map = std::get_if<pal::CloneMap>(&node)) {
            ir::Value value = ir::make_map();
            reader.remember(id, value);
            for (const auto& [entry_key, entry_value] : map->entries)
                static_cast<void>(
                    ir::map_set(value, read(reader, entry_key), read(reader, entry_value)));
            return value;
        }
        if (const auto* set = std::get_if<pal::CloneSet>(&node)) {
            ir::Value value = ir::make_set();
            reader.remember(id, value);
            for (const pal::CloneId entry_key : set->elements)
                static_cast<void>(ir::set_add(value, read(reader, entry_key)));
            return value;
        }
        if (const auto* object = std::get_if<pal::CloneObject>(&node)) {
            ir::Value value = ir::make_literal();
            reader.remember(id, value);
            read_properties(reader, *object, value);
            return value;
        }
        throw pal::DataCloneError("This message value is not received as a program value.");
    }
};

} // namespace bbl::js

namespace bbl::ir {

/** Read the transfer sequence before serialization. Its getters can subsequently
 * empty the source list; retain each resource until the transfer is complete. */
template <class Send> auto with_message_transfers(const Value& transfer, Send send) {
    std::vector<std::shared_ptr<pal::Transferable>> retained;
    if (!transfer.is<Undefined>()) {
        if (!detail::iterable(transfer) || transfer.is<std::string>())
            throw js::NamedError("TypeError", "The transfer list must be a sequence of objects.");
        Iteration iteration(transfer);
        while (auto entry = iteration.next()) {
            std::shared_ptr<pal::Transferable> resource;
            if (const auto* bytes = detail::internal_of<js::ArrayBuffer>(*entry))
                resource = js::transferable_buffer(*bytes);
#if BBLITE_WORKERS
            if (const auto* object = entry->get_if<EngineObject>()) {
                if (const auto* canvas = object->get_if<std::shared_ptr<pal::OffscreenCanvas>>())
                    resource = *canvas;
                if (const auto* port = object->get_if<std::shared_ptr<pal::MessagePort>>())
                    resource = *port;
            }
#endif
            if (!resource) {
                if (!is_object_like(*entry))
                    throw js::NamedError("TypeError", "A transfer list entry is not an object.");
                throw js::make_dom_exception("This object is not transferable.", "DataCloneError");
            }
            retained.push_back(std::move(resource));
        }
    }
    try {
        return send(js::transfer_list(retained));
    } catch (const pal::DataCloneError& error) {
        throw js::make_dom_exception(error.what(), "DataCloneError");
#if BBLITE_WORKERS
    } catch (const pal::InvalidCanvasState& error) {
        throw js::make_dom_exception(error.what(), "InvalidStateError");
#endif
    }
}

/** The serialized message of `message`, its transfer list's transferables transferred. */
[[nodiscard]] inline pal::SerializedMessage serialized_message(const Value& message,
                                                               const Value& transfer) {
    return with_message_transfers(
        transfer, [&](const auto& transfers) { return js::serialize_message(message, transfers); });
}

/** The local realm uses the same codec as messages and stored records. */
[[nodiscard]] inline Value structured_clone(const Value& value) {
    return js::structured_clone(value);
}

/** StructuredSerializeWithTransfer for the local realm. */
[[nodiscard]] inline Value structured_clone(Value value, const Value& options) {
    if (is_nullish(options))
        return structured_clone(value);
    if (!is_object_like(options))
        throw js::NamedError("TypeError", "Structured clone options must be an object.");
    const auto transfer = get(options, "transfer");
    return with_message_transfers(
        transfer, [&](const auto& transfers) { return js::structured_clone(value, transfers); });
}

} // namespace bbl::ir
