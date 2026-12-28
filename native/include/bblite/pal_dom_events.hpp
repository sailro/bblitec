#pragma once

#include <bblite/features/has_ui.hpp>

#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/js_error.hpp>
#include <bblite/js_json.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <tuple>
#include <atomic>
#include <type_traits>
#include <utility>
#include <variant>

namespace bbl {

/** Whether the realm still has the element a target names; any other target always is. */
[[nodiscard]] inline bool dom_target_current(const Engine& engine, DomEventTarget target) {
    return target.kind != DomEventTargetKind::Element ||
           ui_element_live(engine, {target.element, target.generation});
}

/** Target/type/capture identity and phase traversal share the ordinary registry's
 * mutation and once rules. The owning realm supplies callback cleanup/reporting. */
template <typename Event> class DomEventListeners {
    struct RestorePassive {
        DomEventState& state;
        bool previous;
        ~RestorePassive() { state.passive_listener = previous; }
    };

public:
    using Listeners = PlatformEventListeners<void(const Event&)>;
    using Callback = Listeners::Callback;

    /** False for a duplicate (target, type, callback, capture) listener. */
    bool add(DomEventTarget target, std::string type, std::size_t identity, Callback callback,
             bool capture = false, bool once = false, bool passive = false,
             ListenerLeasePtr lease = {}) {
        return listeners_[key(target, std::move(type), capture)].add(
            identity, wrap(std::move(callback), passive), once, std::move(lease));
    }

    /** The target's `on<type>` handler: a non-capture listener at its first position. */
    void set_handler(DomEventTarget target, std::string type, Callback callback,
                     bool passive = false) {
        listeners_[key(target, std::move(type), false)].set_handler(
            callback ? wrap(std::move(callback), passive) : Callback{});
    }

    void remove(DomEventTarget target, std::string type, std::size_t identity,
                bool capture = false) {
        const auto found = listeners_.find(key(target, std::move(type), capture));
        if (found != listeners_.end())
            found->second.remove(identity);
    }

    template <typename Invoke>
    void dispatch(const Event& event, Invoke&& invoke, Engine* owner = nullptr) {
        if (!event.dom)
            throw std::logic_error("DOM dispatch requires an owned event path.");
        auto& state = *event.dom;
        const DomDispatchScope scope(state, owner,
                                     owner ? owner->lifetime.token() : std::weak_ptr<const int>{});
        if (owner)
            state.target_lease =
                state.target.kind == DomEventTargetKind::Element
                    ? ui_element_ref(*owner, {state.target.element, state.target.generation}).lease
                    : nullptr;
        struct Reset {
            DomEventState& state;
            const Event& event;
            ~Reset() {
                if constexpr (requires { event.default_prevented = true; })
                    event.default_prevented = event.default_prevented || state.default_prevented;
            }
        } reset{state, event};
        const auto path = state.path;
        const auto deliver = [&](DomEventTarget target, bool capture, double phase) {
            if (state.propagation_stopped)
                return;
            // Input a display prepared can name an element the realm has let go of since.
            if (owner && !dom_target_current(*owner, target))
                return;
            state.phase = phase;
            state.current_target = target;
            const auto found = listeners_.find(key(target, state.type, capture));
            if (found == listeners_.end())
                return;
            found->second.dispatch_while([&] { return !state.immediate_propagation_stopped; },
                                         invoke, event);
        };
        for (auto item = path.rbegin(); item != path.rend(); ++item)
            deliver(*item, true, *item == state.target ? 2 : 1);
        for (const auto& item : path)
            if (item == state.target || state.bubbles)
                deliver(item, false, item == state.target ? 2 : 3);
    }

    void dispatch(const Event& event) {
        dispatch(event, [](Callback& callback, const Event& value) { callback(value); });
    }

    /** The listeners of what always lives; an element's lease traces the element's. */
    void gc_trace(const js::TraceVisitor& visitor) const {
        for (const auto& [identity, listeners] : listeners_)
            if (std::get<DomEventTargetKind>(identity) != DomEventTargetKind::Element)
                listeners.gc_trace(visitor);
    }
    void trace_element(std::uint32_t element, const js::TraceVisitor& visitor) const {
        for (auto entry = first_of(listeners_, element); is_of(entry, element); ++entry)
            entry->second.gc_trace(visitor);
    }
    void forget_element(std::uint32_t element) {
        const auto first = first_of(listeners_, element);
        auto last = first;
        while (is_of(last, element))
            ++last;
        // Destroyed once the map no longer holds them: a closure's end can reach this map.
        std::map<Key, Listeners> ended;
        for (auto entry = first; entry != last;)
            ended.insert(listeners_.extract(entry++));
    }

private:
    struct Listener {
        Listener(Callback callback, bool passive)
            : callback(std::move(callback)), passive(passive) {}
        Callback callback;
        bool passive;
        void gc_trace(const js::TraceVisitor& visitor) const { visitor(callback); }
    };
    static Callback wrap(Callback callback, bool passive) {
        const auto entry = js::make_gc_shared<Listener>(std::move(callback), passive);
        return js::make_closure(std::tuple{entry}, [](auto& captures, const Event& event) {
            const auto& listener = std::get<0>(captures);
            auto& state = *event.dom;
            const bool previous = state.passive_listener;
            state.passive_listener = listener->passive;
            RestorePassive restore{state, previous};
            listener->callback(event);
        });
    }
    using Key = std::tuple<DomEventTargetKind, std::uint32_t, std::string, bool>;
    static Key key(DomEventTarget target, std::string type, bool capture) {
        return {target.kind, target.element, std::move(type), capture};
    }
    template <typename Map> static auto first_of(Map& listeners, std::uint32_t element) {
        return listeners.lower_bound(Key{DomEventTargetKind::Element, element, {}, false});
    }
    template <typename Entry> [[nodiscard]] bool is_of(Entry entry, std::uint32_t element) const {
        return entry != listeners_.end() &&
               std::get<DomEventTargetKind>(entry->first) == DomEventTargetKind::Element &&
               std::get<std::uint32_t>(entry->first) == element;
    }
    std::map<Key, Listeners> listeners_;
};

/** Script listeners stay with their Engine/realm. A display Engine installs only
 * native mailbox sinks; no script callback is copied to its rendering thread. */
struct DomEventBatch;
struct DomTouchContact {
    PlatformMouseEvent pointer;
    /** The hit path of the contact's press, which its touch events keep targeting. */
    std::vector<DomEventTarget> path;
    /** The path its pointer events last targeted: its capture target's while captured. */
    std::vector<DomEventTarget> target_path;
    bool gesture = false;
    /** Press order, the order TouchEvent lists contacts in. */
    std::uint64_t order = 0;
    /** The press position and time (SDL nanoseconds), which a tap stays close to. */
    double start_x = 0, start_y = 0;
    std::uint64_t pressed_at = 0;
    /** Whether `target_path` is the hit test at the contact's position, not a capture target's. */
    bool target_hit = false;
    /** Whether the contact can still end as a tap: primary, alone on the surface, within the
     * slop and before a long press. */
    bool tap = true;
};

/** Chromium's max_touch_move_in_pixels_for_click, in CSS pixels. */
inline constexpr double dom_touch_tap_slop = 15;
/** Chromium's long_press_time_in_ms, after which a held contact no longer taps. */
inline constexpr std::uint64_t dom_touch_long_press_ns = 500'000'000;

/** What a Touch reports beside its target. */
struct DomTouchFields {
    double identifier = 0;
    double client_x = 0, client_y = 0, screen_x = 0, screen_y = 0, force = 0;
    [[nodiscard]] bool operator==(const DomTouchFields&) const = default;
};

/** One Touch as its TouchEvent carries it: native identities only, so the event crosses the
 * Window mailbox; `dom_touch_list` makes the script's Touch values. */
struct PlatformTouchPoint : DomTouchFields {
    DomEventTarget target{};
};

/** A script Touch. */
struct DomTouch : DomTouchFields {
    DomEventTargetValue target{};
    [[nodiscard]] bool operator==(const DomTouch&) const = default;
};

enum class DomTouchListKind { Touches, TargetTouches, ChangedTouches };

/** A TouchEvent: the touches on the surface after the change, in press order, and the ones it
 * changed (one target's, as Chromium groups them). */
struct PlatformTouchEvent : PlatformEventFlags, PlatformModifierKeys {
    std::vector<PlatformTouchPoint> touches, changed_touches;
    /** The script's lists by `DomTouchListKind`, made on first read and dropped once the event
     * dispatched (`DomEventBatch::dispatch`): a list reads as one object while listeners run. */
    mutable std::array<std::optional<js::Array<DomTouch>>, 3> lists{};
};

/** TouchEvent.touches, targetTouches (the touches whose target is the event's) or
 * changedTouches, read while the event dispatches. */
inline js::Array<DomTouch> dom_touch_list(const PlatformTouchEvent& event, DomTouchListKind kind) {
    auto& list = event.lists[static_cast<std::size_t>(kind)];
    if (!list) {
        auto& owner = dom_event_owner(event);
        const auto target = dom_event_state(event).target;
        list.emplace();
        for (const auto& point :
             kind == DomTouchListKind::ChangedTouches ? event.changed_touches : event.touches)
            if (kind != DomTouchListKind::TargetTouches || point.target == target)
                list->push_back(DomTouch{point, dom_target_value(owner, point.target)});
    }
    return *list;
}

inline double touch_wheel_delta_y(double previous, double current) {
    return previous > 0 && current > 0 ? -300 * std::log(current / previous) : 0;
}

/** The mouse's PointerEvent.pointerId. */
inline constexpr double dom_mouse_pointer_id = 1;
/** Touch contacts take the lowest free pointerId from this one. */
inline constexpr double dom_first_touch_pointer_id = 2;

/** A contact's Touch.identifier: its pointerId, numbered from 0. */
inline double dom_touch_identifier(double pointer_id) {
    return pointer_id - dom_first_touch_pointer_id;
}

/**
 * Pointer Events capture state where script runs: each pointer's pending
 * capture target override, and the active pointers with whether each is in
 * the active buttons state. The mouse is always active. A Window display shares
 * this record to target the input it prepares, hence the lock.
 */
struct DomPointerCaptures {
    mutable std::mutex mutex;
    std::map<double, DomEventTarget> pending;
    std::map<double, bool> active{{dom_mouse_pointer_id, false}};

