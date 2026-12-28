#include "ui-let-go.hpp"
#include "pal_ui_rml.cpp"
#include "window-frame-clock-fixture.hpp"
#include <cassert>

namespace {
std::atomic<int> native_pointer_down = 0;
}
static bool tracked_ui_event(bbl::pal::UiRmlRuntime& runtime, SDL_Event& event) {
    if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN)
        ++native_pointer_down;
    return bbl::pal::handle_ui_rml_event(runtime, event);
}

static SDL_Window* hidden_window(const char* title, int width, int height, SDL_WindowFlags flags) {
    return SDL_CreateWindow(title, width, height, flags | SDL_WINDOW_HIDDEN);
}
#define SDL_CreateWindow hidden_window
#define handle_ui_rml_event tracked_ui_event
#define WindowFrameClock FixtureWindowFrameClock
#include "pal_window_realm.cpp"
#undef WindowFrameClock
#undef SDL_CreateWindow
#undef handle_ui_rml_event
#include "pal_media_query.cpp"
#include "window-frame-unit-fixture.hpp"

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) {
    throw std::runtime_error("Unexpected fixture dataset replay");
}
} // namespace bbl

namespace {
std::atomic<int> input_phase = 0;
std::atomic<int> pending_presentations = 0;
// Set by the realm's first animation frame: its document, listeners included,
// was published before that callback could run, so input now reaches them.
std::atomic<bool> document_live = false;
int animation_count = 0;
int animation_at_down = 0;
bool clicked = false;
bool dom_clicked = false;
bool prevent_down = false;
int moved = 0;
constexpr int motion_count = 32;
// Visibility the realm's document recorded at each visibilitychange.
std::vector<bool> visibility_changes;
} // namespace

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char* name) {
    const std::string_view key(name);
    if (key == "BBLITE_TEST_PASS")
        return "1";
    if (key == "BBLITE_MAX_FRAMES")
        return "100";
    return {};
}
std::atomic<int> fixture_time = 0;
double performance_milliseconds() { return fixture_time.load(); }
double monotonic_milliseconds() {
    return std::chrono::duration<double, std::milli>(EventLoop::Clock::now().time_since_epoch())
        .count();
}
const char* bblite_build_stamp() { return "fixture-build-stamp"; }
void report_build_stamp() {}

struct InputOrderPresenter final : WindowPresenter {
    OffscreenDevice graphics;
    int live_presentations = 0;
    OffscreenDevice& device() override { return graphics; }
    bool can_present() override { return true; }
    bool present(std::span<const WindowCanvasFrame>, const UiRenderFrame&,
                 const std::string&) override {
        if (input_phase.load() == 1)
            ++pending_presentations;
        // One drain receives the whole gesture: every event is queued here,
        // before the host polls again.
        if (document_live.load() && ++live_presentations == 6) {
            SDL_Event event{};
            // Minimizing and restoring reach the realm's document before the gesture.
            for (const auto type :
                 {SDL_EVENT_WINDOW_MINIMIZED, SDL_EVENT_WINDOW_HIDDEN, SDL_EVENT_WINDOW_RESTORED}) {
                event = {};
                event.type = type;
                assert(SDL_PushEvent(&event));
            }
            event = {};
            event.type = SDL_EVENT_KEY_DOWN;
            event.key.scancode = SDL_SCANCODE_S;
            event.key.key = SDLK_S;
            event.key.which = ~0u;
            event.key.down = true;
            assert(SDL_PushEvent(&event));
            event = {};
            event.type = SDL_EVENT_MOUSE_MOTION;
            event.motion.which = replay_ui_mouse_id;
            event.motion.x = 30;
            event.motion.y = 30;
            assert(SDL_PushEvent(&event));
            event = {};
            event.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
            event.button.which = replay_ui_mouse_id;
            event.button.button = SDL_BUTTON_LEFT;
            event.button.down = true;
            event.button.x = 30;
            event.button.y = 30;
            assert(SDL_PushEvent(&event));
            for (int move = 0; move < motion_count; ++move) {
                event = {};
                event.type = SDL_EVENT_MOUSE_MOTION;
                event.motion.which = replay_ui_mouse_id;
                event.motion.x = static_cast<float>(30 + move % 2);
                event.motion.y = 30;
                event.motion.state = SDL_BUTTON_LMASK;
                assert(SDL_PushEvent(&event));
            }
            event = {};
            event.type = SDL_EVENT_MOUSE_BUTTON_UP;
            event.button.which = replay_ui_mouse_id;
            event.button.button = SDL_BUTTON_LEFT;
            event.button.x = 30;
            event.button.y = 30;
            assert(SDL_PushEvent(&event));
        }
        return true;
    }
};
std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window*) {
    return std::make_shared<InputOrderPresenter>();
}

static void check_focus_visibility(Engine& engine, UiElementHandle button) {
    // A focus request uses the style at the call. Revealing the target
    // later must not revive the request or fire transient focus events.
    const auto sheet = ui_create_element(engine, "style");
    ui_append_to_root(engine, sheet);
    ui_add_class_style(engine, sheet, "concealed", "visibility:hidden;");
    ui_add_class_style(engine, sheet, "absent", "display:none;");
    const auto host = ui_create_element(engine, "div");
    ui_set_attribute(engine, host, "style", "position:absolute;left:300px;top:200px;");
    ui_set_class(engine, host, "concealed", true);
    ui_append_to_root(engine, host);
    const auto item = ui_create_element(engine, "button");
    ui_append_child(engine, host, item);
    int focuses = 0, blurs = 0;
    on_dom_pointer(engine, DomEventTarget::node(button), "blur", 916,
                   [&](const PlatformMouseEvent&) { ++blurs; });
    on_dom_pointer(engine, DomEventTarget::node(item), "focus", 915,
                   [&](const PlatformMouseEvent&) { ++focuses; });
    ui_focus(engine, item, true);
    assert(ui_active_element(engine) == button && focuses == 0 && blurs == 0 &&
           !engine.ui_focus_visible);
    ui_set_class(engine, host, "concealed", false);
    assert(ui_active_element(engine) == button && focuses == 0);
    ui_focus(engine, item);
    assert(ui_active_element(engine) == item && focuses == 1);
    ui_focus(engine, button, false);
    ui_set_class(engine, host, "concealed", true);
    ui_set_style_property(engine, item, "visibility", "visible");
    ui_focus(engine, item);
    assert(ui_active_element(engine) == item && focuses == 2);
    ui_focus(engine, button, false);
    ui_set_class(engine, host, "absent", true);
    ui_focus(engine, item);
    assert(ui_active_element(engine) == button && focuses == 2);
    ui_set_class(engine, host, "absent", false);
    ui_set_attribute(engine, item, "style",
                     "visibility:visible;opacity:0;width:0;height:0;padding:0;border:none;");
    ui_focus(engine, item);
    assert(ui_active_element(engine) == item && focuses == 3 && blurs == 3);
    off_dom_pointer(engine, DomEventTarget::node(item), "focus", 915);
    ui_focus(engine, button, false);
    off_dom_pointer(engine, DomEventTarget::node(button), "blur", 916);
    ui_remove(engine, host);
    ui_remove(engine, sheet);
}

