// Runs test/fixtures/dom-programs, then drives from the host the page it left.
#define main generated_main
#include "../../artifacts/dom-programs/program.hpp"
#undef main
#include "../../artifacts/dom-programs/scene.hpp"
#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"
#include <cassert>
#include <cstdio>

namespace {
bool refuses(auto operation) {
    try {
        operation();
    } catch (const std::exception&) {
        return true;
    }
    return false;
}

const std::string& text_of(bbl::Engine& engine, const char* id) {
    return bbl::ui_element(engine, bbl::ui_get_element_by_id(engine, id)).text;
}

// Listeners the last program left, each installed twice and removing itself; its realm still lives.
void drive_listeners(bbl::Engine& engine) {
    engine.visibility_change_callbacks.dispatch(true);
    engine.visibility_change_callbacks.dispatch(false);
    assert(text_of(engine, "visibility-log") == "12");
    const auto fading = bbl::ui_get_element_by_id(engine, "transition-log");
    // The third listener ran from a timer, without an event.
    assert(text_of(engine, "transition-log") == "3");
    const auto transition = [&](std::string property) {
        bbl::PlatformTransitionEvent event;
        event.property_name = std::move(property);
        auto payload = bbl::dom_event(std::move(event), "transitionend",
                                      bbl::dom_ui_path(engine, fading), true, false);
        engine.dom_input->transition.dispatch(
            payload, [](auto& callback, const auto& value) { callback(value); }, &engine);
    };
    transition("transform");
    assert(text_of(engine, "transition-log") == "3");
    transition("opacity");
    transition("opacity");
    assert(text_of(engine, "transition-log") == "312");
}

void project_shapes(bbl::Engine& engine, SDL_Window* window) {
    using namespace bbl;
    const auto markup = pal::ui_svg_markup(
        engine, ui_get_element_by_id(engine, "shapes"),
        [](UiElementHandle, std::string_view) { return std::string{}; }, pal::UiSvgContext{});
    for (const char* shape : {"<line", "<ellipse", "<polyline", "<polygon"})
        assert(markup.source.find(shape) != std::string::npos);
    pal::UiRmlRuntime runtime(engine, window, 320, 240);
    const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
    assert(!frame.draws.empty() && !frame.textures.empty());
}

// An event target that is no live element of its engine is refused.
void target_elements(bbl::Engine& engine) {
    using namespace bbl;
    const auto element = [&](DomEventTarget target) {
        return dom_target_element(dom_target_value(engine, target));
    };
    assert(refuses([&] { static_cast<void>(element(DomEventTarget::document())); }));
    assert(refuses([&] { static_cast<void>(element(DomEventTarget::window())); }));
    assert(refuses([&] { static_cast<void>(element(DomEventTarget::canvas())); }));
    const auto canvas = ui_primary_canvas(engine, "target-canvas");
    assert(element(DomEventTarget::canvas()) == canvas);
    const auto text = ui_create_text_node(engine, "text");
    assert(refuses([&] { static_cast<void>(element(DomEventTarget::node(text))); }));
    DomEventTargetValue stale;
    {
        Engine owner;
        stale = dom_target_value(owner, DomEventTarget::node(UiElementHandle{0, 0}));
    }
    assert(refuses([&] { static_cast<void>(dom_target_element(stale)); }));
    assert(dom_target_is_node(dom_target_value(engine, DomEventTarget::document())));
    assert(!dom_target_is_node(dom_target_value(engine, DomEventTarget::window())));
}

// innerHTML content has no retained records to walk.
void markup_content(bbl::Engine& engine) {
    using namespace bbl;
    const auto host = ui_create_element(engine, "div");
    ui_set_inner_rml(engine, host, "<span>markup</span>");
    assert(refuses([&] { static_cast<void>(ui_text_content(engine, host)); }));
    assert(
        refuses([&] { static_cast<void>(ui_tree_element(engine, host, UiTreeRead::FirstChild)); }));
}

// A form's controls by name, and what this runtime does not represent of them.
void form_controls(bbl::Engine& engine) {
    using namespace bbl;
    const auto form = ui_create_element(engine, "form");
    assert(!ui_form_named_item(engine, form, "view"));
    const auto add = [&](const char* type) {
        const auto control = ui_create_element(engine, "input");
        ui_set_attribute(engine, control, "name", "view");
        ui_set_attribute(engine, control, "type", type);
        static_cast<void>(ui_append_child(engine, form, control));
        return control;
    };
    const auto control = add("text");
    assert(ui_form_named_item(engine, form, "view") == control);
    static_cast<void>(add("file"));
    // Several controls of one name are a RadioNodeList.
    assert(refuses([&] { static_cast<void>(ui_form_named_item(engine, form, "view")); }));
    assert(refuses([&] { static_cast<void>(ui_form_entries(engine, form)); }));
}

// A kept event outlives its engine, but neither its targets nor another dispatch do.
void kept_events(bbl::Engine& engine) {
    using namespace bbl;
    std::optional<OwnedDomEvent> expired;
    {
        Engine temporary;
        on_dom_pointer(temporary, DomEventTarget::document(), "pointermove", 1,
                       [&](const PlatformMouseEvent& event) { expired.emplace(event); });
        dispatch_dom_pointer(temporary, dom_event(PlatformMouseEvent{.client_x = 42}, "pointermove",
                                                  {DomEventTarget::document()}));
    }
    const auto dispatch = [&](const OwnedDomEvent& event) {
        static_cast<void>(dispatch_synthetic_event(engine, DomEventTarget::document(), event));
    };
    assert(expired->mouse().client_x == 42);
    assert(refuses([&] { static_cast<void>(expired->target()); }));
    assert(refuses([&] { dispatch(*expired); }));
    assert(refuses([&] { dispatch(OwnedDomEvent{}); }));
    const auto empty = js::JsonValue::null_value();
    for (auto kind : {OwnedDomEvent::Kind::Event, OwnedDomEvent::Kind::Input}) {
        const auto event = synthetic_event_from_options("input", kind, empty);
        assert(refuses([&] { static_cast<void>(event.event_ref().as<PlatformMouseEvent>()); }));
    }
    for (const char* type : {"", "keydown", "custom"})
        assert(refuses([&] {
            dispatch(synthetic_event_from_options(type, OwnedDomEvent::Kind::Event, empty));
        }));
}
} // namespace

