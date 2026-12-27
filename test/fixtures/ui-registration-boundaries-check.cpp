#include "ui-suite-fixture.hpp"

#include <source_location>

static void expect(bool condition,
                   std::source_location location = std::source_location::current()) {
    if (!condition) {
        throw std::runtime_error("UI registration assertion at line " +
                                 std::to_string(location.line()));
    }
}

UI_FIXTURE(ui_registration_boundaries) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    expect(ui_registration_boundaries_program::main() == 0);
    auto& engine = pal::window_document_engine();
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    auto* metadata = runtime.document->GetElementById("metadata");
    expect(metadata && metadata->GetAttribute<Rml::String>("role", "") == "status");
    expect(metadata->GetAttribute<Rml::String>("aria-live", "") == "polite");
    expect(metadata->GetAttribute<Rml::String>("aria-hidden", "") == "false");
    expect(metadata->GetAttribute<Rml::String>("data-mode", "") == "ready");
    auto* emphasis = runtime.document->GetElementById("emphasis");
    expect(emphasis && emphasis->GetComputedValues().font_weight() == Rml::Style::FontWeight::Bold);
    expect(emphasis->GetComputedValues().color() == Rml::Colourb(0, 0, 255, 255));
    auto* inactive = runtime.document->GetElementById("inactive");
    expect(inactive && inactive->HasAttribute("disabled"));
    auto* interactive = runtime.document->GetElementById("interactive");
    expect(interactive && interactive->GetAttribute<Rml::String>("aria-pressed", "") == "true");
    expect(inactive->GetParentNode() == metadata);
    auto* concealed = runtime.document->GetElementById("concealed");
    expect(concealed && concealed->GetDisplay() == Rml::Style::Display::None);
    auto* hint = runtime.document->GetElementById("hint");
    expect(hint && hint->GetAttribute<Rml::String>("draggable", "") == "false");
    expect(hint->GetAttribute<Rml::String>("fetchpriority", "") == "high");
    auto* panel = runtime.document->GetElementById("metadata-root");
    expect(panel && panel->GetAttribute<Rml::String>("data-count", "") == "12");
    expect(panel->GetAttribute<Rml::String>("data-phase-name", "") == "ready");
    expect(!panel->HasAttribute("data-after-failure"));
}
