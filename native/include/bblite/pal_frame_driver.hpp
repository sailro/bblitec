#pragma once

#include <bblite/features/workers.hpp>

#if BBLITE_WORKERS
#include <bblite/js_data.hpp>
#include <bblite/js_promise.hpp>
#include <bblite/pal_animation_frame.hpp>
#include <bblite/pal_offscreen.hpp>
#include <bblite/runtime.hpp>
#include <bblite/teardown.hpp>

#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <utility>

namespace bbl::pal {

class OffscreenContinuation final : public ContinuationContext {
public:
    explicit OffscreenContinuation(std::shared_ptr<OffscreenRun> run) : run_(std::move(run)) {}
    void enter() override { binding_.emplace(*run_); }
    void leave() noexcept override { binding_.reset(); }

private:
    std::shared_ptr<OffscreenRun> run_;
    std::optional<OffscreenRun::Binding> binding_;
};

/** One-shot completion signal bridging a NativeWorkers batch to a parked FrameDriver setup turn. */
struct SetupSignal {
    std::mutex mutex;
    bool done = false;
    std::function<void()> on_done;

    void notify() {
        std::function<void()> callback;
        {
            std::lock_guard lock(mutex);
            done = true;
            callback = std::move(on_done);
        }
        if (callback)
            callback();
    }

    /** Returns true if already done; otherwise arms `wake` for `notify()`. */
    bool arm(std::function<void()> wake) {
        std::lock_guard lock(mutex);
        if (done)
            return true;
        on_done = std::move(wake);
        return false;
    }
};

/** A renderer keeps its existing local GPU state between realm animation tasks. */
class FrameDriver {
    struct State : std::enable_shared_from_this<State> {
        EventLoop* loop = &EventLoop::current();
        EventLoop::ContinuationId continuation = 0;
        js::Promise<js::PromiseVoid> ready;
        js::Promise<bool> finished;
        bool started = false;
        bool first_frame_rendered = false;
        bool waiting_for_setup_wake = false;
        std::uint64_t setup_wake_completion = 0;
        std::uint64_t capture_remaining = 0;
        std::shared_ptr<OffscreenRun> offscreen_run;

        inline static thread_local State* current_setup_state_ = nullptr;

        void resume(std::optional<double> timestamp) {
            if (timestamp)
                offscreen_run->set_animation_frame_timestamp(*timestamp);
            const auto prev =
                std::exchange(current_setup_state_, first_frame_rendered ? nullptr : this);
            struct Reset {
                State*& slot;
                State* previous;
                ~Reset() { slot = previous; }
            } reset{current_setup_state_, prev};
            loop->resume_continuation(continuation);
        }

        void schedule() {
            auto weak = weak_from_this();
            loop->request_animation_frame([weak = std::move(weak)](double timestamp) {
                if (const auto s = weak.lock())
                    s->resume(timestamp);
            });
        }

        void schedule_setup() {
            auto weak = weak_from_this();
            loop->post_after_timers([weak = std::move(weak)] {
                if (const auto s = weak.lock())
                    s->resume(std::nullopt);
            });
        }
    };

public:
    /** Temporarily suppresses `park_setup_on` for fire-and-forget preparation kickoffs. */
    class SuspendSetupPark {
    public:
        SuspendSetupPark() noexcept
            : previous_(std::exchange(State::current_setup_state_, nullptr)) {}
        ~SuspendSetupPark() noexcept { State::current_setup_state_ = previous_; }
        SuspendSetupPark(const SuspendSetupPark&) = delete;
        SuspendSetupPark& operator=(const SuspendSetupPark&) = delete;

    private:
        State* previous_;
    };

