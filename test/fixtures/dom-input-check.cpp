#define main generated_main
#include "../../artifacts/dom-input/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include "pal_platform_events.hpp"
#include "finger-events.hpp"
#include <cassert>
#include <cstdio>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
Engine& window_document_engine() {
    static Engine document;
    return document;
}
} // namespace bbl::pal
// The host drives the page while its realm lives.
void drive_page();
#define FIXTURE_APPLICATION_READY drive_page
#include "realm-application-fixture.hpp"

namespace {
/** The program's text control: its physical edits, and the move it keeps and dispatches again. */
void text_control(bbl::Engine& engine, bbl::pal::UiRmlRuntime& runtime) {
    using namespace bbl;
    const auto physical = ui_get_element_by_id(engine, "physical");
    const auto projected = [&](UiElementHandle handle) {
        return runtime.projected_elements.at(handle.value).element;
    };
    auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(projected(physical));
    assert(control);
    control->SetValue("native");
    control->DispatchEvent("change", {});
    // The Document's capture listener reads the edited value before the control's own listeners.
    assert(ui_get_attribute(engine, physical, "data-order") == "DIC");
    const auto dispatch = [&](PlatformMouseEvent event, const char* type) {
        dispatch_dom_pointer(engine,
                             dom_event(std::move(event), type, dom_ui_path(engine, physical)));
    };
    dispatch({.client_x = 77, .pointer_id = 15}, "pointermove");
    dispatch({}, "pointerup");
    assert(ui_get_attribute(engine, physical, "data-retained") == "yes");
    dispatch({.delta_y = 100}, "wheel");
    assert(ui_get_attribute(engine, physical, "data-wheel") == "1");
    // A selection takes the focused control's whole value in its projection.
    const auto field = ui_get_element_by_id(engine, "field");
    ui_focus(engine, field);
    ui_select_text(engine, field);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    auto* input = rmlui_dynamic_cast<Rml::ElementFormControlInput*>(projected(field));
    assert(input);
    int start = -1, end = -1;
    Rml::String selected;
    input->GetSelection(&start, &end, &selected);
    assert(start == 0 && end == 5 && selected == "hello");
}

bbl::UiElementHandle place(bbl::Engine& engine, const char* tag, const char* style) {
    const auto element = bbl::ui_create_element(engine, tag);
    bbl::ui_set_attribute(engine, element, "style", std::string("position:absolute;") + style);
    bbl::ui_append_to_root(engine, element);
    return element;
}

/** The topmost element under a point, whatever its pointer events and listeners. */
void element_from_point(SDL_Window* window) {
    using namespace bbl;
    Engine engine;
    const auto at = [&](double x, double y) { return ui_element_from_point(engine, x, y); };
    const auto throws = [&]<class Error>(std::type_identity<Error>, double x) {
        try {
            static_cast<void>(at(x, 5));
        } catch (const Error&) {
            return true;
        }
        return false;
    };
    pal::update_engine_canvas_metrics(engine, 640, 480, 1, 1);
    const auto panel = place(engine, "div", "left:20px;top:20px;width:200px;height:80px");
    const auto button = place(engine, "button", "left:20px;top:20px;width:80px;height:40px");
    place(engine, "div", "left:20px;top:20px;width:200px;height:80px;pointer-events:none");
    on_dom_pointer(engine, DomEventTarget::node(button), "click", 1,
                   [](const PlatformMouseEvent&) {});
    // No display has laid the document out yet.
    assert(throws(std::type_identity<std::logic_error>{}, 40));
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    assert(at(40, 40) == DomEventTarget::node(button));
    assert(at(150, 60) == DomEventTarget::node(panel));
    // The canvas is the page's background; without one the root element answers.
    assert(at(300, 300) == DomEventTarget::canvas());
    engine.dom_input->canvas_background = false;
    assert(at(300, 300) == DomEventTarget::node(ui_document_root(engine, UiDocumentPart::Html)));
    engine.dom_input->canvas_background = true;
    // Outside the viewport there is no element; its far edges are inside.
    assert(!at(-1, 5) && !at(5, -1) && !at(641, 5) && !at(5, 481));
    assert(at(640, 480) == DomEventTarget::canvas());
    assert(throws(std::type_identity<js::NamedError>{}, std::numeric_limits<double>::quiet_NaN()));
}

/** An on<event> handler keeps its first position when replaced, and null removes it. */
void event_handlers(SDL_Window* window) {
    using namespace bbl;
    Engine engine;
    pal::update_engine_canvas_metrics(engine, 640, 480, 1, 1);
    const auto button = place(engine, "button",
                              "left:0;top:0;width:80px;height:40px;padding:4px;"
                              "border:3px solid black;box-sizing:content-box");
    const auto target = DomEventTarget::node(button);
    std::string order;
    int clicks = 0;
    const auto listen = [&](std::size_t identity, auto callback) {
        on_dom_pointer(engine, target, "click", identity,
                       [callback](const PlatformMouseEvent&) { callback(); });
    };
    const auto handle = [&](auto callback) {
        set_dom_pointer_handler(engine, target, "click",
                                [callback](const PlatformMouseEvent&) { callback(); });
    };
    listen(1, [&] { order += 'A'; });
    // Each handler replaces or removes itself during its own dispatch.
    handle([&] {
        order += 'H';
        handle([&] {
            order += 'I';
            set_dom_pointer_handler(engine, target, "click", {});
        });
    });
    listen(2, [&] {
        order += 'B';
        if (++clicks == 3)
            handle([&] { order += 'J'; });
    });
    for (const char* expected : {"AHB", "AIB", "AB", "ABJ"}) {
        order.clear();
        ui_click(engine, button);
        assert(order == expected);
    }
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    static_cast<void>(ui_get_client_rect(engine, button));
    pal::update_ui_rml_runtime(runtime, 640, 480);
    const auto& rect = ui_element(engine, button).client_rect;
    assert(rect.width == 88 && rect.height == 48);
    assert(rect.offset_width == 94 && rect.offset_height == 54);
}
} // namespace

