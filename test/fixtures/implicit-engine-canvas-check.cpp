// Window startup keeps the host's canvas, its readiness, the caught failure, the object URLs and
// the visibility of the document when the page creates its engine.
#define FIXTURE_PROGRAM "../../artifacts/implicit-engine-canvas/program.hpp"
#include "engine-realm-fixture.hpp"

namespace {
void fixture_document(bbl::pal::WindowDocument&) {}
void fixture_engine(const std::shared_ptr<bbl::pal::CanvasElement>& canvas) {
    auto& owner = bbl::pal::current_document();
    assert(owner.canvases.size() == 1 && owner.canvases.begin()->second == canvas);
    assert(owner.engine.object_urls.size() == 1 && owner.engine.object_urls.front().active);
    bbl::pal::set_document_hidden(owner.engine, true);
}
void fixture_finished(bbl::pal::WindowDocument& owner, bbl::pal::WindowServices& services) {
    assert(engines_created == 1 && owner.canvases.size() == 1);
    assert(owner.wait_for_canvas_ready && services.capture_ready->load());
    const auto canvas = bbl::ui_get_element_by_id(owner.engine, "renderCanvas");
    assert(bbl::ui_get_attribute(owner.engine, canvas, "data-ready") == "true");
    assert(bbl::ui_get_attribute(owner.engine, canvas, "data-visibility") == "true hidden");
    const auto body = bbl::ui_document_root(owner.engine, bbl::UiDocumentPart::Body);
    assert(bbl::ui_get_attribute(owner.engine, body, "data-started") == "true");
    assert(bbl::ui_get_attribute(owner.engine, body, "data-caught") ==
           "Error: expected startup failure");
    assert(bbl::ui_get_attribute(owner.engine, body, "data-failure").empty());
    assert(owner.engine.object_urls.size() == 2 && owner.engine.free_object_url_slots.size() == 2);
    for (const auto& record : owner.engine.object_urls)
        assert(!record.active && !record.bytes);
}
} // namespace

int main() { assert(generated_main() == 0); }
