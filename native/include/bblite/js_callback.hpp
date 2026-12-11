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

template <typename Environment, typename Invoke>
[[nodiscard]] auto make_closure(Environment environment, Invoke invoke) {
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
        return Closure<Environment, decltype(+invoke)>{
            std::move(environment), &ClosureInvoker<Invoke, decltype(+invoke)>::call};
    } else {
        return Closure<Environment, Invoke>{std::move(environment), std::move(invoke)};
    }
}

template <typename Environment, typename Invoke>
[[nodiscard]] auto make_tagged_closure(const void* tag, Environment environment, Invoke invoke) {
    static_assert(std::is_empty_v<Invoke> || std::is_function_v<std::remove_pointer_t<Invoke>>,
                  "Closure invokers must not hide captures.");
    if constexpr (requires {
                      requires std::is_empty_v<Invoke>;
                      requires std::is_trivially_default_constructible_v<Invoke>;
                      requires std::is_trivially_destructible_v<Invoke>;
                      requires std::is_pointer_v<decltype(+invoke)>;
                      requires std::is_function_v<std::remove_pointer_t<decltype(+invoke)>>;
                  }) {
        return TaggedClosure<Environment, decltype(+invoke)>{
            tag, std::move(environment), &ClosureInvoker<Invoke, decltype(+invoke)>::call};
    } else {
        return TaggedClosure<Environment, Invoke>{tag, std::move(environment), std::move(invoke)};
    }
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
    struct Body {
        gc::Node* allocation = nullptr;
        void gc_bind_node(gc::Node* node) noexcept { allocation = node; }
        [[nodiscard]] gc::Node* gc_bound_node() const noexcept { return allocation; }
        virtual ~Body() = default;
        virtual R call(Args... args) = 0;
        virtual bool present() const = 0;
        virtual void gc_trace(const TraceVisitor&) const = 0;
        [[nodiscard]] virtual const void* closure_tag() const noexcept { return nullptr; }
        [[nodiscard]] virtual void* closure_env() noexcept { return nullptr; }
    };
    template <typename F> struct Callable final : Body {
        explicit Callable(F body) : function(std::move(body)) {}
        F function;
        R call(Args... args) override {
            if constexpr (std::is_pointer_v<F>) {
                if (!function)
                    throw_not_a_function();
            }
            return function(std::forward<Args>(args)...);
        }
        bool present() const override {
            if constexpr (requires { function.operator bool(); })
                return function.operator bool();
            else if constexpr (std::is_pointer_v<F>)
                return function != nullptr;
            else
                return true;
        }
        void gc_trace(const TraceVisitor& visitor) const override { visitor(function); }
        [[nodiscard]] const void* closure_tag() const noexcept override {
            if constexpr (requires { function.tag; })
                return function.tag;
            else
                return nullptr;
        }
        [[nodiscard]] void* closure_env() noexcept override {
            if constexpr (requires { function.environment; })
                return &function.environment;
            else
                return nullptr;
        }
    };

public:
    class Invocation {
    public:
        explicit Invocation(const Callback& callback)
            : body_(callback.body_), recursive_owner_(callback.recursive_owner_) {}
        R operator()(Args... args) const {
            if (!body_)
                throw_not_a_function();
            return body_->call(std::forward<Args>(args)...);
        }
        explicit operator bool() const { return body_ && body_->present(); }
        void gc_trace(const TraceVisitor& visitor) const {
            visitor(body_);
            visitor(recursive_owner_);
        }

    private:
        std::shared_ptr<Body> body_;
        std::shared_ptr<Callback> recursive_owner_;
    };

    Callback() = default;
    Callback(std::nullptr_t) noexcept {}
    template <typename F>
        requires(!std::is_same_v<std::remove_cvref_t<F>, Callback>)
    Callback(F&& body) : Callback(next_callback_identity(), std::forward<F>(body)) {}
    template <typename F>
    Callback(std::size_t identity, F&& body)
        : identity_(identity),
          body_(make_gc_shared_if<gc_traceable<std::decay_t<F>>, Callable<std::decay_t<F>>>(
              std::forward<F>(body))),
          identity_owner_(body_) {}
    template <typename F>
    Callback(std::size_t identity, F&& body, std::weak_ptr<const void> identity_owner)
        : Callback(identity, std::forward<F>(body)) {
        identity_owner_ = std::move(identity_owner);
    }

    R operator()(Args... args) const { return snapshot()(std::forward<Args>(args)...); }
    /** Retain once before argument evaluation, including recursive cells replaced by the call. */
    [[nodiscard]] Invocation snapshot() const { return Invocation(*this); }
    explicit operator bool() const { return body_ && body_->present(); }
    [[nodiscard]] std::size_t identity() const { return identity_; }
    [[nodiscard]] std::weak_ptr<const void> weak_identity() const { return identity_owner_; }
    template <typename Environment>
    [[nodiscard]] Environment* tagged_environment(const void* tag) const noexcept {
        return body_ && body_->closure_tag() == tag
                   ? static_cast<Environment*>(body_->closure_env())
                   : nullptr;
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(body_);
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
        retained.identity_ = owner->identity_;
        // The cell can be reassigned during invocation. Pin its current body
        // independently while retaining the cell for weak recursive reads.
        retained.body_ = owner->body_;
        retained.identity_owner_ = owner->identity_owner_;
        retained.recursive_owner_ = std::move(owner);
        return retained;
    }
    [[nodiscard]] friend bool operator==(const Callback& left, const Callback& right) {
        return left.identity_ == right.identity_;
    }

private:
    std::size_t identity_ = 0;
    // A dispatch snapshot retains the closure without resetting its local state.
    std::shared_ptr<Body> body_;
    std::weak_ptr<const void> identity_owner_;
    std::shared_ptr<Callback> recursive_owner_;
};

template <typename R, typename... Args>
[[nodiscard]] auto snapshot_callback(const Callback<R(Args...)>& callback) {
    return callback.snapshot();
}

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
