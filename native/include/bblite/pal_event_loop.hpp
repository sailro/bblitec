#pragma once

#include <bblite/pal.hpp>
#include <bblite/teardown.hpp>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cmath>
#include <coroutine>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <exception>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <queue>
#include <stdexcept>
#include <string_view>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::pal {

/** Native transport data only. Implementations must not retain JS objects. */
struct ExternalEvent {
    virtual ~ExternalEvent() = default;
};

/** A native operation posts data; its retained handler stays on the realm. */
struct CompletionEvent : ExternalEvent {
    std::uint64_t completion;
    explicit CompletionEvent(std::uint64_t id) : completion(id) {}
};

/** A control-flow abort, distinct from a source-language exception. */
struct WorkerTerminated {};

/** An idle callback's deadline: the end of its idle period, or its call time after a timeout. */
struct IdleDeadline {
    std::chrono::steady_clock::time_point deadline;
    bool did_timeout = false;
    /** Milliseconds left before the deadline, never negative. */
    [[nodiscard]] double time_remaining() const {
        const double left =
            std::chrono::duration<double, std::milli>(deadline - std::chrono::steady_clock::now())
                .count();
        return left > 0 ? left : 0;
    }
};

/** An optional native binding restored around a suspended platform operation. */
struct ContinuationContext {
    virtual ~ContinuationContext() = default;
    virtual void enter() = 0;
    virtual void leave() noexcept = 0;
};

/** Independent FIFO ordering lanes for ordered native completions. */
enum class CompletionLane : std::uint8_t {
    Default = 0,
    Gltf = 1,
    Texture = 2,
};

inline constexpr std::size_t completion_lane_count = 3;

/** One realm's scheduler. It has no dependency on Engine, SDL or a GPU. */
class EventLoop {
public:
    using Clock = std::chrono::steady_clock;
    using Task = std::function<void()>;
    using TimerId = std::uint64_t;
    using AnimationFrameId = std::uint64_t;
    using AnimationCallback = std::function<void(double)>;
    using IdleCallbackId = std::uint32_t;
    using IdleCallback = std::function<void(const IdleDeadline&)>;
    using EventHandler = std::function<void(std::unique_ptr<ExternalEvent>)>;
    using ErrorHandler = std::function<void(std::exception_ptr)>;

    /** The only scheduler state shared with other threads. */
    class Inbox {
    public:
        /** Coalesce display ticks while this realm is busy. Only the owner
         * stores/invokes animation callbacks; the host supplies native time. */
        std::uint64_t animation_frame(Clock::time_point timestamp) {
            std::uint64_t serial;
            {
                std::lock_guard lock(mutex_);
                if (closed_ || terminated())
                    return animation_active_serial_;
                if (!animation_requested_)
                    return animation_active_serial_;
                if (!animation_timestamp_) {
                    if (animation_serial_ == std::numeric_limits<std::uint64_t>::max())
                        throw std::overflow_error("Animation batch identifiers exhausted.");
                    tasks_.emplace_back(AnimationTick{});
                    ++animation_serial_;
                }
                animation_timestamp_ = timestamp;
                serial = animation_serial_;
            }
            wake_.notify_one();
            return serial;
        }

        bool animation_frame_complete(std::uint64_t serial) const noexcept {
            return animation_completed_serial_.load(std::memory_order_acquire) >= serial;
        }

        void set_animation_frame_notifier(std::function<void()> notifier) {
            auto holder = notifier ? std::make_shared<const std::function<void()>>(std::move(notifier))
                                   : nullptr;
            std::lock_guard lock(mutex_);
            animation_frame_notifier_ = std::move(holder);
        }

        bool post(std::unique_ptr<ExternalEvent> event) {
            if (!event)
                throw std::invalid_argument("Cannot post an empty event.");
            {
                std::lock_guard lock(mutex_);
                if (closed_ || terminated_.load(std::memory_order_relaxed))
                    return false;
                tasks_.emplace_back(std::move(event));
            }
            wake_.notify_one();
            return true;
        }

        /** Post a high-priority native wake (e.g. SetupSignal) ahead of queued tasks/ticks. */
        bool post_priority(std::unique_ptr<ExternalEvent> event) {
            if (!event)
                throw std::invalid_argument("Cannot post an empty event.");
            {
                std::lock_guard lock(mutex_);
                if (closed_ || terminated_.load(std::memory_order_relaxed))
                    return false;
                priority_tasks_.emplace_back(std::move(event));
            }
            wake_.notify_one();
            return true;
        }

        void terminate() noexcept {
            // The owner clears callback storage. Destroying it here could
            // release non-atomic JS identities on the requesting thread.
            std::shared_ptr<const std::function<void()>> notifier;
            {
                std::lock_guard lock(mutex_);
                terminated_.store(true, std::memory_order_relaxed);
                cancel_animation_frames();
                notifier = animation_frame_notifier_;
            }
            wake_.notify_one();
            if (notifier)
                (*notifier)();
        }

        bool terminated() const noexcept { return terminated_.load(std::memory_order_relaxed); }

    private:
        friend class EventLoop;
        struct AnimationTick {};
        using QueuedTask = std::variant<Task, std::unique_ptr<ExternalEvent>, AnimationTick>;
        std::mutex mutex_;
        std::condition_variable wake_;
        std::deque<QueuedTask> priority_tasks_;
        std::deque<QueuedTask> tasks_;
        std::atomic<bool> terminated_{false};
        bool closed_ = false;
        bool attached_ = false;
        bool animation_requested_ = false;
        std::optional<Clock::time_point> animation_timestamp_;
        std::uint64_t animation_serial_ = 0, animation_active_serial_ = 0;
        std::atomic<std::uint64_t> animation_completed_serial_ = 0;
        std::shared_ptr<const std::function<void()>> animation_frame_notifier_;

