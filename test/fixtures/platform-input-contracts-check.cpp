#define BBLITE_NODE_GEOMETRY_VARIANTS 0
#define SDL_STATIC_LIB
#include "pal_sdl.cpp"
namespace bbl::pal {
void apply_canvas_cursor(Engine&);
}
#include "pal_platform_events.hpp"
#include "pal_frame_conductor.hpp"
#include "finger-events.hpp"
#include <cassert>

// Observe OS pointer-lock requests without taking the user's pointer.
bool relative_mouse = false, cursor_visible = true;
extern "C" bool SDLCALL SDL_SetWindowRelativeMouseMode(SDL_Window*, bool enabled) {
    relative_mouse = enabled;
    return true;
}
extern "C" bool SDLCALL SDL_GetWindowRelativeMouseMode(SDL_Window*) { return relative_mouse; }
extern "C" bool SDLCALL SDL_HideCursor() {
    cursor_visible = false;
    return true;
}
extern "C" bool SDLCALL SDL_ShowCursor() {
    cursor_visible = true;
    return true;
}

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) { assert(false); }
#if BBLITE_HAS_UI
bool ui_ignores_activation_key(Engine&, const PlatformMouseEvent&, UiActivationKey) {
    return false;
}
UiActivation::UiActivation(Engine& engine, const PlatformMouseEvent&) : engine_(engine) {}
void UiActivation::finish(bool) {
    static_cast<void>(engine_);
    assert(kind_ == UiActivationKind::Inert && !was_checked_ && !trusted_);
}
#endif
} // namespace bbl
namespace bbl::pal {
FrameOptions read_frame_options() {
    assert(false);
    return {};
}
std::string replay_source;
std::vector<std::string> calls;
bool consume_ui = false;
int cursor_updates = 0;
std::string environment_variable(const char* name) {
    return std::string_view(name) == "BBLITE_INPUT_REPLAY" ? replay_source : "";
}
double monotonic_milliseconds() { return 0; }
void apply_canvas_cursor(Engine&) { ++cursor_updates; }
bool handle_ui_rml_event(int&, SDL_Event&) {
    calls.push_back("ui");
    return !consume_ui;
}
void dispatch_camera_controls(Engine&, const SDL_Event&) { calls.push_back("camera"); }
struct InputState {
    SDL_Window* window;
    std::uint64_t material_upload_frame = 0;
    bool surface = true;
    unsigned surface_width = 640, surface_height = 480;
    struct {
        SDL_Window* window;
    } gpu{window};
};
bool resize_dawn_surface(InputState&, const EngineOptions&) { return false; }
bool resize_dawn_presentation(InputState&, const Engine&, const OffscreenRun* offscreen) {
    assert(!offscreen);
    return false;
}
void recreate_dawn_scene_targets(InputState&, Scene&, unsigned, unsigned) { assert(false); }
void build_graph(InputState&, Engine&, unsigned, unsigned) { assert(false); }
bool request_renderer_restart_if_scene_set_changed(Engine&,
                                                   const std::vector<std::shared_ptr<Scene>>&) {
    return false;
}
struct InputDriver {
    Engine engine;
    PlatformInputReplay input_replay;
    bool running = true;
    long frame = 0;
    struct {
        bool test_pass = false;
    } frame_options;
    SDL_Window* window;
    InputState state;
    int ui = 0;
    int* ui_runtime = &ui;
    struct {
        InputState& state;
        int* ui_runtime;
    } resources{state, &ui};
    unsigned width = 640, height = 480;
    // A window run: no application realm presentation endpoint is bound.
    OffscreenRun* offscreen = nullptr;
    struct {
        bool ready(OffscreenRun*, const InputState& surface) const { return surface.surface; }
        // Without an endpoint every frame is ready to draw.
        template <typename Target> bool lease(OffscreenRun*, Target&) const { return true; }
    } presentation;
    Scene scene;
    std::vector<std::shared_ptr<Scene>> active_registered_scenes;
    explicit InputDriver(SDL_Window* target) : window(target), state{target} {
        sync_engine_canvas_size(window, engine);
    }
    void recreate_msaa_target() { assert(false); }
    InputDriver& fixture() { return *this; }
#include "renderer-run.hpp"
};
struct SceneInputDriver {
    InputDriver data_;
    struct Frame {
        // Keep construction explicit while optional inspects this nested type.
        Frame() {}
        double start = 0;
        bool yield_when_skipped = false;
    };
    std::optional<Frame> frame_;
    explicit SceneInputDriver(SDL_Window* target) : data_(target) {}
    InputDriver& fixture() { return data_; }
};
#include "drivers.hpp"
} // namespace bbl::pal