    /**
     * During setup, park the active FrameDriver until `signal.notify()` fires from a worker thread
     * (posting a completion wake to the realm's inbox). Returns true if `signal` is already done.
     */
    static bool park_setup_on(SetupSignal& signal) {
        State* state = State::current_setup_state_;
        if (!state || state->first_frame_rendered || state->waiting_for_setup_wake)
            return false;
        auto weak = state->weak_from_this();
        const auto id = state->loop->register_completion(
            [weak](std::unique_ptr<ExternalEvent>) {
                if (const auto s = weak.lock()) {
                    s->setup_wake_completion = 0;
                    s->waiting_for_setup_wake = false;
                    if (!s->first_frame_rendered)
                        s->resume(std::nullopt);
                }
            },
            {}, true);
        auto inbox = state->loop->inbox();
        if (signal.arm([inbox = std::move(inbox), id] {
                inbox->post_priority(std::make_unique<CompletionEvent>(id));
            })) {
            state->loop->cancel_completion(id);
            return true;
        }
        state->setup_wake_completion = id;
        state->waiting_for_setup_wake = true;
        return false;
    }

    js::Promise<js::PromiseVoid> ready() const { return state_->ready; }
    js::Promise<bool> finished() const { return state_->finished; }
    void start() const {
        if (state_->started)
            return;
        state_->started = true;
        state_->schedule();
    }
    struct promise_type {
        std::shared_ptr<State> state = std::make_shared<State>();
        std::shared_ptr<ContinuationContext> context;
        explicit promise_type(Engine& engine) {
            if (!engine.offscreen_run)
                throw std::logic_error("A realm renderer requires a canvas presentation endpoint.");
            const auto& frames = engine.offscreen_run->animation_frames();
            if (!frames)
                throw std::logic_error(
                    "A realm renderer requires its owner Window's animation frame source.");
            frames->subscribe(state->loop->inbox());
            state->offscreen_run = engine.offscreen_run;
            state->capture_remaining = engine.offscreen_run->capture_frame_count();
            context = std::make_shared<OffscreenContinuation>(engine.offscreen_run);
        }
        template <typename... Rest>
        explicit promise_type(Engine& engine, const Rest&...) : promise_type(engine) {}
        FrameDriver get_return_object() {
            state->continuation = state->loop->own_continuation(
                std::coroutine_handle<promise_type>::from_promise(*this), context);
            return FrameDriver(state);
        }
        std::suspend_always initial_suspend() const noexcept { return {}; }
        std::suspend_never final_suspend() const noexcept { return {}; }
        std::suspend_always yield_value(bool rendered) {
            if (rendered) {
                state->first_frame_rendered = true;
                state->ready.resolve(js::PromiseVoid{});
                // The capture clock starts with the first rendered frame.
                state->loop->start_fixed_animation_time();
            }
            // Keep the final GPU frame and suspended renderer alive until the
            // Window has captured every engine and tears down the realm.
            if (rendered && state->capture_remaining) {
                if (state->capture_remaining > 1)
                    --state->capture_remaining;
                else if (state->offscreen_run->last_frame_capture_ready())
                    return {};
            }
            // Pre-first-frame setup yields pump the event loop without waiting for VSync.
            if (!rendered && !state->first_frame_rendered) {
                if (!state->waiting_for_setup_wake)
                    state->schedule_setup();
                return {};
            }
            state->schedule();
            return {};
        }
        // A renderer that ends without a frame releases the capture clock.
        void return_value(bool ran) {
            state->loop->start_fixed_animation_time();
            state->finished.resolve(ran);
        }
        void unhandled_exception() {
            try {
                throw;
            } catch (const WorkerTerminated&) {
            } catch (...) {
                state->loop->start_fixed_animation_time();
                state->ready.reject(std::current_exception());
                state->finished.reject(std::current_exception());
            }
        }
        ~promise_type() {
            if (state->setup_wake_completion)
                run_teardown("FrameDriver setup wake", [this] {
                    state->loop->cancel_completion(state->setup_wake_completion);
                });
            if (state->continuation)
                state->loop->release_continuation(state->continuation);
        }
    };

private:
    explicit FrameDriver(std::shared_ptr<State> state) : state_(std::move(state)) {}
    std::shared_ptr<State> state_;
};

using SceneRun = FrameDriver;
} // namespace bbl::pal

#else
#include <bblite/pal_iteration.hpp>
namespace bbl::pal {
using SceneRun = Iteration<bool>;
}
#endif