        // Called under mutex_. An active callback may still submit work while closing.
        void cancel_animation_frames() noexcept {
            if (!animation_active_serial_)
                animation_completed_serial_.store(animation_serial_, std::memory_order_release);
        }

        void finish_animation_frame(std::uint64_t serial) noexcept {
            std::shared_ptr<const std::function<void()>> notifier;
            {
                std::lock_guard lock(mutex_);
                animation_active_serial_ = 0;
                animation_completed_serial_.store(
                    closed_ || terminated() ? animation_serial_ : serial,
                    std::memory_order_release);
                notifier = animation_frame_notifier_;
            }
            if (notifier)
                (*notifier)();
        }
    };

    explicit EventLoop(std::shared_ptr<Inbox> inbox = std::make_shared<Inbox>(),
                       Clock::time_point origin = Clock::now())
        : inbox_(std::move(inbox)), owner_(std::this_thread::get_id()), origin_(origin) {
        if (!inbox_)
            throw std::invalid_argument("An event loop requires an inbox.");
        std::lock_guard lock(inbox_->mutex_);
        if (inbox_->attached_ || inbox_->closed_)
            throw std::logic_error("Inbox already has a realm owner.");
        inbox_->attached_ = true;
    }
    EventLoop(const EventLoop&) = delete;
    EventLoop& operator=(const EventLoop&) = delete;
    ~EventLoop() {
        run_teardown("EventLoop teardown", [this] { discard(); });
    }

    std::shared_ptr<Inbox> inbox() const { return inbox_; }
    double now() const {
        if (fixed_frame_delta_)
            return fixed_frame_time_;
        return std::chrono::duration<double, std::milli>(Clock::now() - origin_).count();
    }
    /**
     * Step animation frames and timers by `delta_ms`. A `held` clock stays at
     * zero until `start_fixed_animation_time()`: an engine's capture clock
     * starts with its first rendered frame, as the browser capture's does, so
     * renderer setup spanning animation frames takes no time.
     */
    void use_fixed_animation_time(double delta_ms, bool held = false) {
        require_owner();
        if (!std::isfinite(delta_ms) || delta_ms <= 0)
            throw std::invalid_argument(
                "A fixed animation clock requires a positive finite delta.");
        if (fixed_frame_delta_ && *fixed_frame_delta_ != delta_ms)
            throw std::logic_error("Engines in one realm must share their capture clock.");
        if (!fixed_frame_delta_)
            fixed_clock_ = held ? FixedClock::held : FixedClock::first_frame;
        fixed_frame_delta_ = delta_ms;
    }
    /** Release a held fixed clock: the next animation frame is one step later. */
    void start_fixed_animation_time() {
        require_owner();
        if (fixed_clock_ == FixedClock::held)
            fixed_clock_ = FixedClock::stepping;
    }
    /** A capture Window reads performance.now() at the engine epoch during setup.
     * Timers and RAF still run on wall time until the engine selects its clock. */
    void await_engine_clock() {
        require_owner();
        if (!fixed_frame_delta_)
            fixed_clock_ = FixedClock::awaiting_engine;
    }
    bool awaiting_engine_clock() const { return fixed_clock_ == FixedClock::awaiting_engine; }
    /** The fixed clock's time; none while the realm runs on the wall clock. */
    std::optional<double> fixed_animation_time() const {
        return fixed_frame_delta_ ? std::optional<double>(fixed_frame_time_) : std::nullopt;
    }
    /**
     * Run `step` after each animation frame's callbacks and due fixed-clock
     * timers, where the browser updates the rendering.
     */
    void on_rendering_update(Task step) {
        require_owner();
        rendering_update_ = std::move(step);
    }

    static EventLoop& current() {
        if (!current_)
            throw std::logic_error("No active realm event loop.");
        return *current_;
    }
    /** The realm event loop this thread runs, if any. */
    static EventLoop* current_if_any() { return current_; }

    void checkpoint() const {
        if (inbox_->terminated() && !closing_)
            throw WorkerTerminated{};
    }
    bool aborting() const { return discarding_ || (inbox_->terminated() && !closing_); }

    using ContinuationId = std::uint64_t;
    ContinuationId own_continuation(std::coroutine_handle<> continuation,
                                    std::shared_ptr<ContinuationContext> context = {}) {
        require_owner();
        const auto id = next_continuation_++;
        continuations_.emplace(id, Continuation{continuation, std::move(context)});
        return id;
    }
    /** Promise-frame destructors release here; a frame released off the
     *  realm's thread is a broken ownership invariant, not an exception. */
    void release_continuation(ContinuationId id) noexcept {
        if (owner_ != std::this_thread::get_id())
            terminate_after("EventLoop::release_continuation",
                            "Realm accessed from another thread.");
        continuations_.erase(id);
    }
    void resume_continuation(ContinuationId id) {
        require_owner();
        checkpoint();
        const auto found = continuations_.find(id);
        if (found != continuations_.end()) {
            const auto continuation = found->second;
            ContinuationScope scope(continuation.context);
            continuation.handle.resume();
        }
    }