    [[nodiscard]] std::optional<DomEventTarget> pending_target(double pointer_id) const {
        const std::lock_guard lock(mutex);
        const auto found = pending.find(pointer_id);
        return found == pending.end() ? std::nullopt : std::optional{found->second};
    }
};

/** A GamepadEvent: the gamepad that connected or disconnected. */
struct PlatformGamepadEvent : PlatformEventFlags {
    GamepadHandle gamepad{};
};

/** A native scrollbar shares its owner's DOM path, not its click behavior. */
struct DomPointerHit {
    std::vector<DomEventTarget> path;
    bool scrollbar = false;
};

struct DomInput final : UiElementListeners {
    DomEventListeners<PlatformMouseEvent> pointer;
    DomEventListeners<PlatformKeyboardEvent> keyboard;
    DomEventListeners<PlatformCustomEvent> custom;
    DomEventListeners<PlatformTransitionEvent> transition;
    DomEventListeners<PlatformDragEvent> drag;
    DomEventListeners<PlatformStorageEvent> storage;
    DomEventListeners<PlatformGamepadEvent> gamepad;
    DomEventListeners<PlatformTouchEvent> touch;
    /** Where script runs: the touches whose touchstart or touchend a listener canceled, which
     * end without a tap. */
    std::set<double> canceled_taps;
    std::set<std::string> event_types;
    std::set<std::uint32_t> pointer_elements;
    std::uint64_t revision = 0;
    std::function<void(const PlatformMouseEvent&)> pointer_sink;
    std::function<void(std::shared_ptr<DomEventBatch>)> batch_sink;
    std::function<DomPointerHit(double, double)> hit_test;
    [[nodiscard]] std::vector<DomEventTarget> hit_path(double x, double y) const {
        return hit_test(x, y).path;
    }
    /**
     * `document.elementFromPoint`: the topmost represented element at a viewport point in CSS
     * pixels, the canvas where the page lays nothing over it, the Document where the page lays
     * nothing represented there (its root element answers), and nothing outside the viewport.
     */
    std::function<std::optional<DomEventTarget>(double, double)> element_at;
    std::function<std::vector<DomEventTarget>()> focus_path;
    std::function<bool(DomEventTarget)> can_activate;
    std::function<void()> end_withheld_press;
    std::vector<DomEventTarget> hover_path;
    // The mouse can cross a boundary without moving when a box changes under it.
    std::optional<PlatformMouseEvent> hover_mouse;
    std::vector<DomEventTarget> pressed_path;
    std::optional<UiElementHandle> scrollbar_press;
    std::shared_ptr<DomPointerCaptures> pointer_captures = std::make_shared<DomPointerCaptures>();
    /** The pointer capture target override per pointer: where prepared input is targeted. */
    std::map<double, DomEventTarget> capture_overrides;
    /** The platform holds the mouse for a captured pointer (pal_platform_events). */
    bool platform_mouse_capture = false;
    std::set<double> suppress_compatibility_mouse;
    std::map<std::pair<std::uint64_t, std::uint64_t>, DomTouchContact> touches;
    /** Presses so far: the next contact's `order`. */
    std::uint64_t touch_presses = 0;
    bool native_pointer_default = false;
    bool canvas_background = true;
    bool pending_resize = false;
    /** The path under an active file drag and the files its drop carries. */
    std::vector<DomEventTarget> drag_path;
    DroppedFiles dropped_files;
    std::shared_ptr<std::atomic<bool>> drag_acceptance;
    double drag_x = 0, drag_y = 0;

