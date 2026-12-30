#pragma once

#include <bblite/pal.hpp>
#include "pal_file_io.hpp"

#include <chrono>

namespace bbl::pal::detail {

inline constexpr std::size_t maximum_selected_file_bytes = 64u * 1024u * 1024u;

inline std::vector<std::string> file_dialog_extensions(std::string_view pattern) {
    if (pattern == "*.*" || pattern == "*")
        return {};
    std::vector<std::string> extensions;
    for (std::size_t begin = 0; begin <= pattern.size();) {
        const auto separator = pattern.find(';', begin);
        const auto item = pattern.substr(
            begin, separator == std::string_view::npos ? separator : separator - begin);
        if (!item.starts_with("*.") || item.size() <= 2 ||
            item.substr(2).find_first_not_of(
                "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-") !=
                std::string_view::npos) {
            throw std::runtime_error("Native file dialog received an invalid extension filter.");
        }
        extensions.emplace_back(item.substr(2));
        if (separator == std::string_view::npos)
            break;
        begin = separator + 1;
    }
    return extensions;
}

/** When a file was modified, in whole milliseconds of the epoch. */
inline double file_last_modified(const std::filesystem::path& path) {
    const auto written = std::filesystem::last_write_time(path);
#if defined(_MSC_VER)
    const auto time = std::chrono::clock_cast<std::chrono::system_clock>(written);
#else
    const auto time = std::chrono::file_clock::to_sys(written);
#endif
    return static_cast<double>(
        std::chrono::floor<std::chrono::milliseconds>(time).time_since_epoch().count());
}

inline SelectedFileSnapshot selected_file_snapshot(const std::filesystem::path& path) {
    auto name = utf8_path_text(path.filename());
    if (name.empty())
        throw std::runtime_error("The selected file has no stable display name.");
    return {
        .bytes = read_binary_file_bounded(path, maximum_selected_file_bytes, "selected file"),
        .display_name = std::move(name),
        .last_modified = file_last_modified(path),
    };
}

} // namespace bbl::pal::detail