    void on_event(EventHandler handler) {
        require_owner();
        event_handler_ = std::move(handler);
    }
    void on_error(ErrorHandler handler) {
        require_owner();
        error_handler_ = std::move(handler);
    }
    void on_unhandled_rejection(ErrorHandler handler) {
        require_owner();
        rejection_handler_ = std::move(handler);
    }
    void report_unhandled_rejection(std::exception_ptr error) {
        require_owner();
        if (rejection_handler_)
            rejection_handler_(error);
        else if (error_handler_)
            error_handler_(error);
        else
            std::rethrow_exception(error);
    }
    void after_microtasks(Task task) {
        require_owner();
        rejection_checks_.push_back(std::move(task));
    }
    void defer_cleanup(Task cleanup) {
        require_owner();
        cleanups_.push_back(std::move(cleanup));
    }

    std::uint64_t register_completion(EventHandler handler, Task cancel = {},
                                      bool keep_alive = false) {
        require_owner();
        checkpoint();
        const auto id = next_completion_++;
        if (!id)
            throw std::overflow_error("Native completion identifiers exhausted.");
        completions_.emplace(id, NativeCompletion{std::move(handler), std::move(cancel), false,
                                                  keep_alive, {}});
        if (keep_alive)
            ++pending_async_completions_;
        return id;
    }
    /** A completion handled only after every earlier ordered completion in the same lane:
     * native work started in one order settles in it, each handler in its own task. Independent
     * lanes (e.g. glTF vs file textures) drain without head-of-line blocking each other. */
    std::uint64_t register_ordered_completion(EventHandler handler, Task cancel = {},
                                              CompletionLane lane = CompletionLane::Default) {
        const auto id = register_completion(std::move(handler), std::move(cancel), true);
        auto& entry = completions_.at(id);
        entry.ordered = true;
        entry.lane = lane;
        ordered_completions_[static_cast<std::size_t>(lane)].push_back(id);
        return id;
    }
    void cancel_completion(std::uint64_t id) {
        require_owner();
        const auto found = completions_.find(id);
        if (found == completions_.end())
            return;
        auto cancel = std::move(found->second.cancel);
        const bool keep_alive = found->second.keep_alive;
        completions_.erase(found);
        if (keep_alive)
            --pending_async_completions_;
        if (cancel)
            cancel();
    }
    [[nodiscard]] bool has_pending_work() const {
        require_owner();
        return !timers_.empty() || pending_async_completions_ > 0;
    }

    /** A native event invokes each source listener with its own cleanup checkpoint. */
    void dispatch_callback(Task callback) {
        require_owner();
        turn(std::move(callback));
    }

    /** Source dispatchEvent remains on the caller's stack and does not create
     * a microtask checkpoint between its listeners. */
    void dispatch_synchronous_callback(Task callback) {
        require_owner();
        invoke(std::move(callback));
    }

    void post(Task task) {
        require_owner();
        if (!task)
            throw std::invalid_argument("Cannot queue an empty task.");
        std::lock_guard lock(inbox_->mutex_);
        if (!inbox_->closed_ && !inbox_->terminated())
            inbox_->tasks_.emplace_back(std::move(task));
    }

    /** Queue any already-due timers first, then post `task` behind them. */
    void post_after_timers(Task task) {
        require_owner();
        queue_due_timers();
        post(std::move(task));
    }

    void queue_microtask(Task task) {
        require_owner();
        if (!task)
            throw std::invalid_argument("Cannot queue an empty microtask.");
        checkpoint();
        microtasks_.push_back(std::move(task));
    }

    TimerId set_timer(Task task, Clock::duration delay, bool repeat = false) {
        require_owner();
        if (!task)
            throw std::invalid_argument("Cannot schedule an empty timer.");
        if (closed())
            return 0;
        delay = std::max(delay, Clock::duration::zero());
        if (timer_nesting_ > 5)
            delay = std::max(delay, Clock::duration(std::chrono::milliseconds(4)));
        return add_timer(std::move(task), delay, repeat, timer_nesting_ + 1);
    }

    TimerId set_timeout(Task task, double milliseconds, bool repeat = false) {
        // Web IDL long conversion, followed by the HTML timer's zero clamp.
        double converted =
            std::isfinite(milliseconds) ? std::fmod(std::trunc(milliseconds), 4294967296.0) : 0.0;
        if (converted < 0.0)
            converted += 4294967296.0;
        if (converted >= 2147483648.0)
            converted -= 4294967296.0;
        return set_timer(
            std::move(task),
            std::chrono::milliseconds(static_cast<std::int64_t>(std::max(0.0, converted))), repeat);
    }

    void clear_timer(TimerId id) {
        require_owner();
        if (!timers_.erase(id))
            return;
        if (timer_profile())
            std::fprintf(stderr, "[cpu][timer-clear] realm=%p id=%llu now_ms=%.3f\n",
                         static_cast<void*>(this), static_cast<unsigned long long>(id),
                         profile_milliseconds());
        // Canceled far-future entries must not accumulate behind an earlier
        // live deadline. Amortized compaction keeps the heap bounded without
        // adding an indexed queue to the ordinary timer dispatch path.
        if (deadlines_.size() > timers_.size() * 2 + 64) {
            decltype(deadlines_) retained;
            while (!deadlines_.empty()) {
                const auto next = deadlines_.top();
                deadlines_.pop();
                if (timers_.contains(next.id))
                    retained.push(next);
            }
            deadlines_.swap(retained);
        }
    }

