#include <bblite/features/device_recovery.hpp>
#include <bblite/features/has_audio.hpp>
#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/has_engine.hpp>
#include <bblite/features/has_gamepad.hpp>
#include <bblite/features/has_pbr_renderer.hpp>

#include <bblite/pal_window_realm.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_animation_frame.hpp>
#include <bblite/pal_location.hpp>
#include <bblite/js_json.hpp>
#include <bblite/js_url.hpp>
#include "pal_window_presenter.hpp"
#include "pal_window_frame_clock.hpp"
#include "pal_frame_rate_profile.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_platform_events.hpp"
#include "pal_system_preferences.hpp"
#include "pal_window.hpp"
#include "pal_gpu_dispatch.hpp"
#include "pal_file_io.hpp"
#include "pal_ui_packaged_mirror.hpp"
#include "pal_ui_image_request.hpp"
#if BBLITE_HAS_AUDIO
#include <bblite/pal_audio.hpp>
#endif
#if BBLITE_HAS_BROWSER_FILE
#include <bblite/js_file.hpp>
#endif
#if BBLITE_HAS_PBR_RENDERER
#include "pal_camera_controls.hpp"
#endif

#include <algorithm>
#include <atomic>
#include <bit>
#include <cerrno>
#include <charconv>
#include <cmath>
#include <cstdlib>
#include <locale.h>
#include <optional>
#include <span>
#include <string_view>
#include <condition_variable>
#include <iostream>
#include <sstream>
#include <iomanip>
#include <thread>
#if defined(__APPLE__)
#include <xlocale.h>
#endif

namespace bbl::pal {
const std::vector<std::uint32_t>& ui_rml_connected_indices(UiRmlRuntime& runtime);
const std::vector<std::uint32_t>& ui_rml_metric_indices(const UiRmlRuntime& runtime);
void set_ui_rml_metric_target(UiRmlRuntime& runtime, UiElementHandle target, bool force_all = false,
                              std::span<const UiElementHandle> batch = {});
void set_ui_rml_lazy_client_rects(UiRmlRuntime& runtime, bool enabled);
void set_ui_rml_dirty_indices(UiRmlRuntime& runtime, const std::vector<std::uint32_t>* indices,
                              std::uint64_t previous_revision);
bool ui_rml_last_metrics_changed(const UiRmlRuntime& runtime);
bool ui_rml_last_mutated(const UiRmlRuntime& runtime);
bool ui_rml_last_hover_changed(const UiRmlRuntime& runtime);
bool ui_rml_last_sync_pruned(const UiRmlRuntime& runtime);
double ui_rml_next_update_delay(const UiRmlRuntime& runtime);
bool ui_rml_has_visible_animation(const UiRmlRuntime& runtime);
const UiRenderFrame& cached_ui_rml_frame(const UiRmlRuntime& runtime);
bool ui_rml_last_frame_unchanged(const UiRmlRuntime& runtime);
namespace {
struct WindowScreenshotCheckpoint {
    long frame;
    std::string path;
};

/** `final_frame` is the frame the final screenshot waits for, in its own count. */
std::vector<WindowScreenshotCheckpoint> window_screenshot_checkpoints(std::string_view source,
                                                                      const FrameOptions& options,
                                                                      long final_frame) {
    if (source.empty())
        return {};
    if (options.screenshot_path.empty())
        throw std::invalid_argument("BBLITE_SCREENSHOT_FRAMES requires BBLITE_SCREENSHOT.");
    const auto final_path = detail::utf8_file_path(options.screenshot_path);
    std::vector<WindowScreenshotCheckpoint> checkpoints;
    std::size_t begin = 0;
    while (begin <= source.size()) {
        const auto separator = source.find(',', begin);
        const auto end = separator == std::string_view::npos ? source.size() : separator;
        const auto token = source.substr(begin, end - begin);
        long frame = 0;
        const auto parsed = std::from_chars(token.data(), token.data() + token.size(), frame);
        if (token.empty() || token.front() < '0' || token.front() > '9' ||
            parsed.ec != std::errc{} || parsed.ptr != token.data() + token.size() ||
            frame >= final_frame || (!checkpoints.empty() && frame <= checkpoints.back().frame))
            throw std::invalid_argument(
                "BBLITE_SCREENSHOT_FRAMES requires ordered unique nonnegative integers before BBLITE_SCREENSHOT_FRAME.");
        auto path = final_path;
        path.replace_extension(".frame-" + std::to_string(frame) + ".png");
        const auto encoded = path.u8string();
        checkpoints.push_back({frame, std::string(encoded.begin(), encoded.end())});
        if (separator == std::string_view::npos)
            break;
        begin = separator + 1;
    }
    return checkpoints;
}

struct WindowEvent final : ExternalEvent {
    UiElementHandle element;
    std::string type;
    PlatformMouseEvent mouse;
    std::optional<std::string> form_value;
    std::optional<bool> checked;
    std::optional<UiElementHandle> selected_option;
    /** A summary activation: the realm flips its own disclosure, which the display may show stale. */
    bool toggle_open = false;

    void capture_form_state(Engine& engine) {
        if (ui_get_attribute(engine, element, "type") == "checkbox")
            checked = ui_get_checked(engine, element);
        else if (handle_at(engine.ui_elements, element).tag == "select") {
            selected_option = UiElementHandle{};
            for (const auto& option : handle_at(engine.ui_elements, element).children)
                if (ui_get_selected(engine, option)) {
                    selected_option = option;
                    break;
                }
        } else
            form_value = ui_get_form_value(engine, element);
    }
};
struct WindowDomEvent final : ExternalEvent {
    std::shared_ptr<DomEventBatch> batch;
};

/**
 * Focus the display resolved natively, such as a press on a control. The
 * realm owns the document it publishes back, so it records this state; its
 * listeners receive the focus and blur events on their own channel.
 */
struct WindowFocusEvent final : ExternalEvent {
    UiElementHandle element;
    std::optional<UiElementHandle> expected_element;
    bool visible = false;
    bool keyboard = false;
};
/** Only pointer and key event structs are copied; SDL events containing
 * pointers are never admitted to the realm mailbox. */
struct WindowPointerEvent final : ExternalEvent {
    UiElementHandle element;
    SDL_Event pointer{};
    SDL_MouseButtonFlags buttons = 0;
};
/** The page visibility the display observed, recorded on the realm's document. */
struct WindowVisibilityEvent final : ExternalEvent {
    bool hidden = false;
};
struct ListenerNames {
    bool click = false;
    std::vector<std::string> events;
};
struct PageFullscreen;
/** Window-thread work a realm requests (`submit_window_request`). */
using WindowWork = std::function<std::string(SDL_Window*, PageFullscreen&, Engine&)>;
/** One request on the Window thread, then its failure (empty on success) back to the realm. */
struct WindowRequest final : CompletionEvent {
    struct BlockingResult {
        bool complete = false;
        std::string error;
    };
    WindowWork perform;
    std::string error;
    std::shared_ptr<BlockingResult> blocking;
    WindowRequest(std::uint64_t id, WindowWork work)
        : CompletionEvent(id), perform(std::move(work)) {}
};
/** The display ended page fullscreen itself: Escape, or the system left window fullscreen. */
struct WindowFullscreenExit final : ExternalEvent {};
/** A tape entry the document answers (`PlatformInputReplay::is_document_entry`). */
struct WindowReplayEntry final : ExternalEvent {
    std::string code;
};
struct WindowPointerLockExit final : ExternalEvent {};
/** An alert or confirmation the realm waits on while the Window thread shows it. */
struct MessageBoxRequest {
    bool confirm = false;
    std::string message;
    std::optional<bool> answer;
    std::string error;
};
struct DocumentSnapshot {
    UiElementHandle metric_target{};
    /** Elements the realm reads next, which the targeted update measures with its target. */
    std::vector<UiElementHandle> metric_batch;
    struct TextUpdate {
        UiElementHandle element;
        std::string text;
    };
    struct CanvasUpdate {
        UiElementHandle element;
        UiElementRecord::CanvasState state;
    };
    std::optional<std::vector<TextUpdate>> text_updates;
    std::vector<CanvasUpdate> canvas_updates;
    Engine::DocumentRoots document_roots;
    std::vector<UiElementRecord> elements;
    std::vector<ListenerNames> listeners;
    /** A partial snapshot keeps display slots and replaces only the named records. */
    std::vector<std::uint32_t> indices;
    std::optional<std::size_t> slot_count;
    std::vector<UiElementRef> roots;
    std::uint64_t style_revision = 0;
    UiElementHandle focused_element{};
    std::uint64_t focus_revision = 0;
    bool focus_visible = true;
    bool keyboard_focus = true;
    bool viewport_fit_cover = false;
    bool metric_read_only = false;
    bool force_all_metrics = false;
    bool defer_paint = false;
    UiElementHandle text_selection{};
    std::uint64_t text_selection_revision = 0;
    /** The realm's scroll requests since the last published snapshot. */
    std::vector<std::pair<UiElementHandle, UiScrollRequest>> scroll_requests;
    bool has_dom_input = false;
    std::set<std::string> dom_event_types;
    std::set<std::uint32_t> dom_pointer_elements;
    /** The realm's pointer capture state, which the display targets input by. */
    std::shared_ptr<DomPointerCaptures> pointer_captures;
};

/** One element as the display's last update laid it out and styled it. */
struct LayoutElement {
    UiClientRect rectangle;
    UiContentBox content_box;
    std::uint32_t style = 0;
    [[nodiscard]] bool operator==(const LayoutElement&) const = default;
};

/** Detached and hidden elements have the same empty box and style. Keep their
 * handle slots, without copying a set of empty strings per handle per measurement. */
struct LayoutElements {
    std::vector<std::uint32_t> slots;
    std::vector<LayoutElement> values;
    // Most measured boxes have no computed-style subscription. Share the empty
    // style at index zero; published snapshots still own all requested values.
    std::vector<UiComputedStyle> styles;
    bool is_sparse = false;
    std::size_t element_count = 0;
    std::vector<std::pair<std::uint32_t, LayoutElement>> sparse_entries;
    [[nodiscard]] std::size_t size() const { return is_sparse ? element_count : slots.size(); }
    [[nodiscard]] bool has_entry(std::size_t index) const {
        if (is_sparse) {
            for (const auto& [entry_index, value] : sparse_entries) {
                if (entry_index == index) {
                    const auto& empty = values.front();
                    return value.style != 0 || value.rectangle != empty.rectangle ||
                           value.content_box != empty.content_box;
                }
            }
            return false;
        }
        return index < slots.size() && slots[index] != 0;
    }
    [[nodiscard]] const LayoutElement& operator[](std::size_t index) const {
        if (is_sparse) {
            for (const auto& [entry_index, value] : sparse_entries)
                if (entry_index == index)
                    return value;
            return values.front();
        }
        return values[slots[index]];
    }
    void capture(const std::vector<UiElementRecord>& records,
                 const std::vector<std::uint32_t>* connected = nullptr) {
        is_sparse = false;
        element_count = 0;
        sparse_entries.clear();
        slots.assign(records.size(), 0);
        values.clear();
        values.emplace_back();
        styles.clear();
        styles.emplace_back();
        const auto count = connected ? connected->size() : records.size();
        for (std::size_t i = 0; i < count; ++i) {
            const auto index = connected ? (*connected)[i] : i;
            const auto& record = records[index];
            std::uint32_t style = 0;
            if (record.computed_style && *record.computed_style != styles.front()) {
                style = static_cast<std::uint32_t>(styles.size());
                styles.push_back(*record.computed_style);
            }
            const auto& empty = values.front();
            if (!style && record.client_rect == empty.rectangle &&
                record.content_box == empty.content_box)
                continue;
            slots[index] = static_cast<std::uint32_t>(values.size());
            values.push_back({record.client_rect, record.content_box, style});
        }
    }
    void capture_sparse(const std::vector<UiElementRecord>& records,
                        const std::vector<std::uint32_t>& indices) {
        is_sparse = true;
        element_count = records.size();
        slots.clear();
        values.resize(1);
        values[0] = {};
        styles.clear();
        styles.emplace_back();
        sparse_entries.clear();
        sparse_entries.reserve(indices.size());
        for (const std::uint32_t index : indices) {
            if (index >= records.size())
                continue;
            const auto& record = records[index];
            std::uint32_t style = 0;
            if (record.computed_style && *record.computed_style != styles.front()) {
                style = static_cast<std::uint32_t>(styles.size());
                styles.push_back(*record.computed_style);
            }
            sparse_entries.push_back({index, {record.client_rect, record.content_box, style}});
        }
    }
    void merge_sparse_from(const LayoutElements& previous) {
        if (!is_sparse || !previous.is_sparse)
            return;
        for (const auto& [prev_index, prev_elem] : previous.sparse_entries) {
            const bool already_present =
                std::any_of(sparse_entries.begin(), sparse_entries.end(),
                            [prev_index](const auto& entry) { return entry.first == prev_index; });
            if (already_present)
                continue;
            LayoutElement copy = prev_elem;
            if (copy.style != 0 && copy.style < previous.styles.size()) {
                copy.style = static_cast<std::uint32_t>(styles.size());
                styles.push_back(previous.styles[prev_elem.style]);
            } else {
                copy.style = 0;
            }
            sparse_entries.push_back({prev_index, copy});
        }
    }
    [[nodiscard]] bool operator==(const LayoutElements&) const = default;
};

struct LayoutSnapshot {
    LayoutElements elements;
    /** The element a targeted update measured, alone; else the update reached every canvas. */
    UiElementHandle metric_target{};
    std::vector<UiElementHandle> metric_targets;
    bool lazy_rects = false;
    bool preseeded = false;
    std::vector<std::uint32_t> measured_indices;
    /** Whether the update behind this layout measured the canvas at `index`. */
    [[nodiscard]] bool measured_canvas(std::uint32_t index) const {
        if (preseeded)
            return false;
        if (elements.is_sparse)
            return std::any_of(elements.sparse_entries.begin(), elements.sparse_entries.end(),
                               [index](const auto& entry) { return entry.first == index; });
        return metric_target.value == invalid_handle || metric_target.value == index;
    }
    std::uint32_t width = 0, height = 0;
    double pixel_ratio = 1;
    /** Read from the display once the realm asks for them (`WindowServices::screen_requested`). */
    ScreenMetrics screen;
    bool screen_known = false;
    InputCapabilities input;
    bool equals(const LayoutSnapshot& other) const {
        return width == other.width && height == other.height && pixel_ratio == other.pixel_ratio &&
               screen == other.screen && screen_known == other.screen_known &&
               input == other.input && metric_target == other.metric_target &&
               metric_targets == other.metric_targets && lazy_rects == other.lazy_rects &&
               preseeded == other.preseeded && measured_indices == other.measured_indices &&
               elements == other.elements;
    }
};

/**
 * `BBLITE_CAPTURE_SETTLE` (`data-attribute=value|value;milliseconds`): the
 * canvas state a capture waits on, held for the settle time. An application
 * whose content arrives over the network reaches it at a different frame on
 * every run, so the capture follows the state rather than a frame.
 */
struct CaptureSettle {
    std::string attribute;
    std::vector<std::string> values;
    double milliseconds = 0;
};

/** Complete general-format numbers, without a floating-point from_chars dependency. */
std::optional<double> parse_capture_milliseconds(std::string_view source) {
    if (source.empty() || source.front() == '+' || source.find_first_of(" \t\n\r\f\v") == 0)
        return std::nullopt;
    const auto magnitude = source.starts_with('-') ? source.substr(1) : source;
    if (magnitude.starts_with("0x") || magnitude.starts_with("0X"))
        return std::nullopt;
    const std::string text(source);
    char* end = nullptr;
    const int previous_errno = errno;
#if defined(_WIN32)
    const auto locale = _create_locale(LC_NUMERIC, "C");
#else
    const auto locale = newlocale(LC_NUMERIC_MASK, "C", nullptr);
#endif
    if (!locale)
        throw std::runtime_error("Cannot create the capture-settle numeric locale.");
    errno = 0;
#if defined(_WIN32)
    const double number = _strtod_l(text.c_str(), &end, locale);
#else
    const double number = strtod_l(text.c_str(), &end, locale);
#endif
    const int error = errno;
#if defined(_WIN32)
    _free_locale(locale);
#else
    freelocale(locale);
#endif
    errno = previous_errno;
    // A nonzero subnormal is representable even when strtod reports underflow.
    if (end == text.c_str() || end != text.c_str() + text.size() ||
        (error == ERANGE && (number == 0 || !std::isfinite(number))))
        return std::nullopt;
    return number;
}

const std::optional<CaptureSettle>& capture_settle() {
    static const std::optional<CaptureSettle> settle = []() -> std::optional<CaptureSettle> {
        const std::string text = environment_variable("BBLITE_CAPTURE_SETTLE");
        if (text.empty())
            return std::nullopt;
        const auto equals = text.find('=');
        const auto separator = text.rfind(';');
        CaptureSettle parsed;
        const auto milliseconds =
            separator == std::string::npos
                ? std::nullopt
                : parse_capture_milliseconds(std::string_view(text).substr(separator + 1));
        if (equals == std::string::npos || separator < equals || !milliseconds || *milliseconds < 0)
            throw std::runtime_error(
                "BBLITE_CAPTURE_SETTLE must read data-attribute=value|value;milliseconds.");
        parsed.milliseconds = *milliseconds;
        parsed.attribute = text.substr(0, equals);
        std::string_view values(text.data() + equals + 1, separator - equals - 1);
        for (std::size_t start = 0; start <= values.size();) {
            const auto bar = values.find('|', start);
            const auto stop = bar == std::string_view::npos ? values.size() : bar;
            parsed.values.emplace_back(values.substr(start, stop - start));
            start = stop + 1;
        }
        return parsed;
    }();
    return settle;
}

/** Only native records cross this mailbox. Source callbacks are removed on
 * their owning thread before a snapshot becomes visible to the window. */
struct WindowServices final : CanvasProvider, std::enable_shared_from_this<WindowServices> {
    explicit WindowServices(std::shared_ptr<OffscreenDevice> initial_graphics,
                            std::uint64_t capture_frame_count)
        : graphics(std::move(initial_graphics)), graphics_ready(graphics != nullptr),
          capture_frame_count(capture_frame_count) {}
    void set_graphics(std::shared_ptr<OffscreenDevice> device) {
        {
            std::lock_guard lock(graphics_mutex);
            graphics = std::move(device);
            graphics_ready = true;
        }
        graphics_wake.notify_all();
    }
    void set_graphics_error(const std::exception_ptr& error) {
        {
            std::lock_guard lock(graphics_mutex);
            graphics_error = error;
            graphics_ready = true;
        }
        graphics_wake.notify_all();
    }
    std::shared_ptr<OffscreenDevice> wait_graphics() const {
        std::unique_lock lock(graphics_mutex);
        graphics_wake.wait(lock, [&] { return graphics_ready || graphics_stopping; });
        if (graphics_error)
            std::rethrow_exception(graphics_error);
        if (!graphics_ready)
            throw WorkerTerminated{};
        return graphics;
    }
    std::shared_ptr<AnimationFrameSource> animation_frame_source() const override {
        return animation_frames;
    }
    const void* graphics_identity() const override { return wait_graphics().get(); }
    std::optional<GpuAdapterInfo> graphics_adapter_info() const override {
        const auto device = wait_graphics();
        return device ? device->adapter_info() : std::nullopt;
    }
    std::shared_ptr<CanvasEndpoint> create_endpoint(std::uint64_t width,
                                                    std::uint64_t height) override {
        if (width > maximum_native_extent || height > maximum_native_extent)
            throw InvalidCanvasState("Native canvas allocation exceeds 16384 pixels.");
        std::shared_ptr<OffscreenDevice> device;
        {
            std::lock_guard lock(graphics_mutex);
            if (graphics_ready && !graphics_error)
                device = graphics;
        }
        std::function<std::shared_ptr<OffscreenDevice>()> resolve_device;
        if (!device) {
            std::weak_ptr<const WindowServices> weak = shared_from_this();
            resolve_device = [weak = std::move(weak)]() -> std::shared_ptr<OffscreenDevice> {
                const auto self = weak.lock();
                if (!self)
                    throw WorkerTerminated{};
                return self->wait_graphics();
            };
        }
        auto endpoint = std::make_shared<CanvasEndpoint>(
            std::make_shared<OffscreenSurface>(
                static_cast<std::uint32_t>(std::max<std::uint64_t>(1, width)),
                static_cast<std::uint32_t>(std::max<std::uint64_t>(1, height)), animation_frames,
                capture_frame_count, capture_ready),
            std::move(device), std::move(resolve_device));
        std::lock_guard lock(mutex);
        if (stopping)
            throw WorkerTerminated{};
        std::erase_if(endpoints, [](const auto& surface) { return surface.expired(); });
        endpoints.push_back(endpoint->surface);
        return endpoint;
    }
    void post_input(std::unique_ptr<ExternalEvent> event) {
        if (const auto* window_event = dynamic_cast<const WindowEvent*>(event.get());
            window_event && (window_event->form_value || window_event->checked ||
                             window_event->selected_option || window_event->toggle_open)) {
            display_edit_epoch.fetch_add(1, std::memory_order_release);
        }
        {
            std::lock_guard lock(mutex);
            ++input_posted;
        }
        inbox->post(std::move(event));
    }
    void stop() {
        {
            std::lock_guard lock(graphics_mutex);
            graphics_stopping = true;
        }
        graphics_wake.notify_all();
        {
            std::lock_guard lock(mutex);
            stopping = true;
            for (const auto& endpoint : endpoints)
                if (const auto surface = endpoint.lock())
                    surface->close();
        }
        inbox->terminate();
        wake.notify_all();
    }
    mutable std::mutex graphics_mutex;
    mutable std::condition_variable graphics_wake;
    std::shared_ptr<OffscreenDevice> graphics;
    std::exception_ptr graphics_error;
    bool graphics_ready = false;
    bool graphics_stopping = false;
    /**
     * Frames a screenshot run captures, else 0. Such a run keeps every wait of the realm
     * that decides which changes the display applies together, so its frames stay as captured.
     */
    const std::uint64_t capture_frame_count;
    std::shared_ptr<std::atomic<bool>> capture_ready =
        std::make_shared<std::atomic<bool>>(!capture_settle());
    /** Last publication before readiness and the settle deadline. Guarded by mutex;
     * GPU producers only need the source's atomic capture_ready. */
    std::uint64_t capture_after_revision = 0;
    double capture_after_ms = 0;
    std::shared_ptr<AnimationFrameSource> animation_frames =
        std::make_shared<AnimationFrameSource>();
    std::shared_ptr<EventLoop::Inbox> inbox = std::make_shared<EventLoop::Inbox>();
    std::mutex mutex;
    std::string capture_failure;
    std::condition_variable wake;
    std::unique_ptr<DocumentSnapshot> pending;
    // A synchronous measurement can expose a layout that is not yet a paint.
    std::atomic<bool> layout_awaits_render = false;
    /**
     * The presenter's wake callback ran (`WindowPresenter::set_wake_callback`): the
     * presentation it refused may be possible. Cleared by the display before it asks again.
     */
    std::atomic<bool> presenter_wake = false;
    /**
     * The revision a rendering update published its frame's document at without waiting
     * (`DocumentPublication::frame`): the display's update that completes it clears
     * `layout_awaits_render`. Guarded by `mutex`.
     */
    std::optional<std::uint64_t> render_release;
    /** The realm's fixed capture time at its latest publication or rendering update. */
    std::optional<double> time;
    /** When the display's time-driven work next changes the document after its latest update. */
    std::optional<UiRmlNextUpdate> next_update;
    /** Requests the Window thread performs in submission order. */
    std::vector<std::unique_ptr<WindowRequest>> window_requests;
    /** The realm's pending message box, answered in place; guarded by `mutex`. */
    std::shared_ptr<MessageBoxRequest> message_box;
    std::uint64_t requested = 0, completed = 0;
    /** Document input posted and handled, guarded by `mutex`. Except for mouse
     * motion, each transaction and its native default's events (click, input,
     * change, toggle) finish before the display handles the next event or
     * presents. Mouse motion remains ordered without blocking presentation. */
    std::uint64_t input_posted = 0, input_handled = 0;
    std::shared_ptr<const LayoutSnapshot> layout;
    /**
     * `UiElementRecord::pointer_states` by element as the display's last update styled them,
     * apart from `layout` so a hover change copies no layout; replaced only when one changes.
     */
    std::shared_ptr<const std::vector<std::uint8_t>> pointer_states;
    std::atomic<bool> screen_requested = false;
    /** Bumped whenever display-side input may have edited a native form or disclosure record. */
    std::atomic<std::uint64_t> display_edit_epoch{1};
    /**
     * `document.elementFromPoint`: the realm's viewport point and what the display's next
     * update finds there (`DomInput::element_at`), both guarded by `mutex`.
     */
    std::optional<std::pair<double, double>> hit_point;
    std::optional<DomEventTarget> hit_target;
    std::atomic<bool> reload_requested = false;
    std::shared_ptr<WindowLocation> location;
    std::unordered_map<std::uint32_t, std::shared_ptr<CanvasEndpoint>> canvases;
    std::vector<std::weak_ptr<OffscreenSurface>> endpoints;
    bool stopping = false;
};

/**
 * `BBLITE_MESSAGE_BOX_RESPONSE`: `accept` or `dismiss` answers every message box without
 * showing it, for noninteractive runs.
 */
std::optional<bool> message_box_response() {
    const auto text = environment_variable("BBLITE_MESSAGE_BOX_RESPONSE");
    if (text.empty())
        return std::nullopt;
    if (text != "accept" && text != "dismiss")
        throw std::runtime_error("BBLITE_MESSAGE_BOX_RESPONSE must be accept or dismiss.");
    return text == "accept";
}

/** A modal SDL message box on this, the Window's thread: true when a confirmation is accepted. */
bool show_message_box(SDL_Window* window, const MessageBoxRequest& request) {
    const SDL_MessageBoxButtonData confirm_buttons[] = {
        {SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT, 1, "OK"},
        {SDL_MESSAGEBOX_BUTTON_ESCAPEKEY_DEFAULT, 0, "Cancel"},
    };
    const SDL_MessageBoxButtonData alert_button{
        SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT | SDL_MESSAGEBOX_BUTTON_ESCAPEKEY_DEFAULT, 1, "OK"};
    const char* title = window ? SDL_GetWindowTitle(window) : "";
    const SDL_MessageBoxData data{
        SDL_MESSAGEBOX_INFORMATION | SDL_MESSAGEBOX_BUTTONS_LEFT_TO_RIGHT,
        window,
        title,
        request.message.c_str(),
        request.confirm ? 2 : 1,
        request.confirm ? confirm_buttons : &alert_button,
        nullptr,
    };
    int button = -1;
    if (!SDL_ShowMessageBox(&data, &button))
        throw std::runtime_error("SDL message box failed: " + std::string(SDL_GetError()));
    return request.confirm && button == 1;
}

/** Answers the realm's pending message box, if any; a platform failure throws in the realm. */
void serve_message_box(WindowServices& services, SDL_Window* window) {
    std::shared_ptr<MessageBoxRequest> request;
    {
        std::lock_guard lock(services.mutex);
        request = std::exchange(services.message_box, nullptr);
    }
    if (!request)
        return;
    std::optional<bool> answer;
    std::string error;
    if (const auto response = message_box_response())
        answer = request->confirm && *response;
    else
        try {
            answer = show_message_box(window, *request);
        } catch (const std::exception& failure) {
            error = failure.what();
        }
    {
        std::lock_guard lock(services.mutex);
        request->answer = answer;
        request->error = std::move(error);
    }
    services.wake.notify_all();
}

/**
 * The Window thread's page fullscreen: whether the page holds it, and whether entering it
 * made a windowed window fullscreen, so leaving restores the window rather than leaving a
 * fullscreen the window already had (mobile windows, a window the user made fullscreen).
 */
struct PageFullscreen {
    bool active = false;
    bool restore_windowed = false;

