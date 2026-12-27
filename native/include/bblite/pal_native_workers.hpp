#pragma once

#include <bblite/joining_thread.hpp>
#include <bblite/teardown.hpp>
#include <bblite/uncaught_error.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <deque>
#include <exception>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <thread>
#include <type_traits>
#include <utility>
#include <vector>

namespace bbl::pal {

namespace detail {

/** One unit of native work: a worker runs it unless its owner withdrew it first. */
class NativeWorkItem {
public:
    NativeWorkItem() = default;
    NativeWorkItem(const NativeWorkItem&) = delete;
    NativeWorkItem& operator=(const NativeWorkItem&) = delete;
    virtual ~NativeWorkItem() = default;

    /** On a worker: run the work unless its owner withdrew it. The work's own
     * failure is its result; any other escapes the worker and ends the process. */
    void run() {
        auto queued = Phase::queued;
        if (phase_.compare_exchange_strong(queued, Phase::started, std::memory_order_acq_rel))
            execute();
    }
    /** On the owner: true, with the work released, when no worker had started it. */
    bool withdraw() noexcept {
        auto queued = Phase::queued;
        if (!phase_.compare_exchange_strong(queued, Phase::withdrawn, std::memory_order_acq_rel))
            return false;
        release();
        return true;
    }
    /** On the owner, once the result is ready: release the work and its captures. */
    virtual void release() noexcept = 0;

private:
    enum class Phase : unsigned char { queued, started, withdrawn };
    std::atomic<Phase> phase_{Phase::queued};
    virtual void execute() = 0;
};

/** The value native work returned, held until its owner takes it. */
template <typename Output> class NativeWorkValue {
public:
    template <typename Work> void run(Work& work) { value_.emplace(work()); }
    /** The value moved out; what is left of it is destroyed here, on the owner. */
    Output take() {
        Output taken = std::move(*value_);
        value_.reset();
        return taken;
    }

private:
    std::optional<Output> value_;
};

template <> class NativeWorkValue<void> {
public:
    template <typename Work> void run(Work& work) { work(); }
    void take() noexcept {}
};

/**
 * A work item and its result: the worker that ran it publishes the result
 * once, and its owner waits for it and takes it. Withdrawn work has none.
 */
template <typename Output> class NativeWorkState : public NativeWorkItem {
public:
    /** Whether the worker published the result. */
    bool ready() const noexcept { return done_.load(std::memory_order_acquire); }
    /** On the owner: wait until the worker published the result. */
    void wait() {
        if (ready())
            return;
        std::unique_lock lock(mutex_);
        published_.wait(lock, [&] { return ready(); });
    }
    /** On the owner, once ready: the result, or the work's failure rethrown. */
    Output take() {
        if (const auto failure = std::exchange(failure_, {}))
            std::rethrow_exception(failure);
        return value_.take();
    }

protected:
    /** On the worker: run `work`, then publish its result or its failure. */
    template <typename Work> void complete(Work& work) {
        try {
            value_.run(work);
        } catch (...) {
            failure_ = std::current_exception();
        }
        {
            // Under the mutex, so an owner that found it unset is already waiting.
            const std::lock_guard lock(mutex_);
            done_.store(true, std::memory_order_release);
        }
        published_.notify_all();
    }

private:
    std::mutex mutex_;
    std::condition_variable published_;
    std::atomic<bool> done_{false};
    // Written by the worker before `done_`, read by the owner after it.
    std::exception_ptr failure_;
    NativeWorkValue<Output> value_;
};

template <typename Output, typename Work>
class NativeWorkClosure final : public NativeWorkState<Output> {
public:
    NativeWorkClosure(Work work, std::function<void()> finished)
        : work_(std::move(work)), finished_(std::move(finished)) {}
    void release() noexcept override { work_.reset(); }

private:
    std::optional<Work> work_;
    std::function<void()> finished_;