    AnimationFrameId request_animation_frame(AnimationCallback callback) {
        require_owner();
        if (!callback)
            throw std::invalid_argument("Cannot request an empty animation callback.");
        if (closed())
            return 0;
        const auto id = next_animation_frame_++;
        if (!id)
            throw std::overflow_error("Animation frame identifiers exhausted.");
        animation_callbacks_.emplace(id, std::move(callback));
        std::lock_guard lock(inbox_->mutex_);
        inbox_->animation_requested_ = true;
        return id;
    }
    /** A layout read can precede the callbacks or occur inside the last one. */
    bool awaiting_rendering_update() const {
        require_owner();
        return !animation_callbacks_.empty() || inbox_->animation_active_serial_ != 0;
    }
    void cancel_animation_frame(AnimationFrameId id) {
        require_owner();
        animation_callbacks_.erase(id);
    }

    /**
     * HTML requestIdleCallback: the callback runs in its own task in a later idle period (the
     * task queue empty, the deadline bounded by 50 ms, the next due timer and, while a repaint
     * is pending, the next expected frame), or as a timed-out call `timeout_ms` (> 0) after the
     * request, whichever comes first. Handles count from 1.
     */
    IdleCallbackId request_idle_callback(IdleCallback callback, std::uint32_t timeout_ms) {
        require_owner();
        if (!callback)
            throw std::invalid_argument("Cannot request an empty idle callback.");
        if (next_idle_callback_ == std::numeric_limits<IdleCallbackId>::max())
            throw std::overflow_error("Idle callback identifiers exhausted.");
        const IdleCallbackId id = ++next_idle_callback_;
        if (closed())
            return id;
        IdleRequest request{id, std::move(callback), 0};
        // The timeout task is not a timer task: its callback runs at nesting level zero.
        if (timeout_ms > 0)
            request.timer = add_timer([this, id] { time_out_idle_callback(id); },
                                      std::chrono::milliseconds(timeout_ms), false, 0);
        idle_requests_.push_back(std::move(request));
        return id;
    }
    void cancel_idle_callback(IdleCallbackId id) {
        require_owner();
        if (auto request = take_idle_request(id); request && request->timer)
            clear_timer(request->timer);
    }

    /** close() finishes the current task and its microtasks, discarding later tasks. */
    void close() {
        require_owner();
        std::deque<Inbox::QueuedTask> discarded;
        std::deque<Inbox::QueuedTask> discarded_priority;
        std::shared_ptr<const std::function<void()>> notifier;
        {
            std::lock_guard lock(inbox_->mutex_);
            inbox_->closed_ = true;
            inbox_->animation_requested_ = false;
            inbox_->animation_timestamp_.reset();
            inbox_->cancel_animation_frames();
            notifier = inbox_->animation_frame_notifier_;
            discarded.swap(inbox_->tasks_);
            discarded_priority.swap(inbox_->priority_tasks_);
        }
        if (notifier)
            (*notifier)();
        timers_.clear();
        animation_callbacks_.clear();
        idle_requests_.clear();
        idle_runnable_.clear();
        idle_invocation_queued_ = false;
        deadlines_ = {};
    }

    /** Run module initialization, then service tasks until close or termination. */
    void run(Task initialize = {}, Task closing = {}) {
        serve(std::move(initialize), std::move(closing), false);
    }

    /**
     * Run initialization, then service tasks until close, termination, or
     * nothing is left to run: no task queued and no timer pending (a Node
     * process's lifetime, which the IR pipeline's programs have). `run`
     * instead waits on an idle loop for what another realm posts.
     */
    void run_while_pending(Task initialize) { serve(std::move(initialize), {}, true); }

    /** Opt this loop (the main window realm) into one-shot boot-turn profiling. */
    void enable_boot_profiling() noexcept { profile_boot_ = boot_profile().enabled; }

    /** Embedding hosts can service this realm without blocking their own loop. */
    bool poll() {
        require_owner();
        Activation active(*this);
        return dispatch_one(false);
    }

private:
    /** `run`'s loop; `while_pending` ends it once no task is queued and no timer is pending. */
    void serve(Task initialize, Task closing, bool while_pending) {
        require_owner();
        Activation active(*this);
        std::exception_ptr failure;
        try {
            if (initialize) {
                BootProfile* boot_ptr =
                    profile_boot_ && boot_profile().profiling_boot() ? &boot_profile() : nullptr;
                const BootProfile::RealmTurnTimer init_timer(boot_ptr,
                                                             BootProfile::RealmTurnKind::init);
                turn(std::move(initialize));
            }
            while (dispatch_one(!while_pending || has_pending_work())) {
            }
        } catch (const WorkerTerminated&) {
            // Termination is not reported as an application error.
            microtasks_.clear();
            rejection_checks_.clear();
        } catch (...) {
            failure = std::current_exception();
        }
        // A host's final lifecycle event runs on its owning realm, while
        // suspended source activations and native owners still exist. Only
        // this synchronous closing turn may execute after external termination.
        if (closing) {
            closing_ = true;
            try {
                turn(std::move(closing));
            } catch (...) {
                if (!failure)
                    failure = std::current_exception();
            }
            closing_ = false;
        }
        discard();
        if (failure)
            std::rethrow_exception(failure);
    }

