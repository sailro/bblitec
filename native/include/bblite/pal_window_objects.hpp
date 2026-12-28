#pragma once

#include <bblite/runtime.hpp>

namespace bbl::pal {

class ResizeObserver {
public:
    using Callback = js::Callback<void()>;
    explicit ResizeObserver(Callback callback) : callback_(std::move(callback)) {}
    void observe(UiElementHandle element);
    /** Also when the document lets go of the element, which only its observer still named. */
    void unobserve(UiElementHandle element);
    void disconnect();
    void deliver();
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(callback_); }

private:
    friend std::shared_ptr<ResizeObserver> create_resize_observer(Callback callback);
    // Managed aliases are allocated inside a GC block, so std::enable_shared_from_this
    // cannot discover their control block. The factory supplies this weak identity.
    std::weak_ptr<ResizeObserver> self_;
    Callback callback_;
    /** The content box last delivered of each, in the order observed, which `deliver` reads. */
    std::vector<std::pair<UiElementHandle, UiContentBox>> observed_;
};

class MediaQueryList {
public:
    MediaQueryList(std::string query, double (*read_pixel_ratio)(),
                   bool (*read_motion_preference)(),
                   InputCapabilities (*read_input_capabilities)() = nullptr,
                   UiClientRect (*read_viewport)() = nullptr);
    [[nodiscard]] bool matches() const;
    [[nodiscard]] const std::string& media() const noexcept { return media_; }
    void add_change_listener(js::Callback<void()> callback);
    void add_change_listener(std::size_t identity, js::Callback<void()> callback);
    void remove_change_listener(std::size_t identity);
    void deliver();
    /**
     * Whether the document must keep this list alive on the script's
     * behalf: a `matchMedia` result that registered a change listener stays
     * reachable through the window, as it does in a browser, while one the
     * script dropped without listening is retired at the next tick.
     */
    [[nodiscard]] bool retained() const noexcept { return !listeners_.empty(); }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(listeners_); }

private:
    std::string media_;
    /** `(resolution: Ndppx)`, which only a query of it alone names. */
    std::optional<double> resolution_;
    UiMediaCondition condition_;
    UiViewportBounds viewport_;
    double (*read_pixel_ratio_)();
    bool (*read_motion_preference_)();
    InputCapabilities (*read_input_capabilities_)();
    UiClientRect (*read_viewport_)();
    bool matches_ = false;
    PlatformEventListeners<void()> listeners_;
};

std::shared_ptr<ResizeObserver> create_resize_observer(ResizeObserver::Callback callback);
class MutationObserver {
public:
    using Callback = js::Callback<void()>;
    explicit MutationObserver(Callback callback) : callback_(std::move(callback)) {}
    /** Attribute changes of the element (with `subtree`, of its descendants too), filtered by name. */
    void observe(UiElementHandle element, std::optional<std::vector<std::string>> filter,
                 bool subtree = false);
    void disconnect();
    /** The document let go of the element. */
    void forget(UiElementHandle element);
    void notify(UiElementHandle element, const std::string& attribute);
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(callback_); }

private:
    friend std::shared_ptr<MutationObserver> create_mutation_observer(Callback callback);
    std::weak_ptr<MutationObserver> self_;
    Callback callback_;
    struct Observation {
        std::optional<std::vector<std::string>> filter;
        bool subtree = false;
    };
    std::unordered_map<std::uint32_t, Observation> observed_;
    bool pending_ = false;
};
std::shared_ptr<MutationObserver> create_mutation_observer(MutationObserver::Callback callback);
std::shared_ptr<MediaQueryList> create_media_query(std::string query);

} // namespace bbl::pal
