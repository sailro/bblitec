// The document-owning Window realm an engine program's generated `main` runs in, without a
// display thread: GPU and device creation, start and layout are the fixture's stubs. The fixture
// defines FIXTURE_PROGRAM, the generated program, and:
//   fixture_document(owner)  what the page holds before the entry runs
//   fixture_engine(canvas)   an engine created on a canvas
//   fixture_finished(owner, services)  what the page holds once the realm closed
#include "pal_ui_rml.cpp"
#include "pal_window_realm.cpp"
#include "pal_media_query.cpp"
#include "window-frame-unit-fixture.hpp"
#include <bblite/pal_async_engine.hpp>
#include <cassert>

namespace {
int engines_created = 0;
int engines_started = 0;
void fixture_document(bbl::pal::WindowDocument& owner);
void fixture_engine(const std::shared_ptr<bbl::pal::CanvasElement>& canvas);
void fixture_finished(bbl::pal::WindowDocument& owner, bbl::pal::WindowServices& services);
} // namespace

namespace bbl::pal {
int fixture_run_window_application(WorkerEntry initialize, EngineOptions options);
void fixture_update_window_document(bool wait = true);
std::shared_ptr<Engine> create_realm_engine(EngineOptions options,
                                            const std::shared_ptr<CanvasElement>& canvas);
} // namespace bbl::pal
#define run_window_application fixture_run_window_application
#define update_window_document fixture_update_window_document
#define main generated_main
#include FIXTURE_PROGRAM
#undef main
#undef run_window_application
#undef update_window_document

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) {
    throw std::logic_error("Unexpected fixture input replay");
}
void register_scene(Scene&) {}
} // namespace bbl

namespace bbl::pal {
std::shared_ptr<Engine> create_realm_engine(EngineOptions options,
                                            const std::shared_ptr<CanvasElement>& canvas) {
    ++engines_created;
    fixture_engine(canvas);
    auto engine = std::make_shared<Engine>();
    engine->options = std::move(options);
    engine->realm_owner = engine;
    announce_engine_device(*engine);
    return engine;
}
js::Promise<js::PromiseVoid> start_realm_engine(std::shared_ptr<Engine>) {
    // The pin's promise resolves once the first frame has rendered: a later task.
    ++engines_started;
    js::Promise<js::PromiseVoid> ready;
    EventLoop::current().set_timeout([ready] { ready.resolve(js::PromiseVoid{}); }, 0);
    return ready;
}
void fixture_update_window_document(bool) { update_window_document(false); }
std::string asset_path(std::string_view) { throw std::logic_error("Unexpected fixture asset"); }
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
double monotonic_milliseconds() { return 0; }
const char* bblite_build_stamp() { return "fixture"; }
void report_build_stamp() {}
#if BBLITE_HAS_BROWSER_FILE
std::optional<SelectedFileSnapshot> choose_open_file(Engine&, const FileDialogOptions&) {
    throw std::logic_error("Unexpected fixture file selection");
}
bool save_file(Engine&, const FileDialogOptions&, std::span<const std::uint8_t>,
               const std::function<void()>&) {
    throw std::logic_error("Unexpected fixture file save");
}
#endif
std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window*) {
    throw std::logic_error("Unexpected fixture presenter");
}

int fixture_run_window_application(WorkerEntry initialize, EngineOptions options) {
    const js::RealmScope scope;
    EventLoop loop;
    auto services = std::make_shared<WindowServices>(std::make_shared<OffscreenDevice>(), 1);
    WorkerRealm realm(loop, "", services);
    WindowDocument owner(services, std::move(options));
    document = &owner;
    fixture_document(owner);
    loop.on_error([](std::exception_ptr error) { std::rethrow_exception(error); });
    loop.on_unhandled_rejection([](std::exception_ptr error) { std::rethrow_exception(error); });
    loop.run([&] { initialize(realm); });
    fixture_finished(owner, *services);
    document = nullptr;
    return 0;
}
} // namespace bbl::pal