    void execute() override {
        // `run` starts the work only while it is queued, and `release` comes
        // after the result or a withdrawal, so the work is still held here.
        this->complete(*work_);
        if (finished_)
            finished_();
    }
};

/** Whether this thread is one of the native workers (`NativeWorkers`). */
inline thread_local bool on_native_worker = false;

} // namespace detail

/** The physics solver's default thread count (`pal_physics_scheduler.hpp`). */
inline constexpr unsigned default_physics_threads = 8;

/**
 * The process's native worker threads. A thread starts when submitted work
 * finds none idle, up to the hardware threads less the physics solver's
 * default share (at most half of them), so a load overlapping physics does not
 * oversubscribe the machine, and serves work in submission order; a thread
 * idle for a second exits.
 * Native work never waits on other native work: once every thread waited,
 * none would be left to run it (`NativeWork` refuses to). Joined at process
 * exit, when no owner (`NativeWork`) can remain.
 */
class NativeWorkers {
public:
    static NativeWorkers& instance() {
        static NativeWorkers workers;
        return workers;
    }
    NativeWorkers(const NativeWorkers&) = delete;
    NativeWorkers& operator=(const NativeWorkers&) = delete;
    ~NativeWorkers() {
        std::vector<JoiningThread> threads;
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
            threads.swap(threads_);
        }
        wake_.notify_all();
    }

    /** The most threads it runs at once. */
    std::size_t capacity() const noexcept { return limit_.load(std::memory_order_relaxed); }

    /** Approximate number of workers currently idle or still spawnable (less queued work). */
    std::size_t idle_count() const noexcept {
        const std::size_t idle = idle_atomic_.load(std::memory_order_relaxed);
        const std::size_t live = live_threads_atomic_.load(std::memory_order_relaxed);
        const std::size_t limit = limit_.load(std::memory_order_relaxed);
        const std::size_t queued = queued_atomic_.load(std::memory_order_relaxed);
        const std::size_t unspawned = limit > live ? limit - live : 0u;
        const std::size_t available = idle + unspawned;
        return available > queued ? available - queued : 0u;
    }

    /** Reduce worker capacity when the physics solver activates so overlapping loads do not oversubscribe. */
    void reserve_physics_threads(unsigned count) noexcept {
        const unsigned hardware = std::thread::hardware_concurrency();
        const unsigned reserved = std::min(count, hardware / 2);
        const std::size_t updated = std::max(2u, hardware > reserved ? hardware - reserved : 2u);
        std::lock_guard lock(mutex_);
        limit_.store(updated, std::memory_order_relaxed);
    }

    void submit(std::shared_ptr<detail::NativeWorkItem> item) {
        std::vector<JoiningThread> exited;
        {
            std::lock_guard lock(mutex_);
            if (stopping_)
                throw std::logic_error("Native workers are shutting down.");
            exited = take_exited();
            // Every idle thread already has queued work waiting for it.
            if (queue_.size() >= idle_ &&
                threads_.size() < limit_.load(std::memory_order_relaxed)) {
                threads_.emplace_back([this] { serve(); });
                ++live_threads_;
                live_threads_atomic_.store(live_threads_, std::memory_order_relaxed);
            }
            queue_.push_back(std::move(item));
            queued_atomic_.store(queue_.size(), std::memory_order_relaxed);
        }
        wake_.notify_one();
    }

private:
    static constexpr std::chrono::seconds idle_exit{1};

    NativeWorkers() {
        const unsigned hardware = std::thread::hardware_concurrency();
        limit_.store(std::max(2u, hardware > 1u ? hardware - 1u : 2u), std::memory_order_relaxed);
    }

    void serve() {
        detail::on_native_worker = true;
        std::unique_lock lock(mutex_);
        for (;;) {
            ++idle_;
            idle_atomic_.store(idle_, std::memory_order_relaxed);
            const bool woken =
                wake_.wait_for(lock, idle_exit, [&] { return stopping_ || !queue_.empty(); });
            --idle_;
            idle_atomic_.store(idle_, std::memory_order_relaxed);
            if (stopping_) {
                --live_threads_;
                live_threads_atomic_.store(live_threads_, std::memory_order_relaxed);
                return;
            }
            if (!woken) {
                // Joined by the next submission, or at exit.
                --live_threads_;
                live_threads_atomic_.store(live_threads_, std::memory_order_relaxed);
                exited_.push_back(std::this_thread::get_id());
                return;
            }
            auto item = std::move(queue_.front());
            queue_.pop_front();
            queued_atomic_.store(queue_.size(), std::memory_order_relaxed);
            lock.unlock();
            item->run();
            item.reset();
            lock.lock();
        }
    }