namespace {
using namespace bbl;
using namespace bbl::pal;
SDL_Window* window;
void queue_key(SDL_Scancode code, bool down, bool replayed = false) {
    SDL_Event event{};
    event.type = down ? SDL_EVENT_KEY_DOWN : SDL_EVENT_KEY_UP;
    event.key.windowID = SDL_GetWindowID(window);
    event.key.scancode = code;
    event.key.which = replayed ? ~0u : 0;
    event.key.mod = SDL_KMOD_CTRL;
    event.key.repeat = true;
    assert(SDL_PushEvent(&event));
}
void queue_pointer(Uint32 type, float x = 20, Uint8 button = SDL_BUTTON_LEFT) {
    SDL_Event event{};
    event.type = type;
    if (type == SDL_EVENT_MOUSE_MOTION) {
        event.motion.windowID = SDL_GetWindowID(window);
        event.motion.x = x;
        event.motion.y = 30;
        event.motion.xrel = 4;
        event.motion.yrel = -5;
        event.motion.state = 0; // The ordered button stream is authoritative.
    } else {
        event.button.windowID = SDL_GetWindowID(window);
        event.button.button = button;
        event.button.down = type == SDL_EVENT_MOUSE_BUTTON_DOWN;
        event.button.clicks = 1;
        event.button.x = x;
        event.button.y = 30;
    }
    assert(SDL_PushEvent(&event));
}
template <typename Driver> void exercise(int index) {
    replay_source.clear();
    Driver driver(window);
    auto& state = driver.fixture();
    auto& engine = state.engine;
    SDL_FlushEvents(SDL_EVENT_FIRST, SDL_EVENT_LAST);
    tracked_mouse_buttons() = 0;
    calls.clear();
    cursor_updates = 0;
    consume_ui = false;
    const bool scene = index < 2;
    const bool ui = BBLITE_HAS_UI && index < 4;
    bool prevent_key = false;
    std::vector<std::string> keys;
    std::vector<double> moves, wheels;
    int downs = 0, clicks = 0, resizes = 0;
    engine.key_down_callbacks.add(1, [&](const PlatformKeyboardEvent& event) {
        calls.push_back("key");
        keys.push_back(event.code + ":" + event.key);
        if (event.code != "Escape")
            assert(event.ctrl_key && event.repeat);
        if (prevent_key)
            event.prevent_default();
    });
    engine.key_up_callbacks.add(1, [&](const PlatformKeyboardEvent&) { calls.push_back("up"); });
    engine.mouse_move_callbacks.add(1, [&](const PlatformMouseEvent& event) {
        moves.push_back(event.buttons);
        assert(event.client_x == 20 && event.client_y == 30);
        assert(event.movement_x == 4 && event.movement_y == -5);
    });
    engine.mouse_wheel_callbacks.add(
        1, [&](const PlatformMouseEvent& event) { wheels.push_back(event.delta_y); });
    engine.pointer_down_callbacks.add(1, [&] { ++downs; });
    engine.canvas_click_callbacks.add(1, [&] { ++clicks; });
    engine.window_resize_callbacks.add(1, [&] { ++resizes; });
    queue_key(SDL_SCANCODE_SPACE, true);
    queue_key(SDL_SCANCODE_F3, false);
    assert(driver.prepare() == FramePreparation::ready);
    std::vector<std::string> expected{"key"};
    if (ui)
        expected.push_back("ui");
    if (scene)
        expected.push_back("camera");
    expected.push_back("up");
    if (ui)
        expected.push_back("ui");
    if (scene)
        expected.push_back("camera");
    assert(calls == expected && keys == std::vector<std::string>{"Space: "});
    assert(cursor_updates == 0);
    calls.clear();
    prevent_key = true;
    queue_key(SDL_SCANCODE_F3, true);
    assert(driver.prepare() == FramePreparation::ready);
    // The retained UI alone loses a canceled key.
    assert(calls ==
           (scene ? std::vector<std::string>{"key", "camera"} : std::vector<std::string>{"key"}));
    assert(keys.back() == "F3:F3");
    prevent_key = false;
    calls.clear();
    state.frame_options.test_pass = true;
    queue_key(SDL_SCANCODE_SPACE, true);
    queue_key(SDL_SCANCODE_F3, true, true);
    assert(driver.prepare() == FramePreparation::ready);
    assert(keys.size() == 3 && keys.back() == "F3:F3");
    state.frame_options.test_pass = false;
    calls.clear();
    consume_ui = true;
    queue_pointer(SDL_EVENT_MOUSE_MOTION);
    assert(driver.prepare() == FramePreparation::ready);
    assert(moves.size() == (ui ? 0u : 1u));
    if (ui) {
        assert(calls == std::vector<std::string>{"ui"});
        assert(cursor_updates == 0);
    }
    consume_ui = false;
    moves.clear();
    calls.clear();
    cursor_updates = 0;
    queue_pointer(SDL_EVENT_MOUSE_BUTTON_DOWN);
    queue_pointer(SDL_EVENT_MOUSE_MOTION);
    queue_pointer(SDL_EVENT_MOUSE_BUTTON_UP);
    queue_pointer(SDL_EVENT_MOUSE_BUTTON_DOWN, -1);
    queue_pointer(SDL_EVENT_MOUSE_BUTTON_UP, -1);
    queue_pointer(SDL_EVENT_MOUSE_BUTTON_DOWN, 20, SDL_BUTTON_RIGHT);
    queue_pointer(SDL_EVENT_MOUSE_MOTION);
    queue_pointer(SDL_EVENT_MOUSE_BUTTON_UP, 20, SDL_BUTTON_RIGHT);
    assert(driver.prepare() == FramePreparation::ready);
    assert((moves == std::vector<double>{1, 2}));
    assert(downs == 2 && clicks == 1 && cursor_updates == 8);
    SDL_Event wheel{};
    wheel.type = SDL_EVENT_MOUSE_WHEEL;
    wheel.wheel.windowID = SDL_GetWindowID(window);
    wheel.wheel.y = 1;
    wheel.wheel.mouse_x = 20;
    wheel.wheel.mouse_y = 30;
    assert(SDL_PushEvent(&wheel));
    wheel.wheel.direction = SDL_MOUSEWHEEL_FLIPPED;
    assert(SDL_PushEvent(&wheel));
    assert(driver.prepare() == FramePreparation::ready);
    assert((wheels == std::vector<double>{-100, 100}));
    // Each driver queues its tape entry after draining live packets: the next drain delivers it.
    replay_source = "UiWheelUp,UiWheelDown";
    state.input_replay = PlatformInputReplay{};
    state.frame_options.test_pass = true;
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    assert(wheels.size() == 2);
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    assert((wheels == std::vector<double>{-100, 100, -100}));
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    assert((wheels == std::vector<double>{-100, 100, -100, 100}));
    state.frame_options.test_pass = false;
    // Replayed mouse packets survive touch-emulation filtering on every driver.
    // Mouse activation carries a click count; pointer and boundary events do not.
    std::vector<std::pair<std::string, double>> replay_details;
    for (const auto* type : {"pointerdown", "mousedown", "pointerup", "mouseup", "click"})
        on_dom_pointer(engine, DomEventTarget::canvas(), type, 89,
                       [&, type](const PlatformMouseEvent& event) {
                           replay_details.emplace_back(type, event.detail);
                       });
    replay_source = "UiClick@20:30";
    state.input_replay = PlatformInputReplay{};
    engine.input_replay_next_frame = 0;
    engine.input_replay_pointer_x = 16;
    engine.input_replay_pointer_y = 35;
    state.frame_options.test_pass = true;
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    assert(downs == 3 && clicks == 2);
    assert((
        replay_details ==
        std::vector<std::pair<std::string, double>>{
            {"pointerdown", 0}, {"mousedown", 1}, {"pointerup", 0}, {"mouseup", 1}, {"click", 1}}));
    state.frame_options.test_pass = false;
    replay_source.clear();
    state.input_replay = PlatformInputReplay{};
    engine.options.width = 1;
    engine.options.height = 1;
    engine.canvas_client_width = 1;
    engine.canvas_client_height = 1;
    SDL_Event resize{};
    resize.type = SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED;
    resize.window.windowID = SDL_GetWindowID(window);
    assert(SDL_PushEvent(&resize));
    assert(driver.prepare() == FramePreparation::ready);
    assert(engine.options.width == 640 && engine.options.height == 480 && resizes == 1);
    // Canvas script hooks run before a retained UI default consumes the packet.
    consume_ui = true;
    for (const Uint32 type : {SDL_EVENT_FINGER_DOWN, SDL_EVENT_FINGER_UP}) {
        auto touch = finger_event(type, 3, 9, .25f, .5f, SDL_GetWindowID(window));
        assert(SDL_PushEvent(&touch));
    }
    assert(driver.prepare() == FramePreparation::ready);
    assert(downs == 4 && clicks == 3);
    consume_ui = false;
    int lock_changes = 0;
    engine.pointer_lock_change_callbacks.add(1, [&] { ++lock_changes; });
    const auto lock = [&] {
        engine.pointer_lock_requested = true;
        sync_pointer_lock(window, engine);
        assert(engine.pointer_locked && relative_mouse && !cursor_visible);
        assert(std::string(SDL_GetHint(SDL_HINT_MOUSE_RELATIVE_SYSTEM_SCALE)) == "1");
    };
    lock();
    queue_key(SDL_SCANCODE_ESCAPE, true);
    assert(driver.prepare() == FramePreparation::ready);
    assert(!engine.pointer_locked && !engine.pointer_lock_requested && !relative_mouse &&
           cursor_visible);
    lock();
    // A replayed key code takes a pressed key's path through a deterministic pass: the engine's
    // callbacks, retained UI and the camera controls.
    replay_source = "Escape,+MouseRight,MouseMoveRight,-MouseRight";
    state.input_replay = PlatformInputReplay{};
    engine.input_replay_next_frame = 0;
    state.frame_options.test_pass = true;
    calls.clear();
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    assert(engine.pointer_locked && calls.empty());
    ++state.frame;
    assert(driver.prepare() == FramePreparation::ready);
    assert(calls == expected && keys.back() == "Escape:Escape");
    assert(!engine.pointer_locked && !engine.pointer_lock_requested && !relative_mouse &&
           cursor_visible);
    assert(lock_changes == 4);
    // A plain button presses at the canvas center without a motion packet; the relative motion
    // reports the button the tape holds.
    std::vector<std::string> pointers;
    engine.mouse_down_callbacks.add(2, [&](const PlatformMouseEvent& event) {
        assert(std::abs(event.client_x - engine.canvas_client_width / 2) < 0.001 &&
               std::abs(event.client_y - engine.canvas_client_height / 2) < 0.001);
        assert(event.detail == 1);
        pointers.push_back("down " + std::to_string(static_cast<int>(event.button)));
    });
    engine.mouse_up_callbacks.add(2, [&](const PlatformMouseEvent& event) {
        assert(event.detail == 1);
        pointers.push_back("up " + std::to_string(static_cast<int>(event.button)));
    });
    engine.mouse_move_callbacks.remove(1);
    engine.mouse_move_callbacks.add(2, [&](const PlatformMouseEvent& event) {
        assert(event.buttons == 2 && event.movement_x == 100 && event.movement_y == 0);
        pointers.emplace_back("move");
    });
    for (int entry = 0; entry < 3; ++entry) {
        ++state.frame;
        assert(driver.prepare() == FramePreparation::ready);
    }
    assert((pointers == std::vector<std::string>{"down 2", "move", "up 2"}));
    engine.mouse_down_callbacks.remove(2);
    engine.mouse_up_callbacks.remove(2);
    engine.mouse_move_callbacks.remove(2);
    state.frame_options.test_pass = false;
    replay_source.clear();
    state.input_replay = PlatformInputReplay{};
    // Quake requests lock on right-down and releases on right-up, while
    // suppressing contextmenu. Neither UI consumption nor preventDefault
    // may swallow these explicit listener requests.
    on_dom_pointer(engine, DomEventTarget::canvas(), "pointerdown", 90,
                   [&](const PlatformMouseEvent& event) {
                       if (event.button == 2)
                           engine.pointer_lock_requested = true;
                   });
    on_dom_pointer(engine, DomEventTarget::canvas(), "pointerup", 90,
                   [&](const PlatformMouseEvent& event) {
                       if (event.button == 2)
                           engine.pointer_lock_requested = false;
                   });
    int locked_moves = 0;
    on_dom_pointer(
        engine, DomEventTarget::canvas(), "pointermove", 90, [&](const PlatformMouseEvent& event) {
            assert(event.buttons == 2 && event.movement_x == 4 && event.movement_y == -5);
            ++locked_moves;
            // Quake releases capture when a move reports that RMB is no longer held.
            if (event.buttons == 0)
                engine.pointer_lock_requested = false;
        });
    on_dom_pointer(engine, DomEventTarget::canvas(), "contextmenu", 90,
                   [](const PlatformMouseEvent& event) {
                       assert(event.detail == 0);
                       event.prevent_default();
                   });
    consume_ui = true;
    for (const auto type : {SDL_EVENT_MOUSE_BUTTON_DOWN, SDL_EVENT_MOUSE_BUTTON_UP}) {
        queue_pointer(type, 20, SDL_BUTTON_RIGHT);
        assert(driver.prepare() == FramePreparation::ready);
        assert(engine.pointer_locked == (type == SDL_EVENT_MOUSE_BUTTON_DOWN) &&
               relative_mouse == engine.pointer_locked);
        if (type == SDL_EVENT_MOUSE_BUTTON_DOWN) {
            queue_pointer(SDL_EVENT_MOUSE_MOTION);
            assert(driver.prepare() == FramePreparation::ready);
            assert(engine.pointer_locked && relative_mouse && !cursor_visible);
        }
    }
    assert(lock_changes == 6 && locked_moves == 1);
    consume_ui = false;
    // Event-only file drops run through every driver without linking file IO.
    int drops = 0;
    on_dom_drag(engine, DomEventTarget::canvas(), "dragover", 91,
                [](const PlatformDragEvent& event) { event.prevent_default(); });
    on_dom_drag(engine, DomEventTarget::canvas(), "drop", 92, [&](const PlatformDragEvent& event) {
        assert(event.files && event.files->count == 1);
        assert(event.files->bytes.empty());
        ++drops;
    });
    for (const auto type : {SDL_EVENT_DROP_BEGIN, SDL_EVENT_DROP_FILE, SDL_EVENT_DROP_COMPLETE}) {
        SDL_Event drop{};
        drop.type = type;
        drop.drop.windowID = SDL_GetWindowID(window);
        drop.drop.x = 20;
        drop.drop.y = 30;
        drop.drop.data = type == SDL_EVENT_DROP_FILE ? "unread-file.txt" : nullptr;
        assert(SDL_PushEvent(&drop));
        assert(driver.prepare() == FramePreparation::ready);
    }
    assert(drops == 1);
    for (const Uint32 type : {SDL_EVENT_WINDOW_CLOSE_REQUESTED, SDL_EVENT_QUIT}) {
        state.running = true;
        SDL_Event close{};
        close.type = type;
        assert(SDL_PushEvent(&close));
        assert(driver.prepare() == FramePreparation::ready && !state.running);
    }
}
void queue_text(Uint32 type, const char* text) {
    SDL_Event event{};
    event.type = type;
    if (type == SDL_EVENT_TEXT_EDITING) {
        event.edit.windowID = SDL_GetWindowID(window);
        event.edit.text = text;
    } else {
        event.text.windowID = SDL_GetWindowID(window);
        event.text.text = text;
    }
    assert(SDL_PushEvent(&event));
}
// Keys inside an input method composition report isComposing: the keydown opening it precedes
// its first edit, and a commit, focus loss or stopped text input closes it.
template <typename Driver> void compose() {
    replay_source.clear();
    Driver driver(window);
    auto& engine = driver.fixture().engine;
    SDL_FlushEvents(SDL_EVENT_FIRST, SDL_EVENT_LAST);
    consume_ui = false;
    std::vector<bool> composing;
    const auto record = [&](const PlatformKeyboardEvent& event) {
        composing.push_back(event.is_composing);
    };
    engine.key_down_callbacks.add(2, record);
    engine.key_up_callbacks.add(2, record);
    assert(SDL_StartTextInput(window));
    queue_key(SDL_SCANCODE_K, true);
    queue_text(SDL_EVENT_TEXT_EDITING, "k");
    queue_key(SDL_SCANCODE_K, false);
    queue_key(SDL_SCANCODE_A, true);
    queue_text(SDL_EVENT_TEXT_EDITING, "ka");
    queue_key(SDL_SCANCODE_RETURN, true);
    queue_text(SDL_EVENT_TEXT_INPUT, "ka");
    queue_key(SDL_SCANCODE_RETURN, false);
    queue_text(SDL_EVENT_TEXT_EDITING, "x");
    SDL_Event blur{};
    blur.type = SDL_EVENT_WINDOW_FOCUS_LOST;
    blur.window.windowID = SDL_GetWindowID(window);
    assert(SDL_PushEvent(&blur));
    queue_key(SDL_SCANCODE_B, true);
    assert(driver.prepare() == FramePreparation::ready);
    assert((composing == std::vector<bool>{false, true, true, true, false, false}));
    composing.clear();
    queue_text(SDL_EVENT_TEXT_EDITING, "y");
    queue_key(SDL_SCANCODE_C, true);
    assert(SDL_StopTextInput(window));
    assert(driver.prepare() == FramePreparation::ready);
    assert((composing == std::vector<bool>{false}));
}
} // namespace
int main() {
    SDL_SetAssertionHandler(
        [](const SDL_AssertData* data, void*) {
            std::cerr << "SDL assertion: " << data->condition << '\n';
            return SDL_ASSERTION_ABORT;
        },
        nullptr);
    assert(SDL_Init(SDL_INIT_VIDEO));
    window = SDL_CreateWindow("Input fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
#include "exercise.hpp"
    compose<Driver0>();
    compose<Driver2>();
    SDL_DestroyWindow(window);
    SDL_Quit();
}
