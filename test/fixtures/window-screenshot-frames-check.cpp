#include "pal_ui_rml.cpp"
#include "window-frame-clock-fixture.hpp"
#include <atomic>
#include <cassert>
#include <fstream>
#include <sstream>

static SDL_Window* hidden_window(const char* title, int width, int height, SDL_WindowFlags flags) {
    return SDL_CreateWindow(title, width, height, flags | SDL_WINDOW_HIDDEN);
}
namespace bbl::pal {
/** The latest realm capture time the Window display ran its CSS animations at. */
double fixture_followed_milliseconds = 0;
void fixture_set_ui_rml_time(UiRmlRuntime& runtime, std::optional<double> milliseconds) {
    if (milliseconds)
        fixture_followed_milliseconds = std::max(fixture_followed_milliseconds, *milliseconds);
    set_ui_rml_time(runtime, milliseconds);
}
} // namespace bbl::pal
#define SDL_CreateWindow hidden_window
#define WindowFrameClock FixtureWindowFrameClock
#define set_ui_rml_time fixture_set_ui_rml_time
#include "pal_window_realm.cpp"
#undef set_ui_rml_time
#undef WindowFrameClock
#undef SDL_CreateWindow
#include "pal_media_query.cpp"
#include "window-frame-unit-fixture.hpp"

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) {
    throw std::runtime_error("Unexpected fixture dataset replay");
}
} // namespace bbl

namespace {
const std::string final_path = "artifacts/window-screenshot-frames/final.png";
std::string checkpoint_frames;
bool capture_ui = false;
bool engine_capture = false;
bool retained_capture = false;
std::atomic<bool> saw_canvas = false;
#if BBLITE_HAS_ENGINE
bool replayed_after_canvas = false;
#endif
/** Entries a canvas that presents every fourth frame holds back; the last is a key. */
bool slow_canvas = false;
std::atomic<int> keys_down = 0;
std::vector<int> keys_at_capture;
bool reject_first_checkpoint = false;
bool checked_cleanup = false;
int presentation_count = 0;
int final_presentation = 0;
std::vector<std::string> captures;
double frame_delta = 0;
bool collect_clock = false;
std::vector<double> frame_times;
double entry_time = 0, timer_time = -1;

void write_file(const std::string& path, const std::string& content) {
    std::ofstream stream(path);
    stream << content;
    assert(stream.good());
}
std::string read_file(const std::string& path) {
    std::ifstream stream(path);
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}
void request_frame(bbl::pal::WorkerRealm& realm) {
    realm.request_animation_frame([&realm](double timestamp) {
        if (collect_clock)
            frame_times.push_back(timestamp);
        request_frame(realm);
    });
}
void draw_until_ready(bbl::pal::WorkerRealm& realm, bbl::UiElementHandle canvas, int remaining) {
    realm.request_animation_frame([&realm, canvas, remaining](double) {
        if (remaining > 0) {
            draw_until_ready(realm, canvas, remaining - 1);
            return;
        }
        auto& engine = bbl::pal::window_document_engine();
        bbl::ui_set_attribute(engine, canvas, "data-ready", "true");
        // A synchronous measurement can publish an intermediate layout before paint.
        static_cast<void>(bbl::pal::window_element_size(canvas));
        bbl::ui_canvas_set_fill_style(engine, canvas, "#0000ff");
        bbl::ui_canvas_fill_rect(engine, canvas, 0, 0, 40, 40);
    });
}
struct ReadyImage final : bbl::pal::OffscreenImage {};
void request_ready_frame(bbl::pal::WorkerRealm& realm, bbl::UiElementHandle canvas,
                         std::shared_ptr<bbl::pal::OffscreenRun> run, int frame = 0) {
    realm.request_animation_frame([&realm, canvas, run, frame](double) {
        run->publish(40, 40, std::make_shared<ReadyImage>());
        if (frame == 12)
            bbl::ui_set_attribute(bbl::pal::window_document_engine(), canvas, "data-ready", "true");
        request_ready_frame(realm, canvas, run, frame + 1);
    });
}
void publish_every_fourth(bbl::pal::WorkerRealm& realm, std::shared_ptr<bbl::pal::OffscreenRun> run,
                          int frame = 0) {
    realm.request_animation_frame([&realm, run, frame](double) {
        if (frame % 4 == 0)
            run->publish(40, 40, std::make_shared<ReadyImage>());
        publish_every_fourth(realm, run, frame + 1);
    });
}
#if BBLITE_HAS_ENGINE
// Present the loading document for longer than the entire engine capture.
void delayed_canvas(bbl::pal::WorkerRealm& realm, int remaining) {
    realm.request_animation_frame([&realm, remaining](double) {
        if (remaining > 0) {
            delayed_canvas(realm, remaining - 1);
            return;
        }
        auto& engine = bbl::pal::window_document_engine();
        const auto canvas = bbl::ui_create_element(engine, "canvas");
        bbl::ui_append_to_root(engine, canvas);
        request_ready_frame(realm, canvas, bbl::pal::window_canvas(canvas)->rendering_context());
    });
}
#endif
} // namespace

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char* name) {
    const std::string_view key(name);
    if (key == "BBLITE_FRAME_DELTA_MS")
        return std::to_string(frame_delta);
    if (key == "BBLITE_TEST_PASS")
        return "1";
    if (key == "BBLITE_RUNTIME_TRACE_INTERVAL" ||
        (engine_capture && (key == "BBLITE_CAPTURE_ENGINE_FRAMES" || key == "BBLITE_WINDOW_TRACE")))
        return "1";
    if (engine_capture && key == "BBLITE_INPUT_REPLAY")
        return "KeyA";
    if (slow_canvas && key == "BBLITE_INPUT_REPLAY")
        return "-,KeyA,-,-,-,KeyB";
    if (key == "BBLITE_MAX_FRAMES")
        return "9";
    if (key == "BBLITE_SCREENSHOT_FRAME")
        return "6";
    if (key == "BBLITE_SCREENSHOT")
        return final_path;
    if (key == "BBLITE_SCREENSHOT_FRAMES")
        return checkpoint_frames;
    if (key == "BBLITE_CAPTURE_UI")
        return capture_ui ? "1" : "0";
    return {};
}
double performance_milliseconds() { return 0; }
double monotonic_milliseconds() { return 0; }
const char* bblite_build_stamp() { return "fixture-build-stamp"; }
void report_build_stamp() {}