    void gc_trace(const js::TraceVisitor& visitor) const {
        each_registry(*this, [&](const auto& listeners) { listeners.gc_trace(visitor); });
    }
    void trace_element(std::uint32_t slot, const js::TraceVisitor& visitor) const override {
        each_registry(*this,
                      [&](const auto& listeners) { listeners.trace_element(slot, visitor); });
    }
    void forget_element(std::uint32_t slot) override {
        each_registry(*this, [&](auto& listeners) { listeners.forget_element(slot); });
        if (pointer_elements.erase(slot))
            ++revision;
    }

private:
    template <typename Self, typename Visit>
    static void each_registry(Self& self, const Visit& visit) {
        visit(self.pointer);
        visit(self.keyboard);
        visit(self.custom);
        visit(self.transition);
        visit(self.drag);
        visit(self.storage);
        visit(self.gamepad);
        visit(self.touch);
    }
};

inline DomInput& dom_input(Engine& engine) {
    if (!engine.dom_input) {
        engine.dom_input = js::make_gc_shared<DomInput>();
        engine.element_listeners = engine.dom_input.get();
    }
    return *engine.dom_input;
}

/** Native hit testing and the Window display learn which types and elements have listeners. */
inline DomInput& listen_dom_pointer(Engine& engine, DomEventTarget target,
                                    const std::string& type) {
    auto& input = dom_input(engine);
    const bool new_type = input.event_types.insert(type).second;
    const bool new_element = target.kind == DomEventTargetKind::Element &&
                             input.pointer_elements.insert(target.element).second;
    if (new_type || new_element) {
        ++input.revision;
#if BBLITE_HAS_UI
        // The Window sends the hit-test index separately; no element record changed.
        mark_ui_records_changed(engine, {});
#endif
    }
    return input;
}

/** The display learns a listened type it sources natively, such as a key or a transition end. */
inline DomInput& listen_dom_type(Engine& engine, const std::string& type) {
    auto& input = dom_input(engine);
    if (input.event_types.insert(type).second)
        ++input.revision;
    return input;
}

inline DomInput& listen_dom_keyboard(Engine& engine, const std::string& type) {
    return listen_dom_type(engine, type);
}

/** Chromium's top-level event targets (`IsTopLevelNode`). */
inline bool dom_top_level_target(const Engine& engine, DomEventTarget target) {
    if (target.kind == DomEventTargetKind::Window || target.kind == DomEventTargetKind::Document)
        return true;
    const auto& roots = engine.ui_document_roots;
    return target.kind == DomEventTargetKind::Element && roots.active() &&
           (target.element == roots.html.value || target.element == roots.body.value);
}

/** Shared by addEventListener's omitted passive option and on<type> handlers. */
inline bool dom_listener_passive_default(const Engine& engine, DomEventTarget target,
                                         std::string_view type) {
    return (type == "touchstart" || type == "touchmove" || type == "wheel" ||
            type == "mousewheel") &&
           dom_top_level_target(engine, target);
}

/**
 * A family whose listeners make their element a hit target (`listen_dom_pointer`): pointer
 * events, file drags (sourced while a type is listened) and touches, `Family` naming its
 * `DomInput` registry. `on` adds one
 * listener, false for a duplicate; `set_handler` is `target.on<type> = callback`, an empty
 * callback removing the handler. `on_dom_<family>`, `off_dom_<family>` and
 * `set_dom_<family>_handler` name them for generated code.
 */
template <auto Family> struct DomHitTestedListeners {
    using Callback =
        typename std::remove_reference_t<decltype(std::declval<DomInput&>().*Family)>::Callback;

    static bool on(Engine& engine, DomEventTarget target, std::string type, std::size_t identity,
                   Callback callback, bool capture = false, bool once = false,
                   std::optional<bool> passive = std::nullopt, ListenerLeasePtr lease = {}) {
        const bool resolved_passive =
            passive.value_or(dom_listener_passive_default(engine, target, type));
        return (listen_dom_pointer(engine, target, type).*Family)
            .add(target, std::move(type), identity, std::move(callback), capture, once,
                 resolved_passive, std::move(lease));
    }
    static void off(Engine& engine, DomEventTarget target, std::string type, std::size_t identity,
                    bool capture = false) {
        if (engine.dom_input)
            ((*engine.dom_input).*Family).remove(target, std::move(type), identity, capture);
    }
    static void set_handler(Engine& engine, DomEventTarget target, std::string type,
                            Callback callback) {
        if (callback)
            listen_dom_pointer(engine, target, type);
        else if (!engine.dom_input)
            return;
        const bool passive = dom_listener_passive_default(engine, target, type);
        ((*engine.dom_input).*Family)
            .set_handler(target, std::move(type), std::move(callback), passive);
    }
};
using DomPointerListeners = DomHitTestedListeners<&DomInput::pointer>;
using DomDragListeners = DomHitTestedListeners<&DomInput::drag>;
using DomTouchListeners = DomHitTestedListeners<&DomInput::touch>;

template <typename... Arguments> bool on_dom_pointer(Arguments&&... arguments) {
    return DomPointerListeners::on(std::forward<Arguments>(arguments)...);
}
template <typename... Arguments> void off_dom_pointer(Arguments&&... arguments) {
    DomPointerListeners::off(std::forward<Arguments>(arguments)...);
}
inline void set_dom_pointer_handler(Engine& engine, DomEventTarget target, std::string type,
                                    DomPointerListeners::Callback callback) {
    DomPointerListeners::set_handler(engine, target, std::move(type), std::move(callback));
}
template <typename... Arguments> bool on_dom_drag(Arguments&&... arguments) {
    return DomDragListeners::on(std::forward<Arguments>(arguments)...);
}
template <typename... Arguments> void off_dom_drag(Arguments&&... arguments) {
    DomDragListeners::off(std::forward<Arguments>(arguments)...);
}
inline void set_dom_drag_handler(Engine& engine, DomEventTarget target, std::string type,
                                 DomDragListeners::Callback callback) {
    DomDragListeners::set_handler(engine, target, std::move(type), std::move(callback));
}
template <typename... Arguments> bool on_dom_touch(Arguments&&... arguments) {
    return DomTouchListeners::on(std::forward<Arguments>(arguments)...);
}
template <typename... Arguments> void off_dom_touch(Arguments&&... arguments) {
    DomTouchListeners::off(std::forward<Arguments>(arguments)...);
}
inline void set_dom_touch_handler(Engine& engine, DomEventTarget target, std::string type,
                                  DomTouchListeners::Callback callback) {
    DomTouchListeners::set_handler(engine, target, std::move(type), std::move(callback));
}

inline bool on_dom_keyboard(Engine& engine, DomEventTarget target, std::string type,
                            std::size_t identity,
                            DomEventListeners<PlatformKeyboardEvent>::Callback callback,
                            bool capture = false, bool once = false, bool passive = false,
                            ListenerLeasePtr lease = {}) {
    return listen_dom_keyboard(engine, type)
        .keyboard.add(target, std::move(type), identity, std::move(callback), capture, once,
                      passive, std::move(lease));
}

/** `target.on<type> = callback`; an empty callback removes the handler. */
inline void set_dom_keyboard_handler(Engine& engine, DomEventTarget target, std::string type,
                                     DomEventListeners<PlatformKeyboardEvent>::Callback callback) {
    if (callback)
        listen_dom_keyboard(engine, type);
    else if (!engine.dom_input)
        return;
    engine.dom_input->keyboard.set_handler(target, std::move(type), std::move(callback));
}

inline void off_dom_keyboard(Engine& engine, DomEventTarget target, std::string type,
                             std::size_t identity, bool capture = false) {
    if (engine.dom_input)
        engine.dom_input->keyboard.remove(target, std::move(type), identity, capture);
}

inline bool on_dom_transition(Engine& engine, DomEventTarget target, std::string type,
                              std::size_t identity,
                              DomEventListeners<PlatformTransitionEvent>::Callback callback,
                              bool capture = false, bool once = false, bool passive = false,
                              ListenerLeasePtr lease = {}) {
    return listen_dom_type(engine, type)
        .transition.add(target, std::move(type), identity, std::move(callback), capture, once,
                        passive, std::move(lease));
}

inline void off_dom_transition(Engine& engine, DomEventTarget target, std::string type,
                               std::size_t identity, bool capture = false) {
    if (engine.dom_input)
        engine.dom_input->transition.remove(target, std::move(type), identity, capture);
}

inline bool on_dom_storage(Engine& engine, DomEventTarget target, std::string type,
                           std::size_t identity,
                           DomEventListeners<PlatformStorageEvent>::Callback callback,
                           bool capture = false, bool once = false, bool passive = false,
                           ListenerLeasePtr lease = {}) {
    return dom_input(engine).storage.add(target, std::move(type), identity, std::move(callback),
                                         capture, once, passive, std::move(lease));
}

inline void off_dom_storage(Engine& engine, DomEventTarget target, std::string type,
                            std::size_t identity, bool capture = false) {
    if (engine.dom_input)
        engine.dom_input->storage.remove(target, std::move(type), identity, capture);
}

inline void dispatch_dom_storage(Engine& engine, const PlatformStorageEvent& event) {
    if (engine.dom_input)
        engine.dom_input->storage.dispatch(
            event, [](auto& callback, const auto& payload) { callback(payload); }, &engine);
}

template <typename Event>
[[nodiscard]] Event dom_event(Event payload, std::string type, std::vector<DomEventTarget> path,
                              bool bubbles = true, bool cancelable = true,
                              std::optional<DomEventTarget> related = std::nullopt) {
    if (path.empty())
        throw std::logic_error("DOM events require a target.");
    payload.default_prevented = payload.default_prevented.detached();
    // A display prepares events too: their state belongs to no realm's collector.
    payload.dom = stamped_event_state(std::make_shared<DomEventState>());
    payload.dom->type = std::move(type);
    payload.dom->target = path.front();
    payload.dom->path = std::move(path);
    payload.dom->bubbles = bubbles;
    payload.dom->cancelable = cancelable;
    payload.dom->related_target = related;
    return payload;
}

/** HTML page-transition dispatch uses the legacy Document target override.
 * Native Window teardown discards the page; no session-history cache retains it. */
[[nodiscard]] inline PlatformMouseEvent window_pagehide_event() {
    auto event = dom_event(PlatformMouseEvent{}, "pagehide", {DomEventTarget::window()});
    event.dom->target_override = DomEventTarget::document();
    event.dom->persisted = false;
    event.dom->composed = false;
    return event;
}

/** HTML's beforeunload shares the override; it does not bubble, and native close has no prompt to cancel. */
[[nodiscard]] inline PlatformMouseEvent window_beforeunload_event() {
    auto event = dom_event(PlatformMouseEvent{}, "beforeunload", {DomEventTarget::window()}, false);
    event.dom->target_override = DomEventTarget::document();
    event.dom->composed = false;
    return event;
}

/** HTML unloads a document with beforeunload, then pagehide; `invoke` runs each listener. */
template <typename Invoke> void dispatch_page_lifecycle(Engine& engine, Invoke&& invoke) {
    if (!engine.dom_input)
        return;
    for (const auto& event : {window_beforeunload_event(), window_pagehide_event()})
        engine.dom_input->pointer.dispatch(event, invoke, &engine);
}

template <typename Event> [[nodiscard]] js::Nullable<bool> dom_event_persisted(const Event& event) {
    const auto persisted = dom_event_state(event).persisted;
    if (!persisted.has_value())
        return std::nullopt;
    return *persisted;
}

inline void dispatch_dom_pointer(Engine& engine, const PlatformMouseEvent& event) {
    if (!engine.dom_input)
        return;
    if (engine.dom_input->pointer_sink)
        engine.dom_input->pointer_sink(event);
    else
        engine.dom_input->pointer.dispatch(
            event, [](auto& callback, const auto& payload) { callback(payload); }, &engine);
}

/** Trusted pointer input records its pointer before listeners run: the mouse's
 * active buttons state, or a touch contact, whose pointerdown implicitly
 * captures it to its target element. */
inline void dom_pointer_dispatching(DomPointerCaptures& captures, const PlatformMouseEvent& event) {
    const auto& state = *event.dom;
    if (!state.type.starts_with("pointer"))
        return;
    const std::lock_guard lock(captures.mutex);
    if (event.pointer_type == "mouse") {
        captures.active[event.pointer_id] = event.buttons != 0;
        return;
    }
    if (state.type != "pointerdown")
        return;
    captures.active[event.pointer_id] = true;
    if (state.target.kind == DomEventTargetKind::Element ||
        state.target.kind == DomEventTargetKind::Canvas)
        captures.pending[event.pointer_id] = state.target;
}

/** Implicit release: a pointer's pending capture ends after its pointerup or
 * pointercancel, and a touch contact stops being an active pointer. */
inline void dom_pointer_dispatched(DomPointerCaptures& captures, const PlatformMouseEvent& event) {
    const auto& type = event.dom->type;
    if (type != "pointerup" && type != "pointercancel")
        return;
    const std::lock_guard lock(captures.mutex);
    captures.pending.erase(event.pointer_id);
    if (event.pointer_type != "mouse")
        captures.active.erase(event.pointer_id);
}

/** One physical input transaction. Only native payloads cross threads. The
 * display checks completion between frames, so callbacks can request layout
 * without deadlocking behind a synchronous input acknowledgement. */
/**
 * The state a prepared event has while the program sees it. The display that
 * prepared it shares the prepared one, and could end there the lease an event
 * the program keeps holds: the program gets a state of its own.
 */
class ProgramEventState {
public:
    explicit ProgramEventState(std::shared_ptr<DomEventState>& dom)
        : dom_(dom),
          prepared_(dom ? std::exchange(dom, js::make_gc_shared<DomEventState>(*dom)) : nullptr) {}
    ProgramEventState(const ProgramEventState&) = delete;
    ProgramEventState& operator=(const ProgramEventState&) = delete;
    ~ProgramEventState() {
        if (prepared_) {
            prepared_->default_prevented = dom_->default_prevented;
            dom_ = std::move(prepared_);
        }
    }

private:
    std::shared_ptr<DomEventState>& dom_;
    std::shared_ptr<DomEventState> prepared_;
};

struct DomEventBatch {
private:
    struct Dispatched {
        std::shared_ptr<DomPointerCaptures> captures;
        const PlatformMouseEvent& event;
        ~Dispatched() { dom_pointer_dispatched(*captures, event); }
    };

public:
    using Payload = std::variant<PlatformMouseEvent, PlatformKeyboardEvent, PlatformTransitionEvent,
                                 PlatformDragEvent, PlatformGamepadEvent, PlatformTouchEvent>;
    struct Entry {
        Payload payload;
        bool controls_default = false;
        /** The Touch.identifier whose tap this event belongs to: skipped once a listener
         * canceled that touch's touchstart or touchend. */
        std::optional<double> tap{};
    };
    std::vector<Entry> events;
    bool default_prevented = false;
    /** The pointers, touch contacts included, this batch ends. */
    std::vector<double> released_pointers;
    /** Whether dispatch skipped a canceled touch's tap. */
    bool tap_withheld = false;
    bool primary_touch = false;
    std::atomic<bool> completed = false;

