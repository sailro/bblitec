// What the generated geospatial controls
// (bblite/upstream/geospatial_controls.hpp) read of the runtime: the camera
// record, the scene's before-render list, the canvas box and the DOM
// listeners the platform dispatches.
#pragma once

#include <bblite/features/has_ui.hpp>
#include <bblite/pal_dom_events.hpp>
#include <bblite/runtime.hpp>
#if BBLITE_HAS_UI
#include <bblite/pal_ui.hpp>
#endif

#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <variant>

namespace bbl::geospatial {

/** A camera by its engine record, whose vectors the pin shares by identity. */
struct Camera {
    Engine* engine = nullptr;
    CameraHandle handle{};

    [[nodiscard]] CameraRecord& record() const { return handle_at(engine->cameras, handle); }
    /** One of the record's own vectors. The engine owns it, as long as the listeners do run. */
    [[nodiscard]] std::shared_ptr<Vec3d> vector(Vec3d CameraRecord::* member) const {
        return {std::shared_ptr<void>{}, &(record().*member)};
    }
    void gc_trace(const js::TraceVisitor&) const {}
};

/** The attached scene. Its before-render list holds the controls' hook, so the hook holds no scene. */
struct Scene {
    std::weak_ptr<SceneState> state;
    void gc_trace(const js::TraceVisitor&) const {}
};

/** `scene._beforeRender`: the list of a scene nothing holds any more is empty and runs nothing. */
inline void before_render_push(const Scene& scene, js::Callback<void(double)> callback) {
    if (const auto state = scene.state.lock())
        scene_list_push(state->before_render, std::move(callback));
}
[[nodiscard]] inline double before_render_index(const Scene& scene,
                                                const js::Callback<void(double)>& callback) {
    const auto state = scene.state.lock();
    return state ? scene_list_index_of(std::as_const(state->before_render), callback) : -1.0;
}
inline void before_render_splice(const Scene& scene, double index, double count) {
    if (const auto state = scene.state.lock())
        scene_list_splice(state->before_render, index, count);
}

/** The canvas's `getBoundingClientRect()`: a page's element, else the whole client area. */
[[nodiscard]] inline UiClientRect client_rect(const DomEventTargetValue& canvas) {
    Engine& engine = dom_target_owner(canvas);
#if BBLITE_HAS_UI
    if (canvas.target.kind == DomEventTargetKind::Element)
        return ui_get_client_rect(engine, dom_target_element(canvas));
#endif
    UiClientRect rect;
    rect.bounding_width = rect.offset_width = rect.width = canvas_client_width(engine);
    rect.bounding_height = rect.offset_height = rect.height = canvas_client_height(engine);
    return rect;
}

/** The canvas's backing store size (`width`, `height`). */
[[nodiscard]] inline double canvas_width(const DomEventTargetValue& canvas) {
    Engine& engine = dom_target_owner(canvas);
#if BBLITE_HAS_UI
    if (canvas.target.kind == DomEventTargetKind::Element)
        return ui_canvas_width(engine, dom_target_element(canvas));
#endif
    return canvas_backing_width(engine);
}
[[nodiscard]] inline double canvas_height(const DomEventTargetValue& canvas) {
    Engine& engine = dom_target_owner(canvas);
#if BBLITE_HAS_UI
    if (canvas.target.kind == DomEventTargetKind::Element)
        return ui_canvas_height(engine, dom_target_element(canvas));
#endif
    return canvas_backing_height(engine);
}

/** `createPickingRay`'s nullable result. */
[[nodiscard]] inline js::Nullable<PickRay> picking_ray(const std::optional<PickRay>& ray) {
    return ray ? js::Nullable<PickRay>(*ray) : std::nullopt;
}

/** The document whose `window` an attachment names, for as long as it runs. */
class AttachingDocument {
public:
    explicit AttachingDocument(Engine& engine) : outer_(std::exchange(current(), &engine)) {}
    ~AttachingDocument() { current() = outer_; }
    AttachingDocument(const AttachingDocument&) = delete;
    AttachingDocument& operator=(const AttachingDocument&) = delete;

    [[nodiscard]] static Engine& engine() {
        if (!current())
            throw std::logic_error("Camera controls name their window while they attach.");
        return *current();
    }

private:
    static Engine*& current() {
        thread_local Engine* engine = nullptr;
        return engine;
    }
    Engine* outer_;
};

[[nodiscard]] inline DomEventTargetValue window_target() {
    return dom_target_value(AttachingDocument::engine(), DomEventTarget::window());
}

/** `addEventListener`'s options, of which the controls pass one. */
struct ListenerOptions {
    js::Nullable<bool> passive;
};

/** One of the controls' handlers, by the event class it takes. */
using Listener =
    std::variant<js::Callback<void(PlatformMouseEvent)>, js::Callback<void(PlatformKeyboardEvent)>,
                 js::Callback<void(PlatformTouchEvent)>>;

inline void add_listener(const DomEventTargetValue& target, const std::string& type,
                         const Listener& listener, const js::Nullable<ListenerOptions>& options) {
    Engine& engine = dom_target_owner(target);
    const std::optional<bool> passive =
        options && options->passive ? std::optional<bool>(*options->passive) : std::nullopt;
    std::visit(
        [&]<typename Event>(const js::Callback<void(Event)>& handler) {
            js::Callback<void(const Event&)> callback(js::make_closure(
                handler, [](js::Callback<void(Event)>& held, const Event& event) { held(event); }));
            if constexpr (std::is_same_v<Event, PlatformKeyboardEvent>)
                on_dom_keyboard(engine, target.target, type, handler.identity(),
                                std::move(callback), false, false, passive.value_or(false));
            else if constexpr (std::is_same_v<Event, PlatformTouchEvent>)
                on_dom_touch(engine, target.target, type, handler.identity(), std::move(callback),
                             false, false, passive);
            else
                on_dom_pointer(engine, target.target, type, handler.identity(), std::move(callback),
                               false, false, passive);
        },
        listener);
}

inline void remove_listener(const DomEventTargetValue& target, const std::string& type,
                            const Listener& listener) {
    Engine& engine = dom_target_owner(target);
    std::visit(
        [&]<typename Event>(const js::Callback<void(Event)>& handler) {
            if constexpr (std::is_same_v<Event, PlatformKeyboardEvent>)
                off_dom_keyboard(engine, target.target, type, handler.identity());
            else if constexpr (std::is_same_v<Event, PlatformTouchEvent>)
                off_dom_touch(engine, target.target, type, handler.identity());
            else
                off_dom_pointer(engine, target.target, type, handler.identity());
        },
        listener);
}

} // namespace bbl::geospatial
