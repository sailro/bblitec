#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_promise.hpp>

namespace bbl::js {

template <typename T> Promise<T> generator_yield_value(T value) {
    return Promise<T>::resolved(std::move(value));
}
template <typename T> Promise<T> generator_yield_value(Promise<T> value) { return value; }
template <typename T, typename U, typename Convert>
Promise<T> generator_yield_value(PromiseAdoption<U, Convert> value) {
    Promise<T> result;
    result.adopt(value.source, std::move(value.convert));
    return result;
}

template <typename T> struct AsyncGeneratorPromise;
template <typename T> struct AsyncGeneratorFrame;

/** One asynchronous iterator identity, with ordered next/return requests. */
template <typename T> class AsyncIterator {
public:
    using promise_type = AsyncGeneratorPromise<T>;
    using Result = typename Iterator<T>::Result;
    AsyncIterator() = default;
    explicit AsyncIterator(std::shared_ptr<AsyncGeneratorFrame<T>> state)
        : state_(std::move(state)) {}
    Promise<Result> next() const { return state_->request(false); }
    Promise<Result> return_() const { return state_->request(true); }
    friend bool operator==(const AsyncIterator&, const AsyncIterator&) = default;
    const void* get() const noexcept { return state_.get(); }
    void gc_trace(const TraceVisitor& visitor) const { visitor(state_); }

private:
    std::shared_ptr<AsyncGeneratorFrame<T>> state_;
};

template <typename T> struct AsyncGeneratorPromise : GeneratorPromiseBase {
    std::weak_ptr<AsyncGeneratorFrame<T>> frame;
    pal::EventLoop* loop = &pal::EventLoop::current();
    pal::EventLoop::ContinuationId continuation = 0;
    AsyncIterator<T> get_return_object();
    std::suspend_always final_suspend() noexcept {
        if (auto owner = frame.lock())
            owner->finish(error);
        return {};
    }
    Yield yield_value(T value) {
        frame.lock()->yield(std::move(value));
        return suspend_yield();
    }
    ~AsyncGeneratorPromise() {
        if (auto owner = frame.lock()) {
            owner->handle = {};
            owner->keepAlive.reset();
        }
        if (continuation)
            loop->release_continuation(continuation);
    }
};

template <typename T> struct AsyncGeneratorFrame {
    using Result = typename AsyncIterator<T>::Result;
    struct Request {
        Promise<Result> result;
        bool close;
        void gc_trace(const TraceVisitor& visitor) const { visitor(result); }
    };
    std::coroutine_handle<AsyncGeneratorPromise<T>> handle;
    std::weak_ptr<AsyncGeneratorFrame> self;
    std::shared_ptr<AsyncGeneratorFrame> keepAlive;
    std::deque<Request> requests;
    pal::EventLoop* loop = &pal::EventLoop::current();
    detail::CoroutineFrameNode frame_node{};
    bool started = false;
    bool running = false;
    bool complete = false;
    explicit AsyncGeneratorFrame(std::coroutine_handle<AsyncGeneratorPromise<T>> frame)
        : handle(frame) {
        frame_node.owner = this;
        frame_node.dispose = &dispose_node;
        detail::coroutine_frames().link(frame_node);
    }
    ~AsyncGeneratorFrame() {
        detail::CoroutineFrameList::unlink(frame_node);
        if (handle) {
            handle.promise().frame.reset();
            const GeneratorDisposal disposing;
            std::exchange(handle, {}).destroy();
        }
    }
    void dispose_coroutine() noexcept {
        auto pin = std::move(keepAlive);
        complete = true;
        running = false;
        requests.clear();
        if (handle) {
            handle.promise().frame.reset();
            const GeneratorDisposal disposing;
            std::exchange(handle, {}).destroy();
        }
    }
    static void dispose_node(void* owner) noexcept {
        static_cast<AsyncGeneratorFrame*>(owner)->dispose_coroutine();
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(keepAlive);
        visitor(requests);
    }
    Promise<Result> request(bool close) {
        loop->checkpoint();
        Promise<Result> result;
        if (complete) {
            result.resolve(Result{true, {}});
            return result;
        }
        requests.push_back({result, close});
        if (requests.size() == 1 && !running)
            pump();
        return result;
    }
    void pump() {
        if (running || requests.empty() || complete)
            return;
        auto pin = self.lock();
        if (!pin)
            return;
        keepAlive = pin;
        if (!started && requests.front().close) {
            complete = true;
            if (handle) {
                handle.promise().frame.reset();
                std::exchange(handle, {}).destroy();
            }
            finish({});
            return;
        }
        started = true;
        running = true;
        handle.promise().closing = requests.front().close;
        loop->resume_continuation(handle.promise().continuation);
    }
    void settled() {
        if (loop->aborting()) {
            auto pin = std::move(keepAlive);
            if (complete && handle) {
                handle.promise().frame.reset();
                const GeneratorDisposal disposing;
                std::exchange(handle, {}).destroy();
            }
            return;
        }
        auto owner = self.lock();
        if (!owner) {
            auto pin = std::move(keepAlive);
            return;
        }
        // Release the activation only after co_yield/final_suspend has returned.
        loop->queue_microtask([owner = std::move(owner)] {
            if (owner->complete && owner->handle) {
                owner->handle.promise().frame.reset();
                std::exchange(owner->handle, {}).destroy();
            }
            if (owner->requests.empty())
                owner->keepAlive.reset();
            else
                owner->pump();
        });
    }
    void yield(T value) {
        running = false;
        const auto result = requests.front().result;
        requests.pop_front();
        result.resolve(Result{false, Nullable<T>(std::move(value))});
        settled();
    }
    void finish(std::exception_ptr error) {
        complete = true;
        running = false;
        if (error && !requests.empty()) {
            requests.front().result.reject(error);
            requests.pop_front();
        }
        while (!requests.empty()) {
            requests.front().result.resolve(Result{true, {}});
            requests.pop_front();
        }
        settled();
    }
};

template <typename T> AsyncIterator<T> AsyncGeneratorPromise<T>::get_return_object() {
    auto handle = std::coroutine_handle<AsyncGeneratorPromise>::from_promise(*this);
    auto owner = make_gc_shared<AsyncGeneratorFrame<T>>(handle);
    owner->self = owner;
    frame = owner;
    continuation = loop->own_continuation(handle);
    return AsyncIterator<T>(std::move(owner));
}

} // namespace bbl::js
