#pragma once
// The File System Access API for IR programs in a window application (`browser:file-system`):
// `showDirectoryPicker()` and the handles of the folder it gives. A handle holds its entry
// (`pal::FileSystemEntry`); every operation settles a promise, as the browser's does. The user
// granted the folder in the host's dialog, so its permissions are granted.
#include <bblite/ir_web_streams.hpp>
#include <bblite/pal_file_system.hpp>
#include <bblite/pal_window_realm.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::ir {

namespace detail {
/** A FileSystemWritableFileStream: the contents its close writes, and where the next write goes. */
struct FileWriteState {
    pal::FileSystemEntry file;
    std::vector<std::uint8_t> bytes;
    std::size_t position = 0;
    bool open = true;
};

[[nodiscard]] inline Value file_system_kind(const Value& self, Args arguments);
[[nodiscard]] inline Value file_system_name(const Value& self, Args arguments);
[[nodiscard]] inline Value file_system_is_same_entry(const Value& self, Args arguments);
[[nodiscard]] inline Value file_system_permission(const Value& self, Args arguments);
[[nodiscard]] inline Value file_system_remove(const Value& self, Args arguments);
[[nodiscard]] inline Value file_handle_get_file(const Value& self, Args arguments);
[[nodiscard]] inline Value file_handle_create_writable(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_get_file(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_get_directory(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_remove_entry(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_resolve(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_keys(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_values(const Value& self, Args arguments);
[[nodiscard]] inline Value directory_entries(const Value& self, Args arguments);
[[nodiscard]] inline Value file_stream_write(const Value& self, Args arguments);
[[nodiscard]] inline Value file_stream_seek(const Value& self, Args arguments);
[[nodiscard]] inline Value file_stream_truncate(const Value& self, Args arguments);
[[nodiscard]] inline Value file_stream_close(const Value& self, Args arguments);
[[nodiscard]] inline Value file_stream_abort(const Value& self, Args arguments);
} // namespace detail

inline const Class file_system_handle_class{
    "FileSystemHandle",
    nullptr,
    {{"isSameEntry", &detail::file_system_is_same_entry},
     {"queryPermission", &detail::file_system_permission},
     {"requestPermission", &detail::file_system_permission},
     {"remove", &detail::file_system_remove}},
    {{"kind", &detail::file_system_kind, nullptr}, {"name", &detail::file_system_name, nullptr}},
    nullptr,
    {}};
inline const Class file_system_file_handle_class{
    "FileSystemFileHandle",
    &file_system_handle_class,
    {{"getFile", &detail::file_handle_get_file},
     {"createWritable", &detail::file_handle_create_writable}},
    {},
    nullptr,
    {},
    {"move"}};
inline const Class file_system_directory_handle_class{
    "FileSystemDirectoryHandle",
    &file_system_handle_class,
    {{"getFileHandle", &detail::directory_get_file},
     {"getDirectoryHandle", &detail::directory_get_directory},
     {"removeEntry", &detail::directory_remove_entry},
     {"resolve", &detail::directory_resolve},
     {"keys", &detail::directory_keys},
     {"values", &detail::directory_values},
     {"entries", &detail::directory_entries},
     {"@@asyncIterator", &detail::directory_entries}},
    {},
    nullptr,
    {}};
inline const Class file_system_writable_class{"FileSystemWritableFileStream",
                                              nullptr,
                                              {{"write", &detail::file_stream_write},
                                               {"seek", &detail::file_stream_seek},
                                               {"truncate", &detail::file_stream_truncate},
                                               {"close", &detail::file_stream_close},
                                               {"abort", &detail::file_stream_abort}},
                                              {},
                                              nullptr,
                                              {},
                                              {"getWriter", "locked"}};

/** The handle of a file or a folder. */
[[nodiscard]] inline Value file_system_handle_value(pal::FileSystemEntry entry) {
    const auto& cls =
        entry.directory ? file_system_directory_handle_class : file_system_file_handle_class;
    return detail::make_builtin(cls, HostObject(std::move(entry)));
}

namespace detail {
/** What `operation` gives, as a promise; what it throws rejects the promise. */
template <typename Operation> [[nodiscard]] Value promised(Operation&& operation) {
    js::Promise<Value> promise;
    run_native_reaction(promise, [&](const Value&) -> Value { return operation(); }, Value());
    return promise_object(std::move(promise));
}

[[nodiscard]] inline const pal::FileSystemEntry& file_system_entry(const Value& self,
                                                                   std::string_view what) {
    return host_of<pal::FileSystemEntry>(self, what);
}

/** A boolean member of an options argument; false where there is none. */
[[nodiscard]] inline bool option_flag(Args arguments, std::size_t index, std::string_view name) {
    const Value options = argument(arguments, index);
    return !is_nullish(options) && truthy(get(options, name));
}

/** A method's required argument at 0. */
[[nodiscard]] inline Value required_argument(Args arguments, std::string_view what) {
    if (arguments.empty())
        throw js::NamedError("TypeError", "Failed to execute '" + std::string(what) +
                                              "': 1 argument required, but only 0 present.");
    return arguments[0];
}

inline Value file_system_kind(const Value& self, Args) {
    return Value(std::string(
        file_system_entry(self, "FileSystemHandle.kind").directory ? "directory" : "file"));
}
inline Value file_system_name(const Value& self, Args) {
    return Value(file_system_entry(self, "FileSystemHandle.name").name);
}
inline Value file_system_is_same_entry(const Value& self, Args arguments) {
    return promised([&] {
        return Value(file_system_entry(self, "FileSystemHandle.isSameEntry") ==
                     file_system_entry(required_argument(arguments, "isSameEntry"),
                                       "FileSystemHandle.isSameEntry"));
    });
}
inline Value file_system_permission(const Value& self, Args) {
    return promised([&] {
        static_cast<void>(file_system_entry(self, "FileSystemHandle.queryPermission"));
        return Value(std::string("granted"));
    });
}
inline Value file_system_remove(const Value& self, Args arguments) {
    return promised([&] {
        pal::remove_file_system_entry(file_system_entry(self, "FileSystemHandle.remove"),
                                      option_flag(arguments, 0, "recursive"));
        return Value();
    });
}

inline Value file_handle_get_file(const Value& self, Args) {
    return promised([&] {
        auto file =
            pal::read_file_system_file(file_system_entry(self, "FileSystemFileHandle.getFile"));
        return blob_value(js::Blob::from_bytes(
            std::move(file.bytes), "",
            pal::FileIdentity{std::move(file.display_name), file.last_modified}));
    });
}
inline Value file_handle_create_writable(const Value& self, Args arguments) {
    return promised([&] {
        const auto& file = file_system_entry(self, "FileSystemFileHandle.createWritable");
        pal::require_file_system_folder(file);
        std::vector<std::uint8_t> contents;
        if (option_flag(arguments, 0, "keepExistingData"))
            contents = pal::read_file_system_file(file).bytes;
        return make_builtin(file_system_writable_class,
                            HostObject(FileWriteState{file, std::move(contents)}));
    });
}

[[nodiscard]] inline Value directory_child(const Value& self, Args arguments, bool directory,
                                           std::string_view what) {
    return promised([&] {
        const auto& parent = file_system_entry(self, what);
        const std::string name = to_string(required_argument(arguments, what));
        return file_system_handle_value(
            pal::file_system_child(parent, name, directory, option_flag(arguments, 1, "create")));
    });
}
inline Value directory_get_file(const Value& self, Args arguments) {
    return directory_child(self, arguments, false, "getFileHandle");
}
inline Value directory_get_directory(const Value& self, Args arguments) {
    return directory_child(self, arguments, true, "getDirectoryHandle");
}
inline Value directory_remove_entry(const Value& self, Args arguments) {
    return promised([&] {
        const auto& directory = file_system_entry(self, "removeEntry");
        const std::string name = to_string(required_argument(arguments, "removeEntry"));
        pal::remove_file_system_child(directory, name, option_flag(arguments, 1, "recursive"));
        return Value();
    });
}
inline Value directory_resolve(const Value& self, Args arguments) {
    return promised([&] {
        const auto names = pal::file_system_path(
            file_system_entry(self, "resolve"),
            file_system_entry(required_argument(arguments, "resolve"), "resolve"));
        if (!names)
            return Value(Null{});
        Array<Value> path;
        for (const auto& name : *names)
            path.push_back(Value(name));
        return Value(path);
    });
}

/** The folder's entries, read at the iterator's first step, each as `item` gives it. */
[[nodiscard]] inline js::AsyncIterator<Value>
directory_iteration(pal::FileSystemEntry directory, Value (*item)(pal::FileSystemEntry)) {
    auto children = pal::file_system_children(directory);
    for (auto& child : children)
        co_yield item(std::move(child));
}
inline Value directory_keys(const Value& self, Args) {
    return make_async_generator(
        directory_iteration(file_system_entry(self, "FileSystemDirectoryHandle.keys"),
                            [](pal::FileSystemEntry entry) { return Value(entry.name); }));
}
inline Value directory_values(const Value& self, Args) {
    return make_async_generator(directory_iteration(
        file_system_entry(self, "FileSystemDirectoryHandle.values"), &file_system_handle_value));
}
inline Value directory_entries(const Value& self, Args) {
    return make_async_generator(directory_iteration(
        file_system_entry(self, "FileSystemDirectoryHandle.entries"),
        [](pal::FileSystemEntry entry) {
            const Value name(entry.name);
            return Value(Array<Value>{name, file_system_handle_value(std::move(entry))});
        }));
}

[[nodiscard]] inline FileWriteState& open_file_stream(const Value& self, std::string_view what) {
    auto& stream = host_of<FileWriteState>(self, what);
    if (!stream.open)
        throw js::NamedError("TypeError", "Cannot write to a closing writable stream.");
    return stream;
}
/** A position or a size of a write command, bounded as a file's contents are. */
[[nodiscard]] inline std::size_t file_offset(const Value& value) {
    const double number = to_number(value);
    if (!(number >= 0))
        throw js::NamedError("TypeError", "Value is outside the 'unsigned long long' value range.");
    if (number > static_cast<double>(js::maximum_blob_bytes))
        throw js::make_dom_exception("The file exceeds the native 64 MiB bound.",
                                     "QuotaExceededError");
    return static_cast<std::size_t>(number);
}
inline void truncate_file_stream(FileWriteState& stream, const Value& size) {
    stream.bytes.resize(file_offset(size));
    stream.position = std::min(stream.position, stream.bytes.size());
}
inline void write_file_data(FileWriteState& stream, const Value& data) {
    std::string bytes;
    append_body_bytes(bytes, data, js::maximum_blob_bytes - stream.position,
                      "The file exceeds the native 64 MiB bound.");
    const std::size_t end = stream.position + bytes.size();
    if (stream.bytes.size() < end)
        stream.bytes.resize(end);
    std::copy(bytes.begin(), bytes.end(),
              stream.bytes.begin() + static_cast<std::ptrdiff_t>(stream.position));
    stream.position = end;
}
/** `write(data)`: bytes, a Blob or text at the cursor, or a `{ type }` command. */
inline Value file_stream_write(const Value& self, Args arguments) {
    return promised([&] {
        auto& stream = open_file_stream(self, "FileSystemWritableFileStream.write");
        const Value data = required_argument(arguments, "write");
        const Value type = is_program_object(data) && !internal_of<HostObject>(data) &&
                                   !internal_of<js::ArrayBuffer>(data) && !typed_values(data)
                               ? get(data, "type")
                               : Value();
        if (type.is<Undefined>()) {
            write_file_data(stream, data);
            return Value();
        }
        const std::string command = to_string(type);
        const auto member = [&](std::string_view name) {
            const Value value = get(data, name);
            if (is_nullish(value))
                throw js::make_dom_exception("Invalid params passed. " + command + " requires a " +
                                                 std::string(name) + " argument",
                                             "SyntaxError");
            return value;
        };
        if (command == "write") {
            if (const Value position = get(data, "position"); !is_nullish(position))
                stream.position = file_offset(position);
            write_file_data(stream, member("data"));
        } else if (command == "seek") {
            stream.position = file_offset(member("position"));
        } else if (command == "truncate") {
            truncate_file_stream(stream, member("size"));
        } else {
            throw js::NamedError("TypeError", "The provided value '" + command +
                                                  "' is not a valid enum value of type "
                                                  "WriteCommandType.");
        }
        return Value();
    });
}
inline Value file_stream_seek(const Value& self, Args arguments) {
    return promised([&] {
        open_file_stream(self, "FileSystemWritableFileStream.seek").position =
            file_offset(required_argument(arguments, "seek"));
        return Value();
    });
}
inline Value file_stream_truncate(const Value& self, Args arguments) {
    return promised([&] {
        truncate_file_stream(open_file_stream(self, "FileSystemWritableFileStream.truncate"),
                             required_argument(arguments, "truncate"));
        return Value();
    });
}
/** `close()`: the file takes the stream's contents, whole. */
inline Value file_stream_close(const Value& self, Args) {
    return promised([&] {
        auto& stream = open_file_stream(self, "FileSystemWritableFileStream.close");
        stream.open = false;
        pal::write_file_system_file(stream.file, stream.bytes);
        return Value();
    });
}
/** `abort()`: the file keeps its contents. */
inline Value file_stream_abort(const Value& self, Args) {
    return promised([&] {
        host_of<FileWriteState>(self, "FileSystemWritableFileStream.abort").open = false;
        return Value();
    });
}

/** `startIn`: a well-known folder's name or a handle, whose own folder a file's is. */
[[nodiscard]] inline pal::FileSystemStart picker_start(const Value& options) {
    const Value start = is_nullish(options) ? Value() : get(options, "startIn");
    if (start.is<Undefined>())
        return {};
    if (const auto* host = internal_of<HostObject>(start))
        if (const auto* entry = host->get_if<pal::FileSystemEntry>())
            return *entry;
    const std::string name = to_string(start);
    constexpr std::array<std::string_view, 6> folders{"desktop", "documents", "downloads",
                                                      "music",   "pictures",  "videos"};
    if (std::find(folders.begin(), folders.end(), name) == folders.end())
        throw js::NamedError("TypeError", "The provided value '" + name +
                                              "' is not a valid enum value of type "
                                              "WellKnownDirectory.");
    return name;
}

[[nodiscard]] inline Value show_directory_picker(Args arguments) {
    return promised([&] {
        auto picked = pal::choose_directory(pal::window_document_engine(),
                                            picker_start(argument(arguments, 0)));
        if (!picked)
            throw js::make_dom_exception("Failed to execute 'showDirectoryPicker' on 'Window': "
                                         "The user aborted a request.",
                                         "AbortError");
        return file_system_handle_value(std::move(*picked));
    });
}
} // namespace detail

/** Gives the Window its `showDirectoryPicker` where the host has one, before the program runs. */
inline void install_directory_picker() {
    if (!pal::picks_directories())
        return;
    PropertyCache cache;
    define(window_object(), "showDirectoryPicker", native_function(&detail::show_directory_picker),
           cache);
}

} // namespace bbl::ir