    /** Under `mutex_`: the threads that exited idle, to join outside it. */
    std::vector<JoiningThread> take_exited() {
        std::vector<JoiningThread> exited;
        for (const auto id : exited_) {
            const auto found =
                std::find_if(threads_.begin(), threads_.end(),
                             [&](const JoiningThread& thread) { return thread.get_id() == id; });
            exited.push_back(std::move(*found));
            threads_.erase(found);
        }
        exited_.clear();
        return exited;
    }

    std::mutex mutex_;
    std::condition_variable wake_;
    std::deque<std::shared_ptr<detail::NativeWorkItem>> queue_;
    std::vector<JoiningThread> threads_;
    std::vector<std::thread::id> exited_;
    std::size_t idle_ = 0;
    std::size_t live_threads_ = 0;
    bool stopping_ = false;
    std::atomic<std::size_t> idle_atomic_{0};
    std::atomic<std::size_t> live_threads_atomic_{0};
    std::atomic<std::size_t> queued_atomic_{0};
    std::atomic<std::size_t> limit_{2};
};

template <typename Output> class NativeWork;

/**
 * Run `work` on the native workers. `work` takes and returns native data
 * only; `finished`, when given, runs on the worker once the result is ready.
 */
template <typename Work>
NativeWork<std::invoke_result_t<Work&>> start_native_work(Work work,
                                                          std::function<void()> finished = {});

/**
 * Native work's result, owned by the thread that started it. That thread, not
 * a worker, releases the work's captures and takes its result. Destroying the
 * owner withdraws work no worker has started, or waits for running work, so
 * no work outlives its owner. On a native worker, `get` throws `logic_error`
 * and a destruction that would wait ends the process (`run_teardown`). An
 * owner holds no work before it is given some, once moved from and after
 * `get`: `ready` and `get` then throw `logic_error`.
 */
template <typename Output> class NativeWork {
public:
    NativeWork() = default;
    NativeWork(NativeWork&&) noexcept = default;
    NativeWork& operator=(NativeWork&& other) noexcept {
        if (this != &other) {
            finish();
            state_ = std::move(other.state_);
        }
        return *this;
    }
    NativeWork(const NativeWork&) = delete;
    NativeWork& operator=(const NativeWork&) = delete;
    ~NativeWork() { finish(); }

    /** Whether the work has finished; `get` then returns without waiting. */
    bool ready() const { return held().ready(); }
    /** The work's result, or its exception rethrown, once it finishes; never
     * on a native worker. */
    Output get() {
        refuse_on_worker();
        held().wait();
        const auto state = std::exchange(state_, nullptr);
        state->release();
        return state->take();
    }

private:
    template <typename Work>
    friend NativeWork<std::invoke_result_t<Work&>> start_native_work(Work, std::function<void()>);
    explicit NativeWork(std::shared_ptr<detail::NativeWorkState<Output>> state)
        : state_(std::move(state)) {}

    std::shared_ptr<detail::NativeWorkState<Output>> state_;

    static void refuse_on_worker() {
        if (detail::on_native_worker)
            throw std::logic_error("Native work cannot wait on other native work.");
    }
    detail::NativeWorkState<Output>& held() const {
        if (!state_)
            throw std::logic_error("This owner holds no native work.");
        return *state_;
    }
    void finish() noexcept {
        if (!state_)
            return;
        if (state_->withdraw()) {
            state_.reset();
            return;
        }
        run_teardown("NativeWork owner", [] { refuse_on_worker(); });
        try {
            static_cast<void>(get());
        } catch (...) {
            // Discarded work's failure has no observer.
            discard_exception();
        }
    }
};

template <typename Work>
NativeWork<std::invoke_result_t<Work&>> start_native_work(Work work,
                                                          std::function<void()> finished) {
    using Output = std::invoke_result_t<Work&>;
    auto item = std::make_shared<detail::NativeWorkClosure<Output, Work>>(std::move(work),
                                                                          std::move(finished));
    NativeWork<Output> owner(item);
    NativeWorkers::instance().submit(std::move(item));
    return owner;
}

