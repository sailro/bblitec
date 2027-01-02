#pragma once

// The per-user storage root Web Storage and IndexedDB keep their files under, and the encoding
// that turns a source-chosen name into a file name there.
//
// Where it lives is SDL's answer, not ours: `SDL_GetPrefPath` is the one cross-platform "where
// may this program write" service, and everything stored sits under a single bblitec namespace
// inside it.
//
// A name is arbitrary JavaScript text and a filename is not, so a name is encoded rather than
// used: every byte outside `[a-z0-9-]` becomes `_` plus two hex digits. `_` and the upper-case
// letters are themselves encoded, which makes the mapping injective also where the host ignores
// case -- two names cannot land on one file -- and leaves no `.`, no separator and no reserved
// character, so no name can name a path outside the root or a filename the host refuses.
//
// Earlier builds kept upper-case letters as they are; `storage_file` renames such a file when its
// name, or one the host takes for it, is first used.

#include <bblite/pal.hpp>

#include <charconv>
#include <cstddef>
#include <filesystem>
#include <mutex>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <SDL3/SDL.h>

#include "pal_file_io.hpp"

namespace bbl::pal::detail {

/** The organisation/application pair every bblitec build stores under. */
inline constexpr const char* kPrefOrganisation = "bblitec";
inline constexpr const char* kPrefApplication = "web-storage";

/** An encoded name longer than this cannot be stored on every host. */
inline constexpr std::size_t kMaximumEncodedNameLength = 180;

inline void append_encoded_byte(std::string& encoded, unsigned char byte) {
    static constexpr char kHex[] = "0123456789ABCDEF";
    encoded.push_back('_');
    encoded.push_back(kHex[(byte >> 4) & 0xFu]);
    encoded.push_back(kHex[byte & 0xFu]);
}

[[nodiscard]] inline std::string encode_storage_name(const std::string& name, const char* what) {
    std::string encoded;
    encoded.reserve(name.size() + 1);
    // A leading letter so the empty name -- which JavaScript allows -- is still a valid file
    // name, and so no encoded name can begin with a character a host treats specially.
    encoded.push_back('k');
    for (const char raw : name) {
        const auto byte = static_cast<unsigned char>(raw);
        const bool literal =
            (byte >= 'a' && byte <= 'z') || (byte >= '0' && byte <= '9') || byte == '-';
        if (literal)
            encoded.push_back(raw);
        else
            append_encoded_byte(encoded, byte);
    }
    if (encoded.size() > kMaximumEncodedNameLength)
        throw std::runtime_error(std::string(what) + " is too long to store on this platform.");
    return encoded;
}

/** The name `encode_storage_name` encoded; none for a file it did not name. */
[[nodiscard]] inline std::optional<std::string> decode_storage_name(std::string_view encoded) {
    if (!encoded.starts_with('k'))
        return std::nullopt;
    std::string name;
    for (std::size_t index = 1; index < encoded.size(); ++index) {
        if (encoded[index] != '_') {
            name.push_back(encoded[index]);
            continue;
        }
        unsigned byte = 0;
        const char* const first = encoded.data() + index + 1;
        if (encoded.size() - index < 3 ||
            std::from_chars(first, first + 2, byte, 16).ptr != first + 2)
            return std::nullopt;
        name.push_back(static_cast<char>(byte));
        index += 2;
    }
    return name;
}

/** `directory` and its parents, created unless they exist; `what` names it in the refusal. */
inline void create_storage_directory(const std::filesystem::path& directory,
                                     std::string_view what) {
    std::error_code error;
    std::filesystem::create_directories(directory, error);
    if (error && !std::filesystem::is_directory(directory))
        throw std::runtime_error("Unable to create the " + std::string(what) +
                                 " directory: " + error.message() + ".");
}

/**
 * The storage root, created on demand. `BBLITE_LOCAL_STORAGE_ROOT` redirects it so a test never
 * touches the user's own preferences.
 */
[[nodiscard]] inline const std::filesystem::path& storage_root() {
    static const std::filesystem::path root = [] {
        const std::string override_root = environment_variable("BBLITE_LOCAL_STORAGE_ROOT");
        std::filesystem::path resolved;
        if (!override_root.empty()) {
            resolved = utf8_file_path(override_root);
        } else {
            char* preferences = SDL_GetPrefPath(kPrefOrganisation, kPrefApplication);
            if (!preferences || !*preferences) {
                if (preferences)
                    SDL_free(preferences);
                throw std::runtime_error("SDL_GetPrefPath failed, so local storage has no home.");
            }
            const std::string utf8(preferences);
            SDL_free(preferences);
            resolved = utf8_file_path(utf8);
        }
        create_storage_directory(resolved, "local storage");
        return resolved;
    }();
    return root;
}

/** One storage service's own directory under the root, created on demand. */
[[nodiscard]] inline std::filesystem::path storage_directory(std::string_view name,
                                                             std::string_view what) {
    auto directory = storage_root() / name;
    create_storage_directory(directory, what);
    return directory;
}

/** The current spelling of `stem`, an encoded name whose upper-case letters may be literal. */
[[nodiscard]] inline std::string current_storage_stem(std::string_view stem) {
    std::string current;
    for (std::size_t index = 0; index < stem.size(); ++index) {
        if (stem[index] == '_') {
            current.append(stem.substr(index, 3));
            index += 2;
        } else if (stem[index] >= 'A' && stem[index] <= 'Z') {
            append_encoded_byte(current, static_cast<unsigned char>(stem[index]));
        } else {
            current.push_back(stem[index]);
        }
    }
    return current;
}

/**
 * Renames the files an earlier build named with literal upper-case letters and that `stem` names,
 * or that a host ignoring case takes for them. Such a file is the later write where both exist, as
 * its own name is renamed before it is used here. SQLite's side files (`<file>-journal`) follow.
 */
inline void rename_former_storage_files(const std::filesystem::path& directory,
                                        const std::string& stem, const std::string& suffix) {
    const auto lower = [](std::string text) {
        for (char& letter : text)
            if (letter >= 'A' && letter <= 'Z')
                letter = static_cast<char>(letter - 'A' + 'a');
        return text;
    };
    const std::string folded = lower(stem);
    std::vector<std::pair<std::filesystem::path, std::filesystem::path>> renames;
    for (const auto& entry : std::filesystem::directory_iterator(directory)) {
        const auto utf8 = entry.path().filename().u8string();
        const std::string file(utf8.begin(), utf8.end());
        const std::string former = file.substr(0, file.find('.'));
        const std::string rest = file.substr(former.size());
        if (rest != suffix && !rest.starts_with(suffix + "-"))
            continue;
        const std::string current = current_storage_stem(former);
        if (current != former && (current == stem || lower(former) == folded))
            renames.emplace_back(entry.path(), directory / (current + rest));
    }
    for (const auto& [former, current] : renames) {
        std::error_code error;
        std::filesystem::rename(former, current, error);
        // Another process may have renamed it first.
        if (error && std::filesystem::exists(former))
            throw std::runtime_error("Unable to rename the storage file " +
                                     former.filename().string() + ": " + error.message() + ".");
    }
}

/** The file holding `name` in `directory`; `what` names it in a refusal. */
[[nodiscard]] inline std::filesystem::path storage_file(const std::filesystem::path& directory,
                                                        const std::string& name,
                                                        const std::string& suffix,
                                                        const char* what) {
    const std::string stem = encode_storage_name(name, what);
    auto file = directory / (stem + suffix);
    static std::mutex mutex;
    static std::set<std::filesystem::path> renamed;
    const std::scoped_lock lock(mutex);
    if (!renamed.contains(file)) {
        rename_former_storage_files(directory, stem, suffix);
        renamed.insert(file);
    }
    return file;
}

} // namespace bbl::pal::detail