namespace bbl::pal {
Engine& window_document_engine() {
    static Engine document;
    return document;
}
std::string window_location_search(const std::string& initial) { return initial; }
void window_location_assign(const std::string&, const std::string&) {
    throw std::logic_error("Unexpected fixture navigation");
}

struct FrameHost final : HostServices {
    std::shared_ptr<AnimationFrameSource> frames = std::make_shared<AnimationFrameSource>();
    std::shared_ptr<AnimationFrameSource> animation_frame_source() const override { return frames; }
};

int run_window_application(WorkerEntry initialize, EngineOptions) {
    const js::RealmScope scope;
    const auto origin = EventLoop::Clock::now();
    const auto host = std::make_shared<FrameHost>();
    EventLoop loop(std::make_shared<EventLoop::Inbox>(), origin);
    WorkerRealm realm(loop, {}, host);
    std::exception_ptr failure;
    const auto fail = [&](std::exception_ptr error) {
        failure = error;
        loop.close();
    };
    loop.on_error(fail);
    loop.on_unhandled_rejection(fail);
    // The event `open` posts only asks whether the loop still takes one.
    realm.on_platform_event([](std::unique_ptr<ExternalEvent>) {});
    loop.post([&] { initialize(realm); });
    int frames = 0;
    const auto open = [&] { return loop.inbox()->post(std::make_unique<ExternalEvent>()); };
    while (open()) {
        while (loop.poll()) {
        }
        if (++frames > 20)
            throw std::runtime_error("The DOM programs did not finish.");
        host->frames->tick(origin + std::chrono::milliseconds(10 * frames));
    }
    if (failure)
        std::rethrow_exception(failure);
    drive_listeners(window_document_engine());
    return 0;
}
} // namespace bbl::pal

int main() try {
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("DOM programs", 320, 240, SDL_WINDOW_HIDDEN);
    assert(window);
    assert(generated_main() == 0);
    auto& engine = bbl::pal::window_document_engine();
    project_shapes(engine, window);
    target_elements(engine);
    markup_content(engine);
    form_controls(engine);
    kept_events(engine);
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