struct ScreenshotPresenter final : WindowPresenter {
    OffscreenDevice graphics;
    OffscreenDevice& device() override { return graphics; }
    bool can_present() override { return true; }
    bool present(std::span<const WindowCanvasFrame> frames, const UiRenderFrame& ui,
                 const std::string& capture) override {
        if (engine_capture && !frames.empty() && !saw_canvas.exchange(true)) {
            assert(frames.front().frame.sequence == 1);
            assert(!ui.draws.empty());
        }
        if (!checked_cleanup && !checkpoint_frames.empty()) {
            for (const auto& checkpoint :
                 window_screenshot_checkpoints(checkpoint_frames, read_frame_options(), 6)) {
                assert(!std::filesystem::exists(checkpoint.path));
                assert(!std::filesystem::exists(checkpoint.path + ".build-stamp"));
            }
            checked_cleanup = true;
        }
        if (!capture.empty()) {
            assert(ui.draws.empty() == !capture_ui);
            if (retained_capture) {
                assert(frames.empty());
                assert(std::ranges::any_of(ui.vertices, [](const auto& v) {
                    return v.red == 0 && v.green == 0 && v.blue == 255 && v.alpha == 255;
                }));
            }
            if (reject_first_checkpoint && capture != final_path) {
                reject_first_checkpoint = false;
                assert(!std::filesystem::exists(capture + ".build-stamp"));
                return false;
            }
            captures.push_back(capture);
            keys_at_capture.push_back(keys_down);
            write_file(capture, "fresh");
        }
        ++presentation_count;
        if (capture == final_path)
            final_presentation = presentation_count;
        return true;
    }
};
std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window*) {
    return std::make_shared<ScreenshotPresenter>();
}
} // namespace bbl::pal

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    FrameOptions options;
    options.screenshot_path = final_path;
    options.screenshot_frame = 6;
    assert(window_screenshot_checkpoints("", FrameOptions{}, 0).empty());
    const auto parsed = window_screenshot_checkpoints("0,2,4", options, 6);
    assert(parsed.size() == 3 && parsed[0].frame == 0 && parsed[1].frame == 2 &&
           parsed[2].frame == 4);
    assert(parsed[0].path == "artifacts/window-screenshot-frames/final.frame-0.png");
    const auto rejects = [&](std::string_view value, const FrameOptions& frame_options,
                             long final_frame = 6) {
        bool rejected = false;
        try {
            static_cast<void>(window_screenshot_checkpoints(value, frame_options, final_frame));
        } catch (const std::invalid_argument&) {
            rejected = true;
        }
        assert(rejected);
    };
    for (const auto* value : {",1", "1,", "1,,2", "1;2", "-1", "+1", " 1", "1 ", "1.0", "1e1",
                              "2,2", "4,2", "6", "7", "999999999999999999999999"})
        rejects(value, options);
    rejects("0", FrameOptions{});
    // Engine-frame capture validates against its own final frame.
    rejects("5", options, 5);
    auto path_options = options;
    for (const auto& [path, expected] :
         std::array{std::pair{"a.b/output", "a.b/output.frame-2.png"},
                    std::pair{"a.b/.hidden", "a.b/.hidden.frame-2.png"},
                    std::pair{"a.b/name.old.png", "a.b/name.old.frame-2.png"},
                    std::pair{"a.b/\xc3\xa9.png", "a.b/\xc3\xa9.frame-2.png"}}) {
        path_options.screenshot_path = path;
        assert(window_screenshot_checkpoints("2", path_options, 6).front().path == expected);
    }

    std::filesystem::create_directories("artifacts/window-screenshot-frames");
    const std::string unrequested = "artifacts/window-screenshot-frames/final.frame-3.png";
    write_file(unrequested, "keep");
    write_file(final_path + ".build-stamp", "final-stamp-owned-by-engine");
    const auto initialize = [](WorkerRealm& realm) {
        auto& engine = window_document_engine();
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "style", "width:40px;height:40px;background-color:red;");
        ui_append_to_root(engine, panel);
        request_frame(realm);
    };
    EngineOptions engine_options;
    engine_options.width = 320;
    engine_options.height = 200;
    for (const bool display_clock : {false, true}) {
        FixtureWindowFrameClock::enabled = display_clock;
        for (const double step : {0.0, 10.0}) {
            frame_delta = step;
            collect_clock = true;
            capture_ui = false;
            frame_times.clear();
            timer_time = -1;
            fixture_followed_milliseconds = 0;
            assert(run_window_application(
                       [](WorkerRealm& realm) {
                           auto& loop = EventLoop::current();
                           std::this_thread::sleep_for(std::chrono::milliseconds(2));
                           entry_time = loop.now();
                           // An engine in another realm does not own this Window's clock.
                           assert(!loop.awaiting_engine_clock());
                           loop.set_timeout([&loop] { timer_time = loop.now(); }, 25);
                           request_frame(realm);
                       },
                       engine_options) == 0);
            assert(frame_times.size() >= 4);
            if (!BBLITE_HAS_ENGINE && step > 0) {
                assert(entry_time == 0 && timer_time == 30);
                for (std::size_t index = 0; index < frame_times.size(); ++index)
                    assert(frame_times[index] == static_cast<double>(index) * step);
                // The display's CSS clock followed the realm's frames.
                assert(fixture_followed_milliseconds > 0 &&
                       fixture_followed_milliseconds <= frame_times.back());
            } else {
                assert(entry_time > 0 && frame_times.front() > 0);
                for (std::size_t index = 1; index < frame_times.size(); ++index)
                    assert(frame_times[index] > frame_times[index - 1]);
            }
        }
        collect_clock = false;
        frame_delta = 0;
        FixtureWindowFrameClock::enabled = display_clock;
        for (const auto& checkpoint : parsed) {
            write_file(checkpoint.path, "stale");
            write_file(checkpoint.path + ".build-stamp", "stale-stamp");
        }
        checked_cleanup = false;
        captures.clear();
        capture_ui = false;
        presentation_count = 0;
        final_presentation = 0;
        checkpoint_frames = "0,2,4";
        reject_first_checkpoint = true;
        assert(run_window_application(initialize, engine_options) == 0);
        assert(checked_cleanup && !reject_first_checkpoint);
        assert((captures == std::vector<std::string>{parsed[0].path, parsed[1].path, parsed[2].path,
                                                     final_path}));
        assert(presentation_count == final_presentation + 2);
        for (const auto& checkpoint : parsed) {
            assert(read_file(checkpoint.path) == "fresh");
            assert(read_file(checkpoint.path + ".build-stamp") == bblite_build_stamp());
        }
        assert(read_file(unrequested) == "keep");
        assert(read_file(final_path + ".build-stamp") == "final-stamp-owned-by-engine");

        checkpoint_frames.clear();
        capture_ui = true;
        captures.clear();
        presentation_count = 0;
        final_presentation = 0;
        assert(run_window_application(initialize, engine_options) == 0);
        assert(captures == std::vector<std::string>{final_path});
        assert(presentation_count == final_presentation + 2);
    }
    checkpoint_frames.clear();
    captures.clear();
    presentation_count = 0;
    final_presentation = 0;
    assert(run_window_application(
               [](WorkerRealm& realm) {
                   window_defer_capture_until_canvas_ready();
                   auto& engine = window_document_engine();
                   const auto canvas = ui_create_element(engine, "canvas");
                   ui_set_attribute(engine, canvas, "style", "width:40px;height:40px;");
                   ui_append_to_root(engine, canvas);
                   request_ready_frame(realm, canvas, window_canvas(canvas)->rendering_context());
               },
               engine_options) == 0);
    assert(captures == std::vector<std::string>{final_path});
    assert(final_presentation >= 13);
    // No GPU frame carries readiness for a retained Canvas2D.
    captures.clear();
    retained_capture = true;
    assert(run_window_application(
               [](WorkerRealm& realm) {
                   window_defer_capture_until_canvas_ready();
                   auto& engine = window_document_engine();
                   const auto canvas = ui_create_element(engine, "canvas");
                   ui_set_attribute(engine, canvas, "style", "width:40px;height:40px;");
                   ui_append_to_root(engine, canvas);
                   ui_canvas_set_width(engine, canvas, 40);
                   ui_canvas_set_height(engine, canvas, 40);
                   ui_canvas_set_fill_style(engine, canvas, "#ff0000");
                   ui_canvas_fill_rect(engine, canvas, 0, 0, 40, 40);
                   draw_until_ready(realm, canvas, 12);
               },
               engine_options) == 0);
    assert(captures == std::vector<std::string>{final_path});
    retained_capture = false;
    captures.clear();
    assert(run_window_application(
               [](WorkerRealm& realm) {
                   window_defer_capture_until_canvas_ready();
                   auto& engine = window_document_engine();
                   const auto canvas = ui_create_element(engine, "canvas");
                   ui_append_to_root(engine, canvas);
                   static_cast<void>(window_canvas(canvas));
                   ui_set_attribute(engine, canvas, "data-error", "fixture startup failure");
                   request_frame(realm);
               },
               engine_options) == 1);
    assert(captures.empty());

    // The canvas holds the tape back, and each capture waits for the entries before its frame.
    slow_canvas = true;
    checkpoint_frames = "2";
    captures.clear();
    keys_at_capture.clear();
    assert(run_window_application(
               [](WorkerRealm& realm) {
                   auto& engine = window_document_engine();
                   const auto canvas = ui_create_element(engine, "canvas");
                   ui_append_to_root(engine, canvas);
                   on_dom_keyboard(engine, DomEventTarget::window(), "keydown", 1,
                                   [](const PlatformKeyboardEvent&) { ++keys_down; });
                   publish_every_fourth(realm, window_canvas(canvas)->rendering_context());
               },
               engine_options) == 0);
    assert((captures == std::vector<std::string>{parsed[1].path, final_path}));
    assert((keys_at_capture == std::vector<int>{1, 2}));
    slow_canvas = false;
    captures.clear();

#if BBLITE_HAS_ENGINE
    engine_capture = true;
    capture_ui = true;
    checkpoint_frames = "2";
    frame_delta = 10;
    std::ostringstream trace;
    auto* previous = std::cerr.rdbuf(trace.rdbuf());
    const int status = run_window_application(
        [](WorkerRealm& realm) {
            on_dom_keyboard(
                window_document_engine(), DomEventTarget::window(), "keydown", 1,
                [](const PlatformKeyboardEvent&) { replayed_after_canvas = saw_canvas.load(); });
            delayed_canvas(realm, 12);
        },
        engine_options);
    std::cerr.rdbuf(previous);
    assert(status == 0);
    assert(saw_canvas && replayed_after_canvas);
    assert((captures == std::vector<std::string>{parsed[1].path, final_path}));
    // The single replay entry is exhausted before either screenshot.
    const auto log = trace.str();
    assert(log.find(" replay-next=1 capture-frame=2\n") != std::string::npos);
    assert(log.find(" replay-next=1 capture-frame=6\n") != std::string::npos);
#endif
}
