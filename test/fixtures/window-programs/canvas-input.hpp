// The page of `canvas-input-check.cpp`: two engines' canvases that overlap, each with a camera
// control, and a text field. `log` keeps what the cameras received.
#include <bblite/pal_window_realm.hpp>

#include <atomic>

namespace {
/** The display holds the document in which the field has focus. */
std::atomic<bool> field_focused = false;

void canvas_input_page(bbl::pal::WorkerRealm& realm) {
    using namespace bbl;
    auto& document = pal::window_document_engine();
    const auto place = [&](const char* tag, const std::string& style) {
        const auto element = ui_create_element(document, tag);
        ui_set_attribute(document, element, "style", "position:absolute;margin:0;" + style);
        ui_append_to_root(document, element);
        return element;
    };
    const auto log = place("div", "left:0;top:160px;");
    ui_set_attribute(document, log, "id", "log");
    const auto note = [&document, log, trace = std::make_shared<std::string>()](std::string text) {
        *trace += text + ";";
        ui_set_text(document, log, *trace);
    };
    const auto canvas = [&](std::string name, const char* style) {
        const auto element = place("canvas", style);
        const auto engine = std::make_shared<Engine>();
        engine->realm_owner = engine;
        pal::bind_canvas_engine(pal::window_canvas(element), engine);
        const auto control = std::make_shared<CameraControlAttachment>();
        control->listeners = {"pointerdown", "touchstart", "keydown", "keyup"};
        control->pointer_down = [note, name](const PlatformMouseEvent& event) {
            note(name + " " + event.pointer_type);
        };
        control->touch_start = [](const PlatformTouchEvent&) {};
        control->key_down = [note, name](std::string_view code) {
            note(name + " +" + std::string(code));
        };
        control->key_up = [note, name](std::string_view code) {
            note(name + " -" + std::string(code));
        };
        engine->camera_control_bindings = std::make_shared<CameraControlBindings>();
        engine->camera_control_bindings->entries.push_back(control);
        // The document's canvas element holds its engine.
        on_dom_pointer(document, DomEventTarget::node(element), "pointerdown", 1,
                       [engine](const PlatformMouseEvent&) {});
    };
    canvas("lower", "left:0;top:0;width:100px;height:100px;");
    canvas("upper", "left:50px;top:50px;width:100px;height:100px;");
    canvas("raised", "left:200px;top:0;width:100px;height:100px;z-index:2;");
    canvas("covered", "left:200px;top:0;width:100px;height:100px;z-index:1;");
    const auto field = place("input", "left:200px;top:120px;width:80px;height:20px;");

    on_dom_keyboard(document, DomEventTarget::document(), "keydown", 1,
                    [&document, field, &realm, note](const PlatformKeyboardEvent& event) {
                        if (event.code == "KeyW" || event.code == "KeyS")
                            event.prevent_default();
                        if (event.code == "KeyF") {
                            ui_focus(document, field);
                            pal::update_window_document();
                            field_focused.store(true);
                        }
                        if (event.code == "KeyQ") {
                            note("close");
                            realm.close();
                        }
                    });
    on_dom_keyboard(document, DomEventTarget::document(), "keyup", 1,
                    [](const PlatformKeyboardEvent& event) {
                        if (event.code == "KeyW")
                            event.prevent_default();
                    });
}
} // namespace

int main() {
    bbl::EngineOptions options;
    options.width = 320;
    options.height = 200;
    return bbl::pal::run_window_application(canvas_input_page, options);
}