static void check_scroll_writes(Engine& engine) {
    const auto scroller = ui_create_element(engine, "div");
    ui_set_attribute(engine, scroller, "style",
                     "position:absolute;top:80px;left:100px;width:60px;height:40px;"
                     "overflow:hidden;transition:left 2s linear;");
    const auto content = ui_create_element(engine, "div");
    ui_set_attribute(engine, content, "style", "width:90px;height:90px;");
    ui_append_child(engine, scroller, content);

    // Detached scroll requests cannot take effect when the box is later attached.
    ui_set_scroll_offset(engine, scroller, false, 500);
    ui_append_to_root(engine, scroller);
    // Even a zero write establishes the before-change style for a transition.
    ui_set_scroll_offset(engine, scroller, true, 0);
    ui_set_style_property(engine, scroller, "left", "200px");
    assert(window_element_size(scroller).left == 100);
    assert(ui_scroll_offset(engine, scroller, false) == 0);

    // Clamp against the scroll range at assignment, not after the following resize.
    ui_set_scroll_offset(engine, scroller, false, 500);
    ui_set_scroll_offset(engine, scroller, true, 500);
    ui_set_attribute(engine, content, "style", "width:190px;height:190px;");
    assert(ui_scroll_offset(engine, scroller, false) == 50);
    assert(ui_scroll_offset(engine, scroller, true) == 30);

    // overflow:hidden is still scrollable by script. Use the old position of the target.
    const auto target = ui_create_element(engine, "div");
    ui_set_style_property(engine, target, "height", "10px");
    ui_append_child(engine, scroller, target);
    ui_scroll_into_view(engine, target, "end", "nearest", "instant");
    ui_set_style_property(engine, content, "height", "290px");
    assert(ui_scroll_offset(engine, scroller, false) == 160);
    ui_remove(engine, scroller);

    // A previous box under display:none cannot scroll or start a transition on reveal.
    const auto wrapper = ui_create_element(engine, "div");
    const auto sheet = ui_create_element(engine, "style");
    ui_append_to_root(engine, sheet);
    ui_add_class_style(engine, sheet, "port",
                       "position:absolute;top:80px;left:100px;width:60px;height:40px;"
                       "overflow:hidden;transition:left 2s linear;");
    ui_add_class_style(engine, sheet, "shift", "left:200px;");
    const auto port = ui_create_element(engine, "div");
    ui_set_class(engine, port, "port", true);
    ui_append_child(engine, port, content);
    ui_append_child(engine, wrapper, port);
    ui_append_to_root(engine, wrapper);
    assert(window_element_size(port).left == 100);
    ui_set_style_property(engine, wrapper, "display", "none");
    ui_set_scroll_offset(engine, port, false, 500);
    ui_set_style_property(engine, wrapper, "display", "");
    ui_set_class(engine, port, "shift", true);
    assert(window_element_size(port).left == 200);
    assert(ui_scroll_offset(engine, port, false) == 0);
    ui_remove(engine, wrapper);
    ui_remove(engine, sheet);
}