    template <typename Event> void add(Event event, bool controls_default = false) {
        events.push_back({std::move(event), controls_default});
    }
    /** Another prepared batch's events and releases, after this one's. */
    void append(DomEventBatch&& other) {
        events.insert(events.end(), std::make_move_iterator(other.events.begin()),
                      std::make_move_iterator(other.events.end()));
        released_pointers.insert(released_pointers.end(), other.released_pointers.begin(),
                                 other.released_pointers.end());
    }
    template <typename Invoke> void dispatch(Engine& engine, Invoke&& invoke) {
        struct Complete {
            DomEventBatch& batch;
            ~Complete() { batch.completed.store(true, std::memory_order_release); }
        } complete{*this};
        for (auto& entry : events) {
            if (entry.tap && engine.dom_input &&
                engine.dom_input->canceled_taps.contains(*entry.tap)) {
                tap_withheld = true;
                continue;
            }
            std::visit(
                [&](auto& event) {
                    if (engine.dom_input) {
                        const ProgramEventState program_state(event.dom);
                        using PayloadType = std::decay_t<decltype(event)>;
                        if constexpr (std::is_same_v<PayloadType, PlatformMouseEvent>) {
                            const auto& type = event.dom->type;
                            auto& suppressed = engine.dom_input->suppress_compatibility_mouse;
                            if (primary_touch && suppressed.contains(event.pointer_id))
                                default_prevented = true;
                            if (suppressed.contains(event.pointer_id) &&
                                (type == "mousedown" || type == "mouseup" || type == "mousemove"))
                                return;
                            Dispatched dispatched{engine.dom_input->pointer_captures, event};
                            dom_pointer_dispatching(*dispatched.captures, event);
                            engine.dom_input->pointer.dispatch(event, invoke, &engine);
                            if (type == "pointerdown" && event.default_prevented)
                                suppressed.insert(event.pointer_id);
                        } else if constexpr (std::is_same_v<PayloadType, PlatformTransitionEvent>)
                            engine.dom_input->transition.dispatch(event, invoke, &engine);
                        else if constexpr (std::is_same_v<PayloadType, PlatformDragEvent>) {
                            engine.dom_input->drag.dispatch(event, invoke, &engine);
                            if (event.acceptance)
                                event.acceptance->store(event.default_prevented,
                                                        std::memory_order_release);
                        } else if constexpr (std::is_same_v<PayloadType, PlatformGamepadEvent>)
                            engine.dom_input->gamepad.dispatch(event, invoke, &engine);
                        else if constexpr (std::is_same_v<PayloadType, PlatformTouchEvent>) {
                            engine.dom_input->touch.dispatch(event, invoke, &engine);
                            event.lists = {};
                            const auto& type = event.dom->type;
                            if (event.default_prevented &&
                                (type == "touchstart" || type == "touchend"))
                                for (const auto& point : event.changed_touches)
                                    engine.dom_input->canceled_taps.insert(point.identifier);
                        } else
                            engine.dom_input->keyboard.dispatch(event, invoke, &engine);
                    }
                    if (entry.controls_default && event.default_prevented)
                        default_prevented = true;
                },
                entry.payload);
        }
        if (engine.dom_input)
            for (const auto id : released_pointers) {
                engine.dom_input->suppress_compatibility_mouse.erase(id);
                engine.dom_input->canceled_taps.erase(dom_touch_identifier(id));
            }
    }
    void dispatch(Engine& engine) {
        dispatch(engine, [](auto& callback, const auto& event) { callback(event); });
    }
    [[nodiscard]] bool ready() const { return completed.load(std::memory_order_acquire); }
};

inline void dispatch_dom_batch(Engine& engine, const std::shared_ptr<DomEventBatch>& batch) {
    if (engine.dom_input && engine.dom_input->batch_sink)
        engine.dom_input->batch_sink(batch);
    else
        batch->dispatch(engine);
}

inline std::vector<DomEventTarget> dom_canvas_path() {
    return {DomEventTarget::canvas(), DomEventTarget::document(), DomEventTarget::window()};
}

inline Engine& dom_target_owner(DomEventTargetValue value) {
    if (!value.engine)
        throw std::logic_error("An event target has no owning document.");
    if (value.owner_lifetime.expired())
        throw std::logic_error("The event target's owning document has expired.");
    return *value.engine;
}

/** Weak collections distinguish targets without extending their document's lifetime. */
inline js::WeakIdentity dom_target_weak_identity(DomEventTargetValue value) {
    if (value.element)
        return value.element;
    auto& engine = dom_target_owner(value);
    return engine.dom_targets.identities.at(dom_target_identity_key(value.target));
}

namespace js {
/** A DOM target a dynamic value holds (a synthetic event's relatedTarget): its identity alone. */
template <> struct JsonNativeBox<DomEventTargetValue> final : JsonNativeObject {
    DomEventTargetValue value;
    explicit JsonNativeBox(DomEventTargetValue source) : value(std::move(source)) {}
    JsonValue get(std::string_view) const override { return {}; }
    bbl::js::Array<std::string> own_keys() const override { return {}; }
    const std::type_info& type() const override { return typeid(DomEventTargetValue); }
    const void* identity() const override { return dom_target_weak_identity(value).lock().get(); }
    void gc_trace(const TraceVisitor& visitor) const override { visitor(value); }
};

[[nodiscard]] inline JsonValue json_value(const DomEventTargetValue& value) {
    return JsonValue::from_native(value);
}
} // namespace js

inline Engine& dom_window_owner(DomEventTargetValue value) {
    auto& engine = dom_target_owner(value);
    if (value.target.kind != DomEventTargetKind::Window)
        throw std::runtime_error("This property requires a Window target.");
    return engine;
}

template <typename Storage> Storage& dom_window_property(DomEventTargetValue value) {
    static const int key = 0;
    auto& storage = dom_window_owner(value).dom_targets.properties[&key];
    if (!storage)
        storage = std::make_shared<Storage>();
    return *static_cast<Storage*>(storage.get());
}

inline js::Nullable<DomEventTargetValue> dom_owner_document(DomEventTargetValue value) {
    auto& engine = dom_target_owner(value);
    if (value.target.kind == DomEventTargetKind::Window)
        throw std::runtime_error("ownerDocument requires a Node target.");
    if (value.target.kind == DomEventTargetKind::Document)
        return {};
    return dom_target_value(engine, DomEventTarget::document());
}

inline Engine& dom_document_owner(DomEventTargetValue value) {
    auto& engine = dom_target_owner(value);
    if (value.target.kind != DomEventTargetKind::Document)
        throw std::runtime_error("This property requires a Document target.");
    return engine;
}

inline DomEventTargetValue dom_document_window(DomEventTargetValue value) {
    return dom_target_value(dom_document_owner(value), DomEventTarget::window());
}

inline DomEventTargetValue dom_window_document(DomEventTargetValue value) {
    return dom_target_value(dom_window_owner(value), DomEventTarget::document());
}

/** Event.composedPath(): the dispatch path while listeners run, else empty. */
template <typename Event>
[[nodiscard]] js::Array<DomEventTargetValue> dom_event_composed_path(const Event& event) {
    const auto& state = dom_event_state(event);
    Engine* owner = state.dispatch_engine;
    if constexpr (requires { event.payload->owner; })
        if (!owner && !event.payload->owner_lifetime.expired())
            owner = event.payload->owner;
    js::Array<DomEventTargetValue> path;
    if (!state.dispatching || !owner)
        return path;
    for (const auto& target : state.path)
        path.push_back(dom_target_value(*owner, target));
    return path;
}

/** The retained element a target names, invalid for Document, Window and text targets. */
inline UiElementRef dom_target_retained_element(const DomEventTargetValue& value) {
    const auto& engine = dom_target_owner(value);
    auto element = dom_target_node(engine, value);
    if (element.value == invalid_handle)
        return element;
    const auto& tag = handle_at(engine.ui_elements, element).tag;
    return tag.empty() || tag.front() == '#' ? UiElementRef{} : element;
}

inline UiElementRef dom_target_element(const DomEventTargetValue& value) {
    const auto element = dom_target_retained_element(value);
    if (element.value == invalid_handle)
        throw std::runtime_error("The event target is not an Element of its owning document.");
    return element;
}

#if BBLITE_HAS_UI
inline bool dom_target_has_tag(DomEventTargetValue value, std::string_view tag) {
    if (value.target.kind == DomEventTargetKind::Canvas)
        return tag == "canvas";
    const auto element = dom_target_retained_element(value);
    return element.value != invalid_handle &&
           dom_target_owner(value).ui_elements[element.value].tag == tag;
}

inline bool dom_target_has_tag(const js::Nullable<DomEventTargetValue>& value,
                               std::string_view tag) {
    return value.has_value() && dom_target_has_tag(*value, tag);
}

/** `instanceof Element`, or `HTMLElement` when `html`: static SVG markup is in the SVG namespace. */
inline bool dom_target_is_element(DomEventTargetValue value, bool html) {
    if (value.target.kind == DomEventTargetKind::Canvas)
        return true;
    const auto element = dom_target_retained_element(value);
    if (element.value == invalid_handle)
        return false;
    const auto& record = dom_target_owner(value).ui_elements[element.value];
    return !html || (!record.svg_namespace &&
                     (record.markup_owner.value == invalid_handle ||
                      (record.tag != "svg" && record.tag != "path" && record.tag != "rect")));
}

inline bool dom_target_is_element(const js::Nullable<DomEventTargetValue>& value, bool html) {
    return value.has_value() && dom_target_is_element(*value, html);
}

inline bool dom_target_is_svg(DomEventTargetValue value) {
    return dom_target_is_element(value, false) && !dom_target_is_element(value, true);
}

inline bool dom_target_is_svg(const js::Nullable<DomEventTargetValue>& value) {
    return value.has_value() && dom_target_is_svg(*value);
}

/** isContentEditable of an element target; the render canvas a page does not retain has no
 * contenteditable state. */
inline bool dom_target_is_content_editable(DomEventTargetValue value) {
    if (value.target.kind == DomEventTargetKind::Canvas &&
        dom_target_retained_element(value).value == invalid_handle)
        return false;
    return ui_is_content_editable(dom_target_owner(value), dom_target_element(value));
}

/**
 * `Node.isConnected`: the Document is; an element is when its tree reaches the document; the
 * page's own canvas, retained by no element, is. The Window is no Node.
 */
inline bool dom_target_is_connected(DomEventTargetValue value) {
    if (value.target.kind == DomEventTargetKind::Window)
        return false;
    if (value.target.kind == DomEventTargetKind::Document)
        return true;
    const auto element = dom_target_retained_element(value);
    return element.value == invalid_handle ? value.target.kind == DomEventTargetKind::Canvas
                                           : ui_is_connected(dom_target_owner(value), element);
}

/** `instanceof Node`: the Document, the canvas and retained elements and text, not the Window. */
inline bool dom_target_is_node(DomEventTargetValue value) {
    if (value.target.kind != DomEventTargetKind::Element)
        return value.target.kind != DomEventTargetKind::Window;
    return dom_target_node(dom_target_owner(value), value).value != invalid_handle;
}

inline bool dom_target_is_node(const js::Nullable<DomEventTargetValue>& value) {
    return value.has_value() && dom_target_is_node(*value);
}

/** `ancestor.contains(target)`: Document, Window and other documents' nodes are never contained. */
inline bool dom_target_within(Engine& engine, UiElementHandle ancestor,
                              const js::Nullable<DomEventTargetValue>& value) {
    if (!value.has_value() || value->engine != &engine)
        return false;
    return ui_contains(engine, ancestor, dom_target_retained_element(*value));
}
#endif

inline std::vector<DomEventTarget> dom_ui_path(const Engine& engine, UiElementHandle target) {
    std::vector<DomEventTarget> path;
    bool attached_to_root = false;
    while (target.value != invalid_handle) {
        const auto& record = handle_at(engine.ui_elements, target);
        path.push_back(DomEventTarget::node(target));
        attached_to_root = record.attached_to_root;
        target = ui_tree_parent(record);
    }
    if (attached_to_root) {
        path.push_back(DomEventTarget::document());
        path.push_back(DomEventTarget::window());
    }
    return path;
}

/** WebIDL `long` conversion of a pointerId argument. */
inline double dom_pointer_id(double value) { return static_cast<double>(js::to_int32(value)); }

/** Node.isConnected of an element that can hold pointer capture; the engine canvas always is. */
inline bool dom_capture_target_connected(const Engine& engine, DomEventTarget target) {
    if (target.kind == DomEventTargetKind::Canvas)
        return true;
    if (target.kind != DomEventTargetKind::Element)
        return false;
    return dom_target_current(engine, target) &&
           ui_is_connected(engine, {target.element, target.generation});
}

/** The event path of a pointer capture target, or the Document's once it left the tree. */
inline std::vector<DomEventTarget> dom_capture_path(const Engine& engine, DomEventTarget target) {
    if (target.kind == DomEventTargetKind::Canvas)
        return dom_canvas_path();
    if (!dom_capture_target_connected(engine, target))
        return {DomEventTarget::document(), DomEventTarget::window()};
    return dom_ui_path(engine, {target.element, target.generation});
}

namespace detail {
/** The capture state of an element's document, with the pointer named by `pointer_id`. */
struct PointerCaptureCall {
    Engine& engine;
    DomPointerCaptures& captures;
    std::unique_lock<std::mutex> lock;
    DomEventTarget target;
    double pointer_id;
    bool active_buttons;
};

inline PointerCaptureCall pointer_capture_call(DomEventTargetValue value, double pointer_id,
                                               std::string_view method) {
    auto& engine = dom_target_owner(value);
    if (value.target.kind != DomEventTargetKind::Element &&
        value.target.kind != DomEventTargetKind::Canvas)
        std::rethrow_exception(js::make_error("TypeError", "Illegal invocation"));
    auto& captures = *dom_input(engine).pointer_captures;
    std::unique_lock lock(captures.mutex);
    const auto id = dom_pointer_id(pointer_id);
    const auto pointer = captures.active.find(id);
    if (pointer == captures.active.end())
        throw js::make_dom_exception("Failed to execute '" + std::string(method) +
                                         "' on 'Element': No active pointer with the given id "
                                         "is found.",
                                     "NotFoundError");
    // A pending target that left the tree no longer holds the pointer.
    if (const auto pending = captures.pending.find(id);
        pending != captures.pending.end() && !dom_capture_target_connected(engine, pending->second))
        captures.pending.erase(pending);
    return {engine, captures, std::move(lock), value.target, id, pointer->second};
}
} // namespace detail

/**
 * Element.setPointerCapture: NotFoundError for an inactive pointer,
 * InvalidStateError for a disconnected element or while the pointer is locked;
 * a pointer without pressed buttons is left uncaptured. The capture targets the
 * pointer's events from its next one (`dom_process_pointer_capture`).
 */
inline void dom_set_pointer_capture(DomEventTargetValue value, double pointer_id) {
    auto call = detail::pointer_capture_call(value, pointer_id, "setPointerCapture");
    if (!dom_capture_target_connected(call.engine, call.target))
        throw js::make_dom_exception("Failed to execute 'setPointerCapture' on 'Element': The "
                                     "element is not connected.",
                                     "InvalidStateError");
    if (call.engine.pointer_locked)
        throw js::make_dom_exception("Failed to execute 'setPointerCapture' on 'Element': The "
                                     "pointer is locked.",
                                     "InvalidStateError");
    if (call.active_buttons)
        call.captures.pending[call.pointer_id] = call.target;
}

/** Element.releasePointerCapture: NotFoundError for an inactive pointer; another element's capture stays. */
inline void dom_release_pointer_capture(DomEventTargetValue value, double pointer_id) {
    auto call = detail::pointer_capture_call(value, pointer_id, "releasePointerCapture");
    const auto pending = call.captures.pending.find(call.pointer_id);
    if (pending != call.captures.pending.end() && pending->second == call.target)
        call.captures.pending.erase(pending);
}

/** Element.hasPointerCapture: whether the element is the pointer's pending capture target. */
inline bool dom_has_pointer_capture(DomEventTargetValue value, double pointer_id) {
    auto& engine = dom_target_owner(value);
    const auto pending =
        dom_input(engine).pointer_captures->pending_target(dom_pointer_id(pointer_id));
    return pending == value.target && dom_capture_target_connected(engine, *pending);
}

/** Which boundary events a pointer's move fires: both families (the mouse's only for a primary
 * pointer), a touch contact's pointer events, or its tap's compatibility mouse events. */
enum class DomBoundaryEvents { PointerAndMouse, Pointer, Mouse };

/** A boundary event has its own target and path. Sharing a parent does not
 * create a second parent enter/leave event, while over/out still bubble. */
inline void
append_dom_pointer_boundary(DomEventBatch& batch, const PlatformMouseEvent& payload,
                            const std::vector<DomEventTarget>& previous,
                            const std::vector<DomEventTarget>& next,
                            DomBoundaryEvents events = DomBoundaryEvents::PointerAndMouse) {
    if (previous == next)
        return;
    const bool pointer = events != DomBoundaryEvents::Mouse;
    const bool mouse = events != DomBoundaryEvents::Pointer && payload.is_primary;
    const auto previous_target = previous.empty() ? std::nullopt : std::optional{previous.front()};
    const auto next_target = next.empty() ? std::nullopt : std::optional{next.front()};
    std::size_t old_count = previous.size(), new_count = next.size();
    while (old_count && new_count && previous[old_count - 1] == next[new_count - 1]) {
        --old_count;
        --new_count;
    }
    if (previous_target) {
        if (pointer)
            batch.add(dom_event(payload, "pointerout", previous, true, true, next_target));
        if (mouse)
            batch.add(dom_event(payload, "mouseout", previous, true, true, next_target));
        for (std::size_t index = 0; index < old_count; ++index) {
            if (previous[index].kind == DomEventTargetKind::Document ||
                previous[index].kind == DomEventTargetKind::Window)
                continue;
            const std::vector<DomEventTarget> path(
                previous.begin() + static_cast<std::ptrdiff_t>(index), previous.end());
            if (pointer)
                batch.add(dom_event(payload, "pointerleave", path, false, false, next_target));
            if (mouse)
                batch.add(dom_event(payload, "mouseleave", path, false, false, next_target));
        }
    }
    if (next_target) {
        if (pointer)
            batch.add(dom_event(payload, "pointerover", next, true, true, previous_target));
        if (mouse)
            batch.add(dom_event(payload, "mouseover", next, true, true, previous_target));
        for (std::size_t index = new_count; index > 0; --index) {
            if (next[index - 1].kind == DomEventTargetKind::Document ||
                next[index - 1].kind == DomEventTargetKind::Window)
                continue;
            const std::vector<DomEventTarget> path(
                next.begin() + static_cast<std::ptrdiff_t>(index - 1), next.end());
            if (pointer)
                batch.add(dom_event(payload, "pointerenter", path, false, false, previous_target));
            if (mouse)
                batch.add(dom_event(payload, "mouseenter", path, false, false, previous_target));
        }
    }
}

/** gotpointercapture and lostpointercapture bubble and cannot be canceled. */
inline void append_dom_capture_event(const Engine& engine, DomEventBatch& batch,
                                     const PlatformMouseEvent& payload, std::string type,
                                     DomEventTarget target) {
    batch.add(dom_event(payload, std::move(type), dom_capture_path(engine, target), true, false));
}

/**
 * Pointer Events' "process pending pointer capture" ahead of a pointer's
 * event: lostpointercapture at the previous override (the Document once it
 * left the tree), then gotpointercapture at the pending target, which becomes
 * the override. Returns the override's path, which the event then targets.
 */
inline std::optional<std::vector<DomEventTarget>>
dom_process_pointer_capture(Engine& engine, DomEventBatch& batch,
                            const PlatformMouseEvent& payload) {
    auto& input = dom_input(engine);
    auto pending = input.pointer_captures->pending_target(payload.pointer_id);
    if (pending && !dom_capture_target_connected(engine, *pending))
        pending.reset();
    const auto found = input.capture_overrides.find(payload.pointer_id);
    const auto current =
        found == input.capture_overrides.end() ? std::nullopt : std::optional{found->second};
    if (current && current != pending)
        append_dom_capture_event(engine, batch, payload, "lostpointercapture", *current);
    if (pending && pending != current)
        append_dom_capture_event(engine, batch, payload, "gotpointercapture", *pending);
    if (!pending) {
        if (found != input.capture_overrides.end())
            input.capture_overrides.erase(found);
        return std::nullopt;
    }
    input.capture_overrides.insert_or_assign(payload.pointer_id, *pending);
    return dom_capture_path(engine, *pending);
}

/** Implicit release after pointerup or pointercancel: the realm clears the
 * pending capture once that event ran, and lostpointercapture follows it. */
inline bool dom_release_pointer_capture_after(Engine& engine, DomEventBatch& batch,
                                              const PlatformMouseEvent& payload) {
    auto& input = dom_input(engine);
    const auto found = input.capture_overrides.find(payload.pointer_id);
    if (found == input.capture_overrides.end())
        return false;
    const auto target = found->second;
    input.capture_overrides.erase(found);
    append_dom_capture_event(engine, batch, payload, "lostpointercapture", target);
    return true;
}

enum class DomPointerAction { Move, Down, Up, Wheel, Leave, Cancel };

/** Whether a click may target `target`: an element or the canvas the UI lets activate. */
inline bool dom_activates(const DomInput& input, DomEventTarget target) {
    return (target.kind == DomEventTargetKind::Element ||
            target.kind == DomEventTargetKind::Canvas) &&
           (!input.can_activate || input.can_activate(target));
}

inline UiElementHandle dom_hover_element(const Engine& engine,
                                         const std::vector<DomEventTarget>& path) {
    return !path.empty() && path.front().kind == DomEventTargetKind::Element
               ? ui_element_handle_at(engine, path.front().element)
               : UiElementHandle{};
}

inline void remember_dom_mouse(Engine& engine, const PlatformMouseEvent& payload) {
    auto& input = *engine.dom_input;
    const auto& path = input.hover_path;
    if (!input.hit_test || path.empty() || payload.buttons != 0 || engine.pointer_locked) {
        input.hover_mouse.reset();
        return;
    }
    auto& mouse = input.hover_mouse.emplace(payload);
    mouse.button = -1;
    mouse.movement_x = mouse.movement_y = 0;
}

/** Re-hit a stationary mouse against completed layout. No move or activation
 * is implied. Pointer boundary events precede compatibility mouse events. */
inline void refresh_dom_mouse_hover(Engine& engine) {
    if (!engine.dom_input || engine.pointer_locked)
        return;
    auto& input = *engine.dom_input;
    if (!input.hover_mouse || !input.hit_test || input.hover_path.empty())
        return;
    const auto& mouse = *input.hover_mouse;
    if (input.capture_overrides.contains(mouse.pointer_id) || input.scrollbar_press)
        return;
    auto path = input.hit_path(mouse.client_x, mouse.client_y);
    auto& previous = input.hover_path;
    if (previous.front().kind == DomEventTargetKind::Element) {
        // Never send an exit to the new occupant of a retired slot.
        if (!dom_target_current(engine, previous.front()))
            previous.clear();
        else if (!path.empty() && previous.front() == path.front()) {
            previous = std::move(path);
            return;
        } else
            previous = dom_ui_path(engine, dom_hover_element(engine, previous));
    }
    if (previous == path)
        return;
    auto batch = std::make_shared<DomEventBatch>();
    for (auto events : {DomBoundaryEvents::Pointer, DomBoundaryEvents::Mouse})
        append_dom_pointer_boundary(*batch, mouse, previous, path, events);
    previous = std::move(path);
    dispatch_dom_batch(engine, batch);
}

/** Mouse input over `path` (the hit test). A captured pointer's events, its
 * compatibility mouse events and its hover follow the capture target until the
 * capture ends; boundary events then reach the pointer's position. */
inline std::shared_ptr<DomEventBatch> dom_pointer_input(Engine& engine, DomPointerAction action,
                                                        PlatformMouseEvent payload,
                                                        std::vector<DomEventTarget> path,
                                                        bool scrollbar = false) {
    auto batch = std::make_shared<DomEventBatch>();
    auto& input = dom_input(engine);
    // Native scrollbar drags consume motion. Release reaches the press owner
    // even outside the bar, without arming click or applying pointer capture.
    if (input.scrollbar_press && action == DomPointerAction::Move)
        return batch;
    const bool scrollbar_release =
        input.scrollbar_press && action == DomPointerAction::Up && payload.button == 0;
    if (action == DomPointerAction::Cancel || action == DomPointerAction::Leave)
        input.hover_mouse.reset();
    if (action == DomPointerAction::Cancel)
        input.scrollbar_press.reset();
    // The click count `payload.detail` carries is mousedown's, mouseup's and
    // click's alone; pointer, capture and boundary events read 0.
    const double clicks = std::exchange(payload.detail, 0.0);
    if (action == DomPointerAction::Leave)
        path.clear();
    auto target = path;
    if (scrollbar_release) {
        const auto owner = *input.scrollbar_press;
        input.scrollbar_press.reset();
        if (owner.value != invalid_handle && owner == ui_element_handle_at(engine, owner.value))
            target = dom_capture_path(engine, DomEventTarget::node(owner));
        else {
            // A retired owner cannot transfer the release to a replacement in its slot.
            input.hover_path.clear();
            target = {DomEventTarget::document(), DomEventTarget::window()};
        }
    } else if (action != DomPointerAction::Wheel && action != DomPointerAction::Leave) {
        if (auto captured = dom_process_pointer_capture(engine, *batch, payload)) {
            target = std::move(*captured);
            scrollbar = false;
        }
    }
    const bool captured_leave =
        action == DomPointerAction::Leave && input.capture_overrides.contains(payload.pointer_id);
    if (action != DomPointerAction::Wheel && action != DomPointerAction::Cancel &&
        !captured_leave) {
        append_dom_pointer_boundary(*batch, payload, input.hover_path, target);
        input.hover_path = target;
    }
    if (target.empty())
        return batch;
    const auto counted = [&] {
        auto event = payload;
        event.detail = scrollbar_release ? 0 : clicks;
        return event;
    };
    const auto add = [&](std::string type, bool controls_default = false) {
        const bool mouse = type == "mousedown" || type == "mouseup";
        batch->add(dom_event(mouse ? counted() : payload, std::move(type), target),
                   controls_default);
    };
    switch (action) {
    case DomPointerAction::Move:
        add("pointermove");
        add("mousemove");
        break;
    case DomPointerAction::Down: {
        const int mask = payload.button == 1   ? 4
                         : payload.button == 2 ? 2
                                               : 1 << static_cast<int>(payload.button);
        add(static_cast<int>(payload.buttons) == mask ? "pointerdown" : "pointermove", true);
        add("mousedown", true);
        if (payload.button == 0) {
            input.scrollbar_press.reset();
            if (scrollbar) {
                input.scrollbar_press = dom_hover_element(engine, target);
                input.pressed_path.clear();
            } else {
                input.pressed_path = target;
            }
        }
        break;
    }
    case DomPointerAction::Up: {
        const bool released = payload.buttons == 0;
        add(released ? "pointerup" : "pointermove");
        if (released && dom_release_pointer_capture_after(engine, *batch, payload)) {
            append_dom_pointer_boundary(*batch, payload, input.hover_path, path);
            input.hover_path = path;
        }
        add("mouseup");
        if (payload.button == 0 && !input.pressed_path.empty()) {
            // Click targets the nearest common inclusive ancestor of down/up.
            for (std::size_t index = 0; index < target.size(); ++index) {
                if (std::find(input.pressed_path.begin(), input.pressed_path.end(),
                              target[index]) == input.pressed_path.end())
                    continue;
                if (dom_activates(input, target[index])) {
                    target.erase(target.begin(),
                                 target.begin() + static_cast<std::ptrdiff_t>(index));
                    batch->add(dom_event(counted(), "click", target), true);
                    if (clicks == 2)
                        batch->add(dom_event(counted(), "dblclick", std::move(target)), true);
                }
                break;
            }
            input.pressed_path.clear();
        }
        if (released)
            batch->released_pointers.push_back(payload.pointer_id);
        break;
    }
    case DomPointerAction::Wheel:
        add("wheel", true);
        break;
    case DomPointerAction::Cancel:
        batch->add(dom_event(payload, "pointercancel", target, true, false));
        dom_release_pointer_capture_after(engine, *batch, payload);
        input.pressed_path.clear();
        batch->released_pointers.push_back(payload.pointer_id);
        break;
    case DomPointerAction::Leave:
        break;
    }
    if (action == DomPointerAction::Move || action == DomPointerAction::Down ||
        action == DomPointerAction::Up)
        remember_dom_mouse(engine, payload);
    return batch;
}

/** Direct touch's pointer events, which Chromium dispatches before the touch's
 * TouchEvent: its pointerdown implicitly captures the contact to its target
 * (`dom_pointer_dispatching`), so later events follow the capture target; a
 * released capture leaves them at the element under the contact. pointerup and
 * pointercancel release the capture, then the contact leaves (pointerout,
 * pointerleave). Contact identity and primary status survive motion, sibling
 * releases and cancel. Compatibility mouse events wait for a tap
 * (`append_dom_touch_tap`). */
inline std::shared_ptr<DomEventBatch> dom_touch_input(Engine& engine, DomPointerAction action,
                                                      DomTouchContact& contact) {
    auto batch = std::make_shared<DomEventBatch>();
    const auto& pointer = contact.pointer;
    batch->primary_touch = pointer.is_primary;
    if (contact.path.empty())
        return batch;
    auto path = contact.path;
    contact.target_hit = false;
    if (action != DomPointerAction::Down) {
        const auto& input = *engine.dom_input;
        if (auto captured = dom_process_pointer_capture(engine, *batch, pointer))
            path = std::move(*captured);
        else if (input.hit_test) {
            path = input.hit_path(pointer.client_x, pointer.client_y);
            contact.target_hit = !path.empty();
        }
        if (path.empty())
            path = contact.target_path;
        append_dom_pointer_boundary(*batch, pointer, contact.target_path, path,
                                    DomBoundaryEvents::Pointer);
    }
    contact.target_path = path;
    switch (action) {
    case DomPointerAction::Down:
        append_dom_pointer_boundary(*batch, pointer, {}, path, DomBoundaryEvents::Pointer);
        batch->add(dom_event(pointer, "pointerdown", path), true);
        break;
    case DomPointerAction::Move:
        batch->add(dom_event(pointer, "pointermove", path));
        break;
    case DomPointerAction::Up:
        batch->add(dom_event(pointer, "pointerup", path));
        dom_release_pointer_capture_after(engine, *batch, pointer);
        break;
    case DomPointerAction::Cancel:
        batch->add(dom_event(pointer, "pointercancel", path, true, false));
        dom_release_pointer_capture_after(engine, *batch, pointer);
        break;
    default:
        throw std::logic_error("Unsupported direct-touch action.");
    }
    if (action == DomPointerAction::Up || action == DomPointerAction::Cancel) {
        append_dom_pointer_boundary(*batch, pointer, path, {}, DomBoundaryEvents::Pointer);
        batch->released_pointers.push_back(pointer.pointer_id);
    }
    return batch;
}

/** A contact as its TouchEvents list it, at the target of its press. */
inline PlatformTouchPoint dom_touch_point(const DomTouchContact& contact) {
    const auto& pointer = contact.pointer;
    return {{.identifier = dom_touch_identifier(pointer.pointer_id),
             .client_x = pointer.client_x,
             .client_y = pointer.client_y,
             .screen_x = pointer.screen_x,
             .screen_y = pointer.screen_y,
             .force = pointer.pressure},
            contact.path.front()};
}

/**
 * The TouchEvent of the contacts `changed` selects, which Chromium dispatches
 * after their pointer events: touchstart, touchmove, touchend or touchcancel
 * (which cannot be canceled) as `action` says, one event per target, at the
 * target of each contact's press, and none while no listener names the type.
 * Its lists hold contacts in press order; `touches` those still on the
 * surface: an ending contact is only among the changed ones.
 */
template <typename Changed>
void append_dom_touch_event(DomEventBatch& batch, const DomInput& input, DomPointerAction action,
                            Changed&& changed) {
    const std::string type = action == DomPointerAction::Down   ? "touchstart"
                             : action == DomPointerAction::Up   ? "touchend"
                             : action == DomPointerAction::Move ? "touchmove"
                                                                : "touchcancel";
    if (!input.event_types.contains(type))
        return;
    const bool ending = action == DomPointerAction::Up || action == DomPointerAction::Cancel;
    std::vector<const DomTouchContact*> contacts;
    for (const auto& [key, contact] : input.touches) {
        (void)key;
        if (!contact.path.empty())
            contacts.push_back(&contact);
    }
    std::sort(contacts.begin(), contacts.end(),
              [](const auto* left, const auto* right) { return left->order < right->order; });
    std::vector<PlatformTouchPoint> touches;
    std::vector<const DomTouchContact*> targets;
    for (const auto* contact : contacts) {
        const bool change = changed(*contact);
        if (!(ending && change))
            touches.push_back(dom_touch_point(*contact));
        if (change && std::none_of(targets.begin(), targets.end(), [&](const auto* first) {
                return first->path.front() == contact->path.front();
            }))
            targets.push_back(contact);
    }
    for (std::size_t index = 0; index < targets.size(); ++index) {
        const auto& first = *targets[index];
        PlatformTouchEvent payload;
        static_cast<PlatformModifierKeys&>(payload) = first.pointer;
        for (const auto* contact : contacts)
            if (changed(*contact) && contact->path.front() == first.path.front())
                payload.changed_touches.push_back(dom_touch_point(*contact));
        payload.touches = touches;
        batch.add(dom_event(std::move(payload), type, first.path, true,
                            action != DomPointerAction::Cancel));
    }
}

/**
 * Chromium's tap, after the touchend of a contact that can still tap: the
 * compatibility mouse events at the element under it (boundary events from
 * the mouse's last element, mousemove, mousedown, mouseup), then click. A
 * canceled pointerdown withholds mousemove, mousedown and mouseup
 * (DomEventBatch::dispatch); a canceled touchstart or touchend withholds the
 * whole tap.
 */
inline void append_dom_touch_tap(Engine& engine, DomEventBatch& batch,
                                 const DomTouchContact& contact) {
    if (!contact.tap || contact.path.empty())
        return;
    auto& input = *engine.dom_input;
    auto payload = contact.pointer;
    payload.button = 0;
    payload.buttons = 0;
    auto path = contact.target_hit ? contact.target_path
                : input.hit_test   ? input.hit_path(payload.client_x, payload.client_y)
                                   : contact.path;
    if (path.empty())
        path = contact.path;
    const auto first = batch.events.size();
    append_dom_pointer_boundary(batch, payload, input.hover_path, path, DomBoundaryEvents::Mouse);
    input.hover_path = path;
    input.hover_mouse.reset();
    batch.add(dom_event(payload, "mousemove", path));
    // A tap is one click: its mousedown, mouseup and click count 1.
    auto released = payload;
    released.detail = 1;
    auto pressed = released;
    pressed.buttons = 1;
    // The press and release reached native input already; only click activates.
    batch.add(dom_event(pressed, "mousedown", path));
    batch.add(dom_event(released, "mouseup", path));
    if (dom_activates(input, path.front()))
        batch.add(dom_event(released, "click", path), true);
    for (auto entry = batch.events.begin() + static_cast<std::ptrdiff_t>(first);
         entry != batch.events.end(); ++entry)
        entry->tap = dom_touch_identifier(payload.pointer_id);
}

/** Constructed input events retain their payload and identity across copies and dispatches. */
class OwnedDomEvent {
public:
    using Kind = DomInputEventKind;
    struct Payload {
        PlatformMouseEvent event;
        Engine* owner = nullptr;
        std::weak_ptr<const int> owner_lifetime;
        /** A constructed KeyboardEvent's keys; `event` then carries the DOM state they share. */
        std::optional<PlatformKeyboardEvent> keyboard{};
    };
    OwnedDomEvent() = default;
    explicit OwnedDomEvent(PlatformMouseEvent event)
        : payload_(std::make_shared<Payload>(Payload{std::move(event), nullptr, {}})),
          dom(payload_->event.dom) {
        if (!dom)
            throw std::logic_error("An owned event requires DOM dispatch state.");
        if (dom->dispatch_engine)
            set_owner(*dom->dispatch_engine);
    }
    [[nodiscard]] const PlatformMouseEvent& event() const {
        if (!payload_)
            throw std::logic_error("The event has not been initialized.");
        return payload_->event;
    }
    [[nodiscard]] const PlatformMouseEvent& mouse() const { return event().mouse_payload(); }
    /** This event carrying a constructed KeyboardEvent's keys. */
    [[nodiscard]] OwnedDomEvent with_keyboard(PlatformKeyboardEvent keyboard) const {
        static_cast<void>(event());
        keyboard.dom = dom;
        payload_->keyboard = std::move(keyboard);
        return *this;
    }
    /** The keys of a constructed KeyboardEvent, else null. */
    [[nodiscard]] const PlatformKeyboardEvent* keyboard() const {
        static_cast<void>(event());
        return payload_->keyboard ? &*payload_->keyboard : nullptr;
    }
    /** The base Event view of this event, which shares its payload. */
    [[nodiscard]] js::BaseEventRef event_ref() const {
        return js::BaseEventRef(std::shared_ptr<const PlatformMouseEvent>(payload_, &event()));
    }
    /** This event as a MouseEvent reference, which shares its identity and state. */
    [[nodiscard]] js::EventRef<const PlatformMouseEvent> mouse_ref() const {
        return js::EventRef<const PlatformMouseEvent>(
            std::shared_ptr<const PlatformMouseEvent>(payload_, &mouse()));
    }
    /** This constructed KeyboardEvent as a reference, which shares its identity and state. */
    [[nodiscard]] js::EventRef<const PlatformKeyboardEvent> keyboard_ref() const {
        const auto* keys = keyboard();
        if (!keys)
            throw std::logic_error("The event is not a KeyboardEvent.");
        return js::EventRef<const PlatformKeyboardEvent>(
            std::shared_ptr<const PlatformKeyboardEvent>(payload_, keys));
    }
    void prevent_default() const { event().prevent_default(); }
    void stop_propagation() const { event().stop_propagation(); }
    void stop_immediate_propagation() const { event().stop_immediate_propagation(); }
    [[nodiscard]] bool is_default_prevented() const { return event().is_default_prevented(); }
    [[nodiscard]] const void* identity() const { return dom.get(); }
    [[nodiscard]] bool operator==(const OwnedDomEvent& other) const {
        return identity() == other.identity();
    }
    [[nodiscard]] bool operator==(const PlatformEventFlags& other) const {
        return dom == other.dom;
    }
    [[nodiscard]] bool operator==(const js::BaseEventRef& other) const { return dom == other.dom; }
    template <typename T> [[nodiscard]] bool operator==(const js::EventRef<T>& other) const {
        return *this == other.get();
    }
    void set_owner(Engine& engine) const {
        static_cast<void>(event());
        if (payload_->owner && (payload_->owner != &engine || payload_->owner_lifetime.expired()))
            throw std::logic_error("Redispatch requires the event's live owning document.");
        payload_->owner = &engine;
        payload_->owner_lifetime = engine.lifetime.token();
    }
    [[nodiscard]] js::Nullable<DomEventTargetValue> target(bool current = false) const {
        static_cast<void>(event());
        if (!payload_->owner || (current && !dom->current_target))
            return std::nullopt;
        if (payload_->owner_lifetime.expired())
            throw std::logic_error("The event's owning document has expired.");
        return dom_target_value(*payload_->owner,
                                current ? *dom->current_target : dom->exposed_target());
    }

private:
    std::shared_ptr<Payload> payload_;

public:
    std::shared_ptr<DomEventState> dom;
};

} // namespace bbl
