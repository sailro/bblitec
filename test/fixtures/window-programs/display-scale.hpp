// The page of `display-scale-check.cpp`: native controls and an engine's canvas, whose `log` keeps
// what the pointer reached.
#include <bblite/pal_window_realm.hpp>

namespace {
void display_scale_page(bbl::pal::WorkerRealm& realm) {
    using namespace bbl;
    auto& document = pal::window_document_engine();
    const auto place =
        [&](const char* tag, const std::string& style,
            std::initializer_list<std::pair<const char*, const char*>> attributes = {}) {
            const auto element = ui_create_element(document, tag);
            for (const auto& [name, value] : attributes)
                ui_set_attribute(document, element, name, value);
            ui_set_attribute(document, element, "style", "position:absolute;margin:0;" + style);
            ui_append_to_root(document, element);
            return element;
        };
    const auto log = place("div", "left:0;top:380px;", {{"id", "log"}});
    const auto note = [&document, log, trace = std::make_shared<std::string>()](std::string text) {
        *trace += text + ";";
        ui_set_text(document, log, *trace);
    };
    const auto on = [&](UiElementHandle element, const char* event, auto listener) {
        on_dom_pointer(document, DomEventTarget::node(element), event, 1, listener);
    };

    const auto box =
        place("input", "left:300px;top:20px;width:30px;height:30px;", {{"type", "checkbox"}});
    on(box, "change", [&document, box, note](const PlatformMouseEvent&) {
        note(ui_get_checked(document, box) ? "checked" : "unchecked");
    });
    const auto range = place("input", "left:300px;top:70px;width:200px;height:20px;",
                             {{"type", "range"}, {"min", "0"}, {"max", "2"}, {"value", "0"}});
    on(range, "change", [&document, range, note](const PlatformMouseEvent&) {
        note("range " + ui_get_form_value(document, range));
    });

    // The canvas hears client points of its own box, in CSS pixels.
    const auto canvas = place("canvas", "left:320px;top:100px;width:200px;height:120px;");
    const auto engine = std::make_shared<Engine>();
    engine->realm_owner = engine;
    pal::bind_canvas_engine(pal::window_canvas(canvas), engine);
    const auto point = [note](const char* name) {
        return [note, name](const PlatformMouseEvent& event) {
            note(std::string(name) + " " + std::to_string(std::lround(event.client_x)) + "," +
                 std::to_string(std::lround(event.client_y)));
        };
    };
    engine->mouse_down_callbacks.add(1, point("down"));
    engine->mouse_move_callbacks.add(1, point("move"));
    engine->mouse_up_callbacks.add(1, point("up"));
    engine->mouse_wheel_callbacks.add(1, point("wheel"));

    const auto done = place("button", "left:20px;top:300px;width:60px;height:30px;");
    on(done, "click", [&realm, note, engine](const PlatformMouseEvent&) {
        note("clicked");
        pal::EventLoop::current().set_timeout([&realm] { realm.close(); }, 100);
    });
}
} // namespace

int main() {
    bbl::EngineOptions options;
    options.width = 1280;
    options.height = 800;
    return bbl::pal::run_window_application(display_scale_page, options);
}