static void check_host_metrics(UiElementHandle canvas) {
    auto& doc = current_document();
    auto& host = *doc.host;
    update_window_document();
    const auto adopted = doc.layout;
    assert(adopted);
    const auto previous_box = ui_element(doc.engine, canvas).client_rect;
    auto latest = std::make_shared<LayoutSnapshot>(*adopted);
    latest->width = 960;
    latest->height = 540;
    latest->pixel_ratio = 2;
    latest->input = {PointerPrecision::Coarse, false};
    auto displayed = doc.engine.ui_elements;
    displayed[canvas.value].client_rect = {150, 50, 160, 90};
    auto& style = displayed[canvas.value].computed_style.ensure();
    style.padding[0] = 14;
    style.border_width[3] = 4;
    style.custom_properties.emplace_back("--tone", "bright");
    latest->elements.capture(displayed);
    style.custom_properties.clear();
    std::uint64_t requested = 0;
    {
        // The host is awaiting this input transaction. With no pending
        // document, its independently published metrics remain stable.
        std::lock_guard lock(host.mutex);
        assert(!host.pending);
        requested = host.requested;
        host.layout = latest;
    }
    assert(window_device_pixel_ratio() == 2);
    const auto viewport = window_viewport_size();
    assert(viewport.width == 480 && viewport.height == 270);
    assert(window_input_capabilities() == latest->input);
    assert(doc.layout == adopted);
    const auto unchanged = ui_element(doc.engine, canvas).client_rect;
    assert(unchanged.left == previous_box.left && unchanged.top == previous_box.top &&
           unchanged.width == previous_box.width && unchanged.height == previous_box.height);
    update_window_document();
    assert(doc.layout == latest);
    const auto& applied_style = ui_element(doc.engine, canvas).computed_style_or_empty();
    assert(applied_style.padding[0] == 7 && applied_style.border_width[3] == 2);
    assert(applied_style.custom_properties.size() == 1 &&
           applied_style.custom_properties.front().second == "bright");
    const auto updated = ui_element(doc.engine, canvas).client_rect;
    assert(updated.left == 150 && updated.top == 50 && updated.width == 160 &&
           updated.height == 90);
    {
        std::lock_guard lock(host.mutex);
        assert(host.requested == requested && !host.pending);
        host.layout = adopted;
    }
    update_window_document();

    assert(ui_element(doc.engine, canvas).computed_style_or_empty() == UiComputedStyle{});
    const auto published_canvas_revision = doc.published_canvas_revision;
    for (int stroke = 0; stroke < 54; ++stroke) {
        ui_canvas_begin_path(doc.engine, canvas);
        ui_canvas_move_to(doc.engine, canvas, 0, stroke);
        ui_canvas_line_to(doc.engine, canvas, 40, stroke);
        ui_canvas_stroke(doc.engine, canvas);
        assert(window_device_pixel_ratio() == adopted->pixel_ratio);
        const auto size = window_viewport_size();
        assert(size.width == std::round(adopted->width / adopted->pixel_ratio) &&
               size.height == std::round(adopted->height / adopted->pixel_ratio));
        assert(window_input_capabilities() == adopted->input);
        assert(doc.published_canvas_revision == published_canvas_revision);
        std::lock_guard lock(host.mutex);
        assert(host.requested == requested && !host.pending);
    }
    assert(ui_element(doc.engine, canvas).canvas->draws.size() == 54);
    update_window_document();
    assert(doc.published_canvas_revision == doc.engine.ui_canvas_revision);
    std::lock_guard lock(host.mutex);
    assert(host.requested == requested + 1 && host.completed == host.requested);
}
} // namespace bbl::pal

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* canvas_window = SDL_CreateWindow("Canvas input routing", 320, 240, SDL_WINDOW_HIDDEN);
    assert(canvas_window);
    {
        Engine engine;
        dom_input(engine).canvas_background = false;
        const auto canvas = ui_create_element(engine, "canvas");
        ui_element(engine, canvas).external_gpu_canvas = true;
        ui_set_attribute(
            engine, canvas, "style",
            "position:absolute;left:0px;top:0px;width:100px;height:100px;pointer-events:auto;");
        ui_append_to_root(engine, canvas);
        const auto button = ui_create_element(engine, "button");
        ui_set_attribute(
            engine, button, "style",
            "position:absolute;left:120px;top:0px;width:100px;height:100px;pointer-events:auto;");
        ui_append_to_root(engine, button);
        const auto overlay = ui_create_element(engine, "canvas");
        ui_set_attribute(
            engine, overlay, "style",
            "position:absolute;left:240px;top:0px;width:80px;height:100px;pointer-events:auto;");
        ui_append_to_root(engine, overlay);
        UiRmlRuntime runtime(engine, canvas_window, 320, 240);
        update_ui_rml_runtime(runtime, 320, 240);
        SDL_Event event{};
        event.type = SDL_EVENT_MOUSE_MOTION;
        event.motion.x = 25;
        event.motion.y = 25;
        assert(handle_ui_rml_event(runtime, event));
        event = {};
        event.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        event.button.button = SDL_BUTTON_LEFT;
        event.button.down = true;
        event.button.x = 25;
        event.button.y = 25;
        assert(handle_ui_rml_event(runtime, event));
        event.type = SDL_EVENT_MOUSE_BUTTON_UP;
        event.button.down = false;
        assert(handle_ui_rml_event(runtime, event));
        event = {};
        event.type = SDL_EVENT_MOUSE_MOTION;
        event.motion.x = 145;
        event.motion.y = 25;
        assert(!handle_ui_rml_event(runtime, event));
        // A canceled DOM click withholds the native activation, not the end of :active.
        int clicks = 0, activations = 0;
        // What the display of a Window adds for the activation the realm runs.
        ui_element(engine, button).click_callbacks.push_back([&] { ++activations; });
        on_dom_pointer(engine, DomEventTarget::node(button), "click", 903,
                       [&](const PlatformMouseEvent& click) {
                           if (++clicks == 1)
                               click.prevent_default();
                       });
        update_ui_rml_runtime(runtime, 320, 240);
        SDL_Event press{};
        press.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        press.button.button = SDL_BUTTON_LEFT;
        press.button.down = true;
        press.button.x = 145;
        press.button.y = 25;
        const auto send = [&] {
            auto batch = prepare_dom_platform_input(engine, press);
            assert(batch);
            dispatch_dom_batch(engine, batch);
            assert(batch->ready());
            if (batch->default_prevented)
                end_withheld_ui_press(engine, press);
            else
                handle_ui_rml_event(runtime, press);
            update_ui_rml_runtime(runtime, 320, 240);
            return batch->default_prevented;
        };
        assert(!send());
        auto* raw = runtime.projected_elements.at(button.value).element;
        assert(raw->IsPseudoClassSet("active"));
        press.type = SDL_EVENT_MOUSE_BUTTON_UP;
        press.button.down = false;
        press.button.button = SDL_BUTTON_RIGHT;
        end_withheld_ui_press(engine, press);
        assert(raw->IsPseudoClassSet("active"));
        press.button.button = SDL_BUTTON_LEFT;
        assert(send() && clicks == 1);
        assert(!raw->IsPseudoClassSet("active") && raw->IsPseudoClassSet("hover"));
        assert(runtime.context->GetFocusElement() == raw);
        event.motion.x = 265;
        assert(!handle_ui_rml_event(runtime, event));
        event.motion.x = 145;
        assert(!handle_ui_rml_event(runtime, event));
        assert(!raw->IsPseudoClassSet("active") && clicks == 1 && activations == 0);
        press.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        press.button.down = true;
        assert(!send() && raw->IsPseudoClassSet("active"));
        press.type = SDL_EVENT_MOUSE_BUTTON_UP;
        press.button.down = false;
        assert(!send() && clicks == 2 && activations == 1);
        assert(!raw->IsPseudoClassSet("active"));

        // A key reveals pointer focus before capture, even if its default is withheld.
        assert(ui_active_element(engine) == button && !engine.ui_focus_visible);
        const auto release = press;
        bool expected = false;
        int keys = 0;
        on_dom_keyboard(
            engine, DomEventTarget::window(), "keydown", 904,
            [&](const PlatformKeyboardEvent& key) {
                ++keys;
                assert(ui_active_element(engine) == button);
                assert(engine.ui_focus_visible == expected);
                key.prevent_default();
            },
            true);
        const auto key = [&](SDL_Scancode code, SDL_Keymod mods, bool visible) {
            expected = visible;
            press = {};
            press.type = SDL_EVENT_KEY_DOWN;
            press.key.scancode = code;
            press.key.mod = mods;
            press.key.down = true;
            const auto before = keys;
            assert(send() && keys == before + 1);
            assert(raw->IsPseudoClassSet("focus-visible") == visible);
            press.type = SDL_EVENT_KEY_UP;
            press.key.down = false;
            press.key.mod = SDL_KMOD_NONE;
            assert(!send());
            assert(raw->IsPseudoClassSet("focus-visible") == visible);
        };
        key(SDL_SCANCODE_RCTRL, SDL_KMOD_RCTRL, false);
        key(SDL_SCANCODE_Q, SDL_KMOD_LCTRL, false);
        key(SDL_SCANCODE_Q, SDL_KMOD_LALT, false);
        key(SDL_SCANCODE_Q, SDL_KMOD_LGUI, false);
        key(SDL_SCANCODE_S, SDL_KMOD_NONE, true);
        key(SDL_SCANCODE_LCTRL, SDL_KMOD_LCTRL, true);
        ui_record_focus(engine, button, false);
        key(SDL_SCANCODE_ESCAPE, SDL_KMOD_NONE, true);
        ui_record_focus(engine, button, false);
        key(SDL_SCANCODE_LSHIFT, SDL_KMOD_LSHIFT, true);
        press = release;

        // Suppress a canceled drop but still end the drag. The next drag can drop normally.
        struct DragEvents final : Rml::EventListener {
            int ends = 0, drops = 0;
            void ProcessEvent(Rml::Event& e) override {
                if (e == Rml::EventId::Dragend)
                    ++ends;
                if (e == Rml::EventId::Dragdrop)
                    ++drops;
            }
        } drag;
        auto* destination = runtime.projected_elements.at(overlay.value).element;
        raw->SetProperty("drag", "drag-drop");
        raw->AddEventListener("dragend", &drag);
        destination->AddEventListener("dragdrop", &drag);
        runtime.context->Update();
        for (bool cancel : {true, false}) {
            runtime.context->ProcessMouseMove(145, 25, 0);
            runtime.context->ProcessMouseButtonDown(0, 0);
            runtime.context->ProcessMouseMove(265, 25, 0);
            if (cancel)
                end_withheld_ui_press(engine, press);
            else
                runtime.context->ProcessMouseButtonUp(0, 0);
            assert(!raw->IsPseudoClassSet("active"));
            assert(drag.ends == (cancel ? 1 : 2) && drag.drops == (cancel ? 0 : 1));
        }
        raw->RemoveEventListener("dragend", &drag);
        destination->RemoveEventListener("dragdrop", &drag);

        // A page panel owns its padding and border even without listeners.
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "style",
                         "position:fixed;left:10px;top:10px;width:40px;height:40px;"
                         "padding:10px;border:5px solid transparent;z-index:2;");
        ui_append_to_root(engine, panel);
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(engine, child, "style", "width:40px;height:40px;");
        ui_append_child(engine, panel, child);
        on_dom_pointer(engine, DomEventTarget::node(child), "pointerdown", 902,
                       [](const PlatformMouseEvent&) {});
        const auto check_hit = [&](int pos, UiElementHandle expected) {
            const auto target = DomEventTarget::node(expected);
            assert(engine.dom_input->hit_path(pos, pos).front() == target);
            assert(ui_element_from_point(engine, pos, pos) == target);
        };
        update_ui_rml_runtime(runtime, 320, 240);
        check_hit(12, panel);
        check_hit(20, panel);
        check_hit(35, child);
        ui_set_style_property(engine, panel, "pointer-events", "none");
        update_ui_rml_runtime(runtime, 320, 240);
        check_hit(20, canvas);
        check_hit(35, canvas);
        ui_set_style_property(engine, child, "pointer-events", "auto");
        update_ui_rml_runtime(runtime, 320, 240);
        check_hit(35, child);

        // A detached subtree loses its boxes and pointer state but keeps its identity.
        runtime.context->ProcessMouseMove(35, 35, 0);
        static_cast<void>(ui_get_client_rect(engine, child));
        static_cast<void>(ui_computed_style(engine, child, "display"));
        ui_set_style_property(engine, child, "width", "38px");
        update_ui_rml_runtime(runtime, 320, 240);
        assert(ui_element(engine, child).client_rect.offset_width == 38);
        assert(ui_element(engine, child).pointer_states & ui_pointer_hover);
        assert(!ui_computed_style(engine, child, "display").empty());
        ui_remove(engine, panel);
        update_ui_rml_runtime(runtime, 320, 240);
        assert(ui_element(engine, child).client_rect.offset_width == 0);
        assert(ui_element(engine, child).pointer_states == 0);
        assert(ui_computed_style(engine, child, "display").empty());
        ui_set_style_property(engine, child, "width", "31px");
        update_ui_rml_runtime(runtime, 320, 240);
        assert(ui_element(engine, child).client_rect.offset_width == 0);
        ui_append_to_root(engine, panel);
        update_ui_rml_runtime(runtime, 320, 240);
        assert(ui_element(engine, child).client_rect.offset_width == 31);
        check_hit(35, child);

        // A callback can move the pressed node before the default mouse-up runs.
        // Its retained Rml element must not carry :active into the new parent.
        runtime.context->ProcessMouseMove(35, 35, 0);
        runtime.context->ProcessMouseButtonDown(0, 0);
        auto* pressed = runtime.projected_elements.at(child.value).element;
        assert(pressed->IsPseudoClassSet("active"));
        ui_append_to_root(engine, child);
        update_ui_rml_runtime(runtime, 320, 240);
        runtime.context->ProcessMouseButtonUp(0, 0);
        assert(runtime.projected_elements.at(child.value).element == pressed);
        assert(!pressed->IsPseudoClassSet("active"));

        // A scrollbar press targets its owner but must not activate it. A press
        // starting on content still uses the common ancestor on release.
        const auto port = ui_create_element(engine, "div");
        const auto inner = ui_create_element(engine, "div");
        ui_set_attribute(engine, port, "style",
                         "position:absolute;left:0;top:0;width:150px;height:160px;"
                         "overflow-y:scroll;pointer-events:auto;z-index:10;");
        ui_set_attribute(engine, inner, "style", "width:80px;height:320px;pointer-events:auto;");
        ui_append_child(engine, port, inner);
        ui_append_to_root(engine, port);
        std::string events;
        int port_activations = 0;
        ui_element(engine, port).click_callbacks.push_back([&] { ++port_activations; });
        const auto owner = DomEventTarget::node(port);
        for (const auto* name :
             {"pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"})
            on_dom_pointer(engine, owner, name, 904, [&, name](const PlatformMouseEvent& e) {
                events += name;
                events += e.dom->target == owner ? "@" : ":";
                events += std::to_string(static_cast<int>(e.detail)) + " ";
            });
        runtime.context->SetDefaultScrollBehavior(Rml::ScrollBehavior::Instant, 1);
        update_ui_rml_runtime(runtime, 320, 240);
        const auto pointer = [&](bool down, bool bar, int count) {
            press = {};
            press.button.button = SDL_BUTTON_LEFT;
            press.type = down ? SDL_EVENT_MOUSE_BUTTON_DOWN : SDL_EVENT_MOUSE_BUTTON_UP;
            press.button.down = down;
            press.button.clicks = static_cast<Uint8>(count);
            press.button.x = bar ? 142 : 60;
            press.button.y = bar ? 154 : 40;
            assert(!send());
        };
        pointer(true, true, 1);
        pointer(false, true, 1);
        assert(events == "pointerdown@0 mousedown@1 pointerup@0 mouseup@0 ");
        assert(port_activations == 0 &&
               runtime.projected_elements.at(port.value).element->GetScrollTop() == 40);
        events.clear();
        pointer(true, true, 2);
        on_dom_pointer(engine, owner, "pointermove", 905,
                       [&](const PlatformMouseEvent&) { events += "move "; });
        press = {};
        press.type = SDL_EVENT_MOUSE_MOTION;
        press.motion.x = 60;
        press.motion.y = 40;
        assert(!send());
        pointer(false, false, 2);
        assert(events == "pointerdown@0 mousedown@2 pointerup@0 mouseup@0 ");
        events.clear();
        pointer(true, false, 1);
        pointer(false, true, 1);
        assert(events == "pointerdown:0 mousedown:1 pointerup@0 mouseup@1 click@1 ");
        events.clear();
        pointer(true, false, 2);
        pointer(false, false, 2);
        assert(events == "pointerdown:0 mousedown:2 pointerup:0 mouseup:2 click:2 dblclick:2 ");
        events.clear();
        dispatch_platform_mouse_button(
            engine,
            PlatformMouseEvent{
                .button = 0, .buttons = 1, .client_x = 142, .client_y = 154, .detail = 1},
            true);
        dispatch_platform_mouse_button(
            engine,
            PlatformMouseEvent{
                .button = 0, .buttons = 0, .client_x = 142, .client_y = 154, .detail = 1},
            false);
        assert(events == "pointerdown@0 mousedown@1 pointerup@0 mouseup@0 ");

        // Hiding the box under a stationary mouse crosses a boundary without
        // another motion event. Repeating layout must not deliver it twice.
        const auto under = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, under, "style",
            "position:absolute;left:0;top:0;width:150px;height:160px;pointer-events:auto;z-index:11;");
        ui_append_to_root(engine, under);
        ui_set_style_property(engine, port, "z-index", "12");
        std::string crossings;
        const auto exposed = DomEventTarget::node(under);
        const auto inside = DomEventTarget::node(inner);
        const auto listen = [&](DomEventTarget target, const char* type, DomEventTarget related) {
            on_dom_pointer(engine, target, type, 906,
                           [&, type, related](const PlatformMouseEvent& e) {
                               assert(e.dom->related_target == related);
                               assert(e.client_x == 60 && e.client_y == 40 && e.detail == 0);
                               assert(e.movement_x == 0 && e.movement_y == 0);
                               crossings += type;
                               crossings += ' ';
                           });
        };
        update_ui_rml_runtime(runtime, 320, 240);
        pointer(true, false, 1);
        pointer(false, false, 1);
        listen(owner, "pointerleave", exposed);
        listen(owner, "mouseleave", exposed);
        listen(exposed, "pointerenter", inside);
        listen(exposed, "mouseenter", inside);
        on_dom_pointer(engine, DomEventTarget::window(), "mousemove", 907,
                       [&](const PlatformMouseEvent&) { crossings += "move "; });
        ui_set_style_property(engine, port, "display", "none");
        update_ui_rml_runtime(runtime, 320, 240);
        update_ui_rml_runtime(runtime, 320, 240);
        assert(crossings == "pointerleave pointerenter mouseleave mouseenter ");
    }
    {
        // A reused slot is not the scrollbar owner that received the press.
        Engine engine;
        const auto first = ui_create_element(engine, "div");
        ui_append_to_root(engine, first);
        const auto path = dom_ui_path(engine, first);
        dom_pointer_input(engine, DomPointerAction::Down, PlatformMouseEvent{.buttons = 1}, path,
                          true)
            ->dispatch(engine);
        ui_remove(engine, first);
        let_go_of(engine, first);
        const auto next = ui_create_element(engine, "div");
        assert(first.value == next.value && first.generation != next.generation);
        ui_append_to_root(engine, next);
        int releases = 0;
        on_dom_pointer(engine, DomEventTarget::node(next), "pointerup", 908,
                       [&](const PlatformMouseEvent&) { ++releases; });
        dom_pointer_input(engine, DomPointerAction::Up, PlatformMouseEvent{},
                          dom_ui_path(engine, next))
            ->dispatch(engine);
        assert(releases == 0);
    }
    {
        // Recreate the projection after an element was removed between displays.
        Engine engine;
        const auto box = ui_create_element(engine, "div");
        ui_set_style_property(engine, box, "width", "38px");
        ui_append_to_root(engine, box);
        static_cast<void>(ui_computed_style(engine, box, "display"));
        {
            UiRmlRuntime runtime(engine, canvas_window, 320, 240);
            assert(ui_element(engine, box).client_rect.offset_width == 38);
            assert(!ui_computed_style(engine, box, "display").empty());
        }
        ui_remove(engine, box);
        UiRmlRuntime runtime(engine, canvas_window, 320, 240);
        assert(ui_element(engine, box).client_rect.offset_width == 0);
        assert(ui_computed_style(engine, box, "display").empty());
    }
    {
        // Pixelated sampling must not turn a live GPU canvas into a file-backed image.
        Engine source, display;
        dom_input(display).canvas_background = false;
        const auto canvas = ui_create_element(source, "canvas");
        ui_element(source, canvas).external_gpu_canvas = true;
        ui_set_attribute(source, canvas, "style",
                         "width:160px;height:120px;display:block;image-rendering:pixelated;");
        ui_append_to_root(source, canvas);
        apply_document(display, std::move(*snapshot_document(source)), {});
        UiRmlRuntime runtime(display, canvas_window, 320, 240);
        const auto check_sampling = [&](bool nearest) {
            update_ui_rml_runtime(runtime, 320, 240);
            const auto& frame = record_ui_rml_frame(runtime, 320, 240);
            const auto texture =
                std::find_if(frame.textures.begin(), frame.textures.end(), [&](const auto& entry) {
                    return entry.external_canvas == canvas.value;
                });
            assert(texture != frame.textures.end());
            assert(std::any_of(frame.draws.begin(), frame.draws.end(), [&](const auto& draw) {
                return draw.texture_id == texture->id && draw.nearest_sampling == nearest;
            }));
        };
        check_sampling(true);
        ui_set_style_property(source, canvas, "image-rendering", "auto");
        apply_document(display, std::move(*snapshot_document(source)), {});
        check_sampling(false);
    }
    {
        // Several writes can reach the display together. A structural edit must visit changed
        // descendants in other branches and listener-only changes, without reprojecting siblings.
        Engine source, display;
        const auto first = ui_create_element(source, "div");
        const auto leaf = ui_create_element(source, "div");
        const auto other = ui_create_element(source, "div");
        const auto quiet = ui_create_element(source, "div");
        ui_append_child(source, first, leaf);
        for (auto root : {first, other, quiet})
            ui_append_to_root(source, root);
        ui_set_style_property(source, leaf, "width", "37px");
        apply_document(display, std::move(*snapshot_document(source)), {});
        UiRmlRuntime runtime(display, canvas_window, 320, 240);
        update_ui_rml_runtime(runtime, 320, 240);
        auto records = source.ui_record_revision;
        const auto publish = [&] {
            auto delta = snapshot_document(source, std::nullopt, 0, records);
            records = source.ui_record_revision;
            apply_document(display, std::move(*delta), {});
            update_ui_rml_runtime(runtime, 320, 240);
        };
        const auto projected = [&](UiElementHandle h) -> const auto& {
            return runtime.projected_elements.at(h.value);
        };
        assert(ui_element(display, leaf).client_rect.offset_width == 37);
        auto* retained = projected(leaf).element;
        const auto item = ui_create_element(source, "div");
        ui_append_child(source, other, item);
        ui_set_style_property(source, leaf, "width", "47px");
        publish();
        assert(projected(item).element && projected(first).branch_changed);
        assert(!projected(quiet).branch_changed);
        assert(ui_element(display, leaf).client_rect.offset_width == 47);
        on_dom_pointer(source, DomEventTarget::node(quiet), "pointerdown", 902,
                       [](const PlatformMouseEvent&) {});
        ui_append_child(source, other, leaf);
        publish();
        assert(projected(quiet).had_pointer_listeners);
        assert(projected(leaf).element == retained &&
               retained->GetParentNode() == projected(other).element);
        // An unknown display mutation mixed with a sparse delivery requires the full walk.
        ui_element(display, quiet).attributes["title"] = "changed";
        ++display.ui_revision;
        ui_remove(source, item);
        publish();
        assert(projected(quiet).attributes.at("title") == "changed");
        assert(!projected(item).element);
    }
    SDL_DestroyWindow(canvas_window);
    SDL_Quit();
    {
        Engine source, display;
        const auto input = ui_create_element(source, "input");
        ui_append_to_root(source, input);
        on_dom_pointer(source, DomEventTarget::node(input), "input", 801,
                       [](const PlatformMouseEvent&) {});
        std::unique_ptr<ExternalEvent> packet;
        apply_document(display, std::move(*snapshot_document(source)),
                       [&](std::unique_ptr<ExternalEvent> value) { packet = std::move(value); });
        ui_set_form_value(display, input, "selected");
        const auto form = dom_event(PlatformMouseEvent{.payload_kind = DomInputEventKind::Event},
                                    "input", dom_ui_path(display, input), true, false);
        dispatch_dom_pointer(display, form);
        const auto* transported = dynamic_cast<WindowEvent*>(packet.get());
        assert(transported && transported->form_value == "selected" &&
               transported->mouse.dom == form.dom);
        ui_set_form_value(display, input, "later");
        assert(transported->form_value == "selected");
        off_dom_pointer(source, DomEventTarget::node(input), "input", 801);
        const auto label = ui_create_element(source, "span");
        ui_set_text(source, label, "First");
        ui_append_to_root(source, label);
        ui_set_event_handler(source, label, "mouseup", [](const PlatformMouseEvent&) {});
        apply_document(display, std::move(*snapshot_document(source)), {});
        const auto since = source.ui_text_revision;
        const auto revision = source.ui_revision;
        ui_set_text(source, label, "Intermediate");
        ui_set_text(source, label, "Latest");
        assert(source.ui_only_text_changed_since(revision, since));
        auto snapshot = snapshot_document(source, since);
        assert(snapshot->text_updates && snapshot->text_updates->size() == 1);
        assert(snapshot->elements.empty() && snapshot->listeners.empty());
        apply_document(display, std::move(*snapshot), {});
        assert(ui_element(display, label).text == "Latest");
        assert(ui_element(display, label).event_callbacks.contains("mouseup"));
        assert(display.ui_text_revision == 1);
        ui_set_attribute(source, label, "class", "changed");
        assert(!source.ui_only_text_changed_since(revision, since));
        apply_document(display, std::move(*snapshot_document(source)), {});
        assert(ui_element(display, label).attributes.at("class") == "changed");
        assert(ui_element(display, label).text_revision == 0);
        const auto full_revision = display.ui_revision;
        ui_set_text(display, label, "After full snapshot");
        assert(display.ui_only_text_changed_since(full_revision, 1));
        assert(ui_element(display, label).text_revision == 2);
        const auto canvas = ui_create_element(source, "canvas");
        ui_append_to_root(source, canvas);
        ui_focus(source, canvas);
        apply_document(display, std::move(*snapshot_document(source)), {});
        assert(display.ui_focused_element == canvas && display.ui_focus_visible);
        assert(display.ui_focus_revision == source.ui_focus_revision);
        const auto canvas_since = source.ui_canvas_revision;
        const auto before_draw = source.ui_revision;
        ui_canvas_set_fill_style(source, canvas, "#123456");
        ui_canvas_fill_rect(source, canvas, 0, 0, 20, 20);
        assert(ui_element(display, canvas).canvas->draws.empty());
        auto full_canvas = snapshot_document(source);
        auto canvas_snapshot = snapshot_document(source, source.ui_text_revision, canvas_since);
        assert(source.ui_revision == before_draw);
        assert(canvas_snapshot->text_updates && canvas_snapshot->text_updates->empty());
        assert(canvas_snapshot->elements.empty() && canvas_snapshot->canvas_updates.size() == 1);
        ui_canvas_clear_rect(source, canvas, 0, 0, 300, 150);
        // The full record copy and the draw-only delta each capture the old frame.
        apply_document(display, std::move(*full_canvas), {});
        assert(ui_element(display, canvas).canvas->draws.size() == 1);
        assert(ui_element(source, canvas).canvas->draws.empty());
        ui_canvas_clear_rect(display, canvas, 0, 0, 300, 150);
        apply_document(display, std::move(*canvas_snapshot), {});
        assert(ui_element(display, canvas).canvas->draws.size() == 1);
        apply_document(display,
                       std::move(*snapshot_document(source, source.ui_text_revision, canvas_since)),
                       {});
        assert(ui_element(display, canvas).canvas->draws.empty());

        // A queued delta cannot update the next occupant of a recycled slot.
        ui_canvas_fill_rect(source, canvas, 0, 0, 20, 20);
        auto stale = snapshot_document(source, source.ui_text_revision, canvas_since);
        ui_remove(display, canvas);
        let_go_of(display, canvas);
        const auto next = ui_create_element(display, "canvas");
        assert(next.value == canvas.value && next.generation != canvas.generation);
        bool refused = false;
        try {
            apply_document(display, std::move(*stale), {});
        } catch (const std::out_of_range&) {
            refused = true;
        }
        assert(refused && ui_element(display, next).canvas->draws.empty());
    }
    {
        Engine source, display;
        const auto first = ui_create_element(source, "div");
        const auto second = ui_create_element(source, "div");
        ui_append_to_root(source, first);
        ui_append_to_root(source, second);
        const auto child = ui_create_element(source, "span");
        ui_append_child(source, first, child);
        std::vector<UiElementRef> unrelated;
        for (int i = 0; i < 256; ++i)
            unrelated.push_back(ui_create_element(source, "div"));
        apply_document(display, std::move(*snapshot_document(source)), {});
        const auto since = source.ui_record_revision;
        ui_append_child(source, second, child);
        ui_set_text(source, child, "moved");
        ui_set_attribute(source, child, "title", "test");
        ui_set_event_handler(source, child, "mouseup", [](const PlatformMouseEvent&) {});
        auto update = snapshot_document(source, std::nullopt, 0, since);
        assert(update->slot_count == source.ui_elements.size() && update->elements.size() == 3);
        ui_set_text(source, child, "later");
        apply_document(display, std::move(*update), {});
        assert(ui_element(display, first).children.empty());
        assert(ui_element(display, second).children.at(0) == child);
        const auto& moved = ui_element(display, child);
        assert(moved.parent == second && moved.text == "moved");
        assert(moved.event_callbacks.contains("mouseup") && moved.attributes.at("title") == "test");
        const auto next = source.ui_record_revision;
        ui_remove(source, child);
        let_go_of(source, child);
        const auto replacement = ui_create_element(source, "b");
        assert(replacement.value == child.value && replacement.generation != child.generation);
        ui_set_class(source, replacement, "current", true);
        ui_set_event_handler(source, replacement, "mousedown", [](const PlatformMouseEvent&) {});
        ui_append_child(source, first, replacement);
        const auto label = ui_create_element(source, "i");
        ui_insert_child(source, first, label, replacement);
        apply_document(display, std::move(*snapshot_document(source, std::nullopt, 0, next)), {});
        assert(!handle_find(display.ui_elements, child));
        assert(ui_element(display, first).children.front() == label);
        assert(ui_element(display, second).children.empty());
        const auto& fresh = ui_element(display, replacement);
        assert(fresh.tag == "b" && fresh.attributes.at("class") == "current");
        assert(!fresh.event_callbacks.contains("mouseup") &&
               fresh.event_callbacks.contains("mousedown"));
        const auto last = source.ui_record_revision;
        ui_set_event_handler(source, replacement, "mousedown", {});
        ui_remove_attribute(source, replacement, "class");
        ui_insert_child(source, first, replacement, label);
        apply_document(display, std::move(*snapshot_document(source, std::nullopt, 0, last)), {});
        assert(ui_element(display, first).children.front() == replacement);
        assert(ui_element(display, replacement).event_callbacks.empty());
        assert(!ui_element(display, replacement).attributes.contains("class"));

        // The listener index travels with a record delta, even without element writes.
        const auto before_input = source.ui_revision;
        const auto input_records = source.ui_record_revision;
        on_dom_pointer(source, DomEventTarget::node(replacement), "pointerdown", 901,
                       [](const PlatformMouseEvent&) {});
        assert(source.ui_only_records_changed_since(before_input, input_records));
        auto input_update = snapshot_document(source, std::nullopt, 0, input_records);
        assert(input_update->elements.empty());
        apply_document(display, std::move(*input_update), {});
        assert(dom_input(display).pointer_elements.contains(replacement.value));
        assert(dom_input(display).event_types.contains("pointerdown"));

        // Clearing children changes the parent and each direct child, not unrelated slots.
        const auto before_clear = source.ui_revision;
        const auto clear_records = source.ui_record_revision;
        ui_replace_children(source, first);
        assert(source.ui_only_records_changed_since(before_clear, clear_records));
        auto cleared = snapshot_document(source, std::nullopt, 0, clear_records);
        assert(cleared->elements.size() == 3);
        ui_append_child(source, second, replacement);
        apply_document(display, std::move(*cleared), {});
        assert(ui_element(display, first).children.empty());
        assert(ui_element(display, label).parent.value == invalid_handle);
        assert(ui_element(display, replacement).parent.value == invalid_handle);

        const auto check = ui_create_element(source, "input");
        const auto select = ui_create_element(source, "select");
        const auto a = ui_create_element(source, "option");
        const auto b = ui_create_element(source, "option");
        ui_append_child(source, select, a);
        ui_append_child(source, select, b);
        assert(ui_get_selected(source, a));
        apply_document(display, std::move(*snapshot_document(source)), {});
        const auto before_controls = source.ui_revision;
        const auto control_records = source.ui_record_revision;
        ui_set_checked(source, check, true);
        ui_set_selected(source, b, true);
        assert(source.ui_only_records_changed_since(before_controls, control_records));
        auto controls = snapshot_document(source, std::nullopt, 0, control_records);
        assert(controls->elements.size() == 4);
        apply_document(display, std::move(*controls), {});
        assert(ui_get_checked(display, check));
        assert(!ui_get_selected(display, a) && ui_get_selected(display, b));

        const auto revision = source.ui_revision;
        const auto records = source.ui_record_revision;
        const auto body = ui_document_root(source, UiDocumentPart::Body);
        assert(!source.ui_only_records_changed_since(revision, records));
        apply_document(display, std::move(*snapshot_document(source)), {});
        assert(ui_element(display, first).parent == body &&
               !ui_element(display, first).attached_to_root);
        assert(ui_element(display, second).parent == body);
    }
    const auto initialize = [](WorkerRealm& realm) {
        auto& engine = window_document_engine();
        const auto button = ui_create_element(engine, "summary");
        ui_set_attribute(engine, button, "style",
                         "position:absolute;left:20px;top:20px;width:80px;height:30px;");
        ui_set_text(engine, button, "Click");
        const auto details = ui_create_element(engine, "details");
        ui_append_child(engine, details, button);
        ui_append_to_root(engine, details);
        const auto canvas = ui_create_element(engine, "canvas");
        ui_set_attribute(engine, canvas, "style",
                         "position:absolute;left:150px;top:20px;width:40px;height:60px;");
        ui_append_to_root(engine, canvas);
        const auto frame = std::make_shared<EventLoop::AnimationCallback>();
        *frame = [&realm, weak = std::weak_ptr(frame)](double) {
            document_live.store(true);
            ++animation_count;
            if (const auto next = weak.lock())
                realm.request_animation_frame(*next);
        };
        realm.request_animation_frame(*frame);
        engine.visibility_change_callbacks.add(4, [](bool hidden) {
            assert(window_document_engine().document_hidden == hidden);
            visibility_changes.push_back(hidden);
        });
        ui_focus(engine, button, false);
        check_focus_visibility(engine, button);
        on_dom_keyboard(
            engine, DomEventTarget::window(), "keydown", 905,
            [button](const PlatformKeyboardEvent& key) {
                auto& document = window_document_engine();
                assert(ui_active_element(document) == button);
                assert(document.ui_focus_visible && key.code == "KeyS");
                key.prevent_default();
            },
            true);
        on_dom_pointer(
            engine, DomEventTarget::node(button), "pointerdown", 1,
            [button, canvas, frame](const PlatformMouseEvent& pointer) {
                assert(window_document_engine().ui_focus_visible);
                // A repeated hidden state dispatches no second change.
                assert((visibility_changes == std::vector<bool>{true, false}));
                animation_at_down = animation_count;
                input_phase.store(1);
                if (prevent_down)
                    pointer.prevent_default();
                // Repeated synchronous layout reads must complete without
                // presenting or advancing RAF during the input transaction.
                for (int update = 0; update < 5; ++update) {
                    ui_set_text(window_document_engine(), button, std::to_string(update));
                    const auto bounds = window_element_size(button);
                    assert(bounds.offset_width == 80);
                }
                // A hit test asks the display about the document as published now.
                const auto box = window_element_size(button);
                assert(ui_element_from_point(window_document_engine(), box.left + box.width / 2,
                                             box.top + box.height / 2) ==
                       DomEventTarget::node(button));
                assert(!ui_element_from_point(window_document_engine(), -1, -1));
                // A first computed style read publishes its request and
                // adopts the display's serialization.
                auto& owner = window_document_engine();
                assert(ui_computed_style(owner, button, "visibility") == "visible");
                assert(ui_computed_style(owner, button, "z-index") == "auto");
                assert(ui_computed_style(owner, button, "opacity") == "1");
                // Repeatedly replace a measured subtree. A detached object remains
                // usable, but its last nonempty layout must not survive the removal.
                const auto panel = ui_create_element(owner, "div");
                ui_set_attribute(owner, panel, "style", "position:absolute;left:200px;top:80px;");
                ui_append_to_root(owner, panel);
                const auto kept = ui_create_element(owner, "div");
                ui_set_style_property(owner, kept, "height", "19px");
                ui_append_child(owner, panel, kept);
                assert(window_element_size(kept).offset_height == 19);
                // A synchronous measurement need not publish the rest of the tree.
                // A different clean read can still recover its current geometry.
                const auto measured = current_document().layout;
                assert(measured->elements.has_entry(kept.value));
                assert(!measured->elements.has_entry(panel.value));
                assert(measured->elements.has_entry(canvas.value));
                assert(window_element_size(kept).offset_height == 19);
                assert(current_document().layout == measured);
                assert(window_element_content_box(panel).height == 19);
                assert(window_element_size(button).offset_width == 80);
                assert(ui_computed_style(owner, kept, "display") == "block");
                ui_remove(owner, kept);
                assert(window_element_size(kept).offset_height == 0);
                assert(ui_element(owner, kept).computed_style_or_empty().display.empty());
                for (int i = 1; i <= 16; ++i) {
                    const auto child = ui_create_element(owner, "div");
                    ui_set_style_property(owner, child, "height", std::to_string(i) + "px");
                    ui_append_child(owner, panel, child);
                    assert(window_element_size(panel).offset_height == i);
                    ui_remove(owner, child);
                }
                ui_set_style_property(owner, kept, "height", "37px");
                ui_append_child(owner, panel, kept);
                assert(window_element_size(panel).offset_height == 37);
                assert(ui_computed_style(owner, kept, "display") == "block");
                // An unclassified write mixed with a known one must publish both.
                ui_element(owner, kept).style_properties.at("height") = "23px";
                ++owner.ui_revision;
                ui_set_class(owner, panel, "wide", true);
                assert(window_element_size(panel).offset_height == 23);
                ui_replace_children(owner, panel);
                assert(window_element_size(kept).offset_height == 0);
                ui_remove(owner, panel);
                const auto sheet = ui_create_element(owner, "style");
                ui_append_to_root(owner, sheet);
                ui_add_class_style(owner, sheet, "moving",
                                   "position:absolute;top:80px;left:100px;width:10px;height:10px;"
                                   "transition:left 100ms linear;");
                const auto moving = ui_create_element(owner, "div");
                ui_set_class(owner, moving, "moving", true);
                ui_append_to_root(owner, moving);
                assert(window_element_size(moving).left == 100);
                ui_set_style_property(owner, moving, "left", "200px");
                assert(window_element_size(moving).left == 100);
                // Layout may be flushed repeatedly in this input callback without
                // advancing the document's animation timeline between reads.
                fixture_time += 50;
                ui_set_text(owner, moving, "tick");
                assert(window_element_size(moving).left == 100);
                check_scroll_writes(owner);
                check_host_metrics(canvas);
                // The following packets must see a newly added listener even
                // before another document snapshot is published.
                on_dom_pointer(window_document_engine(), DomEventTarget::window(), "pointermove", 3,
                               [](const PlatformMouseEvent& event) {
                                   assert(event.client_x == 30 + moved % 2);
                                   ++moved;
                               });
            });
        const auto finish = [&realm] {
            input_phase.store(2);
            clicked = true;
            realm.close();
        };
        on_dom_pointer(engine, DomEventTarget::node(button), "click", 2,
                       [finish](const PlatformMouseEvent&) {
                           assert(input_phase.load() == 1 && animation_count == animation_at_down);
                           assert(moved == motion_count);
                           assert(native_pointer_down.load() == (prevent_down ? 0 : 1));
                           assert(!dom_clicked);
                           dom_clicked = true;
                           // A prevented pointerdown never reaches the native summary,
                           // so its default action (below) does not run.
                           if (prevent_down)
                               finish();
                       });
        // The summary's native default opens its details after the DOM click. A slow realm
        // widens the window in which a display that did not wait for it would present or
        // advance repaint.
        engine.ui_attribute_changed = [finish, details](UiElementHandle changed,
                                                        std::string_view name) {
            if (changed != details || name != "open")
                return;
            assert(!prevent_down && dom_clicked);
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
            assert(input_phase.load() == 1 && animation_count == animation_at_down);
            finish();
        };
    };
    EngineOptions options;
    options.width = 320;
    options.height = 200;
    for (const bool display_clock : {false, true}) {
        FixtureWindowFrameClock::enabled = display_clock;
        for (const bool prevent : {false, true}) {
            prevent_down = prevent;
            input_phase = 0;
            pending_presentations = 0;
            native_pointer_down = 0;
            animation_count = 0;
            moved = 0;
            visibility_changes.clear();
            clicked = false;
            dom_clicked = false;
            document_live = false;
            assert(run_window_application(initialize, options) == 0);
            assert(clicked && pending_presentations == 0);
        }
    }
}
