#include "ui-suite-fixture.hpp"

// A restyled element takes the paint order, and the pointer order, of its new style.
UI_FIXTURE(ui_stacking_order) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(320, 240);
    Engine engine;
    pal::UiRmlRuntime runtime(engine, window, 320, 240);
    auto* document = runtime.context->CreateDocument();
    document->SetInnerRML(
        "<div id='first' style='display:block;width:50px;height:50px;pointer-events:auto'/>"
        "<div id='second' "
        "style='display:block;width:50px;height:50px;margin-top:-50px;pointer-events:auto'/>");
    document->SetProperty("width", "320px");
    document->SetProperty("height", "240px");
    document->Show();
    auto* first = document->GetElementById("first");
    auto* second = document->GetElementById("second");
    const auto expect_top = [&](Rml::Element* top, const char* message) {
        runtime.context->Update();
        static_cast<void>(pal::record_ui_rml_frame(runtime, 320, 240));
        check(runtime.context->GetElementAtPoint({10, 30}) == top, message);
    };
    expect_top(second, "the later block is on top");
    first->SetProperty("display", "inline-block");
    expect_top(first, "an inline block is over a block");
    first->SetProperty("display", "block");
    expect_top(second, "a block again is under the later one");
    first->SetProperty("position", "relative");
    expect_top(first, "a positioned block is over a static one");
    second->SetProperty("position", "relative");
    expect_top(second, "the later positioned block is on top");
    first->RemoveProperty("position");
    second->RemoveProperty("position");
    first->SetProperty("float", "left");
    second->SetProperty("margin-top", "0");
    expect_top(first, "a float is over a block");
    document->Close();
}
