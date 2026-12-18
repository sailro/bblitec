import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    cppFunction,
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

test("every native driver routes DOM input, replay, UI consumption and window events", (t) => {
    const tools = optionalNativeFixtureTools();
    if (!tools) {
        t.skip("Native compiler and SDL are required.");
        return;
    }
    const output = resolve("artifacts/platform-input-contracts");
    mkdirSync(output, { recursive: true });
    const drivers = [
        "sdl_gpu",
        "dawn",
        "sdl_gpu_sprite",
        "dawn_sprite",
        "sdl_gpu_effect",
        "dawn_effect",
        "sdl_gpu_frame_graph",
        "dawn_frame_graph",
    ];
    // The standalone hosts share RendererRun's prepare phase and supply
    // only their window, event and surface hooks.
    const session = readFileSync("native/src/pal_frame_session.hpp", "utf8");
    writeFileSync(
        join(output, "renderer-run.hpp"),
        ["void poll_events()", "FramePreparation prepare_surface()"]
            .map((signature) => cppFunction(session, signature))
            .join("\n"),
    );
    const hooks = [
        "SDL_Window* sdl_window() const",
        "void poll_events()",
        "FramePreparation prepare_surface()",
    ];
    const sceneLoop = readFileSync("native/src/pal_gpu_scene_loop.hpp", "utf8");
    const prepareEventsHelper = cppFunction(
        sceneLoop,
        "template <class Offscreen, class ActiveCamera,",
    );
    writeFileSync(
        join(output, "drivers.hpp"),
        [
            prepareEventsHelper,
            ...drivers.map((name, index) => {
                const source = readFileSync(
                    `native/src/pal_${name}.cpp`,
                    "utf8",
                );
                if (index < 2)
                    return (
                        `struct Driver${index} : SceneInputDriver { using SceneInputDriver::SceneInputDriver;\n` +
                        cppFunction(source, "Frame& current_frame()") +
                        "\n" +
                        cppFunction(source, "FramePreparation prepare(") +
                        "\n};"
                    );
                return (
                    `struct Driver${index} : InputDriver { using InputDriver::InputDriver; using RendererRun = InputDriver;\n` +
                    `Driver${index}& derived() { return *this; }\n` +
                    hooks
                        .filter((hook) => source.includes(hook))
                        .map((hook) => cppFunction(source, hook))
                        .join("\n") +
                    "\n" +
                    cppFunction(session, "FramePreparation prepare(") +
                    "\n};"
                );
            }),
        ].join("\n"),
    );
    writeFileSync(
        join(output, "exercise.hpp"),
        drivers
            .map((_, index) => `exercise<Driver${index}>(${index});`)
            .join("\n"),
    );
    for (const ui of [0, 1]) {
        const executable = join(output, `check-${ui}.exe`);
        runNativeFixtureCompiler(tools, [
            "/O2",
            `/DBBLITE_HAS_UI=${ui}`,
            `/Fo:${output}/`,
            `/Fe:${executable}`,
            "/I",
            "native/src",
            "/I",
            output,
            "test/fixtures/platform-input-contracts-check.cpp",
            join(nativeFixtureVcpkgRoot, "lib/SDL3.lib"),
        ]);
        assert.equal(
            execFileSync(executable, {
                encoding: "utf8",
                env: {
                    ...tools.environment,
                    PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools.environment.PATH ?? ""}`,
                },
            }),
            "",
        );
    }
});

test("PlatformInputReplay parses tape entries once into a variant and dispatches all kinds", (t) => {
    const tools = optionalNativeFixtureTools();
    if (!tools) {
        t.skip("Native compiler and SDL are required.");
        return;
    }
    const output = resolve("artifacts/platform-input-contracts");
    mkdirSync(output, { recursive: true });
    const source = join(output, "replay-variant-check.cpp");
    writeFileSync(
        source,
        `#define BBLITE_NODE_GEOMETRY_VARIANTS 0
#define SDL_STATIC_LIB
#include "pal_sdl.cpp"
namespace bbl::pal {
void apply_canvas_cursor(Engine&);
}
#include "pal_platform_events.hpp"
#include <cassert>

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) { assert(false); }
} // namespace bbl
namespace bbl::pal {
FrameOptions read_frame_options() {
    assert(false);
    return {};
}
std::string replay_source;
std::string environment_variable(const char* name) {
    return std::string_view(name) == "BBLITE_INPUT_REPLAY" ? replay_source : "";
}
double monotonic_milliseconds() { return 0; }
void apply_canvas_cursor(Engine&) {}
} // namespace bbl::pal

namespace {
using namespace bbl;
using namespace bbl::pal;

void expect_parse_error(const std::string& tape, const std::string& expected) {
    replay_source = tape;
    try {
        PlatformInputReplay replay;
        (void)replay;
        assert(false);
    } catch (const std::runtime_error& error) {
        assert(std::string(error.what()) == expected);
    }
}

void expect_dispatch_error(PlatformInputReplay& replay, long frame, SDL_Window* window,
                           Engine& engine, const std::string& expected) {
    try {
        replay.dispatch(frame, window, engine);
        assert(false);
    } catch (const std::runtime_error& error) {
        assert(std::string(error.what()) == expected);
    }
}

std::vector<SDL_Event> drain_events() {
    std::vector<SDL_Event> events;
    SDL_Event event{};
    while (SDL_PollEvent(&event))
        events.push_back(event);
    return events;
}
} // namespace

int main() {
    // Parsing UiKey@ via SDL_GetScancodeFromName is safe before SDL_Init.
    replay_source = "UiKey@B,KeyA";
    PlatformInputReplay pre_init_replay;

    // Invalid entries fail at parse time, before any dispatch.
    expect_parse_error("NotARealKey", "Unknown input replay entry: NotARealKey");
    expect_parse_error("UiText@6", "Text input replay requires pairs of hexadecimal digits.");
    expect_parse_error("UiText@00", "Text input replay contains invalid UTF-8 byte encoding.");
    expect_parse_error("UiText@zz", "Text input replay contains invalid UTF-8 byte encoding.");
    expect_parse_error("UiClick@10", "A coordinate input replay action requires @x:y.");
    expect_parse_error("UiWheelUp@10", "A coordinate input replay action requires @x:y.");
    expect_parse_error("WindowResize@10:abc",
                       "A coordinate input replay action requires integer x:y values.");

    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("Replay variant fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);

    Engine engine;
    sync_engine_canvas_size(window, engine);
    SDL_FlushEvents(SDL_EVENT_FIRST, SDL_EVENT_LAST);

    // Dispatch entries parsed prior to SDL_Init.
    pre_init_replay.dispatch(0, window, engine);
    pre_init_replay.dispatch(1, window, engine);
    {
        const auto events = drain_events();
        assert(events.size() == 4);
        assert(events[0].type == SDL_EVENT_KEY_DOWN && events[0].key.scancode == SDL_SCANCODE_B &&
               events[0].key.key == SDLK_B);
        assert(events[1].type == SDL_EVENT_KEY_UP && events[1].key.scancode == SDL_SCANCODE_B);
        assert(events[2].type == SDL_EVENT_KEY_DOWN && events[2].key.scancode == SDL_SCANCODE_A &&
               events[2].key.key == SDLK_A);
        assert(events[3].type == SDL_EVENT_KEY_UP && events[3].key.scancode == SDL_SCANCODE_A);
    }

    // Multiple UiText@ entries keep distinct, stable text buffers across queued events.
    replay_source = "UiText@6869,UiText@627965";
    PlatformInputReplay text_replay;
    replay_source = "NotARealKey"; // Mutating the source after construction has no effect.
    engine.input_replay_next_frame = 0;
    text_replay.dispatch(0, window, engine);
    text_replay.dispatch(1, window, engine);
    {
        const auto events = drain_events();
        assert(events.size() == 2);
        assert(events[0].type == SDL_EVENT_TEXT_INPUT && is_replayed_ui_event(events[0]) &&
               std::string(events[0].text.text) == "hi");
        assert(events[1].type == SDL_EVENT_TEXT_INPUT && is_replayed_ui_event(events[1]) &&
               std::string(events[1].text.text) == "bye");
    }

    // Document entries parse without a forwarding hook and check for it at dispatch.
    replay_source = "Dataset@k=v,GlobalCall@fn,DeviceLoss";
    PlatformInputReplay document_replay;
    engine.input_replay_next_frame = 0;
    expect_dispatch_error(document_replay, 0, window, engine,
                          "The input replay entry Dataset@k=v needs a Window realm's document.");
    std::vector<std::string> forwarded;
    document_replay.forward_document_entries(
        [&](const std::string& code) { forwarded.push_back(code); });
    document_replay.dispatch(1, window, engine);
    document_replay.dispatch(2, window, engine);
    assert((forwarded == std::vector<std::string>{"GlobalCall@fn", "DeviceLoss"}));

    // Out-of-range resize dimensions fail at dispatch with the resize error.
    replay_source = "WindowResize@0:100";
    PlatformInputReplay bad_resize;
    engine.input_replay_next_frame = 0;
    expect_dispatch_error(bad_resize, 0, window, engine,
                          "Unable to apply deterministic window resize.");

    // Exercise the remaining parsed entry variants end-to-end.
    replay_source =
        "-,UiIdle@1:2,,UiWheelUp,UiWheelDown,WindowResize@320:240,WindowClose,MouseMoveRight,"
        "UiMove@10:20,UiClick@12:24,+UiMouseLeft@1:2,-UiMouseLeft@3:4,+UiMouseRight@5:6,"
        "-UiMouseRight@7:8,MouseLeft,+MouseMiddle,-MouseMiddle,+Space,-Space,Ctrl+KeyZ,"
        "UiKey@Ctrl+A";
    PlatformInputReplay all_replay;
    engine.input_replay_next_frame = 0;
    engine.input_replay_mouse_buttons = 0;
    engine.input_replay_pointer_x = 0;
    engine.input_replay_pointer_y = 0;
    for (long frame = 0; frame < 3; ++frame)
        all_replay.dispatch(frame, window, engine);
    assert(drain_events().empty());

    // Wheel up/down.
    all_replay.dispatch(3, window, engine);
    all_replay.dispatch(4, window, engine);
    {
        const auto events = drain_events();
        assert(events.size() == 2);
        assert(events[0].type == SDL_EVENT_MOUSE_WHEEL && events[0].wheel.y == 1.f);
        assert(events[1].type == SDL_EVENT_MOUSE_WHEEL && events[1].wheel.y == -1.f);
    }

    // A zoom or scroll can target a window point without moving the system cursor.
    replay_source = "UiWheelUp@17:23,UiWheelDown@0:39";
    PlatformInputReplay wheel_replay;
    Engine wheel_engine;
    wheel_replay.dispatch(0, window, wheel_engine);
    wheel_replay.dispatch(1, window, wheel_engine);
    {
        const auto events = drain_events();
        assert(events.size() == 2);
        assert(events[0].type == SDL_EVENT_MOUSE_WHEEL && events[0].wheel.y == 1.f &&
               events[0].wheel.mouse_x == 17.f && events[0].wheel.mouse_y == 23.f);
        assert(events[1].type == SDL_EVENT_MOUSE_WHEEL && events[1].wheel.y == -1.f &&
               events[1].wheel.mouse_x == 0.f && events[1].wheel.mouse_y == 39.f);
    }

    // Stationary button transitions must not append a zero-delta drag sample.
    // An explicit move at the same point is still an input in its own right.
    replay_source = "UiMove@12:20,+UiMouseLeft@12:20,UiMove@14:23,"
                    "-UiMouseLeft@14:23,UiMove@14:23";
    PlatformInputReplay drag;
    Engine drag_engine;
    for (long frame = 0; frame < 5; ++frame)
        drag.dispatch(frame, window, drag_engine);
    {
        const auto events = drain_events();
        assert(events.size() == 5);
        assert(events[0].type == SDL_EVENT_MOUSE_MOTION && events[0].motion.state == 0);
        assert(events[1].type == SDL_EVENT_MOUSE_BUTTON_DOWN);
        assert(events[2].type == SDL_EVENT_MOUSE_MOTION &&
               events[2].motion.state == SDL_BUTTON_LMASK &&
               events[2].motion.xrel == 2 && events[2].motion.yrel == 3);
        assert(events[3].type == SDL_EVENT_MOUSE_BUTTON_UP);
        assert(events[4].type == SDL_EVENT_MOUSE_MOTION && events[4].motion.state == 0 &&
               events[4].motion.xrel == 0 && events[4].motion.yrel == 0);
    }

    // WindowResize@320:240 and WindowClose.
    all_replay.dispatch(5, window, engine);
    int resized_w = 0, resized_h = 0;
    assert(SDL_GetWindowSize(window, &resized_w, &resized_h));
    assert(resized_w == 320 && resized_h == 240);
    SDL_FlushEvents(SDL_EVENT_FIRST, SDL_EVENT_LAST);

    all_replay.dispatch(6, window, engine);
    {
        const auto events = drain_events();
        assert(events.size() == 1 && events[0].type == SDL_EVENT_WINDOW_CLOSE_REQUESTED);
    }

    // MouseMoveRight, UiMove, UiClick, +/-UiMouseLeft, +/-UiMouseRight, MouseLeft, +/-MouseMiddle.
    for (long frame = 7; frame <= 16; ++frame)
        all_replay.dispatch(frame, window, engine);
    {
        const auto events = drain_events();
        assert(events.size() == 17);
        for (const auto& event : events)
            if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN || event.type == SDL_EVENT_MOUSE_BUTTON_UP)
                assert(event.button.clicks == 1);
        assert(events[0].type == SDL_EVENT_MOUSE_MOTION && events[0].motion.xrel == 100.f);
        assert(events[1].type == SDL_EVENT_MOUSE_MOTION && events[1].motion.x == 10.f &&
               events[1].motion.y == 20.f);
        assert(events[2].type == SDL_EVENT_MOUSE_MOTION && events[2].motion.xrel == 2.f &&
               events[2].motion.yrel == 4.f);
        assert(events[3].type == SDL_EVENT_MOUSE_BUTTON_DOWN &&
               events[3].button.button == SDL_BUTTON_LEFT);
        assert(events[4].type == SDL_EVENT_MOUSE_BUTTON_UP &&
               events[4].button.button == SDL_BUTTON_LEFT);
        assert(events[6].type == SDL_EVENT_MOUSE_BUTTON_DOWN &&
               events[6].button.button == SDL_BUTTON_LEFT);
        assert(events[8].type == SDL_EVENT_MOUSE_BUTTON_UP &&
               events[8].button.button == SDL_BUTTON_LEFT);
        assert(events[10].type == SDL_EVENT_MOUSE_BUTTON_DOWN &&
               events[10].button.button == SDL_BUTTON_RIGHT);
        assert(events[12].type == SDL_EVENT_MOUSE_BUTTON_UP &&
               events[12].button.button == SDL_BUTTON_RIGHT);
        assert(events[13].type == SDL_EVENT_MOUSE_BUTTON_DOWN &&
               events[13].button.button == SDL_BUTTON_LEFT);
        assert(events[14].type == SDL_EVENT_MOUSE_BUTTON_UP &&
               events[14].button.button == SDL_BUTTON_LEFT);
        assert(events[15].type == SDL_EVENT_MOUSE_BUTTON_DOWN &&
               events[15].button.button == SDL_BUTTON_MIDDLE);
        assert(events[16].type == SDL_EVENT_MOUSE_BUTTON_UP &&
               events[16].button.button == SDL_BUTTON_MIDDLE);
    }

    // +Space, -Space, Ctrl+KeyZ, UiKey@Ctrl+A.
    for (long frame = 17; frame <= 20; ++frame)
        all_replay.dispatch(frame, window, engine);
    {
        const auto events = drain_events();
        assert(events.size() == 6);
        assert(events[0].type == SDL_EVENT_KEY_DOWN && events[0].key.scancode == SDL_SCANCODE_SPACE);
        assert(events[1].type == SDL_EVENT_KEY_UP && events[1].key.scancode == SDL_SCANCODE_SPACE);
        assert(events[2].type == SDL_EVENT_KEY_DOWN && events[2].key.scancode == SDL_SCANCODE_Z &&
               events[2].key.mod == SDL_KMOD_CTRL);
        assert(events[3].type == SDL_EVENT_KEY_UP && events[3].key.scancode == SDL_SCANCODE_Z &&
               events[3].key.mod == SDL_KMOD_CTRL);
        assert(events[4].type == SDL_EVENT_KEY_DOWN && events[4].key.scancode == SDL_SCANCODE_A &&
               events[4].key.mod == SDL_KMOD_CTRL);
        assert(events[5].type == SDL_EVENT_KEY_UP && events[5].key.scancode == SDL_SCANCODE_A &&
               events[5].key.mod == SDL_KMOD_CTRL);
    }

    // A resumed tape keeps held keys on its engine. The Window can consume the packets
    // after the chord has ended, without borrowing or changing the live keyboard state.
    const auto host_modifiers = SDL_GetModState();
    replay_source = "+ControlLeft,+ControlRight,-ControlLeft,+ShiftRight,+AltLeft,+MetaRight,"
                    "UiWheelUp@40:50,UiClick@33:44,-AltLeft,-ControlRight,UiMove@81:96,"
                    "-MetaRight,-ShiftRight,MouseLeft";
    Engine chord_engine;
    sync_engine_canvas_size(window, chord_engine);
    PlatformInputReplay first;
    for (long frame = 0; frame < 5; ++frame)
        first.dispatch(frame, window, chord_engine);
    PlatformInputReplay resumed;
    for (long frame = 5; frame < 14; ++frame)
        resumed.dispatch(frame, window, chord_engine);
    assert(SDL_GetModState() == host_modifiers);
    int keys = 0, pointers = 0;
    for (const auto& event : drain_events()) {
        if (!is_replayed_ui_event(event))
            continue;
        if (event.type == SDL_EVENT_KEY_DOWN || event.type == SDL_EVENT_KEY_UP) {
            ++keys;
            if (keys == 3)
                assert(event.key.mod == SDL_KMOD_RCTRL);
            continue;
        }
        PlatformMouseEvent pointer{};
        set_dom_pointer_context(1.0, pointer, event);
        ++pointers;
        assert(pointer.ctrl_key == (pointers <= 4) && pointer.alt_key == (pointers <= 4));
        assert(pointer.shift_key == (pointers <= 5) && pointer.meta_key == (pointers <= 5));
    }
    assert(keys == 10 && pointers == 7);

    SDL_DestroyWindow(window);
    SDL_Quit();
}
`,
    );
    const executable = join(output, "replay-variant-check.exe");
    runNativeFixtureCompiler(tools, [
        "/O2",
        `/Fo:${output}/`,
        `/Fe:${executable}`,
        "/I",
        "native/src",
        source,
        join(nativeFixtureVcpkgRoot, "lib/SDL3.lib"),
    ]);
    assert.equal(
        execFileSync(executable, {
            encoding: "utf8",
            env: {
                ...tools.environment,
                PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools.environment.PATH ?? ""}`,
            },
        }),
        "",
    );
});
