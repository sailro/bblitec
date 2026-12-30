// The files and folders under a folder the user picked. This translation unit is selected only by
// browser:file-system.

#include <bblite/js_error.hpp>
#include <bblite/pal_file_system.hpp>

#include "pal_file_dialog.hpp"

#include <algorithm>
#include <filesystem>
#include <string_view>
#include <system_error>

namespace bbl::pal {
namespace {

[[noreturn]] void missing_entry() {
    throw js::make_dom_exception("A requested file or directory could not be found at the time an "
                                 "operation was processed.",
                                 "NotFoundError");
}

/** What the file system refused, as the DOMException the API gives for it. */
[[noreturn]] void refused(const std::error_code& error) {
    if (error == std::errc::no_such_file_or_directory)
        missing_entry();
    if (error == std::errc::directory_not_empty)
        throw js::make_dom_exception("The object can not be modified in this way.",
                                     "InvalidModificationError");
    throw js::make_dom_exception(error.message(), "NoModificationAllowedError");
}

/** Whether the entry at `path` is a folder; none when nothing a handle names is there. */
[[nodiscard]] std::optional<bool> entry_kind(const std::filesystem::path& path) {
    std::error_code error;
    const auto status = std::filesystem::status(path, error);
    if (std::filesystem::is_directory(status))
        return true;
    if (std::filesystem::is_regular_file(status))
        return false;
    return std::nullopt;
}

/**
 * A child's path. As in Chromium, a name that would leave the folder or that some file system
 * cannot hold (a reserved character, a trailing dot or space, which Windows drops) is none.
 */
[[nodiscard]] std::filesystem::path child_path(const FileSystemEntry& directory,
                                               const std::string& name) {
    constexpr std::string_view reserved("/\\:*?\"<>|\0", 10);
    if (name.empty() || name.find_first_of(reserved) != name.npos || name.back() == '.' ||
        name.back() == ' ')
        throw js::NamedError("TypeError", "Name is not allowed.");
    return detail::utf8_file_path(directory.path) / detail::utf8_file_path(name);
}

} // namespace

FileSystemEntry file_system_child(const FileSystemEntry& directory, const std::string& name,
                                  bool child_directory, bool create) {
    const auto path = child_path(directory, name);
    const auto kind = entry_kind(path);
    if (kind && *kind != child_directory)
        throw js::make_dom_exception(
            "The path supplied exists, but was not an entry of requested type.",
            "TypeMismatchError");
    if (!kind) {
        if (!create || entry_kind(detail::utf8_file_path(directory.path)) != true)
            missing_entry();
        if (child_directory) {
            std::error_code error;
            if (!std::filesystem::create_directory(path, error) && error)
                refused(error);
        } else {
            write_file_system_file({detail::utf8_path_text(path), name, false}, {});
        }
    }
    return {detail::utf8_path_text(path), name, child_directory};
}

std::vector<FileSystemEntry> file_system_children(const FileSystemEntry& directory) {
    std::error_code error;
    std::filesystem::directory_iterator entries(detail::utf8_file_path(directory.path), error);
    std::vector<FileSystemEntry> children;
    for (const std::filesystem::directory_iterator end; !error && entries != end;
         entries.increment(error)) {
        const auto& path = entries->path();
        if (const auto kind = entry_kind(path))
            children.push_back(
                {detail::utf8_path_text(path), detail::utf8_path_text(path.filename()), *kind});
    }
    if (error)
        refused(error);
    return children;
}

void remove_file_system_entry(const FileSystemEntry& entry, bool recursive) {
    const auto path = detail::utf8_file_path(entry.path);
    if (!entry_kind(path))
        missing_entry();
    std::error_code error;
    if (recursive)
        std::filesystem::remove_all(path, error);
    else
        std::filesystem::remove(path, error);
    if (error)
        refused(error);
}

void remove_file_system_child(const FileSystemEntry& directory, const std::string& name,
                              bool recursive) {
    remove_file_system_entry({detail::utf8_path_text(child_path(directory, name)), name, false},
                             recursive);
}

std::optional<std::vector<std::string>> file_system_path(const FileSystemEntry& ancestor,
                                                         const FileSystemEntry& entry) {
    const auto from = detail::utf8_file_path(ancestor.path);
    const auto to = detail::utf8_file_path(entry.path);
    const auto [rest_from, rest_to] = std::mismatch(from.begin(), from.end(), to.begin(), to.end());
    if (rest_from != from.end())
        return std::nullopt;
    std::vector<std::string> names;
    for (auto name = rest_to; name != to.end(); ++name)
        names.push_back(detail::utf8_path_text(*name));
    return names;
}

SelectedFileSnapshot read_file_system_file(const FileSystemEntry& file) {
    const auto path = detail::utf8_file_path(file.path);
    if (entry_kind(path) != false)
        missing_entry();
    return detail::selected_file_snapshot(path);
}

void require_file_system_folder(const FileSystemEntry& entry) {
    if (entry_kind(detail::utf8_file_path(entry.path).parent_path()) != true)
        missing_entry();
}

void write_file_system_file(const FileSystemEntry& file, std::span<const std::uint8_t> bytes) {
    require_file_system_folder(file);
    try {
        detail::write_file_atomically(detail::utf8_file_path(file.path), bytes,
                                      detail::maximum_selected_file_bytes, "selected file");
    } catch (const std::runtime_error& error) {
        throw js::make_dom_exception(error.what(), "NoModificationAllowedError");
    }
}

} // namespace bbl::pal