    static bool window_fullscreen(SDL_Window* window) {
        return (SDL_GetWindowFlags(window) & SDL_WINDOW_FULLSCREEN) != 0;
    }
    /** Applies `fullscreen` to the window: empty, or SDL's failure. */
    static std::string set_window(SDL_Window* window, bool fullscreen) {
        if (!SDL_SetWindowFullscreen(window, fullscreen))
            return SDL_GetError();
        // Asynchronous window systems apply the state later; wait for it, bounded by SDL.
        static_cast<void>(SDL_SyncWindow(window));
        return {};
    }
    std::string enter(SDL_Window* window) {
        if (active)
            return {};
        const bool windowed = !window_fullscreen(window);
        auto error = windowed ? set_window(window, true) : std::string();
        if (error.empty()) {
            active = true;
            restore_windowed = windowed;
        }
        return error;
    }
    std::string leave(SDL_Window* window) {
        active = false;
        return std::exchange(restore_windowed, false) ? set_window(window, false) : std::string();
    }
};

/** The display released pointer lock; the owning realm observes the same transition. */
void notify_window_pointer_lock_exit(WindowServices& services, Engine& display) {
    display.pointer_lock_canvas.reset();
    services.inbox->post(std::make_unique<WindowPointerLockExit>());
}

/** Performs the realm's Window requests in order and posts each one's completion. */
void serve_window_requests(WindowServices& services, SDL_Window* window, PageFullscreen& fullscreen,
                           Engine& display) {
    std::vector<std::unique_ptr<WindowRequest>> requests;
    {
        std::lock_guard lock(services.mutex);
        requests.swap(services.window_requests);
    }
    for (auto& request : requests) {
        // The work and what it captured end on this thread, before the completion is posted.
        if (request->blocking) {
            std::string error;
            const bool was_locked = display.pointer_locked;
            try {
                error = std::exchange(request->perform, {})(window, fullscreen, display);
            } catch (const std::exception& failure) {
                error = failure.what();
            }
            if (was_locked && !display.pointer_locked)
                notify_window_pointer_lock_exit(services, display);
            {
                const std::lock_guard lock(services.mutex);
                request->blocking->error = std::move(error);
                request->blocking->complete = true;
            }
            services.wake.notify_all();
        } else {
            request->error = std::exchange(request->perform, {})(window, fullscreen, display);
            services.inbox->post(std::move(request));
        }
    }
}

/** A native file operation blocks its realm but is serviced even inside a display input wait. */
#if BBLITE_HAS_BROWSER_FILE
void dispatch_window_file_action(WindowServices& host, std::function<void(Engine&)> action) {
    auto result = std::make_shared<WindowRequest::BlockingResult>();
    auto request = std::make_unique<WindowRequest>(
        0, [action = std::move(action)](SDL_Window*, PageFullscreen&, Engine& display) {
            action(display);
            return std::string();
        });
    request->blocking = result;
    std::unique_lock lock(host.mutex);
    if (host.stopping)
        throw WorkerTerminated{};
    host.window_requests.push_back(std::move(request));
    host.wake.notify_all();
    host.wake.wait(lock, [&] { return host.stopping || result->complete; });
    if (!result->complete)
        throw WorkerTerminated{};
    if (!result->error.empty())
        throw std::runtime_error(result->error);
}
#endif

/**
 * The display ending page fullscreen itself, as browsers do: an Escape press (consumed) or the
 * window leaving fullscreen. True when `event` was consumed.
 */
bool end_page_fullscreen(WindowServices& services, SDL_Window* window, PageFullscreen& fullscreen,
                         const SDL_Event& event) {
    if (!fullscreen.active)
        return false;
    const bool escape =
        event.type == SDL_EVENT_KEY_DOWN && event.key.key == SDLK_ESCAPE && !event.key.repeat;
    // A leave event left behind by an earlier exit arrives after a later enter; the window's
    // present state tells them apart.
    const bool left = event.type == SDL_EVENT_WINDOW_LEAVE_FULLSCREEN &&
                      !PageFullscreen::window_fullscreen(window);
    if (!escape && !left)
        return false;
    if (escape) {
        if (const auto error = fullscreen.leave(window); !error.empty())
            throw std::runtime_error("Leaving page fullscreen failed: " + error);
    } else
        fullscreen = {};
    services.inbox->post(std::make_unique<WindowFullscreenExit>());
    return escape;
}

/** The display's latest pointer states on the current realm's document. */
void adopt_window_pointer_states();
std::pair<double, double> window_gpu_canvas_size(UiElementHandle element);
/** Publish the document's changes and adopt the layout the display computes for them. */
void flush_window_document();
/** Publish the document's changes as an update of their own, after the snapshot before them. */
void follow_window_document();

struct WindowDocument : std::enable_shared_from_this<WindowDocument> {
    explicit WindowDocument(std::shared_ptr<WindowServices> host, EngineOptions options)
        : host(std::move(host)) {
        // An engine-less Window application never creates an engine.
        report_build_stamp();
        engine.options = std::move(options);
        engine.ui_attribute_changed = [this](UiElementHandle element,
                                             const std::string& attribute) {
            for (const auto& observer : mutation_observers)
                observer->notify(element, attribute);
            if (attribute == "data-ready" || attribute == "data-error" ||
                (capture_settle() && attribute == capture_settle()->attribute))
                update_capture_ready();
        };
        engine.ui_measure_element = [](Engine& owner, UiElementHandle element) {
            if (&owner != &window_document_engine())
                throw std::logic_error("A Window layout read requires its owning realm.");
            return window_element_size(element);
        };
        engine.ui_measure_content_box = [](Engine& owner, UiElementHandle element) {
            if (&owner != &window_document_engine())
                throw std::logic_error("A Window layout read requires its owning realm.");
            return window_element_content_box(element);
        };
        engine.ui_adopt_pointer_states = [](Engine& owner) {
            if (&owner != &window_document_engine())
                throw std::logic_error("A Window selector state read requires its owning realm.");
            adopt_window_pointer_states();
        };
        engine.ui_gpu_canvas_size = [](Engine& owner, UiElementHandle element) {
            if (&owner != &window_document_engine())
                throw std::logic_error("A Window canvas read requires its owning realm.");
            return window_gpu_canvas_size(element);
        };
        engine.ui_element_at = [](Engine& owner, double x, double y) {
            if (&owner != &window_document_engine())
                throw std::logic_error("A Window hit test requires its owning realm.");
            return window_element_at(x, y);
        };
#if BBLITE_HAS_BROWSER_FILE
        engine.dispatch_file_action = [host = this->host](std::function<void(Engine&)> action) {
            dispatch_window_file_action(*host, std::move(action));
        };
#endif
        engine.ui_element_retired = [this](UiElementHandle element) { forget_element(element); };
        static_cast<void>(ui_document_root(engine, UiDocumentPart::Html));
    }
    /** The realm let go of an element: what the document keeps beside its record goes too. */
    void forget_element(UiElementHandle element) {
        input_targets.erase(element.value);
        if (canvases.erase(element.value)) {
            const std::lock_guard lock(host->mutex);
            host->canvases.erase(element.value);
        }
        const auto resized = observers;
        for (const auto& observer : resized)
            observer->unobserve(element);
        const auto mutated = mutation_observers;
        for (const auto& observer : mutated)
            observer->forget(element);
    }
    std::shared_ptr<WindowServices> host;
    bool wait_for_canvas_ready = false;
    /**
     * The capture's canvas settles, as the browser harness waits on them: the data-ready gate
     * (`data-ready="true"`, at once) and the registered settle. Each holds when any canvas
     * (GPU or retained Canvas2D) carries one of its values; the capture waits until all hold for
     * the longest settle time, and any canvas's nonempty `data-error` fails a bounded run.
     */
    void update_capture_ready() {
        static const CaptureSettle canvas_ready{"data-ready", {"true"}, 0};
        std::vector<const CaptureSettle*> settles;
        if (wait_for_canvas_ready)
            settles.push_back(&canvas_ready);
        if (const auto& settle = capture_settle())
            settles.push_back(&*settle);
        if (settles.empty())
            return;
        std::vector<bool> held(settles.size(), false);
        double milliseconds = 0;
        std::string failure;
        for (std::uint32_t index = 0; index < engine.ui_elements.size(); ++index) {
            const auto& record = engine.ui_elements[index];
            if (record.retired || record.tag != "canvas")
                continue;
            const UiElementHandle handle{index, record.generation};
            for (std::size_t row = 0; row < settles.size(); ++row)
                held[row] =
                    held[row] ||
                    std::ranges::find(settles[row]->values,
                                      ui_get_attribute(engine, handle, settles[row]->attribute)) !=
                        settles[row]->values.end();
            if (failure.empty())
                failure = ui_get_attribute(engine, handle, "data-error");
        }
        for (const auto* settle : settles)
            milliseconds = std::max(milliseconds, settle->milliseconds);
        const bool ready = std::ranges::all_of(held, [](bool value) { return value; });
        std::lock_guard lock(host->mutex);
        if (!host->capture_ready->exchange(ready) && ready) {
            // Even a queued snapshot predates the readiness attribute.
            host->capture_after_revision = host->requested;
            host->capture_after_ms = monotonic_milliseconds() + milliseconds;
        }
        host->capture_failure = std::move(failure);
    }
    Engine engine;
    std::uint64_t published_revision = std::numeric_limits<std::uint64_t>::max();
    std::uint64_t published_text_revision = 0;
    std::uint64_t published_record_revision = 0;
    std::uint64_t published_canvas_revision = 0;
    std::uint64_t published_focus_revision = std::numeric_limits<std::uint64_t>::max();
    std::uint64_t published_text_selection_revision = 0;
    std::uint64_t published_input_revision = 0;
    std::uint64_t published_display_edit_epoch = 0;
    std::vector<std::uint8_t> published_retired;
    std::shared_ptr<const LayoutSnapshot> layout;
    std::unordered_map<std::uint32_t, std::shared_ptr<CanvasElement>> canvases;
    struct InputTarget {
        InputTarget(const std::shared_ptr<Engine>& engine, bool engine_canvas)
            : engine(engine), engine_canvas(engine_canvas) {}
        std::weak_ptr<Engine> engine;
        /**
         * Whether the canvas is its engine's own, whose client box sizes the
         * engine's backing store; an additional surface's sizes its own run
         * (`update_window_surfaces`).
         */
        bool engine_canvas;
        /** Initial CSS box was seeded from the pre-seeded viewport while presenter/UI boot. */
        bool canvas_box_pending = false;
#if BBLITE_HAS_PBR_RENDERER
        /** The camera controls' gesture state, as a standalone driver keeps it per surface. */
        CameraPointerState camera;
        SurfaceCameraPointerState surfaces;
#endif
    };
    std::unordered_map<std::uint32_t, InputTarget> input_targets;
    std::vector<std::shared_ptr<ResizeObserver>> observers;
    std::vector<std::shared_ptr<MutationObserver>> mutation_observers;
    std::vector<std::shared_ptr<MediaQueryList>> media;
    /** The first canvas an engine was created on. */
    std::optional<UiElementRef> primary_canvas;
    /** The functions the program hung on the Window for its harness (`define_window_hook`). */
    std::unordered_map<std::string, js::Callback<void()>> hooks;
    /** Fullscreen elements, the document's fullscreen element last. */
    std::vector<UiElementRef> fullscreen;
    PlatformEventListeners<void()> fullscreen_listeners;
    std::weak_ptr<Engine> pointer_lock_owner;
    ApplicationErrors* errors = nullptr;
    const bool screen_identity = true;
};
thread_local WindowDocument* document = nullptr;
WindowDocument& current_document() {
    if (!document)
        throw std::logic_error("Window API used outside its application realm.");
    return *document;
}

/** The element as a display names it: the lease stays with the realm. */
UiElementRef for_display(UiElementHandle element) { return UiElementRef{element}; }
std::vector<UiElementRef> for_display(const std::vector<UiElementRef>& elements) {
    std::vector<UiElementRef> named;
    named.reserve(elements.size());
    for (const UiElementHandle element : elements)
        named.push_back(for_display(element));
    return named;
}
UiElementRecord::CanvasState for_display(UiElementRecord::CanvasState canvas) {
    for (auto& draw : canvas.draws)
        draw.source.lease.reset();
    return canvas;
}

inline UiElementRecord clone_ui_record_for_display(const UiElementRecord& source,
                                                   ListenerNames& names) {
    UiElementRecord native;
    native.retired = source.retired;
    native.generation = source.generation;
    native.record_revision = source.record_revision;
    if (source.retired)
        return native;
    native.media = source.media;
    native.tag = source.tag;
    native.svg_namespace = source.svg_namespace;
    native.script_started = source.script_started;
    native.script_force_async = source.script_force_async;
    native.text = source.text;
    native.inner_rml = source.inner_rml;
    native.attributes = source.attributes;
    native.attribute_order = source.attribute_order;
    native.checked = source.checked;
    native.selected = source.selected;
    native.style_properties = source.style_properties;
    native.style_property_order = source.style_property_order;
    native.style_rules = source.style_rules;
    native.style_keyframes = source.style_keyframes;
    native.parent = for_display(source.parent);
    native.children = for_display(source.children);
    native.markup_owner = for_display(source.markup_owner);
    native.markup_node_id = source.markup_node_id;
    native.markup_begin = source.markup_begin;
    native.markup_end = source.markup_end;
    native.markup_content_overridden = source.markup_content_overridden;
    native.markup_children = for_display(source.markup_children);
    native.client_rect = source.client_rect;
    native.content_box = source.content_box;
    native.client_rect_requested = source.client_rect_requested;
    if (source.computed_style_requested)
        native.computed_style = source.computed_style;
    native.computed_style_requested = source.computed_style_requested;
    native.computed_transform_requested = source.computed_transform_requested;
    native.computed_custom_properties = source.computed_custom_properties;
    if (source.canvas)
        native.canvas.ensure() = for_display(*source.canvas);
    native.external_gpu_canvas = source.external_gpu_canvas;
    native.attached_to_root = source.attached_to_root;
    native.pointer_states = source.pointer_states;
#if BBLITE_HAS_BROWSER_FILE
    // Only immutable pixels cross to the display, never the realm's mutable
    // request or URL registry. Pending and revoked URLs have nothing to paint.
    if (const auto& image = source.image_request; image && js::is_object_url(image->source)) {
        if (image->bitmap) {
            native.image_request = std::make_shared<UiImageRequest>();
            native.image_request->bitmap = image->bitmap;
        } else {
            native.attributes.erase("src");
        }
    }
#endif
    names.click = !source.click_callbacks.empty();
    for (const auto& [name, callbacks] : source.event_callbacks)
        if (!callbacks->empty())
            names.events.push_back(name);
    const auto input_type = native.attributes.find("type");
    if ((native.tag == "input" || native.tag == "textarea" || native.tag == "select") &&
        (input_type == native.attributes.end() || input_type->second != "file") &&
        std::find(names.events.begin(), names.events.end(), "input") == names.events.end())
        names.events.push_back("input");
#if BBLITE_HAS_BROWSER_FILE
    // File callbacks, selections and object URLs belong to the application, not its
    // display snapshot. A visible control forwards activation to that same owner.
    names.click = names.click || source.file_input || !source.download_name.empty();
#endif
    return native;
}

std::unique_ptr<DocumentSnapshot> snapshot_document(
    const Engine& engine, std::optional<std::uint64_t> text_since = std::nullopt,
    std::uint64_t canvas_since = 0, std::optional<std::uint64_t> records_since = std::nullopt,
    std::vector<std::uint8_t>* published_retired = nullptr, bool include_display_edits = true,
    bool include_dom_input = true, const std::vector<std::uint32_t>* dirty_candidates = nullptr) {
    auto snapshot = std::make_unique<DocumentSnapshot>();
    if (text_since) {
        auto& updates = snapshot->text_updates.emplace();
        if (dirty_candidates && canvas_since == engine.ui_canvas_revision) {
            for (const std::uint32_t index : *dirty_candidates) {
                if (index >= engine.ui_elements.size())
                    continue;
                const auto& record = engine.ui_elements[index];
                if (record.retired)
                    continue;
                if (record.text_revision > *text_since)
                    updates.push_back({UiElementHandle{index, record.generation}, record.text});
            }
        } else {
            for (std::uint32_t index = 0; index < engine.ui_elements.size(); ++index) {
                const auto& record = engine.ui_elements[index];
                if (record.retired)
                    continue;
                const UiElementHandle handle{index, record.generation};
                if (record.text_revision > *text_since)
                    updates.push_back({handle, record.text});
                if (record.canvas && record.canvas->draw_revision > canvas_since)
                    snapshot->canvas_updates.push_back({handle, for_display(*record.canvas)});
            }
        }
        return snapshot;
    }
    if (published_retired)
        grow_geometric(*published_retired, engine.ui_elements.size(), std::uint8_t{0});
    if (records_since) {
        snapshot->slot_count = engine.ui_elements.size();
        const auto visit_candidate = [&](std::uint32_t index) {
            if (index >= engine.ui_elements.size())
                return;
            const auto& record = engine.ui_elements[index];
            const bool newly_retired =
                record.retired && (!published_retired || !(*published_retired)[index]);
            if (record.record_revision > *records_since || newly_retired ||
                (include_display_edits && ui_display_edits_record(record)))
                snapshot->indices.push_back(index);
            if (published_retired)
                (*published_retired)[index] = record.retired ? 1 : 0;
        };
        if (dirty_candidates) {
            for (const std::uint32_t index : *dirty_candidates)
                visit_candidate(index);
            if (include_display_edits) {
                for (const std::uint32_t index : engine.ui_form_elements) {
                    if (index < engine.ui_dirty_marks.size() && engine.ui_dirty_marks[index])
                        continue;
                    visit_candidate(index);
                }
            }
        } else {
            for (std::uint32_t index = 0; index < engine.ui_elements.size(); ++index)
                visit_candidate(index);
        }
    } else if (published_retired) {
        for (std::uint32_t index = 0; index < engine.ui_elements.size(); ++index)
            (*published_retired)[index] = engine.ui_elements[index].retired ? 1 : 0;
    }
    const auto count = records_since ? snapshot->indices.size() : engine.ui_elements.size();
    snapshot->elements.reserve(count);
    snapshot->listeners.reserve(count);
    for (std::size_t slot = 0; slot < count; ++slot) {
        const auto& source = engine.ui_elements[records_since ? snapshot->indices[slot] : slot];
        ListenerNames names;
        snapshot->elements.push_back(clone_ui_record_for_display(source, names));
        snapshot->listeners.push_back(std::move(names));
    }
    snapshot->roots = for_display(engine.ui_root_children);
    const auto& document_roots = engine.ui_document_roots;
    snapshot->document_roots = {for_display(document_roots.html), for_display(document_roots.head),
                                for_display(document_roots.body)};
    snapshot->style_revision = engine.ui_style_revision;
    snapshot->focused_element = engine.ui_focused_element;
    snapshot->focus_revision = engine.ui_focus_revision;
    snapshot->focus_visible = engine.ui_focus_visible;
    snapshot->keyboard_focus = engine.ui_focus_modality_keyboard;
    snapshot->viewport_fit_cover = engine.ui_viewport_fit_cover;
    snapshot->text_selection = engine.ui_text_selection;
    snapshot->text_selection_revision = engine.ui_text_selection_revision;
    if (include_dom_input && engine.dom_input) {
        snapshot->has_dom_input = true;
        snapshot->dom_event_types = engine.dom_input->event_types;
        snapshot->dom_pointer_elements = engine.dom_input->pointer_elements;
        snapshot->pointer_captures = engine.dom_input->pointer_captures;
    }
    return snapshot;
}

/** `post_input` delivers a document input packet to the realm and counts it
 * as input the display waits on (WindowServices::post_input). */
void apply_document(Engine& engine, DocumentSnapshot snapshot,
                    const std::function<void(std::unique_ptr<ExternalEvent>)>& post_input) {
    engine.ui_scroll_requests.insert(engine.ui_scroll_requests.end(),
                                     snapshot.scroll_requests.begin(),
                                     snapshot.scroll_requests.end());
    if (snapshot.text_updates) {
        for (auto& update : *snapshot.text_updates)
            ui_set_text(engine, update.element, std::move(update.text));
        for (auto& update : snapshot.canvas_updates)
            ui_canvas(engine, update.element) = std::move(update.state);
        return;
    }
    const auto assign_preserving_pointer = [](UiElementRecord& dst, UiElementRecord&& src) {
        const bool same_live = !dst.retired && !src.retired && dst.generation == src.generation;
        const std::uint8_t prev_pointer = dst.pointer_states;
        const bool prev_rect_req = dst.client_rect_requested;
        dst = std::move(src);
        if (same_live) {
            dst.pointer_states = prev_pointer;
            dst.client_rect_requested = dst.client_rect_requested || prev_rect_req;
        }
    };
    if (snapshot.slot_count) {
        // A sparse delivery is one display revision. Source and display clocks differ:
        // several realm edits may be delivered together, after local input or a full snapshot.
        ++engine.ui_record_revision;
        grow_geometric(engine.ui_elements, *snapshot.slot_count);
        for (std::size_t i = 0; i < snapshot.indices.size(); ++i)
            assign_preserving_pointer(engine.ui_elements[snapshot.indices[i]],
                                      std::move(snapshot.elements[i]));
    } else {
        const std::size_t shared = std::min(engine.ui_elements.size(), snapshot.elements.size());
        for (std::size_t i = 0; i < shared; ++i) {
            const auto& prev = engine.ui_elements[i];
            auto& next = snapshot.elements[i];
            if (!prev.retired && !next.retired && prev.generation == next.generation) {
                next.pointer_states = prev.pointer_states;
                next.client_rect_requested =
                    next.client_rect_requested || prev.client_rect_requested;
            }
        }
        engine.ui_elements = std::move(snapshot.elements);
    }
    engine.ui_root_children = std::move(snapshot.roots);
    engine.ui_document_roots = snapshot.document_roots;
    engine.ui_style_revision = snapshot.style_revision;
    engine.ui_focused_element = snapshot.focused_element;
    engine.ui_focus_revision = snapshot.focus_revision;
    engine.ui_focus_visible = snapshot.focus_visible;
    engine.ui_focus_modality_keyboard = snapshot.keyboard_focus;
    engine.ui_viewport_fit_cover = snapshot.viewport_fit_cover;
    engine.ui_text_selection = snapshot.text_selection;
    engine.ui_text_selection_revision = snapshot.text_selection_revision;
    // A summary activation on the display toggles the realm's details, whose change queues its
    // toggle event there.
    if (!engine.ui_details_toggled) {
        engine.ui_details_toggled = [post_input](UiElementHandle element) {
            auto event = std::make_unique<WindowEvent>();
            event->element = element;
            event->type = "toggle";
            event->toggle_open = true;
            post_input(std::move(event));
        };
    }
    if (snapshot.has_dom_input) {
        auto& input = dom_input(engine);
        if (snapshot.pointer_captures)
            input.pointer_captures = std::move(snapshot.pointer_captures);
        input.event_types = std::move(snapshot.dom_event_types);
        input.pointer_elements = std::move(snapshot.dom_pointer_elements);
        ++input.revision;
        if (!input.batch_sink) {
            input.batch_sink = [post_input](std::shared_ptr<DomEventBatch> batch) {
                auto event = std::make_unique<WindowDomEvent>();
                event->batch = std::move(batch);
                post_input(std::move(event));
            };
        }
        if (!input.pointer_sink) {
            input.pointer_sink = [post_input, &engine](const PlatformMouseEvent& payload) {
                if ((payload.dom->type == "input" || payload.dom->type == "change") &&
                    payload.dom->target.kind == DomEventTargetKind::Element) {
                    auto event = std::make_unique<WindowEvent>();
                    event->element = ui_element_handle_at(engine, payload.dom->target.element);
                    event->type = payload.dom->type;
                    event->mouse = payload;
                    event->capture_form_state(engine);
                    post_input(std::move(event));
                    return;
                }
                auto event = std::make_unique<WindowDomEvent>();
                event->batch = std::make_shared<DomEventBatch>();
                event->batch->add(payload);
                post_input(std::move(event));
            };
        }
    }
    for (std::size_t slot = 0; slot < snapshot.listeners.size(); ++slot) {
        const auto index = snapshot.slot_count ? snapshot.indices[slot] : slot;
        auto& target = engine.ui_elements[index];
        target.record_revision = engine.ui_record_revision;
        const UiElementHandle element{static_cast<std::uint32_t>(index), target.generation};
        if (target.external_gpu_canvas) {
            target.inner_rml =
                "<img src=\"" + std::string(ui_canvas_prefix) + std::to_string(index) +
                "\" style=\"width:100%;height:100%;display:block;pointer-events:none;\"/>";
        }
        if (snapshot.listeners[slot].click)
            target.click_callbacks.push_back([post_input, element] {
                auto event = std::make_unique<WindowEvent>();
                event->element = element;
                event->type = "click";
                post_input(std::move(event));
            });
        for (const auto& name : snapshot.listeners[slot].events) {
            auto& listeners = target.event_callbacks[name];
            listeners = std::make_shared<UiEventListeners>();
            listeners->add([post_input, &engine, element, name](const PlatformMouseEvent& pointer) {
                auto event = std::make_unique<WindowEvent>();
                event->element = element;
                event->type = name;
                event->mouse = pointer;
                if (name == "input" || name == "change")
                    event->capture_form_state(engine);
                post_input(std::move(event));
            });
        }
    }
    ++engine.ui_revision;
}

namespace {
/** The periodic document tick: publishes without waiting for the display. */
void tick_document_changes() {
    reclaim_ui_elements(current_document().engine);
    update_window_document(false);
    auto& doc = current_document();
    const auto observers = doc.observers;
    for (const auto& observer : observers)
        observer->deliver();
    // A list only the document still holds, with no listener to deliver
    // to, is one the script has let go of.
    std::erase_if(doc.media, [](const std::shared_ptr<MediaQueryList>& query) {
        return query.use_count() == 1 && !query->retained();
    });
    const auto media = doc.media;
    for (const auto& query : media)
        query->deliver();
    EventLoop::current().set_timeout(tick_document_changes, 16);
}
} // namespace

void tick_document() {
    // Startup's changes are an update of their own on the display, after the initial
    // document's: the realm waits for that one only, not for the layout of its own.
    follow_window_document();
    tick_document_changes();
}

#if BBLITE_HAS_PBR_RENDERER
/**
 * A canvas's input for its engine's camera controls, through the dispatcher the standalone
 * drivers use: owned controls (`attachFreeControl` and kin) take pointer and key events first,
 * otherwise the first scene's legacy controls take pointer events. `pane` is the canvas the
 * event is over (`dispatch_surface_camera_pointer`).
 */
void dispatch_camera_input(Engine& engine, const SDL_Event& event,
                           WindowDocument::InputTarget& target,
                           std::optional<UiElementHandle> pane = std::nullopt) {
    CameraRecord* primary = nullptr;
    if (const auto root = composited_root(engine)) {
        const auto camera = root->camera;
        if (camera.value < engine.cameras.size())
            primary = &handle_at(engine.cameras, camera);
    }
    dispatch_surface_camera_pointer(engine, event, primary, target.camera, target.surfaces, pane);
}
#endif

/** A dataset member's data attribute (`preLossReady` is `data-pre-loss-ready`). */
std::string dataset_attribute(std::string_view key) {
    std::string name = "data-";
    for (const char character : key) {
        if (character >= 'A' && character <= 'Z') {
            name += '-';
            name += static_cast<char>(character - 'A' + 'a');
        } else
            name += character;
    }
    return name;
}

/** The document's connected elements in tree order, as one JSON array. */
std::string describe_page(Engine& engine) {
    js::JsonWriter out(0);
    out.begin_array();
    const auto field = [&](std::string_view name, const std::string& value) {
        out.key(name);
        out.string(value);
    };
    const auto visit = [&](const auto& self, UiElementHandle element, int depth) -> void {
        const auto rect = ui_get_client_rect(engine, element);
        const auto& record = handle_at(engine.ui_elements, element);
        out.begin_object();
        out.key("depth");
        out.number(depth);
        field("tag", record.tag);
        out.key("rect");
        out.begin_array();
        for (const double side : {rect.left, rect.top, rect.bounding_width, rect.bounding_height})
            out.number(static_cast<double>(std::lround(side)));
        out.end_array();
        for (const auto& name : record.attribute_order)
            if (const auto value = record.attributes.find(name); value != record.attributes.end())
                field("@" + name, value->second);
        if (!record.text.empty())
            field("text", record.text);
        if (!record.inner_rml.empty())
            field("html", record.inner_rml);
        if (engine.ui_focused_element == element) {
            out.key("focused");
            out.boolean(true);
        }
        out.end_object();
        const std::vector<UiElementHandle> children(record.children.begin(), record.children.end());
        for (const auto child : children)
            self(self, child, depth + 1);
    };
    visit(visit, ui_document_root(engine, UiDocumentPart::Body), 0);
    out.end_array();
    return out.take();
}

/**
 * The document's answer to a tape entry: `GlobalCall@name` calls the
 * Window's hook; `Page@name` writes the page's elements; `Dataset@key=value`
 * sets the primary canvas's data attribute; `DeviceLoss` forces the loss of
 * its engine's device.
 */
void answer_replay_entry(const std::string& code) {
    auto& doc = current_document();
    if (code.starts_with(PlatformInputReplay::global_call_prefix)) {
        const auto name = code.substr(PlatformInputReplay::global_call_prefix.size());
        const auto hook = doc.hooks.find(name);
        if (hook == doc.hooks.end())
            throw std::runtime_error("The Window has no hook " + name + ".");
        hook->second();
        return;
    }
    if (code.starts_with(PlatformInputReplay::page_prefix)) {
        const auto line = "[page] " + code.substr(PlatformInputReplay::page_prefix.size()) + ' ' +
                          describe_page(doc.engine) + '\n';
        std::fwrite(line.data(), 1, line.size(), stdout);
        std::fflush(stdout);
        return;
    }
    if (!doc.primary_canvas)
        throw std::runtime_error("The input replay entry " + code +
                                 " needs the document's primary canvas.");
    if (code.starts_with(PlatformInputReplay::dataset_prefix)) {
        const auto key = PlatformInputReplay::dataset_prefix.size();
        const auto equal = code.find('=', key);
        if (equal == std::string::npos || equal == key)
            throw std::runtime_error("Dataset replay requires a key and value.");
        ui_set_attribute(doc.engine, *doc.primary_canvas,
                         dataset_attribute(std::string_view(code).substr(key, equal - key)),
                         code.substr(equal + 1));
        return;
    }
#if BBLITE_DEVICE_RECOVERY
    const auto target = doc.input_targets.find(doc.primary_canvas->value);
    const auto engine = target == doc.input_targets.end() ? nullptr : target->second.engine.lock();
    if (!engine)
        throw std::runtime_error("DeviceLoss replay needs the primary canvas's engine.");
    force_device_loss(*engine);
#else
    throw std::runtime_error("DeviceLoss replay needs a device recovery build.");
#endif
}

void dispatch_canvas_input(const WindowPointerEvent& packet) {
    auto& doc = current_document();
    if (packet.pointer.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
        for (auto& [index, target] : doc.input_targets) {
            (void)index;
            if (auto engine = target.engine.lock()) {
                if (const auto batch = prepare_dom_platform_input(*engine, packet.pointer)) {
                    dispatch_dom_batch(*engine, batch);
                    dispatch_touch_defaults(*engine, *batch);
                }
#if BBLITE_HAS_PBR_RENDERER
                dispatch_camera_input(*engine, packet.pointer, target);
#endif
            }
#if BBLITE_HAS_PBR_RENDERER
            target.camera = {};
            target.surfaces = {};
#endif
        }
        return;
    }
    const auto target = doc.input_targets.find(packet.element.value);
    if (target == doc.input_targets.end() || !handle_find(doc.engine.ui_elements, packet.element))
        return;
    const auto engine = target->second.engine.lock();
    if (!engine)
        return;
    const auto& event = packet.pointer;
    if (event.type == SDL_EVENT_KEY_DOWN || event.type == SDL_EVENT_KEY_UP) {
        // The document's listeners already had the key; the display forwards it to the canvas
        // holding keyboard focus only when neither they nor the retained UI consumed it.
#if BBLITE_HAS_PBR_RENDERER
        dispatch_camera_input(*engine, event, target->second, packet.element);
#endif
        return;
    }
    if (is_touch_event(event)) {
        const auto batch = prepare_dom_platform_input(*engine, event);
        dispatch_dom_batch(*engine, batch);
        if (!batch->ready())
            throw std::logic_error("Canvas touch callbacks cannot defer their defaults.");
        dispatch_touch_defaults(*engine, *batch);
        if (batch->default_prevented)
            return;
    } else if (event.type == SDL_EVENT_MOUSE_MOTION) {
        const PlatformMouseEvent mouse{.button = -1,
                                       .buttons = dom_mouse_buttons(event.motion.state),
                                       .client_x = event.motion.x,
                                       .client_y = event.motion.y,
                                       .movement_x = event.motion.xrel,
                                       .movement_y = event.motion.yrel};
        dispatch_platform_mouse_move(*engine, mouse);
    } else if (event.type == SDL_EVENT_MOUSE_BUTTON_DOWN ||
               event.type == SDL_EVENT_MOUSE_BUTTON_UP) {
        const auto mouse = platform_mouse_button(event.button, packet.buttons, 1.0);
        dispatch_platform_mouse_button(*engine, mouse, event.type == SDL_EVENT_MOUSE_BUTTON_DOWN);
    } else if (event.type == SDL_EVENT_MOUSE_WHEEL) {
        dispatch_platform_wheel_event(*engine, dom_wheel_delta(event.wheel, DomWheelAxis::y),
                                      event.wheel.mouse_x, event.wheel.mouse_y);
    }
#if BBLITE_HAS_PBR_RENDERER
    dispatch_camera_input(*engine, event, target->second, packet.element);
#endif
}
} // namespace

void request_window_pointer_lock(std::weak_ptr<Engine> owner, UiElementHandle canvas, bool locked);

namespace {
struct WindowSurface {
    UiElementRef canvas;
    std::shared_ptr<OffscreenRun> run;
    std::shared_ptr<bool> disposed;
};

void apply_engine_canvas_box(Engine& engine, double client_width, double client_height,
                             double pixel_ratio) {
    engine.ensure_canvas_box = {};
    engine.canvas_client_width = client_width;
    engine.canvas_client_height = client_height;
    // Keep the engine canvas backing store and `canvas.width`/`height`
    // synchronized immediately so DOM `resize` listeners and early size reads
    // observe the real CSS box.
    if (engine.resize_surface) {
        engine.resize_surface(engine);
    } else if (engine.offscreen_run && engine.dom_canvas && client_width > 0.0 &&
               client_height > 0.0) {
        const double dpr = pixel_ratio > 0.0 ? pixel_ratio : 1.0;
        const double scale = std::min(dpr, surface_max_device_pixel_ratio(engine));
        const auto w = static_cast<std::int32_t>(client_width * scale);
        const auto h = static_cast<std::int32_t>(client_height * scale);
        if (w > 0 && h > 0) {
            const auto extent = engine.offscreen_run->extent();
            const auto target_w = static_cast<std::uint32_t>(w);
            const auto target_h = static_cast<std::uint32_t>(h);
            if (target_w != extent.width || target_h != extent.height)
                engine.offscreen_run->resize(target_w, target_h);
            const auto updated = engine.offscreen_run->extent();
            engine.options.width = static_cast<int>(updated.width);
            engine.options.height = static_cast<int>(updated.height);
        }
    }
}

void update_window_surfaces(Engine& engine, std::vector<WindowSurface>& surfaces) {
    bbl::ensure_canvas_box(engine);
    if (surfaces.empty()) {
        if (engine.resize_surface)
            engine.resize_surface(engine);
        engine.offscreen_run->set_views(engine.offscreen_run->extent(), {});
        return;
    }
    flush_window_document();
    if (engine.resize_surface)
        engine.resize_surface(engine);
    std::erase_if(surfaces, [](const auto& surface) {
        if (!*surface.disposed)
            return false;
        surface.run->set_presenting(false);
        return true;
    });
    engine.surface_panes.clear();
    const auto primary = engine.offscreen_run->extent();
    if (surfaces.empty()) {
        engine.offscreen_run->set_views(primary, {});
        return;
    }
    engine.surface_panes.emplace(invalid_handle,
                                 PixelViewport{0, 0, static_cast<std::int32_t>(primary.width),
                                               static_cast<std::int32_t>(primary.height)});
    std::vector<OffscreenRun::View> views{{{}, 0, 0, primary.width, primary.height}};
    auto width = primary.width, height = primary.height;
    for (const auto& surface : surfaces) {
        if (!engine.resize_surface_canvas)
            throw InvalidCanvasState("Additional canvas has no source surface resize function.");
        const auto& doc = current_document();
        const auto& box = handle_at(doc.layout->elements, surface.canvas).rectangle;
        engine.resize_surface_canvas(*surface.run, box.width / doc.layout->pixel_ratio,
                                     box.height / doc.layout->pixel_ratio);
        const auto extent = surface.run->extent();
        engine.surface_panes.emplace(surface.canvas.value,
                                     PixelViewport{static_cast<std::int32_t>(width), 0,
                                                   static_cast<std::int32_t>(extent.width),
                                                   static_cast<std::int32_t>(extent.height)});
        views.push_back({surface.run, width, 0, extent.width, extent.height});
        width += extent.width;
        height = std::max(height, extent.height);
    }
    engine.offscreen_run->set_views({width, height}, std::move(views));
}
} // namespace

void bind_canvas_engine(const std::shared_ptr<CanvasElement>& canvas,
                        const std::shared_ptr<Engine>& engine) {
    auto& doc = current_document();
    const auto entry = std::find_if(doc.canvases.begin(), doc.canvases.end(),
                                    [&](const auto& value) { return value.second == canvas; });
    if (entry == doc.canvases.end())
        throw InvalidCanvasState("Engine canvas is not attached to this Window.");
    const UiElementHandle element = ui_element_handle_at(doc.engine, entry->first);
    if (!doc.primary_canvas)
        doc.primary_canvas = ui_element_ref(doc.engine, element);
    auto& target =
        doc.input_targets.insert_or_assign(entry->first, WindowDocument::InputTarget(engine, true))
            .first->second;
    // The engine's lowered `resizeSurface` sizes the backing store from this
    // client box, as createEngine and every frame head run it. While the host
    // still holds its pre-seeded layout (before presenter and RmlUi finish on
    // the main thread), seed from the viewport so createEngine overlaps boot
    // and resolve the exact CSS box on the first real layout or canvas size read.
    std::shared_ptr<const LayoutSnapshot> preseeded_layout;
    {
        const std::lock_guard lock(doc.host->mutex);
        if (doc.host->layout && doc.host->layout->preseeded)
            preseeded_layout = doc.host->layout;
    }
    if (preseeded_layout) {
        engine->canvas_client_width = preseeded_layout->width / preseeded_layout->pixel_ratio;
        engine->canvas_client_height = preseeded_layout->height / preseeded_layout->pixel_ratio;
        if (entry->first < doc.engine.ui_elements.size())
            doc.engine.ui_elements[entry->first].client_rect_requested = true;
        target.canvas_box_pending = true;
        engine->ensure_canvas_box = [weak_doc = doc.weak_from_this(),
                                     weak_engine = std::weak_ptr<Engine>(engine), element]() {
            const auto locked_doc = weak_doc.lock();
            const auto locked_engine = weak_engine.lock();
            if (!locked_doc || !locked_engine || document != locked_doc.get())
                return;
            const auto current_target = locked_doc->input_targets.find(element.value);
            if (current_target == locked_doc->input_targets.end() ||
                !current_target->second.canvas_box_pending)
                return;
            const auto box = window_element_size(element);
            // The measurement publishes to the display and invokes `apply_host_layout`,
            // which clears `canvas_box_pending` and resizes the engine surface. Sync here as
            // well in case the layout snapshot was already equal to `doc.layout`.
            if (const auto refreshed = locked_doc->input_targets.find(element.value);
                refreshed != locked_doc->input_targets.end() &&
                refreshed->second.canvas_box_pending) {
                refreshed->second.canvas_box_pending = false;
                const double dpr = locked_doc->layout ? locked_doc->layout->pixel_ratio : 1.0;
                apply_engine_canvas_box(*locked_engine, box.width, box.height, dpr);
            }
        };
    } else {
        const auto box = window_element_size(element);
        engine->canvas_client_width = box.width;
        engine->canvas_client_height = box.height;
    }
    engine->dom_canvas = true;
    auto surfaces = std::make_shared<std::vector<WindowSurface>>();
    engine->attach_surface = [surfaces, owner = std::weak_ptr<Engine>(engine)](
                                 const UiElementRef& element, std::shared_ptr<bool> disposed) {
        const auto target = owner.lock();
        if (!target)
            throw InvalidCanvasState("Additional surface has no owning engine.");
        auto run = window_canvas(element)->rendering_context();
        if (run == target->offscreen_run ||
            std::any_of(surfaces->begin(), surfaces->end(), [&](const auto& surface) {
                return !*surface.disposed && surface.run == run;
            }))
            throw InvalidCanvasState("Canvas already belongs to an engine surface.");
        run->set_presenting(true);
        surfaces->push_back({element, std::move(run), std::move(disposed)});
        // Input over the surface's canvas reaches the engine's controls,
        // which route it to the scene drawing there.
        current_document().input_targets.insert_or_assign(
            element.value, WindowDocument::InputTarget(target, false));
        if (!target->update_surface_layout)
            target->update_surface_layout = [surfaces](Engine& target) {
                update_window_surfaces(target, *surfaces);
            };
        update_window_surfaces(*target, *surfaces);
    };
    engine->request_platform_pointer_lock = [owner = std::weak_ptr<Engine>(engine),
                                             element](bool locked) {
        request_window_pointer_lock(owner, element, locked);
    };
}

Engine& window_document_engine() { return current_document().engine; }

void define_window_hook(std::string name, js::Callback<void()> hook) {
    current_document().hooks.insert_or_assign(std::move(name), std::move(hook));
}
const void* window_document_identity() { return std::addressof(current_document()); }
void window_location_reload() {
    current_document().host->reload_requested = true;
    EventLoop::current().close();
}
std::string window_location_search(const std::string& initial) {
    auto& location = *current_document().host->location;
    if (!location.current_search) {
        const auto measured_query = environment_variable("BBLITE_LOCATION_SEARCH");
        return location.search(measured_query.empty() ? initial : measured_query);
    }
    return location.search(initial);
}
void window_location_set_search(const std::string& value) {
    current_document().host->location->navigate(value);
    window_location_reload();
}
void window_location_assign(const std::string& target, const std::string& current) {
    const js::Url page(current);
    const js::Url destination(target, &page);
    if (destination.protocol() != page.protocol() || destination.username() != page.username() ||
        destination.password() != page.password() || destination.host() != page.host() ||
        destination.pathname() != page.pathname())
        throw js::make_dom_exception("location.assign navigates only within this document by "
                                     "its query; " +
                                         destination.href() + " is another document.",
                                     "NotSupportedError");
    window_location_set_search(destination.search());
}
namespace {
/**
 * Hands `perform` to the Window thread after earlier requests; `settle` runs on this realm with
 * its failure, empty on success.
 */
void submit_window_request(WindowWork perform, std::function<void(const std::string&)> settle) {
    auto& host = *current_document().host;
    auto& loop = EventLoop::current();
    const auto id = loop.register_completion(
        [settle = std::move(settle)](std::unique_ptr<ExternalEvent> event) {
            const auto* completion = dynamic_cast<const WindowRequest*>(event.get());
            if (!completion)
                throw std::logic_error("Incorrect Window request completion payload.");
            settle(completion->error);
        });
    try {
        auto request = std::make_unique<WindowRequest>(id, std::move(perform));
        std::lock_guard lock(host.mutex);
        if (host.stopping)
            throw WorkerTerminated{};
        host.window_requests.push_back(std::move(request));
        host.wake.notify_all();
    } catch (...) {
        loop.cancel_completion(id);
        throw;
    }
}
} // namespace
js::Promise<js::PromiseVoid> window_clipboard_write(std::string text) {
    js::Promise<js::PromiseVoid> result;
    try {
        submit_window_request(
            [text = std::move(text)](SDL_Window*, PageFullscreen&, Engine&) {
                return SDL_SetClipboardText(text.c_str()) ? std::string() : SDL_GetError();
            },
            [result](const std::string& error) {
                if (error.empty())
                    result.resolve(js::PromiseVoid{});
                else
                    result.reject(std::make_exception_ptr(std::runtime_error(error)));
            });
    } catch (...) {
        result.reject(std::current_exception());
    }
    return result;
}
void request_window_pointer_lock(std::weak_ptr<Engine> owner, UiElementHandle canvas, bool locked) {
    submit_window_request(
        [canvas, locked](SDL_Window* window, PageFullscreen&, Engine& display) {
            display.pointer_lock_requested = locked;
            sync_pointer_lock(window, display);
            if (display.pointer_locked != locked)
                return std::string(SDL_GetError());
            display.pointer_lock_canvas = locked ? std::optional{canvas} : std::nullopt;
            return std::string();
        },
        [owner, locked](const std::string& error) {
            const auto engine = owner.lock();
            if (!engine)
                return;
            if (!error.empty()) {
                engine->pointer_lock_requested = engine->pointer_locked;
                throw std::runtime_error("Pointer lock request failed: " + error);
            }
            auto& doc = current_document();
            if (const auto previous = doc.pointer_lock_owner.lock();
                previous && previous != engine) {
                previous->pointer_lock_requested = previous->pointer_locked = false;
                dispatch_platform_event(EventLoop::current(),
                                        previous->pointer_lock_change_callbacks);
            }
            doc.pointer_lock_owner = locked ? owner : std::weak_ptr<Engine>{};
            if (engine->pointer_locked == locked)
                return;
            engine->pointer_locked = locked;
            dispatch_platform_event(EventLoop::current(), engine->pointer_lock_change_callbacks);
        });
}

bool window_message_box(bool confirm, std::string message) {
    auto& host = *current_document().host;
    auto request = std::make_shared<MessageBoxRequest>();
    request->confirm = confirm;
    request->message = std::move(message);
    std::unique_lock lock(host.mutex);
    if (host.stopping)
        throw WorkerTerminated{};
    host.message_box = request;
    host.wake.notify_all();
    host.wake.wait(lock, [&] {
        return host.stopping || request->answer.has_value() || !request->error.empty();
    });
    if (!request->error.empty())
        throw std::runtime_error(request->error);
    if (!request->answer)
        throw WorkerTerminated{};
    return *request->answer;
}
namespace {
/** Fires `fullscreenchange` at the document's listeners in its own task. */
void queue_fullscreen_change() {
    EventLoop::current().post([] {
        dispatch_platform_event(EventLoop::current(), current_document().fullscreen_listeners);
    });
}
/** The display ended page fullscreen: the document fully exits it. */
void exit_page_fullscreen() {
    auto& stack = current_document().fullscreen;
    if (stack.empty())
        return;
    stack.clear();
    queue_fullscreen_change();
}
/**
 * Asks the Window thread for a window state (none keeps it) after earlier requests; `settle`
 * runs on this realm with the platform's failure, empty on success.
 */
void request_window_fullscreen(std::optional<bool> fullscreen,
                               std::function<void(const std::string&)> settle) {
    submit_window_request(
        [fullscreen](SDL_Window* window, PageFullscreen& page, Engine&) {
            if (!fullscreen)
                return std::string();
            return *fullscreen ? page.enter(window) : page.leave(window);
        },
        std::move(settle));
}
} // namespace
js::Promise<js::PromiseVoid> window_request_fullscreen(UiElementHandle element) {
    auto& doc = current_document();
    js::Promise<js::PromiseVoid> result;
    try {
        if (element != ui_document_root(doc.engine, UiDocumentPart::Html) &&
            !(doc.primary_canvas && element == *doc.primary_canvas))
            throw js::make_dom_exception(
                "Native fullscreen admits the document element and the primary canvas.",
                "NotSupportedError");
        if (!ui_is_connected(doc.engine, element))
            std::rethrow_exception(
                js::make_error("TypeError", "Fullscreen requires a connected element."));
        request_window_fullscreen(true, [element = ui_element_ref(doc.engine, element),
                                         result](const std::string& error) {
            if (!error.empty()) {
                result.reject(js::make_error("TypeError", "Fullscreen request failed: " + error));
                return;
            }
            auto& stack = current_document().fullscreen;
            const bool current = !stack.empty() && stack.back() == element;
            if (!current) {
                std::erase(stack, element);
                stack.push_back(element);
            }
            result.resolve(js::PromiseVoid{});
            if (!current)
                queue_fullscreen_change();
        });
    } catch (const WorkerTerminated&) {
        throw;
    } catch (...) {
        result.reject(std::current_exception());
    }
    return result;
}
js::Promise<js::PromiseVoid> window_exit_fullscreen() {
    auto& doc = current_document();
    js::Promise<js::PromiseVoid> result;
    try {
        if (doc.fullscreen.empty())
            std::rethrow_exception(js::make_error("TypeError", "Document not active"));
        // Below the top element the window stays fullscreen.
        const bool nested = doc.fullscreen.size() > 1;
        request_window_fullscreen(nested ? std::nullopt : std::optional(false),
                                  [nested, result](const std::string& error) {
                                      auto& stack = current_document().fullscreen;
                                      const bool changed = !stack.empty();
                                      if (nested && changed)
                                          stack.pop_back();
                                      else
                                          stack.clear();
                                      if (error.empty())
                                          result.resolve(js::PromiseVoid{});
                                      else
                                          result.reject(js::make_error(
                                              "TypeError", "Leaving fullscreen failed: " + error));
                                      if (changed)
                                          queue_fullscreen_change();
                                  });
    } catch (const WorkerTerminated&) {
        throw;
    } catch (...) {
        result.reject(std::current_exception());
    }
    return result;
}
js::Nullable<UiElementRef> window_fullscreen_element() {
    const auto& stack = current_document().fullscreen;
    return stack.empty() ? js::Nullable<UiElementRef>() : js::Nullable<UiElementRef>(stack.back());
}
bool window_on_fullscreen_change(std::uint64_t identity, js::Callback<void()> callback, bool once,
                                 ListenerLeasePtr lease) {
    return current_document().fullscreen_listeners.add(identity, std::move(callback), once,
                                                       std::move(lease));
}
void window_off_fullscreen_change(std::uint64_t identity) {
    current_document().fullscreen_listeners.remove(identity);
}
bool window_on_application_error(bool rejection, std::uint64_t identity,
                                 ApplicationErrors::Callback callback, bool once,
                                 ListenerLeasePtr lease) {
    return current_document().errors->add(rejection, identity, std::move(callback), once,
                                          std::move(lease));
}
void window_off_application_error(bool rejection, std::uint64_t identity) {
    current_document().errors->remove(rejection, identity);
}
namespace {
/**
 * How a publication meets the display: `post` leaves changes unpublished
 * while the display has not applied the previous snapshot; `await_display`
 * waits for the display to apply them; `render` ends an animation frame,
 * whose time reaches the display's next update, and also publishes when
 * nothing changed if the display's time-driven work is due by that time;
 * `query` waits for an update of the display, publishing an empty delta when
 * nothing changed, so the display answers a request made of it; `follow`
 * waits for the previous snapshot only, so the changes are an update of their
 * own; `frame` is a `follow` that ends an animation frame off the fixed
 * clock: the display's update of it ends the hold on the UI
 * (`WindowServices::render_release`).
 */
enum class DocumentPublication { post, await_display, render, query, follow, frame };

/** The distinct elements targeted reads measure on one revision before a full readback. */
constexpr std::size_t max_narrow_metric_targets = 16;

/** Adopt the display's layout: its boxes and styles, and the canvas boxes its update measured. */
void apply_host_layout(WindowDocument& doc, const std::shared_ptr<const LayoutSnapshot>& layout) {
    if (doc.layout == layout || !layout)
        return;
    const auto previous = std::exchange(doc.layout, layout);
    const auto apply_style = [&](UiElementRecord& record, std::uint32_t style_index) {
        if (style_index) {
            auto& style = record.computed_style.ensure();
            style = layout->elements.styles[style_index];
            for (auto* lengths : {&style.padding, &style.border_width})
                for (double& length : *lengths)
                    length /= layout->pixel_ratio;
        } else {
            record.computed_style.reset();
        }
    };
    if (layout->elements.is_sparse) {
        bool target_updated = false;
        for (const auto& [index, laid] : layout->elements.sparse_entries) {
            if (index >= doc.engine.ui_elements.size())
                continue;
            if (index == layout->metric_target.value)
                target_updated = true;
            auto& record = doc.engine.ui_elements[index];
            record.client_rect = laid.rectangle;
            record.content_box = laid.content_box;
            apply_style(record, laid.style);
        }
        if (!target_updated && layout->metric_target.value < doc.engine.ui_elements.size()) {
            auto& record = doc.engine.ui_elements[layout->metric_target.value];
            record.client_rect = {};
            record.content_box = {};
            record.computed_style.reset();
        }
    } else {
        const bool prev_dense = previous && !previous->elements.is_sparse;
        for (std::size_t index = 0;
             index < layout->elements.size() && index < doc.engine.ui_elements.size(); ++index) {
            if (!layout->elements.slots[index] && prev_dense && index < previous->elements.size() &&
                !previous->elements.slots[index])
                continue;
            const auto& laid = layout->elements[index];
            auto& record = doc.engine.ui_elements[index];
            record.client_rect = laid.rectangle;
            record.content_box = laid.content_box;
            if (!laid.style && prev_dense && index < previous->elements.size() &&
                !previous->elements[index].style)
                continue;
            apply_style(record, laid.style);
        }
    }
    for (const auto& [index, canvas] : doc.canvases) {
        // A canvas the update did not measure keeps its box.
        if (index >= layout->elements.size() || !layout->measured_canvas(index))
            continue;
        const auto& box = layout->elements[index].rectangle;
        const auto target = doc.input_targets.find(index);
        const auto engine =
            target != doc.input_targets.end() ? target->second.engine.lock() : nullptr;
        if (engine) {
            if (target->second.engine_canvas) {
                target->second.canvas_box_pending = false;
                apply_engine_canvas_box(*engine, box.width / layout->pixel_ratio,
                                        box.height / layout->pixel_ratio, layout->pixel_ratio);
            }
        } else if (box.width > 0 && box.height > 0) {
            canvas->resize_layout(static_cast<std::uint32_t>(std::round(box.width)),
                                  static_cast<std::uint32_t>(std::round(box.height)));
        }
    }
}

/**
 * Publish the document's changes, stamped with the realm's fixed capture time. A targeted
 * update of the display measures `metric_batch` with `metric_target`.
 */
void publish_window_document(DocumentPublication mode, UiElementHandle metric_target = {},
                             std::span<const UiElementHandle> metric_batch = {},
                             bool for_render = false) {
    auto& doc = current_document();
    auto& host = *doc.host;
    const bool ordered = mode != DocumentPublication::post;
    const bool wait =
        ordered && mode != DocumentPublication::follow && mode != DocumentPublication::frame;
    const bool defer_paint_publication =
        !for_render &&
        (mode == DocumentPublication::query || mode == DocumentPublication::await_display);
    const auto await_display = [&](std::unique_lock<std::mutex>& lock, std::uint64_t revision) {
        host.wake.wait(lock, [&] { return host.stopping || host.completed >= revision; });
        if (host.stopping)
            throw WorkerTerminated{};
    };
    const auto input_revision = doc.engine.dom_input ? doc.engine.dom_input->revision : 0;
    const bool changed =
        doc.published_revision != doc.engine.ui_revision ||
        doc.published_input_revision != input_revision ||
        doc.published_canvas_revision != doc.engine.ui_canvas_revision ||
        doc.published_focus_revision != doc.engine.ui_focus_revision ||
        doc.published_text_selection_revision != doc.engine.ui_text_selection_revision;
    // One snapshot is applied at a time, since a text-only snapshot is a delta
    // over the one before it. Without waiting, changes stay unpublished until
    // the display has applied that earlier snapshot.
    bool publish = true;
    {
        std::unique_lock lock(host.mutex);
        if (host.stopping)
            throw WorkerTerminated{};
        if (host.completed < host.requested) {
            if (ordered) {
                // A posted snapshot the display has not taken becomes a measurement, so the
                // display lays it out and leaves its paint work to the next frame: this
                // read's own when the document is still as posted, in one update instead of
                // two; otherwise the root's, which every snapshot holds. The display's first
                // layout stays whole, since it measures the canvases, and so does a frame's
                // document, whose update runs the page's animations and ends the hold on the UI.
                if (!host.capture_frame_count && host.pending && host.layout &&
                    !host.layout->preseeded && !host.render_release &&
                    !host.pending->force_all_metrics) {
                    if (defer_paint_publication)
                        host.pending->defer_paint = true;
                    if (metric_target.value != invalid_handle &&
                        host.pending->metric_target.value == invalid_handle) {
                        host.pending->metric_target =
                            changed ? doc.engine.ui_document_roots.html : metric_target;
                        if (!changed)
                            host.pending->metric_batch.assign(metric_batch.begin(),
                                                              metric_batch.end());
                    }
                }
                await_display(lock, host.requested);
            } else {
                publish = false;
            }
        }
    }
    // Snapshot source state on its owner before taking the presentation lock.
    const auto text_since =
        doc.published_input_revision == input_revision &&
                doc.published_focus_revision == doc.engine.ui_focus_revision &&
                doc.published_text_selection_revision == doc.engine.ui_text_selection_revision &&
                doc.engine.ui_only_text_changed_since(doc.published_revision,
                                                      doc.published_text_revision)
            ? std::optional(doc.published_text_revision)
            : std::nullopt;
    const auto records_since = doc.published_canvas_revision == doc.engine.ui_canvas_revision &&
                                       doc.engine.ui_only_records_changed_since(
                                           doc.published_revision, doc.published_record_revision)
                                   ? std::optional(doc.published_record_revision)
                                   : std::nullopt;
    const auto display_edit_epoch = host.display_edit_epoch.load(std::memory_order_acquire);
    const bool include_display_edits = display_edit_epoch != doc.published_display_edit_epoch;
    const bool include_dom_input = !records_since || doc.published_input_revision != input_revision;
    auto snapshot =
        publish && changed
            ? snapshot_document(doc.engine, text_since, doc.published_canvas_revision,
                                records_since, &doc.published_retired, include_display_edits,
                                include_dom_input, &doc.engine.ui_dirty_elements)
            : nullptr;
    std::unique_lock lock(host.mutex);
    if (host.stopping)
        throw WorkerTerminated{};
    const auto time = EventLoop::current().fixed_animation_time();
    // The display is current when its latest update ran at the latest
    // published time and left no time-driven work due by now; otherwise an
    // empty delta waits for its update.
    const bool current = host.next_update && host.time == host.next_update->milliseconds &&
                         !host.next_update->due(*time);
    // Keep targeted metric reads narrow across up to 16 distinct elements on
    // the same revision before promoting to a full layout readback.
    const bool detached_target = !snapshot && metric_target.value != invalid_handle &&
                                 !ui_is_connected(doc.engine, metric_target);
    const bool target_covered =
        !host.layout ||
        (!host.layout->preseeded &&
         (detached_target ||
          (metric_target.value == invalid_handle
               ? host.layout->metric_target.value == invalid_handle
               : ((!host.layout->lazy_rects &&
                   host.layout->metric_target.value == invalid_handle) ||
                  host.layout->metric_target == metric_target ||
                  std::find(host.layout->metric_targets.begin(), host.layout->metric_targets.end(),
                            metric_target) != host.layout->metric_targets.end() ||
                  std::binary_search(host.layout->measured_indices.begin(),
                                     host.layout->measured_indices.end(), metric_target.value)))));
    const bool incomplete = host.layout && !target_covered;
    if (snapshot) {
        snapshot->metric_target = metric_target;
        snapshot->defer_paint = defer_paint_publication;
        if (metric_target.value != invalid_handle)
            snapshot->metric_batch.assign(metric_batch.begin(), metric_batch.end());
    } else if (publish && (incomplete || mode == DocumentPublication::query ||
                           (mode == DocumentPublication::render && !current))) {
        snapshot = std::make_unique<DocumentSnapshot>();
        snapshot->text_updates.emplace();
        snapshot->defer_paint = defer_paint_publication;
        if (incomplete && metric_target.value != invalid_handle &&
            mode != DocumentPublication::render && mode != DocumentPublication::query) {
            if (host.layout->metric_targets.size() < max_narrow_metric_targets) {
                snapshot->metric_target = metric_target;
                snapshot->metric_batch.assign(metric_batch.begin(), metric_batch.end());
                snapshot->metric_read_only = true;
            } else {
                snapshot->force_all_metrics = true;
            }
        }
    }
    if (snapshot || mode == DocumentPublication::render)
        host.time = time;
    if (snapshot) {
        if (!time && EventLoop::current().awaiting_rendering_update())
            host.layout_awaits_render = true;
        snapshot->scroll_requests = std::exchange(doc.engine.ui_scroll_requests, {});
        const bool is_text_only = snapshot->text_updates.has_value();
        host.pending = std::move(snapshot);
        doc.published_revision = doc.engine.ui_revision;
        doc.published_text_revision = doc.engine.ui_text_revision;
        doc.published_record_revision = doc.engine.ui_record_revision;
        doc.published_canvas_revision = doc.engine.ui_canvas_revision;
        doc.published_focus_revision = doc.engine.ui_focus_revision;
        doc.published_text_selection_revision = doc.engine.ui_text_selection_revision;
        doc.published_input_revision = input_revision;
        if (!is_text_only) {
            doc.published_display_edit_epoch = display_edit_epoch;
            drain_ui_dirty_elements(doc.engine);
        }
        const auto revision = ++host.requested;
        if (mode == DocumentPublication::frame)
            host.render_release = revision;
        host.wake.notify_all();
        if (wait)
            await_display(lock, revision);
    } else if (mode == DocumentPublication::frame) {
        // The display already holds the frame's document.
        host.layout_awaits_render = false;
        host.wake.notify_all();
    }
    const auto layout = host.completed >= host.requested ? host.layout : nullptr;
    lock.unlock();
    if (layout)
        apply_host_layout(doc, layout);
}

/** Finish any measured layout after the animation callbacks and their microtasks.
 * The fixed clock also advances CSS animations to the frame's capture time. */
void render_window_document() {
    auto& doc = current_document();
    reclaim_ui_elements(doc.engine);
    auto& host = *doc.host;
    if (EventLoop::current().fixed_animation_time())
        publish_window_document(DocumentPublication::render);
    // A canvas can start publishing before the engine selects a fixed clock.
    // Waiting for the periodic document tick would lose its first capture frames.
    else if (host.capture_frame_count && (host.layout_awaits_render || !doc.canvases.empty()))
        publish_window_document(DocumentPublication::await_display, {}, {}, true);
    else {
        // The realm goes on: the display ends the hold with its update of this frame's document.
        if (host.layout_awaits_render)
            publish_window_document(DocumentPublication::frame);
        return;
    }
    host.layout_awaits_render = false;
    host.wake.notify_all();
}

void flush_window_document() {
    sync_ui_packaged_responses();
    publish_window_document(DocumentPublication::await_display);
}

void follow_window_document() {
    // A screenshot run waits for the display's layout of the changes too.
    if (current_document().host->capture_frame_count) {
        flush_window_document();
        return;
    }
    sync_ui_packaged_responses();
    publish_window_document(DocumentPublication::follow);
}
} // namespace

void update_window_document(bool wait) {
    auto& host = *current_document().host;
    if (wait && !host.capture_frame_count) {
        // While the display still creates its page it has laid nothing out to adopt (its
        // layout is the pre-seeded one): the realm goes on, and each read that needs a box
        // resolves it, as `bind_canvas_engine` defers an engine canvas's. A screenshot run
        // waits all the same.
        const std::lock_guard lock(host.mutex);
        wait = !host.layout || !host.layout->preseeded;
    }
    if (wait) {
        flush_window_document();
        return;
    }
    sync_ui_packaged_responses();
    publish_window_document(DocumentPublication::post);
}
namespace {
/** The display's latest layout; `screen` asks for one that carries the screen's metrics. */
std::shared_ptr<const LayoutSnapshot> window_host_layout(bool screen = false) {
    auto& doc = current_document();
    {
        const std::lock_guard lock(doc.host->mutex);
        if (doc.host->stopping)
            throw WorkerTerminated{};
        // Display metrics do not depend on pending DOM or canvas writes.
        // Leave doc.layout adoption to update_window_document, which also
        // propagates rectangles and canvas sizes to the owning realm.
        if (doc.host->layout &&
            (!screen || (doc.host->layout->screen_known && !doc.host->capture_frame_count)))
            return doc.host->layout;
    }
    // The first read still needs the host's initial layout and display scale.
    flush_window_document();
    return doc.layout;
}
} // namespace

double window_device_pixel_ratio() {
    const auto layout = window_host_layout();
    return layout ? layout->pixel_ratio : 1;
}
InputCapabilities window_input_capabilities() {
    const auto layout = window_host_layout();
    if (!layout)
        throw std::logic_error("Window input has no layout snapshot.");
    return layout->input;
}
UiClientRect window_viewport_size() {
    const auto layout = window_host_layout();
    if (!layout)
        throw std::logic_error("Window viewport has no layout snapshot.");
    return {0, 0, std::round(layout->width / layout->pixel_ratio),
            std::round(layout->height / layout->pixel_ratio)};
}
ScreenMetrics window_screen_metrics() {
    auto& doc = current_document();
    if (!doc.host->screen_requested.exchange(true))
        ++doc.engine.ui_revision;
    const auto layout = window_host_layout(true);
    if (!layout || !layout->screen_known)
        throw std::logic_error("Window screen has no layout snapshot.");
    return layout->screen;
}
const void* window_screen_identity() { return std::addressof(current_document().screen_identity); }
namespace {
void adopt_window_pointer_states() {
    auto& doc = current_document();
    std::shared_ptr<const std::vector<std::uint8_t>> states;
    {
        const std::lock_guard lock(doc.host->mutex);
        if (doc.host->stopping)
            throw WorkerTerminated{};
        states = doc.host->pointer_states;
    }
    // Rectangles and styles adopt with their published document in update_window_document.
    for (std::size_t index = 0;
         states && index < states->size() && index < doc.engine.ui_elements.size(); ++index)
        doc.engine.ui_elements[index].pointer_states = (*states)[index];
}
std::pair<double, double> window_gpu_canvas_size(UiElementHandle element) {
    auto& doc = current_document();
    if (const auto target = doc.input_targets.find(element.value);
        target != doc.input_targets.end()) {
        if (const auto canvas_engine = target->second.engine.lock())
            bbl::ensure_canvas_box(*canvas_engine);
    }
    const auto canvas = window_canvas(element);
    return std::pair{static_cast<double>(canvas->width()), static_cast<double>(canvas->height())};
}
} // namespace
std::optional<DomEventTarget> window_element_at(double x, double y) {
    auto& doc = current_document();
    {
        const std::lock_guard lock(doc.host->mutex);
        if (doc.host->stopping)
            throw WorkerTerminated{};
        doc.host->hit_point = std::pair{x, y};
    }
    publish_window_document(DocumentPublication::query);
    const std::lock_guard lock(doc.host->mutex);
    doc.host->hit_point.reset();
    return std::exchange(doc.host->hit_target, std::nullopt);
}
namespace {
const LayoutSnapshot& window_measure_element_layout(UiElementHandle element,
                                                    std::span<const UiElementHandle> batch = {}) {
    sync_ui_packaged_responses();
    auto& doc = current_document();
    if (element.value < doc.engine.ui_elements.size())
        doc.engine.ui_elements[element.value].client_rect_requested = true;
    publish_window_document(DocumentPublication::await_display, element, batch);
    const auto& layout = doc.layout;
    if (!layout || element.value >= layout->elements.size())
        throw std::out_of_range("Window element has no layout box.");
    return *layout;
}
UiClientRect measure_window_element(UiElementHandle element,
                                    std::span<const UiElementHandle> batch = {}) {
    const auto& layout = window_measure_element_layout(element, batch);
    return handle_at(layout.elements, element).rectangle.scaled(1.0 / layout.pixel_ratio);
}
} // namespace
UiClientRect window_element_size(UiElementHandle element) {
    return measure_window_element(element);
}
UiContentBox window_element_content_box(UiElementHandle element) {
    const auto& layout = window_measure_element_layout(element);
    return handle_at(layout.elements, element).content_box.scaled(1.0 / layout.pixel_ratio);
}
std::shared_ptr<CanvasElement> window_canvas(UiElementHandle element) {
    auto& doc = current_document();
    if (element.value >= doc.engine.ui_elements.size() ||
        handle_at(doc.engine.ui_elements, element).tag != "canvas") {
        throw InvalidCanvasState("Window element is not a canvas.");
    }
    const auto found = doc.canvases.find(element.value);
    if (found != doc.canvases.end())
        return found->second;
    // A DOM canvas starts with its backing-store default, independent of CSS
    // layout. Engine creation sizes its own context; transfer preserves this
    // value until the receiving source explicitly changes it.
    auto endpoint = doc.host->create_endpoint(300, 150);
    auto canvas = js::make_gc_shared<CanvasElement>(endpoint);
    doc.canvases.emplace(element.value, canvas);
    doc.update_capture_ready();
    handle_at(doc.engine.ui_elements, element).external_gpu_canvas = true;
    ++doc.engine.ui_revision;
    {
        std::lock_guard lock(doc.host->mutex);
        doc.host->canvases.emplace(element.value, std::move(endpoint));
    }
    return canvas;
}
void window_defer_capture_until_canvas_ready() {
    auto& doc = current_document();
    doc.wait_for_canvas_ready = true;
    doc.update_capture_ready();
}

void ResizeObserver::observe(UiElementHandle element) {
    if (observed_.empty()) {
        auto owner = self_.lock();
        if (!owner)
            throw std::logic_error("ResizeObserver must be created by its Window realm.");
        current_document().observers.push_back(std::move(owner));
    }
    if (std::ranges::find(observed_, element, &std::pair<UiElementHandle, UiClientRect>::first) ==
        observed_.end())
        observed_.emplace_back(element, UiClientRect{-1, -1, -1, -1});
}
void ResizeObserver::unobserve(UiElementHandle element) {
    if (std::erase_if(observed_, [&](const auto& entry) { return entry.first == element; }) &&
        observed_.empty())
        disconnect();
}
void ResizeObserver::disconnect() {
    observed_.clear();
    std::erase_if(current_document().observers,
                  [this](const auto& observer) { return observer.get() == this; });
}
void ResizeObserver::deliver() {
    // Each element is read on its own, in order, as before. A read that publishes takes the
    // elements read after it along, this observer's and then those of the observers delivered
    // next, so the display measures them in the same update and their reads find them
    // covered; a read the document changed before publishes again. The display handles an
    // inline SVG and a canvas target on their own, so a run of elements ends before one.
    auto& doc = current_document();
    const std::size_t upcoming_limit = observed_.size() + max_narrow_metric_targets;
    std::vector<UiElementHandle> upcoming;
    upcoming.reserve(upcoming_limit);
    for (const auto& entry : observed_)
        upcoming.push_back(entry.first);
    const auto self = std::find_if(doc.observers.begin(), doc.observers.end(),
                                   [this](const auto& observer) { return observer.get() == this; });
    for (auto later = self == doc.observers.end() ? self : std::next(self);
         later != doc.observers.end() && upcoming.size() < upcoming_limit; ++later) {
        for (const auto& entry : (*later)->observed_) {
            if (upcoming.size() == upcoming_limit)
                break;
            upcoming.push_back(entry.first);
        }
    }
    const auto batchable = [&](UiElementHandle element) {
        if (element.value >= doc.engine.ui_elements.size())
            return false;
        const auto& record = doc.engine.ui_elements[element.value];
        return !record.svg_namespace && record.tag != "canvas";
    };
    bool changed = false;
    std::size_t position = 0;
    for (auto& [element, prior] : observed_) {
        std::size_t run = 0;
        if (batchable(upcoming[position])) {
            while (run + 1 < max_narrow_metric_targets && position + 1 + run < upcoming.size() &&
                   batchable(upcoming[position + 1 + run]))
                ++run;
        }
        const auto batch = std::span<const UiElementHandle>(upcoming).subspan(position + 1, run);
        const auto next = measure_window_element(element, batch);
        changed |= prior.width != next.width || prior.height != next.height;
        prior = next;
        ++position;
    }
    if (changed)
        EventLoop::current().dispatch_callback(callback_);
}
std::shared_ptr<ResizeObserver> create_resize_observer(ResizeObserver::Callback callback) {
    auto observer = js::make_gc_shared<ResizeObserver>(std::move(callback));
    observer->self_ = observer;
    return observer;
}
void MutationObserver::observe(UiElementHandle element,
                               std::optional<std::vector<std::string>> filter, bool subtree) {
    if (observed_.empty()) {
        auto owner = self_.lock();
        if (!owner)
            throw std::logic_error("MutationObserver requires its Window realm factory.");
        current_document().mutation_observers.push_back(std::move(owner));
    }
    observed_.insert_or_assign(element.value, Observation{std::move(filter), subtree});
}
void MutationObserver::forget(UiElementHandle element) {
    if (observed_.erase(element.value) && observed_.empty())
        disconnect();
}
void MutationObserver::disconnect() {
    observed_.clear();
    pending_ = false;
    std::erase_if(current_document().mutation_observers,
                  [this](const auto& observer) { return observer.get() == this; });
}
void MutationObserver::notify(UiElementHandle element, const std::string& attribute) {
    if (pending_)
        return;
    // The changed element itself, or an ancestor observed with its subtree, as it is now.
    const auto observes = [&](UiElementHandle node, bool descendant) {
        const auto entry = observed_.find(node.value);
        return entry != observed_.end() && (!descendant || entry->second.subtree) &&
               (!entry->second.filter ||
                std::find(entry->second.filter->begin(), entry->second.filter->end(), attribute) !=
                    entry->second.filter->end());
    };
    Engine& engine = window_document_engine();
    bool observed = observes(element, false);
    for (UiElementHandle node = handle_at(engine.ui_elements, element).parent;
         !observed && node.value != invalid_handle;
         node = handle_at(engine.ui_elements, node).parent)
        observed = observes(node, true);
    if (!observed)
        return;
    pending_ = true;
    EventLoop::current().queue_microtask([weak = self_] {
        if (auto owner = weak.lock(); owner && owner->pending_) {
            owner->pending_ = false;
            EventLoop::current().dispatch_callback(owner->callback_);
        }
    });
}
std::shared_ptr<MutationObserver> create_mutation_observer(MutationObserver::Callback callback) {
    auto observer = js::make_gc_shared<MutationObserver>(std::move(callback));
    observer->self_ = observer;
    return observer;
}
std::shared_ptr<MediaQueryList> create_media_query(std::string query) {
    auto media = js::make_gc_shared<MediaQueryList>(
        std::move(query), window_device_pixel_ratio, system_reduced_motion,
        window_input_capabilities, window_viewport_size);
    current_document().media.push_back(media);
    return media;
}

static Iteration<int> window_application_iterations(WorkerEntry initialize, EngineOptions options) {
    try {
        const auto frame_options = read_frame_options();
        // BBLITE_CAPTURE_ENGINE_FRAMES=1: the screenshot frame counts engine frames.
        const auto engine_frame_capture = environment_variable("BBLITE_CAPTURE_ENGINE_FRAMES");
        std::uint64_t capture_frame_count = 0;
        if (!engine_frame_capture.empty()) {
            if (engine_frame_capture != "1" || frame_options.screenshot_path.empty() ||
                frame_options.screenshot_frame < 0 || frame_options.screenshot_frame > 1000000) {
                throw std::invalid_argument("BBLITE_CAPTURE_ENGINE_FRAMES=1 requires a screenshot "
                                            "and a screenshot frame in [0, 1000000].");
            }
            capture_frame_count = static_cast<std::uint64_t>(frame_options.screenshot_frame) + 1;
        }
        // The final screenshot counts engine frames under engine-frame
        // capture, presented frames otherwise; checkpoints count the same.
        const long final_frame = capture_frame_count ? static_cast<long>(capture_frame_count - 1)
                                                     : std::max(0L, frame_options.screenshot_frame);
        const auto screenshot_checkpoints = window_screenshot_checkpoints(
            environment_variable("BBLITE_SCREENSHOT_FRAMES"), frame_options, final_frame);
        for (const auto& checkpoint : screenshot_checkpoints) {
            std::filesystem::remove(detail::utf8_file_path(checkpoint.path));
            std::filesystem::remove(detail::utf8_file_path(checkpoint.path + ".build-stamp"));
        }
        SDL_InitFlags init_flags = SDL_INIT_VIDEO | SDL_INIT_EVENTS;
        SDL_SetHint(SDL_HINT_MOUSE_FOCUS_CLICKTHROUGH, "1");
        if (!SDL_Init(init_flags))
            throw std::runtime_error(SDL_GetError());
#if BBLITE_HAS_GAMEPAD
        // Defer SDL_INIT_GAMEPAD until after the first window present so cold
        // startup does not block on OS controller/HID enumeration before present=0.
        bool gamepad_subsystem_initialized = false;
#endif
        struct Quit {
            ~Quit() {
                if (!active_sdl_application)
                    SDL_Quit();
            }
        } quit;
        configure_run_surface(options);
        using Window = std::unique_ptr<SDL_Window, decltype(&SDL_DestroyWindow)>;
        Window window(
            SDL_CreateWindow(
                options.title.c_str(), options.width, options.height,
                run_window_flags(SDL_WINDOW_RESIZABLE | SDL_WINDOW_HIGH_PIXEL_DENSITY |
                                     (frame_options.test_pass ? SDL_WINDOW_NOT_FOCUSABLE : 0),
                                 options)),
            &SDL_DestroyWindow);
        if (!window)
            throw std::runtime_error(SDL_GetError());
        const GpuBackend& backend = selected_gpu_backend();
        std::shared_ptr<WindowPresenter> presenter;
        const bool cpu_profile = environment_variable("BBLITE_CPU_PROFILE") == "1";
        FrameRateProfile ui_frame_rate("ui-fps");
        FrameRateProfile window_frame_rate("window-fps");
        // A frame budget or capture bounds the run: a clock that stops ticking fails it.
        WindowFrameClock compositor_clock(cpu_profile, capture_frame_count != 0 ||
                                                           frame_options.frame_budget() > 0);
        // Under the fixed capture clock each repaint waits for its animation
        // frame, as the browser capture's turns do, paced or not.
        const bool fixed_clock = frame_options.frame_delta_ms > 0;
        /** Runs until the user closes it: no fixed clock, frame budget or capture. */
        const bool interactive_run = !fixed_clock && frame_options.frame_budget() == 0 &&
                                     frame_options.screenshot_path.empty();
        const bool batched_repaints = compositor_clock.available() || fixed_clock;
        // Reload replaces realm-owned state while keeping the native window and device.
        const auto location = std::make_shared<WindowLocation>();
        for (;;) {
            auto services = std::make_shared<WindowServices>(
                presenter ? std::shared_ptr<OffscreenDevice>(presenter, &presenter->device())
                          : std::shared_ptr<OffscreenDevice>{},
                capture_frame_count);
            services->location = location;
            const auto wake_window = [services] {
                {
                    std::lock_guard lock(services->mutex);
                }
                services->wake.notify_all();
            };
            // A presenter that can tell when the GPU work that kept it from presenting completed
            // wakes this thread instead of being polled. Its callback owns `services`, whose
            // graphics device owns the presenter: detached when this realm's services go.
            bool presenter_wakes = false;
            const auto attach_presenter_wake = [&] {
                presenter_wakes = presenter->set_wake_callback([services] {
                    services->presenter_wake.store(true);
                    {
                        std::lock_guard lock(services->mutex);
                    }
                    services->wake.notify_all();
                });
            };
            struct DetachPresenterWake {
                const std::shared_ptr<WindowPresenter>& presenter;
                ~DetachPresenterWake() {
                    if (presenter)
                        presenter->set_wake_callback({});
                }
            } detach_presenter_wake{presenter};
            if (presenter)
                attach_presenter_wake();
            // Start off-thread GPU device creation (when supported by the backend) before
            // starting the application realm and RmlUi runtime. Declared before `application`
            // and `Stop` so teardown joins `application` first, then joins/destroys any
            // unfinished background device while `services` is still alive for `wake_window`.
            std::unique_ptr<PendingWindowPresenter> pending_presenter;
            if (!presenter && backend.start_window_presenter)
                pending_presenter = backend.start_window_presenter(wake_window);
            compositor_clock.set_notifier(wake_window);
            services->inbox->set_animation_frame_notifier(wake_window);
            struct ClearClockNotifier {
                WindowFrameClock& clock;
                EventLoop::Inbox& inbox;
                ~ClearClockNotifier() {
                    clock.set_notifier({});
                    inbox.set_animation_frame_notifier({});
                }
            } clear_clock_notifier{compositor_clock, *services->inbox};
            Engine display;
            display.options = options;
            dom_input(display).canvas_background = false;
            std::unique_ptr<UiRmlRuntime, decltype(&destroy_ui_rml_runtime)> ui(
                nullptr, &destroy_ui_rml_runtime);
            // Pre-seed viewport, display scale, and input capabilities before starting the
            // application realm so initial queries (`devicePixelRatio`, `innerWidth`/`innerHeight`,
            // media queries) return immediately while GPU device and UI runtime creation overlap
            // on this thread.
            {
                int initial_width = 0, initial_height = 0;
                if (SDL_GetWindowSizeInPixels(window.get(), &initial_width, &initial_height) &&
                    initial_width > 0 && initial_height > 0) {
                    const float density = SDL_GetWindowDisplayScale(window.get());
                    const float effective_density = density > 0 ? density : 1.0f;
                    const float pixel_density = SDL_GetWindowPixelDensity(window.get());
                    const float effective_pixel_density = pixel_density > 0 ? pixel_density : 1.0f;
                    const auto safe_area = window_safe_area(window.get(), display);
                    update_engine_canvas_metrics(display, initial_width, initial_height,
                                                 effective_density, effective_pixel_density,
                                                 safe_area);
                    auto initial_layout = std::make_shared<LayoutSnapshot>();
                    initial_layout->lazy_rects = true;
                    initial_layout->preseeded = true;
                    initial_layout->width = display.ui_page_viewport.pixels.width;
                    initial_layout->height = display.ui_page_viewport.pixels.height;
                    initial_layout->pixel_ratio = effective_density;
                    initial_layout->input = platform_input_capabilities();
                    services->layout = std::move(initial_layout);
                }
            }
            std::atomic<bool> finished = false;
            std::exception_ptr application_error;
#if BBLITE_HAS_AUDIO
            // SDL initializes audio lazily on this, its main thread, on first audio use:
            // announce before the application realm starts and wake this thread on demand.
            audio_announce_subsystem([services] {
                {
                    const std::lock_guard lock(services->mutex);
                }
                services->wake.notify_all();
            });
#endif
            std::thread application([&] {
                try {
                    const js::RealmScope state;
                    EventLoop loop(services->inbox);
#if !BBLITE_HAS_ENGINE
                    // No engine startup will select this realm's capture clock.
                    if (frame_options.frame_delta_ms > 0)
                        loop.use_fixed_animation_time(frame_options.frame_delta_ms);
#endif
                    auto owner = std::make_shared<WindowDocument>(services, options);
                    document = owner.get();
                    struct Reset {
                        WindowDocument& doc;
                        ~Reset() {
                            for (auto& [index, target] : doc.input_targets) {
                                static_cast<void>(index);
                                if (const auto engine = target.engine.lock())
                                    engine->ensure_canvas_box = {};
                            }
                            document = nullptr;
                        }
                    } reset{*owner};
                    WorkerRealm realm(loop, {}, services);
                    realm.provide_host_accessor(HostAccessor::device_pixel_ratio,
                                                window_device_pixel_ratio);
                    ApplicationErrors errors(loop, owner->engine);
                    owner->errors = &errors;
                    loop.on_rendering_update(render_window_document);
                    realm.on_platform_event([services](std::unique_ptr<ExternalEvent> packet) {
                        if (const auto* pointer = dynamic_cast<WindowPointerEvent*>(packet.get())) {
                            EventLoop::current().dispatch_callback(
                                [&] { dispatch_canvas_input(*pointer); });
                            return;
                        }
                        if (const auto* visibility =
                                dynamic_cast<WindowVisibilityEvent*>(packet.get())) {
                            EventLoop::current().dispatch_callback([&] {
                                set_document_hidden(window_document_engine(), visibility->hidden);
                            });
                            return;
                        }
                        if (const auto* entry = dynamic_cast<WindowReplayEntry*>(packet.get())) {
                            EventLoop::current().dispatch_callback(
                                [&] { answer_replay_entry(entry->code); });
                            return;
                        }
                        if (dynamic_cast<WindowFullscreenExit*>(packet.get())) {
                            exit_page_fullscreen();
                            return;
                        }
                        if (dynamic_cast<WindowPointerLockExit*>(packet.get())) {
                            auto& owner = current_document().pointer_lock_owner;
                            if (const auto engine = owner.lock()) {
                                engine->pointer_lock_requested = engine->pointer_locked = false;
                                dispatch_platform_event(EventLoop::current(),
                                                        engine->pointer_lock_change_callbacks);
                            }
                            owner.reset();
                            return;
                        }
                        // Acknowledge document input however its dispatch ends,
                        // so the display can finish any pending input wait.
                        const auto handled = js::finally([&] {
                            {
                                const std::lock_guard lock(services->mutex);
                                ++services->input_handled;
                            }
                            services->wake.notify_all();
                        });
                        if (const auto* focus = dynamic_cast<WindowFocusEvent*>(packet.get())) {
                            auto& doc_engine = window_document_engine();
                            if (focus->expected_element &&
                                doc_engine.ui_focused_element != *focus->expected_element)
                                return;
                            if (focus->element.value != invalid_handle &&
                                !ui_element_live(doc_engine, focus->element))
                                return;
                            doc_engine.ui_focus_modality_keyboard = focus->keyboard;
                            ui_record_focus(doc_engine, focus->element, focus->visible);
                            return;
                        }
                        if (const auto* event = dynamic_cast<WindowDomEvent*>(packet.get())) {
                            // Adopt any newer display layout (and resize engine backing stores)
                            // before DOM listeners such as `window` `resize` read canvas sizes,
                            // once the display has caught up with published realm snapshots.
                            auto& doc = current_document();
                            std::shared_ptr<const LayoutSnapshot> completed_layout;
                            {
                                const std::lock_guard lock(doc.host->mutex);
                                if (doc.host->stopping)
                                    throw WorkerTerminated{};
                                if (doc.host->completed >= doc.host->requested)
                                    completed_layout = doc.host->layout;
                            }
                            if (completed_layout)
                                apply_host_layout(doc, completed_layout);
                            event->batch->dispatch(window_document_engine(),
                                                   [](auto& callback, const auto& payload) {
                                                       EventLoop::current().dispatch_callback(
                                                           [&] { callback(payload); });
                                                   });
                            return;
                        }
                        auto* event = dynamic_cast<WindowEvent*>(packet.get());
                        if (!event)
                            throw std::logic_error("Unknown Window event.");
                        auto& engine = window_document_engine();
                        // The display can still show an element the realm has let go of.
                        if (!ui_element_live(engine, event->element))
                            return;
                        if (event->checked)
                            ui_set_checked(engine, event->element, *event->checked);
                        if (event->toggle_open)
                            ui_set_boolean_attribute(
                                engine, event->element, "open",
                                !ui_has_attribute(engine, event->element, "open"));
                        if (event->selected_option &&
                            (event->selected_option->value == invalid_handle ||
                             ui_element_live(engine, *event->selected_option)))
                            ui_set_selection(engine, event->element, *event->selected_option);
                        if (event->form_value)
                            ui_set_form_value(engine, event->element, *event->form_value);
                        if (event->mouse.dom) {
                            const ProgramEventState program_state(event->mouse.dom);
                            dom_input(engine).pointer.dispatch(
                                event->mouse,
                                [](auto& callback, const auto& payload) {
                                    EventLoop::current().dispatch_callback(
                                        [&] { callback(payload); });
                                },
                                &engine);
                            return;
                        }
                        const auto& record = handle_at(engine.ui_elements, event->element);
                        if (event->type == "click") {
                            const auto callbacks = record.click_callbacks;
                            for (const auto& callback : callbacks)
                                EventLoop::current().dispatch_callback(callback);
#if BBLITE_HAS_BROWSER_FILE
                            EventLoop::current().dispatch_callback(
                                [&] { js::activate_file_element(engine, event->element); });
#endif
                        } else if (const auto found = record.event_callbacks.find(event->type);
                                   found != record.event_callbacks.end()) {
                            const auto listeners = found->second;
                            listeners->dispatch_with(
                                [](auto& callback, const PlatformMouseEvent& pointer) {
                                    EventLoop::current().dispatch_callback(
                                        [&] { callback(pointer); });
                                },
                                event->mouse);
                        }
                    });
                    loop.run(
                        [&] {
                            initialize(realm);
                            // The initial document includes startup's microtasks,
                            // before presentation begins consuming Window input.
                            loop.after_microtasks(tick_document);
                        },
                        [&] {
                            dispatch_page_lifecycle(
                                window_document_engine(), [&](auto& callback, const auto& payload) {
                                    loop.dispatch_callback([&] { callback(payload); });
                                });
                        });
                } catch (const WorkerTerminated&) {
                } catch (...) {
                    application_error = std::current_exception();
                }
                {
                    const std::lock_guard lock(services->mutex);
                    finished = true;
                }
                services->wake.notify_all();
            });
            // Shutdown uses the realm inbox rather than a C++ stop token. Keep
            // the join exception-safe without requiring libc++'s newer jthread.
            struct Stop {
                std::shared_ptr<WindowServices> services;
                std::thread& application;
                ~Stop() {
                    services->stop();
#if BBLITE_HAS_AUDIO
                    audio_cancel_subsystem();
#endif
                    if (application.joinable())
                        application.join();
                }
            } stop{services, application};
            // Completes presenter construction on this (window-owning) thread once any
            // background GPU device creation has finished (or synchronously when `wait` is true
            // or the backend creates its device synchronously).
            const auto complete_presenter = [&](bool wait) -> bool {
                if (presenter)
                    return true;
                if (pending_presenter && !wait && !pending_presenter->ready())
                    return false;
                try {
                    if (const SDL_PropertiesID window_props = SDL_GetWindowProperties(window.get()))
                        static_cast<void>(SDL_SetBooleanProperty(window_props,
                                                                 "bblite.gpu.display_paced",
                                                                 compositor_clock.available()));
                    if (pending_presenter) {
                        auto pending = std::move(pending_presenter);
                        presenter = pending->finish(window.get());
                    } else {
                        presenter = backend.create_window_presenter
                                        ? backend.create_window_presenter(window.get())
                                        : nullptr;
                    }
                    if (!presenter)
                        throw std::runtime_error("Requested Window GPU backend is unavailable.");
                    presenter->set_display_paced(compositor_clock.available());
                    attach_presenter_wake();
                } catch (...) {
                    services->set_graphics_error(std::current_exception());
#if BBLITE_HAS_AUDIO
                    audio_cancel_subsystem();
#endif
                    services->stop();
                    throw;
                }
                services->set_graphics(
                    std::shared_ptr<OffscreenDevice>(presenter, &presenter->device()));
                return true;
            };
            // Initialize RmlUi immediately on the main thread (pure CPU) so the host can
            // service initial layout queries while background GPU device creation runs.
            try {
                ui.reset(
                    create_ui_rml_runtime(display, window.get(), options.width, options.height));
                set_ui_rml_lazy_client_rects(*ui, true);
            } catch (...) {
#if BBLITE_HAS_AUDIO
                audio_cancel_subsystem();
#endif
                services->stop();
                throw;
            }
            // Synchronous backends (no `pending_presenter`) and fixed-clock / capture runs
            // complete the presenter before the frame loop starts so `presenter_ready` is true on
            // frame 0; interactive async runs finish non-blockingly as soon as their device thread
            // completes.
            if (!presenter && (!pending_presenter || fixed_clock || capture_frame_count != 0))
                complete_presenter(true);
            else
                complete_presenter(false);
            std::unordered_map<std::uint32_t, OffscreenFrame> latest;
            bool live_canvas_active = false;
            bool swapchain_tick_credit = false;
            PageFullscreen page_fullscreen;
            PlatformInputReplay input_replay;
            input_replay.forward_document_entries([services](const std::string& code) {
                auto entry = std::make_unique<WindowReplayEntry>();
                entry->code = code;
                services->inbox->post(std::move(entry));
            });
            LayoutSnapshot next_layout;
            std::shared_ptr<const LayoutSnapshot> layout;
            std::vector<std::uint8_t> next_pointer_states;
            std::vector<std::uint32_t> active_pointer_indices;
            std::shared_ptr<const std::vector<std::uint8_t>> pointer_states;
            const auto canvas_at = [&](double x, double y) -> UiElementHandle {
                for (std::size_t index = 0;
                     index < display.ui_elements.size() && index < layout->elements.size();
                     ++index) {
                    const auto& box = layout->elements[index].rectangle;
                    if (display.ui_elements[index].external_gpu_canvas && x >= box.left &&
                        y >= box.top && x < box.left + box.width && y < box.top + box.height)
                        return {static_cast<std::uint32_t>(index),
                                display.ui_elements[index].generation};
                }
                return {};
            };
            UiElementHandle pointer_capture{};
            // The canvas a primary press last reached holds keyboard focus, as the pinned
            // controls' tabindex lets a pressed canvas take it; a press elsewhere takes it
            // away. A released key goes where its press went.
            UiElementHandle keyboard_canvas{};
            std::map<SDL_Scancode, UiElementHandle> held_keys;
            std::map<std::pair<std::uint64_t, std::uint64_t>, UiElementHandle> touch_captures;
            SDL_MouseButtonFlags pointer_buttons = 0;
            int width = 0, height = 0;
            // The realm time of the display's latest update.
            std::optional<double> updated_time;
            // Synchronous layout reads in a single input callback see one animation
            // sample even when the realm requests several separate measurements.
            std::optional<double> input_time;
            std::uint64_t sampled_input = 0;
            bool ui_mutated_since_present = true;
            bool ui_hover_update_deferred = false;
            bool presentation_pending = true;
            bool has_presented = false;
            bool canvas_update_pending = false;
            bool ui_has_visible_anim = false;
            double ui_next_update_due_ms = 0.0;
            double last_present_ms = 0.0;
            double last_canvas_present_ms = 0.0;
            double last_hidden_anim_ms = 0.0;
            bool ui_recorded_valid = false;
            bool ui_geometry_upload_pending = true;
            int recorded_width = 0, recorded_height = 0;
            bool recorded_canvas_focused = false, recorded_ui_focus_visible = false;
            UiElementHandle recorded_focused_element{};
            struct TakenDocument {
                std::unique_ptr<DocumentSnapshot> snapshot;
                std::uint64_t revision = 0;
                std::optional<std::pair<double, double>> hit_point;
                int width = 0, height = 0;
            };
            const auto take_document_locked = [&](int w, int h) -> TakenDocument {
                TakenDocument taken;
                taken.snapshot = std::move(services->pending);
                taken.revision = services->requested;
                taken.width = w;
                taken.height = h;
                updated_time = services->time;
                if (fixed_clock || services->input_posted == services->input_handled)
                    input_time.reset();
                else if (!input_time || sampled_input != services->input_handled) {
                    sampled_input = services->input_handled;
                    input_time = performance_milliseconds();
                }
                // A timed paint (e.g. the caret) need not change the tree or its metrics.
                if (updated_time && services->next_update &&
                    services->next_update->due(*updated_time))
                    ui_mutated_since_present = true;
                taken.hit_point = services->hit_point;
                return taken;
            };
            const auto post_focus = [&](std::optional<UiElementHandle> expected_element =
                                            std::nullopt) {
                auto focus = std::make_unique<WindowFocusEvent>();
                focus->element = display.ui_focused_element;
                focus->expected_element = expected_element;
                focus->visible = display.ui_focus_visible;
                focus->keyboard = display.ui_focus_modality_keyboard;
                services->post_input(std::move(focus));
            };
            std::shared_ptr<const LayoutSnapshot> prev_published_layout;
            bool display_metrics_cached = false;
            float cached_density = 1.0f;
            float cached_pixel_density = 1.0f;
            decltype(window_safe_area(window.get(), display)) cached_safe_area{};
            InputCapabilities cached_input_caps{};
            const auto refresh_pointer_states = [&](bool targeted_flush) {
                bool active_pointer_stale = false;
                if (pointer_states && targeted_flush) {
                    for (const std::uint32_t idx : active_pointer_indices) {
                        if (idx >= display.ui_elements.size() ||
                            display.ui_elements[idx].pointer_states != (*pointer_states)[idx]) {
                            active_pointer_stale = true;
                            break;
                        }
                    }
                }
                if (!pointer_states || ui_rml_last_hover_changed(*ui) || active_pointer_stale ||
                    (!targeted_flush && (pointer_states->size() != display.ui_elements.size() ||
                                         ui_rml_last_sync_pruned(*ui)))) {
                    const auto& connected = ui_rml_connected_indices(*ui);
                    next_pointer_states.assign(display.ui_elements.size(), 0);
                    active_pointer_indices.clear();
                    for (const auto index : connected) {
                        const std::uint8_t state = display.ui_elements[index].pointer_states;
                        next_pointer_states[index] = state;
                        if (state != 0)
                            active_pointer_indices.push_back(index);
                    }
                    if (!pointer_states || *pointer_states != next_pointer_states)
                        pointer_states =
                            std::make_shared<const std::vector<std::uint8_t>>(next_pointer_states);
                }
            };
            const auto update_layout = [&](std::optional<TakenDocument> pre_taken = std::nullopt) {
                TakenDocument taken;
                if (pre_taken) {
                    width = pre_taken->width;
                    height = pre_taken->height;
                    taken = std::move(*pre_taken);
                } else {
                    if (!SDL_GetWindowSizeInPixels(window.get(), &width, &height))
                        throw std::runtime_error(SDL_GetError());
                    if (width <= 0 || height <= 0)
                        return false;
                    std::lock_guard lock(services->mutex);
                    taken = take_document_locked(width, height);
                }
                auto& snapshot = taken.snapshot;
                const std::uint64_t revision = taken.revision;
                const auto& hit_point = taken.hit_point;
                const bool had_snapshot = snapshot != nullptr;
                const bool metric_read_only = snapshot && snapshot->metric_read_only;
                const bool force_all_metrics = snapshot && snapshot->force_all_metrics;
                const bool defer_paint =
                    !hit_point && snapshot &&
                    (snapshot->defer_paint || snapshot->metric_target.value != invalid_handle);
                next_layout.metric_target = snapshot ? snapshot->metric_target : UiElementHandle{};
                const auto metric_batch =
                    snapshot ? std::move(snapshot->metric_batch) : std::vector<UiElementHandle>{};
                // Under the fixed capture clock CSS animations run at the
                // application realm's latest published or rendered time.
                if (updated_time)
                    set_ui_rml_time(*ui, updated_time);
                if (snapshot) {
                    const std::uint64_t prev_display_rev = display.ui_revision;
                    std::vector<std::uint32_t> dirty_indices;
                    bool has_dirty_indices = false;
                    if (snapshot->slot_count) {
                        dirty_indices = snapshot->indices;
                        has_dirty_indices = true;
                    } else if (snapshot->text_updates) {
                        dirty_indices.reserve(snapshot->text_updates->size());
                        for (const auto& update : *snapshot->text_updates)
                            dirty_indices.push_back(update.element.value);
                        has_dirty_indices = true;
                    }
                    apply_document(display, std::move(*snapshot),
                                   [services](std::unique_ptr<ExternalEvent> event) {
                                       services->post_input(std::move(event));
                                   });
                    set_ui_rml_dirty_indices(*ui, has_dirty_indices ? &dirty_indices : nullptr,
                                             prev_display_rev);
                }
                const bool targeted_flush = next_layout.metric_target.value != invalid_handle;
                if (!targeted_flush || !display_metrics_cached) {
                    const auto density = SDL_GetWindowDisplayScale(window.get());
                    cached_density = density > 0 ? density : 1.0f;
                    const auto pixel_density = SDL_GetWindowPixelDensity(window.get());
                    cached_pixel_density = pixel_density > 0 ? pixel_density : 1.0f;
                    cached_safe_area = window_safe_area(window.get(), display);
                    cached_input_caps = platform_input_capabilities();
                    display_metrics_cached = true;
                }
                next_layout.pixel_ratio = cached_density;
                update_engine_canvas_metrics(display, width, height, next_layout.pixel_ratio,
                                             cached_pixel_density, cached_safe_area);
                // One read of the pointing devices per frame, for the page and the realm; the
                // page reads the motion preference itself, only while a sheet observes it.
                next_layout.input = cached_input_caps;
                supply_ui_rml_media_device(*ui, std::nullopt, next_layout.input);
                if (input_time)
                    set_ui_rml_time(*ui, input_time);
                const auto focused_before_update = display.ui_focused_element;
                const auto focus_rev_before_update = display.ui_focus_revision;
                set_ui_rml_metric_target(*ui, next_layout.metric_target, force_all_metrics,
                                         metric_batch);
                update_ui_rml_runtime(*ui, width, height, true, defer_paint);
                if (defer_paint) {
                    if (had_snapshot || ui_rml_last_mutated(*ui))
                        ui_hover_update_deferred = true;
                } else {
                    ui_hover_update_deferred = false;
                }
                if (display.ui_focused_element != focused_before_update &&
                    display.ui_focus_revision != focus_rev_before_update)
                    post_focus(focused_before_update);
                if (input_time)
                    set_ui_rml_time(*ui, std::nullopt);
                decltype(ui_rml_next_update(*ui)) next_update{};
                if (!metric_read_only) {
                    const double rml_delay = ui_rml_next_update_delay(*ui);
                    const bool was_visible = ui_has_visible_anim;
                    ui_has_visible_anim = ui_rml_has_visible_animation(*ui) ||
                                          (rml_delay > 0 && std::isfinite(rml_delay));
                    if (!updated_time && was_visible &&
                        (!ui_has_visible_anim ||
                         (rml_delay > 0 && monotonic_milliseconds() >= ui_next_update_due_ms)))
                        ui_mutated_since_present = true;
                    if (std::isfinite(rml_delay))
                        ui_next_update_due_ms =
                            monotonic_milliseconds() + std::max(0.0, rml_delay * 1000.0);
                    else
                        ui_next_update_due_ms = std::numeric_limits<double>::infinity();
                    next_update = ui_rml_next_update(*ui);
                }
                if (ui_rml_last_mutated(*ui))
                    ui_mutated_since_present = true;
                const auto hit_target =
                    hit_point && display.dom_input && display.dom_input->element_at
                        ? display.dom_input->element_at(hit_point->first, hit_point->second)
                        : std::nullopt;
                // The document lays out in the page viewport, which the realm reads as its window.
                next_layout.width = display.ui_page_viewport.pixels.width;
                next_layout.height = display.ui_page_viewport.pixels.height;
                const bool screen_requested = services->screen_requested.load();
                if (screen_requested && (!targeted_flush || !layout)) {
                    const auto display_id = SDL_GetDisplayForWindow(window.get());
                    SDL_Rect bounds{}, available{};
                    const auto* mode = SDL_GetCurrentDisplayMode(display_id);
                    int bits = 0;
                    Uint32 red = 0, green = 0, blue = 0, alpha = 0;
                    if (!SDL_GetDisplayBounds(display_id, &bounds) ||
                        !SDL_GetDisplayUsableBounds(display_id, &available) || !mode ||
                        !SDL_GetMasksForPixelFormat(mode->format, &bits, &red, &green, &blue,
                                                    &alpha))
                        throw std::runtime_error(std::string("Unable to query display metrics: ") +
                                                 SDL_GetError());
                    const auto scale = next_layout.pixel_ratio;
                    next_layout.screen = {
                        std::round(bounds.w / scale), std::round(bounds.h / scale),
                        std::round(available.w / scale), std::round(available.h / scale),
                        static_cast<double>(std::popcount(red) + std::popcount(green) +
                                            std::popcount(blue))};
                    next_layout.screen_known = true;
                } else if (screen_requested && layout) {
                    next_layout.screen = layout->screen;
                    next_layout.screen_known = layout->screen_known;
                }
                const bool layout_inputs_changed =
                    !layout || ui_rml_last_metrics_changed(*ui) || had_snapshot ||
                    (screen_requested && layout->screen != next_layout.screen) ||
                    layout->width != next_layout.width || layout->height != next_layout.height ||
                    layout->pixel_ratio != next_layout.pixel_ratio ||
                    layout->input != next_layout.input ||
                    layout->elements.size() != display.ui_elements.size();
                std::shared_ptr<const LayoutSnapshot> published_layout = layout;
                // `targeted_flush` preserves `layout->screen` above when `screen_requested`, so
                // sparse layout stays valid once a prior `layout` snapshot exists.
                const bool can_sparse_layout = next_layout.metric_target.value != invalid_handle &&
                                               layout && layout->width == next_layout.width &&
                                               layout->height == next_layout.height &&
                                               layout->pixel_ratio == next_layout.pixel_ratio &&
                                               layout->input == next_layout.input;
                const auto publish_dense_layout = [&]() {
                    next_layout.lazy_rects = !force_all_metrics;
                    const auto& metric_indices = ui_rml_metric_indices(*ui);
                    if (next_layout.lazy_rects) {
                        next_layout.measured_indices = metric_indices;
                        std::sort(next_layout.measured_indices.begin(),
                                  next_layout.measured_indices.end());
                    } else {
                        next_layout.measured_indices.clear();
                    }
                    next_layout.elements.capture(display.ui_elements, &metric_indices);
                    if (!layout || !layout->equals(next_layout))
                        layout = std::make_shared<LayoutSnapshot>(next_layout);
                    published_layout = layout;
                };
                if (can_sparse_layout) {
                    auto sparse_layout = std::make_shared<LayoutSnapshot>();
                    sparse_layout->metric_target = next_layout.metric_target;
                    sparse_layout->width = next_layout.width;
                    sparse_layout->height = next_layout.height;
                    sparse_layout->pixel_ratio = next_layout.pixel_ratio;
                    sparse_layout->screen = layout->screen;
                    sparse_layout->screen_known = layout->screen_known;
                    sparse_layout->input = next_layout.input;
                    sparse_layout->elements.capture_sparse(display.ui_elements,
                                                           ui_rml_metric_indices(*ui));
                    if (metric_read_only && prev_published_layout &&
                        prev_published_layout->elements.is_sparse &&
                        prev_published_layout->elements.element_count ==
                            sparse_layout->elements.element_count) {
                        sparse_layout->metric_targets = prev_published_layout->metric_targets;
                        if (std::find(sparse_layout->metric_targets.begin(),
                                      sparse_layout->metric_targets.end(),
                                      next_layout.metric_target) ==
                            sparse_layout->metric_targets.end())
                            sparse_layout->metric_targets.push_back(next_layout.metric_target);
                        sparse_layout->elements.merge_sparse_from(prev_published_layout->elements);
                    } else {
                        sparse_layout->metric_targets = {next_layout.metric_target};
                    }
                    // The elements measured with the target are covered as it is; one the
                    // update could not measure is left to its own read.
                    const auto& measured = ui_rml_metric_indices(*ui);
                    for (const UiElementHandle extra : metric_batch) {
                        auto& targets = sparse_layout->metric_targets;
                        if (std::find(measured.begin(), measured.end(), extra.value) !=
                                measured.end() &&
                            std::find(targets.begin(), targets.end(), extra) == targets.end())
                            targets.push_back(extra);
                    }
                    bool canvas_rect_changed = false;
                    for (const auto& [index, laid] : sparse_layout->elements.sparse_entries) {
                        if (index < display.ui_elements.size() &&
                            display.ui_elements[index].tag == "canvas" &&
                            (index >= layout->elements.size() ||
                             layout->elements[index].rectangle != laid.rectangle)) {
                            canvas_rect_changed = true;
                            break;
                        }
                    }
                    if (!canvas_rect_changed)
                        published_layout = std::move(sparse_layout);
                    else
                        publish_dense_layout();
                } else if (layout_inputs_changed) {
                    publish_dense_layout();
                }
                refresh_pointer_states(targeted_flush);
                prev_published_layout = published_layout;
                {
                    const std::lock_guard lock(services->mutex);
                    services->layout = published_layout;
                    services->pointer_states = pointer_states;
                    if (hit_point)
                        services->hit_target = hit_target;
                    services->completed = revision;
                    if (services->render_release && revision >= *services->render_release) {
                        services->render_release.reset();
                        services->layout_awaits_render = false;
                    }
                    if (!metric_read_only)
                        services->next_update = next_update;
                }
                services->wake.notify_all();
                dispatch_ui_rml_scrolls(*ui);
                return true;
            };
            // Checked with the services mutex held, before sleeping on its wake signal.
            const auto display_request_pending = [&] {
                return services->completed < services->requested || services->message_box ||
                       !services->window_requests.empty() ||
                       (pending_presenter && pending_presenter->ready())
#if BBLITE_HAS_AUDIO
                       || audio_subsystem_requested()
#endif
                    ;
            };
            // Waits until the realm has handled every document input packet
            // posted so far. Source callbacks can synchronously request layout:
            // serve those requests while waiting, without spending a
            // presentation or repaint tick on the acknowledgement.
            // A listener's alert or confirm waits on this thread too.
            const auto await_input = [&] {
                for (;;) {
                    std::unique_lock lock(services->mutex);
                    services->wake.wait(lock, [&] {
                        return services->input_handled == services->input_posted || finished ||
                               display_request_pending();
                    });
                    if (services->input_handled == services->input_posted || finished)
                        return;
                    const bool message_box = services->message_box != nullptr;
                    const bool layout_pending = services->completed < services->requested;
                    lock.unlock();
                    complete_presenter(false);
#if BBLITE_HAS_AUDIO
                    if (audio_subsystem_requested())
                        audio_initialize_subsystem();
#endif
                    serve_window_requests(*services, window.get(), page_fullscreen, display);
                    if (message_box)
                        serve_message_box(*services, window.get());
                    else if (layout_pending && !update_layout())
                        SDL_Delay(1);
                }
            };
            long presented = 0;
            bool final_screenshot_saved = false;
            auto next_checkpoint = screenshot_checkpoints.begin();
            const bool trace_window =
                runtime_trace_enabled() || environment_variable("BBLITE_WINDOW_TRACE") == "1";
            std::optional<EventLoop::Clock::time_point> next_repaint;
            std::optional<AnimationFrameSource::Batch> repaint_batch;
            bool running = true;
            while (running && !finished) {
                co_yield true;
                display_metrics_cached = false;
                const double started = cpu_profile ? monotonic_milliseconds() : 0;
                complete_presenter(false);
#if BBLITE_HAS_AUDIO
                if (audio_subsystem_requested())
                    audio_initialize_subsystem();
#endif
                serve_window_requests(*services, window.get(), page_fullscreen, display);
                serve_message_box(*services, window.get());
                SDL_Event event;
                bool polled_any_event = false;
                for (;;) {
                    if (!poll_sdl_event(&event))
                        break;
                    polled_any_event = true;
                    if (event.type == SDL_EVENT_WINDOW_EXPOSED || is_window_resize_event(event) ||
                        event.type == SDL_EVENT_WINDOW_RESTORED ||
                        event.type == SDL_EVENT_WINDOW_SHOWN)
                        presentation_pending = true;
                    if (is_emulated_pointer_event(event))
                        continue;
                    if (event.type == SDL_EVENT_QUIT ||
                        event.type == SDL_EVENT_WINDOW_CLOSE_REQUESTED)
                        running = false;
                    if (frame_options.test_pass && is_platform_input_event(event) &&
                        !is_replayed_ui_event(event))
                        continue;
                    if (!page_platform_event(display, event))
                        continue;
                    if (end_page_fullscreen(*services, window.get(), page_fullscreen, event))
                        continue;
                    if (display.pointer_locked && ((event.type == SDL_EVENT_KEY_DOWN &&
                                                    event.key.scancode == SDL_SCANCODE_ESCAPE) ||
                                                   event.type == SDL_EVENT_WINDOW_FOCUS_LOST)) {
                        display.pointer_lock_requested = false;
                        sync_pointer_lock(window.get(), display);
                        notify_window_pointer_lock_exit(*services, display);
                    }
                    end_press_mouse_capture(event);
                    // Mouse motion has no cancelable native default. Keep its
                    // source callbacks ordered in the realm mailbox without
                    // making worker presentation wait for a busy Window realm.
                    const bool move = event.type == SDL_EVENT_MOUSE_MOTION;
                    // A resize listener reads the window's new size, as the
                    // browser lays out before it fires `resize`.
                    if (is_window_resize_event(event))
                        update_layout();
                    const bool key_visibility = display.ui_focus_visible;
                    const bool key_modality = display.ui_focus_modality_keyboard;
                    if (auto batch = prepare_dom_platform_input(display, event)) {
                        // Publish the modality before the realm sees the key, not
                        // as part of the default action the callback can cancel.
                        if (display.ui_focus_visible != key_visibility ||
                            display.ui_focus_modality_keyboard != key_modality) {
                            post_focus();
                            ui_mutated_since_present = true;
                        }
                        // The script's listeners decide the native default.
                        dispatch_dom_batch(display, batch);
                        if (!move)
                            await_input();
                        if (finished)
                            break;
                        if (!move && batch->default_prevented) {
                            end_withheld_ui_press(display, event);
                            if (event.type == SDL_EVENT_MOUSE_BUTTON_UP) {
                                if (event.button.button == SDL_BUTTON_LEFT)
                                    ui_mutated_since_present = true;
                                const auto prev_capture = pointer_capture;
                                pointer_buttons &= ~SDL_BUTTON_MASK(event.button.button);
                                if (!pointer_buttons)
                                    pointer_capture = {};
                                if (prev_capture.value != invalid_handle && layout &&
                                    prev_capture.value < layout->elements.size()) {
                                    const auto& box =
                                        handle_at(layout->elements, prev_capture).rectangle;
                                    auto packet = std::make_unique<WindowPointerEvent>();
                                    packet->element = prev_capture;
                                    packet->pointer = event;
                                    packet->buttons = pointer_buttons;
                                    packet->pointer.button.x -=
                                        static_cast<float>(box.left / layout->pixel_ratio);
                                    packet->pointer.button.y -=
                                        static_cast<float>(box.top / layout->pixel_ratio);
                                    services->inbox->post(std::move(packet));
                                }
                            }
                            continue;
                        }
                    }
                    const auto focused = display.ui_focused_element;
                    const bool focus_visible = display.ui_focus_visible;
                    const bool focus_modality = display.ui_focus_modality_keyboard;
                    const bool reaches_canvas = handle_ui_rml_event(*ui, event);
                    if (!move)
                        services->display_edit_epoch.fetch_add(1, std::memory_order_release);
                    if (!move || event.motion.state != 0 || pointer_buttons != 0)
                        ui_mutated_since_present = true;
                    if (display.ui_focused_element != focused ||
                        display.ui_focus_visible != focus_visible ||
                        display.ui_focus_modality_keyboard != focus_modality) {
                        post_focus();
                    }
                    // Complete synchronous native-default transactions,
                    // including any click, input or change events they posted.
                    if (!move)
                        await_input();
                    if (finished)
                        break;
                    if (const auto hidden = window_visibility(event)) {
                        auto packet = std::make_unique<WindowVisibilityEvent>();
                        packet->hidden = *hidden;
                        services->inbox->post(std::move(packet));
                    }
                    if (event.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
                        pointer_capture = {};
                        pointer_buttons = 0;
                        touch_captures.clear();
                        auto packet = std::make_unique<WindowPointerEvent>();
                        packet->pointer = event;
                        services->inbox->post(std::move(packet));
                    }
                    if (is_touch_event(event)) {
                        if (!layout)
                            continue;
                        const auto key = std::pair{event.tfinger.touchID, event.tfinger.fingerID};
                        auto found = touch_captures.find(key);
                        if (event.type == SDL_EVENT_FINGER_DOWN && reaches_canvas) {
                            const auto target = canvas_at(event.tfinger.x * layout->width,
                                                          event.tfinger.y * layout->height);
                            if (target.value != invalid_handle)
                                found = touch_captures.insert_or_assign(key, target).first;
                        }
                        if (found == touch_captures.end())
                            continue;
                        const auto target = found->second;
                        if (event.type == SDL_EVENT_FINGER_UP ||
                            event.type == SDL_EVENT_FINGER_CANCELED)
                            touch_captures.erase(found);
                        if (target.value >= layout->elements.size())
                            continue;
                        const auto& box = layout->elements[target.value].rectangle;
                        if (box.width <= 0 || box.height <= 0)
                            continue;
                        auto packet = std::make_unique<WindowPointerEvent>();
                        packet->element = target;
                        packet->pointer = event;
                        auto& touch = packet->pointer.tfinger;
                        touch.x =
                            static_cast<float>((touch.x * layout->width - box.left) / box.width);
                        touch.y =
                            static_cast<float>((touch.y * layout->height - box.top) / box.height);
                        touch.dx *= static_cast<float>(layout->width / box.width);
                        touch.dy *= static_cast<float>(layout->height / box.height);
                        services->inbox->post(std::move(packet));
                        continue;
                    }
                    if (event.type == SDL_EVENT_KEY_DOWN || event.type == SDL_EVENT_KEY_UP) {
                        UiElementHandle target{};
                        if (event.type == SDL_EVENT_KEY_UP) {
                            if (const auto held = held_keys.find(event.key.scancode);
                                held != held_keys.end()) {
                                target = held->second;
                                held_keys.erase(held);
                            }
                        } else if (reaches_canvas && keyboard_canvas.value != invalid_handle) {
                            target = keyboard_canvas;
                            held_keys.insert_or_assign(event.key.scancode, target);
                        }
                        if (target.value != invalid_handle) {
                            auto packet = std::make_unique<WindowPointerEvent>();
                            packet->element = target;
                            packet->pointer = event;
                            services->inbox->post(std::move(packet));
                        }
                        continue;
                    }
                    const bool down = event.type == SDL_EVENT_MOUSE_BUTTON_DOWN;
                    const bool up = event.type == SDL_EVENT_MOUSE_BUTTON_UP;
                    const bool wheel = event.type == SDL_EVENT_MOUSE_WHEEL;
                    if (move && pointer_buttons != 0 &&
                        (event.motion.state & pointer_buttons) == 0) {
                        pointer_buttons &= event.motion.state;
                        if (!pointer_buttons)
                            pointer_capture = {};
                    }
                    if (down && event.button.button == SDL_BUTTON_LEFT)
                        keyboard_canvas = {};
                    if (!(move || down || up || wheel) ||
                        (!reaches_canvas && pointer_capture.value == invalid_handle))
                        continue;
                    if (!layout)
                        continue;
                    const double x = move    ? event.motion.x
                                     : wheel ? event.wheel.mouse_x
                                             : event.button.x;
                    const double y = move    ? event.motion.y
                                     : wheel ? event.wheel.mouse_y
                                             : event.button.y;
                    auto target = display.pointer_lock_canvas.value_or(pointer_capture);
                    if (target.value == invalid_handle)
                        target = canvas_at(x * layout->pixel_ratio, y * layout->pixel_ratio);
                    if (target.value == invalid_handle || target.value >= layout->elements.size())
                        continue;
                    if (down) {
                        pointer_capture = target;
                        pointer_buttons |= SDL_BUTTON_MASK(event.button.button);
                        if (event.button.button == SDL_BUTTON_LEFT)
                            keyboard_canvas = target;
                    }
                    if (up) {
                        pointer_buttons &= ~SDL_BUTTON_MASK(event.button.button);
                        if (!pointer_buttons)
                            pointer_capture = {};
                    }
                    const auto& box = handle_at(layout->elements, target).rectangle;
                    auto packet = std::make_unique<WindowPointerEvent>();
                    packet->element = target;
                    packet->pointer = event;
                    packet->buttons = pointer_buttons;
                    const auto left = static_cast<float>(box.left / layout->pixel_ratio),
                               top = static_cast<float>(box.top / layout->pixel_ratio);
                    if (move) {
                        packet->pointer.motion.x -= left;
                        packet->pointer.motion.y -= top;
                    } else if (wheel) {
                        packet->pointer.wheel.mouse_x -= left;
                        packet->pointer.wheel.mouse_y -= top;
                    } else {
                        packet->pointer.button.x -= left;
                        packet->pointer.button.y -= top;
                    }
                    services->inbox->post(std::move(packet));
                }
                if (finished)
                    break;
                const double input_finished = cpu_profile ? monotonic_milliseconds() : 0;
                int cur_w = width, cur_h = height;
                const bool size_changed =
                    !SDL_GetWindowSizeInPixels(window.get(), &cur_w, &cur_h) || cur_w != width ||
                    cur_h != height;
                const bool window_visible = cur_w > 0 && cur_h > 0 &&
                                            (SDL_GetWindowFlags(window.get()) &
                                             (SDL_WINDOW_MINIMIZED | SDL_WINDOW_HIDDEN)) == 0;
                const bool interactive_live_canvas = interactive_run && !latest.empty();
                const bool presenter_available = complete_presenter(false);
                const auto can_swapchain_pace = [&] {
                    return interactive_run && live_canvas_active && window_visible &&
                           presenter_available && presenter->has_swapchain_pacing();
                };
                const bool presentation_paced_live =
                    interactive_live_canvas && can_swapchain_pace();
                if (!presentation_paced_live)
                    swapchain_tick_credit = false;
                const auto swapchain_ticks = [&] {
                    return presentation_paced_live && swapchain_tick_credit;
                };
                if (presenter_available)
                    presenter->set_swapchain_paced(presentation_paced_live);
                const auto latch_heartbeat = [&] {
                    if (batched_repaints && compositor_clock.available()) {
                        if (const auto timestamp = compositor_clock.take_latest();
                            timestamp && !swapchain_ticks())
                            next_repaint = timestamp;
                    }
                };
                const auto wait_for_compositor_or_request = [&] {
                    std::unique_lock lock(services->mutex);
                    services->wake.wait_for(lock, std::chrono::milliseconds(1), [&] {
                        return finished || (!swapchain_ticks() && compositor_clock.has_latest()) ||
                               display_request_pending() || services->hit_point.has_value() ||
                               services->presenter_wake.load() ||
                               (repaint_batch && repaint_batch->ready());
                    });
                };
                // Release completed image leases before waking their producers, and latch any
                // pending compositor heartbeat so a finished live frame can tick immediately.
                // The presenter's wake is cleared before it is asked: one that follows a
                // refusal ends the wait this turn sleeps in.
                services->presenter_wake.store(false);
                const bool presenter_ready = presenter_available && presenter->can_present();
                latch_heartbeat();
                if (swapchain_ticks() && presenter_ready && !next_repaint &&
                    (!repaint_batch || repaint_batch->ready())) {
                    next_repaint = EventLoop::Clock::now();
                    swapchain_tick_credit = false;
                }
                bool layout_requested =
                    !layout || polled_any_event || size_changed || (fixed_clock && presenter_ready);
                bool overlapped_tick = false;
                bool pre_frames_taken = false;
                std::vector<WindowCanvasFrame> frames;
                bool canvases_ready = false;
                bool document_ready = false;
                bool canvas_updated = false;
                const auto collect_canvas_frames_locked = [&] {
                    std::size_t presenting = 0;
                    bool any_live = false;
                    if (std::erase_if(latest, [&](const auto& shown) {
                            return !services->canvases.contains(shown.first);
                        }))
                        presentation_pending = true;
                    for (const auto& [index, canvas] : services->canvases) {
                        if (!canvas->surface->presenting()) {
                            if (latest.erase(index))
                                presentation_pending = true;
                            continue;
                        }
                        ++presenting;
                        if (auto frame = canvas->surface->take_frame()) {
                            latest.insert_or_assign(index, std::move(*frame));
                            canvas_updated = true;
                        }
                        if (const auto found = latest.find(index);
                            found != latest.end() && index < layout->elements.size()) {
                            frames.push_back({ui_element_handle_at(display, index), found->second});
                            WindowCanvasFrame& entry = frames.back();
                            // A frozen canvas draws no later frame, so its source readiness
                            // is read now rather than at the publication it may predate.
                            if (canvas->surface->frozen()) {
                                entry.frozen = true;
                                entry.frame.capture_ready = canvas->surface->capture_ready_now();
                            } else {
                                any_live = true;
                            }
                        }
                    }
                    live_canvas_active = any_live;
                    canvases_ready = services->completed > 0 && frames.size() == presenting;
                    document_ready = services->capture_ready->load() &&
                                     services->completed > services->capture_after_revision &&
                                     monotonic_milliseconds() >= services->capture_after_ms;
                };
                std::optional<TakenDocument> pre_taken;
                if (batched_repaints && !fixed_clock && interactive_live_canvas &&
                    presenter_ready && next_repaint && layout && cur_w > 0 && cur_h > 0) {
                    if (repaint_batch && repaint_batch->ready()) {
                        bool can_overlap = false;
                        {
                            std::lock_guard lock(services->mutex);
                            // A hold the pending frame's document ends is taken below.
                            if ((!services->layout_awaits_render || services->render_release) &&
                                !services->hit_point.has_value()) {
                                collect_canvas_frames_locked();
                                const bool doc_pending =
                                    services->requested > services->completed ||
                                    services->pending != nullptr;
                                if (doc_pending)
                                    layout_requested = true;
                                pre_frames_taken = true;
                                can_overlap =
                                    canvas_updated || !canvases_ready || !ui_recorded_valid ||
                                    recorded_width != cur_w || recorded_height != cur_h ||
                                    ui_mutated_since_present || presentation_pending || doc_pending;
                                if (can_overlap)
                                    pre_taken = take_document_locked(cur_w, cur_h);
                            }
                        }
                        if (pre_frames_taken)
                            services->wake.notify_all();
                        if (can_overlap) {
                            repaint_batch = services->animation_frames->tick(*next_repaint);
                            next_repaint.reset();
                            overlapped_tick = true;
                        }
                    } else if (!repaint_batch) {
                        bool started_before_layout = false;
                        {
                            std::lock_guard lock(services->mutex);
                            if (!services->layout_awaits_render &&
                                !services->hit_point.has_value() &&
                                services->requested == services->completed) {
                                if (layout_requested)
                                    pre_taken = take_document_locked(cur_w, cur_h);
                                started_before_layout = true;
                            }
                        }
                        if (started_before_layout) {
                            repaint_batch = services->animation_frames->tick(*next_repaint);
                            next_repaint.reset();
                        }
                    }
                }
                if (!layout_requested && !overlapped_tick) {
                    std::lock_guard lock(services->mutex);
                    if (services->requested > services->completed ||
                        services->hit_point.has_value() || services->pending != nullptr)
                        layout_requested = true;
                }
                constexpr double hidden_anim_interval_ms = 100.0;
                constexpr double defer_ui_present_cap_ms = 64.0;
                const double now_ms = monotonic_milliseconds();
                // Visible CSS animations advance once per presentation, at the display's own rate:
                // an update still waiting for its presentation holds the next one.
                const bool anim_due =
                    presenter_ready && std::isfinite(ui_next_update_due_ms) &&
                    (overlapped_tick || !repaint_batch || repaint_batch->ready()) &&
                    now_ms >= ui_next_update_due_ms &&
                    (!interactive_run || (ui_has_visible_anim ? !ui_mutated_since_present
                                                              : now_ms - last_hidden_anim_ms >=
                                                                    hidden_anim_interval_ms));
                if (layout_requested || anim_due) {
                    if (!update_layout(std::move(pre_taken))) {
                        SDL_Delay(1);
                        continue;
                    }
                    if (anim_due) {
                        if (ui_has_visible_anim)
                            ui_mutated_since_present = true;
                        else
                            last_hidden_anim_ms = now_ms;
                    }
                }
                const double layout_finished = cpu_profile ? monotonic_milliseconds() : 0;
                if (batched_repaints && !overlapped_tick) {
                    if (!compositor_clock.available()) {
                        if (!repaint_batch)
                            next_repaint = EventLoop::Clock::now();
                    } else {
                        latch_heartbeat();
                    }
                    if (!repaint_batch && next_repaint) {
                        repaint_batch = services->animation_frames->tick(*next_repaint);
                        next_repaint.reset();
                    }
                    // RAF callbacks can synchronously request layout. Keep pumping
                    // the host until their submissions finish, or the next display
                    // heartbeat bounds the wait for a slow realm. Under the fixed
                    // capture clock every frame presents its whole animation
                    // frame: canvases and the document rendered at its time.
                    if (!repaint_batch ||
                        (!repaint_batch->ready() && (fixed_clock || !next_repaint))) {
                        if (fixed_clock && repaint_batch) {
                            // The frame ends with a document publication to apply.
                            std::unique_lock lock(services->mutex);
                            services->wake.wait_for(lock, std::chrono::milliseconds(1), [&] {
                                return finished || repaint_batch->ready() ||
                                       display_request_pending();
                            });
                        } else if (compositor_clock.available() || swapchain_ticks()) {
                            wait_for_compositor_or_request();
                        } else {
                            SDL_Delay(1);
                        }
                        continue;
                    }
                }
                // A finished animation frame published its document without waiting for this
                // thread (`DocumentPublication::frame`), and a realm may wait on a layout it
                // asked for while the update above ran: apply either before presenting.
                if (!fixed_clock && !overlapped_tick) {
                    bool realm_published = false;
                    {
                        std::lock_guard lock(services->mutex);
                        realm_published = services->requested > services->completed;
                    }
                    if (realm_published && !update_layout()) {
                        SDL_Delay(1);
                        continue;
                    }
                }
                if (!pre_frames_taken) {
                    {
                        std::lock_guard lock(services->mutex);
                        // A frame its realm ended without publishing presents
                        // after the display's update at its time.
                        if (batched_repaints && fixed_clock && services->time != updated_time)
                            continue;
                        if ((frame_options.max_frames > 0 ||
                             !frame_options.screenshot_path.empty()) &&
                            !services->capture_failure.empty())
                            throw std::runtime_error("Source canvas initialization failed: " +
                                                     services->capture_failure);
                        collect_canvas_frames_locked();
                    }
                    services->wake.notify_all();
                }
                // A synchronous layout is not a completed paint. In particular a retained
                // Canvas2D has no GPU frame of its own to carry the readiness marker.
                // An early overlapped tick already verified !layout_awaits_render before releasing
                // the next batch, so keep that latched decision for this frame.
                const bool hold_ui = !overlapped_tick && services->layout_awaits_render.load();
                const bool source_ready =
                    document_ready && !hold_ui &&
                    std::all_of(frames.begin(), frames.end(),
                                [](const auto& canvas) { return canvas.frame.capture_ready; });
                // In engine-frame captures the loading document can repaint many times
                // before the first canvas exists. Neither captures nor input start then.
                const bool waiting_for_engine =
                    BBLITE_HAS_ENGINE && capture_frame_count && frames.empty();
                const std::uint64_t engine_frames =
                    frames.empty()
                        ? 0
                        : std::min_element(frames.begin(), frames.end(),
                                           [](const auto& left, const auto& right) {
                                               return left.frame.sequence < right.frame.sequence;
                                           })
                              ->frame.sequence;
                // Every canvas whose engine stopped has drawn its last frame,
                // which is the one the capture waits for.
                const bool frozen = !frames.empty() &&
                                    std::all_of(frames.begin(), frames.end(),
                                                [](const auto& canvas) { return canvas.frozen; });
                const auto frame_reached = [&](long frame) {
                    if (waiting_for_engine)
                        return false;
                    if (capture_frame_count && !frames.empty())
                        return frozen || engine_frames > static_cast<std::uint64_t>(frame);
                    return presented >= frame;
                };
                const bool capture_ready = !final_screenshot_saved && frame_reached(final_frame);
                const bool checkpoint_ready = next_checkpoint != screenshot_checkpoints.end() &&
                                              frame_reached(next_checkpoint->frame);
                const long capture_frame = checkpoint_ready ? next_checkpoint->frame : final_frame;
                const bool capture = canvases_ready && source_ready &&
                                     !frame_options.screenshot_path.empty() &&
                                     (capture_ready || checkpoint_ready);
                // An animation frame that was unfinished above may have published its canvas since.
                if (!overlapped_tick && presenter_ready && interactive_live_canvas &&
                    !layout_requested && !anim_due && canvas_updated && ui_has_visible_anim &&
                    !ui_mutated_since_present &&
                    monotonic_milliseconds() >= ui_next_update_due_ms && update_layout() &&
                    ui_has_visible_anim)
                    ui_mutated_since_present = true;
                // A slow callback can outlive the display heartbeat. Its layout changes
                // stay dirty until the completed UI can replace the one on screen.
                // New canvas frames can still use that UI, but never across a resize.
                const bool have_ui =
                    ui_recorded_valid && recorded_width == width && recorded_height == height;
                // A consumed canvas update or an exposure still needs a successful
                // presentation, even if the presenter was not ready on that turn.
                if (canvas_updated)
                    canvas_update_pending = true;
                // A registered canvas that has not yet produced its first frame will set
                // `canvas_updated` when that frame arrives; do not force continuous splash
                // repaints while `frames` is empty and the UI is unchanged.
                const bool canvas_readiness_pending =
                    !canvases_ready && (!frames.empty() || !frame_options.screenshot_path.empty());
                if (canvas_updated || canvas_readiness_pending || !have_ui)
                    presentation_pending = true;
                const double present_now_ms = monotonic_milliseconds();
                const bool canvas_in_flight = batched_repaints && interactive_live_canvas &&
                                              repaint_batch && !repaint_batch->ready();
                const bool canvas_actively_presenting =
                    canvas_in_flight ||
                    (last_canvas_present_ms > 0.0 &&
                     (present_now_ms - last_canvas_present_ms) < defer_ui_present_cap_ms);
                // While an interactive live canvas is actively producing frames (>= ~16 FPS),
                // let UI mutations ride the next canvas frame instead of stalling the window
                // thread on a standalone UI-only present.
                const bool defer_ui_only_present =
                    interactive_live_canvas && !frozen && !capture && !presentation_pending &&
                    canvas_actively_presenting &&
                    (present_now_ms - last_present_ms < defer_ui_present_cap_ms);
                const bool focus_changed = recorded_canvas_focused != display.canvas_focused ||
                                           recorded_ui_focus_visible != display.ui_focus_visible ||
                                           recorded_focused_element != display.ui_focused_element;
                const bool skip_redundant_present =
                    (hold_ui && !have_ui) ||
                    (!fixed_clock && frame_options.frame_budget() == 0 && !capture &&
                     !presentation_pending &&
                     ((!frames.empty() && !frozen &&
                       (hold_ui || !ui_mutated_since_present || defer_ui_only_present)) ||
                      (frames.empty() && have_ui && has_presented &&
                       frame_options.screenshot_path.empty() &&
                       !input_replay.has_pending(display) && !focus_changed &&
                       (hold_ui || !ui_mutated_since_present))));
                bool did_present = false;
                double record_ms = 0, present_ms = 0;
                if (presenter_ready && !skip_redundant_present) {
                    const double record_started = cpu_profile ? monotonic_milliseconds() : 0;
                    const bool must_record_ui = !hold_ui && (!have_ui || ui_mutated_since_present ||
                                                             capture || focus_changed);
                    // A synchronous measurement can expose intermediate boxes.
                    // Only the completed frame may change the stationary hit.
                    if (must_record_ui) {
                        if (ui_hover_update_deferred) {
                            TakenDocument settled;
                            {
                                const std::lock_guard lock(services->mutex);
                                settled.revision = services->completed;
                            }
                            settled.width = width;
                            settled.height = height;
                            static_cast<void>(update_layout(std::move(settled)));
                        }
                        refresh_dom_mouse_hover(display);
                    }
                    const auto& recorded = must_record_ui ? record_ui_rml_frame(*ui, width, height)
                                                          : cached_ui_rml_frame(*ui);
                    if (must_record_ui) {
                        ui_recorded_valid = true;
                        recorded_width = width;
                        recorded_height = height;
                        recorded_canvas_focused = display.canvas_focused;
                        recorded_ui_focus_visible = display.ui_focus_visible;
                        recorded_focused_element = display.ui_focused_element;
                    }
                    if (cpu_profile)
                        record_ms = monotonic_milliseconds() - record_started;
                    std::optional<UiRenderFrame> canvas_capture;
                    if (capture && !frame_options.capture_ui) {
                        canvas_capture = recorded;
                        std::erase_if(canvas_capture->draws, [&](const auto& draw) {
                            return std::none_of(recorded.textures.begin(), recorded.textures.end(),
                                                [&](const auto& texture) {
                                                    return texture.id == draw.texture_id &&
                                                           texture.external_canvas !=
                                                               invalid_handle;
                                                });
                        });
                        canvas_capture->backdrops.clear();
                        canvas_capture->composites.clear();
                        canvas_capture->operations.clear();
                        canvas_capture->layer_count = 0;
                        for (auto& draw : canvas_capture->draws)
                            draw.layer = 0;
                    }
                    std::string screenshot_path;
                    if (capture)
                        screenshot_path = checkpoint_ready ? next_checkpoint->path
                                                           : frame_options.screenshot_path;
                    const auto& visible = canvas_capture ? *canvas_capture : recorded;
                    const auto views = window_canvas_views(visible, frames);
                    // Overlap only a real pending heartbeat (or one swapchain credit earned from
                    // the previous real present) with submission.
                    if (!overlapped_tick && !next_repaint) {
                        latch_heartbeat();
                        if (swapchain_ticks() && !capture && !next_repaint) {
                            next_repaint = EventLoop::Clock::now();
                            swapchain_tick_credit = false;
                        }
                    }
                    if (!overlapped_tick && interactive_live_canvas && !capture && next_repaint &&
                        repaint_batch && repaint_batch->ready()) {
                        repaint_batch = services->animation_frames->tick(*next_repaint);
                        next_repaint.reset();
                        overlapped_tick = true;
                    }
                    const double present_started = cpu_profile ? monotonic_milliseconds() : 0;
                    const bool ui_frame_changed =
                        must_record_ui && (!have_ui || !ui_rml_last_frame_unchanged(*ui));
                    ui_geometry_upload_pending |=
                        ui_frame_changed || views.has_value() || canvas_capture.has_value();
                    did_present = presenter->present_with_ui_change(
                        frames, views ? *views : visible, screenshot_path,
                        ui_geometry_upload_pending);
                    presentation_pending =
                        !did_present || canvas_readiness_pending || canvas_capture.has_value();
                    if (did_present) {
                        has_presented = true;
                        window_frame_rate.complete(presented);
                        if (ui_frame_changed)
                            ui_frame_rate.complete(presented);
                        ui_geometry_upload_pending =
                            views.has_value() || canvas_capture.has_value();
                        if (!hold_ui)
                            ui_mutated_since_present = false;
                        last_present_ms = monotonic_milliseconds();
                        if (frames.empty()) {
                            canvas_update_pending = false;
                            last_canvas_present_ms = 0.0;
                        } else if (canvas_update_pending) {
                            last_canvas_present_ms = last_present_ms;
                            canvas_update_pending = false;
                        }
#if BBLITE_HAS_GAMEPAD
                        if (!gamepad_subsystem_initialized) {
                            gamepad_subsystem_initialized = true;
                            if (!SDL_InitSubSystem(SDL_INIT_GAMEPAD))
                                throw std::runtime_error(SDL_GetError());
                        }
#endif
                    }
                    if (cpu_profile)
                        present_ms = monotonic_milliseconds() - present_started;
                    if (did_present && capture && checkpoint_ready) {
                        const std::string_view stamp = bblite_build_stamp();
                        detail::write_file_atomically(
                            detail::utf8_file_path(next_checkpoint->path + ".build-stamp"), stamp,
                            stamp.size(), "Screenshot checkpoint build stamp");
                        ++next_checkpoint;
                    }
                    if (did_present && capture && !checkpoint_ready)
                        final_screenshot_saved = true;
                }
                if (did_present) {
                    swapchain_tick_credit = can_swapchain_pace();
                    if (batched_repaints) {
                        if (!overlapped_tick)
                            repaint_batch.reset();
                    } else {
                        services->animation_frames->tick(EventLoop::Clock::now());
                    }
                } else if (skip_redundant_present) {
                    if (batched_repaints && repaint_batch && repaint_batch->ready()) {
                        repaint_batch.reset();
                    } else if (!batched_repaints) {
                        services->animation_frames->tick(EventLoop::Clock::now());
                    }
                }
                if (did_present && canvases_ready) {
                    if (cpu_profile &&
                        (presented % 30 == 0 || monotonic_milliseconds() - started >= 4))
                        std::fprintf(stderr,
                                     "[cpu][window] frame=%ld input_ms=%.3f layout_ms=%.3f "
                                     "ui_record_ms=%.3f present_ms=%.3f total_ms=%.3f\n",
                                     presented, input_finished - started,
                                     layout_finished - input_finished, record_ms, present_ms,
                                     monotonic_milliseconds() - started);
                    // A skipped canvas sequence does not consume an input. Advance once
                    // per new sequence presented, or per presentation without a live canvas.
                    if (!waiting_for_engine)
                        input_replay.dispatch(
                            frames.empty() || frozen ? presented : static_cast<long>(engine_frames),
                            window.get(), display);
                    if (trace_window && presented % runtime_trace_interval() == 0) {
                        std::ostringstream trace;
                        trace << std::setprecision(15)
                              << "[bblite trace] window frame=" << presented << " now-ms="
                              << std::chrono::duration<double, std::milli>(
                                     EventLoop::Clock::now().time_since_epoch())
                                     .count();
                        for (const auto& canvas : frames) {
                            const auto& box = handle_at(layout->elements, canvas.element).rectangle;
                            trace << " canvas=" << canvas.element.value << ':'
                                  << canvas.frame.sequence << '@' << canvas.frame.width << 'x'
                                  << canvas.frame.height << '[' << box.left << ',' << box.top << ','
                                  << box.width << ',' << box.height << ']';
                        }
                        if (display.input_replay_next_frame != 0)
                            trace << " replay-next=" << display.input_replay_next_frame;
                        if (capture)
                            trace << " capture-frame=" << capture_frame;
                        trace << '\n';
                        std::cerr << trace.str();
                    }
                    ++presented;
                    if (capture_frame_count ? final_screenshot_saved
                                            : source_ready && frame_options.frame_budget() > 0 &&
                                                  presented >= frame_options.frame_budget())
                        running = false;
                }
                if (skip_redundant_present && next_repaint && repaint_batch &&
                    !repaint_batch->ready() && ((hold_ui && have_ui) || defer_ui_only_present)) {
                    if (defer_ui_only_present && !(hold_ui && have_ui)) {
                        latch_heartbeat();
                        wait_for_compositor_or_request();
                    } else {
                        // A heartbeat is already pending. Wake for synchronous layout instead
                        // of making each read in the unfinished callback wait for another tick.
                        std::unique_lock lock(services->mutex);
                        services->wake.wait_for(lock, std::chrono::milliseconds(1), [&] {
                            return finished || !services->layout_awaits_render ||
                                   display_request_pending() || services->hit_point.has_value() ||
                                   repaint_batch->ready();
                        });
                    }
                } else if (compositor_clock.available() || swapchain_ticks()) {
                    if (!did_present &&
                        (!presenter_ready || (repaint_batch && repaint_batch->ready()))) {
                        // Avoid busy-spinning on an already-finished repaint batch while the
                        // presenter is still initializing or temporarily unable to present.
                        std::unique_lock lock(services->mutex);
                        services->wake.wait_for(lock, std::chrono::milliseconds(1), [&] {
                            return finished || display_request_pending() ||
                                   services->hit_point.has_value() ||
                                   services->presenter_wake.load() ||
                                   (presenter_ready && !swapchain_ticks() &&
                                    compositor_clock.has_latest());
                        });
                    } else if (!did_present || (!next_repaint && !overlapped_tick)) {
                        wait_for_compositor_or_request();
                    }
                } else if (presenter_wakes && !presenter_ready) {
                    // The presenter's frames in flight keep it from presenting: its wake ends
                    // the delay.
                    std::unique_lock lock(services->mutex);
                    services->wake.wait_for(lock, std::chrono::milliseconds(1), [&] {
                        return finished || services->presenter_wake.load();
                    });
                } else {
                    SDL_Delay(1);
                }
            }
            services->stop();
#if BBLITE_HAS_AUDIO
            audio_cancel_subsystem();
#endif
            application.join();
            if (application_error)
                std::rethrow_exception(application_error);
            if (!services->reload_requested)
                co_return 0;
            // The reloaded document starts outside fullscreen.
            if (const auto error = page_fullscreen.leave(window.get()); !error.empty())
                throw std::runtime_error("Leaving page fullscreen failed: " + error);
            location->commit_reload();
        }
    } catch (...) {
        co_return report_uncaught_error(std::current_exception());
    }
}
int run_window_application(WorkerEntry initialize, EngineOptions options) {
    try {
        return run_sdl_application(window_application_iterations(initialize, std::move(options)),
                                   read_frame_options().interactive());
    } catch (...) {
        return report_uncaught_error(std::current_exception());
    }
}
} // namespace bbl::pal