SDL_Window* fixture_window = nullptr;

void drive_page() {
    using namespace bbl;
    SDL_Window* window = fixture_window;
    {
        auto& engine = pal::window_document_engine();
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        const auto button = ui_get_element_by_id(engine, "button"),
                   log = ui_get_element_by_id(engine, "log");
        const auto path = engine.dom_input->hit_path(40, 40);
        assert(path.front() == DomEventTarget::node(button));
        assert(path.back() == DomEventTarget::window());
        const auto send = [&](SDL_Event event) {
            const auto batch = pal::prepare_dom_platform_input(engine, event);
            assert(batch);
            dispatch_dom_batch(engine, batch);
            assert(batch->ready());
            if (!batch->default_prevented)
                static_cast<void>(pal::handle_ui_rml_event(runtime, event));
            pal::update_ui_rml_runtime(runtime, 640, 480);
            return batch->default_prevented;
        };
        SDL_Event motion{};
        motion.type = SDL_EVENT_MOUSE_MOTION;
        motion.motion.windowID = SDL_GetWindowID(window);
        motion.motion.x = 40;
        motion.motion.y = 40;
        assert(!send(motion));
        SDL_Event down{};
        down.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        down.button.windowID = SDL_GetWindowID(window);
        down.button.button = SDL_BUTTON_LEFT;
        down.button.down = true;
        down.button.x = 40;
        down.button.y = 40;
        down.button.clicks = 1;
        double click_detail = -1;
        on_dom_pointer(engine, DomEventTarget::node(button), "click", 899,
                       [&](const PlatformMouseEvent& event) { click_detail = event.detail; });
        assert(send(down));
        assert(ui_element(engine, log).text == "DPW");
        assert(runtime.context->GetFocusElement() !=
               runtime.projected_elements.at(button.value).element);
        SDL_Event up = down;
        up.type = SDL_EVENT_MOUSE_BUTTON_UP;
        up.button.down = false;
        assert(!send(up));
        assert(ui_element(engine, log).text == "DPWC");
        assert(click_detail == 1);
        double wheel_x = 0;
        on_dom_pointer(engine, DomEventTarget::node(button), "wheel", 898,
                       [&](const PlatformMouseEvent& event) { wheel_x = event.delta_x; });
        SDL_Event wheel{};
        wheel.type = SDL_EVENT_MOUSE_WHEEL;
        wheel.wheel.windowID = SDL_GetWindowID(window);
        wheel.wheel.x = 1;
        wheel.wheel.mouse_x = 40;
        wheel.wheel.mouse_y = 40;
        static_cast<void>(send(wheel));
        assert(wheel_x == 100);
        assert(ui_get_attribute(engine, button, "data-target") == "yes");
        assert(ui_get_attribute(engine, button, "data-up") == "yes");
        assert(!send(down));
        assert(ui_element(engine, log).text == "DPWCDWM");
        assert(!send(up));
        assert(ui_element(engine, log).text == "DPWCDWM");
        SDL_Event key{};
        key.type = SDL_EVENT_KEY_DOWN;
        key.key.scancode = SDL_SCANCODE_ESCAPE;
        key.key.key = SDLK_ESCAPE;
        assert(send(key));
        assert(ui_element(engine, log).text == "DPWCDWMK");
        int clicks = 0;
        on_dom_pointer(engine, DomEventTarget::node(button), "click", 900,
                       [&](const PlatformMouseEvent& event) {
                           assert(!event.dom->trusted);
                           assert(event.dom->path.back() == DomEventTarget::window());
                           ++clicks;
                       });
        ui_click(engine, button);
        assert(clicks == 1);
        const auto late = ui_create_element(engine, "button");
        ui_set_attribute(engine, late, "style",
                         "position:absolute;left:260px;top:20px;width:80px;height:40px");
        ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Body), late);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(engine.dom_input->hit_path(280, 40).front() != DomEventTarget::node(late));
        on_dom_pointer(engine, DomEventTarget::node(late), "click", 901,
                       [](const PlatformMouseEvent&) {});
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(engine.dom_input->hit_path(280, 40).front() == DomEventTarget::node(late));
        ui_set_style_property(engine, late, "pointer-events", "none");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(engine.dom_input->hit_path(280, 40).front() != DomEventTarget::node(late));
        SDL_Event leave{};
        leave.type = SDL_EVENT_WINDOW_MOUSE_LEAVE;
        assert(!send(leave));
        assert(ui_get_attribute(engine, button, "data-left") == "true");
        ui_set_boolean_attribute(engine, button, "disabled", true);
        ui_click(engine, button);
        assert(clicks == 1);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(!send(down));
        assert(!send(up));
        assert(clicks == 1);
        text_control(engine, runtime);
        // The Window's visibility is dispatched once per change.
        const auto order = ui_element(engine, log).text;
        for (const auto type :
             {SDL_EVENT_WINDOW_MINIMIZED, SDL_EVENT_WINDOW_HIDDEN, SDL_EVENT_WINDOW_RESTORED}) {
            SDL_Event shown{};
            shown.type = type;
            pal::handle_platform_event(shown, engine);
            assert(engine.document_hidden == (type != SDL_EVENT_WINDOW_RESTORED));
        }
        assert(ui_element(engine, log).text == order + "VV");
        runtime.resizing = log;
        pal::end_withheld_ui_press(engine, down);
        assert(runtime.resizing.value == log.value);
        pal::end_withheld_ui_press(engine, up);
        assert(runtime.resizing.value == invalid_handle);
    }
    {
        Engine engine;
        pal::update_engine_canvas_metrics(engine, 640, 480, 1, 1);
        std::array<UiElementRef, 2> buttons;
        std::array<std::set<double>, 2> held;
        std::map<double, bool> primary;
        int mouse_downs = 0, cancelled = 0;
        for (std::size_t i = 0; i < buttons.size(); ++i) {
            const auto button = buttons[i] = ui_create_element(engine, "div");
            ui_set_attribute(engine, button, "style",
                             "position:absolute;left:" + std::to_string(20 + i * 120) +
                                 "px;top:20px;width:80px;height:60px");
            ui_append_to_root(engine, button);
            on_dom_pointer(engine, DomEventTarget::node(button), "pointerdown", 1,
                           [&, i](const PlatformMouseEvent& event) {
                               assert(event.pointer_type == "touch" && event.buttons == 1);
                               held[i].insert(event.pointer_id);
                               primary[event.pointer_id] = event.is_primary;
                               if (i == 0)
                                   event.prevent_default();
                           });
            for (const auto type : {"pointerup", "pointercancel"})
                on_dom_pointer(engine, DomEventTarget::node(button), type, 2,
                               [&, i](const PlatformMouseEvent& event) {
                                   assert(event.dom->target == DomEventTarget::node(buttons[i]));
                                   assert(event.buttons == 0);
                                   assert(primary.at(event.pointer_id) == event.is_primary);
                                   assert(held[i].erase(event.pointer_id) == 1);
                                   if (event.dom->type == "pointercancel")
                                       ++cancelled;
                               });
            on_dom_pointer(engine, DomEventTarget::node(button), "mousedown", 3,
                           [&](const PlatformMouseEvent&) { ++mouse_downs; });
        }
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        const auto touch = [&](SDL_EventType type, SDL_FingerID id, float x, float y) {
            const auto batch = pal::prepare_dom_platform_input(
                engine, finger_event(type, 9, id, x / 640, y / 480, SDL_GetWindowID(window)));
            dispatch_dom_batch(engine, batch);
            return batch->default_prevented;
        };
        assert(touch(SDL_EVENT_FINGER_DOWN, 100, 40, 40));
        assert(!touch(SDL_EVENT_FINGER_DOWN, 200, 160, 40));
        assert(held[0].size() == 1 && held[1].size() == 1);
        assert(*held[0].begin() != *held[1].begin());
        assert(mouse_downs == 0); // Cancelled primary and secondary contacts do not emit mousedown.
        assert(touch(SDL_EVENT_FINGER_MOTION, 100, 600, 400));
        assert(touch(SDL_EVENT_FINGER_UP, 100, 600, 400));
        assert(held[0].empty() && held[1].size() == 1); // Implicit capture survives sliding off.
        assert(!touch(SDL_EVENT_FINGER_DOWN, 300, 160, 40));
        assert(held[1].size() == 2);
        for (const auto id : held[1])
            assert(!primary.at(id)); // No promotion while another contact remains.
        assert(!touch(SDL_EVENT_FINGER_CANCELED, 200, 600, 400));
        assert(held[1].size() == 1 && cancelled == 1);
        SDL_Event blur{};
        blur.type = SDL_EVENT_WINDOW_FOCUS_LOST;
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, blur));
        assert(held[1].empty() && cancelled == 2 && engine.dom_input->touches.empty());
        assert(engine.dom_input->suppress_compatibility_mouse.empty());
    }
    {
        Engine engine;
        pal::update_engine_canvas_metrics(engine, 640, 480, 2, 1);
        int downs = 0, moves = 0, cancels = 0, mouse_cancels = 0, clicks = 0;
        int native_downs = 0, native_clicks = 0, native_cancels = 0;
        engine.mouse_down_callbacks.add(1, [&](const PlatformMouseEvent& event) {
            ++native_downs;
            assert(event.client_x == 80 && event.client_y == 120);
        });
        engine.canvas_click_callbacks.add(1, [&] { ++native_clicks; });
        engine.mouse_cancel_callbacks.add(1, [&](const PlatformMouseEvent& event) {
            ++native_cancels;
            assert(event.buttons == 0);
        });
        double zoom = 0;
        for (const auto type : {"pointerdown", "pointermove", "pointercancel", "click", "wheel"})
            on_dom_pointer(engine, DomEventTarget::canvas(), type, 1,
                           [&](const PlatformMouseEvent& event) {
                               if (event.dom->type == "pointerdown") {
                                   ++downs;
                                   assert(event.client_x == 80 && event.client_y == 120);
                               }
                               if (event.dom->type == "pointermove")
                                   ++moves;
                               if (event.dom->type == "pointercancel")
                                   ++(event.pointer_type == "touch" ? cancels : mouse_cancels);
                               if (event.dom->type == "click")
                                   ++clicks;
                               if (event.dom->type == "wheel") {
                                   zoom += event.delta_y;
                                   event.prevent_default();
                               }
                           });
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(engine.dom_input->hit_path(80, 120).front() == DomEventTarget::canvas());
        const auto touch = [&](SDL_EventType type, SDL_FingerID id, float x) {
            auto batch = pal::prepare_dom_platform_input(engine, finger_event(type, 3, id, x, .5f));
            dispatch_dom_batch(engine, batch);
            pal::dispatch_touch_defaults(engine, *batch);
            return batch->default_prevented;
        };
        touch(SDL_EVENT_FINGER_DOWN, 1, .25f);
        touch(SDL_EVENT_FINGER_UP, 1, .25f);
        assert(downs == 1 && clicks == 1);
        touch(SDL_EVENT_FINGER_DOWN, 1, .25f);
        touch(SDL_EVENT_FINGER_DOWN, 2, .75f);
        assert(downs == 2 && cancels == 1);
        assert(touch(SDL_EVENT_FINGER_MOTION, 2, 1.f));
        assert(zoom < 0 && moves == 0);
        assert(touch(SDL_EVENT_FINGER_MOTION, 2, .75f));
        assert(std::abs(zoom) < .001);
        touch(SDL_EVENT_FINGER_DOWN, 3, .5f);
        touch(SDL_EVENT_FINGER_UP, 3, .5f);
        assert(downs == 2 && cancels == 1);
        touch(SDL_EVENT_FINGER_UP, 2, .75f);
        touch(SDL_EVENT_FINGER_UP, 1, .25f);
        assert(clicks == 1 && engine.dom_input->touches.empty());
        assert(native_downs == 2 && native_clicks == 1 && native_cancels == 1);
        touch(SDL_EVENT_FINGER_DOWN, 1, .25f);
        touch(SDL_EVENT_FINGER_DOWN, 2, .75f);
        SDL_Event blur{};
        blur.type = SDL_EVENT_WINDOW_FOCUS_LOST;
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, blur));
        // Focus loss also cancels the mouse, which the first tap moved over the canvas.
        assert(cancels == 2 && mouse_cancels == 1 && engine.dom_input->touches.empty());
        // Canvas touch listeners: a passive one cannot cancel; a drag past the slop fires no
        // click, in the DOM or through the engine's click hook.
        std::string touches;
        on_dom_touch(
            engine, DomEventTarget::canvas(), "touchstart", 2,
            [&](const PlatformTouchEvent& event) {
                assert(event.dom->target == DomEventTarget::canvas());
                assert(event.touches.size() == 1 && event.changed_touches.size() == 1);
                assert(event.changed_touches[0].client_x == 80 &&
                       event.changed_touches[0].client_y == 120);
                event.prevent_default();
                touches += event.default_prevented ? "S!" : "S";
            },
            false, false, true);
        on_dom_touch(engine, DomEventTarget::canvas(), "touchend", 2,
                     [&](const PlatformTouchEvent& event) {
                         assert(event.touches.empty() && event.changed_touches.size() == 1);
                         touches += 'E';
                     });
        touch(SDL_EVENT_FINGER_DOWN, 1, .25f);
        touch(SDL_EVENT_FINGER_UP, 1, .25f);
        assert(touches == "SE" && downs == 4 && clicks == 2 && native_clicks == 2);
        touch(SDL_EVENT_FINGER_DOWN, 1, .25f);
        touch(SDL_EVENT_FINGER_MOTION, 1, .5f);
        touch(SDL_EVENT_FINGER_UP, 1, .5f);
        assert(touches == "SESE" && downs == 5 && clicks == 2 && native_clicks == 2);
        engine.dom_input->canvas_background = false;
        assert(engine.dom_input->hit_path(80, 120).front() != DomEventTarget::canvas());
        int resized = 0;
        on_dom_pointer(engine, DomEventTarget::window(), "resize", 1,
                       [&](const PlatformMouseEvent&) {
                           ++resized;
                           assert(engine.options.width == 640 && engine.options.height == 480);
                       });
        engine.options.width = 1;
        engine.options.height = 1;
        SDL_Event resize{};
        resize.type = SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED;
        resize.window.windowID = SDL_GetWindowID(window);
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, resize));
        assert(resized == 1);
        engine.options.width = 1;
        assert(pal::sync_engine_canvas_size(window, engine));
        SDL_FlushEvents(SDL_EVENT_FIRST, SDL_EVENT_LAST);
        bool running = true;
        pal::poll_platform_events(engine, running, false);
        assert(resized == 2 && !engine.dom_input->pending_resize);
        // Canvas focus owns keyboard routing even with retained UI installed.
        int canvas_keys = 0, control_keys = 0;
        on_dom_keyboard(engine, DomEventTarget::canvas(), "keydown", 42,
                        [&](const PlatformKeyboardEvent& event) {
                            assert(event.code == "KeyW");
                            ++canvas_keys;
                            event.prevent_default();
                        });
        const auto control = ui_create_element(engine, "button");
        ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Body), control);
        on_dom_keyboard(engine, DomEventTarget::node(control), "keydown", 42,
                        [&](const PlatformKeyboardEvent&) { ++control_keys; });
        pal::update_ui_rml_runtime(runtime, 640, 480);
        SDL_Event key{};
        key.type = SDL_EVENT_KEY_DOWN;
        key.key.scancode = SDL_SCANCODE_W;
        focus_canvas(engine);
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, key));
        assert(canvas_keys == 1 && control_keys == 0);
        ui_focus(engine, control, true);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, key));
        assert(canvas_keys == 1 && control_keys == 1);
        focus_canvas(engine);
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, key));
        assert(canvas_keys == 2 && control_keys == 1);
        // The pinned camera controls read a key its listeners canceled; the retained UI does not.
        int scene_presses = 0, scene_releases = 0, ui_keys = 0;
        const auto deliver_canceled_key = [&] {
            for (const auto type : {SDL_EVENT_KEY_DOWN, SDL_EVENT_KEY_UP}) {
                key.type = type;
                key.key.which = ~0u;
                assert(SDL_PushEvent(&key));
            }
            pal::poll_platform_events(
                engine, running, false,
                [&](SDL_Event& event) {
                    ui_keys += event.type == SDL_EVENT_KEY_DOWN || event.type == SDL_EVENT_KEY_UP;
                    return true;
                },
                [&](const SDL_Event& event) {
                    scene_presses += event.type == SDL_EVENT_KEY_DOWN;
                    scene_releases += event.type == SDL_EVENT_KEY_UP;
                });
        };
        on_dom_keyboard(engine, DomEventTarget::document(), "keydown", 43,
                        [](const PlatformKeyboardEvent& event) { event.prevent_default(); });
        on_dom_keyboard(engine, DomEventTarget::document(), "keyup", 43,
                        [](const PlatformKeyboardEvent& event) { event.prevent_default(); });
        deliver_canceled_key();
        assert(scene_presses == 1 && scene_releases == 1 && ui_keys == 0);
        // A focused control has the press; the release still ends what the scene holds.
        ui_focus(engine, control, true);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        deliver_canceled_key();
        assert(scene_presses == 1 && scene_releases == 2 && ui_keys == 0);
    }
    {
        Engine engine;
        int downs = 0, cancels = 0;
        on_dom_pointer(engine, DomEventTarget::canvas(), "pointerdown", 1,
                       [&](const PlatformMouseEvent&) { ++downs; });
        on_dom_pointer(engine, DomEventTarget::canvas(), "pointercancel", 1,
                       [&](const PlatformMouseEvent&) { ++cancels; });
        for (const SDL_FingerID id : {1, 2}) {
            SDL_Event event =
                finger_event(SDL_EVENT_FINGER_DOWN, 3, id, static_cast<float>(id) / 3, 0);
            dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, event));
        }
        assert(downs == 2 &&
               cancels == 0); // Raw canvas multi-touch remains available without wheel adaptation.
    }
    element_from_point(window);
    event_handlers(window);
}

int main() try {
    assert(SDL_Init(SDL_INIT_VIDEO));
    fixture_window = SDL_CreateWindow("DOM input fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(fixture_window);
    assert(generated_main() == 0);
    SDL_DestroyWindow(fixture_window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
