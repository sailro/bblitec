#pragma once

#include <bblite/pal.hpp>

namespace bbl::pal {
bool save_file(Engine&, const FileDialogOptions&, std::span<const std::uint8_t>,
               const std::function<void()>&) {
    throw std::runtime_error("Unexpected fixture save dialog");
}
std::optional<SelectedFileSnapshot> choose_open_file(Engine&, const FileDialogOptions&) {
    throw std::runtime_error("Unexpected fixture open dialog");
}
} // namespace bbl::pal
