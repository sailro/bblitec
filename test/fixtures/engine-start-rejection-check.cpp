// An entry whose promise handler goes on with the engine runs in the application realm: a
// rejection before the start and one in the continuation after it both reach the handler, which
// starts another engine.
#define FIXTURE_PROGRAM "../../artifacts/engine-start-rejection/program.hpp"
#include "engine-realm-fixture.hpp"

namespace {
// The body's data-mode: where the entry rejects.
const char* mode = "";

void fixture_document(bbl::pal::WindowDocument& owner) {
    engines_created = engines_started = 0;
    bbl::ui_set_attribute(owner.engine,
                          bbl::ui_document_root(owner.engine, bbl::UiDocumentPart::Body),
                          "data-mode", mode);
}
void fixture_engine(const std::shared_ptr<bbl::pal::CanvasElement>&) {}
void fixture_finished(bbl::pal::WindowDocument& owner, bbl::pal::WindowServices&) {
    const auto body = bbl::ui_document_root(owner.engine, bbl::UiDocumentPart::Body);
    const bool setup = std::string_view(mode) == "setup";
    assert(engines_created == 2 && engines_started == (setup ? 1 : 2));
    assert(bbl::ui_get_attribute(owner.engine, body, "data-started") == (setup ? "" : "true"));
    assert(bbl::ui_get_attribute(owner.engine, body, "data-failure") ==
           (setup ? "setup failed" : "continuation failed"));
}
} // namespace

int main() try {
    assert(generated_main() == 0);
    mode = "setup";
    assert(generated_main() == 0);
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
