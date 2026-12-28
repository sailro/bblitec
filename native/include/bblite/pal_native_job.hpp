#pragma once

#include <bblite/js_promise.hpp>
#include <bblite/pal_event_loop.hpp>
#include <bblite/pal_native_workers.hpp>

#include <exception>
#include <memory>
#include <type_traits>
#include <utility>

namespace bbl::pal {

/**
 * Run `work` on the native workers, then call `done(job)` on the current realm,
 * where `job.get()` returns the output or rethrows the work's error. Jobs a
 * realm starts complete in start order, each in its own task; a realm that
 * closes first withdraws a job no worker has started, or waits for a running
 * one, and never calls `done`. The realm-owned handler owns the job.
 */
template <typename Work, typename Done>
void start_native_job_impl(Work work, Done done, bool ordered,
                           CompletionLane lane = CompletionLane::Default) {
    using Output = std::invoke_result_t<Work&>;
    auto& loop = EventLoop::current();
    auto job = std::make_shared<NativeWork<Output>>();
    auto handler = [job, done = std::move(done)](std::unique_ptr<ExternalEvent>) mutable {
        done(*job);
    };
    const auto id = ordered ? loop.register_ordered_completion(std::move(handler), {}, lane)
                            : loop.register_completion(std::move(handler), {}, true);
    try {
        *job = start_native_work(std::move(work), [inbox = loop.inbox(), id] {
            inbox->post(std::make_unique<CompletionEvent>(id));
        });
    } catch (...) {
        loop.cancel_completion(id);
        throw;
    }
}

template <typename Work, typename Done>
void start_native_job(Work work, Done done, CompletionLane lane = CompletionLane::Default) {
    start_native_job_impl(std::move(work), std::move(done), true, lane);
}

/**
 * Like `start_native_job`, but settles as soon as this job finishes without
 * waiting behind earlier ordered jobs. Keeps the same realm-close withdrawal
 * and pending-work tracking as `start_native_job`.
 */
template <typename Work, typename Done> void start_native_job_unordered(Work work, Done done) {
    start_native_job_impl(std::move(work), std::move(done), false);
}

/** Settles `promise` with `settle(output)`; a throw from the job or from `settle` rejects it. */
template <typename Output, typename T, typename Settle>
auto settle_native_job(js::Promise<T> promise, Settle settle) {
    return [promise = std::move(promise),
            settle = std::move(settle)](NativeWork<Output>& job) mutable {
        try {
            promise.resolve(settle(job.get()));
        } catch (const WorkerTerminated&) {
            throw;
        } catch (...) {
            promise.reject(std::current_exception());
        }
    };
}

/**
 * Run `work` on the native workers, then settle the returned promise with
 * `settle(output)` on the current realm; a throw from either rejects it.
 * `work` takes and returns native data only: no JS values, realm records or
 * callbacks cross to the worker.
 *
 * Jobs a realm starts settle in start order, each in its own task, while the
 * realm keeps servicing its other tasks and timers
 * (`EventLoop::register_ordered_completion`). A realm that closes first
 * withdraws a job no worker has started, or waits for a running one, and
 * discards its settlement.
 */
template <typename T, typename Work, typename Settle>
js::Promise<T> run_native_job(Work work, Settle settle,
                              CompletionLane lane = CompletionLane::Default) {
    using Output = std::invoke_result_t<Work&>;
    static_assert(!std::is_void_v<Output>, "A native job returns the data it settles.");
    js::Promise<T> promise;
    start_native_job(std::move(work), settle_native_job<Output>(promise, std::move(settle)), lane);
    return promise;
}

/**
 * Like `run_native_job`, but settles immediately upon completion without
 * head-of-line blocking behind earlier jobs. Use for independent asset fetches,
 * loads and decodes whose relative completion order is not constrained.
 */
template <typename T, typename Work, typename Settle>
js::Promise<T> run_native_job_unordered(Work work, Settle settle) {
    using Output = std::invoke_result_t<Work&>;
    static_assert(!std::is_void_v<Output>, "A native job returns the data it settles.");
    js::Promise<T> promise;
    start_native_job_unordered(std::move(work),
                               settle_native_job<Output>(promise, std::move(settle)));
    return promise;
}

} // namespace bbl::pal
