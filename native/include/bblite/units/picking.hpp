#pragma once

/** The picker a call names. */

#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl::picking_detail {
namespace {

[[maybe_unused]] GpuPickerRecord& picker_record(Engine& engine, GpuPickerHandle picker) {
    if (picker.value >= engine.gpu_pickers.size()) {
        throw std::runtime_error("Invalid GPU picker handle.");
    }
    return bbl::handle_at(engine.gpu_pickers, picker);
}

} // namespace
} // namespace bbl::picking_detail
