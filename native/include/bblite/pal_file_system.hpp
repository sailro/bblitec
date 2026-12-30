#pragma once
// The File System Access API's entries (`browser:file-system`): a folder the user picked in the
// host's dialog, and the files and folders under it. A program names a direct child only; no path of
// its own enters this interface.

#include <bblite/pal.hpp>
#include <bblite/pal_structured_clone.hpp>

#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <variant>
#include <vector>

namespace bbl::pal {

/** Where a picker opens: a well-known folder's name (`"documents"`), a handle's folder or neither. */
using FileSystemStart = std::variant<std::monostate, std::string, FileSystemEntry>;

/** Whether this host has a folder picker; without one the Window has no `showDirectoryPicker`. */
[[nodiscard]] bool picks_directories();
/** The folder the user picks; none when they cancel. Synchronous, as every file dialog is. */
[[nodiscard]] std::optional<FileSystemEntry> choose_directory(Engine& engine,
                                                              const FileSystemStart& start);

/** `directory`'s child `name`, made when it is missing and `create` asks for it. */
[[nodiscard]] FileSystemEntry file_system_child(const FileSystemEntry& directory,
                                                const std::string& name, bool child_directory,
                                                bool create);
/** `directory`'s files and folders; an entry of another kind (a device, a socket) is no handle's. */
[[nodiscard]] std::vector<FileSystemEntry> file_system_children(const FileSystemEntry& directory);
/** Removes `directory`'s child `name`, and what a folder holds only when `recursive`. */
void remove_file_system_child(const FileSystemEntry& directory, const std::string& name,
                              bool recursive);
void remove_file_system_entry(const FileSystemEntry& entry, bool recursive);
/** The names from `ancestor` down to `entry`; none when it is not under it. */
[[nodiscard]] std::optional<std::vector<std::string>>
file_system_path(const FileSystemEntry& ancestor, const FileSystemEntry& entry);
[[nodiscard]] SelectedFileSnapshot read_file_system_file(const FileSystemEntry& file);
/** A NotFoundError when the folder of `entry` is gone. */
void require_file_system_folder(const FileSystemEntry& entry);
/** Replaces the file's contents atomically, or makes the file. */
void write_file_system_file(const FileSystemEntry& file, std::span<const std::uint8_t> bytes);

} // namespace bbl::pal