namespace detail {

/**
 * The indices below `count` and the `job` that runs each: every thread draining them claims
 * one index at a time, and the first failure leaves the unclaimed indices unrun.
 */
template <typename Job> struct NativeBatchClaims {
    NativeBatchClaims(Job work, std::size_t total) : job(std::forward<Job>(work)), count(total) {}

    Job job;
    const std::size_t count;
    std::atomic<std::size_t> next{0};
    std::mutex mutex;
    std::exception_ptr failure;

    void drain() noexcept {
        for (;;) {
            const std::size_t index = next.fetch_add(1, std::memory_order_relaxed);
            if (index >= count)
                return;
            try {
                job(index);
            } catch (...) {
                next.store(count, std::memory_order_relaxed);
                const std::lock_guard lock(mutex);
                if (!failure)
                    failure = std::current_exception();
            }
        }
    }
    /** Once every draining thread ended: the first failure, rethrown. */
    void rethrow_failure() {
        if (failure)
            std::rethrow_exception(std::exchange(failure, {}));
    }
};

} // namespace detail

/**
 * Runs `job(index)` for each index below `count`, on this thread and on the native workers
 * free meanwhile, and returns once every claimed index ran. A helper no worker started is
 * withdrawn, not awaited behind the workers' queue. The first failure leaves the unclaimed
 * indices unrun and is rethrown here. A native worker runs the indices itself, in order.
 */
template <typename Job> void run_native_batch(std::size_t count, const Job& job) {
    // This thread takes one share of the indices.
    const std::size_t helper_count =
        count < 2 || detail::on_native_worker
            ? std::size_t{0}
            : std::min(count - 1, NativeWorkers::instance().capacity());
    if (helper_count == 0) {
        for (std::size_t index = 0; index < count; ++index)
            job(index);
        return;
    }
    detail::NativeBatchClaims<const Job&> batch(job, count);
    {
        // Leaving this scope withdraws the helpers no worker started and awaits the others.
        std::vector<NativeWork<void>> helpers;
        helpers.reserve(helper_count);
        for (std::size_t helper = 0; helper < helper_count; ++helper)
            helpers.push_back(start_native_work([&batch] { batch.drain(); }));
        batch.drain();
    }
    batch.rethrow_failure();
}

/**
 * `job(index)` for each index below `count`, claimed in order by `workers` native workers
 * while the thread that started them goes on. `finished`, when given, runs on a worker once
 * the last of them ended. Its owner awaits them, like `NativeWork`: `get` rethrows the first
 * failure, which left the unclaimed indices unrun.
 */
template <typename Job> class NativeBatchWork {
public:
    NativeBatchWork(std::size_t count, std::size_t workers, Job job,
                    std::function<void()> finished = {})
        : claims_(std::make_shared<detail::NativeBatchClaims<Job>>(std::move(job), count)) {
        auto ended = std::make_shared<Ended>(workers, std::move(finished));
        helpers_.reserve(workers);
        for (std::size_t worker = 0; worker < workers; ++worker)
            helpers_.push_back(start_native_work([claims = claims_] { claims->drain(); },
                                                 [ended] { ended->worker_ended(); }));
    }

    /** Whether every worker ended; `get` then returns without waiting. */
    bool ready() const {
        return std::all_of(helpers_.begin(), helpers_.end(),
                           [](const NativeWork<void>& helper) { return helper.ready(); });
    }
    /** Once the workers ended: nothing, or the first failure rethrown; never on a native worker. */
    void get() {
        for (NativeWork<void>& helper : helpers_)
            helper.get();
        claims_->rethrow_failure();
    }
    /**
     * In place of `get`: the indices no worker claimed run here rather than wait behind the
     * workers' queue, then the claimed ones end. A worker that had not started is withdrawn,
     * and `finished` then does not run.
     */
    void finish() {
        claims_->drain();
        helpers_.clear();
        claims_->rethrow_failure();
    }

private:
    // A worker runs it after publishing its result, so it holds none of the job's captures:
    // those stay with the work, which the owner releases.
    struct Ended {
        Ended(std::size_t workers, std::function<void()> done)
            : remaining(workers), finished(std::move(done)) {}
        std::atomic<std::size_t> remaining;
        std::function<void()> finished;

        void worker_ended() {
            if (remaining.fetch_sub(1, std::memory_order_acq_rel) == 1u && finished)
                finished();
        }
    };
    std::shared_ptr<detail::NativeBatchClaims<Job>> claims_;
    std::vector<NativeWork<void>> helpers_;
};

} // namespace bbl::pal
