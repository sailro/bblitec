// The realm reclaims the elements the program lets go of, and keeps the ones it still reaches.
#define FIXTURE_PROGRAM "../../artifacts/element-lifetime/program.hpp"
#include "engine-realm-fixture.hpp"

namespace {
std::size_t most_slots = 0;
void collect(bbl::pal::WindowDocument& owner) {
    bbl::js::collect_cycles();
    bbl::reclaim_ui_elements(owner.engine);
    bbl::offer_retired_ui_slots(owner.engine);
    most_slots = std::max(most_slots, owner.engine.ui_elements.size());
}
void fixture_document(bbl::pal::WindowDocument& owner) {
    // Between the program's own tasks, as the document's tick does.
    bbl::pal::WorkerRealm::current().loop().set_timeout([&owner] { collect(owner); }, 0, true);
}
void fixture_engine(const std::shared_ptr<bbl::pal::CanvasElement>&) {}
void fixture_finished(bbl::pal::WindowDocument& owner, bbl::pal::WindowServices&) {
    const auto body = bbl::ui_document_root(owner.engine, bbl::UiDocumentPart::Body);
    const auto failure = bbl::ui_get_attribute(owner.engine, body, "data-failure");
    if (!failure.empty())
        std::fprintf(stderr, "%s\n", failure.c_str());
    assert(failure.empty());
    assert(bbl::ui_get_attribute(owner.engine, body, "data-ready") == "true");
    // The program made some 600 records, of which it reached a few dozen at a time.
    if (most_slots > 80)
        std::fprintf(stderr, "%zu element slots\n", most_slots);
    assert(most_slots <= 80);
}
} // namespace

int main() try { assert(generated_main() == 0); } catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
