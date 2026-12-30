#include "ui-suite-fixture.hpp"

// The resize grip Chromium draws in the corner of a textarea, and the drag it starts.
UI_FIXTURE(ui_textarea_resize) {
    using namespace ui_suite;
    using namespace bbl;
    using namespace bbl::pal;
    const HiddenWindow window(640, 480);
    Engine engine;
    const auto add = [&](std::string_view tag, const char* style) {
        const auto handle = ui_create_element(engine, tag);
        ui_set_attribute(engine, handle, "style", style);
        ui_append_to_root(engine, handle);
        return handle;
    };
    const auto field =
        add("textarea", "position:absolute;left:10px;top:10px;width:100px;height:60px;"
                        "margin:0;border:3px solid #808080;padding:4px;"
                        "box-sizing:border-box;background:#808080;");
    UiRmlRuntime runtime(engine, window, 640, 480);
    /** The grips drawn, by the origin of each. */
    const auto grips = [&] {
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& frame = record_ui_rml_frame(runtime, 640, 480);
        std::vector<std::pair<Rml::Vector2f, const UiRenderTexture*>> found;
        for (const auto& draw : frame.draws)
            for (const auto& texture : frame.textures)
                if (draw.texture_id != 0 && texture.id == draw.texture_id && texture.width == 16 &&
                    texture.height == 16) {
                    Rml::Vector2f origin(640, 480);
                    for (std::uint32_t at = 0; at < draw.index_count; ++at) {
                        const auto& vertex =
                            frame.vertices.at(frame.indices.at(draw.first_index + at));
                        origin = {std::min(origin.x, vertex.x), std::min(origin.y, vertex.y)};
                    }
                    found.emplace_back(origin, &texture);
                }
        return found;
    };

    const auto drawn = grips();
    check(drawn.size() == 1, "one grip");
    check(drawn[0].first == Rml::Vector2f(91, 51), "the grip is in the padding box's corner");
    // What Chromium 152 shows of it over #808080, from its row 6 and column 7 on.
    constexpr int expected[9][7] = {
        {128, 128, 128, 128, 128, 128, 109}, {128, 128, 128, 128, 128, 109, 81},
        {128, 128, 128, 128, 109, 81, 196},  {128, 128, 128, 109, 81, 196, 147},
        {128, 128, 109, 81, 196, 147, 109},  {128, 109, 81, 196, 147, 109, 81},
        {109, 81, 196, 147, 109, 81, 196},   {51, 196, 147, 128, 51, 196, 147},
        {109, 147, 128, 128, 109, 147, 128},
    };
    std::string differences;
    for (int y = 0; y < 16; ++y)
        for (int x = 0; x < 16; ++x) {
            const auto* pixel = &(*drawn[0].second->rgba)[static_cast<std::size_t>(y * 16 + x) * 4];
            const int shown = pixel[0] + (128 * (255 - pixel[3]) + 127) / 255;
            const int wanted = y >= 6 && y < 15 && x >= 7 && x < 14 ? expected[y - 6][x - 7] : 128;
            if (std::abs(shown - wanted) > 1)
                differences += " (" + std::to_string(x) + ", " + std::to_string(y) + ") " +
                               std::to_string(shown) + " for " + std::to_string(wanted);
        }
    if (!differences.empty())
        throw std::runtime_error("the grip differs from Chromium's:" + differences);

    const auto send = [&](SDL_EventType type, float x, float y) {
        SDL_Event event{};
        event.type = type;
        if (type == SDL_EVENT_MOUSE_MOTION) {
            event.motion.windowID = SDL_GetWindowID(window);
            event.motion.x = x;
            event.motion.y = y;
        } else {
            event.button.windowID = SDL_GetWindowID(window);
            event.button.button = SDL_BUTTON_LEFT;
            event.button.down = type == SDL_EVENT_MOUSE_BUTTON_DOWN;
            event.button.x = x;
            event.button.y = y;
        }
        static_cast<void>(handle_ui_rml_event(runtime, event));
    };
    const auto expect_drag = [&](float x, float y, std::string_view expected, const char* message) {
        send(SDL_EVENT_MOUSE_BUTTON_DOWN, 100, 60);
        send(SDL_EVENT_MOUSE_MOTION, 100 + x, 60 + y);
        send(SDL_EVENT_MOUSE_BUTTON_UP, 100 + x, 60 + y);
        update_ui_rml_runtime(runtime, 640, 480);
        const auto size = ui_get_style_property(engine, field, "width") + " " +
                          ui_get_style_property(engine, field, "height");
        if (size != expected)
            throw std::runtime_error(std::string(message) + ": " + size);
    };
    expect_drag(30, 20, "130px 80px", "a drag of the corner sizes the field");
    expect_drag(9, 9, "130px 80px", "a press away from the corner sizes nothing");
    ui_set_style_property(engine, field, "width", "100px");
    ui_set_style_property(engine, field, "height", "60px");
    const auto cover = add(
        "div",
        "position:absolute;left:90px;top:50px;width:30px;height:30px;background:red;pointer-events:auto;");
    update_ui_rml_runtime(runtime, 640, 480);
    expect_drag(30, 20, "100px 60px", "a press on what covers the corner sizes nothing");
    ui_set_style_property(engine, cover, "display", "none");
    ui_set_style_property(engine, field, "resize", "none");
    check(grips().empty(), "a field that does not resize has no grip");
    expect_drag(30, 20, "100px 60px", "a field that does not resize keeps its size");
}
