// File drags reach the page's listeners; the compiler spells none that reads its event.
#include "pal_ui_rml.cpp"
#include "pal_platform_events.hpp"
#include <cassert>
#include <cstdio>

#include "no-file-dialogs.hpp"

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

namespace {
struct Page {
    bbl::UiElementHandle root;
    std::string log;
};

bbl::UiElementHandle box(bbl::Engine& engine, const char* left) {
    const auto element = bbl::ui_create_element(engine, "div");
    bbl::ui_set_attribute(engine, element, "style",
                          std::string("position:absolute;top:0;width:200px;height:100px;left:") +
                              left);
    bbl::ui_append_to_root(engine, element);
    return element;
}

void listen(bbl::Engine& engine, Page& page) {
    using namespace bbl;
    page.root = box(engine, "0");
    const auto root = DomEventTarget::node(page.root.value);
    const auto other = DomEventTarget::node(box(engine, "250px").value);
    const auto document = DomEventTarget::document(), window = DomEventTarget::window();
    on_dom_drag(
        engine, document, "dragenter", 1,
        [&page, &engine, root](const PlatformDragEvent& event) {
            assert(js::drag_files(engine, event).length() == 0);
            assert(event.client_y == 20 && event.client_x >= 0);
            page.log += event.dom->target == root ? 'E' : 'e';
        },
        true);
    set_dom_drag_handler(engine, root, "dragover", [&page](const PlatformDragEvent& event) {
        event.prevent_default();
        assert(event.default_prevented);
        page.log += 'O';
    });
    on_dom_drag(
        engine, other, "dragover", 2,
        [](const PlatformDragEvent& event) {
            event.prevent_default();
            assert(!event.default_prevented);
        },
        false, false, true);
    set_dom_drag_handler(engine, root, "dragleave", [&page](const PlatformDragEvent& event) {
        assert(!event.dom->cancelable && event.dom->bubbles);
        page.log += 'L';
    });
    on_dom_drag(engine, window, "drop", 3, [](const PlatformDragEvent&) { assert(false); });
    off_dom_drag(engine, window, "drop", 3);
    on_dom_drag(
        engine, document, "drop", 4,
        [&page, &engine](const PlatformDragEvent& event) {
            const auto first = js::file_at(js::drag_files(engine, event), 0);
            assert(js::file_name(engine, first) == "payload.txt");
            page.log += 'C';
        },
        true, true);
    set_dom_drag_handler(engine, root, "drop", [&page, &engine](const PlatformDragEvent& event) {
        const auto files = js::drag_files(engine, event);
        assert(files.length() == 2);
        const auto first = js::file_at(files, 0);
        page.log += js::file_name(engine, first) + ":" +
                    std::to_string(static_cast<int>(js::file_size(engine, first))) + ":" +
                    js::file_text(engine, first);
        event.prevent_default();
    });
    on_dom_drag(engine, window, "drop", 5, [&page](const PlatformDragEvent& event) {
        assert(event.default_prevented);
        page.log += 'W';
    });
}
} // namespace

int run() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("DOM drag fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        Page page;
        listen(engine, page);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        // Window input prepares on the display and dispatches in the application's engine.
        Engine display;
        dom_input(display).event_types = engine.dom_input->event_types;
        dom_input(display).hit_test = engine.dom_input->hit_test;
        const auto send = [&](SDL_EventType type, float x = 50, const char* file = nullptr) {
            SDL_Event event{};
            event.type = type;
            event.drop.windowID = SDL_GetWindowID(window);
            event.drop.x = x;
            event.drop.y = 20;
            event.drop.data = file;
            auto batch = pal::prepare_dom_platform_input(display, event);
            if (batch) {
                dispatch_dom_batch(engine, batch);
                assert(batch->ready());
            }
            return batch;
        };
        const auto drop_files = [&](float x = 50) {
            send(SDL_EVENT_DROP_FILE, x, "artifacts/dom-drag-events/payload.txt");
            // Only the first index is represented; subsequent files contribute the count.
            send(SDL_EVENT_DROP_FILE, x, "artifacts/dom-drag-events/second.txt");
            return send(SDL_EVENT_DROP_COMPLETE);
        };
        send(SDL_EVENT_DROP_BEGIN);
        send(SDL_EVENT_DROP_POSITION);
        send(SDL_EVENT_DROP_POSITION);
        assert(page.log == "EOO");
        auto completed = drop_files();
        assert(completed && completed->default_prevented);
        assert(page.log == "EOOCpayload.txt:5:helloW");
        const auto& payload = std::get<PlatformDragEvent>(completed->events.front().payload);
        auto files = js::drag_files(engine, payload);
        assert(files.length() == 2);
        assert(js::file_at(files, 0) == js::file_at(js::drag_files(engine, payload), 0));
        assert(!js::file_at(files, 1));
        completed.reset();
        assert(js::file_name(engine, files.first) == "payload.txt");
        assert(js::file_size(engine, files.first) == 5);
        assert(js::file_text(engine, files.first) == "hello");
        Engine alien;
        bool refused = false;
        try {
            static_cast<void>(js::file_name(alien, files.first));
        } catch (const std::runtime_error&) {
            refused = true;
        }
        assert(refused);
        files = {};
        assert(engine.browser_file_storage->snapshot_count() == 0);
        // A platform without position notifications synthesizes dragover before completion.
        send(SDL_EVENT_DROP_BEGIN);
        assert(drop_files()->default_prevented);
        assert(page.log == "EOOCpayload.txt:5:helloWEOpayload.txt:5:helloW");
        // Enter precedes leave when a drag changes targets; passive cannot accept a drop.
        send(SDL_EVENT_DROP_BEGIN);
        send(SDL_EVENT_DROP_POSITION);
        send(SDL_EVENT_DROP_POSITION, 300);
        const auto before = page.log;
        assert(before.ends_with("EOeL"));
        drop_files(300);
        assert(page.log == before);
        // An aborted drag dispatches leave without exposing files.
        send(SDL_EVENT_DROP_BEGIN);
        send(SDL_EVENT_DROP_POSITION);
        send(SDL_EVENT_DROP_COMPLETE);
        assert(page.log == before + "EOL");
        // Removing the handler stops its cancellation and prevents a subsequent drop.
        set_dom_drag_handler(engine, DomEventTarget::node(page.root.value), "dragover", {});
        send(SDL_EVENT_DROP_BEGIN);
        send(SDL_EVENT_DROP_POSITION);
        drop_files();
        assert(page.log == before + "EOLEL");
        // Read failures remain explicit and bounds apply before accumulating an unbounded list.
        send(SDL_EVENT_DROP_BEGIN);
        refused = false;
        try {
            send(SDL_EVENT_DROP_FILE, 50, "artifacts/dom-drag-events/missing.txt");
        } catch (const std::runtime_error&) {
            refused = true;
        }
        assert(refused);
        display.dom_input->dropped_files.count = maximum_browser_file_snapshots;
        refused = false;
        try {
            send(SDL_EVENT_DROP_FILE, 50, "artifacts/dom-drag-events/payload.txt");
        } catch (const std::runtime_error&) {
            refused = true;
        }
        assert(refused);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}

int main() {
    try {
        return run();
    } catch (const std::exception& error) {
        std::fputs(error.what(), stderr);
        return 1;
    }
}
