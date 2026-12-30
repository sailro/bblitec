#pragma once

// Event targets for the IR's dynamic property reads and handler assignments.
// The JS IndexedDB implementation owns scheduling, keys, transactions and persistence.
#include <bblite/ir_clone.hpp>
#include <bblite/js_indexed_db.hpp>

namespace bbl::ir {

namespace detail {
inline void idb_property(const Value& object, std::string_view name, const Value& value) {
    PropertyCache cache;
    set(object, name, value, cache);
}

/** The event object of an `IdbEvent`, whose methods act for as long as it is dispatched. */
struct IdbEventObject {
    explicit IdbEventObject(Value target) : target(std::move(target)) {}
    EventDispatchScope scope;
    Value target;
    Value object;
};

/** What an event crosses from its target: a request, its transaction, their database. */
struct IdbPath {
    template <typename Event>
    [[nodiscard]] static Array<Value> of(const Event&, const Value& object) {
        Array<Value> path;
        for (Value node = get(object, "target"); !is_nullish(node);) {
            path.push_back(node);
            const Value transaction = get(node, "transaction");
            node = is_nullish(transaction) ? get(node, "db") : transaction;
        }
        return path;
    }
};

inline void idb_fire(const Value& target, std::string_view handler, const js::IdbEvent& event) {
    if (!event.object)
        event.object = std::make_shared<IdbEventObject>(target);
    auto& made = *static_cast<IdbEventObject*>(event.object.get());
    const Value listener = get(target, handler);
    if (!listener.is<Function>())
        return;
    if (is_nullish(made.object)) {
        static const Shape& shape = event_shape({"type", "target"});
        made.object = event_object<IdbPath>(
            shape, static_cast<const TargetEventFlags&>(event),
            Value(std::string(handler.substr(std::string_view("on").size()))), made.target);
    }
    static_cast<void>(call(listener, target, Args{made.object}));
}

template <typename Handle>
js::IdbHandler idb_failure(const Value& target, const Handle& handle, std::string_view handler) {
    return js::make_closure(std::tuple{target, handle, handler},
                            [](auto& env, const js::IdbEvent& event) {
                                const auto& [object, source, name] = env;
                                if (const auto error = source.error())
                                    idb_property(object, "error", caught(*error));
                                if constexpr (!std::is_same_v<Handle, js::IdbTransaction>)
                                    idb_property(object, "readyState", Value(std::string("done")));
                                idb_fire(object, name, event);
                            });
}

inline void idb_store_names(const Value& db) {
    const auto names = host_of<js::IdbDatabase>(db, "IDBDatabase").object_store_names();
    Array<Value> items;
    for (double index = 0; index < names.length(); ++index)
        items.push_back(Value(*names.item(index)));
    idb_property(db, "objectStoreNames", Value(items));
}

inline Value idb_result(const Value& previous, const js::IdbDatabase& connection) {
    if (!is_nullish(previous))
        return previous;
    static const Class cls{"IDBDatabase", nullptr, {}, {}, nullptr, {}};
    auto db = make_builtin(cls, HostObject(connection));
    idb_property(db, "name", Value(connection.name()));
    idb_property(db, "version", Value(connection.version()));
    idb_store_names(db);
    return db;
}

using Cursor = js::IdbCursorOf<Value>;
inline Value idb_result(const Value& previous, const js::Nullable<Cursor>& next) {
    if (!next)
        return Value(Null{});
    static const Class cls{"IDBCursorWithValue", nullptr, {}, {}, nullptr, {}};
    auto cursor = is_nullish(previous) ? make_builtin(cls, HostObject(*next)) : previous;
    const auto key = from_json(next->primary_key());
    idb_property(cursor, "primaryKey", key);
    idb_property(cursor, "key", key);
    idb_property(cursor, "value", next->value());
    return cursor;
}

inline Value idb_result(const Value&, const Value& result) { return result; }
inline Value idb_result(const Value&, const js::JsonValue& key) {
    return key.is_undefined() ? Value() : from_json(key);
}

template <typename Request>
Value idb_request(const Request& source, const Value& transaction = Value(Null{})) {
    static const Shape& shape = Shape::literal({"result", "error", "readyState", "transaction"});
    const auto request =
        make_object(shape, {Value(), Value(Null{}), Value(std::string("pending")), transaction});
    const auto handler = [&](std::string_view name) -> js::IdbHandler {
        return js::make_closure(
            std::tuple{request, source, name}, [](auto& env, const js::IdbEvent& event) {
                const auto& [target, native, handler] = env;
                idb_property(target, "result", idb_result(get(target, "result"), native.result()));
                idb_property(target, "readyState", Value(std::string("done")));
                idb_fire(target, handler, event);
            });
    };
    if constexpr (std::is_same_v<Request, js::IdbOpenRequest>)
        source.set_onupgradeneeded(handler("onupgradeneeded"));
    source.set_onsuccess(handler("onsuccess"));
    source.set_onerror(idb_failure(request, source, "onerror"));
    return request;
}

inline Value idb_store(const js::IdbObjectStore& store, const Value& tx) {
    static const Class cls{"IDBObjectStore", nullptr, {}, {}, nullptr, {}};
    auto object = make_builtin(cls, HostObject(store));
    idb_property(object, "name", Value(store.name()));
    idb_property(object, "transaction", tx);
    return object;
}

// The native key codec accepts strings and numbers. Do not JSON-stringify
// other keys: the codec must reject them without invoking user conversions.
inline js::JsonValue idb_key(const Value& key) {
    return key.is<double>() || key.is<std::string>() ? to_json(key) : js::JsonValue{};
}

inline const js::IdbObjectStore& idb_native_store(const Value& store) {
    return host_of<js::IdbObjectStore>(store, "IDBObjectStore");
}
} // namespace detail

inline Value idb_open(const std::string& name, const Value& version) {
    return detail::idb_request(js::IdbFactory{}.open(
        name, version.is<Undefined>() ? std::nullopt : std::optional(to_number(version))));
}

inline void idb_close(const Value& db) {
    detail::host_of<js::IdbDatabase>(db, "IDBDatabase.close").close();
}

inline Value idb_create_object_store(const Value& db, const std::string& name) {
    const auto store = detail::host_of<js::IdbDatabase>(db, "IDBDatabase.createObjectStore")
                           .create_object_store(name);
    detail::idb_store_names(db);
    return detail::idb_store(store, Value(Null{}));
}

inline Value idb_transaction(const Value& db, const Value& stores, const Value& mode) {
    std::vector<std::string> names;
    if (is_array(stores)) {
        for (const auto& item : array_of(stores))
            names.push_back(to_string(item));
    } else {
        names.push_back(to_string(stores));
    }
    const auto access = mode.is<Undefined>() ? std::string("readonly") : to_string(mode);
    const auto tx =
        detail::host_of<js::IdbDatabase>(db, "IDBDatabase.transaction").transaction(names, access);
    static const Class cls{"IDBTransaction", nullptr, {}, {}, nullptr, {}};
    auto object = detail::make_builtin(cls, HostObject(tx));
    detail::idb_property(object, "db", db);
    detail::idb_property(object, "mode", Value(access));
    detail::idb_property(object, "error", Value(Null{}));
    tx.set_oncomplete(js::make_closure(object, [](const Value& target, const js::IdbEvent& event) {
        detail::idb_fire(target, "oncomplete", event);
    }));
    tx.set_onerror(detail::idb_failure(object, tx, "onerror"));
    tx.set_onabort(detail::idb_failure(object, tx, "onabort"));
    return object;
}

inline Value idb_object_store(const Value& tx, const std::string& name) {
    return detail::idb_store(
        detail::host_of<js::IdbTransaction>(tx, "IDBTransaction.objectStore").object_store(name),
        tx);
}

inline Value idb_store_get(const Value& store, const Value& key) {
    return detail::idb_request(detail::idb_native_store(store).get<Value>(detail::idb_key(key)),
                               get(store, "transaction"));
}

inline Value idb_store_put(const Value& store, const Value& value, const Value& key) {
    return detail::idb_request(detail::idb_native_store(store).put(value, detail::idb_key(key)),
                               get(store, "transaction"));
}

inline Value idb_store_delete(const Value& store, const Value& key) {
    return detail::idb_request(detail::idb_native_store(store).remove(detail::idb_key(key)),
                               get(store, "transaction"));
}

inline Value idb_store_open_cursor(const Value& store) {
    return detail::idb_request(detail::idb_native_store(store).open_cursor<Value>(),
                               get(store, "transaction"));
}

inline void idb_cursor_continue(const Value& cursor) {
    detail::host_of<detail::Cursor>(cursor, "IDBCursor.continue").advance();
}

} // namespace bbl::ir
