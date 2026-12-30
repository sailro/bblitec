#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_promise.hpp>

namespace bbl::js {

template <typename T> struct AsyncGeneratorPromise;
template <typename T> struct AsyncGeneratorFrame;

/** An async generator's `next()`, `return(value)`, whose value is awaited, or `throw(error)`. */
template <typename T>
using AsyncResumption = std::variant<std::monostate, Promise<T>, std::exception_ptr>;

/** One asynchronous iterator identity, with ordered next/return/throw requests. */
template <typename T> class AsyncIterator {
public:
    using promise_type = AsyncGeneratorPromise<T>;
    using Result = typename Iterator<T>::Result;
    /** Settles a request's promise: by its result, or by the error where there is one. */
    using Settle = Callback<void(const Result&, const std::exception_ptr&)>;
    AsyncIterator() = default;
    explicit AsyncIterator(std::shared_ptr<AsyncGeneratorFrame<T>> state)
        : state_(std::move(state)) {}
    Promise<Result> next() const { return resumed({}); }
    Promise<Result> return_(Promise<T> value = Promise<T>::resolved(T())) const {
        return resumed(AsyncResumption<T>(std::in_place_index<1>, std::move(value)));
    }
    [[nodiscard]] Promise<Result> resumed(AsyncResumption<T> resumption) const {
        Promise<Result> promise;
        request(std::move(resumption),
                make_closure(std::tuple{promise}, [](auto& environment, const Result& result,
                                                     const std::exception_ptr& error) {
                    if (error)
                        std::get<0>(environment).reject(error);
                    else
                        std::get<0>(environment).resolve(result);
                }));
        return promise;
    }
    /** A request whose settlement the caller gives, in the turn the generator settles it. */
    void request(AsyncResumption<T> resumption, Settle settle) const {
        state_->request(std::move(resumption), std::move(settle));
    }
    friend bool operator==(const AsyncIterator&, const AsyncIterator&) = default;
    const void* get() const noexcept { return state_.get(); }
    void gc_trace(const TraceVisitor& visitor) const { visitor(state_); }

private:
    std::shared_ptr<AsyncGeneratorFrame<T>> state_;
};

/** `yield*`'s yield: what resumes it goes to the delegate, not to the body. */
template <typename T> struct Delegated {
    T value;
};

/** Leaves a generator's body by a return completion of `value`, as its delegate's return does. */
template <typename T> struct GeneratorReturn {
    T value;
    bool await_ready() const noexcept { return false; }
    template <typename P> bool await_suspend(std::coroutine_handle<P> body) {
        body.promise().returned = std::move(value);
        return false;
    }
    [[noreturn]] void await_resume() const { throw GeneratorClose{}; }
};

template <typename T> struct AsyncGeneratorPromise : GeneratorPromiseBase<T> {
    std::weak_ptr<AsyncGeneratorFrame<T>> frame;
    pal::EventLoop* loop = &pal::EventLoop::current();
    pal::EventLoop::ContinuationId continuation = 0;
    AsyncIterator<T> get_return_object();
    std::suspend_always final_suspend() noexcept {
        if (auto owner = frame.lock())
            try {
                owner->finish();
            } catch (const pal::WorkerTerminated&) {
                // The realm's shutdown drops the requests with this frame.
            }
        return {};
    }
    struct Suspension {
        AsyncGeneratorPromise* promise;
        bool await_ready() const noexcept { return false; }
        bool await_suspend(std::coroutine_handle<>) const {
            return promise->frame.lock()->suspends();
        }
    };
    struct Yield : Suspension {
        void await_resume() const { this->promise->resume_yield(); }
    };
    struct DelegatedYield : Suspension {
        [[nodiscard]] Resumption<T> await_resume() const {
            return std::exchange(this->promise->resumption, {});
        }
    };
    /** The body awaited `value`, which settles the request that ran it here. */
    Yield yield_value(T value) {
        answer(std::move(value));
        return {{this}};
    }
    DelegatedYield yield_value(Delegated<T> delegated) {
        answer(std::move(delegated.value));
        return {{this}};
    }
    ~AsyncGeneratorPromise() {
        if (auto owner = frame.lock()) {
            owner->handle = {};
            owner->keepAlive.reset();
        }
        if (continuation)
            loop->release_continuation(continuation);
    }

private:
    void answer(T value) {
        frame.lock()->answer({false, Nullable<T>::yielded(std::move(value))}, {});
    }
};

template <typename T> struct AsyncGeneratorFrame {
    using Result = typename AsyncIterator<T>::Result;
    struct Request {
        AsyncResumption<T> resumption;
        typename AsyncIterator<T>::Settle settle;
        void gc_trace(const TraceVisitor& visitor) const {
            if (const auto* returned = std::get_if<1>(&resumption))
                visitor(*returned);
            visitor(settle);
        }
    };
    std::coroutine_handle<AsyncGeneratorPromise<T>> handle;
    std::weak_ptr<AsyncGeneratorFrame> self;
    std::shared_ptr<AsyncGeneratorFrame> keepAlive;
    /** The requests not settled yet; the first is the one that runs the body. */
    std::deque<Request> requests;
    pal::EventLoop* loop = &pal::EventLoop::current();
    detail::CoroutineFrameNode frame_node{};
    bool started = false;
    /** The body runs or awaits, or the value of the first request's `return` is awaited. */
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
        destroy_handle();
    }
    void destroy_handle() noexcept {
        if (!handle)
            return;
        handle.promise().frame.reset();
        const ActivationDrop dropping;
        std::exchange(handle, {}).destroy();
    }
    void dispose_coroutine() noexcept {
        auto pin = std::move(keepAlive);
        complete = true;
        running = false;
        requests.clear();
        destroy_handle();
    }
    static void dispose_node(void* owner) noexcept {
        static_cast<AsyncGeneratorFrame*>(owner)->dispose_coroutine();
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(keepAlive);
        visitor(requests);
        if (handle)
            handle.promise().trace_completion(visitor);
    }
    void request(AsyncResumption<T> resumption, typename AsyncIterator<T>::Settle settle) {
        loop->checkpoint();
        requests.push_back({std::move(resumption), std::move(settle)});
        run_requests();
    }
    /** Runs the requests until the body, or an awaited `return` value, keeps the next waiting. */
    void run_requests() {
        const auto pin = self.lock();
        while (pin && !running && !requests.empty()) {
            auto& resumption = requests.front().resumption;
            if (!started && resumption.index() != 0) {
                started = complete = true;
                destroy_handle();
            }
            if (resumption.index() == 1)
                await_return();
            else if (!complete)
                resume(thrown_by(resumption));
            else if (const auto* thrown = std::get_if<2>(&resumption))
                answer({true, {}}, *thrown);
            else
                answer({true, {}}, {});
        }
    }
    /**
     * At a yield, whose request is settled: whether the body stays suspended.
     * The next request, where there is one, resumes it in the same turn.
     */
    bool suspends() {
        if (requests.empty()) {
            running = false;
            release();
            return true;
        }
        auto& resumption = requests.front().resumption;
        if (resumption.index() == 1) {
            await_return();
            return true;
        }
        handle.promise().resumption = thrown_by(resumption);
        return false;
    }
    /** The body ended: the requests left get no value of it. */
    void finish() {
        complete = true;
        running = false;
        auto& promise = handle.promise();
        answer(promise.ended(), promise.error);
        run_requests();
        release();
    }
    /** Settles the first request. */
    void answer(const Result& result, const std::exception_ptr& error) {
        const auto settle = std::move(requests.front().settle);
        requests.pop_front();
        settle(result, error);
    }

private:
    [[nodiscard]] static Resumption<T> thrown_by(const AsyncResumption<T>& resumption) {
        if (const auto* thrown = std::get_if<2>(&resumption))
            return Resumption<T>(std::in_place_index<2>, *thrown);
        return {};
    }
    void resume(Resumption<T> resumption) {
        keepAlive = self.lock();
        started = true;
        running = true;
        handle.promise().resumption = std::move(resumption);
        loop->resume_continuation(handle.promise().continuation);
    }
    /** The first request's `return` value settles before the body, or its caller, takes it. */
    void await_return() {
        running = true;
        std::get<1>(requests.front().resumption)
            .observe(
                make_closure(std::tuple{self.lock()},
                             [](auto& environment, const T& value) {
                                 std::get<0>(environment)
                                     ->returns(Resumption<T>(std::in_place_index<1>, value));
                             }),
                make_closure(std::tuple{self.lock()}, [](auto& environment,
                                                         std::exception_ptr error) {
                    std::get<0>(environment)->returns(Resumption<T>(std::in_place_index<2>, error));
                }));
    }
    void returns(Resumption<T> settled) {
        if (!complete) {
            resume(std::move(settled));
            return;
        }
        // Its realm dropped the generator and its requests.
        if (requests.empty())
            return;
        running = false;
        if (const auto* thrown = std::get_if<2>(&settled))
            answer({true, {}}, *thrown);
        else
            answer({true, Nullable<T>::yielded(std::move(std::get<1>(settled)))}, {});
        run_requests();
    }
    /**
     * After a yield or the body's end, which both still run the coroutine:
     * a later microtask releases the activation, unless a request runs it.
     * A realm that ends drops the frame itself (`EventLoop::discard`).
     */
    void release() {
        if (loop->aborting())
            return;
        loop->queue_microtask([owner = self.lock()] {
            if (owner->complete)
                owner->destroy_handle();
            if (owner->complete || owner->requests.empty())
                owner->keepAlive.reset();
        });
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
