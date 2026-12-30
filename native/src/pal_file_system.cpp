// The files and folders under a folder the user picked. This translation unit is selected only by
// browser:file-system.

#include <bblite/js_data.hpp>
#include <bblite/js_error.hpp>
#include <bblite/pal_file_system.hpp>

#include "pal_file_dialog.hpp"

#include <algorithm>
#include <array>
#include <filesystem>
#include <string_view>
#include <system_error>
#include <utility>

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

/** Whether Chromium's `IsFilenameLegal` refuses a code point wherever it stands in a name. */
[[nodiscard]] bool forbidden_in_name(char32_t point) {
    // The format characters (Unicode's Cf).
    constexpr std::array<std::pair<char32_t, char32_t>, 21> format{
        {{0xad, 0xad},       {0x600, 0x605},     {0x61c, 0x61c},     {0x6dd, 0x6dd},
         {0x70f, 0x70f},     {0x890, 0x891},     {0x8e2, 0x8e2},     {0x180e, 0x180e},
         {0x200b, 0x200f},   {0x202a, 0x202e},   {0x2060, 0x2064},   {0x2066, 0x206f},
         {0xfeff, 0xfeff},   {0xfff9, 0xfffb},   {0x110bd, 0x110bd}, {0x110cd, 0x110cd},
         {0x13430, 0x1343f}, {0x1bca0, 0x1bca3}, {0x1d173, 0x1d17a}, {0xe0001, 0xe0001},
         {0xe0020, 0xe007f}}};
    const bool control = point < 0x20 || (point >= 0x7f && point <= 0x9f);
    const bool noncharacter = (point >= 0xfdd0 && point <= 0xfdef) || (point & 0xfffe) == 0xfffe;
    return control || noncharacter ||
           (point < 0x80 && std::string_view("/\\:*?\"<>|").find(static_cast<char>(point)) !=
                                std::string_view::npos) ||
           std::ranges::any_of(format, [point](const auto& range) {
               return point >= range.first && point <= range.second;
           });
}

/** Whether Windows gives the name to a device or to its shell, whatever the letters' case. */
[[nodiscard]] bool reserved_on_windows(const std::string& lowered) {
    constexpr std::array<std::string_view, 29> devices{
        "con",         "prn",         "aux",         "nul",         "com1",       "com2",
        "com3",        "com4",        "com5",        "com6",        "com7",       "com8",
        "com9",        "lpt1",        "lpt2",        "lpt3",        "lpt4",       "lpt5",
        "lpt6",        "lpt7",        "lpt8",        "lpt9",        "clock$",     "com\xC2\xB9",
        "com\xC2\xB2", "com\xC2\xB3", "lpt\xC2\xB9", "lpt\xC2\xB2", "lpt\xC2\xB3"};
    constexpr std::array<std::string_view, 4> files{"desktop.ini", "thumbs.db", "conin$",
                                                    "conout$"};
    // An extension leaves a device its name, and so do the spaces before it.
    auto device = std::string_view(lowered).substr(0, lowered.find('.'));
    device = device.substr(0, device.find_last_not_of(' ') + 1);
    return std::ranges::find(devices, device) != devices.end() ||
           std::ranges::find(files, lowered) != files.end();
}

/** Whether Windows may take the name for the 8.3 alias of another file's (`PROGRA~1`). */
[[nodiscard]] bool resembles_short_name([[maybe_unused]] std::string_view name) {
#if defined(_WIN32)
    const auto dot = name.find('.');
    return name.find('~') != name.npos && name.find_first_of("+=;, ") == name.npos &&
           (dot == name.npos
                ? name.size() <= 8
                : dot == name.rfind('.') && dot > 0 && dot <= 8 && dot + 4 >= name.size());
#else
    return false;
#endif
}

/**
 * Whether a folder the user picked may hold a child of this name: Chromium's
 * `FileSystemAccessManagerImpl::IsSafePathComponent`, without the embedder's list of dangerous
 * downloads.
 */
[[nodiscard]] bool allowed_child_name(const std::string& name) {
    if (name.empty() || name.back() == '.')
        return false;
    for (std::size_t at = 0; at < name.size();) {
        const auto [point, length] = js::code_point_at(name, at);
        if (forbidden_in_name(point))
            return false;
        at += length;
    }
    const std::string visible = name.substr(name.front() == '.' ? 1 : 0);
    if (js::string_trim(visible) != visible || visible.front() == '.' || visible.front() == '~' ||
        visible.back() == '~' || resembles_short_name(visible))
        return false;
    const auto lowered = js::string_lower(name);
    if (const auto dot = lowered.rfind('.'); dot != lowered.npos) {
        // A shortcut runs or reads another file, and a class identifier hides the file's type.
        const auto extension = std::string_view(lowered).substr(dot + 1);
        if (extension == "lnk" || extension == "scf" || extension == "url" ||
            (extension.starts_with('{') && extension.ends_with('}')))
            return false;
    }
    return !reserved_on_windows(lowered);
}

[[nodiscard]] std::filesystem::path child_path(const FileSystemEntry& directory,
                                               const std::string& name) {
    if (!allowed_child_name(name))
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