    struct Continuation {
        std::coroutine_handle<> handle;
        std::shared_ptr<ContinuationContext> context;
    };
    struct ContinuationScope {
        std::shared_ptr<ContinuationContext> context;
        explicit ContinuationScope(std::shared_ptr<ContinuationContext> value)
            : context(std::move(value)) {
            if (context)
                context->enter();
        }
        ~ContinuationScope() {
            if (context)
                context->leave();
        }
    };
    /**
     * A loop dispatches once at a time. A distinct loop may dispatch inside it on the same
     * thread and is current until it returns.
     */
    struct Activation {
        EventLoop& loop;
        EventLoop* outer;
        explicit Activation(EventLoop& value) : loop(value), outer(current_) {
            if (loop.active_)
                throw std::logic_error("Reentrant realm dispatch is unsupported.");
            loop.active_ = true;
            current_ = &loop;
        }
        ~Activation() {
            loop.active_ = false;
            current_ = outer;
        }
    };
    struct Timer {
        Task callback;
        Clock::duration delay;
        bool repeat;
        unsigned nesting;
        std::optional<double> frame_due = std::nullopt;
    };
    struct Deadline {
        Clock::time_point due;
        TimerId id;
        bool operator>(const Deadline& other) const {
            return due > other.due || (due == other.due && id > other.id);
        }
    };
    struct IdleRequest {
        IdleCallbackId id;
        IdleCallback callback;
        /** The timeout's timer, or 0. */
        TimerId timer;
    };

