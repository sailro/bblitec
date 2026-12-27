#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_video) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    auto& engine = pal::window_document_engine();
    check(ui_video_program::main() == 0, "program");
    // The members read back; play() rejected after the error event; the failed source
    // rejected a second play() at once; load() without src left it paused.
    const auto& log = ui_element(engine, ui_get_element_by_id(engine, "log")).text;
    if (log != "prmwu|ENnl")
        std::fprintf(stderr, "log: %s\n", log.c_str());
    check(log == "prmwu|ENnl", "video element members and play()");
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    auto* raw = runtime.projected_elements.at(ui_get_element_by_id(engine, "clip").value).element;
    check(raw && raw->GetTagName() == "video", "the video is projected as a video");
    // RmlUi renders the poster as an img renders its src; the media source is not projected.
    check(raw->GetAttribute<Rml::String>("src", "") == "/poster.png",
          "the poster is the rendered image");
    // The width and height attributes reserve the box over the decoded poster's 40x20.
    const auto size = raw->GetBox().GetSize(Rml::BoxArea::Content);
    if (std::abs(size.x - 160) > 0.01f || std::abs(size.y - 90) > 0.01f)
        std::fprintf(stderr, "size: %gx%g\n", size.x, size.y);
    check(std::abs(size.x - 160) < 0.01f && std::abs(size.y - 90) < 0.01f,
          "the dimension attributes reserve the box");
}
