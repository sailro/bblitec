// The engine asks its adapter for its device through `GPUAdapter.prototype.requestDevice`, which
// the page replaced twice before it created the engine.
#define FIXTURE_PROGRAM "../../artifacts/gpu-adapter-interface/program.hpp"
#include "engine-realm-fixture.hpp"

namespace {
struct NamedDevice final : bbl::pal::OffscreenDevice {
    std::optional<bbl::pal::GpuAdapterInfo> adapter_info() const override {
        return bbl::pal::GpuAdapterInfo{"vendor", "architecture", "0x1", "A named adapter"};
    }
};
void fixture_document(bbl::pal::WindowDocument& owner) {
    owner.host->set_graphics(std::make_shared<NamedDevice>());
}
void fixture_engine(const std::shared_ptr<bbl::pal::CanvasElement>&) {}
void fixture_finished(bbl::pal::WindowDocument& owner, bbl::pal::WindowServices&) {
    const auto body = bbl::ui_document_root(owner.engine, bbl::UiDocumentPart::Body);
    const auto failure = bbl::ui_get_attribute(owner.engine, body, "data-failure");
    if (!failure.empty())
        std::fprintf(stderr, "%s\n", failure.c_str());
    assert(failure.empty() && engines_created == 1);
    assert(bbl::ui_get_attribute(owner.engine, body, "data-ready") == "true");
}
} // namespace

int main() try { assert(generated_main() == 0); } catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
