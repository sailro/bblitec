/** A baked animation's clip rows. */

#include <bblite/runtime.hpp>
#include <bblite/units/vat.hpp>

#include <string>

namespace bbl {
using namespace vat_detail;

VatClipRow vat_clip_row(
    Engine& engine,
    VatBake baked,
    const std::string& clip) {
    if (baked.value >= engine.vat_bakes.size()) return VatClipRow{};
    const VatClipRow* row =
        vat_clip(bbl::handle_at(engine.vat_bakes, baked), clip);
    return row ? *row : VatClipRow{};
}

} // namespace bbl