    void require_owner() const {
        if (owner_ != std::this_thread::get_id())
            throw std::logic_error("Realm accessed from another thread.");
    }
    /** BBLITE_TIMER_PROFILE=1: timer scheduling, callback and clearing times. */
    static bool timer_profile() {
        static const bool profile = [] {
#if defined(_MSC_VER)
            char* text = nullptr;
            std::size_t size = 0;
            if (_dupenv_s(&text, &size, "BBLITE_TIMER_PROFILE") != 0)
                throw std::runtime_error("Cannot read BBLITE_TIMER_PROFILE.");
            const std::unique_ptr<char, decltype(&std::free)> owned(text, &std::free);
            const char* value = owned.get();
#else
            const char* value = std::getenv("BBLITE_TIMER_PROFILE");
#endif
            return value && std::string_view(value) == "1";
        }();
        return profile;
    }
    /** Wall time since the realm origin, independent of a fixed capture clock. */
    double profile_milliseconds() const {
        return std::chrono::duration<double, std::milli>(Clock::now() - origin_).count();
    }
    bool closed() const {
        std::lock_guard lock(inbox_->mutex_);
        return inbox_->closed_ || inbox_->terminated();
    }
    TimerId add_timer(Task task, Clock::duration delay, bool repeat, unsigned nesting) {
        const TimerId id = next_timer_++;
        if (id == 0)
            throw std::overflow_error("Timer identifiers exhausted.");
        if (timer_profile())
            std::fprintf(
                stderr, "[cpu][timer-set] realm=%p id=%llu repeat=%u delay_ms=%.3f now_ms=%.3f\n",
                static_cast<void*>(this), static_cast<unsigned long long>(id), repeat ? 1u : 0u,
                std::chrono::duration<double, std::milli>(delay).count(), profile_milliseconds());
        if (fixed_frame_delta_) {
            timers_.emplace(id,
                            Timer{std::move(task), delay, repeat, nesting,
                                  fixed_frame_time_ +
                                      std::chrono::duration<double, std::milli>(delay).count()});
            std::lock_guard lock(inbox_->mutex_);
            inbox_->animation_requested_ = true;
        } else {
            timers_.emplace(id, Timer{std::move(task), delay, repeat, nesting});
            deadlines_.push(Deadline{Clock::now() + delay, id});
        }
        return id;
    }
    std::optional<IdleRequest> take_idle_request(IdleCallbackId id) {
        for (auto* list : {&idle_requests_, &idle_runnable_}) {
            const auto found = std::find_if(list->begin(), list->end(),
                                            [id](const auto& entry) { return entry.id == id; });
            if (found != list->end()) {
                auto request = std::move(*found);
                list->erase(found);
                return request;
            }
        }
        return std::nullopt;
    }
    void time_out_idle_callback(IdleCallbackId id) {
        if (auto request = take_idle_request(id))
            request->callback(IdleDeadline{Clock::now(), true});
    }
    /** The next repaint the display clock predicts after `now`, from the last two frames. */
    Clock::time_point next_frame_after(Clock::time_point now) const {
        const auto interval = frame_interval_.value_or(std::chrono::microseconds(16667));
        if (!last_frame_)
            return now + interval;
        const auto elapsed = now - *last_frame_;
        return *last_frame_ + interval * (elapsed / interval + 1);
    }
    /**
     * HTML "start an idle period" when the task queue is empty: called with the inbox lock
     * held. The deadline is 50 ms away, earlier for a due timer or, while a repaint is
     * pending, the next expected frame; a deadline already reached starts nothing.
     */
    void start_idle_period() {
        if (idle_invocation_queued_ || (idle_requests_.empty() && idle_runnable_.empty()))
            return;
        const auto now = Clock::now();
        auto deadline = now + std::chrono::milliseconds(50);
        if (!deadlines_.empty())
            deadline = std::min(deadline, deadlines_.top().due);
        if (inbox_->animation_requested_ || !animation_callbacks_.empty())
            deadline = std::min(deadline, next_frame_after(now));
        if (deadline <= now)
            return;
        for (auto& request : idle_requests_)
            idle_runnable_.push_back(std::move(request));
        idle_requests_.clear();
        idle_deadline_ = deadline;
        idle_invocation_queued_ = true;
        inbox_->tasks_.emplace_back(Task([this] { invoke_idle_callbacks(); }));
    }
    /**
     * The display interval idle deadlines predict frames with: the shortest of the last four
     * frame gaps up to 100 ms, so a frame this realm skipped does not double it.
     */
    void record_frame(Clock::time_point timestamp) {
        if (last_frame_ && timestamp > *last_frame_ &&
            timestamp - *last_frame_ <= std::chrono::milliseconds(100)) {
            frame_gaps_[frame_gap_count_++ % frame_gaps_.size()] = timestamp - *last_frame_;
            const auto known = std::min<std::size_t>(frame_gap_count_, frame_gaps_.size());
            frame_interval_ = *std::min_element(
                frame_gaps_.begin(), frame_gaps_.begin() + static_cast<std::ptrdiff_t>(known));
        }
        last_frame_ = timestamp;
    }
    /** HTML "invoke idle callbacks": one callback per task until the period's deadline. */
    void invoke_idle_callbacks() {
        idle_invocation_queued_ = false;
        if (idle_runnable_.empty() || Clock::now() >= idle_deadline_)
            return;
        auto request = std::move(idle_runnable_.front());
        idle_runnable_.pop_front();
        if (request.timer)
            clear_timer(request.timer);
        invoke([&] { request.callback(IdleDeadline{idle_deadline_, false}); });
        if (!idle_runnable_.empty() && !idle_invocation_queued_) {
            idle_invocation_queued_ = true;
            post([this] { invoke_idle_callbacks(); });
        }
    }
    void discard() {
        discarding_ = true;
        close();
        microtasks_.clear();
        for (auto& [id, completion] : completions_) {
            static_cast<void>(id);
            if (completion.cancel)
                completion.cancel();
        }
        completions_.clear();
        for (auto& queue : ordered_completions_)
            queue.clear();
        pending_async_completions_ = 0;
        // A promise's frame unregisters itself in its destructor. Every
        // suspended activation is released by this realm's owning thread.
        while (!continuations_.empty()) {
            const auto continuation = continuations_.begin()->second;
            ContinuationScope scope(continuation.context);
            continuation.handle.destroy();
        }
        auto cleanups = std::move(cleanups_);
        for (auto& cleanup : cleanups)
            cleanup();
        event_handler_ = {};
        error_handler_ = {};
        rejection_handler_ = {};
        rejection_checks_.clear();
    }
    void invoke(Task task) {
        checkpoint();
        try {
            task();
        } catch (const WorkerTerminated&) {
            throw;
        } catch (...) {
            checkpoint();
            if (!error_handler_)
                throw;
            const auto handler = error_handler_;
            handler(std::current_exception());
        }
        checkpoint();
    }
    void turn(Task task) {
        invoke(std::move(task));
        // A microtask can dispatch an event synchronously. Its callback cleanup
        // must not recursively drain the queue already being processed.
        if (draining_microtasks_)
            return;
        draining_microtasks_ = true;
        struct Reset {
            bool& value;
            ~Reset() { value = false; }
        } reset{draining_microtasks_};
        while (!microtasks_.empty()) {
            auto microtask = std::move(microtasks_.front());
            microtasks_.pop_front();
            invoke(std::move(microtask));
        }
        auto checks = std::move(rejection_checks_);
        rejection_checks_.clear();
        for (auto& check : checks)
            invoke(std::move(check));
    }
    void fire_timer(TimerId id, Clock::time_point due = {}) {
        const auto found = timers_.find(id);
        if (found == timers_.end())
            return;
        const Timer timer = found->second;
        if (timer_profile())
            std::fprintf(stderr,
                         "[cpu][timer] realm=%p id=%llu repeat=%u delay_ms=%.3f now_ms=%.3f\n",
                         static_cast<void*>(this), static_cast<unsigned long long>(id),
                         timer.repeat ? 1u : 0u,
                         std::chrono::duration<double, std::milli>(timer.delay).count(),
                         profile_milliseconds());
        if (!timer.repeat)
            timers_.erase(found);
        const unsigned previous_nesting = std::exchange(timer_nesting_, timer.nesting);
        struct Reset {
            unsigned& target;
            unsigned value;
            ~Reset() { target = value; }
        } reset{timer_nesting_, previous_nesting};
        const auto started = timer.repeat && !timer.frame_due ? Clock::now() : Clock::time_point{};
        invoke(timer.callback);
        if (timer.repeat && timers_.contains(id)) {
            auto& next = timers_.at(id);
            if (next.nesting > 5)
                next.delay = std::max(next.delay, Clock::duration(std::chrono::milliseconds(4)));
            ++next.nesting;
            if (next.frame_due)
                *next.frame_due += std::chrono::duration<double, std::milli>(next.delay).count();
            else {
                // Keep the interval's phase. Missed ticks before this invocation
                // coalesce; time spent in the callback counts toward the next tick.
                const auto late = next.delay > Clock::duration::zero()
                                      ? (started - due) % next.delay
                                      : Clock::duration::zero();
                deadlines_.push(Deadline{started + next.delay - late, id});
            }
        }
    }
    /** Drain every ready ordered completion at the head of `lane`, each in its own task turn. */
    void deliver_ordered_completion(CompletionLane lane) {
        const auto lane_index = static_cast<std::size_t>(lane);
        if (delivering_ordered_[lane_index])
            return;
        delivering_ordered_[lane_index] = true;
        struct Reset {
            bool& value;
            ~Reset() { value = false; }
        } reset{delivering_ordered_[lane_index]};
        auto& queue = ordered_completions_[lane_index];
        const auto front = [this, &queue]() -> NativeCompletion* {
            while (!queue.empty()) {
                const auto found = completions_.find(queue.front());
                if (found != completions_.end())
                    return &found->second;
                queue.pop_front(); // Cancelled.
            }
            return nullptr;
        };
        while (!closed() && !aborting()) {
            NativeCompletion* next = front();
            if (!next || !next->arrived)
                break;
            auto handler = std::move(next->handler);
            auto event = std::move(next->arrived);
            const bool keep_alive = next->keep_alive;
            completions_.erase(queue.front());
            queue.pop_front();
            if (keep_alive)
                --pending_async_completions_;
            turn([&] { handler(std::move(event)); });
        }
    }
    void queue_due_timers() {
        const auto now = Clock::now();
        while (!deadlines_.empty()) {
            const auto next = deadlines_.top();
            if (!timers_.contains(next.id)) {
                deadlines_.pop();
                continue;
            }
            if (next.due > now)
                break;
            deadlines_.pop();
            post([this, next] { fire_timer(next.id, next.due); });
        }
    }
    void fire_animation_frame() {
        Clock::time_point timestamp;
        std::uint64_t serial;
        {
            std::lock_guard lock(inbox_->mutex_);
            if (!inbox_->animation_timestamp_)
                return;
            timestamp = *inbox_->animation_timestamp_;
            serial = inbox_->animation_serial_;
            inbox_->animation_active_serial_ = serial;
            inbox_->animation_timestamp_.reset();
            inbox_->animation_requested_ = false;
        }
        struct Complete {
            Inbox& inbox;
            std::uint64_t serial;
            ~Complete() { inbox.finish_animation_frame(serial); }
        } complete{*inbox_, serial};
        record_frame(timestamp);
        // A callback requested during this batch belongs to the next repaint.
        std::vector<AnimationFrameId> batch;
        batch.reserve(animation_callbacks_.size());
        for (const auto& [id, callback] : animation_callbacks_) {
            static_cast<void>(callback);
            batch.push_back(id);
        }
        if (fixed_frame_delta_) {
            if (fixed_clock_ == FixedClock::stepping)
                fixed_frame_time_ = static_cast<double>(++fixed_frame_index_) * *fixed_frame_delta_;
            else if (fixed_clock_ == FixedClock::first_frame)
                fixed_clock_ = FixedClock::stepping;
        }
        const auto milliseconds =
            fixed_frame_delta_
                ? fixed_frame_time_
                : std::chrono::duration<double, std::milli>(timestamp - origin_).count();
        for (const auto id : batch) {
            const auto found = animation_callbacks_.find(id);
            if (found == animation_callbacks_.end())
                continue;
            auto callback = std::move(found->second);
            animation_callbacks_.erase(found);
            turn([&] { callback(milliseconds); });
        }
        if (fixed_frame_delta_) {
            for (const bool repeat : {false, true}) {
                std::vector<TimerId> due;
                for (const auto& [id, timer] : timers_)
                    if (timer.repeat == repeat && timer.frame_due &&
                        *timer.frame_due <= fixed_frame_time_)
                        due.push_back(id);
                for (const auto id : due)
                    turn([&] { fire_timer(id); });
            }
            if (std::any_of(timers_.begin(), timers_.end(),
                            [](const auto& entry) { return entry.second.frame_due.has_value(); })) {
                std::lock_guard lock(inbox_->mutex_);
                if (!inbox_->closed_)
                    inbox_->animation_requested_ = true;
            }
        }
        if (rendering_update_)
            turn([&] { rendering_update_(); });
    }
    /**
     * What ended a wait, for the boot profile: the kind of the task the loop
     * runs next, a timer's deadline where none is queued. The inbox is locked.
     */
    [[nodiscard]] BootProfile::WaitCause wake_cause() const {
        using Cause = BootProfile::WaitCause;
        const Inbox::QueuedTask* next = nullptr;
        if (!inbox_->priority_tasks_.empty())
            next = &inbox_->priority_tasks_.front();
        else if (!inbox_->tasks_.empty())
            next = &inbox_->tasks_.front();
        if (next == nullptr)
            return inbox_->closed_ || inbox_->terminated() ? Cause::stop : Cause::timer;
        if (std::holds_alternative<Task>(*next))
            return Cause::task;
        if (std::holds_alternative<Inbox::AnimationTick>(*next))
            return Cause::raf;
        const auto& event = std::get<std::unique_ptr<ExternalEvent>>(*next);
        if (dynamic_cast<const CompletionEvent*>(event.get()) != nullptr)
            return Cause::completion;
        return Cause::event;
    }
    bool dispatch_one(bool wait) {
        BootProfile* boot_ptr =
            profile_boot_ && boot_profile().profiling_boot() ? &boot_profile() : nullptr;
        checkpoint();
        queue_due_timers();
        Inbox::QueuedTask task;
        {
            std::unique_lock lock(inbox_->mutex_);
            if (inbox_->closed_)
                return false;
            const auto has_tasks = [&] {
                return !inbox_->priority_tasks_.empty() || !inbox_->tasks_.empty();
            };
            while (!has_tasks() && !inbox_->closed_ && !inbox_->terminated()) {
                start_idle_period();
                if (has_tasks())
                    break;
                if (!wait)
                    return false;
                const auto ready = [&] {
                    return has_tasks() || inbox_->closed_ || inbox_->terminated();
                };
                const std::uint64_t wait_started_us = boot_ptr ? BootProfile::now_us() : 0;
                {
                    const BootProfile::RealmTurnTimer wait_timer(
                        boot_ptr, BootProfile::RealmTurnKind::wait);
                    if (deadlines_.empty())
                        inbox_->wake_.wait(lock, ready);
                    else
                        inbox_->wake_.wait_until(lock, deadlines_.top().due, ready);
                }
                if (boot_ptr) {
                    const std::uint64_t woke_us = BootProfile::now_us();
                    boot_ptr->record_wait_cause(
                        wake_cause(), woke_us > wait_started_us ? woke_us - wait_started_us : 0);
                }
                lock.unlock();
                queue_due_timers();
                lock.lock();
            }
            checkpoint();
            if (inbox_->closed_)
                return false;
            if (!inbox_->priority_tasks_.empty()) {
                task = std::move(inbox_->priority_tasks_.front());
                inbox_->priority_tasks_.pop_front();
            } else {
                task = std::move(inbox_->tasks_.front());
                inbox_->tasks_.pop_front();
            }
        }
        if (auto* callback = std::get_if<Task>(&task)) {
            const BootProfile::RealmTurnTimer turn_timer(boot_ptr,
                                                         BootProfile::RealmTurnKind::task);
            turn(std::move(*callback));
        } else if (std::holds_alternative<Inbox::AnimationTick>(task)) {
            const BootProfile::RealmTurnTimer turn_timer(boot_ptr,
                                                         BootProfile::RealmTurnKind::raf);
            fire_animation_frame();
        } else {
            // Keep the move-only packet on this stack; callbacks are invoked
            // synchronously by turn and cannot retain this native reference.
            auto& event = std::get<std::unique_ptr<ExternalEvent>>(task);
            if (const auto* completion = dynamic_cast<const CompletionEvent*>(event.get())) {
                const BootProfile::RealmTurnTimer turn_timer(
                    boot_ptr, BootProfile::RealmTurnKind::completion);
                const auto found = completions_.find(completion->completion);
                if (found == completions_.end())
                    return true;
                if (found->second.ordered) {
                    const CompletionLane lane = found->second.lane;
                    found->second.arrived = std::move(event);
                    deliver_ordered_completion(lane);
                    return true;
                }
                auto handler = std::move(found->second.handler);
                const bool keep_alive = found->second.keep_alive;
                completions_.erase(found);
                if (keep_alive)
                    --pending_async_completions_;
                turn([&] { handler(std::move(event)); });
                return true;
            }
            const BootProfile::RealmTurnTimer turn_timer(boot_ptr,
                                                         BootProfile::RealmTurnKind::event);
            turn([&] {
                if (!event_handler_)
                    throw std::logic_error("No receiver for external event.");
                const auto handler = event_handler_;
                handler(std::move(event));
            });
        }
        return true;
    }

