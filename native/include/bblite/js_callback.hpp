#pragma once

#include <bblite/js_error.hpp>
#include <bblite/js_gc.hpp>
#include <bblite/js_realm_state.hpp>

#include <cstddef>
#include <exception>
#include <functional>
#include <limits>
#include <memory>
#include <tuple>
#include <type_traits>
#include <utility>
#include <variant>

namespace bbl::js {

template <typename Sig> class Callback;

/** One function identity and the concrete signatures reached by generated calls. */
template <typename Table> class GenericCallback {
public:
    GenericCallback() = default;
    GenericCallback(std::size_t identity, Table methods)
        : identity_(identity), methods_(std::move(methods)) {}
    explicit operator bool() const { return static_cast<bool>(methods_); }
    template <typename Member, typename Record>
    [[nodiscard]] Member select(Member Record::* field) const {
        return methods_ ? methods_.get()->*field : Member{};
    }
    [[nodiscard]] std::size_t identity() const { return identity_; }
    [[nodiscard]] std::weak_ptr<const void> weak_identity() const {
        return methods_.weak_identity();
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(methods_); }
    [[nodiscard]] friend bool operator==(const GenericCallback& left,
                                         const GenericCallback& right) {
        return left.identity_ == right.identity_;
    }

private:
    std::size_t identity_ = 0;
    Table methods_;
};

/** A compiler-described closure. The invoker receives the live environment,
 * so tracing observes replaced captures and shared mutable cells as they are. */
template <typename Environment, typename Invoke> struct Closure {
    Environment environment;
    Invoke invoke{};
    template <typename... Args>
    std::invoke_result_t<Invoke&, Environment&, Args...> operator()(Args&&... args) {
        return invoke(environment, std::forward<Args>(args)...);
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(environment); }
};

/** The environment of a generated closure that captures nothing; each closure's own type extends it. */
struct EmptyEnvironment {
    using js_function = void;
    std::uint8_t empty = 0;
};

/** A compiler-described closure tagged with a compile-time dispatch identity. */
template <typename Environment, typename Invoke> struct TaggedClosure {
    const void* tag = nullptr;
    Environment environment;
    Invoke invoke{};
    template <typename... Args>
    std::invoke_result_t<Invoke&, Environment&, Args...> operator()(Args&&... args) {
        return invoke(environment, std::forward<Args>(args)...);
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(environment); }
};

namespace gc {
/** A closure owns traced edges only through its environment. */
template <typename Environment, typename Invoke>
struct Traceable<Closure<Environment, Invoke>> : Traceable<Environment> {};
template <typename Environment, typename Invoke>
struct Traceable<TaggedClosure<Environment, Invoke>> : Traceable<Environment> {};
} // namespace gc

template <typename Invoke, typename Signature> struct ClosureInvoker;

template <typename Invoke, typename R, bool Noexcept, typename... Args>
struct ClosureInvoker<Invoke, R (*)(Args...) noexcept(Noexcept)> {
    static R call(Args... args) noexcept(Noexcept) {
        Invoke invoke;
        return invoke(std::forward<Args>(args)...);
    }
};

namespace detail {
template <typename Invoke> [[nodiscard]] auto closure_invoker(Invoke invoke) {
    static_assert(std::is_empty_v<Invoke> || std::is_function_v<std::remove_pointer_t<Invoke>>,
                  "Closure invokers must not hide captures.");
    if constexpr (requires {
                      requires std::is_empty_v<Invoke>;
                      requires std::is_trivially_default_constructible_v<Invoke>;
                      requires std::is_trivially_destructible_v<Invoke>;
                      requires std::is_pointer_v<decltype(+invoke)>;
                      requires std::is_function_v<std::remove_pointer_t<decltype(+invoke)>>;
                  }) {
        // Keep nested lambda scope names out of callback and GC ownership RTTI.
        // Ordinary dispatch avoids the compiler's large lambda conversion thunks.
        return &ClosureInvoker<Invoke, decltype(+invoke)>::call;
    } else {
        return invoke;
    }
}
} // namespace detail

template <typename Environment, typename Invoke>
[[nodiscard]] auto make_closure(Environment environment, Invoke invoke) {
    auto fn = detail::closure_invoker(std::move(invoke));
    return Closure<Environment, decltype(fn)>{std::move(environment), std::move(fn)};
}

template <typename Environment, typename Invoke>
[[nodiscard]] auto make_tagged_closure(const void* tag, Environment environment, Invoke invoke) {
    auto fn = detail::closure_invoker(std::move(invoke));
    return TaggedClosure<Environment, decltype(fn)>{tag, std::move(environment), std::move(fn)};
}

/** Direct recursive calls share automatic callable storage. */
template <typename... Functions> struct RecursiveGroup {
    std::tuple<Functions...> functions;
    template <std::size_t Index, typename... Args>
    std::invoke_result_t<std::tuple_element_t<Index, std::tuple<Functions...>>&, RecursiveGroup&,
                         Args...>
    call(Args&&... args) {
        return std::get<Index>(functions)(*this, std::forward<Args>(args)...);
    }
};

template <typename... Functions> [[nodiscard]] auto make_recursive_group(Functions... functions) {
    return RecursiveGroup<Functions...>{std::tuple<Functions...>{std::move(functions)...}};
}

inline std::size_t next_callback_identity() { return realm_state.callback_identity++; }

/** Calling an absent function value is JavaScript's TypeError. */
[[noreturn]] inline void throw_not_a_function() {
    throw NamedError("TypeError", "Value is not a function");
}

/** A JavaScript function object: copies share identity and mutable captures. */
template <typename R, typename... Args> class Callback<R(Args...)> {
    struct Body : gc::CountedNode {
        std::size_t identity = 0;
        const void* closure_tag_ = nullptr;
        void* closure_env_ = nullptr;
        mutable std::shared_ptr<const void> weak_id;
        std::weak_ptr<const void> identity_override;
        bool has_identity_override = false;
        /** Whether `identity` is another function value's, which this one is the same function as. */
        bool shares_identity = false;

        explicit Body(std::size_t id) noexcept : identity(id) {}
        Body(std::size_t id, std::weak_ptr<const void> override_owner) noexcept
            : identity(id), identity_override(std::move(override_owner)),
              has_identity_override(true) {}
        ~Body() override = default;

        virtual R call(Args... args) = 0;
        virtual bool present() const = 0;

        std::weak_ptr<const void> weak_owner() const noexcept override { return weak_id; }
        const void* identity_address() const noexcept override { return weak_id.get(); }

        [[nodiscard]] std::weak_ptr<const void> weak_identity() const {
            if (has_identity_override)
                return identity_override;
            if (!weak_id)
                weak_id = std::make_shared<int>(0);
            return weak_id;
        }
    };
    template <typename F> struct Callable final : Body {
        Callable(std::size_t id, F body) : Body(id), function(std::move(body)) {
            this->payload_alive = true;
            if constexpr (requires {
                              function.tag;
                              function.environment;
                          }) {
                this->closure_tag_ = function.tag;
                this->closure_env_ = &function.environment;
            }
        }
        Callable(std::size_t id, F body, std::weak_ptr<const void> override_owner)
            : Body(id, std::move(override_owner)), function(std::move(body)) {
            this->payload_alive = true;
            if constexpr (requires {
                              function.tag;
                              function.environment;
                          }) {
                this->closure_tag_ = function.tag;
                this->closure_env_ = &function.environment;
            }
        }
        ~Callable() override {
            this->detach();
            clear();
        }
        union {
            F function;
        };
        R call(Args... args) override {
            if (!this->payload_alive)
                throw std::runtime_error("Cannot call a released callback.");
            if constexpr (std::is_pointer_v<F>) {
                if (!function)
                    throw_not_a_function();
            }
            return function(std::forward<Args>(args)...);
        }
        bool present() const override {
            if (!this->payload_alive)
                return false;
            if constexpr (requires { function.operator bool(); })
                return function.operator bool();
            else if constexpr (std::is_pointer_v<F>)
                return function != nullptr;
            else
                return true;
        }
        void trace(const TraceVisitor& visitor) const override {
            if (this->payload_alive)
                visitor(function);
        }
        void clear() noexcept override {
            if (std::exchange(this->payload_alive, false)) {
                this->closure_tag_ = nullptr;
                this->closure_env_ = nullptr;
                this->weak_id.reset();
                std::destroy_at(std::addressof(function));
            }
        }
        void destroy_self() noexcept override { detail::destroy_recycled_node<Callable>(this); }

        template <typename... CtorArgs> [[nodiscard]] static Body* create(CtorArgs&&... args) {
            return detail::create_recycled_node<Callable, Callable, gc_traceable<F>>(
                std::forward<CtorArgs>(args)...);
        }
    };

public:
    class Invocation {
    public:
        explicit Invocation(const Callback& callback) noexcept
            : body_(callback.body_), recursive_owner_(callback.recursive_owner_) {
            if (body_)
                body_->retain();
        }
        Invocation(const Invocation& other) noexcept
            : body_(other.body_), recursive_owner_(other.recursive_owner_) {
            if (body_)
                body_->retain();
        }
        Invocation(Invocation&& other) noexcept
            : body_(std::exchange(other.body_, nullptr)),
              recursive_owner_(std::move(other.recursive_owner_)) {}
        Invocation& operator=(const Invocation& other) noexcept {
            Body* const replacement = other.body_;
            if (replacement)
                replacement->retain();
            auto replacement_owner = other.recursive_owner_;
            Body* const released = body_;
            body_ = replacement;
            auto released_owner = std::move(recursive_owner_);
            recursive_owner_ = std::move(replacement_owner);
            if (released)
                released->release();
            return *this;
        }
        Invocation& operator=(Invocation&& other) noexcept {
            if (this != &other) {
                Body* const released = body_;
                body_ = std::exchange(other.body_, nullptr);
                auto released_owner = std::move(recursive_owner_);
                recursive_owner_ = std::move(other.recursive_owner_);
                if (released)
                    released->release();
            }
            return *this;
        }
        ~Invocation() noexcept {
            if (body_)
                body_->release();
        }
        R operator()(Args... args) const {
            if (!body_)
                throw_not_a_function();
            return body_->call(std::forward<Args>(args)...);
        }
        explicit operator bool() const { return body_ && body_->present(); }
        void gc_trace(const TraceVisitor& visitor) const {
            visitor.reference(body_);
            if (recursive_owner_) [[unlikely]]
                visitor(recursive_owner_);
        }

    private:
        Body* body_ = nullptr;
        std::shared_ptr<Callback> recursive_owner_;
    };

    Callback() noexcept = default;
    Callback(std::nullptr_t) noexcept {}
    Callback(const Callback& other) noexcept : body_(other.body_) {
        if (body_)
            body_->retain();
        if (other.recursive_owner_) [[unlikely]]
            recursive_owner_ = other.recursive_owner_;
    }
    Callback(Callback&& other) noexcept : body_(std::exchange(other.body_, nullptr)) {
        if (other.recursive_owner_) [[unlikely]]
            recursive_owner_ = std::move(other.recursive_owner_);
    }
    Callback& operator=(const Callback& other) noexcept {
        Body* const replacement = other.body_;
        if (replacement)
            replacement->retain();
        std::shared_ptr<Callback> replacement_owner;
        if (other.recursive_owner_) [[unlikely]]
            replacement_owner = other.recursive_owner_;
        Body* const released = body_;
        body_ = replacement;
        std::shared_ptr<Callback> released_owner;
        if (recursive_owner_ || replacement_owner) [[unlikely]] {
            released_owner = std::move(recursive_owner_);
            recursive_owner_ = std::move(replacement_owner);
        }
        if (released)
            released->release();
        return *this;
    }
    Callback& operator=(Callback&& other) noexcept {
        if (this != &other) {
            Body* const released = body_;
            body_ = std::exchange(other.body_, nullptr);
            std::shared_ptr<Callback> released_owner;
            if (recursive_owner_ || other.recursive_owner_) [[unlikely]] {
                released_owner = std::move(recursive_owner_);
                recursive_owner_ = std::move(other.recursive_owner_);
            }
            if (released)
                released->release();
        }
        return *this;
    }
    ~Callback() noexcept {
        if (body_)
            body_->release();
    }

    template <typename F>
        requires(!std::is_same_v<std::remove_cvref_t<F>, Callback>)
    Callback(F&& body)
        : body_(
              Callable<std::decay_t<F>>::create(next_callback_identity(), std::forward<F>(body))) {}
    template <typename F>
    Callback(std::size_t identity, F&& body)
        : body_(Callable<std::decay_t<F>>::create(identity, std::forward<F>(body))) {
        body_->shares_identity = true;
    }
    template <typename F>
    Callback(std::size_t identity, F&& body, std::weak_ptr<const void> identity_owner)
        : body_(Callable<std::decay_t<F>>::create(identity, std::forward<F>(body),
                                                  std::move(identity_owner))) {}

    R operator()(Args... args) const {
        Body* const b = body_;
        if (!b) [[unlikely]]
            throw_not_a_function();
        detail::CountedNodeGuard guard(b);
        if (recursive_owner_) [[unlikely]] {
            const auto keep_owner = recursive_owner_;
            return b->call(std::forward<Args>(args)...);
        }
        return b->call(std::forward<Args>(args)...);
    }
    /** Retain once before argument evaluation, including recursive cells replaced by the call. */
    [[nodiscard]] Invocation snapshot() const { return Invocation(*this); }
    explicit operator bool() const { return body_ && body_->present(); }
    [[nodiscard]] std::size_t identity() const noexcept { return body_ ? body_->identity : 0; }
    [[nodiscard]] std::weak_ptr<const void> weak_identity() const {
        return body_ ? body_->weak_identity() : std::weak_ptr<const void>{};
    }
    /** Whether other values hold the same function, which only `identity` then tells. */
    [[nodiscard]] bool shares_identity() const noexcept { return body_ && body_->shares_identity; }
    template <typename Environment>
    [[nodiscard]] Environment* tagged_environment(const void* tag) const noexcept {
        return body_ && body_->closure_tag_ == tag ? static_cast<Environment*>(body_->closure_env_)
                                                   : nullptr;
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor.reference(body_);
        if (recursive_owner_) [[unlikely]]
            visitor(recursive_owner_);
    }
    // Erasing identity still shares mutable captures and retains any recursive
    // owner. Copying the pointed-to function would lose the aliasing owner.
    [[nodiscard]] std::function<R(Args...)> body() const {
        return *this ? std::function<R(Args...)>(*this) : std::function<R(Args...)>{};
    }
    [[nodiscard]] static Callback retain(std::shared_ptr<Callback> owner) {
        if (!owner)
            throw std::bad_function_call();
        Callback retained;
        // The cell can be reassigned during invocation. Pin its current body
        // independently while retaining the cell for weak recursive reads.
        retained.body_ = owner->body_;
        if (retained.body_)
            retained.body_->retain();
        retained.recursive_owner_ = std::move(owner);
        return retained;
    }
    [[nodiscard]] friend bool operator==(const Callback& left, const Callback& right) noexcept {
        return left.identity() == right.identity();
    }

private:
    Body* body_ = nullptr;
    std::shared_ptr<Callback> recursive_owner_;
};

template <typename R, typename... Args>
[[nodiscard]] auto snapshot_callback(const Callback<R(Args...)>& callback) {
    return callback.snapshot();
}

/** Type-erased GC-traced environment box for `FunctionRef<R(Args...)>`. */
struct FunctionEnvBase : gc::CountedNode {
    ~FunctionEnvBase() override = default;
    [[nodiscard]] virtual void* raw() noexcept = 0;
};

template <typename Env> struct FunctionEnv final : FunctionEnvBase {
    explicit FunctionEnv(Env value) : env(std::move(value)) { this->payload_alive = true; }
    ~FunctionEnv() override {
        this->detach();
        clear();
    }
    union {
        Env env;
    };
    void trace(const TraceVisitor& visitor) const override {
        if (this->payload_alive)
            visitor(env);
    }
    void clear() noexcept override {
        if (std::exchange(this->payload_alive, false))
            std::destroy_at(std::addressof(env));
    }
    [[nodiscard]] void* raw() noexcept override { return &env; }
    void destroy_self() noexcept override { detail::destroy_recycled_node<FunctionEnv>(this); }
    [[nodiscard]] static FunctionEnvBase* create(Env&& value) {
        return detail::create_recycled_node<FunctionEnv, FunctionEnv, gc_traceable<Env>>(
            std::move(value));
    }
};

template <typename Sig, typename Kind = void> class FunctionRef;

/**
 * Typed callable for places holding several closures sharing one C++ signature:
 * direct function-pointer invocation (no virtual call, no Value/Array boxing),
 * GC-traced environment when capturing, zero heap allocation when stateless,
 * and JS-accurate reference identity. `Kind` names the signature a program
 * gives them, whose dynamic form it defines (`boxed_function`).
 */
template <typename R, typename... Args, typename Kind> class FunctionRef<R(Args...), Kind> {
public:
    using Trampoline = R (*)(void*, Args...);

    FunctionRef() noexcept = default;
    FunctionRef(std::nullptr_t) noexcept {}
    FunctionRef(const FunctionRef& other) noexcept
        : env_(other.env_), raw_env_(other.raw_env_), trampoline_(other.trampoline_),
          identity_(other.identity_) {
        if (env_)
            env_->retain();
    }
    FunctionRef& operator=(const FunctionRef& other) noexcept {
        FunctionEnvBase* const replacement = other.env_;
        if (replacement)
            replacement->retain();
        FunctionEnvBase* const released = env_;
        env_ = replacement;
        raw_env_ = other.raw_env_;
        trampoline_ = other.trampoline_;
        identity_ = other.identity_;
        if (released)
            released->release();
        return *this;
    }
    FunctionRef(FunctionRef&& other) noexcept
        : env_(std::exchange(other.env_, nullptr)),
          raw_env_(std::exchange(other.raw_env_, nullptr)),
          trampoline_(std::exchange(other.trampoline_, nullptr)),
          identity_(std::exchange(other.identity_, 0)) {}
    FunctionRef& operator=(FunctionRef&& other) noexcept {
        if (this != &other) {
            FunctionEnvBase* const released = env_;
            env_ = std::exchange(other.env_, nullptr);
            raw_env_ = std::exchange(other.raw_env_, nullptr);
            trampoline_ = std::exchange(other.trampoline_, nullptr);
            identity_ = std::exchange(other.identity_, 0);
            if (released)
                released->release();
        }
        return *this;
    }
    ~FunctionRef() noexcept {
        if (env_)
            env_->release();
    }

    [[nodiscard]] static FunctionRef stateless(Trampoline call) noexcept {
        FunctionRef out;
        out.trampoline_ = call;
        out.identity_ = next_callback_identity();
        return out;
    }

    template <typename Env> [[nodiscard]] static FunctionRef make(Env env, Trampoline call) {
        FunctionRef out;
        out.env_ = FunctionEnv<std::decay_t<Env>>::create(std::move(env));
        out.raw_env_ = out.env_->raw();
        out.trampoline_ = call;
        out.identity_ = next_callback_identity();
        return out;
    }

    /** One calling `call`, which outlives it and every copy: it keeps nothing alive. */
    template <typename Call> [[nodiscard]] static FunctionRef borrowed(const Call& call) noexcept {
        FunctionRef out;
        out.raw_env_ = const_cast<Call*>(std::addressof(call));
        out.trampoline_ = +[](void* env, Args... args) -> R {
            return (*static_cast<const Call*>(env))(std::forward<Args>(args)...);
        };
        return out;
    }

    R operator()(Args... args) const {
        if (!trampoline_)
            throw_not_a_function();
        // Retain the environment across the call so self-reassigning holders cannot free it mid-call.
        FunctionEnvBase* const keep = env_;
        if (keep && !keep->payload_alive)
            throw std::runtime_error("Cannot call a released callback.");
        detail::CountedNodeGuard guard(keep);
        const Trampoline call = trampoline_;
        void* const env = raw_env_;
        return call(env, std::forward<Args>(args)...);
    }

    explicit operator bool() const noexcept { return trampoline_ != nullptr; }
    [[nodiscard]] std::size_t identity() const noexcept { return identity_; }
    void gc_trace(const TraceVisitor& visitor) const { visitor.reference(env_); }
    [[nodiscard]] friend bool operator==(const FunctionRef& left,
                                         const FunctionRef& right) noexcept {
        return left.identity_ == right.identity_;
    }

private:
    FunctionEnvBase* env_ = nullptr;
    void* raw_env_ = nullptr;
    Trampoline trampoline_ = nullptr;
    std::size_t identity_ = 0;
};

/** A function made for one call that keeps no copy of it: on the stack, its captures read where they are. */
template <typename Function, typename Call> struct BorrowedFunction {
    Call call;
    operator Function() const& noexcept { return Function::borrowed(call); }
};
template <typename Function, typename Call>
[[nodiscard]] BorrowedFunction<Function, Call> borrow_function(Call call) {
    return {std::move(call)};
}

namespace gc {
template <typename Sig, typename Kind> struct Traceable<FunctionRef<Sig, Kind>> : std::true_type {};
} // namespace gc

/** Native stored functions already own their lexical receiver. A bound function has fresh
 * identity; the caller evaluates thisArg at the bind site, and the target never reads it, so
 * it is not kept (no collection is observable: WeakRef targets are retained strongly). */
template <typename R, typename... Args, typename Receiver>
[[nodiscard]] Callback<R(Args...)> bind_callback(Callback<R(Args...)> target, const Receiver&) {
    return make_closure(std::tuple{std::move(target)}, [](auto& captures, Args... args) -> R {
        return std::get<0>(captures)(std::forward<Args>(args)...);
    });
}
template <typename R, typename... Args, typename Receiver>
[[nodiscard]] Callback<R(Args...)> bind_callback(std::function<R(Args...)> target,
                                                 const Receiver& receiver) {
    return bind_callback(Callback<R(Args...)>(std::move(target)), receiver);
}

/** A bound function with leading arguments: fresh identity, the target and the bound
 * arguments as they were when `bind` ran, then the call's own arguments; thisArg as above. */
template <typename Target, typename Function, typename Receiver, typename... Bound>
[[nodiscard]] Target bind_callback_arguments(Function target, const Receiver&, Bound... bound) {
    return make_closure(
        std::tuple{std::move(target), std::move(bound)...},
        [](auto& captures, auto&&... arguments) {
            return std::apply(
                [&](auto& function, auto&... leading) {
                    return function(leading..., std::forward<decltype(arguments)>(arguments)...);
                },
                captures);
        });
}

/** A bound function whose arguments reach the target's rest parameter: the fixed bound
 * arguments, then a fresh rest array of the bound elements and the call's own; thisArg as above. */
template <typename Target, typename Function, typename Receiver, typename Rest, typename... Bound>
[[nodiscard]] Target bind_callback_rest(Function target, const Receiver&, Rest leading,
                                        Bound... bound) {
    return make_closure(std::tuple{std::move(target), std::move(leading), std::move(bound)...},
                        [](auto& captures, Rest tail) {
                            return std::apply(
                                [&](auto& function, const Rest& elements, auto&... fixed) {
                                    Rest values;
                                    if constexpr (requires { values.reserve(0); })
                                        values.reserve(elements.size() + tail.size());
                                    values.insert(values.end(), elements.begin(), elements.end());
                                    values.insert(values.end(), tail.begin(), tail.end());
                                    return function(fixed..., std::move(values));
                                },
                                captures);
                        });
}

/** The function arm a call reads from a union slot; any other arm is not callable. */
template <std::size_t Index, typename... Members>
[[nodiscard]] const std::variant_alternative_t<Index, std::variant<Members...>>&
function_member(const std::variant<Members...>& slot) {
    if (slot.index() != Index)
        throw_not_a_function();
    return std::get<Index>(slot);
}

template <typename Function> class NativeInvocation {
public:
    explicit NativeInvocation(Function function) : function_(std::move(function)) {}
    template <typename... Args>
    std::invoke_result_t<Function, Args...> operator()(Args&&... args) const {
        if (!function_)
            throw_not_a_function();
        return function_(std::forward<Args>(args)...);
    }
    explicit operator bool() const { return function_ != nullptr; }

private:
    Function function_;
};

template <typename R, bool Noexcept, typename... Args>
[[nodiscard]] auto snapshot_callback(R (*function)(Args...) noexcept(Noexcept)) {
    return NativeInvocation<decltype(function)>{function};
}

/** PAL storage owns its target; copying an erased Callback retains its shared body. */
template <typename R, typename... Args>
[[nodiscard]] auto snapshot_callback(const std::function<R(Args...)>& function) {
    return NativeInvocation<std::function<R(Args...)>>{function};
}

template <typename Function>
    requires(std::is_empty_v<Function> &&
             requires(const Function& function) {
                 requires std::is_pointer_v<decltype(+function)>;
                 requires std::is_function_v<std::remove_pointer_t<decltype(+function)>>;
             })
[[nodiscard]] auto snapshot_callback(const Function& function) {
    return snapshot_callback(+function);
}

// A signature adapter keeps the function's identity and traced environment.
template <typename Target, typename Source, typename Invoke>
[[nodiscard]] Target adapt_callback(Source source, Invoke invoke) {
    if (!source)
        return {};
    const auto identity = source.identity();
    const auto owner = source.weak_identity();
    return Target{identity, make_closure(std::move(source), std::move(invoke)), owner};
}

// A recursive body holds only a weak reference to its own storage. Every
// outward function value retains that storage, including a self reference
// passed to another callback, so the final outward release reclaims it.
template <typename R, typename... Args>
[[nodiscard]] Callback<R(Args...)> retain_callback(std::shared_ptr<Callback<R(Args...)>> owner) {
    return Callback<R(Args...)>::retain(std::move(owner));
}

} // namespace bbl::js