    inline static thread_local EventLoop* current_ = nullptr;
    std::shared_ptr<Inbox> inbox_;
    std::thread::id owner_;
    Clock::time_point origin_;
    std::optional<double> fixed_frame_delta_;
    double fixed_frame_time_ = 0;
    std::uint64_t fixed_frame_index_ = 0;
    /**
     * Before the engine selects a delta, awaiting_engine only identifies the
     * realm whose performance clock can use the capture epoch. Once selected,
     * the clock stays at zero while held or through its first frame, then steps.
     */
    enum class FixedClock { awaiting_engine, held, first_frame, stepping };
    FixedClock fixed_clock_ = FixedClock::first_frame;
    Task rendering_update_;
    std::deque<Task> microtasks_;
    std::map<TimerId, Timer> timers_;
    std::priority_queue<Deadline, std::vector<Deadline>, std::greater<Deadline>> deadlines_;
    TimerId next_timer_ = 1;
    AnimationFrameId next_animation_frame_ = 1;
    std::map<AnimationFrameId, AnimationCallback> animation_callbacks_;
    IdleCallbackId next_idle_callback_ = 0;
    /** Requested callbacks and those of the current idle period, in request order. */
    std::deque<IdleRequest> idle_requests_, idle_runnable_;
    Clock::time_point idle_deadline_{};
    bool idle_invocation_queued_ = false;
    std::optional<Clock::time_point> last_frame_;
    std::array<Clock::duration, 4> frame_gaps_{};
    std::size_t frame_gap_count_ = 0;
    std::optional<Clock::duration> frame_interval_;
    unsigned timer_nesting_ = 0;
    bool draining_microtasks_ = false;
    std::array<bool, completion_lane_count> delivering_ordered_{};
    bool discarding_ = false;
    bool closing_ = false;
    bool active_ = false;
    bool profile_boot_ = false;
    ContinuationId next_continuation_ = 1;
    std::map<ContinuationId, Continuation> continuations_;
    std::vector<Task> cleanups_;
    EventHandler event_handler_;
    ErrorHandler error_handler_;
    ErrorHandler rejection_handler_;
    std::vector<Task> rejection_checks_;
    std::uint64_t next_completion_ = 1;
    struct NativeCompletion {
        EventHandler handler;
        Task cancel;
        bool ordered = false;
        bool keep_alive = false;
        /** An ordered completion's event, held until the earlier ones are handled. */
        std::unique_ptr<ExternalEvent> arrived{};
        CompletionLane lane = CompletionLane::Default;
    };
    std::map<std::uint64_t, NativeCompletion> completions_;
    std::array<std::deque<std::uint64_t>, completion_lane_count> ordered_completions_{};
    std::size_t pending_async_completions_ = 0;
};

/** Dispatch a listener snapshot through the realm's callback/error checkpoint. */
template <typename Listeners, typename Event>
void dispatch_platform_event(EventLoop& loop, Listeners& listeners, Event& event) {
    listeners.dispatch_with(
        [&](auto& listener, auto& value) {
            loop.dispatch_callback([callback = listener, &value] { callback(value); });
        },
        event);
}

/** The same, for listeners that take no event. */
template <typename Listeners> void dispatch_platform_event(EventLoop& loop, Listeners& listeners) {
    listeners.dispatch_with(
        [&](auto& listener) { loop.dispatch_callback([callback = listener] { callback(); }); });
}

} // namespace bbl::pal
