#pragma once

// The runtime the IR pipeline's emission spells (src/ir/emit-cpp.ts).
// Objects are dynamic first: one managed allocation with one identity and a
// runtime shape (a hidden class: property names to slots, transitions shared
// by the objects that add the same properties in the same order), read and
// written through an inline cache at each access site. A slot holds a
// `Value`; numbers, strings, booleans and BigInts whose representation is
// exact are held unboxed by the generated code and boxed at the boundary.
// Arrays, function objects, thrown errors, strings and cycle collection are
// bbl::js's own.

#include <bblite/byte_hash.hpp>
#include <bblite/dom_event_state.hpp>
#include <bblite/features/has_physics_queries.hpp>
#include <bblite/features/json_to_json.hpp>
#include <bblite/features/web_objects.hpp>
#include <bblite/features/has_node_particles.hpp>
#include <bblite/js_bigint.hpp>
#include <bblite/js_data.hpp>
#include <bblite/js_generator.hpp>
#include <bblite/js_json.hpp>
#include <bblite/js_promise.hpp>
#include <bblite/js_realm_state.hpp>
#include <bblite/js_symbol.hpp>
#include <bblite/shared_tables.hpp>
#include <bblite/uncaught_error.hpp>

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <concepts>
#include <cstdio>
#include <cstring>
#include <exception>
#include <functional>
#include <initializer_list>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <typeinfo>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

namespace bbl::pal {
/** A JavaScript realm's thread (`pal_worker.hpp`, a build with workers): what `request_animation_frame` subscribes. */
class WorkerRealm;
} // namespace bbl::pal

namespace bbl {
struct AssetHandle;
} // namespace bbl

namespace bbl::ir {

using js::Array;
using js::BigInt;
using js::Callback;
using js::Null;
using js::Undefined;

class Value;
class Args;
struct Object;
struct Class;
class Shape;
/** A reference to an object; empty only inside a `Value` being built. */
using ObjectRef = js::Ref<Object>;
/** A function object: called with its receiver (`this`) and its arguments. */
using Function = Callback<Value(Value, Args)>;

/**
 * What emission spelled but this runtime does not represent for the value
 * met at run time. It is no JavaScript exception: a source `catch` never
 * receives it, and it ends the program as an uncaught error.
 */
class Unsupported final : public std::logic_error {
public:
    using std::logic_error::logic_error;
};

/**
 * An array's hole (`[1, , 3]`, a write past the end, `delete xs[i]`): an
 * element slot that holds nothing. A read sees undefined; `in`, the
 * callbacks of `forEach`, `map` and `filter`, and `console.log` see a hole.
 * It never leaves an array.
 */
struct Hole {
    friend bool operator==(Hole, Hole) = default;
};

/**
 * An engine object in a dynamic place (a mesh in an array, a WeakMap's key):
 * its native handle, which is its identity, so values of one handle are one
 * object (`===`, SameValueZero, collection keys). Its properties are the
 * engine's, which emission spells through the engine: a dynamic access of
 * one is `Unsupported` (`dynamic_engine_object`).
 */
namespace detail {
// Non-const storage lives in writable data rather than read-only COMDATs, so
// /OPT:ICF in size builds cannot fold distinct type tags onto one address.
template <typename T> inline char engine_object_tag = 0;
struct NoEngineObjectLease {};
template <typename T>
[[nodiscard]] inline NoEngineObjectLease engine_object_lease(const T&) noexcept {
    return {};
}
template <typename T>
[[nodiscard]] inline std::optional<js::WeakIdentity>
engine_object_weak_identity(const T&) noexcept {
    return std::nullopt;
}
template <typename T> [[nodiscard]] inline auto acquire_engine_object_lease(const T& handle) {
    return engine_object_lease(handle);
}
template <typename T>
[[nodiscard]] inline std::optional<js::WeakIdentity>
resolve_engine_object_weak_identity(const T& handle) {
    return engine_object_weak_identity(handle);
}
// What a native object answers a dynamic access with; none where it is an engine handle, whose
// properties the engine answers (`EngineObjectReads`).
template <typename T>
[[nodiscard]] std::optional<Value> native_member(const T& object, std::string_view key);
template <typename T>
[[nodiscard]] bool set_native_member(const T& object, std::string_view key, const Value& value);
template <typename T> [[nodiscard]] std::optional<Value> native_item(const T& object, double index);
template <typename T>
[[nodiscard]] bool set_native_item(const T& object, double index, const Value& value);
template <typename T>
[[nodiscard]] std::optional<bool> has_native_member(const T& object, std::string_view key);
/** What a native object is to dynamic code: an engine handle, whose members the engine answers, or a program's. */
enum class NativeKind : std::uint8_t { handle, structure, array, typed, dictionary, map, set };
template <typename T> [[nodiscard]] constexpr NativeKind native_kind();
template <typename T> inline constexpr bool is_native_typed = false;
template <typename T> inline constexpr bool is_native_typed<js::TypedArray<T>> = true;
/** What dynamic code changes a native map, set or array by. */
enum class NativeEdit : std::uint8_t { set, add, remove, clear, replace, append };
// A native object as dynamic code makes one, of what it holds now; none for an engine handle.
template <typename T> [[nodiscard]] std::optional<Value> native_plain(const T& object);
// The own keys of a native object, in order, no member read; none for an engine handle.
template <typename T>
[[nodiscard]] std::optional<std::vector<std::string>> native_own_keys(const T& object);
template <typename T>
[[nodiscard]] std::optional<bool> native_has_own(const T& object, std::string_view key);
/** The live iteration of a native map or set, each step's value boxed; none for another object. */
template <typename T>
[[nodiscard]] std::optional<js::Iterator<Value>> native_iterate(const T& object, js::MapPart part);
/** The key a weak collection holds a native object under, as unboxed (`weak_key_identity`); none for one whose lifetime nothing follows. */
template <typename T> [[nodiscard]] std::optional<js::WeakKey> native_weak_key(const T& object);
// Whether the edit changed it; none where it takes no such edit.
template <typename T>
[[nodiscard]] std::optional<bool> native_edit(const T& object, NativeEdit edit, const Value& key,
                                              const Value& value);
// What a native map or set holds for a key, none where nothing; none at all for another object.
template <typename T>
[[nodiscard]] std::optional<std::optional<Value>> native_find(const T& object, const Value& key);
/** The class of a native instance; null for another object. */
template <typename T> [[nodiscard]] const Class* native_class_of(const T& object);
} // namespace detail

class EngineObject {
    /** A bare element handle would name an element the program does not keep. */
    template <typename T> static constexpr bool keeps_object = !std::is_same_v<T, UiElementHandle>;

public:
    template <typename T>
    explicit EngineObject(T handle)
        : held_(js::make_gc_shared_if<js::gc_traceable<T>, Held<T>>(std::move(handle))) {
        static_assert(keeps_object<T>, "An element is boxed as a UiElementRef.");
    }
    /** Its handle, where it is one of a `T`. */
    template <typename T> [[nodiscard]] const T* get_if() const noexcept {
        static_assert(keeps_object<T>, "An element is boxed as a UiElementRef.");
        if (!held_ || held_->type_tag != &detail::engine_object_tag<T>)
            return nullptr;
        return &static_cast<const Held<T>*>(held_.get())->handle;
    }
    /** A native struct's or container's own member (`box`): none where it answers none. */
    [[nodiscard]] std::optional<Value> member(std::string_view key) const;
    [[nodiscard]] bool set_member(std::string_view key, const Value& value) const {
        return held_->set_member(key, value);
    }
    /** Whether it has a member (`in`): none where it does not say. */
    [[nodiscard]] std::optional<bool> has_member(std::string_view key) const {
        return held_->has_member(key);
    }
    /** A native array's element: none where it holds no elements. */
    [[nodiscard]] std::optional<Value> item(double index) const;
    [[nodiscard]] bool set_item(double index, const Value& value) const {
        return held_->set_item(index, value);
    }
    [[nodiscard]] detail::NativeKind kind() const { return held_->kind(); }
    [[nodiscard]] bool is_array() const { return kind() == detail::NativeKind::array; }
    [[nodiscard]] bool is_collection() const {
        return kind() == detail::NativeKind::map || kind() == detail::NativeKind::set;
    }
    /**
     * A native object as dynamic code makes one, of what it holds now (a typed array's shares its
     * elements): none for an engine handle.
     */
    [[nodiscard]] std::optional<Value> plain() const;
    /** Its own keys in JavaScript's order, no member read; none for an engine handle. */
    [[nodiscard]] std::optional<std::vector<std::string>> own_keys() const {
        return held_->own_keys();
    }
    /** Whether it has the own property, which is not read; none for an engine handle. */
    [[nodiscard]] std::optional<bool> has_own(std::string_view key) const {
        return held_->has_own(key);
    }
    /** A native map's or set's live iteration. */
    [[nodiscard]] js::Iterator<Value> iterate(js::MapPart part) const;
    /** Edits a native map, set or array: whether it changed, none where it takes no such edit. */
    [[nodiscard]] std::optional<bool> edit(detail::NativeEdit edit, const Value& key,
                                           const Value& value) const {
        return held_->edit(edit, key, value);
    }
    /** What a native map or set holds for `key`; none at all for another object. */
    [[nodiscard]] std::optional<std::optional<Value>> find(const Value& key) const;
    /** A native typed array as the dynamic one sharing its elements, made once; null for another object. */
    [[nodiscard]] const Value* typed_view() const { return held_->typed_view(); }
    [[nodiscard]] const Class* class_of() const { return held_->class_of(); }
    /** The address naming the object it is, whatever box holds it. */
    [[nodiscard]] const void* address() const { return held_->address(); }
    /** Two boxes of one object hash alike, as they compare (`EngineObjectReads::named`). */
    [[nodiscard]] std::size_t hash() const;
    friend bool operator==(const EngineObject& left, const EngineObject& right);
    // Its copies share one handle: a handle owning traced edges (a scene's
    // state) is one managed node, traced once whatever holds a copy.
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(held_); }
    /** Its key in a weak collection where its lifetime is followed (`native_weak_key`). */
    [[nodiscard]] std::optional<js::WeakKey> lifetime_key() const;
    /** Its key in a weak collection: by its value where nothing follows its lifetime. */
    [[nodiscard]] js::WeakKey weak_key() const;

private:
    struct Base {
        const void* type_tag = nullptr;
        js::gc::Node* allocation = nullptr;
        explicit Base(const void* tag) noexcept : type_tag(tag) {}
        void gc_bind_node(js::gc::Node* node) noexcept { allocation = node; }
        [[nodiscard]] js::gc::Node* gc_bound_node() const noexcept { return allocation; }
        virtual ~Base() = default;
        virtual void gc_trace(const js::TraceVisitor& visitor) const = 0;
        [[nodiscard]] virtual bool equals(const Base& other) const = 0;
        [[nodiscard]] virtual std::size_t hash() const = 0;
        [[nodiscard]] virtual std::optional<js::WeakKey> lifetime_key() const = 0;
        virtual void member(std::string_view key, std::optional<Value>& read) const = 0;
        [[nodiscard]] virtual bool set_member(std::string_view key, const Value& value) const = 0;
        virtual void item(double index, std::optional<Value>& read) const = 0;
        [[nodiscard]] virtual bool set_item(double index, const Value& value) const = 0;
        [[nodiscard]] virtual std::optional<bool> has_member(std::string_view key) const = 0;
        [[nodiscard]] virtual detail::NativeKind kind() const = 0;
        virtual void plain(std::optional<Value>& made) const = 0;
        [[nodiscard]] virtual std::optional<std::vector<std::string>> own_keys() const = 0;
        [[nodiscard]] virtual std::optional<bool> has_own(std::string_view key) const = 0;
        virtual void iterate(js::MapPart part, std::optional<js::Iterator<Value>>& made) const = 0;
        [[nodiscard]] virtual std::optional<bool> edit(detail::NativeEdit edit, const Value& key,
                                                       const Value& value) const = 0;
        virtual void find(const Value& key, std::optional<std::optional<Value>>& found) const = 0;
        [[nodiscard]] virtual const Value* typed_view() const = 0;
        [[nodiscard]] virtual const Class* class_of() const = 0;
        [[nodiscard]] virtual const void* address() const = 0;
    };
    // A handle's identity: its own equality, else its bytes where they are its whole value
    // (a plain id struct).
    template <typename T>
    static constexpr bool identified =
        std::equality_comparable<T> || std::has_unique_object_representations_v<T>;
    template <typename T> struct Held final : Base {
        explicit Held(T value)
            : Base(&detail::engine_object_tag<T>), handle(std::move(value)),
              lease(detail::acquire_engine_object_lease(handle)) {
            if constexpr (!identified<T>)
                throw Unsupported("An engine object whose handle has no identity is held in a "
                                  "dynamic place.");
        }
        T handle;
        BBLITE_NO_UNIQUE_ADDRESS mutable std::conditional_t<
            detail::is_native_typed<T>, std::shared_ptr<Value>, detail::NoEngineObjectLease>
            view{};
        BBLITE_NO_UNIQUE_ADDRESS
        decltype(detail::acquire_engine_object_lease(std::declval<const T&>())) lease{};
        [[nodiscard]] std::optional<js::WeakKey> lifetime_key() const override {
            return detail::native_weak_key(handle);
        }
        [[nodiscard]] bool equals(const Base& other) const override {
            if (other.type_tag != &detail::engine_object_tag<T>)
                return false;
            const auto* same = static_cast<const Held*>(&other);
            if constexpr (std::equality_comparable<T>)
                return same->handle == handle;
            else if constexpr (std::has_unique_object_representations_v<T>)
                return std::memcmp(std::addressof(same->handle), std::addressof(handle),
                                   sizeof(T)) == 0;
            else
                return false;
        }
        [[nodiscard]] std::size_t hash() const override {
            if constexpr (requires { std::hash<T>{}(handle); })
                return std::hash<T>{}(handle);
            // An object hashes the identity its equality compares, not its bytes, which may have
            // padding, nor its type, one bucket for them all.
            else if constexpr (js::is_ref_v<T> || js::detail::is_variant_v<T> ||
                               requires { handle.identity(); })
                return js::ValueHash<T>{}(handle);
            else if constexpr (std::has_unique_object_representations_v<T>)
                return std::hash<std::string_view>{}(std::string_view(
                    reinterpret_cast<const char*>(std::addressof(handle)), sizeof(T)));
            else
                return typeid(T).hash_code();
        }
        void gc_trace(const js::TraceVisitor& visitor) const override {
            visitor(handle);
            if constexpr (detail::is_native_typed<T>)
                visitor(view);
        }
        void member(std::string_view key, std::optional<Value>& read) const override {
            read = detail::native_member(handle, key);
        }
        [[nodiscard]] bool set_member(std::string_view key, const Value& value) const override {
            return detail::set_native_member(handle, key, value);
        }
        void item(double index, std::optional<Value>& read) const override {
            read = detail::native_item(handle, index);
        }
        [[nodiscard]] bool set_item(double index, const Value& value) const override {
            return detail::set_native_item(handle, index, value);
        }
        [[nodiscard]] std::optional<bool> has_member(std::string_view key) const override {
            return detail::has_native_member(handle, key);
        }
        [[nodiscard]] detail::NativeKind kind() const override { return detail::native_kind<T>(); }
        void plain(std::optional<Value>& made) const override {
            made = detail::native_plain(handle);
        }
        [[nodiscard]] std::optional<std::vector<std::string>> own_keys() const override {
            return detail::native_own_keys(handle);
        }
        [[nodiscard]] std::optional<bool> has_own(std::string_view key) const override {
            return detail::native_has_own(handle, key);
        }
        void iterate(js::MapPart part, std::optional<js::Iterator<Value>>& made) const override {
            made = detail::native_iterate(handle, part);
        }
        [[nodiscard]] std::optional<bool> edit(detail::NativeEdit edit, const Value& key,
                                               const Value& value) const override {
            return detail::native_edit(handle, edit, key, value);
        }
        void find(const Value& key, std::optional<std::optional<Value>>& found) const override {
            found = detail::native_find(handle, key);
        }
        [[nodiscard]] const Value* typed_view() const override {
            if constexpr (detail::is_native_typed<T>) {
                if (!view)
                    view = std::make_shared<Value>(*detail::native_plain(handle));
                return view.get();
            } else
                return nullptr;
        }
        [[nodiscard]] const Class* class_of() const override {
            return detail::native_class_of(handle);
        }
        [[nodiscard]] const void* address() const override {
            if constexpr (requires { handle.identity() == static_cast<const void*>(nullptr); })
                return handle.identity();
            else if constexpr (requires { static_cast<const void*>(handle.get()); })
                return handle.get();
            else
                return this;
        }
    };
    std::shared_ptr<const Base> held_;
};

#if BBLITE_WEB_OBJECTS
/**
 * A platform object's native value (a DataView, a TextDecoder, a Blob): the
 * internal slot of the object holding it, type-erased, which the feature
 * header making it reads back (`detail::host_of`). The object is its
 * identity, never this value.
 */
class HostObject {
public:
    template <typename T>
    explicit HostObject(T value) : held_(std::make_shared<Held<T>>(std::move(value))) {}
    /** Its native value, where it is a `T`. */
    template <typename T> [[nodiscard]] T* get_if() const noexcept {
        if (!held_ || held_->type_tag != &detail::engine_object_tag<T>)
            return nullptr;
        return &static_cast<Held<T>*>(held_.get())->value;
    }
    void gc_trace(const js::TraceVisitor& visitor) const { held_->trace(visitor); }

private:
    struct Base {
        const void* type_tag = nullptr;
        explicit Base(const void* tag) noexcept : type_tag(tag) {}
        virtual ~Base() = default;
        virtual void trace(const js::TraceVisitor& visitor) const = 0;
    };
    template <typename T> struct Held final : Base {
        explicit Held(T held) : Base(&detail::engine_object_tag<T>), value(std::move(held)) {}
        T value;
        void trace(const js::TraceVisitor& visitor) const override { visitor(value); }
    };
    std::shared_ptr<Base> held_;
};
#endif

/**
 * The engine's answers to a dynamic read and an `in` test of an engine
 * object, where it gives one (`ir_engine.hpp` installs them); without one,
 * the access is `Unsupported`.
 */
struct EngineObjectReads {
    std::optional<Value> (*get)(const EngineObject& object, std::string_view key) = nullptr;
    std::optional<bool> (*has)(const EngineObject& object, std::string_view key) = nullptr;
    std::optional<std::vector<std::string>> (*keys)(const EngineObject& object) = nullptr;
    bool (*set)(const EngineObject& object, std::string_view key, const Value& value) = nullptr;
    /** The own box of the object another box names: an event target's element. */
    std::optional<EngineObject> (*named)(const EngineObject& object) = nullptr;
    std::optional<bool> (*worker_has)(const EngineObject& object, std::string_view key) = nullptr;
    bool (*worker_set)(const EngineObject& object, std::string_view key,
                       const Value& value) = nullptr;
    /** The document's URL, which an element's URL attributes resolve against. */
    std::string (*document_url)() = nullptr;
};

/** Registers a realm-scoped cleanup callback invoked before GC on `RealmScope` teardown. */
inline void on_realm_exit(void (*cleanup)()) {
    if (js::realm_state.active && cleanup)
        js::realm_state.clear_scratch.push_back(cleanup);
}

[[nodiscard]] inline EngineObjectReads& engine_object_reads() {
    return js::realm_scratch<EngineObjectReads>();
}

namespace detail {
/** What `read` answers for the object's own box, whichever kind of box names it. */
template <typename Read>
[[nodiscard]] decltype(auto) with_own_box(const EngineObject& object, Read&& read) {
    if (const auto named = engine_object_reads().named)
        if (const auto own = named(object))
            return read(*own);
    return read(object);
}
} // namespace detail

[[nodiscard]] inline bool operator==(const EngineObject& left, const EngineObject& right) {
    return left.held_->equals(*right.held_) ||
           detail::with_own_box(left, [&](const EngineObject& own) {
               return detail::with_own_box(right, [&](const EngineObject& other) {
                   return own.held_->equals(*other.held_);
               });
           });
}
inline std::size_t EngineObject::hash() const {
    return detail::with_own_box(*this, [](const EngineObject& own) { return own.held_->hash(); });
}
inline std::optional<js::WeakKey> EngineObject::lifetime_key() const {
    if (auto key = held_->lifetime_key())
        return key;
    return detail::with_own_box(*this,
                                [](const EngineObject& own) { return own.held_->lifetime_key(); });
}
inline js::WeakKey EngineObject::weak_key() const {
    if (auto key = lifetime_key())
        return *std::move(key);
    const auto own = detail::with_own_box(*this, [](const EngineObject& box) { return box.held_; });
    return js::WeakKey::from_value(
        &typeid(EngineObject), own->hash(), own, [](const void* left, const void* right) {
            return static_cast<const Base*>(left)->equals(*static_cast<const Base*>(right));
        });
}

namespace detail {
/** A dynamic access of an engine object, whose properties emission spells through the engine. */
[[noreturn]] inline void dynamic_engine_object(std::string_view access) {
    throw Unsupported("An engine object's " + std::string(access) +
                      " is not represented dynamically: emission spells its properties through "
                      "the engine.");
}
} // namespace detail

/** Who may write an array: anyone, no one once `Object.freeze` froze it, or the operations of the scene it is a list of. */
enum class ArrayWrites : std::uint8_t { open, frozen, scene_meshes, scene_lights };

/** An array's elements, and who may write it. */
struct ArrayElements : js::TwinnedMembers<Value> {
    using js::TwinnedMembers<Value>::TwinnedMembers;
    ArrayWrites writes = ArrayWrites::open;
};
} // namespace bbl::ir

namespace bbl::js {
template <> struct ArrayStorage<ir::Value> {
    using type = ir::ArrayElements;
    [[nodiscard]] static ir::Value empty(Slot slot);
};
} // namespace bbl::js

namespace bbl::ir {
class Value {
public:
    enum class Tag : std::uint8_t {
        Undefined = 0,
        Null = 1,
        Bool = 2,
        Number = 3,
        Hole = 4,
        // All tags <= Hole are trivially copyable and trivially destructible.
        Object = 5,
        Array = 6,
        String = 7,
        Function = 8,
        BigInt = 9,
        EngineObject = 10,
        Symbol = 11,
    };

    Value() noexcept : empty_{}, tag_(Tag::Undefined) {}
    explicit Value(Undefined) noexcept : empty_{}, tag_(Tag::Undefined) {}
    explicit Value(Null) noexcept : empty_{}, tag_(Tag::Null) {}
    explicit Value(bool value) noexcept : bool_(value), tag_(Tag::Bool) {}
    explicit Value(double value) noexcept : number_(value), tag_(Tag::Number) {}
    explicit Value(Hole) noexcept : empty_{}, tag_(Tag::Hole) {}
    explicit Value(std::string value) : string_(std::move(value)), tag_(Tag::String) {}
    explicit Value(const char*) = delete;
    explicit Value(BigInt value) : bigint_(std::move(value)), tag_(Tag::BigInt) {}
    explicit Value(ObjectRef value)
        : object_(present(std::move(value), "An object value without its object.")),
          tag_(Tag::Object) {}
    explicit Value(Array<Value> value) : array_(std::move(value)), tag_(Tag::Array) {}
    explicit Value(EngineObject value) : engine_(std::move(value)), tag_(Tag::EngineObject) {}
    explicit Value(js::Symbol value) : symbol_(std::move(value)), tag_(Tag::Symbol) {}
    explicit Value(Function value)
        : function_(present(std::move(value), "A function value without its function.")),
          tag_(Tag::Function) {}

    // Trivial primitives copy, move, and destroy inline in 1-2 instructions without
    // bloating coroutine/caller CFGs; non-trivial tags dispatch through compact helpers.
    Value(const Value& other) : empty_{}, tag_(other.tag_) {
        if (tag_ == Tag::Number) {
            number_ = other.number_;
        } else if (tag_ == Tag::Bool) {
            bool_ = other.bool_;
        } else if (tag_ > Tag::Hole) {
            copy_non_trivial(other);
        }
    }
    Value(Value&& other) noexcept : empty_{}, tag_(other.tag_) {
        if (tag_ == Tag::Number) {
            number_ = other.number_;
        } else if (tag_ == Tag::Bool) {
            bool_ = other.bool_;
        } else if (tag_ > Tag::Hole) {
            move_non_trivial(std::move(other));
        }
    }
    Value& operator=(const Value& other) {
        if (this != &other) {
            if (tag_ <= Tag::Hole && other.tag_ <= Tag::Hole) {
                tag_ = other.tag_;
                if (tag_ == Tag::Number)
                    number_ = other.number_;
                else if (tag_ == Tag::Bool)
                    bool_ = other.bool_;
            } else {
                assign_copy_slow(other);
            }
        }
        return *this;
    }
    Value& operator=(Value&& other) noexcept {
        if (this != &other) {
            if (tag_ <= Tag::Hole && other.tag_ <= Tag::Hole) {
                tag_ = other.tag_;
                if (tag_ == Tag::Number)
                    number_ = other.number_;
                else if (tag_ == Tag::Bool)
                    bool_ = other.bool_;
            } else {
                assign_move_slow(std::move(other));
            }
        }
        return *this;
    }
    ~Value() noexcept {
        if (tag_ > Tag::Hole)
            destroy_non_trivial();
    }

    [[nodiscard]] Tag tag() const noexcept { return tag_; }

    template <typename T> [[nodiscard]] const T* get_if() const noexcept {
        if constexpr (std::is_same_v<T, Undefined>) {
            static constexpr Undefined u{};
            return tag_ == Tag::Undefined ? &u : nullptr;
        } else if constexpr (std::is_same_v<T, Null>) {
            static constexpr Null n{};
            return tag_ == Tag::Null ? &n : nullptr;
        } else if constexpr (std::is_same_v<T, Hole>) {
            static constexpr Hole h{};
            return tag_ == Tag::Hole ? &h : nullptr;
        } else if constexpr (std::is_same_v<T, bool>) {
            return tag_ == Tag::Bool ? &bool_ : nullptr;
        } else if constexpr (std::is_same_v<T, double>) {
            return tag_ == Tag::Number ? &number_ : nullptr;
        } else if constexpr (std::is_same_v<T, ObjectRef>) {
            return tag_ == Tag::Object ? &object_ : nullptr;
        } else if constexpr (std::is_same_v<T, Array<Value>>) {
            return tag_ == Tag::Array ? &array_ : nullptr;
        } else if constexpr (std::is_same_v<T, std::string>) {
            return tag_ == Tag::String ? &string_ : nullptr;
        } else if constexpr (std::is_same_v<T, Function>) {
            return tag_ == Tag::Function ? &function_ : nullptr;
        } else if constexpr (std::is_same_v<T, BigInt>) {
            return tag_ == Tag::BigInt ? &bigint_ : nullptr;
        } else if constexpr (std::is_same_v<T, EngineObject>) {
            return tag_ == Tag::EngineObject ? &engine_ : nullptr;
        } else if constexpr (std::is_same_v<T, js::Symbol>) {
            return tag_ == Tag::Symbol ? &symbol_ : nullptr;
        } else {
            static_assert(!sizeof(T*), "Unsupported bbl::ir::Value::get_if<T> alternative.");
        }
    }

    template <typename T> [[nodiscard]] bool is() const noexcept {
        if constexpr (std::is_same_v<T, Undefined>)
            return tag_ == Tag::Undefined;
        else if constexpr (std::is_same_v<T, Null>)
            return tag_ == Tag::Null;
        else if constexpr (std::is_same_v<T, Hole>)
            return tag_ == Tag::Hole;
        else if constexpr (std::is_same_v<T, bool>)
            return tag_ == Tag::Bool;
        else if constexpr (std::is_same_v<T, double>)
            return tag_ == Tag::Number;
        else if constexpr (std::is_same_v<T, ObjectRef>)
            return tag_ == Tag::Object;
        else if constexpr (std::is_same_v<T, Array<Value>>)
            return tag_ == Tag::Array;
        else if constexpr (std::is_same_v<T, std::string>)
            return tag_ == Tag::String;
        else if constexpr (std::is_same_v<T, Function>)
            return tag_ == Tag::Function;
        else if constexpr (std::is_same_v<T, BigInt>)
            return tag_ == Tag::BigInt;
        else if constexpr (std::is_same_v<T, EngineObject>)
            return tag_ == Tag::EngineObject;
        else if constexpr (std::is_same_v<T, js::Symbol>)
            return tag_ == Tag::Symbol;
        else
            static_assert(!sizeof(T*), "Unsupported bbl::ir::Value::is<T> alternative.");
    }

    /** Whether replacing it releases nothing: undefined, null, a boolean, a number or a hole. */
    [[nodiscard]] bool owns_nothing() const noexcept { return tag_ <= Tag::Hole; }

    template <typename Visitor> decltype(auto) visit(Visitor&& visitor) const {
        switch (tag_) {
        case Tag::Undefined:
            return std::forward<Visitor>(visitor)(Undefined{});
        case Tag::Null:
            return std::forward<Visitor>(visitor)(Null{});
        case Tag::Bool:
            return std::forward<Visitor>(visitor)(bool_);
        case Tag::Number:
            return std::forward<Visitor>(visitor)(number_);
        case Tag::Hole:
            return std::forward<Visitor>(visitor)(Hole{});
        case Tag::Object:
            return std::forward<Visitor>(visitor)(object_);
        case Tag::Array:
            return std::forward<Visitor>(visitor)(array_);
        case Tag::String:
            return std::forward<Visitor>(visitor)(string_);
        case Tag::Function:
            return std::forward<Visitor>(visitor)(function_);
        case Tag::BigInt:
            return std::forward<Visitor>(visitor)(bigint_);
        case Tag::EngineObject:
            return std::forward<Visitor>(visitor)(engine_);
        case Tag::Symbol:
            return std::forward<Visitor>(visitor)(symbol_);
        }
        std::abort();
    }

    void gc_trace(const js::TraceVisitor& visitor) const {
        switch (tag_) {
        case Tag::Object:
            visitor(object_);
            return;
        case Tag::Array:
            visitor(array_);
            return;
        case Tag::Function:
            visitor(function_);
            return;
        case Tag::EngineObject:
            visitor(engine_);
            return;
        default:
            return;
        }
    }

    /** Strict equality (`===`): NaN equals nothing, objects compare by identity. */
    [[nodiscard]] friend bool operator==(const Value& left, const Value& right) {
        if (left.tag_ != right.tag_)
            return false;
        switch (left.tag_) {
        case Tag::Undefined:
        case Tag::Null:
        case Tag::Hole:
            return true;
        case Tag::Bool:
            return left.bool_ == right.bool_;
        case Tag::Number:
            return left.number_ == right.number_;
        case Tag::Object:
            return left.object_ == right.object_ ||
                   object_identity(left.object_) == object_identity(right.object_);
        case Tag::Array:
            return left.array_ == right.array_;
        case Tag::String:
            return left.string_ == right.string_;
        case Tag::Function:
            return left.function_ == right.function_;
        case Tag::BigInt:
            return left.bigint_ == right.bigint_;
        case Tag::EngineObject:
            return left.engine_ == right.engine_;
        case Tag::Symbol:
            return left.symbol_ == right.symbol_;
        }
        return false;
    }

    /**
     * The address naming the object `reference` is. An ArrayBuffer's is its
     * bytes': native views of them each read `buffer` as an object of their own.
     */
    [[nodiscard]] static const void* object_identity(const ObjectRef& reference);

private:
    /** The payload of a tag that holds none; zeroed so every union byte is defined. */
    struct Empty {
        std::byte zero[sizeof(std::string)]{};
    };

    template <typename T> static T present(T value, const char* message) {
        if (!value)
            throw std::logic_error(message);
        return value;
    }

    BBLITE_NOINLINE void copy_non_trivial(const Value& other) {
        if (other.tag_ == Tag::Object) [[likely]] {
            new (&object_) ObjectRef(other.object_);
            return;
        }
        switch (other.tag_) {
        case Tag::Object:
            new (&object_) ObjectRef(other.object_);
            return;
        case Tag::Array:
            new (&array_) Array<Value>(other.array_);
            return;
        case Tag::String:
            new (&string_) std::string(other.string_);
            return;
        case Tag::Function:
            new (&function_) Function(other.function_);
            return;
        case Tag::BigInt:
            new (&bigint_) BigInt(other.bigint_);
            return;
        case Tag::EngineObject:
            new (&engine_) EngineObject(other.engine_);
            return;
        case Tag::Symbol:
            new (&symbol_) js::Symbol(other.symbol_);
            return;
        default:
            return;
        }
    }

    BBLITE_NOINLINE void move_non_trivial(Value&& other) noexcept {
        if (other.tag_ == Tag::Object) [[likely]] {
            new (&object_) ObjectRef(std::move(other.object_));
            other.object_.~ObjectRef();
            other.tag_ = Tag::Undefined;
            return;
        }
        switch (other.tag_) {
        case Tag::Object:
            new (&object_) ObjectRef(std::move(other.object_));
            other.object_.~ObjectRef();
            other.tag_ = Tag::Undefined;
            return;
        case Tag::Array:
            new (&array_) Array<Value>(std::move(other.array_));
            other.array_.~Array<Value>();
            other.tag_ = Tag::Undefined;
            return;
        case Tag::String:
            new (&string_) std::string(std::move(other.string_));
            other.string_.~basic_string();
            other.tag_ = Tag::Undefined;
            return;
        case Tag::Function:
            new (&function_) Function(std::move(other.function_));
            other.function_.~Function();
            other.tag_ = Tag::Undefined;
            return;
        case Tag::BigInt:
            new (&bigint_) BigInt(std::move(other.bigint_));
            other.bigint_.~BigInt();
            other.tag_ = Tag::Undefined;
            return;
        case Tag::EngineObject:
            new (&engine_) EngineObject(std::move(other.engine_));
            other.engine_.~EngineObject();
            other.tag_ = Tag::Undefined;
            return;
        case Tag::Symbol:
            new (&symbol_) js::Symbol(std::move(other.symbol_));
            other.symbol_.~Symbol();
            other.tag_ = Tag::Undefined;
            return;
        default:
            return;
        }
    }

    BBLITE_NOINLINE void destroy_non_trivial() noexcept {
        if (tag_ == Tag::Object) [[likely]] {
            object_.~ObjectRef();
            return;
        }
        switch (tag_) {
        case Tag::Object:
            object_.~ObjectRef();
            return;
        case Tag::Array:
            array_.~Array<Value>();
            return;
        case Tag::String:
            string_.~basic_string();
            return;
        case Tag::Function:
            function_.~Function();
            return;
        case Tag::BigInt:
            bigint_.~BigInt();
            return;
        case Tag::EngineObject:
            engine_.~EngineObject();
            return;
        case Tag::Symbol:
            symbol_.~Symbol();
            return;
        default:
            return;
        }
    }

    BBLITE_NOINLINE void assign_copy_slow(const Value& other) {
        if (tag_ == Tag::Object && other.tag_ == Tag::Object) [[likely]] {
            object_ = other.object_;
            return;
        }
        if (tag_ <= Tag::Hole && other.tag_ != Tag::String && other.tag_ != Tag::BigInt) {
            tag_ = other.tag_;
            copy_non_trivial(other);
            return;
        }
        // Copy first: `other` may be owned by what this value holds, or copying
        // a string/BigInt may throw on OOM.
        Value copy(other);
        if (tag_ > Tag::Hole)
            destroy_non_trivial();
        tag_ = copy.tag_;
        if (tag_ == Tag::Number) {
            number_ = copy.number_;
        } else if (tag_ == Tag::Bool) {
            bool_ = copy.bool_;
        } else if (tag_ > Tag::Hole) {
            move_non_trivial(std::move(copy));
        }
    }

    BBLITE_NOINLINE void assign_move_slow(Value&& other) noexcept {
        if (tag_ == Tag::Object && other.tag_ == Tag::Object) [[likely]] {
            ObjectRef moved(std::move(other.object_));
            other.object_.~ObjectRef();
            other.tag_ = Tag::Undefined;
            object_ = std::move(moved);
            return;
        }
        if (tag_ <= Tag::Hole) {
            // `operator=(Value&&)` already handled both-trivial, so `other.tag_ > Tag::Hole`.
            tag_ = other.tag_;
            move_non_trivial(std::move(other));
            return;
        }
        Value moved(std::move(other));
        destroy_non_trivial();
        tag_ = moved.tag_;
        if (tag_ == Tag::Number) {
            number_ = moved.number_;
        } else if (tag_ == Tag::Bool) {
            bool_ = moved.bool_;
        } else if (tag_ > Tag::Hole) {
            move_non_trivial(std::move(moved));
        }
    }

    union {
        Empty empty_;
        bool bool_;
        double number_;
        ObjectRef object_;
        Array<Value> array_;
        std::string string_;
        Function function_;
        BigInt bigint_;
        EngineObject engine_;
        js::Symbol symbol_;
    };
    Tag tag_;
};

namespace detail {
/**
 * The ReferenceError of a binding read or written in its temporal dead zone.
 * One function for every `Binding<T>`, out of line: a read is a test and a
 * branch at its site, and no instantiation builds the message.
 */
[[noreturn]] BBLITE_NOINLINE inline void throw_uninitialized_binding(const char* name) {
    throw js::NamedError("ReferenceError",
                         std::string("Cannot access '") + name + "' before initialization");
}
} // namespace detail

/**
 * A `let`, `const` or class binding a closure or a function may read before
 * its declaration runs: reading or writing it then is JavaScript's
 * ReferenceError (its temporal dead zone).
 */
template <typename T> class Binding {
public:
    Binding() noexcept = default;
    explicit Binding(T value) : value_(std::move(value)) {}
    /** The bound value, to read or to write. */
    [[nodiscard]] T& ref(const char* name) {
        if (!value_) [[unlikely]]
            detail::throw_uninitialized_binding(name);
        return *value_;
    }
    /** The declaration's run: the binding's first value. */
    void init(T value) { value_ = std::move(value); }
    void gc_trace(const js::TraceVisitor& visitor) const {
        if (value_)
            visitor(*value_);
    }

private:
    /** Absent until the declaration runs (its temporal dead zone). */
    std::optional<T> value_;
};

// ── shapes, classes, objects ─────────────────────────────────────────

/** Non-owning view of a dynamic call's arguments, valid for the duration of the call. */
class Args {
public:
    constexpr Args() noexcept = default;
    constexpr Args(std::span<const Value> values) noexcept
        : data_(values.data()), size_(values.size()) {}
    constexpr Args(std::initializer_list<Value> values) noexcept
        : data_(values.begin()), size_(values.size()) {}
    template <std::size_t N>
    constexpr Args(const std::array<Value, N>& values) noexcept : data_(values.data()), size_(N) {}
    Args(const std::vector<Value>& values) noexcept : data_(values.data()), size_(values.size()) {}
    Args(const Array<Value>& values) noexcept : data_(values.data()), size_(values.size()) {}

    [[nodiscard]] constexpr std::size_t size() const noexcept { return size_; }
    [[nodiscard]] constexpr bool empty() const noexcept { return size_ == 0; }
    [[nodiscard]] constexpr const Value* data() const noexcept { return data_; }
    [[nodiscard]] constexpr const Value* begin() const noexcept { return data_; }
    [[nodiscard]] constexpr const Value* end() const noexcept { return data_ + size_; }
    [[nodiscard]] constexpr const Value& operator[](std::size_t index) const noexcept {
        return data_[index];
    }
    [[nodiscard]] Array<Value> to_array() const { return Array<Value>(data_, data_ + size_); }

private:
    const Value* data_ = nullptr;
    std::size_t size_ = 0;
};

/** A method of a class, called with the receiver and the arguments as dynamic values. */
using MethodThunk = Value (*)(const Value& self, Args arguments);

struct Method {
    std::string_view name;
    MethodThunk thunk;
};

/** An accessor a class defines: its getter and its setter, either absent (null). */
struct Accessor {
    std::string_view name;
    MethodThunk get;
    MethodThunk set;
};

/** A class's construction from dynamic arguments: its instance, constructed. */
using ConstructThunk = Value (*)(Args arguments);

/**
 * `value` as read now: the copy an evaluation keeps while the storage it
 * was read from (a local a later operand or the call itself can reassign)
 * may change before its last use.
 */
template <class T> [[nodiscard]] T read_now(const T& value) { return value; }

/**
 * A class: its instances' prototype chain, as the methods and accessors
 * each class defines; its construction (none for a class `new` cannot
 * create) and the static members of its value: a method without a thunk
 * is one only its uses by name reach. `unrepresented` names what JavaScript
 * gives its instances and this runtime does not. Its lists are the
 * arrays its braced definition holds, as long-lived as the class: a class
 * is constant-initialized, never built at startup.
 */
class Shape;

struct Class {
    std::string_view name;
    const Class* base;
    std::initializer_list<Method> methods;
    std::initializer_list<Accessor> accessors;
    ConstructThunk construct;
    std::initializer_list<Method> statics;
    std::initializer_list<std::string_view> unrepresented =
        std::initializer_list<std::string_view>();
    /** Cached root shape for `Shape::root(this)`, populated lock-free after first use. */
    mutable std::atomic<const Shape*> root_shape{nullptr};
};

/** The accessor `key` an instance of `cls` runs: its class's or the nearest base's. */
[[nodiscard]] inline const Accessor* find_accessor(const Class* cls, std::string_view key) {
    for (; cls; cls = cls->base)
        for (const auto& accessor : cls->accessors)
            if (accessor.name == key)
                return &accessor;
    return nullptr;
}

/** The static member `key` of a class: its own or the nearest base's. */
[[nodiscard]] inline const Method* find_static(const Class* cls, std::string_view key) {
    for (; cls; cls = cls->base)
        for (const auto& member : cls->statics)
            if (member.name == key)
                return &member;
    return nullptr;
}

/** The library class whose instances have a member `key` that is not represented; null where none. */
[[nodiscard]] inline const Class* find_unrepresented(const Class* cls, std::string_view key) {
    for (; cls; cls = cls->base)
        for (const auto name : cls->unrepresented)
            if (name == key)
                return cls;
    return nullptr;
}

/** The method `key` an instance of `cls` runs: its class's or the nearest base's. */
[[nodiscard]] inline const Method* find_method(const Class* cls, std::string_view key) {
    for (; cls; cls = cls->base)
        for (const auto& method : cls->methods)
            if (method.name == key)
                return &method;
    return nullptr;
}

[[nodiscard]] inline bool derives(const Class* cls, const Class& from) {
    for (; cls; cls = cls->base)
        if (cls == &from)
            return true;
    return false;
}

/**
 * A hidden class: an object's own properties, in the order they were
 * added, each with its slot. Objects of one class that add the same
 * properties in the same order share their shapes; shapes live as long as
 * the program.
 */
class Shape {
public:
    struct Property {
        std::string key;
        bool enumerable;
        /** An own accessor: its slot holds the getter and the setter (`accessor_pair`). */
        bool accessor = false;
        // Only dictionary shapes can depart from the literal defaults.
        bool writable = true;
        bool configurable = true;
        friend bool operator==(const Property&, const Property&) = default;
    };

    Shape(const Shape&) = delete;
    Shape& operator=(const Shape&) = delete;

    /** Maximum property count on a shared shape before dynamic additions switch to dictionary mode. */
    static constexpr std::size_t max_shared_properties = 64;
    /** Maximum outgoing transitions from one shared shape before new keys switch to dictionary mode. */
    static constexpr std::size_t max_transitions = 64;

    /** Total number of shared shapes allocated in the process (excludes per-object dictionaries). */
    [[nodiscard]] static std::size_t shared_shape_count() noexcept {
        return shared_count().load(std::memory_order_relaxed);
    }

    /** The shape every object of `cls` starts with; null is an object literal's. */
    [[nodiscard]] static const Shape& root(const Class* cls) {
        if (!cls) {
            static const Shape* const null_root = &root_locked(nullptr);
            return *null_root;
        }
        if (const Shape* cached = cls->root_shape.load(std::memory_order_acquire))
            return *cached;
        const Shape& created = root_locked(cls);
        cls->root_shape.store(&created, std::memory_order_release);
        return created;
    }

    /** The shape this one transitions to when a property is added (unbounded, for static literals). */
    [[nodiscard]] const Shape& with(std::string_view key, bool enumerable = true,
                                    bool accessor = false) const {
        const Shape& next = *transition(key, enumerable, accessor, /*capped=*/false);
        if (enumerable && !accessor)
            last_with_.store(&next, std::memory_order_release);
        return next;
    }

    /**
     * The shape the last `with` of a data property gave, when `key` is the
     * one it added: objects built alike walk the same shapes, each step one
     * comparison. Null otherwise.
     */
    [[nodiscard]] const Shape* last_with(std::string_view key) const noexcept {
        const Shape* next = last_with_.load(std::memory_order_acquire);
        return next && next->properties_.back().key == key ? next : nullptr;
    }

    /**
     * Transition to a shared shape when within depth and fan-out caps, or reuse
     * an existing transition; returns null when the object should transition to
     * dictionary mode instead of extending the shared shape tree.
     */
    [[nodiscard]] const Shape* try_with(std::string_view key, bool enumerable = true,
                                        bool accessor = false) const {
        return transition(key, enumerable, accessor, /*capped=*/true);
    }

    /**
     * An object's own copy of this shape, once a property is deleted,
     * redefined, or exceeds shared-shape caps: no transition reaches it, and
     * read caches key on its monotonic `version()`.
     */
    [[nodiscard]] std::unique_ptr<Shape> dictionary() const {
        auto own = std::unique_ptr<Shape>(new Shape(class_, properties_, true));
        own->frozen_ = frozen_;
        return own;
    }

    /** Whether the objects of this shape are frozen: none changes, and no write cache holds it. */
    [[nodiscard]] bool frozen() const noexcept { return frozen_; }

    /** The shape `Object.freeze` gives an object of this shared shape: the same slots, frozen. */
    [[nodiscard]] const Shape& frozen_twin() const {
        if (frozen_)
            return *this;
        if (const Shape* twin = frozen_twin_fast_.load(std::memory_order_acquire))
            return *twin;
        std::lock_guard<std::mutex> lock(shape_mutex());
        if (!frozen_twin_) {
            frozen_twin_ = std::unique_ptr<Shape>(new Shape(class_, properties_, false));
            frozen_twin_->frozen_ = true;
            frozen_twin_fast_.store(frozen_twin_.get(), std::memory_order_release);
        }
        return *frozen_twin_;
    }

    /** Freezes a dictionary shape, its one object's own. */
    void freeze_dictionary() {
        if (!dictionary_)
            throw std::logic_error("Only a dictionary shape changes in place.");
        frozen_ = true;
    }

    [[nodiscard]] bool is_dictionary() const noexcept { return dictionary_; }
    /** 0 for immutable shared shapes; a unique non-zero version for dictionary shapes, bumped on mutation. */
    [[nodiscard]] std::uint64_t version() const noexcept { return version_; }
    /** A dictionary shape's own properties, which its object changes in place. */
    [[nodiscard]] std::vector<Property>& dictionary_properties() {
        if (!dictionary_)
            throw std::logic_error("Only a dictionary shape changes in place.");
        version_ = next_dictionary_version();
        return properties_;
    }

    /** Appends a property to a dictionary shape, keeping its key and integer-slot indices up to date. */
    void dictionary_push(Property property) {
        if (!dictionary_)
            throw std::logic_error("Only a dictionary shape changes in place.");
        version_ = next_dictionary_version();
        const auto slot = static_cast<std::uint32_t>(properties_.size());
        properties_.push_back(std::move(property));
        if (!dict_state_)
            dict_state_ = std::make_unique<DictionaryState>();
        if (dict_state_->index) {
            dict_state_->index->emplace(properties_.back().key, slot);
        } else if (properties_.size() >= indexed_from) {
            dict_state_->index = std::make_unique<DictIndex>();
            dict_state_->index->reserve(properties_.size());
            for (std::size_t at = 0; at < properties_.size(); ++at)
                dict_state_->index->emplace(properties_[at].key, static_cast<std::uint32_t>(at));
        }
        if (const auto index = canonical_array_index(properties_.back().key))
            record_integer_slot(dict_state_->integer_slots, *index, slot);
    }

    /** Removes a property slot from a dictionary shape, reindexing shifted slots and bumping version. */
    void dictionary_erase(std::size_t slot) {
        if (!dictionary_)
            throw std::logic_error("Only a dictionary shape changes in place.");
        version_ = next_dictionary_version();
        const auto erased_index = canonical_array_index(properties_[slot].key);
        if (dict_state_ && dict_state_->index)
            dict_state_->index->erase(properties_[slot].key);
        properties_.erase(properties_.begin() + static_cast<std::ptrdiff_t>(slot));
        if (dict_state_) {
            if (dict_state_->index) {
                for (std::size_t at = slot; at < properties_.size(); ++at)
                    (*dict_state_->index)[properties_[at].key] = static_cast<std::uint32_t>(at);
            }
            if (!dict_state_->integer_slots.empty()) {
                if (erased_index && *erased_index < dict_state_->integer_slots.size())
                    dict_state_->integer_slots[*erased_index] = 0;
                const auto threshold = static_cast<std::uint32_t>(slot + 1);
                for (auto& entry : dict_state_->integer_slots)
                    if (entry > threshold)
                        --entry;
            }
        }
    }

    /** The shape of a literal's properties, added in order. */
    [[nodiscard]] static const Shape& literal(std::initializer_list<std::string_view> keys) {
        return literal(std::span<const std::string_view>(keys.begin(), keys.size()));
    }
    [[nodiscard]] static const Shape& literal(std::span<const std::string_view> keys) {
        if (keys.size() == 0)
            return root(nullptr);
        if (keys.size() <= max_shared_properties) {
            const Shape* shape = &root(nullptr);
            std::lock_guard<std::mutex> lock(shape_mutex());
            for (const auto key : keys)
                shape = shape->transition_locked(key, true, false, /*capped=*/false);
            return *shape;
        }
        // Dynamic `try_with` caps at `max_shared_properties`, so a shape with more keys
        // can never be reached by incremental transitions. Build it in one O(K) pass and
        // deduplicate identical large literal key sequences directly.
        const std::uint64_t h = hash_key_sequence(keys);
        std::lock_guard<std::mutex> lock(shape_mutex());
        static std::unordered_map<std::uint64_t, std::vector<std::unique_ptr<Shape>>>
            large_literals;
        auto& bucket = large_literals[h];
        for (const auto& candidate : bucket) {
            const auto& props = candidate->properties_;
            if (props.size() != keys.size())
                continue;
            bool equal = true;
            std::size_t index = 0;
            for (const auto key : keys) {
                if (props[index].key != key) {
                    equal = false;
                    break;
                }
                ++index;
            }
            if (equal)
                return *candidate;
        }
        std::vector<Property> properties;
        properties.reserve(keys.size());
        for (const auto key : keys)
            properties.push_back(Property{std::string(key), true, false});
        auto created = std::unique_ptr<Shape>(new Shape(nullptr, std::move(properties), false));
        const Shape& result = *created;
        bucket.push_back(std::move(created));
        return result;
    }

    [[nodiscard]] std::optional<std::uint32_t> find(std::string_view key) const {
        if (dictionary_) {
            if (dict_state_ && dict_state_->index) {
                const auto found = dict_state_->index->find(key);
                if (found == dict_state_->index->end())
                    return std::nullopt;
                return found->second;
            }
        } else if (properties_.size() >= indexed_from) {
            const SharedKeyIndex* idx = shared_index_fast_.load(std::memory_order_acquire);
            if (!idx)
                idx = ensure_shared_index();
            return idx->find(key);
        }
        for (std::size_t slot = 0; slot < properties_.size(); ++slot)
            if (properties_[slot].key == key)
                return static_cast<std::uint32_t>(slot);
        return std::nullopt;
    }

    /**
     * The slot of the property an array index names (`"7"` for 7), where
     * the shape has one: an object keyed by ids reads it without spelling
     * the key (both shared and dictionary shapes).
     */
    [[nodiscard]] std::optional<std::uint32_t> integer_slot(double index) const {
        const auto* slots = integer_slots_ptr();
        if (!slots || !(index >= 0 && index < static_cast<double>(slots->size())))
            return std::nullopt;
        const auto slot = (*slots)[static_cast<std::size_t>(index)];
        if (slot == 0 || static_cast<double>(static_cast<std::size_t>(index)) != index)
            return std::nullopt;
        return slot - 1;
    }

    /**
     * Whether a shape lacks the array index `index` names: one
     * `integer_slots` covers (an object keyed by ids read at an id it
     * lacks).
     */
    [[nodiscard]] bool lacks_integer(double index) const {
        return index >= 0 && index < static_cast<double>(integer_keys) &&
               index == std::floor(index) && !integer_slot(index);
    }

    [[nodiscard]] const std::vector<Property>& properties() const { return properties_; }
    [[nodiscard]] const Class* owner() const { return class_; }

private:
    static constexpr std::uint32_t empty_slot = std::numeric_limits<std::uint32_t>::max();

    [[nodiscard]] static std::uint64_t hash_key(std::string_view key) noexcept {
        return fnv1a_64(key);
    }

    [[nodiscard]] static std::uint64_t
    hash_key_sequence(std::span<const std::string_view> keys) noexcept {
        std::uint64_t hash = fnv1a_64_basis;
        for (const auto key : keys) {
            hash = fnv1a_64(key, fnv1a_64_step(hash, key.size()));
            hash = fnv1a_64_step(hash, 0xffULL);
        }
        return hash;
    }

    [[nodiscard]] static std::size_t table_capacity(std::size_t count) noexcept {
        std::size_t cap = 16;
        while (cap < count * 2)
            cap <<= 1;
        return cap;
    }

    [[nodiscard]] static std::optional<std::size_t>
    canonical_array_index(std::string_view key) noexcept {
        if (key.empty() || key.size() > 4 || (key.size() > 1 && key[0] == '0'))
            return std::nullopt;
        std::size_t value = 0;
        for (const char ch : key) {
            if (ch < '0' || ch > '9')
                return std::nullopt;
            value = value * 10 + static_cast<std::size_t>(ch - '0');
        }
        return value < integer_keys ? std::optional<std::size_t>(value) : std::nullopt;
    }

    static void record_integer_slot(std::vector<std::uint32_t>& slots, std::size_t index,
                                    std::uint32_t slot) {
        if (slots.size() <= index)
            slots.resize(index + 1, 0);
        slots[index] = slot + 1;
    }

    template <typename EnsureSlots> void populate_integer_slots(EnsureSlots&& ensure_slots) const {
        for (std::size_t slot = 0; slot < properties_.size(); ++slot) {
            if (const auto index = canonical_array_index(properties_[slot].key))
                record_integer_slot(ensure_slots(), *index, static_cast<std::uint32_t>(slot));
        }
    }

    [[nodiscard]] static const Shape& root_locked(const Class* cls) {
        std::lock_guard<std::mutex> lock(shape_mutex());
        static std::map<const Class*, std::unique_ptr<Shape>> roots;
        auto& root = roots[cls];
        if (!root)
            root.reset(new Shape(cls, {}, false));
        return *root;
    }

    [[nodiscard]] static std::uint64_t next_dictionary_version() noexcept {
        static std::atomic<std::uint64_t> counter{1};
        return counter.fetch_add(1, std::memory_order_relaxed);
    }

    [[nodiscard]] const std::vector<std::uint32_t>* integer_slots_ptr() const noexcept {
        if (dictionary_)
            return dict_state_ ? &dict_state_->integer_slots : nullptr;
        return shared_integer_slots_.get();
    }

    struct DictKeyHash {
        using is_transparent = void;
        [[nodiscard]] std::size_t operator()(std::string_view key) const noexcept {
            return static_cast<std::size_t>(hash_key(key));
        }
        [[nodiscard]] std::size_t operator()(const std::string& key) const noexcept {
            return static_cast<std::size_t>(hash_key(key));
        }
    };
    struct DictKeyEqual {
        using is_transparent = void;
        [[nodiscard]] bool operator()(std::string_view left,
                                      std::string_view right) const noexcept {
            return left == right;
        }
    };
    using DictIndex = std::unordered_map<std::string, std::uint32_t, DictKeyHash, DictKeyEqual>;
    struct DictionaryState {
        std::unique_ptr<DictIndex> index;
        std::vector<std::uint32_t> integer_slots;
    };

    struct SlotEntry {
        std::uint64_t hash = 0;
        std::string_view key;
        std::uint32_t slot = empty_slot;
    };
    struct SharedKeyIndex {
        /** Flat open-addressed key index over `properties_`'s immutable strings. */
        std::vector<SlotEntry> index;

        void build_index(const std::vector<Property>& props) {
            index.assign(table_capacity(props.size()), SlotEntry{});
            const std::size_t mask = index.size() - 1;
            for (std::size_t slot = 0; slot < props.size(); ++slot) {
                const std::string_view key = props[slot].key;
                const std::uint64_t h = hash_key(key);
                std::size_t pos = static_cast<std::size_t>(h) & mask;
                while (index[pos].slot != empty_slot)
                    pos = (pos + 1) & mask;
                index[pos] = {h, key, static_cast<std::uint32_t>(slot)};
            }
        }

        [[nodiscard]] std::optional<std::uint32_t> find(std::string_view key) const noexcept {
            const std::uint64_t h = hash_key(key);
            const std::size_t mask = index.size() - 1;
            std::size_t pos = static_cast<std::size_t>(h) & mask;
            while (true) {
                const auto& entry = index[pos];
                if (entry.slot == empty_slot)
                    return std::nullopt;
                if (entry.hash == h && entry.key == key)
                    return entry.slot;
                pos = (pos + 1) & mask;
            }
        }
    };

    [[nodiscard]] BBLITE_NOINLINE const SharedKeyIndex* ensure_shared_index() const {
        std::lock_guard<std::mutex> lock(shape_mutex());
        if (const SharedKeyIndex* existing = shared_index_fast_.load(std::memory_order_relaxed))
            return existing;
        auto built = std::make_unique<SharedKeyIndex>();
        built->build_index(properties_);
        const SharedKeyIndex* raw = built.get();
        shared_index_ = std::move(built);
        shared_index_fast_.store(raw, std::memory_order_release);
        return raw;
    }

    struct TransitionEntry {
        std::uint64_t hash = 0;
        std::string_view key;
        const Shape* shape = nullptr;
        bool enumerable = false;
        bool accessor = false;
    };
    struct TransitionTable {
        std::vector<std::pair<Property, std::unique_ptr<Shape>>> list;
        /** Open-addressed lookup built once fan-out reaches `indexed_from`; keys view target shapes' immutable properties. */
        std::vector<TransitionEntry> index;

        void insert_index_entry(std::string_view key, bool enumerable, bool accessor,
                                const Shape* shape) {
            const std::uint64_t h = hash_key(key);
            const std::size_t mask = index.size() - 1;
            std::size_t pos = static_cast<std::size_t>(h) & mask;
            while (index[pos].shape != nullptr)
                pos = (pos + 1) & mask;
            index[pos] = {h, key, shape, enumerable, accessor};
        }

        void rebuild_index(std::size_t capacity) {
            index.assign(capacity, TransitionEntry{});
            for (const auto& [property, shape] : list)
                insert_index_entry(shape->properties().back().key, property.enumerable,
                                   property.accessor, shape.get());
        }

        [[nodiscard]] const Shape* find(std::string_view key, bool enumerable,
                                        bool accessor) const noexcept {
            if (!index.empty()) {
                const std::uint64_t h = hash_key(key);
                const std::size_t mask = index.size() - 1;
                std::size_t pos = static_cast<std::size_t>(h) & mask;
                while (true) {
                    const auto& entry = index[pos];
                    if (entry.shape == nullptr)
                        return nullptr;
                    if (entry.hash == h && entry.enumerable == enumerable &&
                        entry.accessor == accessor && entry.key == key)
                        return entry.shape;
                    pos = (pos + 1) & mask;
                }
            }
            for (const auto& [property, shape] : list)
                if (property.key == key && property.enumerable == enumerable &&
                    property.accessor == accessor)
                    return shape.get();
            return nullptr;
        }
    };

    [[nodiscard]] const Shape* transition(std::string_view key, bool enumerable, bool accessor,
                                          bool capped) const {
        std::lock_guard<std::mutex> lock(shape_mutex());
        return transition_locked(key, enumerable, accessor, capped);
    }

    /** Caller must hold `shape_mutex()`. */
    [[nodiscard]] const Shape* transition_locked(std::string_view key, bool enumerable,
                                                 bool accessor, bool capped) const {
        if (transitions_) {
            if (const Shape* found = transitions_->find(key, enumerable, accessor))
                return found;
        }
        if (capped && (properties_.size() >= max_shared_properties ||
                       (transitions_ && transitions_->list.size() >= max_transitions)))
            return nullptr;
        if (!transitions_)
            transitions_ = std::make_unique<TransitionTable>();
        const Property added{std::string(key), enumerable, accessor};
        auto properties = properties_;
        properties.push_back(added);
        auto created = std::unique_ptr<Shape>(new Shape(class_, std::move(properties), false));
        const Shape* next = created.get();
        transitions_->list.emplace_back(added, std::move(created));
        if (!transitions_->index.empty()) {
            if (transitions_->list.size() * 2 >= transitions_->index.size())
                transitions_->rebuild_index(transitions_->index.size() * 2);
            else
                transitions_->insert_index_entry(next->properties().back().key, enumerable,
                                                 accessor, next);
        } else if (transitions_->list.size() >= indexed_from) {
            transitions_->rebuild_index(128);
        }
        return next;
    }

    static std::mutex& shape_mutex() {
        static std::mutex mutex;
        return mutex;
    }

    static std::atomic<std::size_t>& shared_count() noexcept {
        static std::atomic<std::size_t> count{0};
        return count;
    }

    /** The property count from which a shape finds a key by an index (an object keyed by ids). */
    static constexpr std::size_t indexed_from = 8;

    /** The array indices below which a shape keeps `integer_slots`. */
    static constexpr std::size_t integer_keys = 1024;

    Shape(const Class* cls, std::vector<Property> properties, bool is_dict)
        : class_(cls), properties_(std::move(properties)),
          version_(is_dict ? next_dictionary_version() : 0), dictionary_(is_dict) {
        if (dictionary_) {
            if (properties_.size() >= indexed_from) {
                dict_state_ = std::make_unique<DictionaryState>();
                dict_state_->index = std::make_unique<DictIndex>();
                dict_state_->index->reserve(properties_.size());
                for (std::size_t slot = 0; slot < properties_.size(); ++slot)
                    dict_state_->index->emplace(properties_[slot].key,
                                                static_cast<std::uint32_t>(slot));
            }
            populate_integer_slots([&]() -> std::vector<std::uint32_t>& {
                if (!dict_state_)
                    dict_state_ = std::make_unique<DictionaryState>();
                return dict_state_->integer_slots;
            });
            return;
        }
        shared_count().fetch_add(1, std::memory_order_relaxed);
        populate_integer_slots([&]() -> std::vector<std::uint32_t>& {
            if (!shared_integer_slots_)
                shared_integer_slots_ = std::make_unique<std::vector<std::uint32_t>>();
            return *shared_integer_slots_;
        });
    }

    const Class* class_;
    std::vector<Property> properties_;
    /** Lazy flat key index for shared shapes built on first `find()` once `properties_.size() >= indexed_from`. */
    mutable std::atomic<const SharedKeyIndex*> shared_index_fast_{nullptr};
    mutable std::unique_ptr<SharedKeyIndex> shared_index_;
    /** Each small array index's slot plus one (`integer_slot`); null when the shared shape has none. */
    std::unique_ptr<std::vector<std::uint32_t>> shared_integer_slots_;
    /** Mutable key/integer lookup in dictionary mode; null for shared shapes and empty dicts. */
    std::unique_ptr<DictionaryState> dict_state_;
    mutable std::unique_ptr<TransitionTable> transitions_;
    mutable std::atomic<const Shape*> last_with_{nullptr};
    mutable std::atomic<const Shape*> frozen_twin_fast_{nullptr};
    mutable std::unique_ptr<Shape> frozen_twin_;
    std::uint64_t version_ = 0;
    bool dictionary_ = false;
    bool frozen_ = false;
};

/** Adds `key` to the own keys a native object keeps, after those it has. */
inline void add_key(const Shape*& keys, std::string_view key) {
    if (const Shape* next = keys->last_with(key))
        keys = next;
    else if (!keys->find(key))
        keys = &keys->with(key);
}

/** Removes `key` from the own keys a native object keeps. */
inline void remove_key(const Shape*& keys, std::string_view key) {
    if (!keys->find(key))
        return;
    const Shape* kept = &Shape::root(nullptr);
    for (const auto& property : keys->properties())
        if (property.key != key)
            kept = &kept->with(property.key);
    keys = kept;
}

/** Adds the keys `added` lists that `excluded` does not, in their order. */
inline void add_keys(const Shape*& keys, const Shape& added,
                     std::initializer_list<std::string_view> excluded = {}) {
    if (keys->properties().empty() && excluded.size() == 0) {
        keys = &added;
        return;
    }
    for (const auto& property : added.properties())
        if (std::find(excluded.begin(), excluded.end(), property.key) == excluded.end())
            add_key(keys, property.key);
}

/**
 * The own keys, in order, of a native object data may give keys its struct
 * has no field for, and their values: a row an older version wrote.
 */
class OwnKeys {
public:
    OwnKeys(const Shape* shape) : shape_(shape) {}
    [[nodiscard]] const Shape* operator->() const { return shape_; }
    [[nodiscard]] const Shape*& shape() { return shape_; }
    [[nodiscard]] const Shape* shape() const { return shape_; }
    /** The value of `key`, one no field holds; null where the object has none. */
    [[nodiscard]] const Value* unnamed(std::string_view key) const { return find(*this, key); }
    /** The values no field holds, each with its key. */
    [[nodiscard]] const std::vector<std::pair<std::string, Value>>& unnamed() const {
        return unnamed_;
    }
    /** Holds `value` as what `key` is, which no field holds. */
    void hold(std::string key, Value value) {
        if (replace(key, value))
            return;
        add_key(shape_, key);
        unnamed_.emplace_back(std::move(key), std::move(value));
    }
    /** Stores `value` as what `key` is, where no field holds it already: whether it did. */
    bool replace(std::string_view key, const Value& value) {
        Value* const held = find(*this, key);
        if (held)
            *held = value;
        return held != nullptr;
    }
    void remove(std::string_view key) {
        remove_key(shape_, key);
        std::erase_if(unnamed_, [&](const auto& entry) { return entry.first == key; });
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(unnamed_); }

private:
    [[nodiscard]] static auto find(auto& keys, std::string_view key)
        -> decltype(&keys.unnamed_.front().second) {
        for (auto& [name, value] : keys.unnamed_)
            if (name == key)
                return &value;
        return nullptr;
    }
    const Shape* shape_;
    std::vector<std::pair<std::string, Value>> unnamed_;
};
inline void add_key(OwnKeys& keys, std::string_view key) { add_key(keys.shape(), key); }
inline void remove_key(OwnKeys& keys, std::string_view key) { keys.remove(key); }

/** The value of `key`, one the struct of an object that keeps `keys` has no field for. */
[[nodiscard]] inline std::optional<Value> unnamed_member(const OwnKeys& keys,
                                                         std::string_view key) {
    const Value* held = keys.unnamed(key);
    return held ? std::optional(*held) : std::nullopt;
}
[[nodiscard]] inline std::optional<Value> unnamed_member(const Shape*, std::string_view) {
    return std::nullopt;
}
/** Stores `key`, one its struct has no field for: whether the object has it. */
[[nodiscard]] inline bool set_unnamed_member(OwnKeys& keys, std::string_view key,
                                             const Value& value) {
    return keys.replace(key, value);
}
[[nodiscard]] inline bool set_unnamed_member(const Shape*, std::string_view, const Value&) {
    return false;
}

[[nodiscard]] inline const Shape*& shape_of(OwnKeys& keys) { return keys.shape(); }
[[nodiscard]] inline const Shape*& shape_of(const Shape*& keys) { return keys; }

/**
 * Adds the keys `to` copies from `from`, but the `excluded` ones, with the
 * values no field of `from` holds. `lacking`: the fields of `to` that the
 * struct of `from` has none for, which such a value fills.
 */
template <typename To, typename From>
void copy_keys(const js::Ref<To>& to, const js::Ref<From>& from,
               std::initializer_list<std::string_view> excluded,
               [[maybe_unused]] std::initializer_list<std::string_view> lacking) {
    const auto listed = [](std::initializer_list<std::string_view> names, std::string_view key) {
        return std::find(names.begin(), names.end(), key) != names.end();
    };
    if constexpr (std::is_same_v<decltype(from->keys_), OwnKeys>) {
        add_keys(shape_of(to->keys_), *from->keys_.shape(), excluded);
        for (const auto& [key, value] : from->keys_.unnamed()) {
            if (listed(excluded, key))
                continue;
            if (listed(lacking, key)) {
                if constexpr (requires { native_set(to, key, value); })
                    native_set(to, key, value);
                else
                    throw Unsupported("A spread gives the field '" + key +
                                      "', which its type does not name.");
            } else if constexpr (std::is_same_v<decltype(to->keys_), OwnKeys>)
                to->keys_.hold(key, value);
        }
    } else
        add_keys(shape_of(to->keys_), *from->keys_, excluded);
}

// ── internal slots: collections, typed arrays, buffers, iterators ─────

namespace detail {
/** SameValueZero's hash: a number by its value (-0 as 0, every NaN one), an object by its identity. */
struct KeyHash {
    std::size_t operator()(const Value& key) const {
        return key.visit([&](const auto& held) -> std::size_t {
            using Held = std::decay_t<decltype(held)>;
            if constexpr (std::is_same_v<Held, double>)
                return held == 0.0 ? 0u : std::isnan(held) ? 1u : std::hash<double>{}(held);
            else if constexpr (std::is_same_v<Held, std::string>)
                return std::hash<std::string>{}(held);
            else if constexpr (std::is_same_v<Held, bool>)
                return held ? 3u : 2u;
            else if constexpr (std::is_same_v<Held, BigInt>)
                return held.hash();
            else if constexpr (std::is_same_v<Held, ObjectRef>)
                return std::hash<const void*>{}(Value::object_identity(held));
            else if constexpr (std::is_same_v<Held, Array<Value>>)
                return std::hash<const void*>{}(held.identity());
            else if constexpr (std::is_same_v<Held, Function>)
                return std::hash<std::size_t>{}(held.identity());
            else if constexpr (std::is_same_v<Held, EngineObject>)
                return held.hash();
            else if constexpr (std::is_same_v<Held, js::Symbol>)
                return std::hash<js::Symbol>{}(held);
            else
                return 4u + static_cast<std::size_t>(key.tag());
        });
    }
};

/** SameValueZero: strict equality, except that NaN equals NaN. */
struct KeyEqual {
    bool operator()(const Value& left, const Value& right) const {
        const auto* a = left.get_if<double>();
        const auto* b = right.get_if<double>();
        if (a && b && std::isnan(*a) && std::isnan(*b))
            return true;
        return left == right;
    }
};
} // namespace detail

/**
 * A Map's, a Set's, a WeakMap's or a WeakSet's entries, in insertion order,
 * indexed by SameValueZero. A deleted entry leaves a hole that iteration
 * skips; the entries are compacted only while no iteration runs, so an
 * iteration sees what is added after it started and not what is deleted.
 */
struct Collection {
    enum class Kind : std::uint8_t { map, set, weak_map, weak_set };
    explicit Collection(Kind collection_kind) : kind(collection_kind) {
        if (weak())
            weak_entries.emplace();
    }

    using Index = js::detail::HashIndex<std::size_t>;
    Kind kind;
    std::vector<std::pair<Value, Value>> entries;
    Index index;
    /** Weak object/array/function keys for WeakMap/WeakSet, traced as GC ephemerons. */
    std::optional<js::WeakMap<Value>> weak_entries;
    /** The iterations running over the entries, which compaction waits for. */
    std::size_t iterations = 0;

    [[nodiscard]] bool weak() const { return kind == Kind::weak_map || kind == Kind::weak_set; }
    [[nodiscard]] bool keyed() const { return kind == Kind::map || kind == Kind::weak_map; }
    [[nodiscard]] static inline std::optional<js::WeakKey> weak_key_of(const Value& key);
    [[nodiscard]] static std::uint64_t tag_of(const Value& key) {
        return Index::tag_of(detail::KeyHash{}(key));
    }
    [[nodiscard]] Index::Cell* find_cell(const Value& key, std::uint64_t tag) const {
        return index.find(
            tag, [&](std::size_t pos) { return detail::KeyEqual{}(entries[pos].first, key); });
    }
    [[nodiscard]] std::optional<std::size_t> find(const Value& key) const {
        const auto* cell = find_cell(key, tag_of(key));
        return cell ? std::optional<std::size_t>(cell->position) : std::nullopt;
    }
    [[nodiscard]] Value get(const Value& key) const {
        if (weak_entries) {
            if (const auto weak_key = weak_key_of(key)) {
                const auto found = weak_entries->get(*weak_key);
                return found ? *found : Value();
            }
            if (!key.is<EngineObject>())
                return Value();
        }
        const auto at = find(key);
        return at ? entries[*at].second : Value();
    }
    [[nodiscard]] bool has(const Value& key) const {
        if (weak_entries) {
            if (const auto weak_key = weak_key_of(key))
                return weak_entries->has(*weak_key);
            if (!key.is<EngineObject>())
                return false;
        }
        return find(key).has_value();
    }
    void put(const Value& key, Value value) {
        if (weak_entries) {
            if (const auto weak_key = weak_key_of(key)) {
                weak_entries->set(*weak_key, value);
                return;
            }
            // An engine object without a runtime weak identity (no record lifetime to
            // follow) keeps its entry with the collection.
            if (!key.is<EngineObject>())
                throw js::NamedError("TypeError", kind == Kind::weak_map
                                                      ? "Invalid value used as weak map key"
                                                      : "Invalid value used in weak set");
        }
        // -0 is stored as +0, as SameValueZero keys are.
        const auto* number = key.get_if<double>();
        const Value stored = number && *number == 0.0 ? Value(0.0) : key;
        const std::uint64_t tag = tag_of(stored);
        if (const auto* cell = find_cell(stored, tag)) {
            entries[cell->position].second = std::move(value);
            return;
        }
        index.reserve_one();
        const std::size_t pos = entries.size();
        entries.emplace_back(stored, std::move(value));
        index.insert(tag, pos);
    }
    bool remove(const Value& key) {
        if (weak_entries) {
            if (const auto weak_key = weak_key_of(key))
                return weak_entries->erase(*weak_key);
            if (!key.is<EngineObject>())
                return false;
        }
        auto* cell = find_cell(key, tag_of(key));
        if (!cell)
            return false;
        const std::size_t pos = cell->position;
        index.erase(cell);
        entries[pos] = {Value(Hole{}), Value()};
        compact();
        return true;
    }
    void clear() {
        if (weak())
            weak_entries.emplace();
        for (auto& entry : entries)
            entry = {Value(Hole{}), Value()};
        index.clear();
        compact();
    }
    /** Drops the holes once they outnumber the entries and no iteration runs. */
    void compact() {
        if (iterations > 0 || entries.size() < 32 || index.size() * 2 > entries.size())
            return;
        // The index's positions renumbered in place: no key is hashed or
        // compared again.
        std::vector<std::size_t> moved(entries.size());
        std::vector<std::pair<Value, Value>> kept;
        kept.reserve(index.size());
        for (std::size_t at = 0; at < entries.size(); ++at)
            if (!entries[at].first.is<Hole>()) {
                moved[at] = kept.size();
                kept.push_back(std::move(entries[at]));
            }
        index.for_each_position([&](std::size_t& pos) { pos = moved[pos]; });
        entries = std::move(kept);
    }
    void gc_trace(const js::TraceVisitor& visitor) const {
        if (weak_entries)
            visitor(*weak_entries);
        visitor(entries);
    }
};

/** A typed array's elements: a `bbl::js::TypedArray` of its element type. */
using TypedNumbers =
    std::variant<js::TypedArray<std::int8_t>, js::TypedArray<std::uint8_t>,
                 js::TypedArray<js::ClampedByte>, js::TypedArray<std::int16_t>,
                 js::TypedArray<std::uint16_t>, js::TypedArray<std::int32_t>,
                 js::TypedArray<std::uint32_t>, js::TypedArray<float>, js::TypedArray<double>>;

/**
 * A running iteration over an array, a typed array, a Map or a Set (its
 * keys, its values or its entries): the state an iterator object and a
 * `for...of` share. While it runs, its collection is not compacted.
 */
struct IteratorState {
    enum class Kind : std::uint8_t { keys, values, entries };
    IteratorState(Value iterated, Kind iteration_kind);
    IteratorState(IteratorState&& other) noexcept
        : source(std::move(other.source)), kind(other.kind), position(other.position),
          native(std::move(other.native)), pinned(std::exchange(other.pinned, false)),
          done(other.done) {}
    IteratorState& operator=(IteratorState&&) = delete;
    IteratorState(const IteratorState&) = delete;
    ~IteratorState();

    Value source;
    Kind kind;
    std::size_t position = 0;
    /** A native map's or set's own iteration (`EngineObject::iterate`). */
    std::optional<js::Iterator<Value>> native;
    /** Whether it holds its collection's iteration count (until it is done). */
    bool pinned = false;
    /** Whether it reached its end: it stays done, what is added later unread. */
    bool done = false;
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(source);
        visitor(native);
    }
    /** Ends the iteration: the collection may compact again. */
    void finish();
};

#if BBLITE_WEB_OBJECTS
/** A DataView: the native view, and the ArrayBuffer object it views, which `buffer` reads. */
struct DataViewState {
    js::DataView view;
    Value buffer;
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(view);
        visitor(buffer);
    }
};
#endif

/** A typed array: its elements, and its buffer's object once it is read or given. */
struct TypedArrayState {
    TypedNumbers numbers;
    mutable Value buffer;
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(numbers);
        visitor(buffer);
    }
};

struct PrivateName;
/** An object's private fields: each private name it has, with its value. */
using PrivateSlots = std::vector<std::pair<const PrivateName*, Value>>;

/** What an object holds besides its properties (JavaScript's internal slots). */
/**
 * A RegExp: its expression and lastIndex (`js::RegExp`), with the source and
 * flags it was made of, which `source`, `flags` and its string form read.
 */
struct RegExpState {
    js::RegExp regexp;
    std::string source;
    std::string flags;
};

/** A Date: its time value (`js::Date`), which the `js::date_*` helpers read and write. */
struct DateState {
    js::Date date;
};

/** A URLSearchParams: its ordered query list (`js::SearchParams`), which its aliases share. */
struct SearchParamsState {
    js::SearchParams params;
};

/**
 * A generator object: its coroutine's iterator (`js::Iterator`, the shared
 * generator frame), which runs the body to its next `co_yield`.
 */
struct GeneratorState {
    js::Iterator<Value> iterator;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(iterator); }
};
struct AsyncGeneratorState {
    js::AsyncIterator<Value> iterator;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(iterator); }
};
struct ProxyState {
    /** The proxy's target and handler. */
    std::shared_ptr<std::pair<Value, Value>> pair;
    void gc_trace(const js::TraceVisitor& visitor) const {
        if (pair) {
            visitor(pair->first);
            visitor(pair->second);
        }
    }
};

/**
 * A WeakRef: its target, kept while something else keeps it. The target is the one entry of a
 * weak map, under its own key.
 */
struct WeakRefState {
    js::WeakKey key;
    js::WeakMap<Value> target;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(target); }
};

using Internal =
    std::variant<std::monostate, Collection, TypedArrayState, js::ArrayBuffer, IteratorState,
                 js::Promise<Value>, RegExpState, DateState, SearchParamsState, GeneratorState,
                 AsyncGeneratorState, ProxyState, WeakRefState
#if BBLITE_WEB_OBJECTS
                 ,
                 HostObject
#endif
                 >;

namespace detail {
/** A typed array's elements, where `internal` holds a typed array. */
[[nodiscard]] inline const TypedNumbers* typed_numbers_of(const Internal& internal) {
    const auto* typed = std::get_if<TypedArrayState>(&internal);
    return typed ? &typed->numbers : nullptr;
}
[[nodiscard]] inline TypedNumbers* typed_numbers_of(Internal& internal) {
    auto* typed = std::get_if<TypedArrayState>(&internal);
    return typed ? &typed->numbers : nullptr;
}
} // namespace detail

/**
 * Compact property-slot storage with inline capacity for small dynamic objects
 * (<= 6 properties avoid a secondary heap allocation and keep early slots
 * adjacent to the object header). Moving a heap-backed buffer transfers
 * ownership without copying elements.
 */
class ObjectSlots {
public:
    static constexpr std::uint32_t inline_capacity = 6;

    ObjectSlots() noexcept : data_(inline_raw()) {}
    ObjectSlots(const ObjectSlots&) = delete;
    ObjectSlots& operator=(const ObjectSlots&) = delete;
    ObjectSlots& operator=(ObjectSlots&&) = delete;

    ObjectSlots(ObjectSlots&& other) noexcept : data_(inline_raw()) {
        if (other.is_inline()) {
            for (std::uint32_t i = 0; i < other.size_; ++i)
                std::construct_at(data_ + i, std::move(*std::launder(other.data_ + i)));
            size_ = other.size_;
            std::destroy_n(std::launder(other.data_), other.size_);
            other.size_ = 0;
        } else {
            data_ = other.data_;
            size_ = other.size_;
            capacity_ = other.capacity_;
            other.data_ = other.inline_raw();
            other.size_ = 0;
            other.capacity_ = inline_capacity;
        }
    }

    ~ObjectSlots() noexcept {
        if (size_ > 0)
            std::destroy_n(std::launder(data_), size_);
        if (!is_inline())
            std::allocator<Value>{}.deallocate(data_, capacity_);
    }

    [[nodiscard]] Value& operator[](std::size_t i) noexcept { return *std::launder(data_ + i); }
    [[nodiscard]] const Value& operator[](std::size_t i) const noexcept {
        return *std::launder(data_ + i);
    }
    [[nodiscard]] std::size_t size() const noexcept { return size_; }
    [[nodiscard]] bool empty() const noexcept { return size_ == 0; }
    [[nodiscard]] Value* begin() noexcept { return size_ > 0 ? std::launder(data_) : data_; }
    [[nodiscard]] Value* end() noexcept { return begin() + size_; }
    [[nodiscard]] const Value* begin() const noexcept {
        return size_ > 0 ? std::launder(data_) : data_;
    }
    [[nodiscard]] const Value* end() const noexcept { return begin() + size_; }

    void reserve(std::size_t min_cap) {
        if (min_cap > capacity_)
            grow(min_cap);
    }

    template <typename... CtorArgs> void emplace_back(CtorArgs&&... args) {
        if (size_ == capacity_) {
            Value built(std::forward<CtorArgs>(args)...);
            grow(static_cast<std::size_t>(size_) + 1u);
            std::construct_at(data_ + size_, std::move(built));
            ++size_;
            return;
        }
        std::construct_at(data_ + size_, std::forward<CtorArgs>(args)...);
        ++size_;
    }

    void push_back(const Value& value) { emplace_back(value); }
    void push_back(Value&& value) { emplace_back(std::move(value)); }

    void erase(Value* pos) noexcept {
        const std::size_t index = static_cast<std::size_t>(pos - begin());
        for (std::size_t i = index + 1u; i < size_; ++i)
            (*this)[i - 1u] = std::move((*this)[i]);
        --size_;
        std::destroy_at(std::launder(data_ + size_));
    }

    void gc_trace(const js::TraceVisitor& visitor) const {
        for (std::uint32_t i = 0; i < size_; ++i)
            visitor((*this)[i]);
    }

private:
    Value* inline_raw() noexcept { return reinterpret_cast<Value*>(inline_); }
    const Value* inline_raw() const noexcept { return reinterpret_cast<const Value*>(inline_); }
    [[nodiscard]] bool is_inline() const noexcept { return data_ == inline_raw(); }

    BBLITE_NOINLINE void grow(std::size_t min_cap) {
        const std::size_t doubled = static_cast<std::size_t>(capacity_) * 2u;
        const std::size_t next_cap = std::max(min_cap, std::max<std::size_t>(doubled, 8u));
        if (next_cap > std::numeric_limits<std::uint32_t>::max())
            throw std::bad_alloc();
        Value* next = std::allocator<Value>{}.allocate(next_cap);
        for (std::uint32_t i = 0; i < size_; ++i)
            std::construct_at(next + i, std::move(*std::launder(data_ + i)));
        if (size_ > 0)
            std::destroy_n(std::launder(data_), size_);
        if (!is_inline())
            std::allocator<Value>{}.deallocate(data_, capacity_);
        data_ = next;
        capacity_ = static_cast<std::uint32_t>(next_cap);
    }

    Value* data_;
    std::uint32_t size_ = 0;
    std::uint32_t capacity_ = inline_capacity;
    /** The inline slots' storage: a slot is a value only while `size_` counts it. */
    alignas(Value) std::byte inline_[inline_capacity * sizeof(Value)]{};
};

/** An object: its shape and a slot per property the shape names. */
struct Object {
    explicit Object(const Shape& object_shape) noexcept : shape(&object_shape) {}
    Object(const Shape& object_shape, ObjectSlots&& values) noexcept
        : shape(&object_shape), slots(std::move(values)) {}
    Object(const Shape& object_shape, ObjectSlots&& values,
           Internal held) noexcept(std::is_nothrow_move_constructible_v<Internal>)
        : shape(&object_shape), slots(std::move(values)), internal(std::move(held)) {}
    const Shape* shape;
    ObjectSlots slots;
    /** The object's own shape once it is in dictionary mode; `shape` points to it. */
    std::unique_ptr<Shape> dictionary;
    Internal internal;
    /** Its private fields, which no key, `in`, spread or JSON sees. */
    PrivateSlots privates;
    /** What native code read it as (`read_document`). */
    js::NativeTwins twins;
    void gc_trace(const js::TraceVisitor& visitor) const {
        slots.gc_trace(visitor);
        visitor(internal);
        twins.gc_trace(visitor);
        for (const auto& [name, value] : privates) {
            static_cast<void>(name);
            visitor(value);
        }
    }

    [[nodiscard]] bool frozen() const noexcept { return shape->frozen(); }
    void freeze() {
        if (dictionary)
            dictionary->freeze_dictionary();
        else
            shape = &shape->frozen_twin();
    }

    /** The object's properties, in its own shape from now on. */
    std::vector<Shape::Property>& own_properties() {
        if (!dictionary) {
            dictionary = shape->dictionary();
            shape = dictionary.get();
        }
        return dictionary->dictionary_properties();
    }

    /** Appends a property in dictionary mode, updating the dictionary key index. */
    void push_dictionary_property(Shape::Property property) {
        if (!dictionary) {
            dictionary = shape->dictionary();
            shape = dictionary.get();
        }
        dictionary->dictionary_push(std::move(property));
    }

    /** Erases a property slot in dictionary mode, updating the dictionary key index. */
    void erase_dictionary_property(std::size_t slot) {
        if (!dictionary) {
            dictionary = shape->dictionary();
            shape = dictionary.get();
        }
        dictionary->dictionary_erase(slot);
    }
};

namespace detail {
/** A function's key in a weak collection: by its identity where other values hold the same function. */
[[nodiscard]] inline js::WeakKey function_key(const Function& function) {
    return function.shares_identity() ? js::WeakKey::from_identity(function.identity())
                                      : js::WeakKey(function.weak_identity());
}
} // namespace detail

inline std::optional<js::WeakKey> Collection::weak_key_of(const Value& key) {
    if (const auto* object = key.get_if<ObjectRef>()) {
        if (*object) {
            if (const auto* numbers = detail::typed_numbers_of((*object)->internal)) {
                return std::visit(
                    [](const auto& typed) { return js::WeakKey(typed.shared_identity()); },
                    *numbers);
            }
            // One buffer has an object for each view that was asked for it.
            if (const auto* buffer = std::get_if<js::ArrayBuffer>(&(*object)->internal);
                buffer && buffer->retains_storage())
                return js::WeakKey(buffer->shared_identity());
        }
        return js::WeakKey(*object);
    }
    if (const auto* array = key.get_if<Array<Value>>())
        return js::WeakKey(array->retained_storage());
    if (const auto* function = key.get_if<Function>())
        return detail::function_key(*function);
    if (const auto* engine = key.get_if<EngineObject>())
        return engine->lifetime_key();
    return std::nullopt;
}

/**
 * A literal's values (`make_object(shape, {a, b})`, `make_array({a, b})`):
 * its braces evaluate them left to right, as JavaScript does, and each is
 * moved in. A list of values the braces construct, rather than an array
 * they fill, is also what the static analyzer follows to its owner.
 */
class LiteralValues {
public:
    LiteralValues() = default;
    template <typename... Each>
        requires(sizeof...(Each) > 0 && (std::constructible_from<Value, Each &&> && ...))
    LiteralValues(Each&&... each) {
        if constexpr (sizeof...(each) > ObjectSlots::inline_capacity)
            values_.reserve(sizeof...(each));
        (values_.emplace_back(std::forward<Each>(each)), ...);
    }
    [[nodiscard]] static LiteralValues from_slots(ObjectSlots&& slots) noexcept {
        return LiteralValues(std::move(slots));
    }
    [[nodiscard]] ObjectSlots&& take() && noexcept { return std::move(values_); }

private:
    explicit LiteralValues(ObjectSlots&& slots) noexcept : values_(std::move(slots)) {}
    ObjectSlots values_;
};

/** A literal: its properties' values, in the order of its shape, moved into its slots. */
[[nodiscard]] inline Value make_object(const Shape& shape, LiteralValues values = {}) {
    ObjectSlots&& slots = std::move(values).take();
    if (slots.size() != shape.properties().size())
        throw std::logic_error("An object literal gives one value per property of its shape.");
    return Value(js::make_ref<Object>(shape, std::move(slots)));
}

/** A new instance of `cls`, before its constructor adds its properties. */
[[nodiscard]] inline Value make_instance(const Class& cls) {
    return Value(js::make_ref<Object>(Shape::root(&cls)));
}

/** `made`, a new instance, once its class's constructor ran over it. */
template <typename Made, typename Construct, typename... Given>
[[nodiscard]] Made constructed(Made made, Construct construct, Given&&... given) {
    construct(made, std::forward<Given>(given)...);
    return made;
}

/** The class an object was created as, or null for a literal or another value. */
[[nodiscard]] inline const Class* class_of(const Value& value) {
    if (const auto* native = value.get_if<EngineObject>()) {
        const Value* view = native->typed_view();
        return view ? class_of(*view) : native->class_of();
    }
    const auto* object = value.get_if<ObjectRef>();
    return object ? (*object)->shape->owner() : nullptr;
}

namespace detail {
/** A boxed native object as dynamic code makes one (`EngineObject::plain`); another value as it is. */
[[nodiscard]] inline Value plain(const Value& value) {
    if (const auto* object = value.get_if<EngineObject>())
        if (auto made = object->plain())
            return *std::move(made);
    return value;
}
} // namespace detail

/** `value instanceof cls`: the class chain of the object's class. */
[[nodiscard]] inline bool instance_of(const Value& value, const Class& cls) {
    return derives(class_of(value), cls);
}

/** A read or write site's 4-entry polymorphic inline cache. */
struct PropertyCache {
    static constexpr std::uint8_t capacity = 4;
    enum class Kind : std::uint8_t {
        data,
        transition,
        absent,
        class_accessor,
        class_method,
        own_accessor,
        /** A typed array's `length`, which its internal slot answers. */
        typed_length,
    };
    struct Entry {
        const Shape* shape;
        /** `const Shape*` for transition, `const Accessor*` for class_accessor, `const Method*` for class_method. */
        const void* target;
        /** 0 for shared shapes (matched by pointer); non-zero monotonic version for dictionary reads. */
        std::uint64_t version;
        std::uint32_t slot;
        Kind kind;
    };

    std::uint8_t count = 0;
    std::uint8_t cursor = 0;
    std::array<Entry, capacity> entries{};

    [[nodiscard]] const Entry* find_read(const Shape* current,
                                         std::string_view key) const noexcept {
        for (std::uint8_t i = 0; i < count; ++i) {
            const Entry& e = entries[i];
            if (e.shape == current && e.version == 0 && e.kind != Kind::transition)
                return &e;
            if (e.version != 0 && e.kind != Kind::transition && current->version() == e.version &&
                e.slot < current->properties().size() && current->properties()[e.slot].key == key) {
                return &e;
            }
        }
        return nullptr;
    }

    /** A site that reads and writes shares its cache: a frozen shape's reads are not its writes. */
    [[nodiscard]] const Entry* find_write(const Shape* current) const noexcept {
        if (current->frozen())
            return nullptr;
        for (std::uint8_t i = 0; i < count; ++i) {
            const Entry& e = entries[i];
            if (e.version == 0 && e.shape == current &&
                (e.kind == Kind::data || e.kind == Kind::transition))
                return &e;
        }
        return nullptr;
    }

    void record(Entry entry) noexcept {
        for (std::uint8_t i = 0; i < count; ++i) {
            auto& e = entries[i];
            if (entry.version == 0 && e.version == 0 && e.shape == entry.shape &&
                (e.kind == Kind::transition) == (entry.kind == Kind::transition)) {
                e = entry;
                return;
            }
            if (entry.version != 0 && e.version != 0) {
                e = entry;
                return;
            }
        }
        if (count < capacity) {
            entries[count++] = entry;
            return;
        }
        entries[cursor] = entry;
        cursor = static_cast<std::uint8_t>((cursor + 1u) % capacity);
    }
};

/** A method call's 4-entry polymorphic inline cache. */
struct MethodCache {
    static constexpr std::uint8_t capacity = 4;
    struct Entry {
        const Shape* shape;
        /** The class method, or null where the call reads an own property holding a function. */
        MethodThunk thunk;
        /** 0 for shared shapes (matched by pointer); non-zero monotonic version for dictionary shapes. */
        std::uint64_t version;
        std::uint32_t slot;
    };

    std::uint8_t count = 0;
    std::uint8_t cursor = 0;
    std::array<Entry, capacity> entries{};

    [[nodiscard]] const Entry* find(const Shape* shape, std::string_view key) const noexcept {
        for (std::uint8_t i = 0; i < count; ++i) {
            const Entry& e = entries[i];
            if (e.shape == shape && e.version == 0)
                return &e;
            if (e.version != 0 && shape->version() == e.version &&
                (e.thunk != nullptr ? e.shape == shape
                                    : (e.slot < shape->properties().size() &&
                                       shape->properties()[e.slot].key == key)))
                return &e;
        }
        return nullptr;
    }

    const Entry& record(Entry entry) noexcept {
        for (std::uint8_t i = 0; i < count; ++i) {
            if ((entry.version == 0 && entries[i].version == 0 &&
                 entries[i].shape == entry.shape) ||
                (entry.version != 0 && entries[i].version != 0)) {
                entries[i] = entry;
                return entries[i];
            }
        }
        if (count < capacity) {
            entries[count] = entry;
            return entries[count++];
        }
        entries[cursor] = entry;
        const std::uint8_t at = cursor;
        cursor = static_cast<std::uint8_t>((cursor + 1u) % capacity);
        return entries[at];
    }
};

/**
 * The inline caches of the access sites of one generated translation unit,
 * which `Unit` names, on one thread: a block of the thread (`js::ThreadBlock`)
 * made at the unit's first access there, so thread storage holds one pointer
 * for the unit instead of a cache for each site. The caches own nothing: the
 * block is freed as it is.
 */
template <typename Unit, std::size_t Properties, std::size_t Methods> class SiteCaches {
public:
    [[nodiscard]] static PropertyCache& property(std::size_t site) {
        return block().properties[site];
    }
    [[nodiscard]] static MethodCache& method(std::size_t site) { return block().methods[site]; }

    /** Forgets what the thread's sites hold: the shapes they name end with their realm. */
    static void reset() noexcept {
        if (block_ != nullptr) {
            block_->properties.fill({});
            block_->methods.fill({});
        }
    }

private:
    struct Block final : js::ThreadBlock {
        std::array<PropertyCache, Properties> properties{};
        std::array<MethodCache, Methods> methods{};
    };

    [[nodiscard]] static Block& block() {
        if (block_ == nullptr) [[unlikely]]
            create();
        return *block_;
    }

    BBLITE_NOINLINE static void create() {
        auto made = std::make_unique<Block>();
        const auto retire = [](js::ThreadBlock* held) noexcept {
            block_ = nullptr;
            delete static_cast<Block*>(held);
        };
        if (!js::adopt_thread_block(*made, retire))
            throw std::logic_error("An access site ran after its thread retired its caches.");
        block_ = made.release();
    }

    inline static thread_local Block* block_ = nullptr;
};

// ── builtin errors ────────────────────────────────────────────────────

inline const Class error_class{"Error", nullptr, {}, {}, nullptr, {}};
inline const Class type_error_class{"TypeError", &error_class, {}, {}, nullptr, {}};
inline const Class range_error_class{"RangeError", &error_class, {}, {}, nullptr, {}};
inline const Class aggregate_error_class{"AggregateError", &error_class, {}, {}, nullptr, {}};
inline const Class dom_exception_class{"DOMException", &error_class, {}, {}, nullptr, {}};

namespace detail {
/** An error of `shape`, whose own `message` and `name`, neither enumerable, are its slots. */
[[nodiscard]] inline Value make_named_error(const Shape& shape, std::string message,
                                            std::string name) {
    ObjectSlots slots;
    slots.emplace_back(std::move(message));
    slots.emplace_back(std::move(name));
    return Value(js::make_ref<Object>(shape, std::move(slots)));
}
} // namespace detail

/** `new DOMException(message, name)`. */
[[nodiscard]] inline Value make_dom_exception(std::string message, std::string name) {
    static const Shape& shape =
        Shape::root(&dom_exception_class).with("message", false).with("name", false);
    return detail::make_named_error(shape, std::move(message), std::move(name));
}

/** The shape of an error of `name` with its own `message`, not enumerable; null for a name no class here is. */
[[nodiscard]] inline const Shape* error_shape(std::string_view name) {
    if (name == "Error") {
        static const Shape& shape = Shape::root(&error_class).with("message", false);
        return &shape;
    }
    if (name == "TypeError") {
        static const Shape& shape = Shape::root(&type_error_class).with("message", false);
        return &shape;
    }
    if (name == "RangeError") {
        static const Shape& shape = Shape::root(&range_error_class).with("message", false);
        return &shape;
    }
    if (name == "AggregateError") {
        static const Shape& shape = Shape::root(&aggregate_error_class).with("message", false);
        return &shape;
    }
    return nullptr;
}

/**
 * `new Error(message)` and its subclasses; a native error of a name no class here is (a
 * `SyntaxError`) holds its name as its own property.
 */
[[nodiscard]] inline Value make_error(std::string_view name, std::string message) {
    const Shape* shape = error_shape(name);
    if (!shape) {
        static const Shape& named =
            Shape::root(&error_class).with("message", false).with("name", false);
        return detail::make_named_error(named, std::move(message), std::string(name));
    }
    ObjectSlots slots;
    slots.emplace_back(std::move(message));
    return Value(js::make_ref<Object>(*shape, std::move(slots)));
}

/** `make_error` of a message there may be none of: the error then has none of its own. */
template <std::same_as<std::optional<std::string>> Message>
[[nodiscard]] Value make_error(std::string_view name, Message message) {
    const Shape* shape = error_shape(name);
    if (message || !shape)
        return make_error(name, std::move(message).value_or(""));
    return Value(js::make_ref<Object>(Shape::root(shape->owner())));
}

namespace detail {
/**
 * The library error class (Error, TypeError, RangeError, AggregateError) an object's class
 * is or extends, the nearest: an error's `name` is its prototype's.
 */
[[nodiscard]] inline const Class* library_error_class(const Class* cls) {
    for (; cls; cls = cls->base)
        if (cls == &error_class || cls == &type_error_class || cls == &range_error_class ||
            cls == &aggregate_error_class)
            return cls;
    return nullptr;
}
} // namespace detail

[[nodiscard]] inline bool is_error(const Value& value) { return instance_of(value, error_class); }

// ── conversions between unboxed values and Value ─────────────────────

[[nodiscard]] inline Value box(const Value& value) { return value; }
[[nodiscard]] inline Value box(double value) { return Value(value); }
[[nodiscard]] inline Value box(bool value) { return Value(value); }
[[nodiscard]] inline Value box(std::string value) { return Value(std::move(value)); }
[[nodiscard]] inline Value box(BigInt value) { return Value(std::move(value)); }

[[nodiscard]] inline std::string type_name(const Value& value) {
    return value.visit([](const auto& held) -> std::string {
        using Held = std::decay_t<decltype(held)>;
        if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Hole>)
            return "undefined";
        else if constexpr (std::is_same_v<Held, Null>)
            return "null";
        else if constexpr (std::is_same_v<Held, bool>)
            return "boolean";
        else if constexpr (std::is_same_v<Held, double>)
            return "number";
        else if constexpr (std::is_same_v<Held, std::string>)
            return "string";
        else if constexpr (std::is_same_v<Held, BigInt>)
            return "bigint";
        else if constexpr (std::is_same_v<Held, ObjectRef> || std::is_same_v<Held, EngineObject>)
            return "object";
        else if constexpr (std::is_same_v<Held, Array<Value>>)
            return "array";
        else if constexpr (std::is_same_v<Held, js::Symbol>)
            return "symbol";
        else
            return "function";
    });
}

/**
 * The unboxed value of a representation the analysis proved exact. Another
 * value there is a broken invariant, never converted silently.
 */
/** The types a value is held as unboxed (`unbox`). */
template <typename T>
concept HeldUnboxed = std::is_same_v<T, double> || std::is_same_v<T, bool> ||
                      std::is_same_v<T, std::string> || std::is_same_v<T, BigInt>;

/** What `present`'s one-argument form holds: an unboxed value (`HeldUnboxed`) or the value itself. */
template <typename T>
concept PresentHeld = std::is_same_v<T, Value> || HeldUnboxed<T>;

[[nodiscard]] inline std::string inspect(const Value& value);

template <typename T> [[nodiscard]] T unbox(const Value& value) {
    static_assert(HeldUnboxed<T>, "Only numbers, strings, booleans and BigInts are held unboxed.");
    if (const auto* held = value.get_if<T>())
        return *held;
    const char* expected = std::is_same_v<T, double>        ? "number"
                           : std::is_same_v<T, bool>        ? "boolean"
                           : std::is_same_v<T, std::string> ? "string"
                                                            : "bigint";
    // What it holds, as `console.log` prints it, to find the broken invariant by.
    std::string held = type_name(value);
    try {
        held += ": " + inspect(value).substr(0, 200);
    } catch (const std::exception&) {
        held += " (not printable)";
    }
    throw std::logic_error(std::string("A value whose representation is ") + expected +
                           " holds a " + held + ".");
}

/** A defaulted parameter's argument: absent where it is undefined, else held as `T`. */
template <typename T>
    requires PresentHeld<T>
[[nodiscard]] std::optional<T> present(const Value& value) {
    if (value.is<Undefined>())
        return std::nullopt;
    if constexpr (std::is_same_v<T, Value>)
        return value;
    else
        return unbox<T>(value);
}

/**
 * A defaulted parameter's argument held as what the one-argument form
 * cannot hold (`!PresentHeld`, an engine object): absent where it is
 * undefined, else converted by `convert`. The two forms' types are disjoint.
 */
template <typename T, typename Convert>
    requires(!PresentHeld<T>) && std::is_invocable_r_v<T, Convert, const Value&>
[[nodiscard]] std::optional<T> present(const Value& value, Convert&& convert) {
    if (value.is<Undefined>())
        return std::nullopt;
    return std::forward<Convert>(convert)(value);
}

/** A library position argument whose undefined is the end (`endsWith`, `slice`'s end). */
[[nodiscard]] inline double end_position(const Value& value);

/** The argument at `index` of a dynamic call; undefined past the given ones. */
[[nodiscard]] inline Value argument(Args arguments, std::size_t index) {
    return index < arguments.size() ? arguments[index] : Value();
}

/**
 * The argument at `index` of a dynamic call of one of several functions held
 * as one: past the given ones it is one the function called does not take.
 */
template <typename T> [[nodiscard]] T shared_argument(Args arguments, std::size_t index) {
    return index < arguments.size() ? unbox<T>(arguments[index]) : T();
}

// ── JavaScript operations over Value ─────────────────────────────────

[[nodiscard]] inline bool truthy(bool value) { return value; }
[[nodiscard]] inline bool truthy(double value) { return js::number_truthy(value); }
[[nodiscard]] inline bool truthy(const std::string& value) { return !value.empty(); }
[[nodiscard]] inline bool truthy(const BigInt& value) { return !value.is_zero(); }
[[nodiscard]] inline bool truthy(const Value& value) {
    switch (value.tag()) {
    case Value::Tag::Undefined:
    case Value::Tag::Null:
    case Value::Tag::Hole:
        return false;
    case Value::Tag::Bool:
        return *value.get_if<bool>();
    case Value::Tag::Number:
        return js::number_truthy(*value.get_if<double>());
    case Value::Tag::String:
        return !value.get_if<std::string>()->empty();
    case Value::Tag::BigInt:
        return !value.get_if<BigInt>()->is_zero();
    default:
        return true;
    }
}

[[nodiscard]] inline bool is_nullish(const Value& value) {
    return value.is<Undefined>() || value.is<Null>() || value.is<Hole>();
}

/** A primitive that may be absent, boxed: its value, or the absent value it stands for. */
template <typename T> [[nodiscard]] Value box_optional(const std::optional<T>& value, bool null) {
    if (value)
        return box(*value);
    return null ? Value(js::Null{}) : Value();
}

/** A value as a primitive that may be absent: none for the absent value it stands for. */
template <typename T> [[nodiscard]] std::optional<T> unbox_optional(const Value& value, bool null) {
    if (null ? value.is<js::Null>() : value.is<Undefined>())
        return std::nullopt;
    return unbox<T>(value);
}

/** Lifts an optional-undefined argument for a defaulted parameter whose own type is also optional-undefined. */
template <typename T>
[[nodiscard]] std::optional<std::optional<T>>
present_optional_argument(const std::optional<T>& value) {
    return value.has_value() ? std::optional<std::optional<T>>(value) : std::nullopt;
}

namespace detail {
/**
 * Whether an absent `T` stands for `null`, not `undefined`, where its place
 * says no more: an engine handle as it says, a struct's reference as its
 * struct says, and an optional within another, whose own absence is
 * `undefined`.
 */
template <typename T> inline constexpr bool null_when_absent = requires { T::absent_null; };
template <typename T> inline constexpr bool null_when_absent<std::optional<T>> = true;
template <typename T>
inline constexpr bool null_when_absent<js::Ref<T>> = [] {
    static_assert(
        requires { sizeof(T); },
        "The unit only declares the struct: it would answer otherwise than one that defines it.");
    return requires { T::absent_null; };
}();
template <typename T> inline constexpr bool is_native_array = false;
template <typename T> inline constexpr bool is_native_array<js::Array<T>> = true;
template <typename T> inline constexpr bool is_native_dictionary = false;
template <typename V>
inline constexpr bool is_native_dictionary<js::Dictionary<std::string, V>> = true;
/** What a native dictionary holds. */
template <typename T> using DictionaryValue = typename T::Entry::second_type;
template <typename T> inline constexpr bool is_native_optional = false;
template <typename T> inline constexpr bool is_native_optional<std::optional<T>> = true;
template <typename T>
inline constexpr bool is_native_container =
    is_native_array<T> || is_native_typed<T> || is_native_dictionary<T> ||
    std::is_same_v<T, js::DataView>;
template <typename K, typename V> inline constexpr bool is_native_container<js::Map<K, V>> = true;
template <typename V> inline constexpr bool is_native_container<js::WeakMap<V>> = true;
template <typename T> inline constexpr bool is_native_container<js::Set<T>> = true;
/**
 * Whether a union of engine handles has an asset among them, which is then its root node: boxed and
 * unboxed as the union (`box_engine_union`), it is not the container a bare `AssetHandle` is.
 */
template <typename T> inline constexpr bool names_asset_root = false;
template <typename... Handles>
inline constexpr bool names_asset_root<std::variant<Handles...>> =
    (std::is_same_v<Handles, AssetHandle> || ...);
/** A native function the program defines a dynamic form of: `boxed_function(value)`, and its `function_tag`. */
template <typename T>
concept NativeFunction = requires(const T& value) { boxed_function(value); };
} // namespace detail

template <typename T> [[nodiscard]] Value box_engine(T handle);
template <typename T> [[nodiscard]] std::optional<T> engine_handle_if(const Value& value);

/**
 * A native value in a dynamic place. A struct or a container is the same
 * object there: its reference boxed (`EngineObject`), which `===` compares by
 * identity and a dynamic read answers from its own members (`native_member`).
 * An array of dynamic values is a dynamic array already, and a map's entry
 * is the array of its key and value. A function is one of the same identity,
 * calling it with what it unboxes. An absent value is
 * the one it stands for: a struct's own (`absent_null`), an optional's by
 * `null`.
 */
template <typename T> [[nodiscard]] Value box_native(const T& value, bool null = false) {
    if constexpr (std::is_same_v<T, Undefined>)
        return Value();
    else if constexpr (std::is_same_v<T, Null> || std::is_same_v<T, js::Array<Value>>)
        return Value(value);
    else if constexpr (std::is_same_v<T, Value> || HeldUnboxed<T>)
        return box(value);
    else if constexpr (detail::NativeFunction<T>)
        return boxed_function(value);
    else if constexpr (js::is_ref_v<T>) {
        if (!value)
            return detail::null_when_absent<T> ? Value(Null{}) : Value();
        return Value(EngineObject(value));
    } else if constexpr (detail::is_native_optional<T>) {
        if (!value)
            return null ? Value(Null{}) : Value();
        return box_native(*value, detail::null_when_absent<typename T::value_type>);
    } else if constexpr (js::detail::is_variant_v<T> && !detail::names_asset_root<T>)
        return std::visit([](const auto& held) { return box_native(held); }, value);
    else if constexpr (js::detail::is_pair_v<T>)
        return Value(js::Array<Value>{box_native(value.first), box_native(value.second)});
    else if constexpr (requires { from_json(value); })
        return from_json(value);
    else if constexpr (detail::is_native_container<T>)
        return Value(EngineObject(value));
    else
        return box_engine(value);
}

/** Whether a dynamic place holds a native value of a `T`, which it is read as (`box_native`'s inverse). */
template <typename T> [[nodiscard]] std::optional<T> native_if(const Value& value) {
    if constexpr (std::is_same_v<T, Value>)
        return value;
    else if constexpr (HeldUnboxed<T> || std::is_same_v<T, Undefined> || std::is_same_v<T, Null> ||
                       std::is_same_v<T, js::Array<Value>>) {
        if (const auto* held = value.get_if<T>())
            return *held;
        return std::nullopt;
    } else if constexpr (detail::is_native_optional<T>) {
        // One that may be undefined too holds `null` as its value's own absence.
        if constexpr (detail::null_when_absent<typename T::value_type>)
            if (value.is<Null>())
                return std::optional<T>(std::in_place, typename T::value_type());
        if (is_nullish(value))
            return std::optional<T>(std::in_place);
        auto held = native_if<typename T::value_type>(value);
        return held ? std::optional<T>(std::in_place, *std::move(held)) : std::nullopt;
    } else if constexpr (detail::NativeFunction<T>) {
        if (const auto* function = value.get_if<Function>())
            if (const auto* held =
                    function->template tagged_environment<T>(function_tag(std::type_identity<T>{})))
                return *held;
        return std::nullopt;
    } else if constexpr (js::detail::is_variant_v<T> && !detail::names_asset_root<T>) {
        return [&]<typename... Each>(std::type_identity<std::variant<Each...>>) {
            std::optional<T> found;
            static_cast<void>(([&] {
                if (auto held = native_if<Each>(value))
                    found.emplace(std::in_place_type<Each>, *std::move(held));
                return found.has_value();
            }() || ...));
            return found;
        }(std::type_identity<T>{});
    } else {
        if constexpr (js::is_ref_v<T>)
            if (is_nullish(value))
                return T();
        if constexpr (!js::is_ref_v<T> && !detail::is_native_container<T>) {
            if constexpr (detail::null_when_absent<T>)
                if (value.is<Null>())
                    return T{};
            return engine_handle_if<T>(value);
        } else if (const auto* object = value.get_if<EngineObject>())
            if (const auto* held = object->template get_if<T>())
                return *held;
        return std::nullopt;
    }
}

/** What a call gives a parameter that only other closures of the called one's type have. */
template <typename T> [[nodiscard]] T unread_argument() {
    if constexpr (std::is_default_constructible_v<T>)
        return T();
    else
        throw std::logic_error("A call omits an argument its closure reads.");
}

/** The native value storage proved a dynamic place holds; another one is a broken invariant. */
template <typename T> [[nodiscard]] T unbox_native(const Value& value, const char* site) {
    if (auto held = native_if<T>(value))
        return *std::move(held);
    throw std::logic_error(std::string(site) + ": a native value is read from a " +
                           type_name(value) + ".");
}

/** The absence a dynamic value given no object holds, as a native `T` no value unboxes to (a closure). */
template <typename T> [[nodiscard]] T absent_native(const Value& value, const char* site) {
    if constexpr (detail::is_native_optional<T>)
        if (is_nullish(value))
            return T();
    throw Unsupported(std::string(site) + ": a function is read from a " + type_name(value) + ".");
}

namespace detail {
/**
 * A `T` its program says is present is absent, at `site`: an object's use is
 * JavaScript's TypeError; a primitive goes on as undefined there, which no
 * `T` is.
 */
template <typename T> [[noreturn]] BBLITE_NOINLINE void throw_absent(const char* site) {
    const auto message = std::string(site) + ": an absent value is used as present";
    if constexpr (HeldUnboxed<T>)
        throw Unsupported(message + ".");
    else
        throw js::NamedError("TypeError", message);
}
} // namespace detail

/**
 * A value its program says is present: its value, which a native container's
 * operation may change in place. An absent object is the reference to none,
 * which its use refuses; another is refused here (`throw_absent`).
 */
template <typename Optional>
[[nodiscard]] decltype(auto) present_optional(Optional&& value, const char* site) {
    using T = typename std::remove_cvref_t<Optional>::value_type;
    if (!value) [[unlikely]] {
        if constexpr (js::is_ref_v<T>) {
            if constexpr (std::is_lvalue_reference_v<Optional>) {
                static T none;
                return static_cast<decltype(*value)>(none);
            } else
                return T();
        } else
            detail::throw_absent<T>(site);
    }
    if constexpr (std::is_lvalue_reference_v<Optional>)
        return static_cast<decltype(*value)>(*value);
    else
        return T(std::move(*value));
}

/** `value` absent as the outer optional is, else what the inner one holds, in place; refused where that is absent. */
template <typename T>
[[nodiscard]] const std::optional<T>& present_inner(const std::optional<std::optional<T>>& value,
                                                    const char* site) {
    static const std::optional<T> none;
    if (!value)
        return none;
    if (!*value) [[unlikely]]
        detail::throw_absent<T>(site);
    return *value;
}
template <typename T>
[[nodiscard]] std::optional<T> present_inner(std::optional<std::optional<T>>&& value,
                                             const char* site) {
    if (!value)
        return std::nullopt;
    if (!*value) [[unlikely]]
        detail::throw_absent<T>(site);
    return std::move(*value);
}

/** Whether a value that may be absent is truthy: present, and its value truthy. */
template <typename T> [[nodiscard]] bool truthy_optional(const std::optional<T>& value) {
    if (!value)
        return false;
    if constexpr (std::is_same_v<T, bool>)
        return *value;
    else if constexpr (std::is_same_v<T, double>)
        return *value != 0.0 && *value == *value;
    else if constexpr (std::is_same_v<T, std::string>)
        return !value->empty();
    else if constexpr (std::is_constructible_v<bool, const T&>)
        return static_cast<bool>(*value);
    else
        return truthy(box(*value));
}

/** `value === other` for a primitive `other`: the value's alternative compared, unboxed. */
[[nodiscard]] inline bool strict_equals(const Value& left, const Value& right) {
    return left == right;
}
[[nodiscard]] inline bool strict_equals(const Value& value, bool other) {
    const auto* held = value.get_if<bool>();
    return held && *held == other;
}
[[nodiscard]] inline bool strict_equals(const Value& value, double other) {
    const auto* held = value.get_if<double>();
    return held && *held == other;
}
[[nodiscard]] inline bool strict_equals(const Value& value, std::string_view other) {
    const auto* held = value.get_if<std::string>();
    return held && *held == other;
}

/** Web IDL object arguments include functions, but never null. */
[[nodiscard]] inline bool is_object_like(const Value& value) {
    return value.is<ObjectRef>() || value.is<Array<Value>>() || value.is<EngineObject>() ||
           value.is<Function>();
}

/**
 * Whether `value` is an object of the program's own members, held dynamically or natively: not an
 * array, a function or an object of the engine or the document.
 */
[[nodiscard]] inline bool is_program_object(const Value& value) {
    const auto* object = value.get_if<EngineObject>();
    return value.is<ObjectRef>() || (object && object->kind() == detail::NativeKind::structure);
}

/** `typeof`. */
[[nodiscard]] inline std::string type_of(const Value& value) {
    if (value.is<Null>() || value.is<ObjectRef>() || value.is<Array<Value>>())
        return "object";
    return type_name(value);
}

namespace detail {
template <typename T> inline constexpr bool is_handle_union = false;
template <typename... Handles>
inline constexpr bool is_handle_union<std::variant<Handles...>> = true;
} // namespace detail

/**
 * An engine object held in a dynamic place: its handle boxed (`EngineObject`);
 * a union of handles (`SceneNodeHandle`) boxes the one it holds, which is the
 * object. A handle slot nothing filled holds the handle type's default,
 * `bbl::invalid_handle` (the largest id), which names no engine object:
 * undefined, or null as the handle says (`null_when_absent`).
 */
template <typename T> [[nodiscard]] Value box_engine(T handle);
template <typename T> [[nodiscard]] bool truthy_engine(const T& handle);

namespace detail {
/**
 * The handle a union holds, boxed: each alternative tested in turn. A scene
 * node that is an asset is its root, which is not the container a bare
 * `AssetHandle` boxes: it is boxed as the node it is.
 */
template <typename... Handles>
[[nodiscard]] Value box_engine_union(const std::variant<Handles...>& handle) {
    Value boxed;
    const auto box = [&]<typename Handle>(const Handle& held) {
        if constexpr (std::is_same_v<Handle, AssetHandle>)
            boxed = truthy_engine(held) ? Value(EngineObject(handle)) : Value();
        else
            boxed = box_engine(held);
        return true;
    };
    static_cast<void>(
        ((std::holds_alternative<Handles>(handle) && box(*std::get_if<Handles>(&handle))) || ...));
    return boxed;
}
} // namespace detail

/** Whether a native engine handle names a live object (not an invalid/null sentinel). */
template <typename T> [[nodiscard]] bool truthy_engine(const T& handle) {
    if constexpr (detail::is_handle_union<T>) {
        return std::visit([](const auto& member) { return truthy_engine(member); }, handle);
    } else if constexpr (requires { handle.value == T{}.value; }) {
        using Id = decltype(handle.value);
        return !(T{}.value == std::numeric_limits<Id>::max() && handle.value == T{}.value);
    } else if constexpr (requires { handle == nullptr; }) {
        // A platform object a binding holds before its creation (`std::shared_ptr`): none yet.
        return handle != nullptr;
    } else if constexpr (requires {
                             { handle.identity() } -> std::convertible_to<const void*>;
                         }) {
        // An object named by identity (a stored engine) before it names one: none yet.
        return handle.identity() != nullptr;
    } else {
        return true;
    }
}

/** Whether an optional native engine handle is present and names a live object. */
template <typename T> [[nodiscard]] bool truthy_optional_engine(const std::optional<T>& value) {
    return value.has_value() && truthy_engine(*value);
}

template <typename T> [[nodiscard]] Value box_engine(T handle) {
    if constexpr (detail::is_handle_union<T>) {
        return detail::box_engine_union(handle);
    } else {
        if (!truthy_engine(handle))
            return detail::null_when_absent<T> ? Value(Null{}) : Value();
        return Value(EngineObject(std::move(handle)));
    }
}

/** A native engine handle as `std::optional<T>`: `std::nullopt` for an invalid/null sentinel. */
template <typename T, typename U = T>
[[nodiscard]] std::optional<T> optional_engine_handle(U&& value) {
    T handle(std::forward<U>(value));
    if (!truthy_engine(handle))
        return std::nullopt;
    return std::optional<T>(std::move(handle));
}

/** A native result that may be absent (`js::Nullable<T>`): none, or its handle as `std::optional<T>`. */
template <typename T> [[nodiscard]] std::optional<T> optional_engine(const js::Nullable<T>& value) {
    return value.has_value() ? optional_engine_handle<T>(*value) : std::nullopt;
}

/**
 * A native library result of numbers (a Havok call's `[status, value]`):
 * a number, or fresh arrays of the lanes of its lists and products.
 */
[[nodiscard]] inline Value data_value(double number) { return Value(number); }
template <typename T> [[nodiscard]] Value data_value(const js::Array<T>& list);
template <typename... T> [[nodiscard]] Value data_value(const js::Product<T...>& product);
template <typename T> [[nodiscard]] Value data_value(const js::Array<T>& list) {
    Array<Value> lanes;
    lanes.reserve(list.size());
    for (std::size_t index = 0; index < list.size(); ++index)
        lanes.push_back(data_value(list[index]));
    return Value(std::move(lanes));
}
template <typename... T> [[nodiscard]] Value data_value(const js::Product<T...>& product) {
    return [&]<std::size_t... I>(std::index_sequence<I...>) {
        Array<Value> lanes;
        lanes.reserve(sizeof...(T));
        (lanes.push_back(data_value(product.template get<I>())), ...);
        return Value(std::move(lanes));
    }(std::index_sequence_for<T...>{});
}

/** A native result that may be absent (`js::Nullable<T>`): null, or its handle boxed. */
template <typename T> [[nodiscard]] Value nullable_engine(const js::Nullable<T>& value) {
    if (!value.has_value())
        return Value(Null{});
    return box_engine(*value);
}

/** A native tuple of numbers (`js::Tuple<N>`) a helper built, as a fresh array of its lanes. */
template <std::size_t N> [[nodiscard]] Value tuple_value(const js::Tuple<N>& tuple) {
    Array<Value> lanes;
    lanes.reserve(N);
    for (std::size_t index = 0; index < N; ++index)
        lanes.push_back(Value(tuple[index]));
    return Value(std::move(lanes));
}

/** A native number that may be null (`js::Nullable<double>`, a library record's `number | null`): null, or the number. */
[[nodiscard]] inline Value nullable_number(const js::Nullable<double>& value) {
    return value.has_value() ? Value(*value) : Value(Null{});
}

/** A native scalar a record may leave absent (a mesh's `visible`): undefined, or the scalar. */
template <typename Optional> [[nodiscard]] Value optional_scalar(const Optional& value) {
    return value.has_value() ? Value(*value) : Value();
}

/** A native tuple that may be absent (`js::Nullable<js::Tuple<N>>`): null, or its lanes (`tuple_value`). */
template <std::size_t N>
[[nodiscard]] Value nullable_tuple(const js::Nullable<js::Tuple<N>>& value) {
    return value.has_value() ? tuple_value(*value) : Value(Null{});
}

#if BBLITE_HAS_NODE_PARTICLES
/** A native number a helper may not have (a frozen particle column past its end): undefined, or the number. */
[[nodiscard]] inline Value optional_number(const js::Nullable<double>& value) {
    return value.has_value() ? Value(*value) : Value();
}
#endif

/**
 * A native list of numbers a helper may not have (`material_color`'s, a
 * loaded material's `baseColorFactor`): undefined, or a fresh array of
 * its numbers.
 */
[[nodiscard]] inline Value optional_number_array(const js::Nullable<js::Array<double>>& value) {
    if (!value.has_value())
        return Value();
    Array<Value> lanes;
    lanes.reserve(value->size());
    for (std::size_t index = 0; index < value->size(); ++index)
        lanes.push_back(Value((*value)[index]));
    return Value(std::move(lanes));
}

/** A native list of engine handles (`ui_query_elements`'s) as an array of boxed engine objects. */
template <typename Handles> [[nodiscard]] Value engine_array(const Handles& handles) {
    Array<Value> values;
    values.reserve(handles.size());
    for (const auto& handle : handles)
        values.push_back(box_engine(handle));
    return Value(std::move(values));
}

namespace detail {
/** Whether a handle type is a union of handles (`SceneNodeHandle`), and one of them widened to it. */
template <typename T> struct HandleUnion : std::false_type {};
template <typename... Handles> struct HandleUnion<std::variant<Handles...>> : std::true_type {
    [[nodiscard]] static std::optional<std::variant<Handles...>> widen(const EngineObject& object) {
        std::optional<std::variant<Handles...>> widened;
        ((widened                    ? void()
          : object.get_if<Handles>() ? void(widened = *object.get_if<Handles>())
                                     : void()),
         ...);
        return widened;
    }
};
} // namespace detail

/**
 * The engine object a dynamic place holds, as its handle of a `T` (a union
 * `T` takes any of its handles); none for another value.
 */
template <typename T> [[nodiscard]] std::optional<T> engine_handle_if(const Value& value) {
    if (const auto* object = value.get_if<EngineObject>()) {
        if (const auto* handle = object->get_if<T>())
            return *handle;
        if constexpr (detail::HandleUnion<T>::value)
            return detail::HandleUnion<T>::widen(*object);
    }
    return std::nullopt;
}

/** Whether `value` holds an engine object of exact handle/state type `T`. */
template <typename T> [[nodiscard]] inline bool is_engine(const Value& value) {
    return engine_handle_if<T>(value).has_value();
}

/** `engine_handle_if`'s handle, or its default for the null it stands for (`box_engine`'s inverse); a TypeError for another value. */
template <typename T> [[nodiscard]] T unbox_engine(const Value& value, const char* kind) {
    if (auto handle = engine_handle_if<T>(value))
        return *std::move(handle);
    if constexpr (detail::null_when_absent<T>)
        if (value.is<Null>())
            return T{};
    throw js::NamedError("TypeError", type_of(value) + " is not " + kind);
}

/**
 * A temporary as the lvalue an operation taking it by reference needs, alive
 * to the end of the full expression: an unboxed scene, a view of the scene's
 * shared state (`unbox_engine<Scene>`), which `add_to_scene` and the other
 * scene operations take as `Scene&`.
 */
template <typename T> [[nodiscard]] T& as_lvalue(T&& value) { return value; }

/**
 * An optional engine object a dynamic place holds (`T | undefined`): its
 * handle, or the handle type's default, which names none, for undefined
 * (`box_engine`'s inverse); a TypeError for another value.
 */
template <typename T> [[nodiscard]] T unbox_engine_or_none(const Value& value, const char* kind) {
    return value.is<Undefined>() ? T{} : unbox_engine<T>(value, kind);
}

/** An optional engine handle boxed as its handle, or the absent value it stands for. */
template <typename T, typename U>
[[nodiscard]] Value box_optional_engine(const std::optional<U>& value, bool null) {
    if (value)
        return box_engine<T>(T(*value));
    return null ? Value(js::Null{}) : Value();
}

/** The text a lookup found, else `none`. */
[[nodiscard]] inline Value found_text(js::Nullable<std::string> found, Value none = Value()) {
    return found.has_value() ? Value(std::move(*found)) : none;
}

/** A value as an optional engine handle: none for the absent value it stands for. */
template <typename T>
[[nodiscard]] std::optional<T> unbox_optional_engine(const Value& value, bool null,
                                                     const char* kind) {
    if (null ? value.is<js::Null>() : value.is<Undefined>())
        return std::nullopt;
    return unbox_engine<T>(value, kind);
}

/**
 * The engine object a dynamic place holds, as a `T`: one held as a `T`, or one held as a `From`
 * that `widen` makes a `T` of (a render target as its own texture); a TypeError for another value.
 */
template <typename T, typename From, typename Widen>
[[nodiscard]] T unbox_engine_widened(const Value& value, const char* kind, Widen widen) {
    if (const auto* object = value.get_if<EngineObject>()) {
        if (const auto* handle = object->get_if<T>())
            return *handle;
        if (const auto* handle = object->get_if<From>())
            return widen(*handle);
    }
    throw js::NamedError("TypeError", type_of(value) + " is not " + kind);
}

/**
 * An array of boxed engine objects as the native list of their handles of a `T` an operation
 * takes (`engine_array`'s inverse); a TypeError for another value or element.
 */
template <typename T>
[[nodiscard]] std::vector<T> engine_handles(const Value& given, const char* kind) {
    const Value values = detail::plain(given);
    const auto* array = values.get_if<Array<Value>>();
    if (!array)
        throw js::NamedError("TypeError", type_of(values) + " is not an array");
    std::vector<T> handles;
    handles.reserve(array->size());
    for (const auto& value : *array)
        handles.push_back(unbox_engine<T>(value, kind));
    return handles;
}

/** A native array of engine handles as the `std::vector<T>` an engine operation takes (zero-boxing fast path). */
template <typename T, typename U>
[[nodiscard]] std::vector<T> engine_handles(const js::Array<U>& values, const char* = "") {
    std::vector<T> handles;
    handles.reserve(values.size());
    for (const auto& value : values)
        handles.push_back(static_cast<T>(value));
    return handles;
}

/** A native array of engine handles converted to `js::Array<T>` (e.g. `MeshHandle` to `SceneNodeHandle`). */
template <typename T, typename U>
[[nodiscard]] js::Array<T> engine_handle_array(const js::Array<U>& values) {
    if constexpr (std::is_same_v<T, U>)
        return values;
    else {
        js::Array<T> out;
        for (const auto& value : values)
            out.push_back(static_cast<T>(value));
        return out;
    }
}

[[nodiscard]] inline std::string to_string(const Value& value);
[[nodiscard]] inline double to_number(const Value& value);
[[nodiscard]] inline Value call(const Value& callee, const Value& self, Args arguments);

namespace detail {
/**
 * OrdinaryToPrimitive of the methods the program gives `value`, an object:
 * its first of `names` returning a primitive; none where it has none such, or
 * where `Object.prototype.toString` answers before it.
 */
[[nodiscard]] std::optional<Value> own_primitive(const Value& value,
                                                 std::array<std::string_view, 2> names);
} // namespace detail

/** ToNumber. */
[[nodiscard]] inline double to_number(const Value& value) {
    return value.visit([&](const auto& held) -> double {
        using Held = std::decay_t<decltype(held)>;
        if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Function> ||
                      std::is_same_v<Held, Hole>)
            return std::numeric_limits<double>::quiet_NaN();
        else if constexpr (std::is_same_v<Held, Null>)
            return 0.0;
        else if constexpr (std::is_same_v<Held, bool>)
            return held ? 1.0 : 0.0;
        else if constexpr (std::is_same_v<Held, double>)
            return held;
        else if constexpr (std::is_same_v<Held, std::string>)
            return js::number_from_string(held);
        else if constexpr (std::is_same_v<Held, BigInt>)
            throw js::NamedError("TypeError", "Cannot convert a BigInt value to a number");
        else if constexpr (std::is_same_v<Held, js::Symbol>)
            throw js::NamedError("TypeError", "Cannot convert a Symbol value to a number");
        else {
            // A Date's number is its time value (`valueOf`).
            if constexpr (std::is_same_v<Held, ObjectRef>)
                if (const auto* date = std::get_if<DateState>(&held->internal))
                    return *date->date;
            if constexpr (!std::is_same_v<Held, Array<Value>>)
                if (const auto given = detail::own_primitive(value, {"valueOf", "toString"}))
                    return to_number(*given);
            return js::number_from_string(to_string(value));
        }
    });
}

[[nodiscard]] inline double to_number(double value) noexcept { return value; }
[[nodiscard]] inline double to_number(bool value) noexcept { return value ? 1.0 : 0.0; }

namespace detail {
[[nodiscard]] inline std::optional<std::size_t> own_slot(const Object& object,
                                                         std::string_view key) {
    return object.shape->find(key);
}

/** What `join(separator)` gives of the typed array `value` is; absent for another value. */
[[nodiscard]] inline std::optional<std::string> typed_text(const Value& value,
                                                           const std::string& separator);

inline std::optional<Value> own_primitive(const Value& value,
                                          std::array<std::string_view, 2> names) {
    if (auto text = typed_text(value, ","))
        return Value(std::move(*text));
    const auto* reference = value.get_if<ObjectRef>();
    const auto* native = value.get_if<EngineObject>();
    if (!reference && !native)
        return std::nullopt;
    for (const auto name : names) {
        std::optional<Value> given;
        if (const auto* method =
                find_method(reference ? (*reference)->shape->owner() : native->class_of(), name))
            given = method->thunk(value, Args{});
        else if (native) {
            const auto member = native->member(name);
            if (member && member->is<Function>())
                given = call(*member, value, Args{});
            else if (!member && name == "toString")
                return std::nullopt;
        } else if (const auto slot = own_slot(**reference, name)) {
            // The method may replace itself.
            const Value member = (*reference)->slots[*slot];
            if (member.is<Function>())
                given = call(member, value, Args{});
        } else if (name == "toString")
            return std::nullopt; // `Object.prototype.toString`, which gives a string.
        if (given && !given->is<ObjectRef>() && !given->is<EngineObject>() &&
            !given->is<Array<Value>>() && !given->is<Function>())
            return given;
    }
    return std::nullopt;
}
} // namespace detail

/** `Array.prototype.join`; null and undefined elements join as empty strings. */
[[nodiscard]] inline std::string array_join(const Array<Value>& values,
                                            const std::string& separator = ",") {
    return js::array_join(values, separator, [](const Value& element) {
        return is_nullish(element) ? std::string() : to_string(element);
    });
}

/** A nullable DOMString's conversion (`textContent`'s): null and undefined are empty, else ToString. */
[[nodiscard]] inline std::string nullable_dom_string(const Value& value) {
    return is_nullish(value) ? std::string() : to_string(value);
}

/** `Object.prototype.toString.call(value)`. */
[[nodiscard]] inline std::string object_to_string(const Value& value);

/** ToString. */
[[nodiscard]] inline std::string to_string(const Value& value) {
    return value.visit([&](const auto& held) -> std::string {
        using Held = std::decay_t<decltype(held)>;
        if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Hole>)
            return "undefined";
        else if constexpr (std::is_same_v<Held, Null>)
            return "null";
        else if constexpr (std::is_same_v<Held, bool>)
            return held ? "true" : "false";
        else if constexpr (std::is_same_v<Held, double>)
            return js::number_to_string(held);
        else if constexpr (std::is_same_v<Held, std::string>)
            return held;
        else if constexpr (std::is_same_v<Held, BigInt>)
            return held.to_string();
        else if constexpr (std::is_same_v<Held, ObjectRef>) {
            if (is_error(value)) {
                const auto message = detail::own_slot(*held, "message");
                const auto name = detail::own_slot(*held, "name");
                return js::error_to_string(
                    name ? to_string(held->slots[*name])
                         : std::string(detail::library_error_class(held->shape->owner())->name),
                    message ? to_string(held->slots[*message]) : "");
            }
            if (const auto* regexp = std::get_if<RegExpState>(&held->internal))
                return "/" + regexp->source + "/" + regexp->flags;
            if (std::holds_alternative<DateState>(held->internal))
                throw Unsupported("A Date's string form is in local time, which this runtime "
                                  "does not represent.");
            if (const auto given = detail::own_primitive(value, {"toString", "valueOf"}))
                return to_string(*given);
            return std::holds_alternative<ProxyState>(held->internal) ? "[object Object]"
                                                                      : object_to_string(value);
        } else if constexpr (std::is_same_v<Held, EngineObject>) {
            if (held.is_array())
                return to_string(*held.plain());
            if (const auto given = detail::own_primitive(value, {"toString", "valueOf"}))
                return to_string(*given);
            return held.kind() == detail::NativeKind::handle ? "[object Object]"
                                                             : object_to_string(value);
        } else if constexpr (std::is_same_v<Held, Array<Value>>)
            return array_join(held);
        else if constexpr (std::is_same_v<Held, js::Symbol>)
            throw js::NamedError("TypeError", "Cannot convert a Symbol value to a string");
        else
            throw Unsupported("A function's string form is its source text, which this runtime "
                              "does not keep.");
    });
}

/** `String(value)`: ToString, but a symbol's text. */
[[nodiscard]] inline std::string string_call(const Value& value) {
    const auto* symbol = value.get_if<js::Symbol>();
    return symbol ? symbol->to_string() : to_string(value);
}

[[nodiscard]] inline std::string to_string(double value) { return js::number_to_string(value); }
[[nodiscard]] inline std::string to_string(bool value) { return value ? "true" : "false"; }
[[nodiscard]] inline std::string to_string(const BigInt& value) { return value.to_string(); }
/** ToString of a primitive that may be absent, which gives `absent`. */
template <typename T>
[[nodiscard]] std::string optional_to_string(const std::optional<T>& value, const char* absent) {
    if (!value)
        return absent;
    if constexpr (std::is_same_v<T, std::string>)
        return *value;
    else
        return to_string(*value);
}

[[nodiscard]] inline double end_position(const Value& value) {
    return value.is<Undefined>() ? std::numeric_limits<double>::infinity() : to_number(value);
}

namespace detail {
/** A closure's environment: the function a native place holds. */
template <typename T>
inline constexpr bool is_function_environment_v = requires { typename T::js_function; };
template <typename T> struct is_js_function_ref : std::false_type {};
template <typename Sig, typename Kind>
struct is_js_function_ref<js::FunctionRef<Sig, Kind>> : std::true_type {};
template <typename T> inline constexpr bool is_js_function_ref_v = is_js_function_ref<T>::value;

template <typename Left, typename Right>
[[nodiscard]] bool variant_member_equals(const Left& left, const Right& right) {
    if constexpr (std::is_same_v<Left, Undefined> || std::is_same_v<Left, Null>)
        return true;
    else if constexpr (is_native_array<Left>)
        return left.retained_storage() == right.retained_storage();
    else if constexpr (std::is_same_v<Left, js::JsonValue>)
        return left.strict_equals(right);
    else if constexpr (requires { left == right; })
        return left == right;
    else
        return false;
}

template <typename Variant, typename First, typename... Rest>
[[nodiscard]] Variant unbox_variant_impl(const Value& value) {
    if constexpr (std::is_same_v<First, Undefined>) {
        if (value.is<Undefined>())
            return Variant(std::in_place_type<Undefined>);
    } else if constexpr (std::is_same_v<First, Null>) {
        if (value.is<Null>())
            return Variant(std::in_place_type<Null>);
    } else if constexpr (std::is_same_v<First, bool>) {
        if (const auto* found = value.get_if<bool>())
            return Variant(std::in_place_type<bool>, *found);
    } else if constexpr (std::is_same_v<First, double>) {
        if (const auto* found = value.get_if<double>())
            return Variant(std::in_place_type<double>, *found);
    } else if constexpr (std::is_same_v<First, std::string>) {
        if (const auto* found = value.get_if<std::string>())
            return Variant(std::in_place_type<std::string>, *found);
    } else if constexpr (std::is_same_v<First, BigInt>) {
        if (const auto* found = value.get_if<BigInt>())
            return Variant(std::in_place_type<BigInt>, *found);
    }
    if constexpr (sizeof...(Rest) > 0)
        return unbox_variant_impl<Variant, Rest...>(value);
    throw js::NamedError("TypeError", "Value does not match any alternative of native variant.");
}

template <typename Variant> struct VariantUnboxer;
template <typename... Ts> struct VariantUnboxer<std::variant<Ts...>> {
    [[nodiscard]] static std::variant<Ts...> run(const Value& value) {
        return unbox_variant_impl<std::variant<Ts...>, Ts...>(value);
    }
};
} // namespace detail

/** `typeof` on a native tagged variant (`std::variant<...>`). */
template <typename... Ts>
[[nodiscard]] std::string variant_type_of(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> std::string {
            using U = std::decay_t<decltype(item)>;
            if constexpr (std::is_same_v<U, Undefined>)
                return "undefined";
            else if constexpr (std::is_same_v<U, Null>)
                return "object";
            else if constexpr (std::is_same_v<U, bool>)
                return "boolean";
            else if constexpr (std::is_same_v<U, double>)
                return "number";
            else if constexpr (std::is_same_v<U, std::string>)
                return "string";
            else if constexpr (std::is_same_v<U, BigInt>)
                return "bigint";
            else if constexpr (std::is_same_v<U, js::JsonValue>)
                return item.type_of();
            else if constexpr (detail::is_function_environment_v<U> ||
                               detail::is_js_function_ref_v<U>)
                return "function";
            else
                return "object";
        },
        value);
}

/** Truthiness of a native tagged variant (`std::variant<...>`). */
template <typename... Ts> [[nodiscard]] bool variant_truthy(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> bool {
            using U = std::decay_t<decltype(item)>;
            if constexpr (std::is_same_v<U, Undefined> || std::is_same_v<U, Null>)
                return false;
            else if constexpr (std::is_same_v<U, bool>)
                return item;
            else if constexpr (std::is_same_v<U, double>)
                return item != 0.0 && item == item;
            else if constexpr (std::is_same_v<U, std::string>)
                return !item.empty();
            else if constexpr (std::is_same_v<U, BigInt>)
                return !item.is_zero();
            else if constexpr (std::is_same_v<U, js::JsonValue>)
                return item.truthy();
            else if constexpr (js::is_ref_v<U>)
                return static_cast<bool>(item);
            else
                return true;
        },
        value);
}

/** `Array.isArray` on a native tagged variant (`std::variant<...>`). */
template <typename... Ts> [[nodiscard]] bool variant_is_array(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> bool {
            using U = std::decay_t<decltype(item)>;
            if constexpr (detail::is_native_array<U>)
                return true;
            else if constexpr (std::is_same_v<U, js::JsonValue>)
                return item.is_array();
            else
                return false;
        },
        value);
}

/** `ToNumber` on a native tagged variant of primitives. */
template <typename... Ts> [[nodiscard]] double variant_to_number(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> double {
            using U = std::decay_t<decltype(item)>;
            if constexpr (requires { js::held_number(item); })
                return js::held_number(item);
            else if constexpr (std::is_same_v<U, std::string>)
                return to_number(Value(item));
            else if constexpr (std::is_same_v<U, BigInt>)
                throw js::NamedError("TypeError", "Cannot convert a BigInt value to a number");
            else if constexpr (std::is_same_v<U, js::JsonValue>)
                return item.to_number();
            else
                return std::numeric_limits<double>::quiet_NaN();
        },
        value);
}

/** `ToString` on a native tagged variant of primitives. */
template <typename... Ts>
[[nodiscard]] std::string variant_to_string(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> std::string {
            using U = std::decay_t<decltype(item)>;
            if constexpr (std::is_same_v<U, Undefined>)
                return "undefined";
            else if constexpr (std::is_same_v<U, Null>)
                return "null";
            else if constexpr (std::is_same_v<U, std::string>)
                return item;
            else if constexpr (std::is_same_v<U, double>)
                return js::number_to_string(item);
            else if constexpr (std::is_same_v<U, bool>)
                return item ? "true" : "false";
            else if constexpr (std::is_same_v<U, BigInt>)
                return item.to_string();
            else if constexpr (std::is_same_v<U, js::JsonValue>)
                return item.to_string();
            else
                return "[object Object]";
        },
        value);
}

/** Extracts alternative `Target` from a narrowed native variant; throws TypeError if mismatched. */
template <typename Target, typename... Ts>
[[nodiscard]] Target variant_as(const std::variant<Ts...>& value, const char* site) {
    if (const auto* found = std::get_if<Target>(&value))
        return *found;
    throw js::NamedError("TypeError", std::string("Unexpected variant member at ") + site);
}

/** Extracts `std::optional<Target>` from a native variant (`null` or `undefined` as absent). */
template <typename Target, typename... Ts>
[[nodiscard]] std::optional<Target> variant_as_optional(const std::variant<Ts...>& value, bool null,
                                                        const char* site) {
    if (const auto* found = std::get_if<Target>(&value))
        return *found;
    if (null) {
        if constexpr ((std::is_same_v<Ts, Null> || ...))
            if (std::holds_alternative<Null>(value))
                return std::nullopt;
    } else {
        if constexpr ((std::is_same_v<Ts, Undefined> || ...))
            if (std::holds_alternative<Undefined>(value))
                return std::nullopt;
    }
    throw js::NamedError("TypeError", std::string("Unexpected variant member at ") + site);
}

/** Widens a native variant into a superset `TargetVariant`. */
template <typename TargetVariant, typename... Ts>
[[nodiscard]] TargetVariant variant_widen(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> TargetVariant {
            using U = std::decay_t<decltype(item)>;
            return TargetVariant(std::in_place_type<U>, item);
        },
        value);
}

/** Narrows a native variant into a subset `TargetVariant`; throws TypeError on mismatch. */
template <typename TargetVariant, typename... Ts>
[[nodiscard]] TargetVariant variant_narrow(const std::variant<Ts...>& value, const char* site) {
    return std::visit(
        [site](const auto& item) -> TargetVariant {
            using U = std::decay_t<decltype(item)>;
            if constexpr (std::is_constructible_v<TargetVariant, std::in_place_type_t<U>, const U&>)
                return TargetVariant(std::in_place_type<U>, item);
            else
                throw js::NamedError("TypeError",
                                     std::string("Unexpected variant member at ") + site);
        },
        value);
}

/** Boxes a primitive native tagged variant into a `Value`. */
template <typename... Ts>
    requires((HeldUnboxed<Ts> || std::is_same_v<Ts, Undefined> || std::is_same_v<Ts, Null>) && ...)
[[nodiscard]] Value box_variant(const std::variant<Ts...>& value) {
    return std::visit(
        [](const auto& item) -> Value {
            using U = std::decay_t<decltype(item)>;
            if constexpr (std::is_same_v<U, Undefined>)
                return Value();
            else if constexpr (std::is_same_v<U, Null>)
                return Value(Null{});
            else
                return box(item);
        },
        value);
}

/** Unboxes a `Value` into a primitive native tagged variant. */
template <typename TargetVariant> [[nodiscard]] TargetVariant unbox_variant(const Value& value) {
    return detail::VariantUnboxer<TargetVariant>::run(value);
}

/** Strict equality (`===`) between two native tagged variants of the same type. */
template <typename... Ts>
[[nodiscard]] bool variant_strict_equals(const std::variant<Ts...>& left,
                                         const std::variant<Ts...>& right) {
    if (left.index() != right.index())
        return false;
    return std::visit(
        [&right](const auto& a) -> bool {
            using U = std::decay_t<decltype(a)>;
            return detail::variant_member_equals(a, std::get<U>(right));
        },
        left);
}

/** Strict equality (`===`) between a native tagged variant and one of its member types. */
template <typename Member, typename Other, typename... Ts>
[[nodiscard]] bool variant_equals_member(const std::variant<Ts...>& value, const Other& member) {
    if constexpr ((std::is_same_v<Ts, Member> || ...)) {
        if (const auto* found = std::get_if<Member>(&value))
            return detail::variant_member_equals(*found, member);
    }
    return false;
}

/** `Number.isFinite`, `Number.isNaN`, `Number.isInteger`, `Number.isSafeInteger`: no conversion. */
[[nodiscard]] inline bool number_is_finite(double value) noexcept { return std::isfinite(value); }
[[nodiscard]] inline bool number_is_finite(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && std::isfinite(*number);
}
[[nodiscard]] inline bool number_is_nan(double value) noexcept { return std::isnan(value); }
[[nodiscard]] inline bool number_is_nan(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && std::isnan(*number);
}
[[nodiscard]] inline bool number_is_integer(double value) noexcept {
    return js::number_is_integer(value);
}
[[nodiscard]] inline bool number_is_integer(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && js::number_is_integer(*number);
}
[[nodiscard]] inline bool number_is_safe_integer(double value) noexcept {
    return js::number_is_safe_integer(value);
}
[[nodiscard]] inline bool number_is_safe_integer(const Value& value) {
    const auto* number = value.get_if<double>();
    return number && js::number_is_safe_integer(*number);
}
/** The global `isFinite` and `isNaN`: of the value's ToNumber. */
[[nodiscard]] inline bool is_finite(double value) noexcept { return std::isfinite(value); }
[[nodiscard]] inline bool is_finite(const Value& value) { return std::isfinite(to_number(value)); }
[[nodiscard]] inline bool is_nan(double value) noexcept { return std::isnan(value); }
[[nodiscard]] inline bool is_nan(const Value& value) { return std::isnan(to_number(value)); }
/** `Array.isArray`. */
[[nodiscard]] inline bool is_array(const Value& value) {
    if (const auto* object = value.get_if<EngineObject>())
        return object->is_array();
    return value.is<Array<Value>>();
}

namespace detail {
/** A ToPrimitive operand of `+` and the relational operators. */
[[nodiscard]] inline Value primitive(const Value& value) {
    if (auto given = own_primitive(value, {"valueOf", "toString"}))
        return std::move(*given);
    if (value.is<ObjectRef>() || value.is<Array<Value>>() || value.is<Function>() ||
        value.is<EngineObject>())
        return Value(to_string(value));
    return value;
}

[[noreturn]] inline void mixed_bigint() {
    throw js::NamedError("TypeError",
                         "Cannot mix BigInt and other types, use explicit conversions");
}
} // namespace detail

/** `left + right`. */
[[nodiscard]] inline Value add(const Value& left, const Value& right) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    if (l.is<std::string>() || r.is<std::string>())
        return Value(js::concat(to_string(l), to_string(r)));
    const auto* lb = l.get_if<BigInt>();
    const auto* rb = r.get_if<BigInt>();
    if (lb && rb)
        return Value(*lb + *rb);
    if (lb || rb)
        detail::mixed_bigint();
    return Value(to_number(l) + to_number(r));
}

/** `-`, `*`, `/`, `%` and `**` over dynamic operands: BigInt with BigInt, else numbers. */
template <typename Numbers, typename BigInts>
[[nodiscard]] Value arithmetic(const Value& left, const Value& right, Numbers numbers,
                               BigInts bigints) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    const auto* lb = l.get_if<BigInt>();
    const auto* rb = r.get_if<BigInt>();
    if (lb && rb)
        return Value(bigints(*lb, *rb));
    if (lb || rb)
        detail::mixed_bigint();
    return Value(numbers(to_number(l), to_number(r)));
}

/** `<`, `<=`, `>`, `>=` over strings: UTF-16 code unit order. */
[[nodiscard]] inline bool string_less(const std::string& left, const std::string& right) {
    return js::string_code_units(left) < js::string_code_units(right);
}

/** IsLessThan: empty where an operand is NaN (`undefined` in the specification). */
[[nodiscard]] inline std::optional<bool> less_than(const Value& left, const Value& right) {
    const Value l = detail::primitive(left), r = detail::primitive(right);
    const auto* ls = l.get_if<std::string>();
    const auto* rs = r.get_if<std::string>();
    if (ls && rs)
        return string_less(*ls, *rs);
    const auto* lb = l.get_if<BigInt>();
    const auto* rb = r.get_if<BigInt>();
    if (lb && rb)
        return *lb < *rb;
    if (lb || rb)
        throw Unsupported("Comparing a BigInt with another type is not represented.");
    const double a = to_number(l), b = to_number(r);
    if (std::isnan(a) || std::isnan(b))
        return std::nullopt;
    return a < b;
}

[[nodiscard]] inline bool less(const Value& left, const Value& right) {
    return less_than(left, right).value_or(false);
}
[[nodiscard]] inline bool greater(const Value& left, const Value& right) {
    return less_than(right, left).value_or(false);
}
[[nodiscard]] inline bool less_equal(const Value& left, const Value& right) {
    const auto result = less_than(right, left);
    return result.has_value() && !*result;
}
[[nodiscard]] inline bool greater_equal(const Value& left, const Value& right) {
    const auto result = less_than(left, right);
    return result.has_value() && !*result;
}

/** `==`. */
[[nodiscard]] inline bool loose_equals(const Value& left, const Value& right) {
    if (left.tag() == right.tag())
        return left == right;
    if (is_nullish(left) || is_nullish(right))
        return is_nullish(left) && is_nullish(right);
    if (left.is<bool>())
        return loose_equals(Value(to_number(left)), right);
    if (right.is<bool>())
        return loose_equals(left, Value(to_number(right)));
    const bool left_primitive = left.is<double>() || left.is<std::string>() || left.is<BigInt>();
    const bool right_primitive =
        right.is<double>() || right.is<std::string>() || right.is<BigInt>();
    if (left_primitive && right_primitive) {
        if (left.is<BigInt>() || right.is<BigInt>())
            throw Unsupported("Loose equality of a BigInt with another type is not represented.");
        return to_number(left) == to_number(right);
    }
    if (left_primitive)
        return loose_equals(left, detail::primitive(right));
    if (right_primitive)
        return loose_equals(detail::primitive(left), right);
    return false;
}

// ── calls ─────────────────────────────────────────────────────────────

/** A call of a function value with its receiver (`this`) and its arguments. */
[[nodiscard]] inline Value call(const Value& callee, const Value& self, Args arguments) {
    const auto* function = callee.get_if<Function>();
    if (!function)
        throw js::NamedError("TypeError", type_of(callee) + " is not a function");
    return (*function)(self, arguments);
}

namespace detail {
/** Argument adaptation: pass each native argument boxed as a `Value`. */
struct BoxArguments {};
/** Argument adaptation: discard native arguments and invoke with none. */
struct DiscardArguments {};
} // namespace detail

/**
 * A program's function value the engine or host calls back with `Args`,
 * adapting arguments via `Convert` and converting the return value to `Return`.
 * Traces `function` (and `convert`, when traceable) so callbacks holding it
 * keep its closure alive.
 */
template <typename Signature, typename Convert = detail::BoxArguments> struct ProgramCallable;

template <typename Return, typename... Args, typename Convert>
struct ProgramCallable<Return(Args...), Convert> {
    static_assert(std::is_void_v<Return> || std::is_same_v<Return, double> ||
                      std::is_same_v<Return, bool>,
                  "Unsupported program callback return type.");
    Value function;
    BBLITE_NO_UNIQUE_ADDRESS Convert convert{};

    Return operator()(Args... arguments) const {
        if constexpr (std::is_same_v<Convert, detail::BoxArguments>) {
            if constexpr (sizeof...(Args) == 0) {
                return finish(call(function, Value(), ir::Args{}));
            } else {
                const std::array<Value, sizeof...(Args)> packed{Value(arguments)...};
                return finish(call(function, Value(), packed));
            }
        } else if constexpr (std::is_same_v<Convert, detail::DiscardArguments>) {
            (static_cast<void>(arguments), ...);
            return finish(call(function, Value(), ir::Args{}));
        } else {
            const std::array<Value, 1> packed{convert(arguments...)};
            return finish(call(function, Value(), packed));
        }
    }

    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(function);
        if constexpr (js::gc_traceable<Convert>)
            visitor(convert);
    }

private:
    static Return finish(const Value& result) {
        if constexpr (std::is_void_v<Return>)
            static_cast<void>(result);
        else if constexpr (std::is_same_v<Return, double>)
            return to_number(result);
        else
            return truthy(result);
    }
};

/** A program's function value the engine calls back with `Args`, as values. */
template <typename... Args> using ProgramCallback = ProgramCallable<void(Args...)>;

namespace detail {
inline thread_local std::uint64_t next_event_dispatch_generation = 0;
/** What the methods of an event object do to the native event it stands for. */
struct EventOperations {
    void (*prevent_default)(const void* event);
    void (*stop_propagation)(const void* event);
    void (*stop_immediate_propagation)(const void* event);
    Value (*path)(const void* event, const Value& object);
};
/** A dispatch under way, and the event object made for it (`event_object`), if any. */
struct ActiveEventDispatch {
    std::uint64_t generation;
    Value object{};
    const void* event = nullptr;
    const EventOperations* operations = nullptr;
};
inline thread_local std::vector<ActiveEventDispatch> active_event_dispatches;
/** The innermost dispatch's generation; 0 outside any. */
[[nodiscard]] inline std::uint64_t current_event_dispatch() {
    return active_event_dispatches.empty() ? 0 : active_event_dispatches.back().generation;
}

[[nodiscard]] inline bool event_dispatch_is_active(std::uint64_t generation) {
    if (generation == 0)
        return true;
    return std::ranges::any_of(active_event_dispatches, [&](const ActiveEventDispatch& dispatch) {
        return dispatch.generation == generation;
    });
}

#if BBLITE_WEB_OBJECTS
// A synchronous synthetic dispatch passes the original JS object to every
// listener. Nested dispatches restore this pair before the outer one resumes.
inline thread_local std::pair<const void*, const Value*> constructed_event{};
#endif

template <typename Event, typename Convert>
[[nodiscard]] Value listener_argument(Event& event, const Convert& convert) {
#if BBLITE_WEB_OBJECTS
    if constexpr (requires { event.dom.get(); }) {
        if (constructed_event.second && event.dom.get() == constructed_event.first)
            return *constructed_event.second;
    }
#endif
    return convert(event);
}

struct EventDispatchScope {
    std::uint64_t generation;
    EventDispatchScope() : generation(++next_event_dispatch_generation) {
        active_event_dispatches.push_back({generation});
    }
    ~EventDispatchScope() {
        const auto ended =
            std::ranges::find(active_event_dispatches.rbegin(), active_event_dispatches.rend(),
                              generation, &ActiveEventDispatch::generation);
        if (ended == active_event_dispatches.rend())
            return;
        // Released once the list no longer holds it.
        const Value object = std::move(ended->object);
        active_event_dispatches.erase(std::next(ended).base());
    }
};
inline bool (*abort_signal_hook)(const Value& signal, std::function<void()> on_abort) = nullptr;
} // namespace detail

/** A DOM or worker listener that reads its event as `Convert` adapts it, with a live-dispatch guard. */
template <typename Event, typename Convert> struct EventReadingListener {
    Value function;
    std::remove_cv_t<Convert> convert;

    void operator()(Event& event) const {
        detail::EventDispatchScope scope;
        static_cast<void>(call(function, Value(), Args{detail::listener_argument(event, convert)}));
    }

    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(function);
        if constexpr (js::gc_traceable<std::remove_cv_t<Convert>>)
            visitor(convert);
    }
};

/** A native closure listener reading its event, with active dispatch scope. */
template <typename Event, typename Convert> struct NativeEventReadingListener {
    js::Callback<void(Value)> callback;
    std::remove_cv_t<Convert> convert;

    void operator()(Event& event) const {
        detail::EventDispatchScope scope;
        callback(detail::listener_argument(event, convert));
    }

    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(callback);
        if constexpr (js::gc_traceable<std::remove_cv_t<Convert>>)
            visitor(convert);
    }
};

/** A native closure predicate reading its event, with active dispatch scope. */
template <typename Event, typename Convert> struct NativeEventPredicate {
    js::Callback<bool(Value)> callback;
    std::remove_cv_t<Convert> convert;

    bool operator()(Event& event) const {
        const detail::EventDispatchScope scope;
        return callback(convert(event));
    }

    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(callback);
        if constexpr (js::gc_traceable<std::remove_cv_t<Convert>>)
            visitor(convert);
    }
};

/** A native closure callback receiving a converted native event record. */
template <typename Event, typename Convert> struct NativeEventCallback {
    js::Callback<void(Value)> callback;
    std::remove_cv_t<Convert> convert;

    void operator()(Event& event) const { callback(convert(event)); }

    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(callback);
        if constexpr (js::gc_traceable<std::remove_cv_t<Convert>>)
            visitor(convert);
    }
};

/** A frame callback (`onBeforeRender`'s): called each frame with its delta in milliseconds. */
[[nodiscard]] inline js::Callback<void(double)> frame_callback(Value function) {
    return js::Callback<void(double)>(ProgramCallback<double>{std::move(function)});
}

namespace detail {
/**
 * A function value running native code: `body(captured, arguments)`.
 * `captured` is a tuple the function's environment holds (and traces).
 */
template <typename Captured, typename Body>
[[nodiscard]] Value native_function(Captured captured, Body) {
    static_assert(std::is_empty_v<Body>, "A native function's body captures nothing.");
    return Value(Function(js::make_closure(std::move(captured),
                                           [](auto& environment, Value, Args arguments) -> Value {
                                               return Body{}(environment, arguments);
                                           })));
}

/** `callback_value`'s body: its callback, called with no argument. */
struct CallWithoutArguments {
    Value operator()(auto& environment, Args) const {
        std::get<0>(environment)();
        return Value();
    }
};
} // namespace detail

/** A native `js::Callback<void()>` (a control's detach, a task's `dispose`) as a function value, called with no argument. */
[[nodiscard]] inline Value callback_value(js::Callback<void()> callback) {
    return detail::native_function(std::tuple{std::move(callback)}, detail::CallWithoutArguments{});
}

/** A callback the engine calls later with no argument (`onSceneDispose`'s). */
[[nodiscard]] inline js::Callback<void()> void_callback(Value function) {
    return js::Callback<void()>(ProgramCallback<>{std::move(function)});
}

/**
 * A program function the host calls for a number with no argument: a getter
 * (`Object.defineProperty`'s `get`), a `Math.random` replacement a native set draws from.
 */
[[nodiscard]] inline js::Callback<double()> number_callback(Value function) {
    return js::Callback<double()>(ProgramCallable<double()>{std::move(function)});
}

/** A program function of one number the engine calls for a number (an easing). */
[[nodiscard]] inline js::Callback<double(double)> easing_callback(Value function) {
    return js::Callback<double(double)>(ProgramCallable<double(double)>{std::move(function)});
}

/** A predicate the engine calls later with no argument (a camera deferral's). */
[[nodiscard]] inline js::Callback<bool()> predicate_callback(Value function) {
    return js::Callback<bool()>(ProgramCallable<bool()>{std::move(function)});
}

/** A predicate the engine calls with its event (a camera deferral's `shouldHandlePointerDown`). */
template <typename Event, typename Convert>
[[nodiscard]] js::Callback<bool(const Event&)> event_predicate(Value function, Convert convert) {
    return js::Callback<bool(const Event&)>(NativeEventPredicate<const Event, Convert>{
        js::Callback<bool(Value)>(ProgramCallable<bool(Value)>{std::move(function)}),
        std::move(convert)});
}

/**
 * An event callback (`onPhysicsCollision`'s): called with each native event
 * record, which `convert` makes the value the program's function takes.
 */
template <typename Event, typename Convert>
[[nodiscard]] std::function<void(const Event&)> event_callback(Value function, Convert convert) {
    return ProgramCallable<void(const Event&), Convert>{std::move(function), std::move(convert)};
}

/** A timer's task on the engine's queues: called with no argument. */
[[nodiscard]] inline std::function<void()> task_callback(Value function) {
    return ProgramCallback<>{std::move(function)};
}

/**
 * A DOM listener (`addEventListener`'s): the program's function, which
 * emission admits only where it declares no parameter, so it is called
 * without its event.
 */
template <typename Event>
[[nodiscard]] js::Callback<void(const Event&)> event_listener(Value listener) {
    return js::Callback<void(const Event&)>(
        ProgramCallable<void(const Event&), detail::DiscardArguments>{std::move(listener)});
}

/** `listener` as a DOM family's callback reading its event, called with it as `convert` makes it. */
template <typename Event, typename Convert>
[[nodiscard]] js::Callback<void(const Event&)> event_reading_listener(Value listener,
                                                                      Convert convert) {
    return js::Callback<void(const Event&)>(
        EventReadingListener<const Event, Convert>{std::move(listener), std::move(convert)});
}

/** A native closure DOM listener reading its event via `convert`. */
template <typename Event, typename Convert>
[[nodiscard]] js::Callback<void(const Event&)>
native_event_reading_listener(js::Callback<void(Value)> callback, Convert convert) {
    return js::Callback<void(const Event&)>(
        NativeEventReadingListener<const Event, Convert>{std::move(callback), std::move(convert)});
}

/** A native closure event predicate reading its event via `convert`. */
template <typename Event, typename Convert>
[[nodiscard]] js::Callback<bool(const Event&)>
native_event_predicate(js::Callback<bool(Value)> callback, Convert convert) {
    return js::Callback<bool(const Event&)>(
        NativeEventPredicate<const Event, Convert>{std::move(callback), std::move(convert)});
}

/** A native closure event callback receiving its event via `convert`. */
template <typename Event, typename Convert>
[[nodiscard]] std::function<void(const Event&)>
native_event_callback(js::Callback<void(Value)> callback, Convert convert) {
    return NativeEventCallback<const Event, Convert>{std::move(callback), std::move(convert)};
}

/**
 * An event's method (`preventDefault`) as the function value its listener
 * calls during the dispatch; calls after dispatch safely no-op per DOM spec.
 */
template <typename Event>
[[nodiscard]] Value event_method(const Event& event, void (*method)(const Event&)) {
    return Value(Function(js::make_closure(
        std::tuple<const Event*, void (*)(const Event&), std::uint64_t>{
            &event, method, detail::current_event_dispatch()},
        [](auto& environment, Value, Args) -> Value {
            if (detail::event_dispatch_is_active(std::get<2>(environment)))
                std::get<1>(environment)(*std::get<0>(environment));
            return Value();
        })));
}

template <typename Event>
[[nodiscard]] Value event_value_method(const Event& event, Value (*method)(const Event&)) {
    return Value(Function(js::make_closure(
        std::tuple<const Event*, Value (*)(const Event&), std::uint64_t>{
            &event, method, detail::current_event_dispatch()},
        [](auto& environment, Value, Args) -> Value {
            if (detail::event_dispatch_is_active(std::get<2>(environment)))
                return std::get<1>(environment)(*std::get<0>(environment));
            return Value(Array<Value>{});
        })));
}

template <typename Event> [[nodiscard]] Value event_composed_path_value(const Event& event);
[[nodiscard]] inline Value get(const Value& object, std::string_view key);
[[nodiscard]] inline const Value& window_object();
[[nodiscard]] Value caught(const std::exception_ptr& error);

namespace detail {
[[nodiscard]] inline Value from_json(const js::JsonValue& json);

/** The dispatch under way of the event object a method is called on; null once it has ended. */
[[nodiscard]] inline const ActiveEventDispatch* dispatch_of(const Value& self);
template <auto Operation> Value event_operation(const Value& self, Args) {
    if (const auto* dispatch = dispatch_of(self))
        (dispatch->operations->*Operation)(dispatch->event);
    return Value();
}
inline Value event_operation_path(const Value& self, Args) {
    const auto* dispatch = dispatch_of(self);
    return dispatch ? dispatch->operations->path(dispatch->event, self) : Value(Array<Value>{});
}
/** The class of the event objects made for a dispatch (`event_object`): Event's methods. */
inline const Class dispatched_event_class{
    "Event",
    nullptr,
    {{"preventDefault", &event_operation<&EventOperations::prevent_default>},
     {"stopPropagation", &event_operation<&EventOperations::stop_propagation>},
     {"stopImmediatePropagation", &event_operation<&EventOperations::stop_immediate_propagation>},
     {"composedPath", &event_operation_path}},
    {},
    nullptr,
    {}};
inline const ActiveEventDispatch* dispatch_of(const Value& self) {
    if (class_of(self) != &dispatched_event_class)
        throw js::NamedError("TypeError", "Illegal invocation");
    const auto dispatch =
        std::ranges::find(active_event_dispatches.rbegin(), active_event_dispatches.rend(), self,
                          &ActiveEventDispatch::object);
    return dispatch == active_event_dispatches.rend() ? nullptr : &*dispatch;
}

/** The shape of an event object made here: its own members, over Event's methods. */
[[nodiscard]] inline const Shape& event_shape(std::initializer_list<std::string_view> own) {
    const Shape* shape = &Shape::root(&dispatched_event_class);
    for (const auto key : own)
        shape = &shape->with(key);
    return *shape;
}

/** `composedPath` of an event whose dispatch crosses its target alone. */
struct TargetPath {
    template <typename Event>
    [[nodiscard]] static Array<Value> of(const Event&, const Value& object) {
        return Array<Value>{get(object, "target")};
    }
};
/** `composedPath` of an event that has its DOM state. */
struct DomPath {
    template <typename Event> [[nodiscard]] static Value of(const Event& event, const Value&) {
        return event_composed_path_value(event);
    }
};
/** `composedPath` of an event of the window. */
struct WindowPath {
    template <typename Event> [[nodiscard]] static Array<Value> of(const Event&, const Value&) {
        return Array<Value>{window_object()};
    }
};

template <typename Path, typename Event>
inline constexpr EventOperations event_operations{
    [](const void* event) { static_cast<const Event*>(event)->prevent_default(); },
    [](const void* event) { static_cast<const Event*>(event)->stop_propagation(); },
    [](const void* event) { static_cast<const Event*>(event)->stop_immediate_propagation(); },
    [](const void* event, const Value& object) {
        return Value(Path::of(*static_cast<const Event*>(event), object));
    }};

/**
 * The event object of the innermost dispatch, of `shape` (`event_shape`) and its members
 * `own`: Event's methods act on `event` until the dispatch ends; `Path` is its
 * `composedPath`.
 */
template <typename Path = TargetPath, typename Event, typename... Own>
[[nodiscard]] Value event_object(const Shape& shape, const Event& event, Own&&... own) {
    if (active_event_dispatches.empty())
        throw std::logic_error("An event object is made during its event's dispatch.");
    Value object = make_object(shape, {std::forward<Own>(own)...});
    auto& dispatch = active_event_dispatches.back();
    dispatch.object = object;
    dispatch.event = &event;
    dispatch.operations = &event_operations<Path, Event>;
    return object;
}
} // namespace detail

/** A custom event (`CustomEvent`) as the program reads it: its type and its detail. */
template <typename Event> [[nodiscard]] Value custom_event_value(const Event& event) {
    static const Shape& shape = detail::event_shape({"type", "detail"});
    return detail::event_object<detail::DomPath>(shape, event, Value(event.dom->type),
                                                 detail::from_json(event.detail()));
}

/** `listener` as a custom event's callback, called with the event (`custom_event_value`). */
template <typename Event>
[[nodiscard]] js::Callback<void(const Event&)> custom_event_listener(Value listener) {
    const auto convert = [](const Event& event) { return custom_event_value(event); };
    return js::Callback<void(const Event&)>(
        EventReadingListener<const Event, decltype(convert)>{std::move(listener), convert});
}

template <typename Event>
[[nodiscard]] js::Callback<void(const Event&)>
native_custom_event_listener(js::Callback<void(Value)> callback) {
    const auto convert = [](const Event& event) { return custom_event_value(event); };
    return js::Callback<void(const Event&)>(
        NativeEventReadingListener<const Event, decltype(convert)>{std::move(callback), convert});
}

/**
 * A window error (`ErrorEvent`) or rejection (`PromiseRejectionEvent`) as
 * the program reads it: its type, and the value thrown as its error (with
 * its message and an unknown location) or as its reason.
 */
template <typename Event>
[[nodiscard]] Value application_error_value(const Event& event, bool rejection) {
    if (rejection) {
        static const Shape& shape = detail::event_shape({"type", "reason"});
        return detail::event_object<detail::WindowPath>(
            shape, event, Value(std::string("unhandledrejection")), caught(event.error));
    }
    static const Shape& shape =
        detail::event_shape({"type", "message", "error", "filename", "lineno", "colno"});
    return detail::event_object<detail::WindowPath>(shape, event, Value(std::string("error")),
                                                    Value(event.message), caught(event.error),
                                                    Value(std::string()), Value(0.0), Value(0.0));
}

/** `listener` as the window's error or rejection callback, called with the event (`application_error_value`). */
template <typename Event>
[[nodiscard]] js::Callback<void(Event&)> application_error_listener(Value listener,
                                                                    bool rejection) {
    const auto convert = [rejection](const Event& event) {
        return application_error_value(event, rejection);
    };
    return js::Callback<void(Event&)>(
        EventReadingListener<Event, decltype(convert)>{std::move(listener), convert});
}

template <typename Event>
[[nodiscard]] js::Callback<void(Event&)>
native_application_error_listener(js::Callback<void(Value)> callback, bool rejection) {
    const auto convert = [rejection](const Event& event) {
        return application_error_value(event, rejection);
    };
    return js::Callback<void(Event&)>(
        NativeEventReadingListener<Event, decltype(convert)>{std::move(callback), convert});
}

/** A DOM listener's identity, its function's: a second addition of it is a duplicate. */
[[nodiscard]] inline std::size_t listener_identity(const Value& listener) {
    const auto* function = listener.get_if<Function>();
    if (!function)
        throw Unsupported("A DOM listener that is no function is not represented.");
    return function->identity();
}

/** The function value a read of a class method yields: one per method, so it keeps one identity. */
[[nodiscard]] inline Value method_value(const Method& method) {
    struct MethodValueTable {
        std::map<const Method*, Value> made;
    };
    auto& made = js::realm_scratch<MethodValueTable>().made;
    auto found = made.find(&method);
    if (found == made.end()) {
        const MethodThunk thunk = method.thunk;
        found =
            made.emplace(&method, Value(Function(js::make_closure(
                                      std::tuple<MethodThunk>{thunk},
                                      [](auto& environment, Value self, Args arguments) -> Value {
                                          return std::get<0>(environment)(self, arguments);
                                      }))))
                .first;
    }
    return found->second;
}

// ── property access ───────────────────────────────────────────────────

/**
 * Whether the code writing is strict (a module, a class body, under "use
 * strict"): a failed write throws there and is ignored in sloppy code. The
 * specification's own operations write strictly (`Set(O, P, V, true)`).
 */
enum class Strictness : bool { sloppy, strict };

inline const Class arguments_class{"Arguments", nullptr, {}, {}, nullptr, {}};
/** Whether `object` is a function's `arguments` (`make_arguments`). */
[[nodiscard]] inline bool is_arguments(const Object& object) {
    return object.shape->owner() == &arguments_class;
}

/** `Object.prototype.toString.call(value)` (`[object ...]`), of a value it has a tag for. */
[[nodiscard]] inline std::string object_to_string(const Value& value) {
    if (value.is<Undefined>())
        return "[object Undefined]";
    if (value.is<Null>())
        return "[object Null]";
    if (value.is<bool>())
        return "[object Boolean]";
    if (value.is<double>())
        return "[object Number]";
    if (value.is<std::string>())
        return "[object String]";
    if (value.is<js::Symbol>())
        return "[object Symbol]";
    if (value.is<BigInt>())
        return "[object BigInt]";
    if (is_array(value))
        return "[object Array]";
    if (value.is<Function>())
        return "[object Function]";
    if (is_error(value))
        return "[object Error]";
    if (const auto* native = value.get_if<EngineObject>()) {
        if (const Value* view = native->typed_view())
            return object_to_string(*view);
        switch (native->kind()) {
        case detail::NativeKind::map:
            return "[object Map]";
        case detail::NativeKind::set:
            return "[object Set]";
        case detail::NativeKind::handle:
            throw Unsupported("An engine object's Object.prototype.toString is not represented.");
        default:
            return "[object Object]";
        }
    }
    // A built-in's instance, which holds an internal slot, is tagged by its class; a program's
    // class that extends one inherits the tag.
    const Object& object = **value.get_if<ObjectRef>();
    if (object.internal.index() == 0)
        return is_arguments(object) ? "[object Arguments]" : "[object Object]";
    const Class* cls = object.shape->owner();
    if (!cls || std::holds_alternative<ProxyState>(object.internal) ||
        std::holds_alternative<IteratorState>(object.internal))
        throw Unsupported("This object's Object.prototype.toString is not represented.");
    while (cls->base)
        cls = cls->base;
    return "[object " + std::string(cls->name) + "]";
}

/** Whether `key` is `value`'s own property (`has_own`, with the keys). */
[[nodiscard]] inline bool has_own(const Value& value, const std::string& key);

namespace detail {
/** A write that fails (a frozen target, a primitive's property): a TypeError in strict code, ignored in sloppy code. */
inline void failed_write(Strictness strictness, const std::string& message) {
    if (strictness == Strictness::strict)
        throw js::NamedError("TypeError", message);
}

/** Whether an array about to be written is one `Object.freeze` froze; a TypeError for a scene's list, whose operations alone write it. */
[[nodiscard]] inline bool frozen(const Array<Value>& values) {
    const ArrayWrites writes = values.retained_storage()->writes;
    if (writes > ArrayWrites::frozen) [[unlikely]]
        throw js::NamedError(
            "TypeError",
            std::string("Cannot write ") +
                (writes == ArrayWrites::scene_meshes ? "scene.meshes" : "scene.lights") +
                ": addToScene and removeFromScene alone change it");
    return writes == ArrayWrites::frozen;
}
} // namespace detail

namespace detail {
[[noreturn]] inline void nullish_property(const Value& object, std::string_view key,
                                          const char* verb) {
    throw js::NamedError("TypeError", "Cannot " + std::string(verb) + " properties of " +
                                          to_string(object) + " (" + verb + "ing '" +
                                          std::string(key) + "')");
}

/** An array index key: canonical decimal digits. */
[[nodiscard]] inline std::optional<std::size_t> index_key(std::string_view key) {
    if (key.empty() || key.size() > 10 || (key.size() > 1 && key[0] == '0'))
        return std::nullopt;
    std::size_t index = 0;
    for (const char digit : key) {
        if (digit < '0' || digit > '9')
            return std::nullopt;
        index = index * 10 + static_cast<std::size_t>(digit - '0');
    }
    return index;
}

[[noreturn]] inline void unrepresented_member(std::string_view receiver, std::string_view key) {
    throw Unsupported("A read of '" + std::string(key) + "' on " + std::string(receiver) +
                      " is not represented.");
}
/** Refuses a read of a member JavaScript gives a library class's instance and this runtime does not. */
inline void refuse_unrepresented(const Class* cls, std::string_view key) {
    if (const Class* library = find_unrepresented(cls, key))
        unrepresented_member("a " + std::string(library->name), key);
}

/**
 * A key read on a primitive, an array or a function that none of its own
 * properties holds: a member of its prototype (`members`) is not
 * represented; Object.prototype's is its function; any other is undefined.
 */
[[nodiscard]] inline Value prototype_read(const char* receiver,
                                          std::initializer_list<std::string_view> members,
                                          std::string_view key);
template <std::size_t N>
[[nodiscard]] Value prototype_read(const char* receiver,
                                   const std::array<std::string_view, N>& members,
                                   std::string_view key);

/**
 * The members `Array.prototype` names, as `in` finds them. A read of one gives its function
 * (`array_prototype_methods`), or refuses.
 */
inline constexpr std::array<std::string_view, 38> array_prototype_members{
    "at",        "concat",     "copyWithin",     "entries",
    "every",     "fill",       "filter",         "find",
    "findIndex", "findLast",   "findLastIndex",  "flat",
    "flatMap",   "forEach",    "includes",       "indexOf",
    "join",      "keys",       "lastIndexOf",    "map",
    "pop",       "push",       "reduce",         "reduceRight",
    "reverse",   "shift",      "slice",          "some",
    "sort",      "splice",     "toLocaleString", "toReversed",
    "toSorted",  "toSpliced",  "unshift",        "values",
    "with",      "constructor"};

/** What a function has besides the properties a program gives it: its own, and `Function.prototype`'s. */
inline constexpr std::array<std::string_view, 8> function_members{
    "name", "length", "call", "apply", "bind", "toString", "prototype", "constructor"};

/** Whether a property's key is a symbol's: one the program made, or a well-known one as the compiler spells it. */
[[nodiscard]] inline bool is_symbol_key(std::string_view key) {
    return js::Symbol::is_key(key) || key == "@@iterator" || key == "@@asyncIterator";
}

/** What reading an element slot gives: a hole reads undefined. */
[[nodiscard]] inline Value read_slot(const Value& slot) { return slot.is<Hole>() ? Value() : slot; }

/**
 * A member of `Object.prototype` read as a value (`o.toString`): its
 * function, one per name. `toString`, `hasOwnProperty`, `propertyIsEnumerable`
 * and `valueOf` run; calling another refuses.
 */
[[nodiscard]] inline Value object_prototype_member(std::string_view key);

/** `String.prototype[Symbol.iterator]`. */
[[nodiscard]] inline Value string_iterator_function();

/** A key none of an array's own properties holds: `Array.prototype`'s function, or as `prototype_read`. */
[[nodiscard]] inline Value array_prototype_read(std::string_view key);
/** The method `key` names of a native map's or set's class; null where it has none. */
[[nodiscard]] inline const Method* collection_method(NativeKind kind, std::string_view key);

/**
 * A read its own members do not answer: the engine's of an engine handle; for a native array, map
 * or set, its prototype's; for a native object, which knows its members, `Object.prototype`'s, or
 * undefined.
 */
[[nodiscard]] inline Value inherited_member(const EngineObject& object, std::string_view key) {
    if (const auto read = engine_object_reads().get)
        if (auto answered = read(object, key))
            return *std::move(answered);
    if (object.is_array())
        return array_prototype_read(key);
    if (object.is_collection()) {
        if (const auto* method = collection_method(object.kind(), key))
            return method_value(*method);
        if (js::object_prototype_has_property(key))
            return object_prototype_member(key);
    }
    if (const auto has = object.has_member(key))
        return *has ? object_prototype_member(key) : Value();
    dynamic_engine_object("property read of '" + std::string(key) + "'");
}

/** 2^32 - 1 is the length ceiling, never an index (json_property_index). */
[[nodiscard]] inline bool is_array_index(double key) {
    return js::array_has_index(4294967295.0, key);
}

/** An array element; past the end or at a hole, undefined. */
[[nodiscard]] inline Value array_element(const Array<Value>& values, double index) {
    return js::array_has_index(values, index) ? read_slot(values[js::array_index(index)]) : Value();
}

/** An array element write: past the end, the slots between are holes. */
inline void store_element(const Array<Value>& values, double index, const Value& value,
                          Strictness strictness = Strictness::strict) {
    if (frozen(values)) {
        failed_write(strictness, "Cannot assign to read only property '" +
                                     js::number_to_string(index) + "' of object '[object Array]'");
        return;
    }
    if (js::array_has_index(values, index)) {
        if (const auto& mirror = values.retained_storage()->mirror) [[unlikely]] {
            mirror->write(js::array_index(index), value);
            return;
        }
        Value& slot = (*values.retained_storage())[js::array_index(index)];
        if (slot.owns_nothing()) {
            slot = value;
            return;
        }
        // The replaced value may own the array or `value`: it is released
        // last, once nothing of either is used.
        Value stored(value);
        std::swap(slot, stored);
        return;
    }
    // One that mirrors a native array refuses to grow (`js::Array`).
    Array<Value> grown = values;
    Value stored(value);
    const auto position = js::array_length_value(index);
    while (grown.size() < position)
        grown.push_back(Value(Hole{}));
    grown.push_back(std::move(stored));
}

/** The getter and the setter an own accessor's slot holds. */
[[nodiscard]] inline Value accessor_pair(Value get, Value set) {
    return Value(Array<Value>{std::move(get), std::move(set)});
}

/** A read of an own accessor: its getter's result, undefined without one. */
[[nodiscard]] inline Value read_accessor(Value object, Value pair) {
    const auto& halves = *pair.get_if<Array<Value>>();
    return halves[0].is<Function>() ? call(halves[0], object, {}) : Value();
}

/** A write of an own accessor: its setter's call, a TypeError without one. */
inline void write_accessor(Value object, std::string_view key, Value pair, const Value& value,
                           Strictness strictness) {
    const auto& halves = *pair.get_if<Array<Value>>();
    if (!halves[1].is<Function>()) {
        failed_write(strictness, "Cannot set property " + std::string(key) +
                                     " of #<Object> which has only a getter");
        return;
    }
    static_cast<void>(call(halves[1], object, Args{value}));
}

/** A class accessor's run: its getter, or its setter with `value`. */
[[nodiscard]] inline Value read_class_accessor(const Value& object, const Accessor& accessor) {
    return accessor.get ? accessor.get(object, {}) : Value();
}
inline void write_class_accessor(const Value& object, const Accessor& accessor,
                                 const Value& value) {
    if (!accessor.set)
        throw js::NamedError("TypeError", "Cannot set property " + std::string(accessor.name) +
                                              " which has only a getter");
    static_cast<void>(accessor.set(object, Args{value}));
}
} // namespace detail

/** The value of an own property: its slot, or its getter's result for an accessor. */
[[nodiscard]] inline Value own_value(const Value& object, const Object& target,
                                     std::uint32_t slot) {
    return target.shape->properties()[slot].accessor
               ? detail::read_accessor(object, target.slots[slot])
               : target.slots[slot];
}

namespace detail {
/** A property the internal slot of `object` answers: a typed array's elements and length, a Map's size. */
[[nodiscard]] inline std::optional<Value> internal_get(const Value& object, std::string_view key);
/** A write the internal slot of `object` takes (a typed array's element); false where it takes none. */
inline bool internal_set(const Value& object, std::string_view key, const Value& value);
/** A typed array's element count. */
[[nodiscard]] inline std::size_t typed_length(const TypedNumbers& numbers);
/** The class a function value is, if it is one. */
[[nodiscard]] inline const Class* class_of(const Function& function);
/** Whether `key` is an own property a function has of itself: its name, its length, a class's prototype and static members. */
[[nodiscard]] inline bool function_owns(const Function& function, std::string_view key);

} // namespace detail

/** A new object literal of no properties, to add them to. */
[[nodiscard]] inline Value make_literal();

namespace detail {
/**
 * The named properties a program gives an array or a function: an object of
 * their own, none until one is written or `create` asks for it. Its weak key
 * follows the array's storage or the function across copies, and lets a
 * property refer back to its owner without rooting it.
 */
[[nodiscard]] inline Value named_properties(const js::WeakKey& owner, bool create) {
    struct Table {
        std::optional<js::WeakMap<Value>> properties;
    };
    auto& table = js::realm_scratch<Table>().properties;
    if (table) {
        const auto own = table->get(owner);
        if (own.has_value())
            return *own;
    }
    if (!create)
        return Value();
    if (!table)
        table.emplace();
    Value own = make_literal();
    table->set(owner, own);
    return own;
}
[[nodiscard]] inline Value array_properties(const Array<Value>& values, bool create = false) {
    return named_properties(values.retained_storage(), create);
}
[[nodiscard]] inline Value function_properties(const Function& function, bool create = false) {
    return named_properties(function_key(function), create);
}
} // namespace detail

[[nodiscard]] inline Value class_value(const Class& cls);

/**
 * `object.key`, the cached shape's data slot first; then the class chain's
 * accessors, as the prototype chain holds them; then the object's own
 * properties. A missing property is undefined, a class method its function
 * value.
 */
[[nodiscard]] inline Value get(const Value& object, std::string_view key, PropertyCache& cache) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (const auto* hit = cache.find_read(target.shape, key)) {
            if (hit->kind == PropertyCache::Kind::data)
                return target.slots[hit->slot];
            if (hit->kind == PropertyCache::Kind::typed_length) {
                if (const auto* numbers = detail::typed_numbers_of(target.internal))
                    return Value(static_cast<double>(detail::typed_length(*numbers)));
            } else if (target.internal.index() == 0) {
                if (hit->kind == PropertyCache::Kind::own_accessor)
                    return detail::read_accessor(object, target.slots[hit->slot]);
                if (hit->kind == PropertyCache::Kind::absent)
                    return Value();
                if (hit->kind == PropertyCache::Kind::class_accessor) {
                    const Value self = object;
                    return detail::read_class_accessor(self,
                                                       *static_cast<const Accessor*>(hit->target));
                }
                if (hit->kind == PropertyCache::Kind::class_method)
                    return method_value(*static_cast<const Method*>(hit->target));
            }
        }
        if (target.internal.index() != 0)
            if (auto answered = detail::internal_get(object, key)) {
                if (key == shared::accessor_keys::typed::kLength && !target.dictionary &&
                    detail::typed_numbers_of(target.internal))
                    cache.record({target.shape, nullptr, 0, 0, PropertyCache::Kind::typed_length});
                return *answered;
            }
        // An accessor runs program code, which may store over a borrowed
        // receiver (`get_in`): it runs on its own copy.
        if (const auto* accessor = find_accessor(target.shape->owner(), key)) {
            if (target.internal.index() == 0 && !target.shape->is_dictionary())
                cache.record({target.shape, accessor, 0, 0, PropertyCache::Kind::class_accessor});
            const Value self = object;
            return detail::read_class_accessor(self, *accessor);
        }
        if (const auto slot = target.shape->find(key)) {
            const auto& prop = target.shape->properties()[*slot];
            if (prop.accessor) {
                if (target.internal.index() == 0)
                    cache.record({target.shape, nullptr, target.shape->version(), *slot,
                                  PropertyCache::Kind::own_accessor});
                return detail::read_accessor(object, target.slots[*slot]);
            }
            cache.record(
                {target.shape, nullptr, target.shape->version(), *slot, PropertyCache::Kind::data});
            return target.slots[*slot];
        }
        if (const auto* method = find_method(target.shape->owner(), key)) {
            if (target.internal.index() == 0 && !target.shape->is_dictionary())
                cache.record({target.shape, method, 0, 0, PropertyCache::Kind::class_method});
            return method_value(*method);
        }
        // An error's name and message, unless its own, are its library error class's prototype's.
        if (key == "name" || key == "message")
            if (const Class* library = detail::library_error_class(target.shape->owner()))
                return Value(key == "name" ? std::string(library->name) : std::string());
        // An instance's constructor is its class.
        if (key == "constructor" && target.shape->owner() && !is_arguments(target))
            return class_value(*target.shape->owner());
        detail::refuse_unrepresented(target.shape->owner(), key);
        if (js::object_prototype_has_property(key))
            return detail::object_prototype_member(key);
        if (target.internal.index() == 0 && !target.shape->is_dictionary())
            cache.record({target.shape, nullptr, 0, 0, PropertyCache::Kind::absent});
        return Value();
    }
    if (const auto* engine_object = object.get_if<EngineObject>()) {
        if (auto answered = engine_object->member(key))
            return *std::move(answered);
        if (const auto* method = find_method(engine_object->class_of(), key))
            return method_value(*method);
        if (const Value* view = engine_object->typed_view())
            return get(*view, key, cache);
        return detail::inherited_member(*engine_object, key);
    }
    if (is_nullish(object))
        detail::nullish_property(object, key, "read");
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (key == "length")
            return Value(js::array_length(*values));
        if (const auto index = js::json_property_index(key))
            return detail::array_element(*values, static_cast<double>(*index));
        const Value own = detail::array_properties(*values);
        if (const auto* props = own.get_if<ObjectRef>())
            if (const auto slot = (*props)->shape->find(key))
                return own_value(object, **props, *slot);
        return detail::array_prototype_read(key);
    }
    if (const auto* text = object.get_if<std::string>()) {
        if (key == "length")
            return Value(js::string_length(*text));
        if (const auto index = detail::index_key(key)) {
            const auto unit = js::string_index(*text, static_cast<double>(*index));
            return unit.has_value() ? Value(*unit) : Value();
        }
        if (key == "@@iterator")
            return detail::string_iterator_function();
        return detail::prototype_read("a string",
                                      {"at",
                                       "charAt",
                                       "charCodeAt",
                                       "codePointAt",
                                       "concat",
                                       "endsWith",
                                       "includes",
                                       "indexOf",
                                       "lastIndexOf",
                                       "localeCompare",
                                       "match",
                                       "matchAll",
                                       "normalize",
                                       "padEnd",
                                       "padStart",
                                       "repeat",
                                       "replace",
                                       "replaceAll",
                                       "search",
                                       "slice",
                                       "split",
                                       "startsWith",
                                       "substr",
                                       "substring",
                                       "toLocaleLowerCase",
                                       "toLocaleUpperCase",
                                       "toLowerCase",
                                       "toString",
                                       "toUpperCase",
                                       "trim",
                                       "trimEnd",
                                       "trimStart",
                                       "valueOf",
                                       "constructor"},
                                      key);
    }
    if (const auto* function = object.get_if<Function>()) {
        // Its own properties, which the program gave it, first.
        const Value own = detail::function_properties(*function);
        if (const auto* properties = own.get_if<ObjectRef>())
            if (const auto slot = (*properties)->shape->find(key))
                return own_value(object, **properties, *slot);
        // A class's value answers its static methods.
        if (const auto* method = find_static(detail::class_of(*function), key)) {
            if (!method->thunk)
                detail::unrepresented_member("a class", key);
            return method_value(*method);
        }
        return detail::prototype_read("a function", detail::function_members, key);
    }
    if (object.is<BigInt>())
        return detail::prototype_read(
            "a bigint", {"toString", "toLocaleString", "valueOf", "constructor"}, key);
    if (object.is<bool>())
        return detail::prototype_read("a boolean", {"toString", "valueOf", "constructor"}, key);
    if (const auto* symbol = object.get_if<js::Symbol>()) {
        if (key == "description") {
            const auto description = symbol->description();
            return description.has_value() ? Value(*description) : Value();
        }
        return detail::prototype_read("a symbol", {"toString", "valueOf", "constructor"}, key);
    }
    return detail::prototype_read("a number",
                                  {"toExponential", "toFixed", "toLocaleString", "toPrecision",
                                   "toString", "valueOf", "constructor"},
                                  key);
}

/**
 * `object.key` read where no site's cache serves: a cache keeps one key's
 * slot, so the members of an options bag read here, each by its own key.
 */
[[nodiscard]] inline Value get(const Value& object, std::string_view key) {
    PropertyCache cache;
    return get(object, key, cache);
}

namespace detail {
/**
 * Slot of an own property when `target` is an ordinary or class object with
 * no internal-slot interception and no shadowing class accessor; checks
 * `hint_slot` before falling back to `Shape::find`.
 */
[[nodiscard]] inline std::optional<std::uint32_t>
own_property_slot(const Object& target, std::string_view key,
                  std::uint32_t hint_slot = std::numeric_limits<std::uint32_t>::max()) {
    if (target.internal.index() != 0)
        return std::nullopt;
    if (const Class* owner = target.shape->owner())
        if (find_accessor(owner, key))
            return std::nullopt;
    const auto& props = target.shape->properties();
    if (hint_slot < props.size() && props[hint_slot].key == key)
        return hint_slot;
    return target.shape->find(key);
}
} // namespace detail

/**
 * `object.key` for a consumer that reads it at once, in the same full
 * expression (the receiver of another read): a data property the site's
 * cache knows is the object's own slot, borrowed without a copy; any other
 * read is kept in `holder`, a temporary of that full expression.
 */
[[nodiscard]] inline const Value& get_in(const Value& object, std::string_view key,
                                         PropertyCache& cache, Value&& holder = Value()) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (const auto* hit = cache.find_read(target.shape, key)) {
            if (hit->kind == PropertyCache::Kind::data)
                return target.slots[hit->slot];
            if (hit->kind == PropertyCache::Kind::typed_length) {
                if (const auto* numbers = detail::typed_numbers_of(target.internal)) {
                    holder = Value(static_cast<double>(detail::typed_length(*numbers)));
                    return holder;
                }
            } else if (target.internal.index() == 0) {
                if (hit->kind == PropertyCache::Kind::own_accessor) {
                    holder = detail::read_accessor(object, target.slots[hit->slot]);
                    return holder;
                }
                if (hit->kind == PropertyCache::Kind::absent) {
                    static const Value undefined_value;
                    return undefined_value;
                }
            }
        }
        if (const auto found = detail::own_property_slot(target, key)) {
            if (!target.shape->properties()[*found].accessor) {
                cache.record({target.shape, nullptr, target.shape->version(), *found,
                              PropertyCache::Kind::data});
                return target.slots[*found];
            }
            cache.record({target.shape, nullptr, target.shape->version(), *found,
                          PropertyCache::Kind::own_accessor});
            holder = detail::read_accessor(object, target.slots[*found]);
            return holder;
        }
    }
    holder = get(object, key, cache);
    return holder;
}

/** `value.length` of a value held as an array: its element count, read off the array. */
[[nodiscard]] inline double length_of(const Value& value) {
    if (const auto* values = value.get_if<Array<Value>>())
        return js::array_length(*values);
    return unbox<double>(get(value, "length"));
}

/**
 * `object.key` where the analysis proves one layout reaches the site
 * (`IrStorage.field`): an object of that layout's `shape` holds the field
 * in `slot`; another (a flow the analysis missed) is read by key, with no
 * per-site `PropertyCache`.
 */
[[nodiscard]] inline const Value& field_in(const Value& object, const Shape& shape,
                                           std::uint32_t slot, std::string_view key,
                                           Value&& holder = Value()) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (target.shape == &shape)
            return target.slots[slot];
        if (const auto found = detail::own_property_slot(target, key, slot)) {
            if (!target.shape->properties()[*found].accessor)
                return target.slots[*found];
        }
    }
    holder = get(object, key);
    return holder;
}

[[nodiscard]] inline Value field(const Value& object, const Shape& shape, std::uint32_t slot,
                                 std::string_view key) {
    return field_in(object, shape, slot, key);
}

/** `field_in` read as a number, its undefined NaN (`number_or_nan`). */
[[nodiscard]] inline double field_number(const Value& object, const Shape& shape,
                                         std::uint32_t slot, std::string_view key) {
    Value holder;
    const Value& value = field_in(object, shape, slot, key, std::move(holder));
    if (const auto* number = value.get_if<double>())
        return *number;
    return value.is<Undefined>() ? std::numeric_limits<double>::quiet_NaN() : unbox<double>(value);
}

/** `field_in` read as a number, checked as `unbox<double>` checks it. */
[[nodiscard]] inline double field_number_checked(const Value& object, const Shape& shape,
                                                 std::uint32_t slot, std::string_view key) {
    Value holder;
    const Value& value = field_in(object, shape, slot, key, std::move(holder));
    if (const auto* number = value.get_if<double>())
        return *number;
    return unbox<double>(value);
}

namespace detail {
/** `object.key = value` of a native object: false where neither it nor the engine takes the write. */
[[nodiscard]] inline bool write_engine_member(const EngineObject& object, std::string_view key,
                                              const Value& value) {
    if (object.set_member(key, value))
        return true;
    const auto& reads = engine_object_reads();
    return (reads.set && reads.set(object, key, value)) ||
           (reads.worker_set && reads.worker_set(object, key, value));
}

/** Adds a data property: a capped transition of a shared shape, or in place in a dictionary. */
inline void add_property(Object& target, std::string_view key, const Value& value, bool accessor,
                         PropertyCache* cache, bool enumerable = true) {
    if (target.dictionary) {
        target.push_dictionary_property({std::string(key), enumerable, accessor});
    } else if (const Shape* next = target.shape->try_with(key, enumerable, accessor)) {
        if (cache)
            cache->record({target.shape, next, 0, static_cast<std::uint32_t>(target.slots.size()),
                           PropertyCache::Kind::transition});
        target.shape = next;
    } else {
        target.push_dictionary_property({std::string(key), enumerable, accessor});
    }
    target.slots.push_back(value);
}
} // namespace detail

/**
 * `object.key = value`: the cached slot, or the cached transition that adds
 * the property; a class accessor's or an own accessor's setter.
 */
inline void set(const Value& object, std::string_view key, const Value& value, PropertyCache& cache,
                Strictness strictness = Strictness::strict) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        Object& target = **reference;
        if (const auto* hit = cache.find_write(target.shape)) {
            if (hit->kind == PropertyCache::Kind::transition) {
                target.shape = static_cast<const Shape*>(hit->target);
                target.slots.push_back(value);
            } else {
                target.slots[hit->slot] = value;
            }
            return;
        }
        if (target.internal.index() != 0 && detail::internal_set(object, key, value))
            return;
        if (const auto* accessor = find_accessor(target.shape->owner(), key)) {
            detail::write_class_accessor(object, *accessor, value);
            return;
        }
        if (const auto slot = target.shape->find(key)) {
            if (target.shape->properties()[*slot].accessor) {
                detail::write_accessor(object, key, target.slots[*slot], value, strictness);
                return;
            }
            if (target.frozen() || !target.shape->properties()[*slot].writable) {
                detail::failed_write(strictness, "Cannot assign to read only property '" +
                                                     std::string(key) + "' of object '#<Object>'");
                return;
            }
            if (!target.shape->is_dictionary())
                cache.record({target.shape, nullptr, 0, *slot, PropertyCache::Kind::data});
            target.slots[*slot] = value;
            return;
        }
        if (target.frozen()) {
            detail::failed_write(strictness, "Cannot add property " + std::string(key) +
                                                 ", object is not extensible");
            return;
        }
        detail::add_property(target, key, value, false,
                             target.shape->is_dictionary() ? nullptr : &cache);
        return;
    }
    if (const auto* engine_object = object.get_if<EngineObject>()) {
        if (const Value* view = engine_object->typed_view())
            return set(*view, key, value, cache, strictness);
        if (!detail::write_engine_member(*engine_object, key, value))
            detail::dynamic_engine_object("property write of '" + std::string(key) + "'");
        return;
    }
    if (is_nullish(object))
        detail::nullish_property(object, key, "set");
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (const auto index = js::json_property_index(key)) {
            detail::store_element(*values, static_cast<double>(*index), value, strictness);
            return;
        }
        const Value own = key == "length" ? Value() : detail::array_properties(*values);
        if (const auto* props = own.get_if<ObjectRef>()) {
            const auto slot = (*props)->shape->find(key);
            if (slot && (*props)->shape->properties()[*slot].accessor) {
                detail::write_accessor(object, key, (*props)->slots[*slot], value, strictness);
                return;
            }
        }
        if (detail::frozen(*values)) {
            detail::failed_write(strictness, "Cannot assign to read only property '" +
                                                 std::string(key) + "' of object '[object Array]'");
            return;
        }
        if (key == "length") {
            // Shrinking drops the tail; growing adds holes.
            const auto length = js::array_length_value(to_number(value));
            auto storage = *values;
            if (length < storage.size())
                storage.resize(length);
            while (storage.size() < length)
                storage.push_back(Value(Hole{}));
            return;
        }
        set(own.is<ObjectRef>() ? own : detail::array_properties(*values, true), key, value, cache,
            strictness);
        return;
    }
    // A function is an object: its properties are its own object's.
    if (const auto* function = object.get_if<Function>()) {
        const Value own = detail::function_properties(*function, true);
        const Object& properties = **own.get_if<ObjectRef>();
        const auto slot = properties.shape->find(key);
        if (slot && properties.shape->properties()[*slot].accessor)
            return detail::write_accessor(object, key, properties.slots[*slot], value, strictness);
        if (const auto* member = find_static(detail::class_of(*function), key);
            member && !member->thunk)
            throw Unsupported("A write of '" + std::string(key) +
                              "' on a class is not represented.");
        PropertyCache own_cache;
        set(own, key, value, own_cache, strictness);
        return;
    }
    detail::failed_write(strictness, "Cannot create property '" + std::string(key) + "' on " +
                                         type_name(object));
}

/**
 * `object.key = value` where the analysis proves one layout reaches the
 * site (`IrStorage.field`): an object of that layout's `shape` stores the
 * field in `slot`; another is written by key, with no per-site
 * `PropertyCache`.
 */
inline void set_field(const Value& object, const Shape& shape, std::uint32_t slot,
                      std::string_view key, const Value& value,
                      Strictness strictness = Strictness::strict) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        Object& target = **reference;
        if (target.shape == &shape) {
            target.slots[slot] = value;
            return;
        }
        if (!target.frozen()) {
            if (const auto found = detail::own_property_slot(target, key, slot)) {
                const auto& prop = target.shape->properties()[*found];
                if (!prop.accessor && prop.writable) {
                    target.slots[*found] = value;
                    return;
                }
            }
        }
    }
    PropertyCache miss_cache;
    set(object, key, value, miss_cache, strictness);
}

/** `Symbol(description)`: a new symbol. */
[[nodiscard]] inline Value make_symbol(const Value& description) {
    return Value(js::Symbol::create(description.is<Undefined>()
                                        ? js::Nullable<std::string>()
                                        : js::Nullable<std::string>(to_string(description))));
}

/** The symbol `value` is, a TypeError where it is none. */
[[nodiscard]] inline const js::Symbol& symbol_of(const Value& value) {
    const auto* symbol = value.get_if<js::Symbol>();
    if (!symbol)
        throw js::NamedError("TypeError", type_name(value) + " is not a symbol");
    return *symbol;
}

/** `Symbol.keyFor(symbol)`. */
[[nodiscard]] inline Value symbol_key_for(const Value& symbol) {
    const auto key = symbol_of(symbol).registry_key();
    return key.has_value() ? Value(*key) : Value();
}

/** A property key: its string, or the text a symbol's properties are held under. */
[[nodiscard]] inline std::string property_key(const Value& key) {
    const auto* symbol = key.get_if<js::Symbol>();
    return symbol ? symbol->key() : to_string(key);
}

namespace detail {
// A numeric property name of a typed array never creates an ordinary
// property, even if it cannot designate an element. Numeric -0 has
// already become "0" by ToPropertyKey; the string "-0" is different.
struct TypedPropertyKey {
    bool numeric = false;
    std::optional<std::size_t> index;
};

[[nodiscard]] inline TypedPropertyKey typed_property_key(std::string_view name) {
    if (const auto index = index_key(name))
        return {true, index};
    return {name == "-0" || js::number_property_key(std::string(name)).has_value(), std::nullopt};
}

/**
 * Single-owner fast switch over `TypedNumbers` (float/int32 first), avoiding
 * `std::visit`'s 9-entry jump-table machinery on hot typed-array accesses.
 */
template <typename Numbers, typename Visitor>
[[nodiscard]] inline decltype(auto) visit_typed_numbers(Numbers&& numbers, Visitor&& visitor) {
    static_assert(std::variant_size_v<std::remove_cvref_t<Numbers>> == 9);
    switch (numbers.index()) {
    case 7:
        return std::forward<Visitor>(visitor)(std::get<7>(std::forward<Numbers>(numbers)));
    case 5:
        return std::forward<Visitor>(visitor)(std::get<5>(std::forward<Numbers>(numbers)));
    case 6:
        return std::forward<Visitor>(visitor)(std::get<6>(std::forward<Numbers>(numbers)));
    case 1:
        return std::forward<Visitor>(visitor)(std::get<1>(std::forward<Numbers>(numbers)));
    case 4:
        return std::forward<Visitor>(visitor)(std::get<4>(std::forward<Numbers>(numbers)));
    case 8:
        return std::forward<Visitor>(visitor)(std::get<8>(std::forward<Numbers>(numbers)));
    case 0:
        return std::forward<Visitor>(visitor)(std::get<0>(std::forward<Numbers>(numbers)));
    case 2:
        return std::forward<Visitor>(visitor)(std::get<2>(std::forward<Numbers>(numbers)));
    case 3:
        return std::forward<Visitor>(visitor)(std::get<3>(std::forward<Numbers>(numbers)));
    default:
        std::abort();
    }
}

/** A typed array's element `index` as a number; out of range, undefined. */
[[nodiscard]] inline Value typed_element(const TypedNumbers& numbers, double index) {
    return visit_typed_numbers(numbers, [index](const auto& values) -> Value {
        if (!js::array_has_index(values, index))
            return Value();
        return Value(static_cast<double>(values.load(js::accepted_index(index))));
    });
}

/** The numbers of the typed array `object` is; null for another value. */
[[nodiscard]] inline TypedNumbers* typed_values(const Value& object) {
    if (const auto* native = object.get_if<EngineObject>()) {
        const Value* view = native->typed_view();
        return view ? typed_values(*view) : nullptr;
    }
    const auto* reference = object.get_if<ObjectRef>();
    return reference ? typed_numbers_of((*reference)->internal) : nullptr;
}

inline std::optional<std::string> typed_text(const Value& value, const std::string& separator) {
    const auto* numbers = typed_values(value);
    if (!numbers)
        return std::nullopt;
    return std::visit(
        [&](const auto& values) {
            return js::array_join(js::typed_array_numbers(values), separator,
                                  [](double number) { return js::number_to_string(number); });
        },
        *numbers);
}

/** An annotation is only a hint: the live object can have another lane or be a plain array. */
template <typename T> [[nodiscard]] inline js::TypedArray<T>* typed_lane(const Value& object) {
    return std::get_if<js::TypedArray<T>>(typed_values(object));
}

/**
 * `use` of a number index's property key: a small array index's from a
 * table spelled once (an object keyed by ids reads it in a hot loop),
 * another's formatted.
 */
template <typename Use> decltype(auto) with_index_key(double index, Use&& use) {
    constexpr std::size_t cached_limit = 1024;
    if (index >= 0 && index < static_cast<double>(cached_limit) && index == std::floor(index)) {
        static const std::array<std::string, cached_limit> keys = [] {
            std::array<std::string, cached_limit> spelled;
            for (std::size_t each = 0; each < cached_limit; ++each)
                spelled[each] = std::to_string(each);
            return spelled;
        }();
        return use(std::string_view(keys[static_cast<std::size_t>(index)]));
    }
    const std::string key = js::number_to_string(index);
    return use(std::string_view(key));
}
[[nodiscard]] inline std::optional<std::string_view> engine_axis_key(double index) noexcept {
    if (index == 0.0)
        return "0";
    if (index == 1.0)
        return "1";
    if (index == 2.0)
        return "2";
    return std::nullopt;
}
} // namespace detail

/**
 * `object[index]` for a number index: an array's or a typed array's element
 * directly, as its canonical numeric key reads it.
 */
[[nodiscard]] inline Value element(const Value& object, double index) {
    if (const auto* values = object.get_if<Array<Value>>(); values && detail::is_array_index(index))
        return detail::array_element(*values, index);
    if (const auto* numbers = detail::typed_values(object))
        return detail::typed_element(*numbers, index);
    // A literal keyed by ids: its own data property, read by its slot; an
    // id it lacks is undefined (no Object.prototype property is an index).
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (target.internal.index() == 0 && target.shape->owner() == nullptr) {
            if (const auto slot = target.shape->integer_slot(index)) {
                if (!target.shape->properties()[*slot].accessor)
                    return target.slots[*slot];
            } else if (target.shape->lacks_integer(index)) {
                return Value();
            }
        }
    }
    if (const auto* engine_object = object.get_if<EngineObject>()) {
        if (auto answered = engine_object->item(index))
            return *std::move(answered);
        if (const auto key = detail::engine_axis_key(index))
            return detail::inherited_member(*engine_object, *key);
        return detail::with_index_key(index, [&](std::string_view key) {
            return detail::inherited_member(*engine_object, key);
        });
    }
    return detail::with_index_key(index, [&](std::string_view key) {
        PropertyCache cache;
        return get(object, key, cache);
    });
}

/** `object[key]`. */
[[nodiscard]] inline Value element(const Value& object, const Value& key) {
    if (const auto* index = key.get_if<double>())
        return element(object, *index);
    PropertyCache cache;
    return get(object, property_key(key), cache);
}

/**
 * `object[index]` for a consumer that reads it at once, as `get_in`: an
 * array's element borrowed in place, any other read kept in `holder`.
 */
[[nodiscard]] inline const Value& element_in(const Value& object, double index,
                                             Value&& holder = Value()) {
    if (const auto* values = object.get_if<Array<Value>>())
        if (js::array_has_index(*values, index)) {
            const Value& slot = (*values)[js::array_index(index)];
            if (!slot.is<Hole>())
                return slot;
        }
    holder = element(object, index);
    return holder;
}

/**
 * A number read whose consumer takes undefined as NaN (`IrStorage.lenient`):
 * undefined (a missing key, an element past the end) is NaN, a number is
 * itself; anything else breaks the read's number type.
 */
[[nodiscard]] inline double number_or_nan(const Value& value) {
    if (const auto* number = value.get_if<double>())
        return *number;
    if (value.is<Undefined>() || value.is<Hole>())
        return std::numeric_limits<double>::quiet_NaN();
    return unbox<double>(value);
}

/**
 * `values.push(items...)` of a native array: its new length. The array is
 * taken as its handle is held (the items are evaluated before the call),
 * so a push moves no reference count.
 */
template <typename Values, typename... Items>
double native_push(Values&& values, Items&&... items) {
    using T = typename std::remove_cvref_t<Values>::value_type;
    (values.push_back(T(std::forward<Items>(items))), ...);
    return static_cast<double>(values.size());
}

namespace detail {
template <typename T> [[nodiscard]] std::string native_join_element(const T& element) {
    if constexpr (std::is_same_v<T, Undefined> || std::is_same_v<T, Null>)
        return {};
    else if constexpr (std::is_same_v<T, double>)
        return js::number_to_string(element);
    else if constexpr (std::is_same_v<T, bool>)
        return element ? "true" : "false";
    else if constexpr (std::is_same_v<T, BigInt>)
        return element.to_string();
    else if constexpr (std::is_same_v<T, js::JsonValue>)
        return (element.is_null() || element.is_undefined()) ? std::string() : element.to_string();
    else
        return element;
}
template <typename... Ts>
[[nodiscard]] std::string native_join_element(const std::variant<Ts...>& element) {
    return std::visit([](const auto& item) { return native_join_element(item); }, element);
}
} // namespace detail

/** `values.join(separator)` of a native array of primitives or primitive variants. */
template <typename T>
[[nodiscard]] std::string native_join(const js::Array<T>& values, const std::string& separator) {
    return js::array_join(values, separator, [](const T& element) -> std::string {
        return detail::native_join_element(element);
    });
}

/** `values.pop()` of a native array held as an optional: none when empty (or at a null hole when `NullIsHole`). */
template <bool NullIsHole = false, typename Values>
auto native_pop_optional(Values&& values)
    -> std::optional<typename std::remove_cvref_t<Values>::value_type> {
    using T = typename std::remove_cvref_t<Values>::value_type;
    if (values.empty())
        return std::nullopt;
    const bool held = js::slot_holds(values, values.size() - 1);
    T last = std::move(values.back());
    values.pop_back();
    if (!held)
        return std::nullopt;
    if constexpr (NullIsHole) {
        if (!last)
            return std::nullopt;
    }
    return last;
}

namespace detail {
/** The element a removal takes out of a native array: an empty slot's as `js::array_item` reads it, NaN as a number. */
template <typename T> [[nodiscard]] T taken_item(js::Array<T>& values, std::size_t index) {
    if constexpr (!std::is_same_v<T, double>)
        static_cast<void>(js::array_item(values, index));
    return std::move(values[index]);
}
} // namespace detail

/** `values.pop()` of a native array: none (undefined, NaN as a number) when empty. */
template <typename Values>
auto native_pop(Values&& values) -> typename std::remove_cvref_t<Values>::value_type {
    using T = typename std::remove_cvref_t<Values>::value_type;
    if (values.empty()) {
        if constexpr (std::is_same_v<T, double>)
            return std::numeric_limits<double>::quiet_NaN();
        else
            return T();
    }
    T last = detail::taken_item(values, values.size() - 1);
    values.pop_back();
    return last;
}

/** `values.shift()` of a native array held as an optional: none when empty (or at a null hole when `NullIsHole`). */
template <bool NullIsHole = false, typename Values>
auto native_shift_optional(Values&& values)
    -> std::optional<typename std::remove_cvref_t<Values>::value_type> {
    using T = typename std::remove_cvref_t<Values>::value_type;
    if (values.empty())
        return std::nullopt;
    const bool held = js::slot_holds(values, 0);
    T first = std::move(values.front());
    values.erase(values.elements().begin());
    if (!held)
        return std::nullopt;
    if constexpr (NullIsHole) {
        if (!first)
            return std::nullopt;
    }
    return first;
}

/** `values.shift()` of a native array: none (undefined, NaN as a number) when empty. */
template <typename Values>
auto native_shift(Values&& values) -> typename std::remove_cvref_t<Values>::value_type {
    using T = typename std::remove_cvref_t<Values>::value_type;
    if (values.empty()) {
        if constexpr (std::is_same_v<T, double>)
            return std::numeric_limits<double>::quiet_NaN();
        else
            return T();
    }
    T first = detail::taken_item(values, 0);
    values.erase(values.elements().begin());
    return first;
}

/** `values.unshift(items...)` of a native array: inserts at front in argument order, returns new length. */
template <typename T, typename... Items>
double native_unshift(js::Array<T>& values, Items&&... items) {
    if constexpr (sizeof...(Items) > 0) {
        std::array<T, sizeof...(Items)> inserted{T(std::forward<Items>(items))...};
        values.insert(values.elements().begin(), std::make_move_iterator(inserted.begin()),
                      std::make_move_iterator(inserted.end()));
    }
    return static_cast<double>(values.size());
}

/** `values.copyWithin(target, start, end)` of a native array: the array. */
template <typename T>
js::Array<T> native_copy_within(js::Array<T> values, double target, double start = 0.0,
                                double end = std::numeric_limits<double>::infinity()) {
    js::array_copy_within(values, target, start, end);
    return values;
}

/** `values.reverse()` of a native array: reverses in place and returns the array. */
template <typename T> js::Array<T> native_reverse(js::Array<T> values) {
    js::array_reverse(values);
    return values;
}

/**
 * `values.splice(start, count?, items...)` of a native array, its items
 * taken before any element moves: the elements it removed.
 */
template <typename T, typename... Items>
js::Array<T> native_splice(js::Array<T> values, double start, std::optional<double> count,
                           Items&&... items) {
    return js::array_splice_insertions(values, start,
                                       count.value_or(std::numeric_limits<double>::infinity()),
                                       std::vector<T>{T(std::forward<Items>(items))...});
}

/** `values.splice(start, count?, ...spread)` of a native array, a spread of itself copied first. */
template <typename T>
js::Array<T> native_splice_spread(js::Array<T> values, double start, std::optional<double> count,
                                  const js::Array<T>& spread) {
    js::Array<T> items;
    items.append_range(spread);
    return js::array_splice_insertions(
        values, start, count.value_or(std::numeric_limits<double>::infinity()), items);
}

/** `values.fill(value, start, end)` of a native array: the array. */
template <typename T>
js::Array<T> native_fill(js::Array<T> values, const T& value, double start = 0.0,
                         double end = std::numeric_limits<double>::infinity()) {
    js::array_fill_range(values, value, start, end);
    return values;
}

/**
 * `values.slice(start?, end?)` of a native array as an `Out`, another
 * native array, of what `project` makes of each element.
 */
template <typename Out, typename T, typename Project>
Out native_slice(const js::Array<T>& values, Project&& project,
                 std::optional<double> start = std::nullopt,
                 std::optional<double> end = std::nullopt) {
    const auto [first, last] = js::relative_slice_bounds(
        values.size(), start.value_or(0.0), end.value_or(std::numeric_limits<double>::infinity()));
    Out sliced;
    sliced.reserve(last - first);
    if (values.has_empty_slots()) [[unlikely]] {
        js::array_append_projected(
            sliced, js::array_slice(values, static_cast<double>(first), static_cast<double>(last)),
            project, js::Holes::kept);
        return sliced;
    }
    for (std::size_t index = first; index < last; ++index)
        sliced.push_back(project(values[index]));
    return sliced;
}

/** `values.slice(start?, end?)` of a native array. */
template <typename T>
js::Array<T> native_slice(const js::Array<T>& values, std::optional<double> start = std::nullopt,
                          std::optional<double> end = std::nullopt) {
    return js::array_slice(values, start.value_or(0.0),
                           end.value_or(std::numeric_limits<double>::infinity()));
}

// The callback methods of a native array (`js::array_visit`).
template <typename T, typename F> void native_for_each(js::Array<T> values, F&& callback) {
    js::array_for_each(std::move(values), callback);
}
template <typename T, typename F> bool native_some(js::Array<T> values, F&& callback) {
    return js::array_some(std::move(values), callback);
}
template <typename T, typename F> bool native_every(js::Array<T> values, F&& callback) {
    return js::array_every(std::move(values), callback);
}
template <typename T, typename F> double native_find_index(js::Array<T> values, F&& callback) {
    return js::array_find_index(std::move(values), callback);
}
template <typename T, typename F> T native_find(js::Array<T> values, F&& callback) {
    return js::array_find<T>(std::move(values), callback);
}
template <bool NullIsHole = false, typename T, typename F>
std::optional<T> native_find_optional(js::Array<T> values, F&& callback) {
    auto found = js::array_find<std::optional<T>>(std::move(values), callback);
    if constexpr (NullIsHole) {
        if (found && !*found)
            return std::nullopt;
    }
    return found;
}
template <typename T, typename F> Value native_find_value(js::Array<T> values, F&& callback) {
    const auto found = native_find_optional(std::move(values), std::forward<F>(callback));
    return found ? box_native(*found) : Value();
}
/** `values.filter(callback)` as an `Out`, another native array, of what `project` makes of each element kept. */
template <typename Out, typename T, typename Project, typename F>
Out native_filter(js::Array<T> values, Project&& project, F&& callback) {
    return js::array_filter<Out>(std::move(values), project, callback);
}
template <typename T, typename F> js::Array<T> native_filter(js::Array<T> values, F&& callback) {
    return native_filter<js::Array<T>>(std::move(values), std::identity{}, callback);
}
namespace detail {
/** Whether a sort puts an element last, never comparing it: an undefined one. */
template <bool AbsentIsUndefined, typename T> bool sorts_last([[maybe_unused]] const T& element) {
    if constexpr (js::is_alternative_v<Undefined, T>)
        return std::holds_alternative<Undefined>(element);
    else if constexpr (AbsentIsUndefined)
        return !element;
    else
        return false;
}
/** Whether `b` goes before `a`: as `before` says, an undefined element after the others. */
template <bool AbsentIsUndefined, typename T, typename Before>
bool goes_before(const T& b, const T& a, Before&& before) {
    return !sorts_last<AbsentIsUndefined>(b) && (sorts_last<AbsentIsUndefined>(a) || before());
}
/**
 * The elements a sort orders, copied: with empty slots, those leave their
 * places first, the undefined ones after the elements, then the holes.
 */
template <typename T> std::vector<T> sorted_items(js::Array<T>& values) {
    const auto& elements = values.elements();
    if (!values.has_empty_slots()) [[likely]]
        return std::vector<T>(elements.begin(), elements.end());
    std::vector<T> items;
    std::size_t undefined = 0;
    const std::size_t size = values.size();
    for (std::size_t index = 0; index < size; ++index) {
        const js::Slot slot = values.slot(index);
        if (slot == js::Slot::element)
            items.push_back(values[index]);
        undefined += slot == js::Slot::undefined ? 1u : 0u;
    }
    values.clear();
    values.insert(values.end(), items.begin(), items.end());
    if constexpr (std::default_initializable<T>) {
        values.grow_empty(items.size() + undefined, js::Slot::undefined);
        values.grow_empty(size);
    }
    return items;
}
/** The text a sort without a comparator orders an element by; an absent one's is null's, undefined going last anyway. */
template <typename T> std::string sorted_text(const T& element) {
    if constexpr (is_native_optional<T>)
        return element ? sorted_text(*element) : "null";
    else if constexpr (js::detail::is_variant_v<T>)
        return variant_to_string(element);
    else if constexpr (std::is_same_v<T, std::string>)
        return element;
    else
        return to_string(element);
}
} // namespace detail

/**
 * `values.sort(compare)` of a native array: a stable merge sort of its
 * elements, written back in place, `compare(a, b) < 0` ordering `a` first
 * (NaN as 0); an inconsistent comparator orders them somehow, as in
 * JavaScript, never out of range.
 */
template <bool UndefinedLast = false, typename T, typename F>
js::Array<T> native_sort(js::Array<T> values, F&& compare) {
    auto items = detail::sorted_items(values);
    js::merge_sort(items, [&](const T& b, const T& a) {
        return detail::goes_before<UndefinedLast>(b, a, [&] { return compare(b, a) < 0; });
    });
    for (std::size_t index = 0; index < items.size() && index < values.size(); ++index)
        values[index] = std::move(items[index]);
    return values;
}

/** `values.sort()` of a native array of strings or numbers: by their text, in UTF-16 code units. */
template <bool UndefinedLast = false, typename T>
js::Array<T> native_sort_text(js::Array<T> values) {
    if constexpr (std::is_convertible_v<const T&, std::string_view>) {
        auto items = detail::sorted_items(values);
        js::merge_sort(items, [](const T& b, const T& a) { return string_less(b, a); });
        std::ranges::move(items, values.elements().begin());
    } else {
        std::vector<std::pair<std::string, T>> items;
        items.reserve(values.size());
        for (const auto& value : detail::sorted_items(values))
            items.emplace_back(detail::sorted_text(value), value);
        js::merge_sort(items, [](const auto& b, const auto& a) {
            return detail::goes_before<UndefinedLast>(
                b.second, a.second, [&] { return string_less(b.first, a.first); });
        });
        for (std::size_t index = 0; index < items.size(); ++index)
            values[index] = std::move(items[index].second);
    }
    return values;
}

/** A dynamic array's `map` whose results native code holds. */
template <typename F> auto native_map(const Value array, F&& callback);

template <typename T, typename F> auto native_map(js::Array<T> values, F&& callback) {
    return js::array_map(std::move(values), callback);
}

/** `Array.from({ length }, callback)`: the callback's result for each index. */
template <typename F> auto native_from_length(double length, F&& callback) {
    js::Array<std::remove_cvref_t<std::invoke_result_t<F&, const Value&, double>>> made;
    const auto size = js::array_from_length(length);
    const Value none;
    for (std::size_t index = 0; index < size; ++index)
        made.push_back(callback(none, static_cast<double>(index)));
    return made;
}

/** `Array.from(range)` over a native array or set. */
template <typename T, typename Range>
[[nodiscard]] js::Array<T> native_from_range(const Range& range) {
    js::Array<T> out;
    if constexpr (requires { range.size(); })
        out.reserve(range.size());
    if constexpr (detail::is_native_array<Range>)
        js::array_append_projected(out, range,
                                   [](const auto& item) { return static_cast<T>(item); });
    else
        for (const auto& item : range)
            out.push_back(static_cast<T>(item));
    return out;
}

/** `Array.from(array, project)` over a native array: indexed loop avoids iterator invalidation. */
template <typename T, typename S, typename Project>
[[nodiscard]] js::Array<T> native_from_projected(const js::Array<S>& range, Project&& project) {
    js::Array<T> out;
    out.reserve(range.size());
    for (std::size_t index = 0; index < range.size(); ++index) {
        const S item = read_now(range[index]);
        out.push_back(js::call_for_element(project, js::slot_holds(range, index) ? &item : nullptr,
                                           static_cast<double>(index)));
    }
    return out;
}

/** `Array.from(range, project)` over a native set or map entry range: snapshots before projecting. */
template <typename T, typename Range, typename Project>
[[nodiscard]] js::Array<T> native_from_projected(const Range& range, Project&& project) {
    using Item = std::remove_cvref_t<decltype(*std::begin(range))>;
    std::vector<Item> snapshot;
    if constexpr (requires { range.size(); })
        snapshot.reserve(range.size());
    for (const auto& item : range)
        snapshot.push_back(item);
    js::Array<T> out;
    out.reserve(snapshot.size());
    for (std::size_t index = 0; index < snapshot.size(); ++index)
        out.push_back(project(snapshot[index], static_cast<double>(index)));
    return out;
}

/**
 * `values.flatMap(callback)` over a native array where `callback` returns a
 * native array, whose elements `append` adds to the result.
 */
template <typename Out, typename T, typename F, typename Append>
Out native_flat_map(js::Array<T> values, F&& callback, Append&& append) {
    Out out;
    js::array_visit(values, [&](const T* element, double index) {
        append(out, js::call_for_element(callback, element, index));
        return false;
    });
    return out;
}

template <typename T, typename F> auto native_flat_map(js::Array<T> values, F&& callback) {
    using Out = js::ElementResult<F, T>;
    return native_flat_map<Out>(std::move(values), callback, [](Out& out, const Out& chunk) {
        js::array_append(out, chunk, js::Holes::skipped);
    });
}

/** `values.reduce(callback, initial)` over a native array. */
template <typename T, typename Acc, typename F>
Acc native_reduce(js::Array<T> values, F&& callback, Acc acc) {
    return js::array_reduce(std::move(values), callback, std::move(acc));
}

/** `values.reduceRight(callback, initial)` over a native array. */
template <typename T, typename Acc, typename F>
Acc native_reduce_right(js::Array<T> values, F&& callback, Acc acc) {
    return js::array_reduce_right(std::move(values), callback, std::move(acc));
}

/** A native primitive or engine-handle array's `values[index]` as a value: undefined out of range. */
template <typename T> [[nodiscard]] Value native_element(const js::Array<T>& values, double index) {
    if (!js::array_holds(values, index))
        return Value();
    if constexpr (HeldUnboxed<T> || std::is_same_v<T, Value>)
        return box(T(values[js::array_index(index)]));
    else if constexpr (requires(const T& item) { box_variant(item); })
        return box_variant(values[js::array_index(index)]);
    else if constexpr (std::is_same_v<T, js::JsonValue>)
        return detail::from_json(values[js::array_index(index)]);
    else
        return box_engine(T(values[js::array_index(index)]));
}

/** Converts a non-null struct `Ref<T>` to `std::optional<js::Ref<T>>`, mapping a null hole to `std::nullopt`. */
template <typename T>
[[nodiscard]] inline std::optional<js::Ref<T>> optional_nonnull_ref(js::Ref<T> value) {
    if (!value)
        return std::nullopt;
    return value;
}

/** Whether `values[index]` gives a value its program says is present: an object's hole gives a reference to none, which its use refuses. */
template <typename T>
[[nodiscard]] bool native_element_given(const js::Array<T>& values, double index) {
    if constexpr (js::is_ref_v<T>)
        return js::array_has_index(values, index);
    else
        return js::array_holds(values, index);
}

/** A native array's `values[index]` its program says is present: none (`native_element_given`) is refused (`throw_absent`). */
template <bool NullIsHole = false, typename T>
[[nodiscard]] T native_element_present(const js::Array<T>& values, double index, const char* site) {
    if (!native_element_given(values, index)) [[unlikely]]
        detail::throw_absent<T>(site);
    if constexpr (NullIsHole)
        if (!values[js::accepted_index(index)]) [[unlikely]]
            detail::throw_absent<T>(site);
    return values[js::accepted_index(index)];
}

/** `native_element_present` read in place, for a read its expression consumes at once (`native_element_in`). */
template <bool NullIsHole = false, typename T>
[[nodiscard]] const js::Ref<T>& native_element_present_in(const js::Array<js::Ref<T>>& values,
                                                          double index, const char* site) {
    if (!native_element_given(values, index)) [[unlikely]]
        detail::throw_absent<T>(site);
    const js::Ref<T>& entry = values[js::accepted_index(index)];
    if constexpr (NullIsHole)
        if (!entry) [[unlikely]]
            detail::throw_absent<T>(site);
    return entry;
}

template <typename T>
[[nodiscard]] double native_element_present(const js::TypedArray<T>& values, double index,
                                            const char* site) {
    if (!js::array_has_index(values, index)) [[unlikely]]
        detail::throw_absent<double>(site);
    return static_cast<double>(values.load(js::accepted_index(index)));
}

/** A native array's `values[index]` held as an optional: none out of range (or at a null hole when `NullIsHole`). */
template <bool NullIsHole = false, typename T>
[[nodiscard]] std::optional<T> native_element_optional(const js::Array<T>& values, double index) {
    if (!js::array_holds(values, index))
        return std::nullopt;
    T entry(values[js::array_index(index)]);
    if constexpr (NullIsHole) {
        if (!entry)
            return std::nullopt;
    }
    return entry;
}

/** Which of its absent values a native array's `values[index]` is asked to be. */
enum class ElementAbsence : std::uint8_t { null, undefined, either };

/** Whether `values[index]` is absent so, its elements holding null alone where they are none, read in place. */
template <ElementAbsence Asked, typename T>
[[nodiscard]] bool native_element_absent(const js::Array<T>& values, double index) {
    if (!js::array_holds(values, index))
        return Asked != ElementAbsence::null;
    if constexpr (Asked == ElementAbsence::undefined) {
        return false;
    } else {
        const T& element = values[js::array_index(index)];
        if constexpr (requires { std::holds_alternative<Null>(element); })
            return std::holds_alternative<Null>(element);
        else
            return !element;
    }
}

namespace detail {
template <typename V, typename Map, typename K>
V native_map_get_impl(const Map& map, const K& key) {
    const auto found = map.get(key);
    // A reference's lookup is the reference, none where absent.
    if constexpr (std::is_same_v<std::remove_cvref_t<decltype(found)>, V>) {
        return found;
    } else {
        if (found.has_value())
            return *found;
        if constexpr (std::is_same_v<V, double>)
            return std::numeric_limits<double>::quiet_NaN();
        else
            return V();
    }
}

template <typename V, typename Map, typename K>
Value native_map_value_impl(const Map& map, const K& key) {
    const auto found = map.get(key);
    return found.has_value() ? box_native(V(*found)) : Value();
}

template <typename V, typename Map, typename K>
[[nodiscard]] std::optional<V> native_map_find_impl(const Map& map, const K& key) {
    if constexpr (std::is_same_v<std::remove_cvref_t<decltype(map.get(key))>, V>) {
        if (!map.has(key))
            return std::nullopt;
        return map.get(key);
    } else {
        const auto found = map.get(key);
        if (!found.has_value())
            return std::nullopt;
        return V(*found);
    }
}

template <typename Map, typename K, typename V>
Map native_map_set_impl(Map map, const K& key, V value) {
    map.set(key, std::move(value));
    return map;
}
} // namespace detail

/** A native map's `map.get(key)`: none (NaN as a number) where absent. */
template <typename K, typename V> V native_map_get(const js::Map<K, V>& map, const K& key) {
    return detail::native_map_get_impl<V>(map, key);
}

/** A native map's `map.get(key)` as a value: undefined where absent. */
template <typename K, typename V> Value native_map_value(const js::Map<K, V>& map, const K& key) {
    return detail::native_map_value_impl<V>(map, key);
}

/**
 * A native map's `map.get(key)` held as a value that may be absent: none
 * where the key is absent (a struct reference stored null stays null).
 */
template <typename K, typename V>
[[nodiscard]] std::optional<V> native_map_find(const js::Map<K, V>& map, const K& key) {
    return detail::native_map_find_impl<V>(map, key);
}

/** A native map's `map.set(key, value)`: the map. */
template <typename K, typename V>
js::Map<K, V> native_map_set(js::Map<K, V> map, const K& key, V value) {
    return detail::native_map_set_impl(std::move(map), key, std::move(value));
}

/** A native weak map's `weakMap.get(key)`: none (NaN as a number) where absent. */
template <typename V> V native_weak_map_get(const js::WeakMap<V>& map, const js::WeakKey& key) {
    return detail::native_map_get_impl<V>(map, key);
}

/** A native weak map's `weakMap.get(key)` as a value: undefined where absent. */
template <typename V>
Value native_weak_map_value(const js::WeakMap<V>& map, const js::WeakKey& key) {
    return detail::native_map_value_impl<V>(map, key);
}

/** A native weak map's `weakMap.get(key)` held as an optional: none where absent. */
template <typename V>
[[nodiscard]] std::optional<V> native_weak_map_find(const js::WeakMap<V>& map,
                                                    const js::WeakKey& key) {
    return detail::native_map_find_impl<V>(map, key);
}

/** A native weak map's `weakMap.set(key, value)`: the weak map. */
template <typename V>
js::WeakMap<V> native_weak_map_set(js::WeakMap<V> map, const js::WeakKey& key, V value) {
    return detail::native_map_set_impl(std::move(map), key, std::move(value));
}

namespace detail {
/** A missing key a native dictionary cannot answer as JavaScript does: an inherited member's. */
inline void require_own_key(std::string_view key) {
    if (js::object_prototype_has_property(key))
        throw Unsupported("A native dictionary's missing key '" + std::string(key) +
                          "' names an Object.prototype member.");
}
} // namespace detail

/** A native dictionary's `object[key]` as a value: undefined where absent. */
template <typename V>
[[nodiscard]] Value record_value(const js::Dictionary<std::string, V>& record,
                                 const std::string& key) {
    if (!record.has(key))
        detail::require_own_key(key);
    return native_map_value(record, key);
}

/** A native dictionary's `object[key]` held as a value that may be absent: none where absent. */
template <typename V>
[[nodiscard]] std::optional<V> record_find(const js::Dictionary<std::string, V>& record,
                                           const std::string& key) {
    if (!record.has(key))
        detail::require_own_key(key);
    return native_map_find(record, key);
}

/** A native dictionary's `object[key] = value`: an own property, never the prototype's setter. */
template <typename V>
void record_set(js::Dictionary<std::string, V> record, const std::string& key, V value) {
    if (key == "__proto__")
        throw Unsupported("A native dictionary's '__proto__' store sets its prototype.");
    record.set(key, std::move(value));
}

/** `delete object[key]` of a native dictionary: its own property removed; true. */
template <typename V>
bool record_delete(js::Dictionary<std::string, V> record, const std::string& key) {
    static_cast<void>(record.erase(key));
    return true;
}

/** `key in object` of a native dictionary: its own keys, and the members it inherits. */
template <typename V>
[[nodiscard]] bool record_has(const js::Dictionary<std::string, V>& record,
                              const std::string& key) {
    return record.has(key) || js::object_prototype_has_property(key);
}

inline std::optional<Value> EngineObject::member(std::string_view key) const {
    std::optional<Value> read;
    held_->member(key, read);
    return read;
}
inline std::optional<Value> EngineObject::plain() const {
    std::optional<Value> made;
    held_->plain(made);
    return made;
}
inline std::optional<std::optional<Value>> EngineObject::find(const Value& key) const {
    std::optional<std::optional<Value>> found;
    held_->find(key, found);
    return found;
}
inline js::Iterator<Value> EngineObject::iterate(js::MapPart part) const {
    std::optional<js::Iterator<Value>> made;
    held_->iterate(part, made);
    if (!made)
        throw std::logic_error("An iteration over a native object that is no collection.");
    return *std::move(made);
}
inline std::optional<Value> EngineObject::item(double index) const {
    std::optional<Value> read;
    held_->item(index, read);
    return read;
}

namespace detail {
template <typename T> inline constexpr bool is_native_map = false;
template <typename K, typename V> inline constexpr bool is_native_map<js::Map<K, V>> = true;
template <typename T> inline constexpr bool is_native_set = false;
template <typename T> inline constexpr bool is_native_set<js::Set<T>> = true;

template <typename T> constexpr NativeKind native_kind() {
    if constexpr (is_native_array<T> ||
                  requires(const T& tuple) { std::remove_cvref_t<decltype(*tuple)>::is_tuple; })
        return NativeKind::array;
    else if constexpr (is_native_typed<T>)
        return NativeKind::typed;
    else if constexpr (is_native_dictionary<T>)
        return NativeKind::dictionary;
    else if constexpr (is_native_map<T>)
        return NativeKind::map;
    else if constexpr (is_native_set<T>)
        return NativeKind::set;
    else if constexpr (requires(const T& object, std::vector<std::string_view>& keys) {
                           native_keys(object, keys);
                       })
        return NativeKind::structure;
    else
        return NativeKind::handle;
}
template <typename T> std::optional<Value> native_item(const T& object, double index) {
    if constexpr (is_native_array<T>)
        return js::array_holds(object, index)
                   ? box_native<typename T::value_type>(object[js::array_index(index)])
                   : Value();
    else if constexpr (is_native_typed<T>)
        return js::array_has_index(object, index)
                   ? Value(static_cast<double>(object.load(js::accepted_index(index))))
                   : Value();
    else
        return with_index_key(index,
                              [&](std::string_view key) { return native_member(object, key); });
}
template <typename T> bool set_native_item(const T& object, double index, const Value& value) {
    if constexpr (is_native_array<T>) {
        if (!is_array_index(index))
            return false;
        T target = object;
        js::array_index_write(target, js::array_index(index)) =
            unbox_native<typename T::value_type>(value, "An element store");
        return true;
    } else if constexpr (is_native_typed<T>) {
        T target = object;
        js::typed_array_write(target, index, to_number(value));
        return true;
    } else
        return with_index_key(
            index, [&](std::string_view key) { return set_native_member(object, key, value); });
}
/** The struct's fields are the members emission spells for it (`native_get`, found by its namespace). */
template <typename T> std::optional<Value> native_member(const T& object, std::string_view key) {
    if constexpr (requires { native_get(object, key); })
        return native_get(object, key);
    else if constexpr (is_native_array<T> || is_native_typed<T>) {
        if (key == "length")
            return Value(static_cast<double>(object.size()));
        if constexpr (is_native_typed<T>) {
            if (key == "byteLength")
                return Value(static_cast<double>(object.byte_length()));
            if (key == "byteOffset")
                return Value(static_cast<double>(object.byte_offset()));
        }
        if (const auto index = js::json_property_index(key))
            return native_item(object, static_cast<double>(*index));
        return std::nullopt;
    } else if constexpr (is_native_dictionary<T>) {
        const std::string name(key);
        if (!object.has(name))
            return js::object_prototype_has_property(name) ? object_prototype_member(name)
                                                           : Value();
        return box_native(DictionaryValue<T>(native_map_get(object, name)));
    } else {
        if constexpr (requires { object.size(); })
            if (key == "size")
                return Value(static_cast<double>(object.size()));
        return std::nullopt;
    }
}
template <typename T> std::optional<bool> has_native_member(const T& object, std::string_view key) {
    if constexpr (requires { native_has(object, key); })
        return native_has(object, key);
    else if constexpr (is_native_dictionary<T>)
        return record_has(object, std::string(key));
    else
        return std::nullopt;
}
template <typename T>
bool set_native_member(const T& object, std::string_view key, const Value& value) {
    if constexpr (requires { native_set(object, key, value); })
        return native_set(object, key, value);
    else if constexpr (is_native_array<T>) {
        if (const auto index = js::json_property_index(key))
            return set_native_item(object, static_cast<double>(*index), value);
        if (key != "length")
            return false;
        js::array_set_length(T(object), to_number(value));
        return true;
    } else if constexpr (is_native_dictionary<T>) {
        const std::string name(key);
        record_set(object, name, unbox_native<DictionaryValue<T>>(value, "A dictionary store"));
        return true;
    } else
        return false;
}
} // namespace detail

/** A native dictionary's own keys as JavaScript orders them: array indices ascending, then insertion order. */
template <typename V>
[[nodiscard]] js::Array<std::string> record_keys(const js::Dictionary<std::string, V>& record) {
    return js::property_names(record);
}

/** A native dictionary's own values, in its keys' order (`record_keys`). */
template <typename V>
[[nodiscard]] js::Array<V> record_values(const js::Dictionary<std::string, V>& record) {
    js::Array<V> values;
    js::for_each_property_entry(
        record, [&](const std::string&, const V& value) { values.push_back(value); });
    return values;
}

/** A native dictionary's own keys as a dynamic JS array (`Object.keys`). */
template <typename V>
[[nodiscard]] Value record_keys_value(const js::Dictionary<std::string, V>& record) {
    Array<Value> out;
    for (const auto& key : record_keys(record))
        out.push_back(Value(key));
    return Value(std::move(out));
}

/** A native dictionary's own `(key, value)` pairs in `record_keys` order (`for (const [k, v] of Object.entries(dict))`). */
template <typename V>
[[nodiscard]] js::Array<std::pair<std::string, V>>
record_native_entries(const js::Dictionary<std::string, V>& record) {
    js::Array<std::pair<std::string, V>> out;
    js::for_each_property_entry(record, [&](const std::string& key, const V& value) {
        out.push_back(std::pair<std::string, V>(key, value));
    });
    return out;
}

/** A native dictionary's own `[key, value]` entries as a dynamic JS array (`Object.entries`). */
template <typename V, typename Box>
[[nodiscard]] Value record_entries(const js::Dictionary<std::string, V>& record, Box&& box_value) {
    Array<Value> out;
    for (const auto& key : record_keys(record)) {
        Array<Value> entry;
        entry.push_back(Value(key));
        entry.push_back(box_value(native_map_get(record, key)));
        out.push_back(Value(std::move(entry)));
    }
    return Value(std::move(out));
}

/** Constructs a native `js::Set<T>` from any native range (array, set, typed array). */
template <typename T, typename Range>
[[nodiscard]] js::Set<T> native_set_from_range(const Range& range) {
    // A typed array's elements may be a view of other bytes.
    if constexpr (detail::is_native_typed<Range>)
        return native_set_from_range<T>(js::typed_array_numbers(range));
    js::Set<T> out;
    for (const auto& item : range)
        out.add(static_cast<T>(item));
    return out;
}

/** Constructs a native `js::Set<T>` by projecting each element of a native range (e.g. map keys/values). */
template <typename T, typename Range, typename Project>
[[nodiscard]] js::Set<T> native_set_from_projected(const Range& range, Project&& project) {
    js::Set<T> out;
    for (const auto& item : range)
        out.add(project(item));
    return out;
}

/** `set.forEach(callback)` on a native `js::Set<T>`: live insertion-order iteration passing `(member, member)`. */
template <typename T, typename Fn> void native_set_for_each(const js::Set<T>& set, Fn&& fn) {
    for (const auto& member : set)
        fn(member, member);
}

/** `map.forEach(fn)` over a native map: each value and its key. */
template <typename K, typename V, typename Fn>
void native_map_for_each(const js::Map<K, V>& map, Fn&& fn) {
    for (const auto& entry : map)
        fn(entry.second, entry.first);
}

/** A native number array's `values[index]` as `number_or_nan` reads it: NaN for an empty slot too. */
[[nodiscard]] inline double native_number_or_nan(const js::Array<double>& values, double index) {
    return js::array_holds(values, index) ? values[js::accepted_index(index)]
                                          : std::numeric_limits<double>::quiet_NaN();
}

/**
 * A native struct array's `values[index]`: a reference to none out of
 * range (undefined).
 */
template <typename T>
[[nodiscard]] js::Ref<T> native_element_or_none(const js::Array<js::Ref<T>>& values, double index) {
    return js::array_has_index(values, index) ? values[js::array_index(index)] : js::Ref<T>();
}

/**
 * `native_element_or_none` read in place, for a read its expression
 * consumes at once (a field of the element): no reference count moves.
 */
template <typename T>
[[nodiscard]] const js::Ref<T>& native_element_in(const js::Array<js::Ref<T>>& values,
                                                  double index) {
    static const js::Ref<T> none;
    return js::array_has_index(values, index) ? values[js::array_index(index)] : none;
}

/** `object[index]` as `number_or_nan` reads it: a typed array's element without a value between. */
[[nodiscard]] inline double element_number(const Value& object, double index) {
    if (const auto* numbers = detail::typed_values(object))
        return std::visit([&](const auto& values) { return js::number_at(values, index); },
                          *numbers);
    if (const auto* values = object.get_if<Array<Value>>();
        values && js::array_has_index(*values, index))
        return number_or_nan((*values)[js::accepted_index(index)]);
    if (const auto* boxed = object.get_if<EngineObject>())
        if (const auto* numbers = boxed->get_if<js::Array<double>>();
            numbers && js::array_has_index(*numbers, index))
            return (*numbers)[js::accepted_index(index)];
    return number_or_nan(element(object, index));
}

template <typename T>
[[nodiscard]] inline double element_number(const Value& object, double index) {
    if (const auto* values = detail::typed_lane<T>(object))
        return js::number_at(*values, index);
    return element_number(object, index);
}

/** A native typed array's `values[index]` as a value: undefined out of range. */
template <typename T>
[[nodiscard]] inline std::optional<double> native_element_optional(const js::TypedArray<T>& values,
                                                                   double index) {
    if (!js::array_has_index(values, index))
        return std::nullopt;
    return static_cast<double>(values.load(js::accepted_index(index)));
}

namespace detail {
[[nodiscard]] BBLITE_NOINLINE inline double element_number_slow(const Value& object, double index) {
    return unbox<double>(element(object, index));
}
} // namespace detail

/** `object[index]` as `unbox<double>` reads it: a typed array's element without a value between. */
[[nodiscard]] inline double element_number_checked(const Value& object, double index) {
    if (const auto* numbers = detail::typed_values(object)) {
        const auto read = detail::visit_typed_numbers(*numbers, [index](const auto& values) {
            return native_element_optional(values, index);
        });
        if (read)
            return *read;
    }
    return detail::element_number_slow(object, index);
}

template <typename T>
[[nodiscard]] inline double element_number_checked(const Value& object, double index) {
    if (const auto* values = detail::typed_lane<T>(object)) {
        if (js::array_has_index(*values, index))
            return static_cast<double>(values->load(js::accepted_index(index)));
    }
    return element_number_checked(object, index);
}

namespace detail {
[[nodiscard]] inline bool try_set_engine_axis(const EngineObject& engine_object, double index,
                                              const Value& value) {
    if (engine_object.set_item(index, value))
        return true;
    const auto key = engine_axis_key(index);
    if (!key)
        return false;
    if (const auto write = engine_object_reads().set)
        if (write(engine_object, *key, value))
            return true;
    if (const auto write = engine_object_reads().worker_set)
        if (write(engine_object, *key, value))
            return true;
    return false;
}
} // namespace detail

namespace detail {
BBLITE_NOINLINE inline void set_element_number_slow(const Value& object, double index,
                                                    double number, Strictness strictness) {
    if (const auto* engine_object = object.get_if<EngineObject>()) {
        if (try_set_engine_axis(*engine_object, index, Value(number)))
            return;
    }
    with_index_key(index, [&](std::string_view key) {
        PropertyCache cache;
        set(object, key, Value(number), cache, strictness);
    });
}
} // namespace detail

/** `object[index] = number` for a numeric index and unboxed number: avoids boxing and `to_number`. */
inline void set_element(const Value& object, double index, double number,
                        Strictness strictness = Strictness::strict) {
    if (auto* numbers = detail::typed_values(object)) {
        detail::visit_typed_numbers(*numbers, [index, number](auto& values) {
            js::typed_array_write(values, index, number);
        });
        return;
    }
    if (const auto* values = object.get_if<Array<Value>>();
        values && detail::is_array_index(index)) {
        detail::store_element(*values, index, Value(number), strictness);
        return;
    }
    detail::set_element_number_slow(object, index, number, strictness);
}

template <typename T>
inline void set_element(const Value& object, double index, double number,
                        Strictness strictness = Strictness::strict) {
    if (auto* values = detail::typed_lane<T>(object))
        js::typed_array_write(*values, index, number);
    else
        set_element(object, index, number, strictness);
}

/** `object[index] = value` for a number index: an array's or a typed array's element directly. */
inline void set_element(const Value& object, double index, const Value& value,
                        Strictness strictness = Strictness::strict) {
    if (const auto* values = object.get_if<Array<Value>>();
        values && detail::is_array_index(index)) {
        detail::store_element(*values, index, value, strictness);
        return;
    }
    if (auto* numbers = detail::typed_values(object)) {
        const double number = to_number(value);
        std::visit([&](auto& values) { js::typed_array_write(values, index, number); }, *numbers);
        return;
    }
    if (const auto* engine_object = object.get_if<EngineObject>()) {
        if (detail::try_set_engine_axis(*engine_object, index, value))
            return;
    }
    detail::with_index_key(index, [&](std::string_view key) {
        PropertyCache cache;
        set(object, key, value, cache, strictness);
    });
}

/** `object[key] = value`. */
inline void set_element(const Value& object, const Value& key, const Value& value,
                        Strictness strictness = Strictness::strict) {
    if (const auto* index = key.get_if<double>()) {
        set_element(object, *index, value, strictness);
        return;
    }
    PropertyCache cache;
    set(object, property_key(key), value, cache, strictness);
}

namespace detail {
/** The target and the handler of a proxy; null for another value. */
[[nodiscard]] inline const std::pair<Value, Value>* proxied(const Value& value) {
    const auto* reference = value.get_if<ObjectRef>();
    const auto* proxy = reference ? std::get_if<ProxyState>(&(**reference).internal) : nullptr;
    return proxy ? proxy->pair.get() : nullptr;
}

/** What the handler's trap `name` answers of the target and `arguments`; none where it has none. */
template <typename... Arguments>
[[nodiscard]] std::optional<Value> call_trap(const std::pair<Value, Value>& proxied,
                                             std::string_view name, std::string_view key,
                                             Arguments&&... arguments) {
    const auto& [target, handler] = proxied;
    PropertyCache cache;
    const Value trap = get(handler, name, cache);
    if (!trap.is<Function>())
        return std::nullopt;
    if (js::Symbol::is_key(key))
        throw Unsupported("A Proxy's `" + std::string(name) + "` trap given a symbol key.");
    const Value given =
        key == "@@iterator" ? Value(js::Symbol::iterator()) : Value(std::string(key));
    return call(trap, handler, Args{target, given, std::forward<Arguments>(arguments)...});
}
} // namespace detail

/** `key in object`. */
[[nodiscard]] inline bool has_property(const Value& object, const Value& key) {
    const std::string name = property_key(key);
    if (const auto* proxied = detail::proxied(object)) {
        const auto answered = detail::call_trap(*proxied, "has", name);
        return answered ? truthy(*answered) : has_property(proxied->first, key);
    }
    const auto* reference = object.get_if<ObjectRef>();
    const auto* function = object.get_if<Function>();
    const auto* engine_object = object.get_if<EngineObject>();
    const bool array = object.is<Array<Value>>() || (engine_object && engine_object->is_array());
    if ((reference || function || array) && has_own(object, name))
        return true;
    if (reference) {
        const Object& target = **reference;
        // An index a typed array does not hold names nothing, its prototype's members included.
        if (detail::typed_numbers_of(target.internal) && detail::index_key(name))
            return false;
        if (target.internal.index() != 0 && detail::internal_get(object, name))
            return true;
        if ((name == "name" || name == "message") &&
            detail::library_error_class(target.shape->owner()))
            return true;
        return find_method(target.shape->owner(), name) ||
               find_accessor(target.shape->owner(), name) ||
               find_unrepresented(target.shape->owner(), name) ||
               js::object_prototype_has_property(name);
    }
    if (array) {
        const auto& members = detail::array_prototype_members;
        return std::find(members.begin(), members.end(), name) != members.end() ||
               name == "@@iterator" || js::object_prototype_has_property(name);
    }
    if (function) {
        const auto& members = detail::function_members;
        return find_static(detail::class_of(*function), name) ||
               std::find(members.begin(), members.end(), name) != members.end() ||
               js::object_prototype_has_property(name);
    }
    if (engine_object) {
        if (const Value* view = engine_object->typed_view())
            return has_property(*view, key);
        if (const auto answered = engine_object->has_member(name))
            return *answered;
        if (const auto has = engine_object_reads().has)
            if (const auto answered = has(*engine_object, name))
                return *answered;
        if (const auto has = engine_object_reads().worker_has)
            if (const auto answered = has(*engine_object, name))
                return *answered;
        if (engine_object->is_collection() &&
            detail::collection_method(engine_object->kind(), name))
            return true;
        detail::dynamic_engine_object("`in` test");
    }
    throw js::NamedError("TypeError", "Cannot use 'in' operator to search for '" + name + "' in " +
                                          to_string(object));
}

/**
 * What an error constructor's `options` gives `error`: an object having
 * `cause` an own non-enumerable `cause`, read once; another value none.
 */
inline void define_error_cause(const Value& error, const Value& options) {
    if (!is_object_like(options) || !has_property(options, Value(std::string("cause"))))
        return;
    PropertyCache cache;
    const Value cause = get(options, "cause", cache);
    detail::add_property(**error.get_if<ObjectRef>(), "cause", cause, false, nullptr, false);
}

/** `new Error(message, options)`. */
[[nodiscard]] inline Value make_error(std::string_view name, std::optional<std::string> message,
                                      const Value& options) {
    Value error = make_error(name, std::move(message));
    define_error_cause(error, options);
    return error;
}

/** The text of an error constructor's string argument: none for undefined, else its ToString. */
[[nodiscard]] inline std::optional<std::string> error_text(const Value& argument) {
    return argument.is<Undefined>() ? std::nullopt : std::optional(to_string(argument));
}

/** `make_error` of a message held as a value. */
[[nodiscard]] inline Value make_error_of(std::string_view name, const Value& message,
                                         const Value& options = Value()) {
    return make_error(name, error_text(message), options);
}

/** `new DOMException(message, name)` of arguments held as values. */
[[nodiscard]] inline Value make_dom_exception(const Value& message, const Value& name) {
    std::string text = error_text(message).value_or("");
    return make_dom_exception(std::move(text), error_text(name).value_or("Error"));
}

/**
 * A method call's receiver, checked before the arguments run: a call on
 * null or undefined is a TypeError before them, as JavaScript reads the
 * method first.
 */
[[nodiscard]] inline Value checked_receiver(Value receiver, std::string_view key) {
    if (is_nullish(receiver))
        detail::nullish_property(receiver, key, "read");
    return receiver;
}

namespace detail {
/** Text this short is indexed directly; longer text through `utf16_units`. */
inline constexpr std::size_t short_text = 64;

/**
 * The UTF-16 units of the long text last indexed: a loop over a long
 * non-ASCII string reads them instead of counting units from its start each
 * time. The cache holds the text it was built from and compares it whole.
 */
[[nodiscard]] inline const std::u16string& utf16_units(const std::string& text) {
    thread_local std::string cached_text;
    thread_local std::u16string cached_units;
    if (cached_text.size() != text.size() || cached_text != text) {
        cached_text = text;
        cached_units = js::string_code_units(text);
    }
    return cached_units;
}
} // namespace detail

/** `text[index]`: the UTF-16 code unit as a string, undefined out of range. */
[[nodiscard]] inline Value string_element(const std::string& text, double index) {
    if (text.size() <= detail::short_text) {
        const auto unit = js::string_index(text, index);
        return unit.has_value() ? Value(*unit) : Value();
    }
    const auto& units = detail::utf16_units(text);
    if (!js::array_has_index(units, index))
        return Value();
    return Value(js::string_from_code_units(std::u16string(1, units[js::array_index(index)])));
}

/** `text[index]` of a string a function indexes through its code units (`js::StringIndex`). */
[[nodiscard]] inline Value string_element(js::StringIndex& text, double index) {
    const auto unit = text.at(index);
    return unit ? Value(js::string_from_code_units(std::u16string(1, *unit))) : Value();
}

/** `String.prototype.charCodeAt`: NaN out of range. */
[[nodiscard]] inline double string_char_code_at(const std::string& text, double index) {
    if (text.size() <= detail::short_text)
        return js::string_char_code_at(text, index);
    const double position = js::to_integer_or_infinity(index);
    const auto& units = detail::utf16_units(text);
    return js::array_has_index(units, position)
               ? static_cast<double>(units[js::array_index(position)])
               : std::numeric_limits<double>::quiet_NaN();
}

/** `String.prototype.charCodeAt` of a string a function reads through its code units. */
[[nodiscard]] inline double string_char_code_at(js::StringIndex& text, double index) {
    return js::string_char_code_at(text, index);
}

namespace detail {
/**
 * The method `key` names on `target`, a shape the site's cache has not
 * seen: empty where an accessor (a class's or the object's own) or
 * `Object.prototype` gives the function to call, which no cache keeps.
 */
[[nodiscard]] inline std::optional<MethodCache::Entry>
resolve_method_entry(const Object& target, std::string_view key, MethodCache& cache) {
    const auto slot = target.shape->find(key);
    const bool data = slot && !target.shape->properties()[*slot].accessor;
    if (find_accessor(target.shape->owner(), key) || (slot && !data) ||
        std::holds_alternative<ProxyState>(target.internal))
        return std::nullopt;
    MethodCache::Entry entry{};
    if (data)
        entry = {target.shape, nullptr, target.shape->version(), *slot};
    else if (const auto* method = find_method(target.shape->owner(), key))
        entry = {target.shape, method->thunk, target.shape->version(), 0};
    else {
        refuse_unrepresented(target.shape->owner(), key);
        if (js::object_prototype_has_property(key))
            return std::nullopt;
        throw js::NamedError("TypeError", "object." + std::string(key) + " is not a function");
    }
    cache.record(entry);
    return entry;
}
} // namespace detail

/**
 * Whether `object.key` is, through the site's cache, the class method whose
 * entry is `thunk`: the site then calls its typed body itself, else
 * `call_method`.
 */
[[nodiscard]] inline bool calls_method(const Value& object, std::string_view key,
                                       MethodCache& cache, MethodThunk thunk) {
    const auto* reference = object.get_if<ObjectRef>();
    if (!reference)
        return false;
    const Object& target = **reference;
    if (const auto* hit = cache.find(target.shape, key))
        return hit->thunk == thunk;
    const auto resolved = detail::resolve_method_entry(target, key, cache);
    return resolved && resolved->thunk == thunk;
}

/**
 * Retains the matched `Function` for the duration of a direct tagged-closure
 * call so a method that overwrites or deletes its own property mid-call cannot
 * destroy its captured environment while still reading from it.
 */
template <typename Environment> struct TaggedClosureEnv {
    Function keep;
    Environment* env = nullptr;
    [[nodiscard]] explicit operator bool() const noexcept { return env != nullptr; }
    [[nodiscard]] Environment* operator->() const noexcept { return env; }
};

template <typename Environment>
[[nodiscard]] inline TaggedClosureEnv<Environment> calls_tagged_closure(const Value& value,
                                                                        const void* tag) noexcept {
    const auto* fn = value.get_if<Function>();
    if (!fn)
        return {};
    if (auto* env = fn->tagged_environment<Environment>(tag))
        return {*fn, env};
    return {};
}

/** `object.key(...arguments)`: a class method or an own property holding a function, through the site's cache. */
[[nodiscard]] inline Value call_method(const Value& object, std::string_view key,
                                       MethodCache& cache, Args arguments) {
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (const auto* hit = cache.find(target.shape, key)) {
            return hit->thunk ? hit->thunk(object, arguments)
                              : call(target.slots[hit->slot], object, arguments);
        }
        const auto resolved = detail::resolve_method_entry(target, key, cache);
        if (!resolved) {
            PropertyCache property;
            return call(get(object, key, property), object, arguments);
        }
        return resolved->thunk ? resolved->thunk(object, arguments)
                               : call(target.slots[resolved->slot], object, arguments);
    }
    // Another receiver's property (an array's element) is read, then called with it as `this`.
    PropertyCache property;
    return call(get(object, key, property), object, arguments);
}

/** A read-first method resolution: either a direct class thunk (no Function allocation) or a callable Value. */
struct ResolvedMethod {
    MethodThunk thunk = nullptr;
    Value callable;
};

/**
 * Read-first method lookup through the site's `MethodCache`: avoids `std::string` allocation on
 * cache hits and avoids `Function` allocation when resolving class methods. Missing properties
 * return an empty callable (never throwing before argument evaluation).
 */
[[nodiscard]] inline ResolvedMethod resolve_method(const Value& object, std::string_view key,
                                                   MethodCache& cache) {
    if (is_nullish(object))
        detail::nullish_property(object, key, "read");
    if (const auto* reference = object.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (const auto* hit = cache.find(target.shape, key)) {
            if (hit->thunk)
                return {hit->thunk, Value()};
            return {nullptr, target.slots[hit->slot]};
        }
        const auto slot = target.shape->find(key);
        const bool data = slot && !target.shape->properties()[*slot].accessor;
        if (find_accessor(target.shape->owner(), key) || (slot && !data)) {
            PropertyCache property;
            return {nullptr, get(object, key, property)};
        }
        if (data) {
            cache.record({target.shape, nullptr, target.shape->version(), *slot});
            return {nullptr, target.slots[*slot]};
        }
        if (const auto* method = find_method(target.shape->owner(), key)) {
            cache.record({target.shape, method->thunk, target.shape->version(), 0});
            return {method->thunk, Value()};
        }
        PropertyCache property;
        return {nullptr, get(object, key, property)};
    }
    PropertyCache property;
    return {nullptr, get(object, key, property)};
}

/** Invokes a method previously resolved by `resolve_method`. */
[[nodiscard]] inline Value call_resolved_method(const ResolvedMethod& method, const Value& object,
                                                Args arguments) {
    if (method.thunk)
        return method.thunk(object, arguments);
    return call(method.callable, object, arguments);
}

/**
 * Whether the method `resolve_method` read, before the call's arguments ran,
 * is a tagged closure matching `tag`: a retaining handle to its environment,
 * so the site calls the typed body of the function it read, whatever the
 * arguments made of the property since. A class method (a thunk) is none.
 */
template <typename Environment>
[[nodiscard]] inline TaggedClosureEnv<Environment>
calls_tagged_closure(const ResolvedMethod& method, const void* tag) noexcept {
    return calls_tagged_closure<Environment>(method.callable, tag);
}

namespace detail {
/** The function a prototype names `key`, which the realm's `Table` makes once: `call(name, self, arguments)`. */
template <typename Table>
[[nodiscard]] Value prototype_function(std::string_view key,
                                       Value (*call)(const std::string&, const Value&, Args)) {
    auto& made = js::realm_scratch<Table>().made;
    auto found = made.find(key);
    if (found == made.end())
        found = made.emplace(std::string(key),
                             Value(Function(js::make_closure(
                                 std::tuple{std::string(key), call},
                                 [](auto& environment, Value self, Args arguments) -> Value {
                                     return std::get<1>(environment)(std::get<0>(environment), self,
                                                                     arguments);
                                 }))))
                    .first;
    return found->second;
}

[[nodiscard]] inline Value object_prototype_member(std::string_view key) {
    struct ObjectPrototypeMemberTable {
        std::map<std::string, Value, std::less<>> made;
    };
    return prototype_function<ObjectPrototypeMemberTable>(
        key, [](const std::string& name, const Value& self, Args arguments) -> Value {
            if (name == "toString")
                return Value(object_to_string(self));
            if (name == "valueOf")
                return self;
            if (name == "hasOwnProperty")
                return Value(has_own(self, property_key(argument(arguments, 0))));
            if (name == "propertyIsEnumerable") {
                const std::string key = property_key(argument(arguments, 0));
                if (const auto* object = self.get_if<ObjectRef>())
                    if (const auto slot = (*object)->shape->find(key))
                        return Value((*object)->shape->properties()[*slot].enumerable);
                if (const auto* function = self.get_if<Function>()) {
                    const Value own = function_properties(*function);
                    return Value(own.is<ObjectRef>() && has_own(own, key));
                }
                return Value(has_own(self, key) &&
                             !(key == "length" && (is_array(self) || self.is<std::string>())));
            }
            throw Unsupported("Object.prototype." + name + " is not represented.");
        });
}
} // namespace detail

namespace detail {
template <typename Members>
[[nodiscard]] Value read_prototype_member(const char* receiver, const Members& members,
                                          std::string_view key) {
    if (std::find(members.begin(), members.end(), key) != members.end())
        unrepresented_member(receiver, key);
    if (js::object_prototype_has_property(key))
        return object_prototype_member(key);
    return Value();
}
[[nodiscard]] inline Value prototype_read(const char* receiver,
                                          std::initializer_list<std::string_view> members,
                                          std::string_view key) {
    return read_prototype_member(receiver, members, key);
}
template <std::size_t N>
[[nodiscard]] Value prototype_read(const char* receiver,
                                   const std::array<std::string_view, N>& members,
                                   std::string_view key) {
    return read_prototype_member(receiver, members, key);
}
} // namespace detail

// ── builtin objects: Map, Set, WeakMap, WeakSet, typed arrays, buffers ─

namespace detail {
// The builtins' constructions from dynamic arguments (`new` of their class's value).
[[nodiscard]] inline Value construct_map(Args arguments);
[[nodiscard]] inline Value construct_set(Args arguments);
[[nodiscard]] inline Value construct_weak_map(Args arguments);
[[nodiscard]] inline Value construct_weak_set(Args arguments);
[[nodiscard]] inline Value construct_array_buffer(Args arguments);
[[nodiscard]] inline Value construct_weak_ref(Args arguments);
[[nodiscard]] inline Value weak_ref_deref_method(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_regexp(Args arguments);
[[nodiscard]] inline Value array_buffer_slice_method(const Value& self, Args arguments);
[[nodiscard]] inline Value regexp_test_method(const Value& self, Args arguments);
[[nodiscard]] inline Value regexp_exec_method(const Value& self, Args arguments);
[[nodiscard]] inline Value regexp_string_method(const Value& self, Args arguments);
[[nodiscard]] inline Value construct_date(Args arguments);
[[nodiscard]] inline Value date_time_method(const Value& self, Args arguments);
[[nodiscard]] inline Value date_set_time_method(const Value& self, Args arguments);
[[nodiscard]] inline Value date_iso_string_method(const Value& self, Args arguments);
[[nodiscard]] inline Value date_json_method(const Value& self, Args arguments);
template <js::DateField Field>
[[nodiscard]] Value date_get_utc_method(const Value& self, Args arguments);
template <js::DateField Field, std::size_t Arity>
[[nodiscard]] Value date_set_utc_method(const Value& self, Args arguments);
template <typename T> [[nodiscard]] Value construct_typed(Args arguments);
/** `Float32Array.from(values, map)` and `Float32Array.of(...values)` on the class's value. */
template <typename T> [[nodiscard]] Value typed_from_static(const Value& self, Args arguments);
template <typename T> [[nodiscard]] Value typed_of_static(const Value& self, Args arguments);
} // namespace detail

namespace detail {
// The methods a collection answers as properties (`map.get` read as a value, bound, called dynamically).
[[nodiscard]] inline Value collection_get_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_set_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_add_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_has_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_delete_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_clear_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_for_each_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_keys_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_values_method(const Value& self, Args arguments);
[[nodiscard]] inline Value collection_entries_method(const Value& self, Args arguments);
/** `typed[Symbol.iterator]()`: an iterator of its elements. */
[[nodiscard]] inline Value typed_iterator_method(const Value& self, Args arguments);
/** `iterator[Symbol.iterator]()`: the iterator. */
[[nodiscard]] inline Value iterator_self_method(const Value& self, Args) { return self; }
} // namespace detail

inline const Class map_class{"Map",
                             nullptr,
                             {{"get", &detail::collection_get_method},
                              {"set", &detail::collection_set_method},
                              {"has", &detail::collection_has_method},
                              {"delete", &detail::collection_delete_method},
                              {"clear", &detail::collection_clear_method},
                              {"forEach", &detail::collection_for_each_method},
                              {"keys", &detail::collection_keys_method},
                              {"values", &detail::collection_values_method},
                              {"entries", &detail::collection_entries_method},
                              {"@@iterator", &detail::collection_entries_method}},
                             {},
                             &detail::construct_map,
                             {}};
inline const Class set_class{"Set",
                             nullptr,
                             {{"add", &detail::collection_add_method},
                              {"has", &detail::collection_has_method},
                              {"delete", &detail::collection_delete_method},
                              {"clear", &detail::collection_clear_method},
                              {"forEach", &detail::collection_for_each_method},
                              {"keys", &detail::collection_keys_method},
                              {"values", &detail::collection_values_method},
                              {"entries", &detail::collection_entries_method},
                              {"@@iterator", &detail::collection_values_method}},
                             {},
                             &detail::construct_set,
                             {},
                             {"union", "intersection", "difference", "symmetricDifference",
                              "isSubsetOf", "isSupersetOf", "isDisjointFrom"}};
namespace detail {
inline const Method* collection_method(NativeKind kind, std::string_view key) {
    return find_method(kind == NativeKind::map ? &map_class : &set_class, key);
}
} // namespace detail
inline const Class weak_map_class{"WeakMap",
                                  nullptr,
                                  {{"get", &detail::collection_get_method},
                                   {"set", &detail::collection_set_method},
                                   {"has", &detail::collection_has_method},
                                   {"delete", &detail::collection_delete_method}},
                                  {},
                                  &detail::construct_weak_map,
                                  {}};
inline const Class weak_set_class{"WeakSet",
                                  nullptr,
                                  {{"add", &detail::collection_add_method},
                                   {"has", &detail::collection_has_method},
                                   {"delete", &detail::collection_delete_method}},
                                  {},
                                  &detail::construct_weak_set,
                                  {}};
inline const Class weak_ref_class{"WeakRef",
                                  nullptr,
                                  {{"deref", &detail::weak_ref_deref_method}},
                                  {},
                                  &detail::construct_weak_ref,
                                  {}};
inline const Class array_buffer_class{
    "ArrayBuffer",
    nullptr,
    {{"slice", &detail::array_buffer_slice_method}},
    {},
    &detail::construct_array_buffer,
    {},
    {"resize", "resizable", "maxByteLength", "transfer", "transferToFixedLength"}};
inline const Class regexp_class{
    "RegExp",
    nullptr,
    {{"test", &detail::regexp_test_method},
     {"exec", &detail::regexp_exec_method},
     {"toString", &detail::regexp_string_method}},
    {},
    &detail::construct_regexp,
    {},
    {"compile", "dotAll", "hasIndices", "multiline", "sticky", "unicodeSets"}};
/** Date: its time value and its UTC fields; local time is the platform's, which this runtime is not. */
inline const Class date_class{
    "Date",
    nullptr,
    {{"getTime", &detail::date_time_method},
     {"valueOf", &detail::date_time_method},
     {"setTime", &detail::date_set_time_method},
     {"toISOString", &detail::date_iso_string_method},
     {"toJSON", &detail::date_json_method},
     {"getUTCFullYear", &detail::date_get_utc_method<js::DateField::year>},
     {"getUTCMonth", &detail::date_get_utc_method<js::DateField::month>},
     {"getUTCDate", &detail::date_get_utc_method<js::DateField::date>},
     {"getUTCDay", &detail::date_get_utc_method<js::DateField::weekday>},
     {"getUTCHours", &detail::date_get_utc_method<js::DateField::hours>},
     {"getUTCMinutes", &detail::date_get_utc_method<js::DateField::minutes>},
     {"getUTCSeconds", &detail::date_get_utc_method<js::DateField::seconds>},
     {"getUTCMilliseconds", &detail::date_get_utc_method<js::DateField::milliseconds>},
     {"setUTCFullYear", &detail::date_set_utc_method<js::DateField::year, 3>},
     {"setUTCMonth", &detail::date_set_utc_method<js::DateField::month, 2>},
     {"setUTCDate", &detail::date_set_utc_method<js::DateField::date, 1>},
     {"setUTCHours", &detail::date_set_utc_method<js::DateField::hours, 4>},
     {"setUTCMinutes", &detail::date_set_utc_method<js::DateField::minutes, 3>},
     {"setUTCSeconds", &detail::date_set_utc_method<js::DateField::seconds, 2>},
     {"setUTCMilliseconds", &detail::date_set_utc_method<js::DateField::milliseconds, 1>}},
    {},
    &detail::construct_date,
    {},
    {"getDate",
     "getDay",
     "getFullYear",
     "getHours",
     "getMilliseconds",
     "getMinutes",
     "getMonth",
     "getSeconds",
     "getTimezoneOffset",
     "getYear",
     "setDate",
     "setFullYear",
     "setHours",
     "setMilliseconds",
     "setMinutes",
     "setMonth",
     "setSeconds",
     "setYear",
     "toDateString",
     "toGMTString",
     "toLocaleDateString",
     "toLocaleString",
     "toLocaleTimeString",
     "toString",
     "toTimeString",
     "toUTCString"}};

namespace detail {
/** A typed array class's table, by its element type. */
template <typename T> struct TypedClass;
#define BBL_IR_TYPED_CLASS(TYPE)                                                                   \
    template <> struct TypedClass<TYPE> {                                                          \
        static inline const Class table{                                                           \
            js::typed_array_name<TYPE>,                                                            \
            nullptr,                                                                               \
            {{"@@iterator", &typed_iterator_method}},                                              \
            {},                                                                                    \
            &construct_typed<TYPE>,                                                                \
            {{"from", &typed_from_static<TYPE>}, {"of", &typed_of_static<TYPE>}},                  \
            {"at",       "copyWithin",    "entries",        "every",                               \
             "fill",     "filter",        "find",           "findIndex",                           \
             "findLast", "findLastIndex", "forEach",        "includes",                            \
             "indexOf",  "join",          "keys",           "lastIndexOf",                         \
             "map",      "reduce",        "reduceRight",    "reverse",                             \
             "set",      "slice",         "some",           "sort",                                \
             "subarray", "toReversed",    "toLocaleString", "toSorted",                            \
             "toString", "values",        "with",           "BYTES_PER_ELEMENT"}};                 \
    };
BBL_IR_TYPED_CLASS(std::int8_t)
BBL_IR_TYPED_CLASS(std::uint8_t)
BBL_IR_TYPED_CLASS(js::ClampedByte)
BBL_IR_TYPED_CLASS(std::int16_t)
BBL_IR_TYPED_CLASS(std::uint16_t)
BBL_IR_TYPED_CLASS(std::int32_t)
BBL_IR_TYPED_CLASS(std::uint32_t)
BBL_IR_TYPED_CLASS(float)
BBL_IR_TYPED_CLASS(double)
#undef BBL_IR_TYPED_CLASS

/** An object of a builtin class holding `internal`. */
[[nodiscard]] inline Value make_builtin(const Class& cls, Internal internal) {
    return Value(js::make_ref<Object>(Shape::root(&cls), ObjectSlots{}, std::move(internal)));
}

template <typename T> [[nodiscard]] T* internal_of(const Value& value) {
    if constexpr (std::is_same_v<T, TypedArrayState>)
        if (const auto* native = value.get_if<EngineObject>()) {
            const Value* view = native->typed_view();
            return view ? internal_of<T>(*view) : nullptr;
        }
    const auto* reference = value.get_if<ObjectRef>();
    return reference ? std::get_if<T>(&(*reference)->internal) : nullptr;
}

} // namespace detail

inline const void* Value::object_identity(const ObjectRef& reference) {
    const auto* buffer = std::get_if<js::ArrayBuffer>(&reference->internal);
    return buffer && buffer->retains_storage() ? buffer->identity() : reference.get();
}

namespace detail {
template <typename T> [[nodiscard]] T* internal_of_if_alive(const Value& value) noexcept {
    const auto* reference = value.get_if<ObjectRef>();
    Object* object = reference ? reference->get_if_alive() : nullptr;
    return object ? std::get_if<T>(&object->internal) : nullptr;
}

#if BBLITE_WEB_OBJECTS
/** The platform object's native `T` a value holds (`HostObject`); a TypeError naming `what` otherwise. */
template <typename T> [[nodiscard]] T& host_of(const Value& value, std::string_view what) {
    if (const auto* host = internal_of<HostObject>(value))
        if (auto* held = host->get_if<T>())
            return *held;
    throw js::NamedError("TypeError", std::string(what) + " called on an incompatible receiver.");
}
#endif

/** A typed array of `cls` over `numbers`; `buffer` is its buffer's object when it has one. */
[[nodiscard]] inline Value make_typed_object(const Class& cls, TypedNumbers numbers,
                                             Value buffer = Value()) {
    return make_builtin(cls, TypedArrayState{std::move(numbers), std::move(buffer)});
}

/** The internal slot `T` of a builtin's receiver; another value is a TypeError. */
template <typename T> [[nodiscard]] T& receiver_of(const Value& value, const char* method) {
    if (auto* held = internal_of<T>(value))
        return *held;
    throw js::NamedError("TypeError",
                         std::string("Method ") + method + " called on an incompatible receiver");
}

[[nodiscard]] inline std::size_t typed_length(const TypedNumbers& numbers) {
    return std::visit([](const auto& values) { return values.size(); }, numbers);
}

} // namespace detail

/** An engine operation's tuple argument's element count (array or TypedArray); TypeError otherwise. */
[[nodiscard]] inline double tuple_size(const Value& tuple) {
    if (const auto* values = tuple.get_if<Array<Value>>())
        return static_cast<double>(values->size());
    if (const auto* ref = tuple.get_if<ObjectRef>()) {
        if (const auto* typed = detail::typed_numbers_of((*ref)->internal))
            return static_cast<double>(detail::typed_length(*typed));
    }
    if (const auto* object = tuple.get_if<EngineObject>())
        if (const auto length = object->member("length"))
            return to_number(*length);
    throw js::NamedError("TypeError", type_of(tuple) + " is not an array");
}

/** Element `index` of an engine operation's tuple argument (array, TypedArray, or indexed object). */
[[nodiscard]] inline double tuple_number(const Value& tuple, std::size_t index) {
    if (const auto* values = tuple.get_if<Array<Value>>()) {
        const auto* number = index < values->size() ? (*values)[index].get_if<double>() : nullptr;
        if (!number)
            throw js::NamedError("TypeError",
                                 "Lane " + std::to_string(index) + " of a tuple is not a number");
        return *number;
    }
    if (const auto* ref = tuple.get_if<ObjectRef>(); ref || tuple.is<EngineObject>()) {
        if (const auto* typed = ref ? detail::typed_numbers_of((*ref)->internal) : nullptr) {
            if (index >= detail::typed_length(*typed))
                throw js::NamedError("TypeError", "Lane " + std::to_string(index) +
                                                      " of a tuple is not a number");
            return to_number(detail::typed_element(*typed, static_cast<double>(index)));
        }
        const Value lane = element(tuple, static_cast<double>(index));
        if (const auto* number = lane.get_if<double>())
            return *number;
        throw js::NamedError("TypeError",
                             "Lane " + std::to_string(index) + " of a tuple is not a number");
    }
    throw js::NamedError("TypeError", type_of(tuple) + " is not an array");
}

/**
 * A tuple argument's first `count` number lanes, the tuple read once (a
 * colour array a store copies); a TypeError as `tuple_number` raises it.
 */
[[nodiscard]] inline js::Array<double> tuple_numbers(const Value& tuple, std::size_t count) {
    js::Array<double> lanes;
    for (std::size_t index = 0; index < count; ++index)
        lanes.push_back(tuple_number(tuple, index));
    return lanes;
}

/** A tuple argument's number lanes, all of them (a native library call's list). */
[[nodiscard]] inline js::Array<double> number_list(const Value& tuple) {
    return tuple_numbers(tuple, static_cast<std::size_t>(tuple_size(tuple)));
}

namespace detail {

/** The backing buffer object, shared by every view regardless of own properties. */
[[nodiscard]] inline const Value& typed_buffer(const TypedArrayState& typed) {
    if (typed.buffer.is<Undefined>())
        typed.buffer = make_builtin(
            array_buffer_class,
            std::visit([](const auto& values) { return values.buffer(); }, typed.numbers));
    return typed.buffer;
}

/**
 * `key` of a proxy, or of the proxy its target is: its `get` trap's answer, or its target's
 * property. A trap is given, and a getter runs on, the proxy that was read.
 */
[[nodiscard]] inline Value proxy_get(const std::pair<Value, Value>& pair, std::string_view key,
                                     const Value& receiver) {
    if (auto answered = call_trap(pair, "get", key, receiver))
        return *std::move(answered);
    const Value target = pair.first;
    if (const auto* inner = proxied(target))
        return proxy_get(*inner, key, receiver);
    if (const auto* reference = target.get_if<ObjectRef>()) {
        const Object& object = **reference;
        if (const auto* accessor = find_accessor(object.shape->owner(), key))
            return read_class_accessor(receiver, *accessor);
        if (const auto slot = object.shape->find(key))
            return own_value(receiver, object, *slot);
    }
    return get(target, key);
}

/** `proxy[key] = value`, as `proxy_get` reads. */
inline void proxy_set(const std::pair<Value, Value>& pair, std::string_view key, const Value& value,
                      const Value& receiver) {
    if (const auto answered = call_trap(pair, "set", key, value, receiver)) {
        if (!truthy(*answered))
            throw js::NamedError("TypeError",
                                 "'set' on proxy: trap returned falsish for property '" +
                                     std::string(key) + "'");
        return;
    }
    const Value target = pair.first;
    if (const auto* inner = proxied(target))
        return proxy_set(*inner, key, value, receiver);
    if (const auto* reference = target.get_if<ObjectRef>()) {
        const Object& object = **reference;
        if (const auto* accessor = find_accessor(object.shape->owner(), key))
            return write_class_accessor(receiver, *accessor, value);
        if (const auto slot = object.shape->find(key);
            slot && object.shape->properties()[*slot].accessor)
            return write_accessor(receiver, key, object.slots[*slot], value, Strictness::strict);
    }
    PropertyCache cache;
    set(target, key, value, cache);
}

[[nodiscard]] inline std::optional<Value> internal_get(const Value& object, std::string_view key) {
    namespace keys = shared::accessor_keys;
    const Object& target = **object.get_if<ObjectRef>();
    if (const auto* numbers = detail::typed_numbers_of(target.internal)) {
        if (const auto index = index_key(key))
            return typed_element(*numbers, static_cast<double>(*index));
        if (target.dictionary && target.shape->find(key))
            return std::nullopt;
        if (key == keys::typed::kLength)
            return Value(static_cast<double>(typed_length(*numbers)));
        if (key == keys::typed::kByteLength)
            return Value(std::visit(
                [](const auto& values) { return static_cast<double>(values.byte_length()); },
                *numbers));
        if (key == keys::typed::kByteOffset)
            return Value(std::visit(
                [](const auto& values) { return static_cast<double>(values.byte_offset()); },
                *numbers));
        if (key == keys::typed::kBuffer)
            return typed_buffer(std::get<TypedArrayState>(target.internal));
        return std::nullopt;
    }
    if (const auto* collection = std::get_if<Collection>(&target.internal)) {
        if (key == keys::collection::kSize && !collection->weak())
            return Value(static_cast<double>(collection->index.size()));
        return std::nullopt;
    }
    if (const auto* regexp = std::get_if<RegExpState>(&target.internal)) {
        if (key == keys::regexp::kLastIndex)
            return Value(regexp->regexp.last_index());
        if (key == keys::regexp::kSource)
            return Value(regexp->source);
        if (key == keys::regexp::kFlags)
            return Value(regexp->flags);
        if (const char flag = shared::regexp_flag_for_key(key); flag != '\0')
            return Value(regexp->flags.find(flag) != std::string::npos);
        return std::nullopt;
    }
    if (const auto* pair = proxied(object))
        return proxy_get(*pair, key, object);
    if (const auto* buffer = std::get_if<js::ArrayBuffer>(&target.internal)) {
        if (key == keys::array_buffer::kByteLength)
            return Value(static_cast<double>(buffer->byte_length()));
        if (key == "detached")
            return Value(buffer->detached());
    }
    return std::nullopt;
}

inline bool internal_set(const Value& object, std::string_view key, const Value& value) {
    if (const auto* pair = proxied(object)) {
        proxy_set(*pair, key, value, object);
        return true;
    }
    Object& target = **object.get_if<ObjectRef>();
    if (const auto* regexp = std::get_if<RegExpState>(&target.internal)) {
        if (key != shared::accessor_keys::regexp::kLastIndex)
            return false;
        regexp->regexp.last_index() = to_number(value);
        return true;
    }
    auto* numbers = detail::typed_numbers_of(target.internal);
    if (!numbers)
        return false;
    const auto property = typed_property_key(key);
    if (!property.numeric)
        return shared::is_typed_array_readonly_key(key) && !target.shape->find(key);
    // IntegerIndexedElementSet converts the RHS even for an invalid index.
    const double number = to_number(value);
    if (property.index)
        std::visit(
            [&](auto& values) {
                js::typed_array_write(values, static_cast<double>(*property.index), number);
            },
            *numbers);
    return true;
}
} // namespace detail

/**
 * An engine operation's typed-array argument of one of several element
 * types (`setThinInstances`' Float32Array or Float64Array, which the pin
 * retains either way): the value's native `js::TypedArray<T>`, sharing its
 * buffer; a TypeError naming `what` and the classes it takes for another
 * value, or a typed array of another element type.
 */
template <typename... T>
[[nodiscard]] std::variant<js::TypedArray<T>...> typed_array_of(const Value& value,
                                                                const char* what) {
    // A native one a dynamic place holds (`box_native`).
    if (auto found = native_if<std::variant<js::TypedArray<T>...>>(value))
        return *std::move(found);
    if (const auto* reference = value.get_if<ObjectRef>())
        if (const auto* numbers = detail::typed_numbers_of((**reference).internal)) {
            std::optional<std::variant<js::TypedArray<T>...>> found;
            (
                [&] {
                    if (const auto* typed = std::get_if<js::TypedArray<T>>(numbers);
                        typed && !found)
                        found.emplace(std::in_place_type<js::TypedArray<T>>, *typed);
                }(),
                ...);
            if (found)
                return *std::move(found);
        }
    std::string classes;
    ((classes +=
      (classes.empty() ? "" : " or a ") + std::string(detail::TypedClass<T>::table.name)),
     ...);
    throw js::NamedError("TypeError", std::string(what) + " takes a " + classes + ".");
}

template <typename... T, typename U>
    requires(std::is_same_v<U, T> || ...)
[[nodiscard]] std::variant<js::TypedArray<T>...> typed_array_of(js::TypedArray<U> value,
                                                                const char*) {
    return std::variant<js::TypedArray<T>...>(std::in_place_type<js::TypedArray<U>>,
                                              std::move(value));
}

template <typename... T, typename U>
[[nodiscard]] std::variant<js::TypedArray<T>...>
typed_array_of(std::optional<js::TypedArray<U>> value, const char* what) {
    return value ? typed_array_of<T...>(*std::move(value), what)
                 : typed_array_of<T...>(Value(), what);
}

/** A Float32Array or Float64Array argument as a view of its lanes (a thin instance's matrix), sharing its buffer. */
[[nodiscard]] inline js::NumericArrayView numeric_view(const Value& value, const char* what) {
    return std::visit([](auto typed) { return js::NumericArrayView(std::move(typed)); },
                      typed_array_of<float, double>(value, what));
}
[[nodiscard]] inline js::NumericArrayView numeric_view(js::TypedArray<float> value, const char*) {
    return js::NumericArrayView(std::move(value));
}
[[nodiscard]] inline js::NumericArrayView numeric_view(js::TypedArray<double> value, const char*) {
    return js::NumericArrayView(std::move(value));
}

/** A float/double/uint16/uint32 typed array or plain numeric array as a `NumericArrayView` (e.g. navmesh sources). */
[[nodiscard]] inline js::NumericArrayView nav_numeric_view(const Value& given, const char* what) {
    const Value value = is_array(given) ? detail::plain(given) : given;
    if (const auto* array = value.get_if<Array<Value>>()) {
        js::F32Array copy(array->size());
        for (std::size_t i = 0; i < array->size(); ++i)
            copy.store(i, static_cast<float>(to_number(element(value, static_cast<double>(i)))));
        return js::NumericArrayView(std::move(copy));
    }
    return std::visit([](auto typed) { return js::NumericArrayView(std::move(typed)); },
                      typed_array_of<float, double, std::uint32_t, std::uint16_t>(value, what));
}

/**
 * An engine operation's typed-array argument of one element type
 * (`setEffectUniforms`'s Float32Array), as `typed_array_of` reads it.
 */
template <typename T>
[[nodiscard]] js::TypedArray<T> typed_array(const Value& value, const char* what) {
    return std::get<0>(typed_array_of<T>(value, what));
}

/** An optional typed-array argument the run may leave absent: none for undefined (or null when `null`). */
template <typename T>
[[nodiscard]] std::optional<js::TypedArray<T>>
optional_typed_array(const Value& value, const char* what, bool null = false) {
    if (null ? value.is<js::Null>() : value.is<Undefined>())
        return std::nullopt;
    return typed_array<T>(value, what);
}

/**
 * `optional_typed_array` of an argument storage holds natively: the typed
 * array, or the one whose none is undefined. One whose none is null is
 * passed boxed, as the overload above checks it.
 */
template <typename T>
[[nodiscard]] std::optional<js::TypedArray<T>> optional_typed_array(js::TypedArray<T> value,
                                                                    const char*) {
    return std::optional<js::TypedArray<T>>(std::move(value));
}
template <typename T>
[[nodiscard]] std::optional<js::TypedArray<T>>
optional_typed_array(std::optional<js::TypedArray<T>> value, const char*) {
    return value;
}

/**
 * An engine operation's Uint8Array argument (`createTexture2DFromPixels`'s
 * pixels) as the `js::U8Array` view the engine takes, sharing its bytes.
 */
[[nodiscard]] inline js::U8Array u8_array(const Value& value, const char* what) {
    const auto pixels = typed_array<std::uint8_t>(value, what);
    return js::U8Array(pixels.buffer(), pixels.byte_offset(), pixels.size());
}

/** The same view of a native Uint8Array, sharing its bytes. */
[[nodiscard]] inline js::U8Array u8_array(const js::TypedArray<std::uint8_t>& pixels, const char*) {
    return js::U8Array(pixels.buffer(), pixels.byte_offset(), pixels.size());
}

// ── iteration ─────────────────────────────────────────────────────────

inline IteratorState::IteratorState(Value iterated, Kind iteration_kind)
    : source(std::move(iterated)), kind(iteration_kind) {
    if (const auto* object = source.get_if<EngineObject>(); object && object->is_collection())
        native = object->iterate(kind == Kind::keys     ? js::MapPart::keys
                                 : kind == Kind::values ? js::MapPart::values
                                                        : js::MapPart::entries);
    if (auto* collection = detail::internal_of<Collection>(source)) {
        ++collection->iterations;
        pinned = true;
    }
}

inline void IteratorState::finish() {
    if (!std::exchange(pinned, false))
        return;
    if (auto* collection = detail::internal_of_if_alive<Collection>(source)) {
        --collection->iterations;
        collection->compact();
    }
}

inline IteratorState::~IteratorState() { finish(); }

namespace detail {
/**
 * The elements of an array or a typed array, held dynamically or natively,
 * each read where it is when it is asked: what an iteration or a callback
 * sees of an array its body changes.
 */
class ListView {
public:
    /** The view of a value holding elements; none of another one. */
    [[nodiscard]] static std::optional<ListView> of(const Value& value) {
        if (const auto* values = value.get_if<Array<Value>>())
            return ListView(values, nullptr, nullptr);
        if (const auto* object = value.get_if<EngineObject>(); object && object->is_array())
            return ListView(nullptr, nullptr, object);
        if (const auto* numbers = typed_values(value))
            return ListView(nullptr, numbers, nullptr);
        return std::nullopt;
    }
    [[nodiscard]] std::size_t size() const {
        if (values_)
            return values_->size();
        return numbers_ ? typed_length(*numbers_)
                        : static_cast<std::size_t>(to_number(*native_->member("length")));
    }
    /** The element at `index`; none at a hole or past the end. */
    [[nodiscard]] std::optional<Value> present(std::size_t index) const {
        if (index >= size())
            return std::nullopt;
        if (numbers_)
            return typed_element(*numbers_, static_cast<double>(index));
        if (native_) {
            auto item = native_->item(static_cast<double>(index));
            const bool hole = (!item || item->is<Undefined>()) &&
                              native_->has_own(std::to_string(index)) == false;
            return hole ? std::nullopt : std::move(item);
        }
        // The slot is read once: a mirrored array reads its element from what it mirrors.
        const Value& slot = (*values_)[index];
        return slot.is<Hole>() ? std::nullopt : std::optional<Value>(slot);
    }
    /** The element at `index` as a read gives it: undefined at a hole or past the end. */
    [[nodiscard]] Value at(std::size_t index) const { return present(index).value_or(Value()); }

private:
    ListView(const Array<Value>* values, const TypedNumbers* numbers, const EngineObject* native)
        : values_(values), numbers_(numbers), native_(native) {}
    const Array<Value>* values_;
    const TypedNumbers* numbers_;
    const EngineObject* native_;
};
/** The view of an array argument; another value is a TypeError. The caller keeps `value` alive. */
[[nodiscard]] inline ListView list_view(const Value& value) {
    if (auto list = ListView::of(value))
        return *list;
    throw js::NamedError("TypeError", type_of(value) + " is not an array");
}
} // namespace detail

/** The next value of an iteration (a key, a value, or a [key, value] array); none at its end. */
[[nodiscard]] inline std::optional<Value> advance(IteratorState& state) {
    if (state.done)
        return std::nullopt;
    const auto pair = [](Value key, Value value) {
        return Value(Array<Value>{std::move(key), std::move(value)});
    };
    // The end releases the source, as an iterator done drops what it iterated.
    const auto end = [&]() -> std::optional<Value> {
        state.finish();
        state.done = true;
        state.source = Value();
        state.native.reset();
        return std::nullopt;
    };
    if (state.native) {
        auto step = state.native->next();
        return step.done ? end() : std::optional<Value>(std::move(*step.value));
    }
    if (const auto list = detail::ListView::of(state.source)) {
        if (state.position >= list->size())
            return end();
        const std::size_t index = state.position++;
        if (state.kind == IteratorState::Kind::values)
            return list->at(index);
        Value key(static_cast<double>(index));
        if (state.kind == IteratorState::Kind::keys)
            return key;
        return pair(std::move(key), list->at(index));
    }
    if (auto* collection = detail::internal_of<Collection>(state.source)) {
        while (state.position < collection->entries.size()) {
            const auto& [key, value] = collection->entries[state.position++];
            if (key.is<Hole>())
                continue;
            const Value& second = collection->keyed() ? value : key;
            if (state.kind == IteratorState::Kind::keys)
                return key;
            if (state.kind == IteratorState::Kind::values)
                return second;
            return pair(key, second);
        }
        return end();
    }
    if (state.source.is<ObjectRef>()) {
        // An `arguments` object, by its live length.
        const double index = static_cast<double>(state.position);
        if (!(index < to_number(get(state.source, "length"))))
            return end();
        ++state.position;
        return element(state.source, index);
    }
    throw std::logic_error("An iteration over a value that is no iterable.");
}

namespace detail {
/** An iterator result object: `{ value, done }`. */
[[nodiscard]] inline Value iterator_result(Value value, bool done) {
    static const Shape& result = Shape::literal({"value", "done"});
    return make_object(result, {std::move(value), Value(done)});
}
/** The result object of a generator's step. */
[[nodiscard]] inline Value step_result(const js::Iterator<Value>::Result& step) {
    return iterator_result(step.value ? *step.value : Value(), step.done);
}
/** `iterator.next()`: `{ value, done }`. */
inline Value iterator_next(const Value& self, Args) {
    auto& state = receiver_of<IteratorState>(self, "Iterator.prototype.next");
    auto next = advance(state);
    return iterator_result(next ? std::move(*next) : Value(), !next.has_value());
}
} // namespace detail

inline const Class iterator_class{
    "Iterator",
    nullptr,
    {{"next", &detail::iterator_next}, {"@@iterator", &detail::iterator_self_method}},
    {},
    nullptr,
    {},
    {"map", "filter", "take", "drop", "flatMap", "reduce", "toArray", "forEach", "some", "every",
     "find"}};

/** An iterator object over `source`: `map.keys()`, `set.entries()`, `array.values()`. */
[[nodiscard]] inline Value make_iterator(const Value& source, IteratorState::Kind kind) {
    return detail::make_builtin(iterator_class, IteratorState(source, kind));
}

namespace detail {
inline Value typed_iterator_method(const Value& self, Args) {
    if (!typed_values(self))
        throw js::NamedError("TypeError", "this is not a typed array.");
    return make_iterator(self, IteratorState::Kind::values);
}
/** A string's code points, each a string: what its iteration gives. */
[[nodiscard]] inline Array<Value> string_points(const std::string& text) {
    Array<Value> points;
    for (const auto& point : js::string_characters(text))
        points.push_back(Value(point));
    return points;
}
inline Value string_iterator_function() {
    struct Slot {
        Value function = Value(Function([](const Value& self, Args) {
            if (is_nullish(self))
                throw js::NamedError(
                    "TypeError", "String.prototype[Symbol.iterator] called on null or undefined");
            return make_iterator(Value(string_points(to_string(self))),
                                 IteratorState::Kind::values);
        }));
    };
    return js::realm_scratch<Slot>().function;
}

/** What every `arguments` object of a realm holds beside its values: one function each. */
struct ArgumentsMembers {
    Value iterator = array_prototype_read("@@iterator");
    Value callee = [] {
        const Value poison(Function([](const Value&, Args) -> Value {
            throw js::NamedError("TypeError",
                                 "'caller', 'callee', and 'arguments' properties may not be "
                                 "accessed on strict mode functions or the arguments objects for "
                                 "calls to them");
        }));
        return accessor_pair(poison, poison);
    }();
};
} // namespace detail

/**
 * `arguments`: an array-like object of what the call passed, whose `length`, iterator and
 * `callee` are its own and not enumerable.
 */
[[nodiscard]] inline Value make_arguments(Array<Value> values) {
    const auto& members = js::realm_scratch<detail::ArgumentsMembers>();
    auto made = js::make_ref<Object>(Shape::root(&arguments_class));
    Object& object = *made;
    double index = 0;
    for (auto& value : values)
        detail::add_property(object, js::number_to_string(index++), value, false, nullptr);
    detail::add_property(object, "length", Value(index), false, nullptr, false);
    detail::add_property(object, "callee", members.callee, true, nullptr, false);
    detail::add_property(object, "@@iterator", members.iterator, false, nullptr, false);
    return Value(std::move(made));
}

namespace detail {
/** `generator.next()`: the body runs to its next yield. A value passed in is unread. */
inline Value generator_next(const Value& self, Args) {
    return step_result(
        receiver_of<GeneratorState>(self, "Generator.prototype.next").iterator.next());
}
/** `generator.return(value)`: the body's pending finally blocks run, then it is done. */
inline Value generator_return(const Value& self, Args arguments) {
    return step_result(receiver_of<GeneratorState>(self, "Generator.prototype.return")
                           .iterator.resumed(js::Resumption<Value>(std::in_place_index<1>,
                                                                   argument(arguments, 0))));
}
} // namespace detail

inline const Class generator_class{"Generator",
                                   nullptr,
                                   {{"next", &detail::generator_next},
                                    {"return", &detail::generator_return},
                                    {"@@iterator", &detail::iterator_self_method}},
                                   {},
                                   nullptr,
                                   {},
                                   {"throw", "map", "filter", "take", "drop", "flatMap", "reduce",
                                    "toArray", "forEach", "some", "every", "find"}};

/** A generator function's call: the object of its coroutine's iterator, which has run nothing yet. */
[[nodiscard]] inline Value make_generator(js::Iterator<Value> iterator) {
    return detail::make_builtin(generator_class, GeneratorState{std::move(iterator)});
}

/** `iterator.next()` of a generator or an iterator object: its next result object. */
[[nodiscard]] inline Value iterator_step(const Value& iterator) {
    return detail::internal_of<GeneratorState>(iterator) ? detail::generator_next(iterator, {})
                                                         : detail::iterator_next(iterator, {});
}

/** `generator.return(value)`. */
inline Value generator_return(const Value& generator, const Value& value) {
    return detail::generator_return(generator, Args{value});
}

namespace detail {
/** Whether `value` is an object the program gives a `Symbol.iterator`. */
[[nodiscard]] inline bool has_own_iterator(const Value& value) {
    return is_program_object(value) && has_property(value, Value(std::string("@@iterator")));
}
} // namespace detail

[[nodiscard]] Value caught(const std::exception_ptr& error);

namespace detail {
/** The TypeError of an iteration over `value`, in V8's words. */
[[noreturn]] inline void throw_not_iterable(const Value& value) {
    std::string named = type_of(value);
    if (value.is<Null>() || value.is<bool>() || value.is<double>())
        named += " " + to_string(value);
    throw js::NamedError("TypeError",
                         named + " is not iterable (cannot read property Symbol(Symbol.iterator))");
}
} // namespace detail

/**
 * A `for...of`, a spread, `Array.from`: the values of an array (its live
 * length), a string's code points, a typed array's numbers, a Map's
 * entries, a Set's values, or what an iterator object, a generator or the
 * iterator of a program's own object has left. A generator it leaves before
 * its end is closed (its finally blocks run) and a program's iterator has
 * its `return()` called, an exception already unwinding keeping precedence
 * over a close's.
 */
class Iteration {
public:
    Iteration(const Iteration&) = delete;
    Iteration& operator=(const Iteration&) = delete;
    ~Iteration() noexcept(false) {
        if (open())
            js::close_iterator([&] { close(); }, exceptions_);
    }
    explicit Iteration(const Value& iterable) {
        if (const auto* values = iterable.get_if<Array<Value>>()) {
            fast_array_.emplace(*values);
        } else if (const auto* object = iterable.get_if<EngineObject>();
                   detail::typed_values(iterable) ||
                   (object && (object->is_array() || object->is_collection()))) {
            state_.emplace(iterable, object && object->kind() == detail::NativeKind::map
                                         ? IteratorState::Kind::entries
                                         : IteratorState::Kind::values);
        } else if (const auto* text = iterable.get_if<std::string>()) {
            fast_array_.emplace(detail::string_points(*text));
        } else if (const auto* collection = detail::internal_of<Collection>(iterable)) {
            if (collection->weak())
                detail::throw_not_iterable(iterable);
            state_.emplace(iterable, collection->keyed() ? IteratorState::Kind::entries
                                                         : IteratorState::Kind::values);
        } else if (detail::internal_of<IteratorState>(iterable)) {
            iterator_ = iterable;
        } else if (const auto* generator = detail::internal_of<GeneratorState>(iterable)) {
            generator_ = generator->iterator;
            exceptions_ = std::uncaught_exceptions();
        } else if (detail::has_own_iterator(iterable)) {
            PropertyCache cache;
            const Value fn = get(iterable, "@@iterator", cache);
            if (!fn.is<Function>())
                throw js::NamedError("TypeError", "Symbol.iterator is not a function");
            Value custom = call(fn, iterable, Args{});
            if (detail::internal_of<IteratorState>(custom)) {
                iterator_ = std::move(custom);
            } else if (const auto* gen = detail::internal_of<GeneratorState>(custom)) {
                generator_ = gen->iterator;
                exceptions_ = std::uncaught_exceptions();
            } else {
                custom_iterator_ = std::move(custom);
                custom_caches_ = std::make_unique<CustomCaches>();
                exceptions_ = std::uncaught_exceptions();
            }
        } else {
            detail::throw_not_iterable(iterable);
        }
    }

    /**
     * A loop over a generator or a program's iterator left by `pending`, what
     * it caught: one not done is closed, its close's error winning over a
     * return completion (the loop's own generator closed) but not over a
     * throw. The emitter calls it where a yield can close the loop.
     */
    void leave(const std::exception_ptr& pending) {
        if (!open() || dropping_activations)
            return;
        try {
            close();
        } catch (...) {
            if (!js::is_throw_completion(pending))
                throw;
        }
    }
    /** Whether leaving it closes an iterator: one that ended, or threw, is not closed. */
    [[nodiscard]] bool open() const {
        return !done_ && (generator_ || !custom_iterator_.is<Undefined>());
    }
    /** IteratorClose, but for the completion it leaves by. */
    void close() {
        done_ = true;
        if (generator_) {
            generator_->close();
            return;
        }
        static_cast<void>(custom_call("return", Args{}));
    }
    /**
     * A `yield*`'s `return(value)` or `throw(error)`, passed to the iterator's method of that
     * name: the step it answers, none for an iterator without a `return`.
     */
    [[nodiscard]] std::optional<js::Iterator<Value>::Result>
    resumed(const js::Resumption<Value>& resumption) {
        if (generator_ && !done_) {
            done_ = true;
            auto step = generator_->resumed(resumption);
            done_ = step.done;
            return step;
        }
        const auto* thrown = std::get_if<2>(&resumption);
        if (open()) {
            done_ = true;
            const auto step = thrown ? custom_call("throw", Args{caught(*thrown)})
                                     : custom_call("return", Args{std::get<1>(resumption)});
            if (step)
                return custom_step(*step);
        }
        done_ = true;
        if (!thrown)
            return std::nullopt;
        if (!custom_iterator_.is<Undefined>())
            close();
        throw js::NamedError("TypeError", "The iterator does not provide a 'throw' method");
    }
    [[nodiscard]] std::optional<Value> next() {
        if (done_)
            return std::nullopt;
        if (fast_array_) {
            if (fast_index_ >= fast_array_->size()) {
                fast_array_.reset();
                done_ = true;
                return std::nullopt;
            }
            return detail::read_slot((*fast_array_)[fast_index_++]);
        }
        if (state_)
            return advance(*state_);
        if (generator_) {
            auto step = generator_->next();
            done_ = step.done;
            return step.done ? std::nullopt : std::optional<Value>(std::move(*step.value));
        }
        if (!custom_iterator_.is<Undefined>()) {
            // A step that throws ends the iteration: its iterator is not closed.
            done_ = true;
            const Value step =
                call_method(custom_iterator_, "next", custom_caches_->next_cache, Args{});
            if (!is_object_like(step))
                throw js::NamedError("TypeError",
                                     "Iterator result " + to_string(step) + " is not an object");
            if (truthy(get(step, "done", custom_caches_->done_cache)))
                return std::nullopt;
            Value value = get(step, "value", custom_caches_->val_cache);
            done_ = false;
            return value;
        }
        return advance(*detail::internal_of<IteratorState>(iterator_));
    }

    /** Nothing closes it any more: its activation is dropped. */
    void abandon() noexcept { done_ = true; }
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(fast_array_);
        visitor(state_);
        visitor(iterator_);
        visitor(custom_iterator_);
        visitor(generator_);
    }

private:
    /** The program's iterator's `return` or `throw` called: its result object, none without one. */
    [[nodiscard]] std::optional<Value> custom_call(std::string_view name, Args arguments) {
        PropertyCache cache;
        const Value method = get(custom_iterator_, name, cache);
        if (is_nullish(method))
            return std::nullopt;
        Value result = call(method, custom_iterator_, arguments);
        if (!is_object_like(result))
            throw js::NamedError("TypeError", to_string(result) + " is not an object");
        return result;
    }
    [[nodiscard]] js::Iterator<Value>::Result custom_step(const Value& step) {
        const bool done = truthy(get(step, "done", custom_caches_->done_cache));
        Value value = get(step, "value", custom_caches_->val_cache);
        done_ = done;
        return {done, js::Nullable<Value>(std::move(value))};
    }
    struct CustomCaches {
        MethodCache next_cache;
        PropertyCache done_cache;
        PropertyCache val_cache;
    };
    std::optional<Array<Value>> fast_array_;
    std::size_t fast_index_ = 0;
    std::optional<IteratorState> state_;
    Value iterator_;
    Value custom_iterator_;
    std::optional<js::Iterator<Value>> generator_;
    std::unique_ptr<CustomCaches> custom_caches_;
    bool done_ = false;
    int exceptions_ = 0;
};

/**
 * What array destructuring takes off a value that is not statically an
 * array (`iterated`): a new array of its iteration's first `count` values
 * (fewer when it is done first; no step after it is), with `rest` all of
 * them. Without `rest`, an iteration not done is closed.
 */
[[nodiscard]] inline Value iterated(const Value& value, double count, bool rest) {
    Array<Value> values;
    Iteration iteration(value);
    while (rest || static_cast<double>(values.size()) < count) {
        auto next = iteration.next();
        if (!next)
            break;
        values.push_back(std::move(*next));
    }
    return Value(std::move(values));
}

namespace detail {
/** Whether `value` is one an `Iteration` takes, its own iteration's values. */
[[nodiscard]] inline bool iterable(const Value& value) {
    if (const auto* object = value.get_if<EngineObject>();
        object &&
        (object->is_array() || object->is_collection() || object->kind() == NativeKind::typed))
        return true;
    if (const auto* collection = internal_of<Collection>(value))
        return !collection->weak();
    if (internal_of<IteratorState>(value) || internal_of<GeneratorState>(value) ||
        typed_values(value) || value.is<Array<Value>>() || value.is<std::string>())
        return true;
    return has_own_iterator(value);
}
} // namespace detail

/** Every value an iteration gives, in an array. */
[[nodiscard]] inline Array<Value> collect(const Value& iterable) {
    Array<Value> values;
    Iteration iteration(iterable);
    while (auto next = iteration.next())
        values.push_back(std::move(*next));
    return values;
}

// ── Map, Set, WeakMap, WeakSet ───────────────────────────────────────

namespace detail {
/** The key, then the value, of each entry an iterable gives: an entry that is no object throws. */
template <typename Take> void each_entry(const Value& entries, Take&& take) {
    Iteration iteration(entries);
    while (const auto entry = iteration.next()) {
        if (!is_object_like(*entry))
            throw js::NamedError("TypeError", "Iterator value " + string_call(*entry) +
                                                  " is not an entry object");
        const Value key = get(*entry, "0");
        take(key, get(*entry, "1"));
    }
}

/** A new collection of `kind` and what `source`, where it is not nullish, gives it. */
[[nodiscard]] inline Value make_collection(const Class& cls, Collection::Kind kind,
                                           const Value& source) {
    Value made = make_builtin(cls, Collection(kind));
    if (is_nullish(source))
        return made;
    auto& collection = *internal_of<Collection>(made);
    if (collection.keyed())
        each_entry(source,
                   [&](const Value& key, Value value) { collection.put(key, std::move(value)); });
    else {
        Iteration iteration(source);
        while (auto value = iteration.next())
            collection.put(*value, Value());
    }
    return made;
}
} // namespace detail

/** `new Map(entries)`: each entry an array of a key and a value. */
[[nodiscard]] inline Value make_map(const Value& entries = Value()) {
    return detail::make_collection(map_class, Collection::Kind::map, entries);
}

/** `new Set(values)`. */
[[nodiscard]] inline Value make_set(const Value& values = Value()) {
    return detail::make_collection(set_class, Collection::Kind::set, values);
}

/** Constructs a native `js::Set<T>` from any dynamic JS iterable (string, generator, dynamic collection, etc.). */
template <typename T, typename Convert>
[[nodiscard]] js::Set<T> native_set_from_iterable(const Value& source, Convert&& convert) {
    js::Set<T> out;
    if (!is_nullish(source)) {
        Iteration iteration(source);
        while (auto item = iteration.next())
            out.add(convert(*item));
    }
    return out;
}

/** Appends to a native array each item a dynamic iterable gives, `convert`ed: a spread's, all of them read first. */
template <typename T, typename Convert>
void native_append_iterable(js::Array<T>& out, const Value& source, Convert&& convert) {
    js::Array<T> items;
    Iteration iteration(source);
    while (auto item = iteration.next())
        items.push_back(convert(*item));
    out.append_range(items);
}

[[nodiscard]] inline Value make_weak_map(const Value& entries = Value()) {
    return detail::make_collection(weak_map_class, Collection::Kind::weak_map, entries);
}
[[nodiscard]] inline Value make_weak_set(const Value& values = Value()) {
    return detail::make_collection(weak_set_class, Collection::Kind::weak_set, values);
}

namespace detail {
/**
 * Dispatches a collection method onto a structural Map/Set/ReadonlyMap/ReadonlySet
 * object (an ObjectRef without a native Collection slot that defines the method),
 * returning std::nullopt otherwise so the caller raises the incompatible-receiver TypeError.
 */
[[nodiscard]] inline std::optional<Value>
custom_collection_call(const Value& receiver, const char* method, Args arguments) {
    if (!is_program_object(receiver))
        return std::nullopt;
    if (!has_property(receiver, Value(std::string(method))))
        return std::nullopt;
    MethodCache cache;
    return call_method(receiver, method, cache, arguments);
}
} // namespace detail

/** `map.get(key)`. */
[[nodiscard]] inline Value map_get(const Value& map, const Value& key) {
    if (auto* held = detail::internal_of<Collection>(map))
        return held->get(key);
    if (const auto* object = map.get_if<EngineObject>())
        if (auto found = object->find(key))
            return *found ? **std::move(found) : Value();
    if (auto result = detail::custom_collection_call(map, "get", Args{key}))
        return *result;
    return detail::receiver_of<Collection>(map, "Map.prototype.get").get(key);
}

/** `map.set(key, value)`: the map. */
inline Value map_set(const Value& map, const Value& key, const Value& value) {
    if (auto* held = detail::internal_of<Collection>(map)) {
        held->put(key, value);
        return map;
    }
    if (const auto* object = map.get_if<EngineObject>())
        if (object->edit(detail::NativeEdit::set, key, value))
            return map;
    if (auto result = detail::custom_collection_call(map, "set", Args{key, value}))
        return *result;
    detail::receiver_of<Collection>(map, "Map.prototype.set").put(key, value);
    return map;
}

/** `set.add(value)`: the set. */
inline Value set_add(const Value& set, const Value& value) {
    if (auto* held = detail::internal_of<Collection>(set)) {
        held->put(value, Value());
        return set;
    }
    if (const auto* object = set.get_if<EngineObject>())
        if (object->edit(detail::NativeEdit::add, value, Value()))
            return set;
    if (auto result = detail::custom_collection_call(set, "add", Args{value}))
        return *result;
    detail::receiver_of<Collection>(set, "Set.prototype.add").put(value, Value());
    return set;
}

[[nodiscard]] inline bool collection_has(const Value& collection, const Value& key) {
    if (const auto* held = detail::internal_of<Collection>(collection))
        return held->has(key);
    if (const auto* object = collection.get_if<EngineObject>())
        if (const auto found = object->find(key))
            return found->has_value();
    if (auto result = detail::custom_collection_call(collection, "has", Args{key}))
        return truthy(*result);
    return detail::receiver_of<Collection>(collection, "has").has(key);
}
inline bool collection_delete(const Value& collection, const Value& key) {
    if (auto* held = detail::internal_of<Collection>(collection))
        return held->remove(key);
    if (const auto* object = collection.get_if<EngineObject>())
        if (const auto removed = object->edit(detail::NativeEdit::remove, key, Value()))
            return *removed;
    if (auto result = detail::custom_collection_call(collection, "delete", Args{key}))
        return truthy(*result);
    return detail::receiver_of<Collection>(collection, "delete").remove(key);
}
template <typename T> [[nodiscard]] inline js::WeakKey weak_key_identity(const js::Ref<T>& ref) {
    return js::WeakKey(ref);
}
template <typename T>
[[nodiscard]] inline js::WeakKey weak_key_identity(const js::Array<T>& values) {
    return js::WeakKey(values.retained_storage());
}
template <typename T>
[[nodiscard]] inline js::WeakKey weak_key_identity(const js::TypedArray<T>& values) {
    return js::WeakKey(values.shared_identity());
}
/** A native function's: none for one absent. */
template <detail::NativeFunction T>
[[nodiscard]] inline js::WeakKey weak_key_identity(const T& function) {
    if constexpr (requires { static_cast<bool>(function); })
        if (!function)
            return js::WeakKey{};
    return js::WeakKey::from_identity(function.identity());
}
template <typename T>
[[nodiscard]] inline js::WeakKey weak_key_identity(const std::optional<T>& value) {
    return value ? weak_key_identity(*value) : js::WeakKey{};
}
namespace detail {
template <typename T> std::optional<js::WeakKey> native_weak_key(const T& object) {
    if constexpr (js::is_ref_v<T> || is_native_array<T> || is_native_typed<T>)
        return weak_key_identity(object);
    else if (const auto identity = resolve_engine_object_weak_identity(object))
        return js::WeakKey(*identity);
    else
        return std::nullopt;
}
} // namespace detail
[[nodiscard]] inline js::WeakKey weak_key_identity(const Value& key) {
    if (const auto weak_key = Collection::weak_key_of(key))
        return *weak_key;
    if (const auto* engine = key.get_if<EngineObject>())
        return engine->weak_key();
    return js::WeakKey{};
}

[[nodiscard]] inline Value weak_map_get(const Value& map, const js::WeakKey& key) {
    auto& held = detail::receiver_of<Collection>(map, "WeakMap.prototype.get");
    if (!held.weak_entries)
        throw js::NamedError("TypeError", "WeakMap.prototype.get called on incompatible receiver");
    const auto found = held.weak_entries->get(key);
    return found ? *found : Value();
}
inline Value weak_map_set(const Value& map, const js::WeakKey& key, const Value& value) {
    auto& held = detail::receiver_of<Collection>(map, "WeakMap.prototype.set");
    if (!held.weak_entries)
        throw js::NamedError("TypeError", "WeakMap.prototype.set called on incompatible receiver");
    if (!key.valid())
        throw js::NamedError("TypeError", "Invalid value used as weak map key");
    held.weak_entries->set(key, value);
    return map;
}
inline Value weak_set_add(const Value& set, const js::WeakKey& key) {
    auto& held = detail::receiver_of<Collection>(set, "WeakSet.prototype.add");
    if (!held.weak_entries)
        throw js::NamedError("TypeError", "WeakSet.prototype.add called on incompatible receiver");
    if (!key.valid())
        throw js::NamedError("TypeError", "Invalid value used in weak set");
    held.weak_entries->set(key, Value());
    return set;
}
[[nodiscard]] inline bool weak_collection_has(const Value& collection, const js::WeakKey& key) {
    const auto& held = detail::receiver_of<Collection>(collection, "has");
    if (!held.weak_entries)
        throw js::NamedError("TypeError", "Weak collection has called on incompatible receiver");
    return held.weak_entries->has(key);
}
inline bool weak_collection_delete(const Value& collection, const js::WeakKey& key) {
    auto& held = detail::receiver_of<Collection>(collection, "delete");
    if (!held.weak_entries)
        throw js::NamedError("TypeError", "Weak collection delete called on incompatible receiver");
    return held.weak_entries->erase(key);
}

inline void collection_clear(const Value& collection) {
    if (auto* held = detail::internal_of<Collection>(collection)) {
        held->clear();
        return;
    }
    if (const auto* object = collection.get_if<EngineObject>())
        if (object->edit(detail::NativeEdit::clear, Value(), Value()))
            return;
    if (detail::custom_collection_call(collection, "clear", Args{}))
        return;
    detail::receiver_of<Collection>(collection, "clear").clear();
}

namespace detail {
/** Whether `value` is a Map or a Set, held dynamically or natively. */
[[nodiscard]] inline bool is_collection(const Value& value) {
    const auto* object = value.get_if<EngineObject>();
    return object ? object->is_collection() : internal_of<Collection>(value) != nullptr;
}
} // namespace detail

/** `map.forEach(callback, thisArg)` and `set.forEach(callback, thisArg)`. */
inline void collection_for_each(const Value collection, const Value callback,
                                const Value this_arg = Value()) {
    if (detail::is_collection(collection)) {
        IteratorState state(collection, IteratorState::Kind::entries);
        while (auto entry = advance(state)) {
            const auto& pair = *entry->get_if<Array<Value>>();
            static_cast<void>(call(callback, this_arg, Args{pair[1], pair[0], collection}));
        }
        return;
    }
    if (detail::custom_collection_call(collection, "forEach", Args{callback, this_arg}))
        return;
    static_cast<void>(detail::receiver_of<Collection>(collection, "forEach"));
}

[[nodiscard]] inline Value collection_iterator(const Value& collection, IteratorState::Kind kind) {
    if (detail::is_collection(collection))
        return make_iterator(collection, kind);
    const char* method = kind == IteratorState::Kind::keys     ? "keys"
                         : kind == IteratorState::Kind::values ? "values"
                                                               : "entries";
    if (auto result = detail::custom_collection_call(collection, method, Args{}))
        return *result;
    static_cast<void>(detail::receiver_of<Collection>(collection, "iterator"));
    return make_iterator(collection, kind);
}

// ── typed arrays and buffers ──────────────────────────────────────────

/** `new ArrayBuffer(length)`. */
[[nodiscard]] inline Value make_array_buffer(double length) {
    const auto size = js::to_index(length);
    if (!size)
        throw js::NamedError("RangeError", "Invalid array buffer length");
    return detail::make_builtin(array_buffer_class,
                                js::ArrayBuffer(std::vector<std::uint8_t>(*size)));
}

/** An engine operation's ArrayBuffer (`splat.splatsData`) as the object holding it, sharing its bytes. */
[[nodiscard]] inline Value array_buffer_value(js::ArrayBuffer buffer) {
    return detail::make_builtin(array_buffer_class, std::move(buffer));
}

/** `buffer.slice(begin, end)`: a new buffer of a copy of the relative byte range; a TypeError for another receiver. */
[[nodiscard]] inline Value array_buffer_slice(const Value& buffer, double begin, double end) {
    const auto* held = detail::internal_of<js::ArrayBuffer>(buffer);
    if (!held)
        throw js::NamedError("TypeError",
                             "Method ArrayBuffer.prototype.slice called on incompatible receiver " +
                                 to_string(buffer));
    return array_buffer_value(js::array_buffer_slice(*held, begin, end));
}

/**
 * An engine operation's ArrayBuffer argument (`splat.updateData(buffer)`):
 * the value's buffer, sharing its bytes; a TypeError naming `what` for
 * another value.
 */
[[nodiscard]] inline js::ArrayBuffer array_buffer_of(const Value& value, const char* what) {
    if (const auto* buffer = detail::internal_of<js::ArrayBuffer>(value))
        return *buffer;
    throw js::NamedError("TypeError", std::string(what) + " takes an ArrayBuffer.");
}

namespace detail {
/** A fresh typed array of `count` elements, each `number_at(index)` stored as a JavaScript number is. */
template <typename T, typename NumberAt>
[[nodiscard]] js::TypedArray<T> typed_array_of_numbers(std::size_t count, NumberAt number_at) {
    js::TypedArray<T> numbers(count);
    T* const dst = numbers.data();
    for (std::size_t index = 0; index < count; ++index)
        dst[index] = js::numeric_store_value<T>(number_at(index));
    return numbers;
}
} // namespace detail

namespace detail {
/** The elements `new Float32Array(source)` copies: a length's zeros, or those of an array or of any iterable (each ToNumber). */
template <typename T> [[nodiscard]] js::TypedArray<T> native_typed_copy(const Value& source) {
    if (source.is<Undefined>())
        return js::TypedArray<T>();
    if (const auto* count = source.get_if<double>())
        return js::TypedArray<T>(js::typed_array_length(*count));
    if (const auto* arr_ptr = source.get_if<Array<Value>>()) {
        // Fast-path dense numeric arrays without allocating a collect() copy;
        // any non-double element falls through to collect() to preserve exact
        // IterableToList snapshot semantics.
        const Array<Value> arr = *arr_ptr;
        const std::size_t count = arr.size();
        const Value* const src = arr.data();
        bool all_numbers = true;
        for (std::size_t i = 0; i < count; ++i) {
            if (!src[i].is<double>()) {
                all_numbers = false;
                break;
            }
        }
        if (all_numbers) {
            js::TypedArray<T> numbers(count);
            T* const dst = numbers.data();
            for (std::size_t i = 0; i < count; ++i)
                dst[i] = js::numeric_store_value<T>(*src[i].get_if<double>());
            return numbers;
        }
    }
    if (const auto* typed = typed_values(source)) {
        return std::visit(
            [](const auto& values) {
                const std::size_t count = values.size();
                js::TypedArray<T> numbers(count);
                T* const dst = numbers.data();
                if (values.owns_elements()) {
                    const auto* const src = values.data();
                    for (std::size_t i = 0; i < count; ++i)
                        dst[i] = js::numeric_store_value<T>(static_cast<double>(src[i]));
                } else {
                    for (std::size_t i = 0; i < count; ++i)
                        dst[i] = js::numeric_store_value<T>(static_cast<double>(values.load(i)));
                }
                return numbers;
            },
            *typed);
    }
    const auto values = collect(source);
    return typed_array_of_numbers<T>(values.size(),
                                     [&](std::size_t index) { return to_number(values[index]); });
}
} // namespace detail

/**
 * `new Float32Array(...)` and its kin: a length, the numbers of an array
 * or of any iterable (each ToNumber), or a view of an ArrayBuffer.
 */
template <typename T>
[[nodiscard]] Value make_typed(const Value& given = Value(), const Value& offset = Value(),
                               const Value& length = Value()) {
    const Value source = detail::plain(given);
    const Class& cls = detail::TypedClass<T>::table;
    if (const auto* buffer = detail::internal_of<js::ArrayBuffer>(source))
        return detail::make_typed_object(
            cls,
            js::TypedArray<T>(*buffer, is_nullish(offset) ? 0.0 : to_number(offset),
                              length.is<Undefined>() ? std::nullopt
                                                     : std::optional<double>(to_number(length))),
            source);
    return detail::make_typed_object(cls, detail::native_typed_copy<T>(source));
}

/** `new Float32Array(source)` of a value held dynamically, held natively. */
template <typename T> [[nodiscard]] js::TypedArray<T> native_typed_of(const Value& given) {
    const Value source = detail::plain(given);
    if (const auto* buffer = detail::internal_of<js::ArrayBuffer>(source))
        return js::TypedArray<T>(*buffer, 0.0, std::nullopt);
    return detail::native_typed_copy<T>(source);
}

/** `new Uint8Array(length)` held natively. */
template <typename T> [[nodiscard]] js::TypedArray<T> native_typed_of_length(double count) {
    return js::TypedArray<T>(js::typed_array_length(count));
}

/** `new Float32Array(numbers)` of a native number array, held natively. */
template <typename T>
[[nodiscard]] js::TypedArray<T> native_typed_from(const js::Array<double>& values) {
    return detail::typed_array_of_numbers<T>(values.size(),
                                             [&](std::size_t index) { return values[index]; });
}
template <typename T>
[[nodiscard]] js::TypedArray<T> native_typed_from(const Array<Value>& values) {
    return detail::typed_array_of_numbers<T>(
        values.size(), [&](std::size_t index) { return to_number(values[index]); });
}

/** `new Float32Array(values)` of a native typed array, held natively: its elements converted. */
template <typename T, typename S>
[[nodiscard]] js::TypedArray<T> native_typed_from(const js::TypedArray<S>& values) {
    return detail::typed_array_of_numbers<T>(
        values.size(), [&](std::size_t index) { return static_cast<double>(values.load(index)); });
}

/** The same held dynamically: a typed array object of the native elements. */
template <typename T, typename Values> [[nodiscard]] Value typed_value_from(const Values& values) {
    return detail::make_typed_object(detail::TypedClass<T>::table, native_typed_from<T>(values));
}

/** `new Uint8Array(buffer, offset, length)` held natively: a view sharing the buffer's bytes. */
template <typename T>
[[nodiscard]] js::TypedArray<T> native_typed_view(const Value& buffer, double offset,
                                                  std::optional<double> length = std::nullopt) {
    return js::TypedArray<T>(array_buffer_of(buffer, "A typed array view"), offset, length);
}

/** Converts a dynamic `end` argument for `TypedArray.prototype.fill`: `undefined` -> +inf, else `ToNumber`. */
[[nodiscard]] inline double typed_end_bound(const Value& value) {
    return value.is<Undefined>() ? std::numeric_limits<double>::infinity() : to_number(value);
}

/** `values.fill(value, start?, end?)` of a native typed array: the array. */
template <typename T>
js::TypedArray<T> native_typed_fill(js::TypedArray<T> values, double value, double start = 0.0,
                                    double end = std::numeric_limits<double>::infinity()) {
    values.buffer().require_attached();
    const auto stored = js::numeric_store_value<T>(value);
    if (values.owns_elements())
        js::array_fill_range(*values.storage(), stored, start, end);
    else
        js::array_fill_range(values, stored, start, end);
    return values;
}

namespace detail {
template <typename T, typename Read>
void native_typed_set_from(js::TypedArray<T>& target, std::size_t size, double offset, Read read) {
    target.buffer().require_attached();
    const auto start = js::typed_array_set_start(target.size(), size, offset);
    for (std::size_t i = 0; i < size; ++i)
        js::typed_array_write(target, static_cast<double>(start + i), read(i));
}

template <typename T, typename Read>
void native_typed_set_pure(js::TypedArray<T>& target, std::size_t size, double offset, Read read) {
    target.buffer().require_attached();
    const auto start = js::typed_array_set_start(target.size(), size, offset);
    if (target.owns_elements()) {
        T* const dst = target.data() + start;
        for (std::size_t i = 0; i < size; ++i)
            dst[i] = js::numeric_store_value<T>(read(i));
    } else {
        for (std::size_t i = 0; i < size; ++i)
            target.store(start + i, js::numeric_store_value<T>(read(i)));
    }
}
} // namespace detail

/** `target.set(source, offset)` from another native typed array or numeric array into a native typed array. */
template <typename T, typename U>
void native_typed_set(js::TypedArray<T> target, const js::TypedArray<U>& source,
                      double offset = 0.0) {
    if constexpr (std::is_same_v<T, U>) {
        js::typed_array_set(target, source, offset);
    } else {
        const auto buffer = source.buffer();
        buffer.require_attached();
        // Conversion can overwrite later source elements when the views alias.
        const auto input = target.buffer() == buffer ? source.copy_range(0, source.size()) : source;
        if (input.owns_elements()) {
            const U* const src = input.data();
            detail::native_typed_set_pure(target, input.size(), offset, [src](std::size_t i) {
                return static_cast<double>(src[i]);
            });
        } else {
            detail::native_typed_set_pure(target, input.size(), offset, [&](std::size_t i) {
                return static_cast<double>(input.load(i));
            });
        }
    }
}

template <typename T, typename... U>
void native_typed_set(js::TypedArray<T> target, const std::variant<js::TypedArray<U>...>& source,
                      double offset = 0.0) {
    std::visit([&](const auto& values) { native_typed_set(target, values, offset); }, source);
}

template <typename T>
void native_typed_set(js::TypedArray<T> target, const js::Array<double>& source,
                      double offset = 0.0) {
    const double* const src = source.elements().data();
    detail::native_typed_set_pure(target, source.size(), offset,
                                  [src](std::size_t i) { return src[i]; });
}

template <typename T>
void native_typed_set(js::TypedArray<T> target, Array<Value> source, double offset = 0.0) {
    // Capture the length once. Coercion can run user code and resize the array
    // or detach the target buffer, so fast-path contiguous double elements and
    // re-validate after any non-double coercion.
    target.buffer().require_attached();
    const std::size_t size = source.size();
    const auto start = js::typed_array_set_start(target.size(), size, offset);
    bool detached = false;
    if (target.owns_elements()) {
        T* const dst = target.data() + start;
        const Value* src = source.data();
        for (std::size_t i = 0; i < size; ++i) {
            if (i < source.size()) {
                if (const auto* number = src[i].get_if<double>()) {
                    if (!detached)
                        dst[i] = js::numeric_store_value<T>(*number);
                    continue;
                }
            }
            const double coerced = to_number(detail::array_element(source, static_cast<double>(i)));
            detached = target.buffer().detached();
            if (!detached)
                dst[i] = js::numeric_store_value<T>(coerced);
            src = source.data();
        }
        return;
    }
    for (std::size_t i = 0; i < size; ++i) {
        if (i < source.size()) {
            if (const auto* number = source[i].get_if<double>()) {
                if (!detached && start + i < target.size())
                    target.store(start + i, js::numeric_store_value<T>(*number));
                continue;
            }
        }
        const double value = to_number(detail::array_element(source, static_cast<double>(i)));
        detached = target.buffer().detached();
        if (!detached && start + i < target.size())
            target.store(start + i, js::numeric_store_value<T>(value));
    }
}

template <typename T>
void native_typed_set(js::TypedArray<T> target, const Value& given, double offset = 0.0) {
    const Value source = detail::plain(given);
    if (const auto* typed = detail::typed_values(source)) {
        native_typed_set(target, *typed, offset);
        return;
    }
    if (const auto* arr = source.get_if<Array<Value>>()) {
        native_typed_set(target, *arr, offset);
        return;
    }
    const double length =
        std::max(0.0, js::to_integer_or_infinity(to_number(get(source, "length"))));
    const auto len = js::buffer_view_index(length);
    detail::native_typed_set_from(target, len, offset, [&](std::size_t i) {
        return to_number(element(source, static_cast<double>(i)));
    });
}

template <typename T> [[nodiscard]] Value typed_value(js::TypedArray<T> typed);

namespace detail {
/** `map` of the typed array `values`, which the callback receives as `source`. Its callers hold every argument. */
template <typename T>
[[nodiscard]] js::TypedArray<T> map_typed(const js::TypedArray<T>& values, const Value& source,
                                          const Value& callback, const Value& receiver) {
    js::TypedArray<T> out(values.size());
    for (std::size_t index = 0; index < values.size(); ++index) {
        const Value mapped = call(callback, receiver,
                                  Args{Value(static_cast<double>(values.load(index))),
                                       Value(static_cast<double>(index)), source});
        js::typed_array_write(out, static_cast<double>(index), to_number(mapped));
    }
    return out;
}
} // namespace detail

/** `values.map(callback, thisArg)` of a native typed array: a new typed array of the same element type. */
template <typename T>
[[nodiscard]] js::TypedArray<T> native_typed_map(const js::TypedArray<T> values,
                                                 const Value callback,
                                                 const Value receiver = Value()) {
    return detail::map_typed(values, typed_value(values), callback, receiver);
}

/** A native typed array's `values[index]` as a value: undefined out of range. */
template <typename T>
[[nodiscard]] Value native_element(const js::TypedArray<T>& values, double index) {
    const auto element = native_element_optional(values, index);
    return element ? Value(*element) : Value();
}

/** A native array or typed array's `values[index]` unboxed directly as `T`, throwing `Unsupported` out of range. */
template <typename T, typename Container>
    requires HeldUnboxed<T>
[[nodiscard]] T native_element_unbox(const Container& values, double index) {
    const auto element = native_element_optional(values, index);
    if (!element)
        return unbox<T>(Value());
    if constexpr (std::is_same_v<std::remove_cvref_t<decltype(*element)>, T>)
        return *element;
    else
        return unbox<T>(box(*element));
}

/** A native typed array's `values[index]` as `number_or_nan` reads it. */
template <typename T>
[[nodiscard]] double native_number_or_nan(const js::TypedArray<T>& values, double index) {
    return js::array_has_index(values, index)
               ? static_cast<double>(values.load(js::accepted_index(index)))
               : std::numeric_limits<double>::quiet_NaN();
}

/** `native_element_optional` of the array or typed array of numbers a variant holds. */
template <typename... Containers>
[[nodiscard]] std::optional<double>
native_element_optional(const std::variant<Containers...>& values, double index) {
    return std::visit(
        [index](const auto& held) -> std::optional<double> {
            return native_element_optional(held, index);
        },
        values);
}

/** `native_element_present` of the array or typed array of numbers a variant holds. */
template <typename... Containers>
[[nodiscard]] double native_element_present(const std::variant<Containers...>& values, double index,
                                            const char* site) {
    return std::visit(
        [&](const auto& held) -> double { return native_element_present(held, index, site); },
        values);
}

/** `native_element` of the array or typed array of numbers a variant holds. */
template <typename... Containers>
[[nodiscard]] Value native_element(const std::variant<Containers...>& values, double index) {
    const auto element = native_element_optional(values, index);
    return element ? Value(*element) : Value();
}

/** `native_number_or_nan` of the array or typed array of numbers a variant holds. */
template <typename... Containers>
[[nodiscard]] double native_number_or_nan(const std::variant<Containers...>& values, double index) {
    return native_element_optional(values, index)
        .value_or(std::numeric_limits<double>::quiet_NaN());
}

/** `Float32Array.of(...values)`. */
template <typename T> [[nodiscard]] Value typed_of(std::initializer_list<Value> values) {
    return make_typed<T>(Value(Array<Value>(values)));
}

/** `Atomics.load(typedArray, index)` on a boxed integer typed array. */
[[nodiscard]] inline double atomics_load(const Value& typed, double index) {
    const auto* numbers = detail::typed_values(typed);
    if (!numbers)
        throw js::NamedError("TypeError", "Atomics.load requires an integer TypedArray");
    return std::visit(
        [&](const auto& values) -> double {
            using T = typename std::decay_t<decltype(values)>::value_type;
            if constexpr (std::is_integral_v<T>)
                return js::atomics_load(values, index);
            else
                throw js::NamedError("TypeError", "Atomics.load requires an integer TypedArray");
        },
        *numbers);
}

/** `Atomics.store(typedArray, index, value)` on a boxed integer typed array. */
inline double atomics_store(const Value& typed, double index, double value) {
    auto* numbers = detail::typed_values(typed);
    if (!numbers)
        throw js::NamedError("TypeError", "Atomics.store requires an integer TypedArray");
    return std::visit(
        [&](auto& values) -> double {
            using T = typename std::decay_t<decltype(values)>::value_type;
            if constexpr (std::is_integral_v<T>)
                return js::atomics_store(values, index, value);
            else
                throw js::NamedError("TypeError", "Atomics.store requires an integer TypedArray");
        },
        *numbers);
}

/** `Atomics.add/sub/and/or/xor/exchange` on a boxed integer typed array. */
template <js::AtomicOperation Operation>
inline double atomics_modify(const Value& typed, double index, double value) {
    auto* numbers = detail::typed_values(typed);
    if (!numbers)
        throw js::NamedError("TypeError", "Atomics requires an integer TypedArray");
    return std::visit(
        [&](auto& values) -> double {
            using T = typename std::decay_t<decltype(values)>::value_type;
            if constexpr (std::is_integral_v<T>)
                return js::atomics_modify<Operation>(values, index, value);
            else
                throw js::NamedError("TypeError", "Atomics requires an integer TypedArray");
        },
        *numbers);
}

/** `Atomics.compareExchange` on a boxed integer typed array. */
inline double atomics_compare_exchange(const Value& typed, double index, double expected,
                                       double replacement) {
    auto* numbers = detail::typed_values(typed);
    if (!numbers)
        throw js::NamedError("TypeError", "Atomics.compareExchange requires an integer TypedArray");
    return std::visit(
        [&](auto& values) -> double {
            using T = typename std::decay_t<decltype(values)>::value_type;
            if constexpr (std::is_integral_v<T>)
                return js::atomics_compare_exchange(values, index, expected, replacement);
            else
                throw js::NamedError("TypeError",
                                     "Atomics.compareExchange requires an integer TypedArray");
        },
        *numbers);
}

/** `Atomics.notify(typedArray, index, count)` on a boxed Int32Array. */
inline double atomics_notify(const Value& typed, double index, double count) {
    const auto* numbers = detail::typed_values(typed);
    if (!numbers)
        throw js::NamedError("TypeError", "Atomics.notify requires an Int32Array");
    const auto* i32 = std::get_if<js::I32Array>(numbers);
    if (!i32)
        throw js::NamedError("TypeError", "Atomics.notify requires an Int32Array");
    return js::atomics_notify(*i32, index, count);
}

/** A typed array a native call made fresh (`composeMat4`'s), as the program's value, not copied. */
template <typename T> [[nodiscard]] Value typed_value(js::TypedArray<T> typed) {
    return detail::make_typed_object(detail::TypedClass<T>::table, std::move(typed));
}

/** A nullable typed array a native call made (`invertMat4`'s): null, or the fresh typed array. */
template <typename T>
[[nodiscard]] Value nullable_typed_value(js::Nullable<js::TypedArray<T>> typed) {
    return typed.has_value() ? typed_value(std::move(*typed)) : Value(Null{});
}

/** A native `js::U8Array` view (a stream's chunk) as the program's Uint8Array, sharing its bytes. */
[[nodiscard]] inline Value u8_value(const js::U8Array& bytes) {
    return typed_value(js::TypedArray<std::uint8_t>(bytes.buffer(),
                                                    static_cast<double>(bytes.byte_offset()),
                                                    static_cast<double>(bytes.size())));
}

/** An `ImageData` of `data`. */
inline Value image_data_record(Value data, double width, double height) {
    static const Shape& shape = Shape::literal({"width", "height", "data"});
    return make_object(shape, {Value(width), Value(height), std::move(data)});
}

/**
 * A fresh typed array of a native array's numbers, of explicit element type `T`
 * (for example `float` from a `js::Array<double>` matrix).
 */
template <typename T, typename Numbers> [[nodiscard]] Value typed_copy_as(const Numbers& numbers) {
    return typed_value(detail::typed_array_of_numbers<T>(
        numbers.size(), [&](std::size_t index) { return static_cast<double>(numbers[index]); }));
}

/**
 * A fresh typed array of a native array's numbers, of its element type (a
 * `float` one a Float32Array): an engine record's matrix read as the
 * pin's typed array holds it.
 */
template <typename Numbers> [[nodiscard]] Value typed_copy(const Numbers& numbers) {
    return typed_copy_as<typename Numbers::value_type>(numbers);
}

/**
 * A pinned mesh-data factory's result (`createSphereData`): a fresh object
 * of its streams as typed arrays and its counts, in the pin's order.
 */
template <typename Data> [[nodiscard]] Value mesh_data_value(const Data& data) {
    static const Shape& shape =
        Shape::literal({"positions", "normals", "uvs", "indices", "vertexCount", "indexCount"});
    return make_object(shape,
                       {typed_copy(data.positions), typed_copy(data.normals), typed_copy(data.uvs),
                        typed_copy(data.indices), Value(static_cast<double>(data.vertex_count)),
                        Value(static_cast<double>(data.index_count))});
}

/** A pinned `...ToRef`'s writes: `out.x`, `out.y`, `out.z` in that order; `out`, which it returns. */
inline Value set_vec3(const Value& out, double x, double y, double z) {
    struct Caches {
        PropertyCache x, y, z;
    };
    auto& caches = js::realm_scratch<Caches>();
    set(out, "x", Value(x), caches.x);
    set(out, "y", Value(y), caches.y);
    set(out, "z", Value(z), caches.z);
    return out;
}

/** A native three-lane vector (a `Vec3d`) as the pin's fresh `{ x, y, z }`. */
template <typename Vector> [[nodiscard]] Value vec3_value(const Vector& vector) {
    static const Shape& shape = Shape::literal({"x", "y", "z"});
    return make_object(shape,
                       {Value(static_cast<double>(vector.x)), Value(static_cast<double>(vector.y)),
                        Value(static_cast<double>(vector.z))});
}

/** A number a native option may leave absent: none where it is nullish, else its ToNumber. */
[[nodiscard]] inline std::optional<double> nullish_number(const Value& value) {
    return is_nullish(value) ? std::nullopt : std::optional<double>(to_number(value));
}

/** A `{ x, y, z }` record as a native vector, each lane ToNumber, as the vector's lane type. */
template <typename Vector> [[nodiscard]] Vector vec3_point(const Value& point) {
    using Lane = std::remove_cvref_t<decltype(Vector{}.x)>;
    struct Caches {
        PropertyCache x, y, z;
    };
    auto& caches = js::realm_scratch<Caches>();
    return Vector{static_cast<Lane>(to_number(get(point, "x", caches.x))),
                  static_cast<Lane>(to_number(get(point, "y", caches.y))),
                  static_cast<Lane>(to_number(get(point, "z", caches.z)))};
}

/** A `{ x, y, z, w }` record as a four-lane native vector or quaternion. */
template <typename Vector> [[nodiscard]] Vector vec4_point(const Value& point) {
    using Lane = decltype(Vector{}.x);
    struct Caches {
        PropertyCache x, y, z, w;
    };
    auto& caches = js::realm_scratch<Caches>();
    return Vector{static_cast<Lane>(to_number(get(point, "x", caches.x))),
                  static_cast<Lane>(to_number(get(point, "y", caches.y))),
                  static_cast<Lane>(to_number(get(point, "z", caches.z))),
                  static_cast<Lane>(to_number(get(point, "w", caches.w)))};
}

/** A run-time array of point records, each as `read` takes it. */
template <typename Read> [[nodiscard]] auto record_list(const Value& given, Read read) {
    const Value list = detail::plain(given);
    const auto* values = list.get_if<Array<Value>>();
    if (!values)
        throw js::NamedError("TypeError", type_of(list) + " is not an array of points");
    std::vector<std::invoke_result_t<Read&, const Value&>> records;
    records.reserve(values->size());
    for (std::size_t index = 0; index < values->size(); ++index)
        records.push_back(read(element(list, static_cast<double>(index))));
    return records;
}

/** A run-time array of such arrays, each as `record_list` reads it. */
template <typename Read> [[nodiscard]] auto record_lists(const Value& given, Read read) {
    const Value lists = detail::plain(given);
    const auto* values = lists.get_if<Array<Value>>();
    if (!values)
        throw js::NamedError("TypeError", type_of(lists) + " is not an array of paths");
    std::vector<decltype(record_list(given, read))> paths;
    paths.reserve(values->size());
    for (std::size_t index = 0; index < values->size(); ++index)
        paths.push_back(record_list(element(lists, static_cast<double>(index)), read));
    return paths;
}

/** A run-time array of `{ x, y, z }` records (a builder's path) as native vectors (`vec3_point`). */
template <typename Vector> [[nodiscard]] std::vector<Vector> vec3_list(const Value& given) {
    return record_list(given, vec3_point<Vector>);
}

/** A run-time array of point arrays (a ribbon's paths), each as `vec3_list` reads it. */
template <typename Vector>
[[nodiscard]] std::vector<std::vector<Vector>> vec3_lists(const Value& given) {
    return record_lists(given, vec3_point<Vector>);
}

/**
 * `createNavMesh`'s run-time `offMeshConnections`, each record packed as
 * the wrapper's `setOffMeshConnections` reads it: its endpoints, radius
 * and direction, and `area`, `flags` and `userId` where present (null or
 * absent leaves the wrapper's own defaults, which the packer resolves).
 */
template <typename Connection>
[[nodiscard]] std::vector<Connection> off_mesh_connections(const Value& given) {
    const Value list = detail::plain(given);
    const auto* values = list.get_if<Array<Value>>();
    if (!values)
        throw js::NamedError("TypeError", type_of(list) + " is not an array of connections");
    struct Caches {
        PropertyCache start, end, radius, direction, area, flags, id;
    };
    auto& caches = js::realm_scratch<Caches>();
    const auto point = [](const Value& record) {
        return vec3_point<std::remove_cvref_t<decltype(Connection{}.start)>>(record);
    };
    std::vector<Connection> connections;
    connections.reserve(values->size());
    for (std::size_t index = 0; index < values->size(); ++index) {
        const Value record = element(list, static_cast<double>(index));
        Connection connection;
        connection.start = point(get(record, "startPosition", caches.start));
        connection.end = point(get(record, "endPosition", caches.end));
        connection.radius = static_cast<float>(to_number(get(record, "radius", caches.radius)));
        connection.bidirectional = truthy(get(record, "bidirectional", caches.direction));
        connection.area = nullish_number(get(record, "area", caches.area));
        connection.flags = nullish_number(get(record, "flags", caches.flags));
        connection.user_id = nullish_number(get(record, "userId", caches.id));
        connections.push_back(std::move(connection));
    }
    return connections;
}

/** `physicsRaycast`'s result as the pin returns it: its fields in the pin's order, `body` null on a miss. */
template <typename Result> [[nodiscard]] Value physics_raycast_value(const Result& result) {
    static const Shape& shape = Shape::literal(
        {"hasHit", "hitPoint", "hitNormal", "hitDistance", "triangleIndex", "body", "bodyIndex"});
    return make_object(shape, {Value(result.has_hit), vec3_value(result.hit_point),
                               vec3_value(result.hit_normal), Value(result.hit_distance),
                               Value(result.triangle_index), nullable_engine(result.body),
                               Value(result.body_index)});
}

#if BBLITE_HAS_PHYSICS_QUERIES
/**
 * `shapeProximity`'s or `shapeCast`'s result as the pin returns it
 * (src/physics/havok-queries.ts): a hit's fields with its scalar, the
 * proximity's `distance` or the cast's `fraction`; a miss's both scalars
 * and every point zero (`emptyResult`).
 */
template <typename Result>
[[nodiscard]] Value physics_shape_query_value(const Result& result, bool proximity) {
    static const Shape& distance_hit = Shape::literal(
        {"hasHit", "distance", "inputHitPoint", "hitPoint", "inputHitNormal", "hitNormal"});
    static const Shape& fraction_hit = Shape::literal(
        {"hasHit", "fraction", "inputHitPoint", "hitPoint", "inputHitNormal", "hitNormal"});
    static const Shape& miss = Shape::literal({"hasHit", "distance", "fraction", "inputHitPoint",
                                               "hitPoint", "inputHitNormal", "hitNormal"});
    if (!result.has_hit) {
        struct Origin {
            double x = 0.0, y = 0.0, z = 0.0;
        };
        const auto zero = [] { return vec3_value(Origin{}); };
        return make_object(miss,
                           {Value(false), Value(0.0), Value(0.0), zero(), zero(), zero(), zero()});
    }
    return make_object(proximity ? distance_hit : fraction_hit,
                       {Value(true), Value(result.distance_or_fraction),
                        vec3_value(result.input_point), vec3_value(result.point),
                        vec3_value(result.input_normal), vec3_value(result.normal)});
}
#endif

/** A native list of three-lane vectors as a fresh array of `{ x, y, z }` (`computePath`'s). */
template <typename Vectors> [[nodiscard]] Value vec3_list_value(const Vectors& vectors) {
    Array<Value> values;
    for (const auto& vector : vectors)
        values.push_back(vec3_value(vector));
    return Value(std::move(values));
}

/** `createDebugNavMeshGeometry`'s result: its streams as fresh typed arrays and their hash, in the pin's order. */
template <typename Geometry>
[[nodiscard]] Value nav_debug_geometry_value(const Geometry& geometry) {
    static const Shape& shape =
        Shape::literal({"positions", "normals", "indices", "positionsHash"});
    return make_object(shape, {typed_copy(geometry.positions), typed_copy(geometry.normals),
                               typed_copy(geometry.indices),
                               Value(static_cast<double>(geometry.positions_hash))});
}

/** `raycast`'s result: `{ hit: false }` on a miss, else `{ hit: true, hitPoint }`, as the pin returns them. */
template <typename Result> [[nodiscard]] Value nav_raycast_value(const Result& result) {
    static const Shape& miss = Shape::literal({"hit"});
    static const Shape& hit = Shape::literal({"hit", "hitPoint"});
    if (!result.hit)
        return make_object(miss, {Value(false)});
    return make_object(hit, {Value(true), vec3_value(result.hit_point)});
}

/** The dynamic object of a typed array: a native one's shared view. */
[[nodiscard]] inline const ObjectRef& typed_object(const Value& typed) {
    if (const auto* native = typed.get_if<EngineObject>())
        return *native->typed_view()->get_if<ObjectRef>();
    return *typed.get_if<ObjectRef>();
}

[[nodiscard]] inline TypedNumbers& typed_numbers(const Value& value, const char* method) {
    return detail::receiver_of<TypedArrayState>(value, method).numbers;
}

/** `typed.join(separator)`. */
[[nodiscard]] inline std::string typed_join(const Value& typed,
                                            const std::string& separator = ",") {
    static_cast<void>(typed_numbers(typed, "join"));
    return *detail::typed_text(typed, separator);
}

/** Dispatch the destination once. Native and boxed sources share the native set operations. */
template <typename Source>
void typed_set(const Value& typed, const Source& source, double offset = 0.0) {
    std::visit([&](auto& target) { native_typed_set(target, source, offset); },
               typed_numbers(typed, "set"));
}

/** `typed.subarray(begin, end)`: a view of the same elements, and of the same buffer object. */
[[nodiscard]] inline Value typed_subarray(const Value& typed, double begin, double end) {
    const auto& state = detail::receiver_of<TypedArrayState>(typed, "subarray");
    const Value& buffer = detail::typed_buffer(state);
    return std::visit(
        [&](const auto& values) {
            return detail::make_typed_object(*typed_object(typed)->shape->owner(),
                                             js::typed_array_subarray(values, begin, end), buffer);
        },
        state.numbers);
}

/** `typed.slice(begin, end)`: a copy. */
[[nodiscard]] inline Value typed_slice(const Value& typed, double begin, double end) {
    const auto& reference = typed_object(typed);
    return std::visit(
        [&](const auto& values) {
            return detail::make_typed_object(*reference->shape->owner(),
                                             js::typed_array_slice(values, begin, end));
        },
        typed_numbers(typed, "slice"));
}

// As `array_map` and the others: a call's receiver and callback are held as they were passed.
/** `typed.map(callback, thisArg)`: a new typed array of the same class. */
[[nodiscard]] inline Value typed_map(const Value typed, const Value callback,
                                     const Value receiver = Value()) {
    const auto& reference = typed_object(typed);
    return std::visit(
        [&](const auto& values) {
            return detail::make_typed_object(*reference->shape->owner(),
                                             detail::map_typed(values, typed, callback, receiver));
        },
        typed_numbers(typed, "map"));
}

/** `typed.reduce(callback, initial)` / `reduceRight`. */
[[nodiscard]] inline Value typed_reduce(const Value typed, const Value callback, bool right,
                                        std::optional<Value> initial) {
    return std::visit(
        [&](const auto& values) -> Value {
            const std::size_t length = values.size();
            std::optional<Value> accumulator = std::move(initial);
            for (std::size_t step = 0; step < length; ++step) {
                const std::size_t index = right ? length - 1 - step : step;
                const Value item(static_cast<double>(values.load(index)));
                if (!accumulator) {
                    accumulator = item;
                    continue;
                }
                accumulator =
                    call(callback, Value(),
                         Args{*accumulator, item, Value(static_cast<double>(index)), typed});
            }
            if (!accumulator)
                throw js::NamedError("TypeError", "Reduce of empty array with no initial value");
            return *accumulator;
        },
        typed_numbers(typed, right ? "reduceRight" : "reduce"));
}

namespace detail {
template <typename Step>
void typed_each(const Value typed, const char* name, const Value callback, const Value receiver,
                Step step) {
    std::visit(
        [&](const auto& values) {
            for (std::size_t index = 0; index < values.size(); ++index) {
                const Value item(static_cast<double>(values.load(index)));
                const Value outcome =
                    call(callback, receiver, Args{item, Value(static_cast<double>(index)), typed});
                if (!step(index, item, outcome))
                    return;
            }
        },
        typed_numbers(typed, name));
}
} // namespace detail

/** `typed.some(callback, thisArg)` (`every` with `all`). */
[[nodiscard]] inline bool typed_some(const Value& typed, const Value& callback, bool all = false,
                                     const Value& receiver = Value()) {
    bool result = all;
    detail::typed_each(typed, all ? "every" : "some", callback, receiver,
                       [&](std::size_t, const Value&, const Value& outcome) {
                           if (truthy(outcome) != all) {
                               result = !all;
                               return false;
                           }
                           return true;
                       });
    return result;
}

/** `typed.forEach(callback, thisArg)`. */
inline void typed_for_each(const Value& typed, const Value& callback,
                           const Value& receiver = Value()) {
    detail::typed_each(typed, "forEach", callback, receiver,
                       [](std::size_t, const Value&, const Value&) { return true; });
}

/** `typed.find(callback, thisArg)`. */
[[nodiscard]] inline Value typed_find(const Value& typed, const Value& callback,
                                      const Value& receiver = Value()) {
    Value found;
    detail::typed_each(typed, "find", callback, receiver,
                       [&](std::size_t, const Value& item, const Value& outcome) {
                           if (truthy(outcome)) {
                               found = item;
                               return false;
                           }
                           return true;
                       });
    return found;
}

/** `typed.findIndex(callback, thisArg)`. */
[[nodiscard]] inline double typed_find_index(const Value& typed, const Value& callback,
                                             const Value& receiver = Value()) {
    double found = -1.0;
    detail::typed_each(typed, "findIndex", callback, receiver,
                       [&](std::size_t index, const Value&, const Value& outcome) {
                           if (truthy(outcome)) {
                               found = static_cast<double>(index);
                               return false;
                           }
                           return true;
                       });
    return found;
}

/** `typed.filter(callback, thisArg)`. */
[[nodiscard]] inline Value typed_filter(const Value typed, const Value callback,
                                        const Value receiver = Value()) {
    const auto& reference = typed_object(typed);
    return std::visit(
        [&](const auto& values) -> Value {
            using Element = typename std::decay_t<decltype(values)>::value_type;
            std::vector<Element> kept;
            for (std::size_t index = 0; index < values.size(); ++index) {
                const Element raw = values.load(index);
                if (truthy(call(callback, receiver,
                                Args{Value(static_cast<double>(raw)),
                                     Value(static_cast<double>(index)), typed})))
                    kept.push_back(raw);
            }
            js::TypedArray<Element> out(kept.size());
            for (std::size_t index = 0; index < kept.size(); ++index)
                out.store(index, kept[index]);
            return detail::make_typed_object(*reference->shape->owner(), std::move(out));
        },
        typed_numbers(typed, "filter"));
}

/** Reverse the view in place, preserving the receiver's identity. */
inline Value typed_reverse(const Value& typed) {
    std::visit([](auto& values) { js::typed_array_reverse(values); },
               typed_numbers(typed, "reverse"));
    return typed;
}

/** `typed.copyWithin(target, start, end)`: the typed array. */
inline Value typed_copy_within(const Value& typed, double target, double start, double end) {
    std::visit([&](auto& values) { js::array_copy_within(values, target, start, end); },
               typed_numbers(typed, "copyWithin"));
    return typed;
}

/** `typed.fill(value, begin, end)`: the typed array. */
inline Value typed_fill(const Value& typed, double value, double begin, double end) {
    std::visit([&](auto& values) { native_typed_fill(values, value, begin, end); },
               typed_numbers(typed, "fill"));
    return typed;
}

/** `typed.indexOf(value, from)`: strict equality, NaN found nowhere. */
[[nodiscard]] inline double typed_index_of(const Value& typed, const Value& search,
                                           double from = 0.0) {
    const auto* number = search.get_if<double>();
    if (!number)
        return -1.0;
    return std::visit(
        [&](const auto& values) {
            return js::array_index_of(js::typed_array_numbers(values), *number, from);
        },
        typed_numbers(typed, "indexOf"));
}

/** `typed.includes(value, from)`: SameValueZero, NaN found. */
[[nodiscard]] inline bool typed_includes(const Value& typed, const Value& search,
                                         double from = 0.0) {
    const auto* number = search.get_if<double>();
    if (!number)
        return false;
    return std::visit(
        [&](const auto& values) {
            return js::array_includes(js::typed_array_numbers(values), *number, from);
        },
        typed_numbers(typed, "includes"));
}

/** `ArrayBuffer.isView(value)`. */
[[nodiscard]] inline bool is_view(const Value& value) {
    return detail::typed_values(value) != nullptr;
}

/**
 * `Array.from(iterable, project)` as a native array: each value is projected as it is taken, so a
 * projection that throws closes the iteration.
 */
template <typename T, typename Project>
[[nodiscard]] js::Array<T> native_from_value(const Value& iterable, Project&& project) {
    js::Array<T> values;
    const auto add = [&](const Value& value) {
        values.push_back(project(value, static_cast<double>(values.size())));
    };
    if (detail::iterable(iterable)) {
        Iteration iteration(iterable);
        while (const auto next = iteration.next())
            add(*next);
    } else {
        // An array-like object with a length (`{ length: 3 }`) reads its indices.
        PropertyCache cache;
        const auto length = js::to_index(to_number(get(iterable, "length", cache)));
        for (std::size_t index = 0; length && index < *length; ++index)
            add(element(iterable, static_cast<double>(index)));
    }
    return values;
}

/** `Array.from(iterable, map)`. */
[[nodiscard]] inline Value array_from(const Value& iterable, const Value map = Value()) {
    return Value(native_from_value<Value>(iterable, [&](const Value& value, double index) {
        return map.is<Undefined>() ? value : call(map, Value(), Args{value, Value(index)});
    }));
}

/**
 * `new AggregateError(errors, message, options)`: an error with its own
 * `message` and `cause` as `make_error` gives, then its own non-enumerable
 * `errors`, the array of what the iterable yields.
 */
[[nodiscard]] inline Value make_aggregate_error(const Value& errors,
                                                std::optional<std::string> message,
                                                const Value& options = Value()) {
    Value error = make_error("AggregateError", std::move(message), options);
    if (!detail::iterable(errors))
        detail::throw_not_iterable(errors);
    Value list = array_from(errors);
    Object& target = **error.get_if<ObjectRef>();
    target.shape = &target.shape->with("errors", false);
    target.slots.push_back(std::move(list));
    return error;
}

/** `make_aggregate_error` of a message held as a value. */
[[nodiscard]] inline Value make_aggregate_error_of(const Value& errors, const Value& message,
                                                   const Value& options = Value()) {
    return make_aggregate_error(errors, error_text(message), options);
}
namespace detail {
inline Value construct_map(Args arguments) { return make_map(argument(arguments, 0)); }
inline Value collection_get_method(const Value& self, Args arguments) {
    if (self.is<EngineObject>())
        return map_get(self, argument(arguments, 0));
    return receiver_of<Collection>(self, "Map.prototype.get").get(argument(arguments, 0));
}
inline Value collection_set_method(const Value& self, Args arguments) {
    if (self.is<EngineObject>())
        return map_set(self, argument(arguments, 0), argument(arguments, 1));
    receiver_of<Collection>(self, "Map.prototype.set")
        .put(argument(arguments, 0), argument(arguments, 1));
    return self;
}
inline Value collection_add_method(const Value& self, Args arguments) {
    if (self.is<EngineObject>())
        return set_add(self, argument(arguments, 0));
    receiver_of<Collection>(self, "Set.prototype.add").put(argument(arguments, 0), Value());
    return self;
}
inline Value collection_has_method(const Value& self, Args arguments) {
    if (self.is<EngineObject>())
        return Value(collection_has(self, argument(arguments, 0)));
    return Value(receiver_of<Collection>(self, "has").has(argument(arguments, 0)));
}
inline Value collection_delete_method(const Value& self, Args arguments) {
    if (self.is<EngineObject>())
        return Value(collection_delete(self, argument(arguments, 0)));
    return Value(receiver_of<Collection>(self, "delete").remove(argument(arguments, 0)));
}
inline Value collection_clear_method(const Value& self, Args) {
    if (self.is<EngineObject>())
        collection_clear(self);
    else
        receiver_of<Collection>(self, "clear").clear();
    return Value();
}
inline Value collection_for_each_method(const Value& self, Args arguments) {
    if (!self.is<EngineObject>())
        static_cast<void>(receiver_of<Collection>(self, "forEach"));
    collection_for_each(self, argument(arguments, 0), argument(arguments, 1));
    return Value();
}
inline Value collection_keys_method(const Value& self, Args) {
    if (!self.is<EngineObject>())
        static_cast<void>(receiver_of<Collection>(self, "iterator"));
    return make_iterator(self, IteratorState::Kind::keys);
}
inline Value collection_values_method(const Value& self, Args) {
    if (!self.is<EngineObject>())
        static_cast<void>(receiver_of<Collection>(self, "iterator"));
    return make_iterator(self, IteratorState::Kind::values);
}
inline Value collection_entries_method(const Value& self, Args) {
    if (!self.is<EngineObject>())
        static_cast<void>(receiver_of<Collection>(self, "iterator"));
    return make_iterator(self, IteratorState::Kind::entries);
}
inline Value construct_set(Args arguments) { return make_set(argument(arguments, 0)); }
inline Value construct_weak_map(Args arguments) { return make_weak_map(argument(arguments, 0)); }
inline Value construct_weak_set(Args arguments) { return make_weak_set(argument(arguments, 0)); }
inline Value construct_array_buffer(Args arguments) {
    return make_array_buffer(to_number(argument(arguments, 0)));
}

/** The RegExp `value` is, for `method`; a TypeError for another value. */
[[nodiscard]] inline const RegExpState& regexp_of(const Value& value, std::string_view method) {
    if (const auto* state = internal_of<RegExpState>(value))
        return *state;
    throw js::NamedError("TypeError", "Method RegExp.prototype." + std::string(method) +
                                          " called on incompatible receiver " + to_string(value));
}
} // namespace detail

/** A RegExp of an expression `bbl::js::RegExp` constructs, made of `source` and `flags`. */
[[nodiscard]] inline Value make_regexp(js::RegExp regexp, std::string source, std::string flags) {
    return detail::make_builtin(
        regexp_class, RegExpState{std::move(regexp), std::move(source), std::move(flags)});
}

/** `regexp.test(text)`. */
[[nodiscard]] inline bool regexp_test(const Value& regexp, const std::string& text) {
    return detail::regexp_of(regexp, "test").regexp.test(text);
}

namespace detail {
/** A RegExp match's whole and captures as the program reads them: an unmatched capture undefined. */
[[nodiscard]] inline Value match_value(const Array<js::Nullable<std::string>>& match) {
    Array<Value> groups;
    for (const auto& group : match)
        groups.push_back(group.has_value() ? Value(*group) : Value());
    return Value(std::move(groups));
}
} // namespace detail

/**
 * `regexp.exec(text)`: null, or its match and captures (an unmatched one
 * undefined), a global one's lastIndex advanced; its index, input and
 * groups are not held, which the frontend refuses to read.
 */
[[nodiscard]] inline Value regexp_exec(const Value& regexp, const std::string& text) {
    const auto match =
        detail::regexp_of(regexp, "exec").regexp.exec<js::Nullable<std::string>>(text);
    return match ? detail::match_value(*match) : Value(Null{});
}

/**
 * `text.match(regexp)`: a non-global one's match (`regexp_exec`); a global
 * one's every match's text from the start, null without one, its
 * lastIndex 0 after, an empty match stepping one unit on.
 */
[[nodiscard]] inline Value string_match(const std::string& text, const Value& regexp) {
    const auto& state = detail::regexp_of(regexp, "match");
    if (state.flags.find('g') == std::string::npos)
        return regexp_exec(regexp, text);
    state.regexp.last_index() = 0.0;
    Array<Value> matches;
    while (const auto match = state.regexp.exec<js::Nullable<std::string>>(text)) {
        const std::string whole = (*match)[0].value_or(std::string());
        if (whole.empty())
            state.regexp.last_index() += 1.0;
        matches.push_back(Value(whole));
    }
    return matches.empty() ? Value(Null{}) : Value(std::move(matches));
}

/**
 * `text.matchAll(regexp)`: every match of a global one, from its
 * lastIndex, on a copy of it (the regexp's own lastIndex unchanged), each
 * as `regexp_exec` answers it; a TypeError for a non-global one. The list
 * is whole before the program iterates it, which the copy makes alike.
 */
[[nodiscard]] inline Value string_match_all(const std::string& text, const Value& regexp) {
    const auto& state = detail::regexp_of(regexp, "matchAll");
    if (state.flags.find('g') == std::string::npos)
        throw js::NamedError("TypeError",
                             "String.prototype.matchAll called with a non-global RegExp argument");
    js::RegExp copy(state.source, true, state.flags.find('i') != std::string::npos,
                    state.flags.find('u') != std::string::npos);
    copy.last_index() = state.regexp.last_index();
    Array<Value> matches;
    while (const auto match = copy.exec<js::Nullable<std::string>>(text)) {
        if ((*match)[0].value_or(std::string()).empty())
            copy.last_index() += 1.0;
        matches.push_back(detail::match_value(*match));
    }
    return Value(std::move(matches));
}

// ── Date ─────────────────────────────────────────────────────────────

/** A Date of a time value, clipped (`new Date(milliseconds)`). */
[[nodiscard]] inline Value make_date(double milliseconds) {
    return detail::make_builtin(date_class, DateState{js::make_date(milliseconds)});
}

/** The time value of the Date `value` is; a TypeError for another value. */
[[nodiscard]] inline const js::Date& date_of(const Value& value) {
    if (const auto* state = detail::internal_of<DateState>(value))
        return state->date;
    throw js::NamedError("TypeError", "this is not a Date object.");
}

/** `new Date(text)`: an ISO date, or an ISO date and time with its zone; one without is local time, refused. */
[[nodiscard]] inline Value date_from_text(std::string_view text) {
    const js::ParsedDateTime parsed = js::parse_date_time_string(text);
    if (parsed.local)
        throw Unsupported("A Date parsed from a string without a time zone reads local time, "
                          "which this runtime does not represent.");
    return make_date(js::date_time_clip(parsed.milliseconds));
}

/**
 * `new Date(value)`: a Date's time value, a string parsed, else the value
 * as a number.
 */
[[nodiscard]] inline Value new_date(const Value& value) {
    if (const auto* state = detail::internal_of<DateState>(value))
        return make_date(*state->date);
    if (const auto* text = value.get_if<std::string>())
        return date_from_text(*text);
    return make_date(to_number(value));
}

/** `date.getTime()` and `date.valueOf()`. */
[[nodiscard]] inline double date_time(const Value& date) { return *date_of(date); }

/** `date.setTime(milliseconds)`: stores and returns the clipped time value. */
inline double date_set_time(const Value& date, double milliseconds) {
    const js::Date& time = date_of(date);
    return *time = js::date_time_clip(milliseconds);
}

/** `date.toISOString()`: a RangeError for an invalid date. */
[[nodiscard]] inline std::string date_iso_string(const Value& date) {
    const js::Date& time = date_of(date);
    if (!std::isfinite(*time))
        throw js::NamedError("RangeError", "Invalid time value");
    return js::date_iso_string(time);
}

namespace detail {
inline Value construct_date(Args arguments) {
    if (arguments.size() > 1)
        throw Unsupported("A Date of calendar fields reads them in local time, which this "
                          "runtime does not represent.");
    return arguments.empty() ? make_date(js::epoch_milliseconds()) : new_date(arguments[0]);
}
inline Value date_time_method(const Value& self, Args) { return Value(date_time(self)); }
inline Value date_set_time_method(const Value& self, Args arguments) {
    const js::Date& time = date_of(self);
    return Value(*time = js::date_time_clip(to_number(argument(arguments, 0))));
}
inline Value date_iso_string_method(const Value& self, Args) {
    return Value(date_iso_string(self));
}
/** `date.toJSON()`: its ISO form, null for an invalid date. */
inline Value date_json_method(const Value& self, Args) {
    return std::isfinite(date_time(self)) ? Value(date_iso_string(self)) : Value(Null{});
}
template <js::DateField Field> Value date_get_utc_method(const Value& self, Args) {
    return Value(js::date_utc_field(date_of(self), Field));
}
/** A `setUTC<Field>` called dynamically: up to `Arity` fields, a missing first one NaN. */
template <js::DateField Field, std::size_t Arity>
Value date_set_utc_method(const Value& self, Args arguments) {
    const js::Date& date = date_of(self);
    const std::size_t count = std::clamp<std::size_t>(arguments.size(), 1, Arity);
    double fields[4] = {};
    for (std::size_t index = 0; index < count; ++index)
        fields[index] = to_number(argument(arguments, index));
    switch (count) {
    case 1:
        return Value(js::date_set_utc(date, Field, {fields[0]}));
    case 2:
        return Value(js::date_set_utc(date, Field, {fields[0], fields[1]}));
    case 3:
        return Value(js::date_set_utc(date, Field, {fields[0], fields[1], fields[2]}));
    default:
        return Value(js::date_set_utc(date, Field, {fields[0], fields[1], fields[2], fields[3]}));
    }
}
} // namespace detail

/**
 * `text.replace(pattern, replacement)` and `replaceAll`: a RegExp or a
 * string pattern, a function replacement called with the match, its
 * captures, its offset and the text, or a string replacement's
 * substitutions, over bbl::js's owners.
 */
[[nodiscard]] inline std::string string_replace(std::string text, const Value& pattern,
                                                const Value& replacement, bool all) {
    // `text` is a snapshot: a replacement callback may write the variable it was read from.
    if (const auto* state = detail::internal_of<RegExpState>(pattern)) {
        const bool global = state->flags.find('g') != std::string::npos;
        if (all && !global)
            throw js::NamedError("TypeError", "replaceAll must be called with a global RegExp");
        if (replacement.is<Function>())
            return state->regexp.replace_with(text, [&](const js::RegExpReplacement& match) {
                std::vector<Value> arguments;
                arguments.reserve(match.groups.size() + 2);
                for (const auto& group : match.groups)
                    arguments.push_back(group.has_value() ? Value(*group) : Value());
                arguments.push_back(Value(match.offset));
                arguments.push_back(Value(text));
                return to_string(call(replacement, Value(), arguments));
            });
        return state->regexp.replace(text, to_string(replacement));
    }
    const std::string search = to_string(pattern);
    if (replacement.is<Function>())
        return js::string_replace_with(
            text, search,
            [&](const std::string& match, double offset, const std::string& input) {
                const std::array<Value, 3> packed{Value(match), Value(offset), Value(input)};
                return to_string(call(replacement, Value(), packed));
            },
            all);
    return js::string_replace(text, search, to_string(replacement), all);
}

/**
 * A RegExp's `source` from a pattern (EscapeRegExpPattern): a `/` neither
 * escaped nor in a class is escaped, an empty pattern is `(?:)`.
 */
[[nodiscard]] inline std::string regexp_source(const std::string& pattern) {
    if (pattern.empty())
        return "(?:)";
    std::string source;
    bool escaped = false;
    bool in_class = false;
    for (const char character : pattern) {
        if (!escaped && !in_class && character == '/')
            source += '\\';
        source += character;
        if (escaped)
            escaped = false;
        else if (character == '\\')
            escaped = true;
        else if (character == '[')
            in_class = true;
        else if (character == ']')
            in_class = false;
    }
    return source;
}

namespace detail {
/**
 * `new RegExp(pattern, flags)` made at run time: a RegExp's source or the
 * pattern's string, and the g and i flags. A `u` pattern is rewritten over
 * UTF-16 units only at compile time (`regexpConstruction`).
 */
inline Value construct_regexp(Args arguments) {
    const Value pattern = argument(arguments, 0);
    const Value given = argument(arguments, 1);
    const auto* from = internal_of<RegExpState>(pattern);
    std::string source = from ? from->source : pattern.is<Undefined>() ? "" : to_string(pattern);
    const std::string flags = !given.is<Undefined>() ? to_string(given) : from ? from->flags : "";
    for (std::size_t index = 0; index < flags.size(); ++index) {
        if (flags.find(flags[index], index + 1) != std::string::npos ||
            (flags[index] != 'g' && flags[index] != 'i' && flags[index] != 'u'))
            throw js::NamedError("SyntaxError",
                                 "Invalid flags supplied to RegExp constructor '" + flags + "'");
        if (flags[index] == 'u')
            throw Unsupported("A RegExp made at run time with the u flag is not represented: its "
                              "pattern is rewritten over UTF-16 units at compile time.");
    }
    try {
        js::RegExp regexp(source, flags.find('g') != std::string::npos,
                          flags.find('i') != std::string::npos);
        return make_regexp(std::move(regexp), from ? from->source : regexp_source(source), flags);
    } catch (const std::regex_error&) {
        throw js::NamedError("SyntaxError", "Invalid regular expression: /" + source + "/" + flags);
    }
}
inline Value regexp_test_method(const Value& self, Args arguments) {
    return Value(regexp_test(self, to_string(argument(arguments, 0))));
}
inline Value regexp_exec_method(const Value& self, Args arguments) {
    return regexp_exec(self, to_string(argument(arguments, 0)));
}
inline Value regexp_string_method(const Value& self, Args) {
    static_cast<void>(receiver_of<RegExpState>(self, "RegExp.prototype.toString"));
    return Value(to_string(self));
}
} // namespace detail

/** `new RegExp(pattern, flags)` made at run time (`detail::construct_regexp`). */
[[nodiscard]] inline Value new_regexp(const Value& pattern, const Value& flags) {
    return detail::construct_regexp(Args{pattern, flags});
}

namespace detail {
inline Value array_buffer_slice_method(const Value& self, Args arguments) {
    const Value end = argument(arguments, 1);
    return array_buffer_slice(self, to_number(argument(arguments, 0)),
                              end.is<Undefined>() ? std::numeric_limits<double>::infinity()
                                                  : to_number(end));
}
template <typename T> Value construct_typed(Args arguments) {
    return make_typed<T>(argument(arguments, 0), argument(arguments, 1), argument(arguments, 2));
}
template <typename T> Value typed_from_static(const Value&, Args arguments) {
    return make_typed<T>(array_from(argument(arguments, 0), argument(arguments, 1)));
}
template <typename T> Value typed_of_static(const Value&, Args arguments) {
    return make_typed<T>(Value(arguments.to_array()));
}
} // namespace detail

// URLSearchParams: the runtime's js::SearchParams.

namespace detail {
[[nodiscard]] inline Value construct_search_params(Args arguments);
inline Value search_params_get_method(const Value& self, Args arguments);
inline Value search_params_has_method(const Value& self, Args arguments);
inline Value search_params_set_method(const Value& self, Args arguments);
inline Value search_params_delete_method(const Value& self, Args arguments);
inline Value search_params_string_method(const Value& self, Args arguments);
} // namespace detail

inline const Class search_params_class{
    "URLSearchParams",
    nullptr,
    {{"get", &detail::search_params_get_method},
     {"has", &detail::search_params_has_method},
     {"set", &detail::search_params_set_method},
     {"delete", &detail::search_params_delete_method},
     {"toString", &detail::search_params_string_method}},
    {},
    &detail::construct_search_params,
    {},
    {"append", "getAll", "entries", "forEach", "keys", "values", "sort", "size"}};

/** The query list of the URLSearchParams `value` is; a TypeError for another value. */
[[nodiscard]] inline const js::SearchParams& search_params_of(const Value& value) {
    if (const auto* state = detail::internal_of<SearchParamsState>(value))
        return state->params;
    throw js::NamedError("TypeError", "this is not a URLSearchParams object.");
}

[[nodiscard]] inline Value object_entries(const Value& value, bool values_only);

/**
 * `new URLSearchParams(init)`, by the constructor's steps: another
 * URLSearchParams's list or an iterable's pairs, each an iterable of
 * exactly two values (the sequence step); an object's enumerable own
 * properties in order (the record step); otherwise a string's query, its
 * `?` stripped, or none.
 */
[[nodiscard]] inline Value new_search_params(const Value& init = Value()) {
    const auto built = [](js::SearchParams params) {
        return detail::make_builtin(search_params_class, SearchParamsState{std::move(params)});
    };
    std::vector<std::array<std::string, 2>> pairs;
    if (const auto* other = detail::internal_of<SearchParamsState>(init)) {
        for (std::size_t index = 0; const auto* entry = other->params.entry_at(index); ++index)
            pairs.push_back({entry->first, entry->second});
    } else if (detail::iterable(init) && !init.is<std::string>()) {
        Iteration iteration(init);
        while (auto pair = iteration.next()) {
            // A pair is an object: a string's code points are not one.
            const auto items = pair->is<std::string>() ? Array<Value>() : collect(*pair);
            if (items.size() != 2)
                throw js::NamedError("TypeError",
                                     "Each query pair must be an iterable [name, value] tuple");
            pairs.push_back({to_string(items[0]), to_string(items[1])});
        }
    } else if (init.is<ObjectRef>() || init.is<Function>() || init.is<EngineObject>()) {
        const Value entries = object_entries(init, false);
        for (const auto& entry : *entries.get_if<Array<Value>>()) {
            const auto& pair = *entry.get_if<Array<Value>>();
            pairs.push_back({to_string(pair[0]), to_string(pair[1])});
        }
    } else {
        return built(js::SearchParams(init.is<Undefined>() ? std::string() : to_string(init)));
    }
    return built(js::SearchParams::from_pairs(pairs));
}

/** `params.get(name)`: the first value of `name`, or null. */
[[nodiscard]] inline Value search_params_get(const Value& params, const std::string& name) {
    auto found = search_params_of(params).get(name);
    return found.has_value() ? Value(std::move(found.value())) : Value(Null{});
}

/** `params.has(name)`, or `params.has(name, value)`. */
[[nodiscard]] inline bool search_params_has(const Value& params, const std::string& name,
                                            const std::optional<std::string>& value = {}) {
    const auto& query = search_params_of(params);
    return value ? query.has(name, *value) : query.has(name);
}

/** `params.set(name, value)`. */
inline void search_params_set(const Value& params, const std::string& name,
                              const std::string& value) {
    search_params_of(params).set(name, value);
}

/** `params.delete(name)`, or `params.delete(name, value)`. */
inline void search_params_delete(const Value& params, const std::string& name,
                                 const std::optional<std::string>& value = {}) {
    const auto& query = search_params_of(params);
    if (value)
        query.remove(name, *value);
    else
        query.remove(name);
}

/** `params.toString()`: the list serialized as a query, without its `?`. */
[[nodiscard]] inline std::string search_params_string(const Value& params) {
    return search_params_of(params).to_string();
}

namespace detail {
inline Value construct_search_params(Args arguments) {
    return new_search_params(argument(arguments, 0));
}
/** The optional second argument of `has` and `delete`: absent where undefined. */
inline std::optional<std::string> search_params_value(Args arguments) {
    const Value& value = argument(arguments, 1);
    return value.is<Undefined>() ? std::nullopt : std::optional<std::string>(to_string(value));
}
inline Value search_params_get_method(const Value& self, Args arguments) {
    return search_params_get(self, to_string(argument(arguments, 0)));
}
inline Value search_params_has_method(const Value& self, Args arguments) {
    return Value(
        search_params_has(self, to_string(argument(arguments, 0)), search_params_value(arguments)));
}
inline Value search_params_set_method(const Value& self, Args arguments) {
    search_params_set(self, to_string(argument(arguments, 0)), to_string(argument(arguments, 1)));
    return Value();
}
inline Value search_params_delete_method(const Value& self, Args arguments) {
    search_params_delete(self, to_string(argument(arguments, 0)), search_params_value(arguments));
    return Value();
}
inline Value search_params_string_method(const Value& self, Args) {
    return Value(search_params_string(self));
}
} // namespace detail

// ── object literals, rest, delete, classes as values ────────────────

/**
 * A literal's data member (`a: v`, later ones overwriting): defines the own
 * property, an accessor of the same key replaced by data.
 */
inline void define(const Value& object, std::string_view key, const Value& value,
                   PropertyCache& cache) {
    Object& target = **object.get_if<ObjectRef>();
    if (const auto* hit = cache.find_write(target.shape)) {
        if (hit->kind == PropertyCache::Kind::transition) {
            target.shape = static_cast<const Shape*>(hit->target);
            target.slots.push_back(value);
        } else {
            target.slots[hit->slot] = value;
        }
        return;
    }
    if (const auto slot = target.shape->find(key)) {
        if (target.shape->properties()[*slot].accessor)
            target.own_properties()[*slot].accessor = false;
        else if (!target.shape->is_dictionary())
            cache.record({target.shape, nullptr, 0, *slot, PropertyCache::Kind::data});
        target.slots[*slot] = value;
        return;
    }
    detail::add_property(target, key, value, false,
                         target.shape->is_dictionary() ? nullptr : &cache);
}

/** A literal's accessor member (`get k() {}`, `set k(v) {}`): its getter and setter functions. */
inline void define_accessor(const Value& object, std::string_view key, Value get, Value set) {
    Object& target = **object.get_if<ObjectRef>();
    Value pair = detail::accessor_pair(std::move(get), std::move(set));
    if (const auto slot = target.shape->find(key)) {
        if (!target.shape->properties()[*slot].accessor)
            target.own_properties()[*slot].accessor = true;
        target.slots[*slot] = std::move(pair);
        return;
    }
    detail::add_property(target, key, pair, true, nullptr);
}

/** A property key a template takes. */
template <std::size_t Size> struct ShapeKey {
    char text[Size]{};
    // NOLINTNEXTLINE(google-explicit-constructor): a string literal is the argument.
    consteval ShapeKey(const char (&key)[Size]) { std::copy_n(key, Size, text); }
};

/** The shape of a literal of `Keys`, found once. */
template <ShapeKey... Keys> [[nodiscard]] const Shape& literal_shape() {
    static const Shape& shape =
        Shape::literal({std::string_view(Keys.text, sizeof(Keys.text) - 1)...});
    return shape;
}

/** An empty object literal, its members defined after. */
[[nodiscard]] inline Value make_literal() {
    return Value(js::make_ref<Object>(Shape::root(nullptr)));
}

[[nodiscard]] inline std::vector<std::pair<std::string, std::uint32_t>>
own_keys(const Object& object, bool enumerable_only = true);
[[nodiscard]] inline Array<std::string> key_names(const Value& value);

namespace detail {
// Copying properties checks enumerability as each key is visited. JSON and
// structured clone instead select enumerable names before running any getter.
enum class Enumerability { at_visit, at_snapshot };

// A getter, a recipient setter, or a recursive clone can delete a key and
// shift other slots. Snapshot names before reading *any* values, including
// the indexed elements that precede an array's ordinary properties.
struct NamedKeys {
    const Object& object;
    Enumerability when;
    std::uint64_t version;
    std::vector<std::pair<std::string, std::uint32_t>> keys;

    explicit NamedKeys(const Object& target, Enumerability mode = Enumerability::at_snapshot)
        : object(target), when(mode), version(target.shape->version()),
          keys(own_keys(target, mode == Enumerability::at_snapshot)) {}

    template <typename Visit>
    void each(Value receiver, Visit visit,
              std::initializer_list<std::string_view> excluded = {}) const {
        for (const auto& [key, original] : keys) {
            if (std::find(excluded.begin(), excluded.end(), key) != excluded.end())
                continue;
            // Shared shapes only append. Redefinition or deletion switches to
            // a new dictionary version and invalidates the saved slot.
            auto slot = original;
            if (object.shape->version() != version) {
                const auto current = object.shape->find(key);
                if (!current)
                    continue;
                slot = *current;
            }
            if (when == Enumerability::at_snapshot || object.shape->properties()[slot].enumerable)
                visit(key, own_value(receiver, object, slot));
        }
    }
};
/** Snapshot both sets of keys before reading values. A getter in an element
 * can replace or remove later elements, grow the array or change its properties. */
template <typename Element, typename Property>
void each_array_property(Array<Value> values, Enumerability when, Element element,
                         Property property, std::initializer_list<std::string_view> excluded = {}) {
    const Value own = array_properties(values);
    std::optional<NamedKeys> names;
    if (const auto* props = own.get_if<ObjectRef>())
        names.emplace(**props, when);
    std::vector<std::size_t> indices;
    for (std::size_t i = 0; i < values.size(); ++i)
        if (!values[i].is<Hole>())
            indices.push_back(i);
    for (const auto i : indices)
        if (i < values.size() && !values[i].is<Hole>())
            element(i, Value(values[i]));
    if (names)
        names->each(Value(values), property, excluded);
}
} // namespace detail

/** Each own enumerable property, in order, skipping excluded names. */
template <typename Visit>
void each_own_property(Value source, std::initializer_list<std::string_view> excluded,
                       Visit visit) {
    const auto kept = [&](std::string_view key) {
        return std::find(excluded.begin(), excluded.end(), key) == excluded.end();
    };
    if (const auto* proxied = detail::proxied(source)) {
        for (const std::string& key : key_names(proxied->first))
            if (kept(key)) {
                PropertyCache cache;
                visit(key, get(source, key, cache));
            }
        return;
    }
    if (const auto* engine_object = source.get_if<EngineObject>()) {
        if (const Value* view = engine_object->typed_view())
            return each_own_property(*view, excluded, visit);
        if (const auto keys = engine_object->own_keys()) {
            // Each is read at its turn: a visit may write or remove the next ones.
            for (const std::string& key : *keys)
                if (kept(key) && *engine_object->has_own(key)) {
                    const auto value = engine_object->member(key);
                    // A promise native code holds has no dynamic form.
                    if (!value)
                        detail::dynamic_engine_object("property read of '" + key + "'");
                    visit(key, *value);
                }
            return;
        }
        if (const auto list = engine_object_reads().keys) {
            if (const auto names = list(*engine_object)) {
                const auto read = engine_object_reads().get;
                for (const std::string& key : *names) {
                    if (!kept(key))
                        continue;
                    Value val;
                    if (read)
                        if (auto answered = read(*engine_object, key))
                            val = *std::move(answered);
                    visit(key, val);
                }
                return;
            }
        }
        detail::dynamic_engine_object("own properties");
    }
    if (const auto* reference = source.get_if<ObjectRef>()) {
        const detail::NamedKeys names(**reference, detail::Enumerability::at_visit);
        if (const auto* typed = detail::typed_numbers_of((*reference)->internal)) {
            const std::size_t length = detail::typed_length(*typed);
            for (std::size_t index = 0; index < length; ++index) {
                const std::string key = std::to_string(index);
                if (kept(key))
                    visit(key, detail::typed_element(*typed, static_cast<double>(index)));
            }
        }
        names.each(source, visit, excluded);
    } else if (const auto* values = source.get_if<Array<Value>>()) {
        detail::each_array_property(
            *values, detail::Enumerability::at_visit,
            [&](std::size_t index, const Value& value) {
                const auto key = std::to_string(index);
                if (kept(key))
                    visit(key, value);
            },
            visit, excluded);
    } else if (const auto* function = source.get_if<Function>()) {
        const Value own = detail::function_properties(*function);
        if (const auto* properties = own.get_if<ObjectRef>())
            detail::NamedKeys(**properties, detail::Enumerability::at_visit)
                .each(source, visit, excluded);
    } else if (const auto* text = source.get_if<std::string>()) {
        const auto characters = js::string_split(*text, "");
        for (std::size_t index = 0; index < characters.size(); ++index)
            if (kept(std::to_string(index)))
                visit(std::to_string(index), Value(characters[index]));
    }
}

/** A literal's `...source`: its own enumerable properties; null or undefined has none. */
inline void define_spread(const Value& object, const Value& source) {
    each_own_property(source, {}, [&](const std::string& key, const Value& value) {
        PropertyCache cache;
        define(object, key, value, cache);
    });
}

/** `const { a, ...rest } = source`: the properties of `source` that `excluded` does not name, into `rest`. */
inline void define_rest(const Value& rest, const Value& source,
                        std::initializer_list<std::string_view> excluded) {
    if (is_nullish(source))
        throw js::NamedError("TypeError", "Cannot destructure '" + to_string(source) +
                                              "' as it is " + to_string(source) + ".");
    each_own_property(source, excluded, [&](const std::string& key, const Value& value) {
        PropertyCache cache;
        define(rest, key, value, cache);
    });
}

/** An object literal with spreads or accessors, its members defined in the order of the calls (`js::ArrayLiteral`). */
class ObjectLiteral {
public:
    ObjectLiteral&& define(std::string_view key, const Value& value, PropertyCache& cache) && {
        ir::define(object_, key, value, cache);
        return std::move(*this);
    }
    ObjectLiteral&& define_accessor(std::string_view key, Value get, Value set) && {
        ir::define_accessor(object_, key, std::move(get), std::move(set));
        return std::move(*this);
    }
    ObjectLiteral&& define_spread(const Value& source) && {
        ir::define_spread(object_, source);
        return std::move(*this);
    }
    ObjectLiteral&& define_rest(const Value& source,
                                std::initializer_list<std::string_view> excluded) && {
        ir::define_rest(object_, source, excluded);
        return std::move(*this);
    }
    [[nodiscard]] Value made() && { return std::move(object_); }

private:
    Value object_ = make_literal();
};

/**
 * `delete object[key]`: the object's own property goes, its object to
 * dictionary mode; an array's element becomes a hole. A property it does
 * not own is no change. Its value is true.
 */
inline bool remove(const Value& object, std::string_view key,
                   Strictness strictness = Strictness::strict) {
    if (const auto* proxied = detail::proxied(object)) {
        const auto answered = detail::call_trap(*proxied, "deleteProperty", key);
        if (!answered)
            return remove(proxied->first, key, strictness);
        if (!truthy(*answered))
            detail::failed_write(strictness,
                                 "'deleteProperty' on proxy: trap returned falsish for property '" +
                                     std::string(key) + "'");
        return truthy(*answered);
    }
    if (const auto* engine_object = object.get_if<EngineObject>()) {
        if (const Value* view = engine_object->typed_view())
            return remove(*view, key, strictness);
        // One it does not have is no change; a native dictionary's goes.
        if (engine_object->has_own(key) == false)
            return true;
        if (engine_object->edit(detail::NativeEdit::remove, Value(std::string(key)), Value()))
            return true;
        detail::dynamic_engine_object("property delete");
    }
    if (const auto* reference = object.get_if<ObjectRef>()) {
        Object& target = **reference;
        if (const auto* numbers = detail::typed_numbers_of(target.internal)) {
            const auto index = detail::index_key(key);
            if (index && *index < detail::typed_length(*numbers)) {
                detail::failed_write(strictness, "Cannot delete property '" + std::string(key) +
                                                     "' of a typed array");
                return false;
            }
        }
        if (const auto slot = target.shape->find(key)) {
            if (target.frozen() || !target.shape->properties()[*slot].configurable) {
                detail::failed_write(strictness, "Cannot delete property '" + std::string(key) +
                                                     "' of #<Object>");
                return false;
            }
            target.erase_dictionary_property(*slot);
            target.slots.erase(target.slots.begin() + static_cast<std::ptrdiff_t>(*slot));
        }
        return true;
    }
    if (const auto* values = object.get_if<Array<Value>>()) {
        if (const auto index = js::json_property_index(key)) {
            if (*index < values->size() && !(*values)[*index].is<Hole>()) {
                if (detail::frozen(*values)) {
                    detail::failed_write(strictness, "Cannot delete property '" + std::string(key) +
                                                         "' of [object Array]");
                    return false;
                }
                auto storage = *values;
                storage[*index] = Value(Hole{});
            }
            return true;
        }
        if (key == "length") {
            detail::failed_write(strictness, "Cannot delete property 'length' of [object Array]");
            return false;
        }
        const Value own = detail::array_properties(*values);
        return !own.is<ObjectRef>() || remove(own, key, strictness);
    }
    if (const auto* function = object.get_if<Function>()) {
        const Value own = detail::function_properties(*function);
        if (key == "prototype" && detail::class_of(*function)) {
            detail::failed_write(strictness, "Cannot delete property 'prototype' of a class");
            return false;
        }
        if (detail::function_owns(*function, key))
            throw Unsupported("A delete of a function's '" + std::string(key) +
                              "' is not represented.");
        return !own.is<ObjectRef>() || remove(own, key, strictness);
    }
    if (is_nullish(object))
        throw js::NamedError("TypeError", "Cannot convert undefined or null to object");
    if (const auto* text = object.get_if<std::string>()) {
        const auto index = detail::index_key(key);
        if (key == "length" || (index && static_cast<double>(*index) < js::string_length(*text))) {
            detail::failed_write(strictness, "Cannot delete property '" + std::string(key) +
                                                 "' of [object String]");
            return false;
        }
    }
    return true;
}

/** `delete object[key]` for a computed key. */
inline bool remove_element(const Value& object, const Value& key,
                           Strictness strictness = Strictness::strict) {
    return remove(object, property_key(key), strictness);
}

namespace detail {
/** The classes read as values, by their function's identity, scoped to the current realm. */
inline std::map<std::size_t, const Class*>& class_values() {
    struct Store {
        std::map<std::size_t, const Class*> table;
    };
    return js::realm_scratch<Store>().table;
}

[[nodiscard]] inline const Class* class_of(const Function& function) {
    const auto found = class_values().find(function.identity());
    return found == class_values().end() ? nullptr : found->second;
}

[[nodiscard]] inline bool function_owns(const Function& function, std::string_view key) {
    if (key == "name" || key == "length")
        return true;
    const Class* cls = class_of(function);
    if (key == "prototype" && !cls)
        throw Unsupported("Whether a function has a 'prototype' is not represented.");
    return cls && (key == "prototype" ||
                   std::ranges::find(cls->statics, key, &Method::name) != cls->statics.end());
}
} // namespace detail

/**
 * A class read as a value: one function per class, so it keeps one
 * identity; called without `new` it is JavaScript's TypeError, constructed
 * by `construct`.
 */
[[nodiscard]] inline Value class_value(const Class& cls) {
    struct Store {
        std::map<const Class*, Value> made;
    };
    auto& made = js::realm_scratch<Store>().made;
    auto found = made.find(&cls);
    if (found == made.end()) {
        found = made.emplace(&cls, Value(Function(js::make_closure(
                                       std::tuple<const Class*>{&cls},
                                       [](auto& environment, Value, Args) -> Value {
                                           throw js::NamedError(
                                               "TypeError",
                                               "Class constructor " +
                                                   std::string(std::get<0>(environment)->name) +
                                                   " cannot be invoked without 'new'");
                                       }))))
                    .first;
        detail::class_values()[found->second.get_if<Function>()->identity()] = &cls;
    }
    return found->second;
}

/** `new target(...arguments)` where `target` is a constructor held in a value. */
[[nodiscard]] inline Value construct(const Value& target, Args arguments) {
    if (const auto* function = target.get_if<Function>()) {
        const Class* cls = detail::class_of(*function);
        if (!cls)
            throw Unsupported("new of a function that is no class is not represented.");
        if (!cls->construct)
            throw Unsupported("new of " + std::string(cls->name) +
                              " read as a value is not represented.");
        return cls->construct(arguments);
    }
    throw js::NamedError("TypeError", type_of(target) + " is not a constructor");
}

/**
 * `super.key` read on `receiver`: the property of the prototype chain from
 * `cls` (the calling member's class's base): an accessor run on the
 * receiver, or a method's function value.
 */
[[nodiscard]] inline Value super_property(const Class& cls, std::string_view key,
                                          const Value& receiver) {
    if (const auto* accessor = find_accessor(&cls, key))
        return detail::read_class_accessor(receiver, *accessor);
    if (const auto* method = find_method(&cls, key))
        return method_value(*method);
    return Value();
}

// ── private names ─────────────────────────────────────────────────────

/**
 * A class's private name (`#x`): an identity of its own (its address),
 * never a string key; two classes' `#x` are two names. A field is each
 * object's own, defined by its class's constructor (a static one by the
 * class's declaration, on the class itself); a method or an accessor is
 * the class's, reached through any of its instances (the class itself for
 * a static one).
 */
struct PrivateName {
    enum class Member : std::uint8_t { field, method, accessor };
    std::string_view name;
    const Class* owner;
    bool is_static;
    Member member;
};

namespace detail {
/** The static private fields of the classes, by class, scoped to the current realm. */
inline std::map<const Class*, PrivateSlots>& class_privates() {
    struct Store {
        std::map<const Class*, PrivateSlots> table;
    };
    return js::realm_scratch<Store>().table;
}

/** The private fields `object` holds: an object's, or a class value's statics; none for another value. */
[[nodiscard]] inline PrivateSlots* private_slots(const Value& object) {
    if (const auto* reference = object.get_if<ObjectRef>())
        return &(*reference)->privates;
    if (const auto* function = object.get_if<Function>())
        if (const Class* cls = class_of(*function))
            return &class_privates()[cls];
    return nullptr;
}

[[nodiscard]] inline Value* find_private(const Value& object, const PrivateName& name) {
    if (auto* slots = private_slots(object))
        for (auto& [held, value] : *slots)
            if (held == &name)
                return &value;
    return nullptr;
}

/** Whether `object` has a private method's or accessor's class: an instance of it, or (static) the class. */
[[nodiscard]] inline bool private_branded(const Value& object, const PrivateName& name) {
    if (name.is_static) {
        const auto* function = object.get_if<Function>();
        return function && class_of(*function) == name.owner;
    }
    const auto* reference = object.get_if<ObjectRef>();
    return reference && (*reference)->shape->owner() &&
           derives((*reference)->shape->owner(), *name.owner);
}
} // namespace detail

/** `object.#x` of a field: a TypeError where the object lacks it. */
[[nodiscard]] inline Value private_get(const Value& object, const PrivateName& name) {
    if (const Value* value = detail::find_private(object, name))
        return *value;
    throw js::NamedError("TypeError", "Cannot read private member " + std::string(name.name) +
                                          " from an object whose class did not declare it");
}

/** `object.#x = value` of a field the object has: a TypeError where it lacks it. */
inline void private_set(const Value& object, const PrivateName& name, const Value& value) {
    Value* held = detail::find_private(object, name);
    if (!held)
        throw js::NamedError("TypeError", "Cannot write private member " + std::string(name.name) +
                                              " to an object whose class did not declare it");
    *held = value;
}

/** A field's definition, where its class defines it: a second one is a TypeError. */
inline void private_define(const Value& object, const PrivateName& name, const Value& value) {
    PrivateSlots* slots = detail::private_slots(object);
    if (!slots)
        throw std::logic_error("A private field is defined on a value that is no object.");
    if (detail::find_private(object, name))
        throw js::NamedError("TypeError", "Cannot initialize " + std::string(name.name) +
                                              " twice on the same object");
    slots->emplace_back(&name, value);
}

/** A private method's or accessor's receiver, checked: its class's instance (the class, static). */
inline Value private_brand(const Value& object, const PrivateName& name) {
    if (!detail::private_branded(object, name))
        throw js::NamedError("TypeError", std::string(name.is_static ? "Receiver must be class "
                                                                     : "Receiver must be an "
                                                                       "instance of class ") +
                                              std::string(name.owner->name));
    return object;
}

/** `object.#m` of a method: its function, one per method. */
[[nodiscard]] inline Value private_method(const Value& object, const PrivateName& name,
                                          const Method& method) {
    static_cast<void>(private_brand(object, name));
    return method_value(method);
}

/** `object.#f(...arguments)` of a field holding a function: called with the object as `this`. */
inline Value private_call(const Value& object, const PrivateName& name, Args arguments) {
    return call(private_get(object, name), object, arguments);
}

/** A read of a private accessor without a getter, or a store to one without a setter or to a method. */
[[noreturn]] inline Value private_unusable(const Value& object, const PrivateName& name,
                                           bool store) {
    static_cast<void>(private_brand(object, name));
    throw js::NamedError("TypeError", name.member == PrivateName::Member::method
                                          ? "Private method is not writable"
                                          : "'" + std::string(name.name) +
                                                "' was defined without a " +
                                                (store ? "setter" : "getter"));
}

/** `#x in object`: whether the object has the field, or is its method's class's (no TypeError). */
[[nodiscard]] inline bool has_private(const Value& object, const PrivateName& name) {
    if (!is_object_like(object))
        throw js::NamedError("TypeError", "Cannot use 'in' operator to search for '" +
                                              std::string(name.name) + "' in " + to_string(object));
    return name.member == PrivateName::Member::field ? detail::find_private(object, name) != nullptr
                                                     : detail::private_branded(object, name);
}

/**
 * `super(message, options)` of a class extending a library error class:
 * the instance's own `message`, not enumerable, as the error constructor
 * defines it, none for undefined, then its `cause`; its `name` is the
 * prototype's.
 */
inline void construct_error(const Value& self, const Value& message,
                            const Value& options = Value()) {
    // Its conversion may run program code.
    if (auto text = error_text(message))
        detail::add_property(**self.get_if<ObjectRef>(), "message", Value(std::move(*text)), false,
                             nullptr, false);
    define_error_cause(self, options);
}

/**
 * The function `object[key](...)` calls, read before its arguments run (a
 * TypeError for null or undefined): the call then runs it on `object`.
 */
[[nodiscard]] inline Value keyed_method(const Value& object, const Value& key) {
    const std::string name = property_key(key);
    if (is_nullish(object))
        detail::nullish_property(object, name, "read");
    PropertyCache cache;
    return get(object, name, cache);
}

/** The receiver of a `Number.prototype` method held as a value: a TypeError unless a number. */
[[nodiscard]] inline double number_receiver(const Value& value, std::string_view method) {
    if (is_nullish(value))
        detail::nullish_property(value, method, "read");
    if (const auto* number = value.get_if<double>())
        return *number;
    throw js::NamedError("TypeError",
                         type_of(value) + "." + std::string(method) + " is not a function");
}

// ── arrays ────────────────────────────────────────────────────────────

/** An array literal's value, its elements moved into it. */
[[nodiscard]] inline Value make_array(LiteralValues values = {}) {
    ObjectSlots&& elements = std::move(values).take();
    Array<Value> array;
    array.reserve(elements.size());
    for (auto& element : elements)
        array.push_back(std::move(element));
    return Value(std::move(array));
}

/** The array a value holds; another value is a TypeError. */
[[nodiscard]] inline Array<Value> array_of(const Value& value) {
    if (const auto* values = value.get_if<Array<Value>>())
        return *values;
    if (is_array(value))
        return array_of(detail::plain(value));
    throw js::NamedError("TypeError", type_of(value) + " is not an array");
}

namespace detail {
/**
 * `edit(elements)` of an array's own elements; a native array's as dynamic
 * ones, which it holds once edited.
 */
template <typename Edit> auto edit_array(const Value& array, Edit&& edit) {
    auto elements = array_of(array);
    const auto* object = array.get_if<EngineObject>();
    if constexpr (std::is_void_v<decltype(edit(elements))>) {
        edit(elements);
        if (object)
            static_cast<void>(object->edit(NativeEdit::replace, Value(elements), Value()));
    } else {
        auto result = edit(elements);
        if (object)
            static_cast<void>(object->edit(NativeEdit::replace, Value(elements), Value()));
        return result;
    }
}

/** The elements of an array or a typed array, for a method that neither calls nor changes them. */
[[nodiscard]] inline Array<Value> readable_array_of(const Value& value) {
    if (const auto* values = value.get_if<Array<Value>>())
        return *values;
    const auto list = list_view(value);
    Array<Value> copy;
    const std::size_t length = list.size();
    copy.reserve(length);
    for (std::size_t index = 0; index < length; ++index)
        copy.push_back(list.at(index));
    return copy;
}

/**
 * An array an operation writes (`push`, `pop`, `splice`...): its methods
 * set its length whatever they change, which a frozen array refuses in any
 * mode (a TypeError).
 */
inline void require_unfrozen(const Array<Value>& values, std::string_view operation) {
    if (frozen(values))
        throw js::NamedError("TypeError", "Cannot " + std::string(operation) +
                                              " a frozen array: its length is read-only");
}
/** `edit(elements)` of an array whose length `operation` changes. */
template <typename Edit>
auto resize_array(const Value& array, std::string_view operation, Edit&& edit) {
    return edit_array(array, [&](Array<Value>& values) {
        require_unfrozen(values, operation);
        return edit(values);
    });
}
} // namespace detail

/** `[...values, ...]`: appends a spread value's elements, a hole as undefined. */
inline void append_spread(Array<Value>& target, const Value& spread) {
    js::array_append(target, collect(spread));
}

namespace detail {
/** `push` of a native array, which holds the items natively: the new length; none for another value. */
[[nodiscard]] inline std::optional<double> native_push(const Value& array,
                                                       const Array<Value>& items) {
    const auto* object = array.get_if<EngineObject>();
    if (!object || !object->edit(NativeEdit::append, Value(items), Value()))
        return std::nullopt;
    return to_number(*object->member("length"));
}
} // namespace detail

/** `Array.prototype.push`: the new length. */
inline double array_push(const Value& array, const Array<Value>& items) {
    if (const auto length = detail::native_push(array, items))
        return *length;
    return detail::resize_array(array, "push", [&](Array<Value>& values) {
        values.append_range(items);
        return js::array_length(values);
    });
}

/** `Array.prototype.push` of values passed as they are (no spread): the new length. */
template <typename... Items> double array_push_values(const Value& array, Items&&... items) {
    if (const auto* values = array.get_if<Array<Value>>()) {
        detail::require_unfrozen(*values, "push");
        if constexpr (sizeof...(Items) > 0)
            values->append_values(std::forward<Items>(items)...);
        return js::array_length(*values);
    }
    return array_push(array, Array<Value>{Value(std::forward<Items>(items))...});
}

/** `Array.prototype.pop`. */
inline Value array_pop(const Value& array) {
    if (const auto* object = array.get_if<EngineObject>(); object && object->is_array()) {
        const double length = to_number(*object->member("length"));
        if (length == 0)
            return Value();
        Value last = object->item(length - 1).value_or(Value());
        if (object->set_member("length", Value(length - 1)))
            return last;
    }
    return detail::resize_array(array, "pop", [](Array<Value>& values) {
        if (values.empty())
            return Value();
        Value last = detail::read_slot(values.back());
        values.pop_back();
        return last;
    });
}

namespace detail {
/**
 * The elements a callback visits, bounded by the length the iteration
 * started with; a hole, and an index the array no longer has, are skipped.
 */
template <typename Visit> void each_element(const ListView& values, Visit&& visit) {
    const std::size_t length = values.size();
    for (std::size_t index = 0; index < length; ++index)
        // The element as read: the callback may rewrite its slot.
        if (const auto element = values.present(index))
            visit(index, *element);
}

/** An array itself, or a copy without its holes where it has some; another value itself. */
[[nodiscard]] inline Value without_holes(Value given) {
    // An array of its own elements with none a hole is not copied to find that out.
    if (const auto* own = given.get_if<Array<Value>>(); own && !own->retained_storage()->mirror) {
        const auto& elements = own->elements();
        if (std::none_of(elements.begin(), elements.end(),
                         [](const Value& element) { return element.is<Hole>(); }))
            return given;
    }
    const auto values = ListView::of(given);
    if (!values)
        return given;
    Array<Value> present;
    each_element(*values, [&](std::size_t, const Value& element) { present.push_back(element); });
    return present.size() == values->size() ? given : Value(std::move(present));
}

/** A callback held as a value, as a lambda taking an element and its index; the array is its third argument. */
[[nodiscard]] inline auto called_in(const Value& array, const Value& callback) {
    return [&array, &callback](const Value& element, double index) {
        const std::array<Value, 3> packed{element, Value(index), array};
        return call(callback, Value(), packed);
    };
}
/** `called_in`, answering with the result's truthiness. */
[[nodiscard]] inline auto answered_in(const Value& array, const Value& callback) {
    return [called = called_in(array, callback)](const Value& element, double index) {
        return truthy(called(element, index));
    };
}
} // namespace detail

// The array and the callback are the call's arguments, held as they were passed:
// the callback may reassign the bindings they were read from.
/** `map`: the result has the array's length, a hole where the array has one. */
template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
[[nodiscard]] inline Value array_map(const Value array, Fn&& callback) {
    const auto values = detail::list_view(array);
    Array<Value> result(values.size(), Value(Hole{}));
    detail::each_element(values, [&](std::size_t index, const Value& element) {
        result[index] = callback(element, static_cast<double>(index));
    });
    return Value(std::move(result));
}

[[nodiscard]] inline Value array_map(const Value array, const Value callback) {
    return array_map(array, detail::called_in(array, callback));
}

template <typename F> auto native_map(const Value array, F&& callback) {
    const auto values = detail::list_view(array);
    const auto size = values.size();
    js::Array<std::remove_cvref_t<std::invoke_result_t<F&, const Value&, double>>> mapped;
    detail::each_element(values, [&](std::size_t index, const Value& element) {
        js::array_leave_empty(mapped, index);
        mapped.push_back(callback(element, static_cast<double>(index)));
    });
    js::array_leave_empty(mapped, size);
    return mapped;
}

template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
[[nodiscard]] inline Value array_filter(const Value array, Fn&& callback) {
    const auto values = detail::list_view(array);
    Array<Value> result;
    detail::each_element(values, [&](std::size_t index, const Value& element) {
        if (callback(element, static_cast<double>(index)))
            result.push_back(element);
    });
    return Value(std::move(result));
}

[[nodiscard]] inline Value array_filter(const Value array, const Value callback) {
    return array_filter(array, detail::answered_in(array, callback));
}

template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
inline void array_for_each(const Value array, Fn&& callback) {
    const auto values = detail::list_view(array);
    detail::each_element(values, [&](std::size_t index, const Value& element) {
        callback(element, static_cast<double>(index));
    });
}

inline void array_for_each(const Value array, const Value callback) {
    array_for_each(array, detail::called_in(array, callback));
}

[[nodiscard]] inline double array_index_of(const Value& array, const Value& search,
                                           double from = 0.0) {
    return js::array_index_of(detail::readable_array_of(array), search, from);
}

[[nodiscard]] inline std::string array_join(const Value& array,
                                            const std::string& separator = ",") {
    return array_join(detail::readable_array_of(array), separator);
}

/** `String.prototype.split` with a string separator. */
[[nodiscard]] inline Value string_split(const std::string& text, const std::string& separator) {
    Array<Value> parts;
    for (const auto& part : js::string_split(text, separator))
        parts.push_back(Value(part));
    return Value(std::move(parts));
}

/**
 * `String.prototype.split` with a separator only the run time knows: a
 * RegExp's pieces and captures (`[Symbol.split]`), the whole text for
 * undefined, else its string's.
 */
[[nodiscard]] inline Value string_split(const std::string& text, const Value& separator) {
    if (const auto* regexp = detail::internal_of<RegExpState>(separator))
        return detail::match_value(regexp->regexp.split<js::Nullable<std::string>>(text));
    if (separator.is<Undefined>())
        return Value(Array<Value>{Value(text)});
    return string_split(text, to_string(separator));
}

[[nodiscard]] inline Value array_slice(const Value& array, double begin, double end) {
    return Value(js::array_slice(detail::readable_array_of(array), begin, end));
}

namespace detail {
/** `ref.deref()`: its target, undefined once collected. */
inline Value weak_ref_deref_method(const Value& self, Args) {
    const auto& state = receiver_of<WeakRefState>(self, "WeakRef.prototype.deref");
    const auto target = state.target.get(state.key);
    return target ? *target : Value();
}
inline Value construct_weak_ref(Args arguments) {
    const Value target = argument(arguments, 0);
    WeakRefState state{weak_key_identity(target), {}};
    if (!is_object_like(target) || !state.key.valid())
        throw js::NamedError("TypeError", "WeakRef: invalid target");
    state.target.set(state.key, target);
    return make_builtin(weak_ref_class, std::move(state));
}
} // namespace detail

/** `new WeakRef(target)`. */
[[nodiscard]] inline Value make_weak_ref(const Value& target) {
    return detail::construct_weak_ref(Args{target});
}

[[nodiscard]] inline Value weak_ref_deref(const Value& ref) {
    return detail::weak_ref_deref_method(ref, {});
}

/** Runtime AddEventListenerOptions helpers: boolean capture or options object fields. */
[[nodiscard]] inline bool listener_option_capture(const Value& options) {
    if (options.is<bool>())
        return unbox<bool>(options);
    if (!is_program_object(options))
        return false;
    PropertyCache cache;
    return truthy(get(options, "capture", cache));
}

[[nodiscard]] inline bool listener_option_once(const Value& options) {
    if (!is_program_object(options))
        return false;
    PropertyCache cache;
    return truthy(get(options, "once", cache));
}

[[nodiscard]] inline bool listener_option_passive(const Value& options, bool passive_default) {
    if (!is_program_object(options))
        return passive_default;
    PropertyCache cache;
    const Value flag = get(options, "passive", cache);
    return flag.is<Undefined>() ? passive_default : truthy(flag);
}

/** DOM `addEventListener(..., options)` abort-signal hook (no-op when `signal` is absent). */
template <typename Add, typename Remove>
inline void with_optional_abort_signal(const Value& options, Add&& add, Remove&& remove) {
    if (!is_program_object(options) || !detail::abort_signal_hook) {
        add();
        return;
    }
    PropertyCache cache;
    const Value sig = get(options, "signal", cache);
    if (is_nullish(sig)) {
        add();
        return;
    }
    if (detail::abort_signal_hook(sig, std::function<void()>(std::forward<Remove>(remove))))
        add();
}

/** `Math.max(...values)` (`Math.min` without `max`) of dynamic values: each ToNumber, in order (`js::math_extreme_in`). */
[[nodiscard]] inline double math_extremum(const Array<Value>& values, bool max) {
    const auto number = [](const Value& value) { return to_number(value); };
    return max ? js::math_extreme_in<true, double>(values, number)
               : js::math_extreme_in<false, double>(values, number);
}

/** `Math.hypot(...values)` of dynamic values: each ToNumber, in order (`js::hypot_js`). */
[[nodiscard]] inline double math_hypot(const Array<Value>& values) {
    std::vector<double> numbers;
    numbers.reserve(values.size());
    for (const auto& value : values)
        numbers.push_back(to_number(value));
    return js::hypot_js(numbers);
}

/** `Math.max(...values)` (`Math.min` without `max`) of a native number array (`js::math_extreme`). */
[[nodiscard]] inline double native_extremum(const js::Array<double>& values, bool max) {
    // A slot of no number is NaN, as undefined is to it.
    const auto& numbers = values.elements();
    return max ? js::math_extreme<true>(numbers) : js::math_extreme<false>(numbers);
}

/** `Array(...values)` and `new Array(...)`: one number is a length of holes (a RangeError unless an index), else the values. */
[[nodiscard]] inline Value array_construct(const Array<Value>& values) {
    if (values.size() == 1)
        if (const auto* length = values[0].get_if<double>()) {
            const auto count = js::to_index(*length);
            if (!count || static_cast<double>(*count) != *length || *length > 4294967295.0)
                throw js::NamedError("RangeError", "Invalid array length");
            return Value(Array<Value>(*count, Value(Hole{})));
        }
    return Value(Array<Value>(values.begin(), values.end()));
}

/** `Function.prototype.call(self, ...values)`. */
inline Value function_call(const Value& function, const Value& self, Args values) {
    return call(function, self, values);
}

/** `Function.prototype.apply(self, values)`: an array-like's elements (none for null or undefined). */
inline Value function_apply(const Value& function, const Value& self, const Value& values) {
    if (is_nullish(values))
        return call(function, self, Args{});
    if (!is_object_like(values))
        throw js::NamedError("TypeError", "CreateListFromArrayLike called on non-object");
    PropertyCache cache;
    const auto length = js::to_index(to_number(get(values, "length", cache)));
    std::vector<Value> arguments;
    if (length)
        arguments.reserve(*length);
    for (std::size_t index = 0; length && index < *length; ++index)
        arguments.push_back(element(values, static_cast<double>(index)));
    return call(function, self, arguments);
}

/** `Function.prototype.bind(self, ...values)`: a new function calling it with them first. */
[[nodiscard]] inline Value function_bind(const Value& function, const Value& self, Args values) {
    if (!function.is<Function>())
        throw js::NamedError("TypeError", "Bind must be called on a function");
    return Value(Function(
        js::make_closure(std::tuple<Value, Value, Array<Value>>{function, self, values.to_array()},
                         [](auto& environment, Value, Args arguments) -> Value {
                             const auto& [target, bound_self, bound] = environment;
                             std::vector<Value> all;
                             all.reserve(bound.size() + arguments.size());
                             all.insert(all.end(), bound.begin(), bound.end());
                             all.insert(all.end(), arguments.begin(), arguments.end());
                             return call(target, bound_self, all);
                         })));
}

/** `toSorted(compare)`: a sorted copy (holes read as undefined). */
[[nodiscard]] inline Value array_to_sorted(const Value& array, const Value& compare = Value());

/** `String.prototype.at(index)`: the UTF-16 unit from the end for a negative index; undefined outside. */
[[nodiscard]] inline Value string_at(const std::string& text, double index) {
    const auto unit = js::string_relative_at(text, index);
    return unit ? Value(*unit) : Value();
}

/** `parseFloat(text)`: ToString, then the decimal prefix after white space (`js::parse_float`). */
[[nodiscard]] inline double parse_float(const Value& text) {
    return js::parse_float(to_string(text));
}

/** `parseInt(text, radix)`: ToString, ToInt32 of the radix (0 for none), NaN outside 2..36. */
[[nodiscard]] inline double parse_int(const Value& text, const Value& radix = Value()) {
    const std::string value = to_string(text);
    const double number = radix.is<Undefined>() ? 0.0 : to_number(radix);
    const auto base = std::isfinite(number) ? static_cast<std::int32_t>(js::to_uint32(number)) : 0;
    if (base != 0 && (base < 2 || base > 36))
        return std::numeric_limits<double>::quiet_NaN();
    return js::parse_int(value, base);
}

namespace detail {
/** Sorts an array in place: its values by `before` (`merge_sort`), its undefined after them, its holes last. */
template <typename Before> Value sort_present(const Value& array, Before&& before) {
    edit_array(array, [&](Array<Value>& values) {
        const std::size_t length = values.size();
        std::vector<Value> present;
        std::size_t undefineds = 0;
        for (std::size_t index = 0; index < length; ++index) {
            if (values[index].is<Hole>())
                continue;
            if (values[index].is<Undefined>())
                ++undefineds;
            else
                present.push_back(values[index]);
        }
        js::merge_sort(present, before);
        // Written back as JavaScript sets each index: a receiver the comparator
        // shrank grows again; past the values, the old indices become holes.
        std::size_t index = 0;
        for (auto& value : present)
            store_element(values, static_cast<double>(index++), value);
        for (; undefineds > 0; --undefineds)
            store_element(values, static_cast<double>(index++), Value());
        for (; index < values.size() && index < length; ++index)
            values[index] = Value(Hole{});
    });
    return array;
}
} // namespace detail

/**
 * `sort(compare)`: stable; undefined after every value, holes after them;
 * without `compare`, by the values' strings in UTF-16 code units. The array
 * is sorted in place and returned.
 */
inline Value array_sort(const Value array, const Value compare = Value()) {
    if (!compare.is<Undefined>() && !compare.is<Function>())
        throw js::NamedError("TypeError",
                             "The comparison function must be either a function or undefined");
    if (compare.is<Undefined>())
        return detail::sort_present(array, [](const Value& b, const Value& a) {
            return string_less(to_string(b), to_string(a));
        });
    return detail::sort_present(array, [&](const Value& b, const Value& a) {
        const std::array<Value, 2> packed{b, a};
        const double order = to_number(call(compare, Value(), packed));
        return order < 0;
    });
}

template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
inline Value array_sort(const Value array, Fn&& compare) {
    return detail::sort_present(array, [&](const Value& b, const Value& a) {
        return static_cast<double>(compare(b, a)) < 0;
    });
}

inline Value array_to_sorted(const Value& array, const Value& compare) {
    Array<Value> copy;
    for (const auto& element : array_of(array))
        copy.push_back(detail::read_slot(element));
    return array_sort(Value(std::move(copy)), compare);
}

/** `find`, `findIndex`, `findLast`, `findLastIndex`: every index (a hole reads undefined). */
template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
[[nodiscard]] inline Value array_find(const Value array, Fn&& callback, bool last, bool index_of) {
    const auto values = detail::list_view(array);
    const std::size_t length = values.size();
    for (std::size_t step = 0; step < length; ++step) {
        const std::size_t index = last ? length - 1 - step : step;
        Value element = values.at(index);
        if (callback(element, static_cast<double>(index)))
            return index_of ? Value(static_cast<double>(index)) : element;
    }
    return index_of ? Value(-1.0) : Value();
}

[[nodiscard]] inline Value array_find(const Value array, const Value callback, bool last,
                                      bool index_of) {
    return array_find(array, detail::answered_in(array, callback), last, index_of);
}

/** `some` (`every` with `all`): the elements present, until one answers. */
template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
[[nodiscard]] inline bool array_some(const Value array, Fn&& callback, bool all = false) {
    bool answer = all;
    const auto values = detail::list_view(array);
    const std::size_t length = values.size();
    for (std::size_t index = 0; index < length && answer == all; ++index) {
        const auto element = values.present(index);
        if (!element)
            continue;
        if (static_cast<bool>(callback(*element, static_cast<double>(index))) != all)
            answer = !all;
    }
    return answer;
}

[[nodiscard]] inline bool array_some(const Value array, const Value callback, bool all = false) {
    return array_some(array, detail::answered_in(array, callback), all);
}

/** `reduce` and `reduceRight` (`right`): over the elements present; `initial` absent takes the first. */
template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
[[nodiscard]] inline Value array_reduce(const Value array, Fn&& callback, bool right,
                                        std::optional<Value> initial) {
    const auto values = detail::list_view(array);
    const std::size_t length = values.size();
    std::optional<Value> accumulator = std::move(initial);
    for (std::size_t step = 0; step < length; ++step) {
        const std::size_t index = right ? length - 1 - step : step;
        const auto element = values.present(index);
        if (!element)
            continue;
        if (!accumulator) {
            accumulator = *element;
            continue;
        }
        accumulator = callback(*accumulator, *element, static_cast<double>(index));
    }
    if (!accumulator)
        throw js::NamedError("TypeError", "Reduce of empty array with no initial value");
    return *accumulator;
}

[[nodiscard]] inline Value array_reduce(const Value array, const Value callback, bool right,
                                        std::optional<Value> initial) {
    return array_reduce(
        array,
        [&](const Value& accumulator, const Value& element, double index) {
            const std::array<Value, 4> packed{accumulator, element, Value(index), array};
            return call(callback, Value(), packed);
        },
        right, std::move(initial));
}

/** `includes(search, from)`: SameValueZero, a hole reading undefined. */
[[nodiscard]] inline bool array_includes(const Value& array, const Value& search,
                                         double from = 0.0) {
    const auto values = array_of(array);
    for (std::size_t index = js::relative_index(values.size(), from); index < values.size();
         ++index)
        if (detail::KeyEqual{}(detail::read_slot(values[index]), search))
            return true;
    return false;
}

/** `lastIndexOf(search, from)`: strict equality over the elements present. */
[[nodiscard]] inline double
array_last_index_of(const Value& array, const Value& search,
                    double from = std::numeric_limits<double>::infinity()) {
    return js::array_last_index_of(array_of(array), search, from);
}

/** `splice(start)` removes to the end; `splice(start, count, ...items)`: the removed elements. */
[[nodiscard]] inline Value array_splice(const Value& array, double start, double count,
                                        const Array<Value>& items = {}) {
    return detail::resize_array(array, "splice", [&](Array<Value>& values) {
        return Value(js::array_splice(values, start, std::isnan(count) ? 0.0 : count, items));
    });
}
[[nodiscard]] inline Value array_splice(const Value& array, double start) {
    return array_splice(array, start, std::numeric_limits<double>::infinity());
}

/** `shift`: the first element (undefined for an empty array or a hole). */
[[nodiscard]] inline Value array_shift(const Value& array) {
    return detail::resize_array(array, "shift", [](Array<Value>& values) {
        return values.empty() ? Value() : detail::read_slot(js::array_shift(values));
    });
}

/** `unshift(...items)`: the new length. */
inline double array_unshift(const Value& array, const Array<Value>& items) {
    return detail::resize_array(array, "unshift", [&](Array<Value>& values) {
        static_cast<void>(js::array_splice(values, 0.0, 0.0, items));
        return js::array_length(values);
    });
}

/** `reverse`: in place, holes mirrored. */
inline Value array_reverse(const Value array) {
    detail::edit_array(array, [](Array<Value>& values) {
        if (values.size() > 1 && detail::frozen(values))
            throw js::NamedError("TypeError", "Cannot reverse a frozen array");
        values.reverse();
    });
    return array;
}

/** `fill(value, start, end)`: in place. */
inline Value array_fill(const Value array, const Value& value, double start = 0.0,
                        double end = std::numeric_limits<double>::infinity()) {
    detail::edit_array(array, [&](Array<Value>& values) {
        const auto [first, last] = js::relative_slice_bounds(values.size(), start, end);
        if (first < last && detail::frozen(values))
            throw js::NamedError("TypeError", "Cannot fill a frozen array");
        js::array_fill_range(values, value, start, end);
    });
    return array;
}

/** `copyWithin(target, start, end)`: in place, a hole moved as one. */
inline Value array_copy_within(const Value array, double target, double start = 0.0,
                               double end = std::numeric_limits<double>::infinity()) {
    detail::edit_array(array, [&](Array<Value>& values) {
        const auto to = js::relative_index(values.size(), target);
        const auto [from, last] = js::relative_slice_bounds(values.size(), start, end);
        const auto count = std::min(last - from, values.size() - to);
        if (count > 0 && detail::frozen(values)) {
            // The first element the copy writes: the last one where it runs backwards.
            const auto first = from < to && to < from + count ? to + count - 1 : to;
            throw js::NamedError("TypeError", "Cannot assign to read only property '" +
                                                  std::to_string(first) +
                                                  "' of object '[object Array]'");
        }
        js::array_copy_within(values, target, start, end);
    });
    return array;
}

/** `at(index)`: from the end for a negative index; undefined outside. */
[[nodiscard]] inline Value array_at(const Value& array, double index) {
    return detail::read_slot(js::array_relative_at<Value>(array_of(array), index));
}

namespace detail {
/** Appends `value`'s elements present, flattened `depth` levels, as `flat` does. */
inline void flatten_into(Array<Value>& target, const Value& given, double depth) {
    const Value value = depth >= 1 && is_array(given) ? plain(given) : given;
    const auto* values = value.get_if<Array<Value>>();
    if (!values || depth < 1) {
        target.push_back(value);
        return;
    }
    for (const auto& element : *values)
        if (!element.is<Hole>())
            flatten_into(target, element, depth - 1);
}
} // namespace detail

/** `flat(depth)`: the elements present, arrays flattened `depth` levels. */
[[nodiscard]] inline Value array_flat(const Value& array, double depth = 1.0) {
    Array<Value> result;
    detail::each_element(detail::list_view(array), [&](std::size_t, const Value& element) {
        detail::flatten_into(result, element, std::isnan(depth) ? 0.0 : depth);
    });
    return Value(std::move(result));
}

/** `flatMap(callback)`: each result, an array's elements present spread one level, a native one's boxed. */
template <typename Fn>
    requires(!std::convertible_to<Fn, Value>)
[[nodiscard]] inline Value array_flat_map(const Value array, Fn&& callback) {
    const auto values = detail::list_view(array);
    Array<Value> result;
    detail::each_element(values, [&](std::size_t index, const Value& element) {
        auto chunk = callback(element, static_cast<double>(index));
        if constexpr (detail::is_native_array<decltype(chunk)>)
            js::array_append_projected(
                result, chunk,
                [](const auto& item) {
                    return box_native<typename decltype(chunk)::value_type>(item);
                },
                js::Holes::skipped);
        else
            detail::flatten_into(result, chunk, 1.0);
    });
    return Value(std::move(result));
}

[[nodiscard]] inline Value array_flat_map(const Value array, const Value callback) {
    return array_flat_map(array, detail::called_in(array, callback));
}

/** `concat(...items)`: a new array; an array item's elements (holes kept), another item itself. */
[[nodiscard]] inline Value array_concat(const Value& array, const Array<Value>& items) {
    const auto own = array_of(array);
    Array<Value> result(own.begin(), own.end());
    for (const auto& given : items) {
        const Value item = is_array(given) ? detail::plain(given) : given;
        if (const auto* values = item.get_if<Array<Value>>())
            for (const auto& element : *values)
                result.push_back(element);
        else
            result.push_back(item);
    }
    return Value(std::move(result));
}

/** `entries`, `keys`, `values`: an iterator over the array (its live length). */
[[nodiscard]] inline Value array_iterator(const Value& array, IteratorState::Kind kind) {
    const auto* object = array.get_if<ObjectRef>();
    if (!object || !is_arguments(**object))
        static_cast<void>(detail::list_view(array));
    return make_iterator(array, kind);
}

namespace detail {
/** An `Array.prototype` method of a receiver only the run time knows to be an array. */
struct ArrayPrototypeMethod {
    std::string_view name;
    Value (*call)(const Value& self, Args arguments);
};

/** An argument as a number: `absent` for undefined. */
[[nodiscard]] inline double number_argument(Args arguments, std::size_t index, double absent) {
    const Value given = argument(arguments, index);
    return given.is<Undefined>() ? absent : to_number(given);
}

/** The callback of an iteration method, whose `thisArg` is not represented. */
[[nodiscard]] inline Value callback_argument(Args arguments) {
    if (!argument(arguments, 1).is<Undefined>())
        throw Unsupported("The thisArg of an Array.prototype method is not represented.");
    return argument(arguments, 0);
}

/** The arguments from `first` on. */
[[nodiscard]] inline Array<Value> rest_arguments(Args arguments, std::size_t first) {
    return first < arguments.size()
               ? Array<Value>(arguments.begin() + static_cast<std::ptrdiff_t>(first),
                              arguments.end())
               : Array<Value>();
}

inline constexpr double no_end = std::numeric_limits<double>::infinity();

inline constexpr std::array array_prototype_methods{
    ArrayPrototypeMethod{"at",
                         [](const Value& self, Args arguments) -> Value {
                             return array_at(self, number_argument(arguments, 0, 0));
                         }},
    ArrayPrototypeMethod{"concat",
                         [](const Value& self, Args arguments) -> Value {
                             return array_concat(self, rest_arguments(arguments, 0));
                         }},
    ArrayPrototypeMethod{"copyWithin",
                         [](const Value& self, Args arguments) -> Value {
                             return array_copy_within(self, number_argument(arguments, 0, 0),
                                                      number_argument(arguments, 1, 0),
                                                      number_argument(arguments, 2, no_end));
                         }},
    ArrayPrototypeMethod{"entries",
                         [](const Value& self, Args) -> Value {
                             return array_iterator(self, IteratorState::Kind::entries);
                         }},
    ArrayPrototypeMethod{"every",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_some(self, callback_argument(arguments), true));
                         }},
    ArrayPrototypeMethod{"fill",
                         [](const Value& self, Args arguments) -> Value {
                             return array_fill(self, argument(arguments, 0),
                                               number_argument(arguments, 1, 0),
                                               number_argument(arguments, 2, no_end));
                         }},
    ArrayPrototypeMethod{"filter",
                         [](const Value& self, Args arguments) -> Value {
                             return array_filter(self, callback_argument(arguments));
                         }},
    ArrayPrototypeMethod{"find",
                         [](const Value& self, Args arguments) -> Value {
                             return array_find(self, callback_argument(arguments), false, false);
                         }},
    ArrayPrototypeMethod{"findIndex",
                         [](const Value& self, Args arguments) -> Value {
                             return array_find(self, callback_argument(arguments), false, true);
                         }},
    ArrayPrototypeMethod{"findLast",
                         [](const Value& self, Args arguments) -> Value {
                             return array_find(self, callback_argument(arguments), true, false);
                         }},
    ArrayPrototypeMethod{"findLastIndex",
                         [](const Value& self, Args arguments) -> Value {
                             return array_find(self, callback_argument(arguments), true, true);
                         }},
    ArrayPrototypeMethod{"flat",
                         [](const Value& self, Args arguments) -> Value {
                             return array_flat(self, number_argument(arguments, 0, 1));
                         }},
    ArrayPrototypeMethod{"flatMap",
                         [](const Value& self, Args arguments) -> Value {
                             return array_flat_map(self, callback_argument(arguments));
                         }},
    ArrayPrototypeMethod{"forEach",
                         [](const Value& self, Args arguments) -> Value {
                             array_for_each(self, callback_argument(arguments));
                             return Value();
                         }},
    ArrayPrototypeMethod{"includes",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_includes(self, argument(arguments, 0),
                                                         number_argument(arguments, 1, 0)));
                         }},
    ArrayPrototypeMethod{"indexOf",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_index_of(self, argument(arguments, 0),
                                                         number_argument(arguments, 1, 0)));
                         }},
    ArrayPrototypeMethod{"join",
                         [](const Value& self, Args arguments) -> Value {
                             const Value separator = argument(arguments, 0);
                             return Value(array_join(
                                 self, separator.is<Undefined>() ? "," : to_string(separator)));
                         }},
    ArrayPrototypeMethod{"keys",
                         [](const Value& self, Args) -> Value {
                             return array_iterator(self, IteratorState::Kind::keys);
                         }},
    // An undefined `from` that is given is index 0.
    ArrayPrototypeMethod{"lastIndexOf",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_last_index_of(
                                 self, argument(arguments, 0),
                                 number_argument(arguments, 1, arguments.size() > 1 ? 0 : no_end)));
                         }},
    ArrayPrototypeMethod{"map",
                         [](const Value& self, Args arguments) -> Value {
                             return array_map(self, callback_argument(arguments));
                         }},
    ArrayPrototypeMethod{"pop", [](const Value& self, Args) -> Value { return array_pop(self); }},
    ArrayPrototypeMethod{"push",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_push(self, rest_arguments(arguments, 0)));
                         }},
    ArrayPrototypeMethod{"reduce",
                         [](const Value& self, Args arguments) -> Value {
                             return array_reduce(self, argument(arguments, 0), false,
                                                 arguments.size() > 1 ? std::optional(arguments[1])
                                                                      : std::nullopt);
                         }},
    ArrayPrototypeMethod{"reduceRight",
                         [](const Value& self, Args arguments) -> Value {
                             return array_reduce(self, argument(arguments, 0), true,
                                                 arguments.size() > 1 ? std::optional(arguments[1])
                                                                      : std::nullopt);
                         }},
    ArrayPrototypeMethod{"reverse",
                         [](const Value& self, Args) -> Value { return array_reverse(self); }},
    ArrayPrototypeMethod{"shift",
                         [](const Value& self, Args) -> Value { return array_shift(self); }},
    ArrayPrototypeMethod{"slice",
                         [](const Value& self, Args arguments) -> Value {
                             return array_slice(self, number_argument(arguments, 0, 0),
                                                number_argument(arguments, 1, no_end));
                         }},
    ArrayPrototypeMethod{"some",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_some(self, callback_argument(arguments)));
                         }},
    ArrayPrototypeMethod{"sort",
                         [](const Value& self, Args arguments) -> Value {
                             return array_sort(self, argument(arguments, 0));
                         }},
    // Without a count, to the end; without a start, nothing.
    ArrayPrototypeMethod{"splice",
                         [](const Value& self, Args arguments) -> Value {
                             const double absent = arguments.size() == 1 ? no_end : 0;
                             return array_splice(self, number_argument(arguments, 0, 0),
                                                 number_argument(arguments, 1, absent),
                                                 rest_arguments(arguments, 2));
                         }},
    ArrayPrototypeMethod{"toSorted",
                         [](const Value& self, Args arguments) -> Value {
                             return array_to_sorted(self, argument(arguments, 0));
                         }},
    ArrayPrototypeMethod{"unshift",
                         [](const Value& self, Args arguments) -> Value {
                             return Value(array_unshift(self, rest_arguments(arguments, 0)));
                         }},
    ArrayPrototypeMethod{"values",
                         [](const Value& self, Args) -> Value {
                             return array_iterator(self, IteratorState::Kind::values);
                         }},
};

[[nodiscard]] inline const ArrayPrototypeMethod* array_prototype_method(std::string_view name) {
    const auto found =
        std::ranges::find(array_prototype_methods, name, &ArrayPrototypeMethod::name);
    return found == array_prototype_methods.end() ? nullptr : &*found;
}

[[nodiscard]] inline Value array_prototype_read(std::string_view key) {
    struct ArrayPrototypeMemberTable {
        std::map<std::string, Value, std::less<>> made;
    };
    // `Array.prototype[Symbol.iterator]` is `Array.prototype.values`.
    if (key == "@@iterator")
        key = "values";
    if (!array_prototype_method(key))
        return prototype_read("an array", array_prototype_members, key);
    return prototype_function<ArrayPrototypeMemberTable>(
        key, [](const std::string& name, const Value& self, Args arguments) -> Value {
            return array_prototype_method(name)->call(self, arguments);
        });
}
} // namespace detail

// ── native objects as dynamic code makes them ─────────────────────────

namespace detail {
/** What a native array of `T` holds of an element of dynamic data: none of a hole, nor of an undefined `T` has no value for. */
template <typename T, typename Source>
[[nodiscard]] js::Slot slot_of([[maybe_unused]] const Source& element) {
    if constexpr (std::is_same_v<Source, Value>) {
        if (element.template is<Hole>())
            return js::Slot::hole;
        if constexpr (js::default_is_value_v<T>)
            if (element.template is<Undefined>())
                return js::Slot::undefined;
    }
    return js::Slot::element;
}
template <typename T>
std::optional<std::vector<std::string>> native_own_keys([[maybe_unused]] const T& object) {
    constexpr auto kind = native_kind<T>();
    std::vector<std::string> keys;
    if constexpr (kind == NativeKind::handle)
        return std::nullopt;
    else if constexpr (is_native_array<T> || kind == NativeKind::typed) {
        for (std::size_t index = 0; index < object.size(); ++index) {
            if constexpr (is_native_array<T>)
                if (object.slot(index) == js::Slot::hole)
                    continue;
            keys.push_back(std::to_string(index));
        }
    } else if constexpr (kind == NativeKind::dictionary)
        js::for_each_property_entry(
            object, [&](const std::string& key, const auto&) { keys.push_back(key); });
    else if constexpr (kind == NativeKind::structure || kind == NativeKind::array) {
        std::vector<std::string_view> names;
        native_keys(object, names);
        keys.assign(names.begin(), names.end());
    }
    return keys;
}

template <typename T>
std::optional<bool> native_has_own([[maybe_unused]] const T& object,
                                   [[maybe_unused]] std::string_view key) {
    constexpr auto kind = native_kind<T>();
    if constexpr (kind == NativeKind::handle)
        return std::nullopt;
    else if constexpr (is_native_array<T> || kind == NativeKind::typed) {
        const auto index = js::json_property_index(key);
        if constexpr (is_native_array<T>)
            return index ? *index < object.size() && object.slot(*index) != js::Slot::hole
                         : key == "length";
        else
            return index && *index < object.size();
    } else if constexpr (kind == NativeKind::dictionary)
        return object.has(std::string(key));
    else if constexpr (kind == NativeKind::structure || kind == NativeKind::array) {
        std::vector<std::string_view> names;
        native_keys(object, names);
        return (kind == NativeKind::array && key == "length") ||
               std::find(names.begin(), names.end(), key) != names.end();
    } else
        return false;
}

/** The steps of a native map's iteration over its entries, or a set's over its members: `part` of each, boxed. */
template <typename Step> struct BoxedSteps {
    js::Iterator<Step> steps;
    js::MapPart part;
    js::Nullable<Value> operator()() const {
        const auto step = steps.next();
        if (step.done)
            return {};
        if constexpr (js::detail::is_pair_v<Step>)
            return js::Nullable<Value>::yielded(
                part == js::MapPart::keys     ? box_native(step.value->first)
                : part == js::MapPart::values ? box_native(step.value->second)
                                              : box_native(*step.value));
        else {
            Value member = box_native(*step.value);
            return js::Nullable<Value>::yielded(
                part == js::MapPart::entries ? Value(Array<Value>{member, member}) : member);
        }
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(steps); }
};

template <typename T>
std::optional<js::Iterator<Value>> native_iterate([[maybe_unused]] const T& object,
                                                  [[maybe_unused]] js::MapPart part) {
    if constexpr (is_native_map<T>) {
        using Step = std::remove_cvref_t<decltype(*object.begin())>;
        return js::Iterator<Value>(
            BoxedSteps<Step>{js::map_iterator<Step, js::MapPart::entries>(object), part});
    } else if constexpr (is_native_set<T>) {
        using Step = std::remove_cvref_t<decltype(*object.begin())>;
        return js::Iterator<Value>(BoxedSteps<Step>{js::set_iterator<Step, false>(object), part});
    } else
        return std::nullopt;
}

template <typename T> std::optional<Value> native_plain(const T& object) {
    if constexpr (is_native_array<T>) {
        Array<Value> elements;
        elements.reserve(object.size());
        js::array_append_projected(
            elements, object,
            [](const auto& element) { return box_native<typename T::value_type>(element); },
            js::Holes::kept);
        return Value(std::move(elements));
    } else if constexpr (is_native_typed<T>) {
        return typed_value(object);
    } else if constexpr (is_native_dictionary<T>) {
        Value made = make_literal();
        for (const auto& entry : object) {
            PropertyCache cache;
            define(made, entry.first, box_native(entry.second), cache);
        }
        return made;
    } else if constexpr (is_native_map<T>) {
        Value made = make_map();
        auto& collection = *internal_of<Collection>(made);
        for (const auto& entry : object)
            collection.put(box_native(entry.first), box_native(entry.second));
        return made;
    } else if constexpr (is_native_set<T>) {
        Value made = make_set();
        auto& collection = *internal_of<Collection>(made);
        for (const auto& member : object)
            collection.put(box_native(member), Value());
        return made;
    } else if constexpr (requires(std::vector<std::string_view>& keys) {
                             native_keys(object, keys);
                         }) {
        std::vector<std::string_view> keys;
        native_keys(object, keys);
        if constexpr (native_kind<T>() == NativeKind::array) {
            Array<Value> elements;
            for (const auto key : keys)
                elements.push_back(native_member(object, key).value_or(Value()));
            return Value(std::move(elements));
        } else {
            const Class* cls = native_class_of(object);
            Value made = cls ? make_instance(*cls) : make_literal();
            for (const auto key : keys) {
                PropertyCache cache;
                define(made, key, native_member(object, key).value_or(Value()), cache);
            }
            return made;
        }
    } else
        return std::nullopt;
}

template <typename K, typename V>
std::optional<bool> edit_native_map(js::Map<K, V> map, NativeEdit edit, const Value& key,
                                    const Value& value) {
    if (edit == NativeEdit::set) {
        map.set(unbox_native<K>(key, "A map's key"), unbox_native<V>(value, "A map's value"));
        return true;
    }
    if (edit == NativeEdit::remove) {
        const auto held = native_if<K>(key);
        return held && map.erase(*held);
    }
    if (edit != NativeEdit::clear)
        return std::nullopt;
    map.clear();
    return true;
}
template <typename V>
std::optional<bool> edit_native_set(js::Set<V> set, NativeEdit edit, const Value& key) {
    if (edit == NativeEdit::add) {
        set.add(unbox_native<V>(key, "A set's member"));
        return true;
    }
    if (edit == NativeEdit::remove) {
        const auto held = native_if<V>(key);
        return held && set.erase(*held);
    }
    if (edit != NativeEdit::clear)
        return std::nullopt;
    set.clear();
    return true;
}
/** Appends each of `elements` to a native array, as `read` makes it: a slot that holds none (`slot_of`) stays empty. */
template <typename T, typename Source, typename Read>
void append_slots(js::Array<T>& target, const js::Array<Source>& elements, Read&& read) {
    target.reserve(target.size() + elements.size());
    for (const auto& element : elements) {
        const js::Slot slot = slot_of<T>(element);
        if (slot == js::Slot::element)
            target.push_back(read(element));
        else
            js::array_leave_empty(target, target.size() + 1, slot);
    }
}
template <typename T>
std::optional<bool> native_edit(const T& object, NativeEdit edit, const Value& key,
                                const Value& value) {
    if constexpr (is_native_map<T>)
        return edit_native_map(object, edit, key, value);
    else if constexpr (is_native_set<T>)
        return edit_native_set(object, edit, key);
    else if constexpr (is_native_dictionary<T>) {
        if (edit != NativeEdit::remove)
            return std::nullopt;
        return record_delete(object, to_string(key));
    } else if constexpr (is_native_array<T>) {
        T target = object;
        if (edit == NativeEdit::remove) {
            const auto index = js::json_property_index(to_string(key));
            if (!index)
                throw js::NamedError("TypeError",
                                     "Cannot delete property 'length' of [object Array]");
            js::array_empty_slot(target, *index);
            return true;
        }
        if (edit != NativeEdit::replace && edit != NativeEdit::append)
            return std::nullopt;
        T stored;
        append_slots(stored, *key.get_if<Array<Value>>(), [](const Value& element) {
            return unbox_native<typename T::value_type>(element, "An array's element");
        });
        if (edit == NativeEdit::replace)
            target.clear();
        target.append_range(stored, js::Holes::kept);
        return true;
    } else if constexpr (requires { native_remove(object, std::string_view()); }) {
        if (edit != NativeEdit::remove)
            return std::nullopt;
        return native_remove(object, *key.get_if<std::string>());
    } else
        return std::nullopt;
}
template <typename T>
std::optional<std::optional<Value>> native_find(const T& object, const Value& key) {
    if constexpr (is_native_map<T>) {
        using Key = std::remove_cvref_t<decltype(object.begin()->first)>;
        const auto held = native_if<Key>(key);
        if (!held || !object.has(*held))
            return std::optional<Value>();
        return std::optional<Value>(box_native(native_map_get(object, *held)));
    } else if constexpr (is_native_set<T>) {
        const auto held = native_if<std::remove_cvref_t<decltype(*object.begin())>>(key);
        return held && object.has(*held) ? std::optional<Value>(key) : std::optional<Value>();
    } else
        return std::nullopt;
}
template <typename T> const Class* native_class_of(const T& object) {
    if constexpr (requires { native_class(object); })
        return native_class(object);
    else if constexpr (is_native_map<T>)
        return &map_class;
    else if constexpr (is_native_set<T>)
        return &set_class;
    else
        return nullptr;
}
} // namespace detail

// ── keys ──────────────────────────────────────────────────────────────

/**
 * An object's own keys, in JavaScript's order: array indices ascending, then
 * insertion order. The enumerable ones are strings: a symbol's (`@@iterator`)
 * is of what a copy takes alone.
 */
[[nodiscard]] inline std::vector<std::pair<std::string, std::uint32_t>>
own_keys(const Object& object, bool enumerable_only) {
    std::vector<std::pair<std::string, std::uint32_t>> keys;
    const auto& properties = object.shape->properties();
    for (std::size_t slot = 0; slot < properties.size(); ++slot)
        if (!enumerable_only ||
            (properties[slot].enumerable && !detail::is_symbol_key(properties[slot].key)))
            keys.emplace_back(properties[slot].key, static_cast<std::uint32_t>(slot));
    std::stable_sort(keys.begin(), keys.end(), [](const auto& left, const auto& right) {
        return js::json_property_key_less(left.first, right.first);
    });
    return keys;
}

/** `Object.keys`, as the strings it lists. */
[[nodiscard]] inline Array<std::string> key_names(const Value& value) {
    if (const auto* proxied = detail::proxied(value))
        return key_names(proxied->first);
    if (const auto* engine_object = value.get_if<EngineObject>()) {
        if (const Value* view = engine_object->typed_view())
            return key_names(*view);
        if (const auto keys = engine_object->own_keys())
            return Array<std::string>(keys->begin(), keys->end());
        if (const auto list = engine_object_reads().keys)
            if (const auto names = list(*engine_object))
                return Array<std::string>(names->begin(), names->end());
        detail::dynamic_engine_object("keys");
    }
    Array<std::string> keys;
    if (const auto* reference = value.get_if<ObjectRef>()) {
        // A typed array's elements are its own index keys, before its properties.
        if (const auto* numbers = detail::typed_numbers_of((*reference)->internal))
            for (std::size_t index = 0; index < detail::typed_length(*numbers); ++index)
                keys.push_back(std::to_string(index));
        for (auto& [key, slot] : own_keys(**reference))
            keys.push_back(std::move(key));
    } else if (const auto* values = value.get_if<Array<Value>>()) {
        for (std::size_t index = 0; index < values->size(); ++index)
            if (!(*values)[index].is<Hole>())
                keys.push_back(std::to_string(index));
        const Value own = detail::array_properties(*values);
        if (const auto* props = own.get_if<ObjectRef>())
            for (auto& [key, slot] : own_keys(**props))
                keys.push_back(std::move(key));
    } else if (const auto* text = value.get_if<std::string>()) {
        // A string's own keys are its UTF-16 indices.
        const auto length = static_cast<std::size_t>(js::string_length(*text));
        for (std::size_t index = 0; index < length; ++index)
            keys.push_back(std::to_string(index));
    } else if (const auto* function = value.get_if<Function>()) {
        const Value own = detail::function_properties(*function);
        if (own.is<ObjectRef>())
            return key_names(own);
    } else if (is_nullish(value)) {
        js::throw_nullish_access("Cannot convert undefined or null to object");
    }
    return keys;
}

/** `Object.keys`. */
[[nodiscard]] inline Value object_keys(const Value& value) {
    Array<Value> keys;
    for (const std::string& key : key_names(value))
        keys.push_back(Value(key));
    return Value(std::move(keys));
}

/** `headers.get(name)`: case-insensitive header lookup returning string or null. */
[[nodiscard]] inline Value headers_get(const Value& headers, const std::string& name) {
    if (!is_program_object(headers))
        return Value(Null{});
    const auto lowered = [](std::string text) {
        for (char& c : text)
            if (c >= 'A' && c <= 'Z')
                c = static_cast<char>(c - 'A' + 'a');
        return text;
    };
    const std::string sought = lowered(name);
    for (const std::string& key : key_names(headers))
        if (lowered(key) == sought) {
            const Value held = get(headers, key);
            return held.is<Undefined>() ? Value(Null{}) : Value(to_string(held));
        }
    return Value(Null{});
}

/** `Object.is`: SameValue (NaN is NaN, -0 is not +0). */
[[nodiscard]] inline bool object_is(const Value& left, const Value& right) {
    const auto* a = left.get_if<double>();
    const auto* b = right.get_if<double>();
    if (a && b)
        return js::same_value(*a, *b);
    return left == right;
}

namespace detail {
// An absent field preserves the current attribute on redefinition. An
// explicit undefined is a value, including for a getter or setter.
struct PropertyDescriptor {
    std::optional<bool> enumerable, configurable, writable;
    std::optional<Value> value, getter, setter;
    [[nodiscard]] bool accessor() const { return getter || setter; }
    [[nodiscard]] bool data() const { return value || writable; }
};

// ToPropertyDescriptor reads each member once, in order, before checking
// the target. Getters may change the target or the descriptor itself.
[[nodiscard]] inline PropertyDescriptor read_descriptor(Value descriptor) {
    if (!descriptor.is<ObjectRef>() && !descriptor.is<Array<Value>>() &&
        !descriptor.is<Function>() && !descriptor.is<EngineObject>())
        throw js::NamedError("TypeError", "Property description must be an object");
    const auto member = [&](const char* name) -> std::optional<Value> {
        if (!has_property(descriptor, Value(std::string(name))))
            return std::nullopt;
        return get(descriptor, name);
    };
    const auto flag = [&](const char* name) -> std::optional<bool> {
        if (const auto field = member(name))
            return truthy(*field);
        return std::nullopt;
    };
    const auto accessor = [&](const char* name) {
        auto field = member(name);
        if (field && !field->is<Undefined>() && !field->is<Function>())
            throw js::NamedError("TypeError", std::string(name) + " must be a function");
        return field;
    };
    PropertyDescriptor desc;
    desc.enumerable = flag("enumerable");
    desc.configurable = flag("configurable");
    desc.value = member("value");
    desc.writable = flag("writable");
    desc.getter = accessor("get");
    desc.setter = accessor("set");
    if (desc.accessor() && desc.data())
        throw js::NamedError("TypeError", "Invalid property descriptor");
    return desc;
}

/** The descriptor a proxy's trap is given: an object of the fields present. */
[[nodiscard]] inline Value descriptor_object(const PropertyDescriptor& desc) {
    const Value object = make_literal();
    const auto field = [&](std::string_view name, const std::optional<Value>& held) {
        PropertyCache cache;
        if (held)
            set(object, name, *held, cache);
    };
    const auto flag = [&](std::string_view name, std::optional<bool> held) {
        field(name, held ? std::optional<Value>(Value(*held)) : std::nullopt);
    };
    field("value", desc.value);
    flag("writable", desc.writable);
    field("get", desc.getter);
    field("set", desc.setter);
    flag("enumerable", desc.enumerable);
    flag("configurable", desc.configurable);
    return object;
}

inline void define_own_property(const Value& target, const std::string& name,
                                const PropertyDescriptor& desc) {
    if (const auto* engine_object = target.get_if<EngineObject>()) {
        if (const Value* view = engine_object->typed_view())
            return define_own_property(*view, name, desc);
        // Its members have no attributes: a definition is the write of a plain value.
        if (desc.accessor() || !desc.value || !desc.writable.value_or(true) ||
            !desc.enumerable.value_or(true) || !desc.configurable.value_or(true) ||
            !write_engine_member(*engine_object, name, *desc.value))
            dynamic_engine_object("Object.defineProperty of '" + name + "'");
        return;
    }
    const auto reject = [&]() {
        throw js::NamedError("TypeError", "Cannot redefine property: " + name);
    };
    if (const auto* pair = proxied(target)) {
        const auto answered = call_trap(*pair, "defineProperty", name, descriptor_object(desc));
        if (!answered)
            return define_own_property(pair->first, name, desc);
        if (!truthy(*answered))
            throw js::NamedError("TypeError",
                                 "'defineProperty' on proxy: trap returned falsish for property '" +
                                     name + "'");
        return;
    }
    if (const auto* numbers = typed_values(target)) {
        const auto key = typed_property_key(name);
        if (key.numeric) {
            if (!key.index || *key.index >= typed_length(*numbers) || desc.accessor() ||
                !desc.configurable.value_or(true) || !desc.enumerable.value_or(true) ||
                !desc.writable.value_or(true))
                reject();
            if (desc.value)
                set_element(target, static_cast<double>(*key.index), *desc.value);
            return;
        }
    }
    if (const auto* array = target.get_if<Array<Value>>()) {
        const bool own = has_own(target, name);
        if (frozen(*array) && !own)
            reject();
        const auto index = js::json_property_index(name);
        if (index || name == "length") {
            // An element has every attribute, and the length only that of being writable.
            const bool attributes = own && index;
            if (desc.accessor() || !desc.writable.value_or(own) ||
                desc.enumerable.value_or(attributes) != index.has_value() ||
                desc.configurable.value_or(attributes) != index.has_value())
                throw Unsupported("Object.defineProperty of an array's '" + name +
                                  "' with attributes of its own is not represented.");
            if (frozen(*array) && desc.value)
                reject();
            PropertyCache cache;
            if (desc.value && !index)
                set(target, name, *desc.value, cache);
            else if (index && (desc.value || !own))
                set_element(target, static_cast<double>(*index), desc.value.value_or(Value()));
            return;
        }
        define_own_property(array_properties(*array, true), name, desc);
        return;
    }
    if (const auto* function = target.get_if<Function>()) {
        const Value own = function_properties(*function, true);
        // What the function has of itself is not stored: only a whole new property replaces it.
        if (!has_own(own, name) && function_owns(*function, name)) {
            if ((name != "name" && name != "length") || !(desc.accessor() || desc.value))
                throw Unsupported("Object.defineProperty of a function's '" + name +
                                  "' is not represented.");
            PropertyDescriptor replacing = desc;
            replacing.configurable = desc.configurable.value_or(true);
            return define_own_property(own, name, replacing);
        }
        return define_own_property(own, name, desc);
    }

    Object& object = **target.get_if<ObjectRef>();
    const auto slot = object.shape->find(name);
    if (!slot && object.frozen())
        reject();
    const auto* old = slot ? &object.shape->properties()[*slot] : nullptr;
    const bool was_accessor = old && old->accessor;
    const bool accessor = desc.accessor() || (was_accessor && !desc.data());
    const bool configurable = old && old->configurable && !object.frozen();
    const bool writable = old && !was_accessor && old->writable && !object.frozen();
    const bool enumerable = old && old->enumerable;
    const Value prior = slot ? object.slots[*slot] : Value();
    const auto* pair = was_accessor ? prior.get_if<Array<Value>>() : nullptr;
    if (old && !configurable) {
        if (desc.configurable.value_or(false) ||
            desc.enumerable.value_or(enumerable) != enumerable || accessor != was_accessor)
            reject();
        if (pair) {
            if ((desc.getter && !object_is(*desc.getter, (*pair)[0])) ||
                (desc.setter && !object_is(*desc.setter, (*pair)[1])))
                reject();
        } else if (!writable && (desc.writable.value_or(false) ||
                                 (desc.value && !object_is(*desc.value, prior)))) {
            reject();
        }
    }
    Value value = accessor ? accessor_pair(desc.getter.value_or(pair ? (*pair)[0] : Value()),
                                           desc.setter.value_or(pair ? (*pair)[1] : Value()))
                           : desc.value.value_or(was_accessor ? Value() : prior);
    Shape::Property property{name, desc.enumerable.value_or(enumerable), accessor,
                             desc.writable.value_or(writable),
                             desc.configurable.value_or(configurable)};
    if (slot) {
        object.own_properties()[*slot] = std::move(property);
        object.slots[*slot] = std::move(value);
    } else {
        object.push_dictionary_property(std::move(property));
        object.slots.push_back(std::move(value));
    }
}

inline void require_define_target(const Value& target) {
    if (!target.is<ObjectRef>() && !target.is<EngineObject>() && !target.is<Array<Value>>() &&
        !target.is<Function>())
        throw js::NamedError("TypeError", "Cannot define property on non-object");
}
} // namespace detail

/** Object.defineProperty: retain the receiver across descriptor getters. */
inline Value object_define_property(Value target, const Value& key, const Value& descriptor) {
    detail::require_define_target(target);
    const auto name = property_key(key);
    detail::define_own_property(target, name, detail::read_descriptor(descriptor));
    return target;
}

/** A definition its view's derived program holds (`derive_shader_material_view`): its arguments run, the view stays. */
template <typename... Definition>
inline Value held_definition(Value target, [[maybe_unused]] const Definition&... definition) {
    return target;
}

/** Object.defineProperties converts all descriptors before the first definition. */
inline Value object_define_properties(Value target, const Value& descriptors) {
    detail::require_define_target(target);
    if (is_nullish(descriptors))
        js::throw_nullish_access("Cannot convert undefined or null to object");
    std::vector<std::pair<std::string, detail::PropertyDescriptor>> pending;
    each_own_property(descriptors, {}, [&](const std::string& name, const Value& value) {
        pending.emplace_back(name, detail::read_descriptor(value));
    });
    for (const auto& [name, descriptor] : pending)
        detail::define_own_property(target, name, descriptor);
    return target;
}

/** Whether `key` is `value`'s own property (`Object.hasOwn`, `hasOwnProperty`). */
[[nodiscard]] inline bool has_own(const Value& value, const std::string& key) {
    if (const auto* proxied = detail::proxied(value))
        return has_own(proxied->first, key);
    if (const auto* reference = value.get_if<ObjectRef>()) {
        const Object& target = **reference;
        if (const auto* numbers = detail::typed_numbers_of(target.internal))
            if (const auto index = detail::index_key(key))
                return *index < detail::typed_length(*numbers);
        return target.shape->find(key).has_value();
    }
    if (const auto* values = value.get_if<Array<Value>>()) {
        if (key == "length")
            return true;
        if (const auto index = js::json_property_index(key))
            return *index < values->size() && !(*values)[*index].is<Hole>();
        const Value own = detail::array_properties(*values);
        return own.is<ObjectRef>() && has_own(own, key);
    }
    if (const auto* text = value.get_if<std::string>()) {
        if (key == "length")
            return true;
        const auto index = detail::index_key(key);
        return index && static_cast<double>(*index) < js::string_length(*text);
    }
    if (is_nullish(value))
        js::throw_nullish_access("Cannot convert undefined or null to object");
    if (const auto* function = value.get_if<Function>()) {
        const Value own = detail::function_properties(*function);
        const auto* properties = own.get_if<ObjectRef>();
        return (properties && (*properties)->shape->find(key)) ||
               detail::function_owns(*function, key);
    }
    if (const auto* engine_object = value.get_if<EngineObject>()) {
        if (const Value* view = engine_object->typed_view())
            return has_own(*view, key);
        if (const auto own = engine_object->has_own(key))
            return *own;
        if (const auto keys = engine_object_reads().keys) {
            if (const auto names = keys(*engine_object))
                return std::find(names->begin(), names->end(), key) != names->end();
        }
    }
    return false;
}

/** `Object.entries` (`values` alone with `values_only`): each enumerable own string key's value, read. */
[[nodiscard]] inline Value object_entries(const Value& value, bool values_only = false) {
    Array<Value> result;
    if (is_nullish(value))
        js::throw_nullish_access("Cannot convert undefined or null to object");
    each_own_property(value, {}, [&](const std::string& key, const Value& member) {
        if (!detail::is_symbol_key(key))
            result.push_back(values_only ? member : Value(Array<Value>{Value(key), member}));
    });
    return Value(std::move(result));
}

/** `Object.fromEntries(entries)`: each entry's key (ToPropertyKey) and value, defined in order. */
[[nodiscard]] inline Value object_from_entries(const Value& entries) {
    Value object = make_literal();
    detail::each_entry(entries, [&](const Value& key, const Value& value) {
        PropertyCache cache;
        set(object, property_key(key), value, cache);
    });
    return object;
}

/** `Object.assign(target, ...sources)`: each source's enumerable own properties, read and set. */
inline Value object_assign(const Value target, const Array<Value>& sources) {
    if (is_nullish(target))
        js::throw_nullish_access("Cannot convert undefined or null to object");
    for (const auto& source : sources) {
        if (is_nullish(source))
            continue;
        each_own_property(source, {}, [&](const std::string& name, const Value& member) {
            PropertyCache write;
            set(target, name, member, write);
        });
    }
    return target;
}

/**
 * `Object.freeze(value)`: an object (by its shape, which no cache writes),
 * an array (its storage), a function's own properties; a primitive is
 * returned as it is. A typed array with elements cannot be.
 */
inline Value object_freeze(const Value value) {
    if (const auto* reference = value.get_if<ObjectRef>()) {
        Object& target = **reference;
        if (const auto* numbers = detail::typed_numbers_of(target.internal))
            if (detail::typed_length(*numbers) > 0)
                throw js::NamedError("TypeError", "Cannot freeze array buffer views with elements");
        target.freeze();
    } else if (const auto* values = value.get_if<Array<Value>>()) {
        if (!detail::frozen(*values))
            values->retained_storage()->writes = ArrayWrites::frozen;
        const Value own = detail::array_properties(*values);
        if (own.is<ObjectRef>())
            static_cast<void>(object_freeze(own));
    } else if (const auto* function = value.get_if<Function>()) {
        static_cast<void>(object_freeze(detail::function_properties(*function, true)));
    }
    return value;
}

/** `Object.isFrozen(value)`: a primitive is; an object, an array or a function once frozen. */
[[nodiscard]] inline bool object_is_frozen(const Value& value) {
    if (const auto* reference = value.get_if<ObjectRef>())
        return (*reference)->frozen();
    if (const auto* values = value.get_if<Array<Value>>())
        return values->retained_storage()->writes == ArrayWrites::frozen;
    if (const auto* function = value.get_if<Function>()) {
        const Value own = detail::function_properties(*function);
        const auto* properties = own.get_if<ObjectRef>();
        return properties && (*properties)->frozen();
    }
    // Storage keeps dynamic an object frozen, then asked whether it is.
    return !value.is<EngineObject>();
}

/** What `for...in` walks: the enumerable keys; none for null or undefined. */
[[nodiscard]] inline Array<Value> for_in_keys(const Value& value) {
    if (is_nullish(value))
        return {};
    if (const auto* text = value.get_if<std::string>()) {
        Array<Value> keys;
        for (std::size_t index = 0; index < static_cast<std::size_t>(js::string_length(*text));
             ++index)
            keys.push_back(Value(std::to_string(index)));
        return keys;
    }
    return array_of(object_keys(value));
}

/**
 * Whether `for...in` still visits `key` of `object` at its turn: a key
 * deleted after the keys were taken is skipped.
 */
[[nodiscard]] inline bool still_enumerable(const Value& object, const Value& key) {
    const std::string name = to_string(key);
    return !is_object_like(object) || has_own(object, name);
}

// ── JSON.stringify ───────────────────────────────────────────────────

namespace detail {
/**
 * SerializeJSONProperty's first step, what is serialized of a value under
 * its key (`key()`, asked only where a `toJSON` reads it): where the
 * program may reach a `toJSON` (`data:json-to-json`), an object whose
 * `toJSON` is a function as what it returns for its key (a class's
 * method, a DOMRect's or a Date's included); otherwise a Date as its JSON
 * form, the one `toJSON` plain data holds; another value as it is.
 */
template <typename Key> [[nodiscard]] Value json_input(Value value, const Key& key) {
    const auto* reference = value.get_if<ObjectRef>();
#if BBLITE_JSON_TO_JSON
    const auto* native = value.get_if<EngineObject>();
    if (!reference && !native)
        return value;
    if (find_method(reference ? (*reference)->shape->owner() : native->class_of(), "toJSON")) {
        MethodCache cache;
        return call_method(value, "toJSON", cache, {Value(key())});
    }
    PropertyCache property;
    const Value method =
        native ? native->member("toJSON").value_or(Value()) : get(value, "toJSON", property);
    return method.is<Function>() ? call(method, value, {Value(key())}) : value;
#else
    static_cast<void>(key);
    if (!reference)
        return value;
    return std::holds_alternative<DateState>((*reference)->internal) ? date_json_method(value, {})
                                                                     : value;
#endif
}

inline void json_value(js::JsonWriter& writer, const Value& value, std::vector<const void*>& open) {
    // Capture length once, then read each live index: a getter or toJSON can
    // resize the array during serialization.
    const auto elements = [&](std::size_t length, const auto& element) {
        writer.begin_array();
        for (std::size_t index = 0; index < length; ++index)
            json_value(writer,
                       json_input(element(static_cast<double>(index)),
                                  [&] { return std::to_string(index); }),
                       open);
        writer.end_array();
    };
    value.visit([&](const auto& held) {
        using Held = std::decay_t<decltype(held)>;
        if constexpr (std::is_same_v<Held, Null>)
            writer.null_value();
        else if constexpr (std::is_same_v<Held, bool>)
            writer.boolean(held);
        else if constexpr (std::is_same_v<Held, double>)
            writer.number(held);
        else if constexpr (std::is_same_v<Held, std::string>)
            writer.string(held);
        else if constexpr (std::is_same_v<Held, BigInt>)
            throw js::NamedError("TypeError", "Do not know how to serialize a BigInt");
        else if constexpr (std::is_same_v<Held, EngineObject>) {
            if (std::find(open.begin(), open.end(), held.address()) != open.end())
                throw js::NamedError("TypeError", "Converting circular structure to JSON");
            open.push_back(held.address());
            if (held.is_array())
                elements(static_cast<std::size_t>(to_number(*held.member("length"))),
                         [&](double index) { return held.item(index).value_or(Value()); });
            else if (const auto made = held.plain())
                json_value(writer, *made, open);
            else
                detail::dynamic_engine_object("JSON form");
            open.pop_back();
        } else if constexpr (std::is_same_v<Held, Undefined> || std::is_same_v<Held, Function> ||
                             std::is_same_v<Held, js::Symbol> || std::is_same_v<Held, Hole>)
            writer.null_value(); // An array slot; an object member is skipped before.
        else {
            const void* identity = nullptr;
            if constexpr (std::is_same_v<Held, ObjectRef>)
                identity = held.get();
            else
                identity = held.identity();
            if (std::find(open.begin(), open.end(), identity) != open.end())
                throw js::NamedError("TypeError", "Converting circular structure to JSON");
            open.push_back(identity);
            if constexpr (std::is_same_v<Held, ObjectRef>) {
                writer.begin_object();
                if (const auto* numbers = detail::typed_numbers_of(held->internal))
                    for (std::size_t index = 0; index < typed_length(*numbers); ++index) {
                        writer.key(std::to_string(index));
                        json_value(writer, typed_element(*numbers, static_cast<double>(index)),
                                   open);
                    }
                const auto write_member = [&](const std::string& key, const Value& current) {
                    const Value member = json_input(current, [&] { return key; });
                    if (member.is<Undefined>() || member.is<Function>() || member.is<js::Symbol>())
                        return;
                    writer.key(key);
                    json_value(writer, member, open);
                };
                if (detail::proxied(value))
                    each_own_property(value, {}, write_member);
                else
                    NamedKeys(*held).each(value, write_member);
                writer.end_object();
            } else {
                elements(held.size(), [&](double index) { return array_element(held, index); });
            }
            open.pop_back();
        }
    });
}
} // namespace detail

namespace detail {
/**
 * A parsed JSON document, or what reading a member of one gave (undefined where it has none), as
 * values: objects in their keys' order, arrays, primitives.
 */
[[nodiscard]] inline Value from_json(const js::JsonValue& json) {
    if (json.is_undefined())
        return Value();
    if (json.is_null())
        return Value(Null{});
    if (json.is_boolean())
        return Value(json.truthy());
    if (json.is_number())
        return Value(json.to_number());
    if (json.is_string())
        return Value(json.string_value());
    if (json.is_array()) {
        Array<Value> values;
        const auto count = static_cast<std::size_t>(json.length());
        for (std::size_t index = 0; index < count; ++index)
            values.push_back(from_json(json.at(static_cast<double>(index))));
        return Value(std::move(values));
    }
    if (!json.is_object())
        throw std::logic_error("A parsed JSON document holds only JSON values.");
    Value object = make_literal();
    for (const auto& key : json.own_keys()) {
        PropertyCache cache;
        set(object, key, from_json(json.get(key)), cache);
    }
    return object;
}
} // namespace detail

[[nodiscard]] inline js::JsonValue to_json(const js::JsonValue& value);
[[nodiscard]] inline js::JsonValue to_json(const Value& value);
template <typename T, typename Source>
[[nodiscard]] T read_document(const Source& source, const char* site);

namespace detail {
// What a native value is read from: a document's (`js::JsonValue`), or a
// dynamic one the program holds as plain data.
[[nodiscard]] inline js::JsonValue document_member(const js::JsonValue& json,
                                                   std::string_view key) {
    return json.get(key);
}
[[nodiscard]] inline Value document_member(const Value& value, std::string_view key) {
    return get(value, key);
}
[[nodiscard]] inline bool document_absent(const js::JsonValue& json) {
    return json.is_null() || json.is_undefined();
}
[[nodiscard]] inline bool document_absent(const Value& value) { return is_nullish(value); }
[[nodiscard]] inline bool document_null(const js::JsonValue& json) { return json.is_null(); }
[[nodiscard]] inline bool document_null(const Value& value) { return value.is<Null>(); }
[[nodiscard]] inline double document_number(const js::JsonValue& json) { return json.to_number(); }
[[nodiscard]] inline double document_number(const Value& value) { return to_number(value); }
[[nodiscard]] inline std::string document_string(const js::JsonValue& json) {
    return json.to_string();
}
[[nodiscard]] inline std::string document_string(const Value& value) { return to_string(value); }
[[nodiscard]] inline bool document_boolean(const js::JsonValue& json) { return json.truthy(); }
[[nodiscard]] inline bool document_boolean(const Value& value) { return truthy(value); }
[[nodiscard]] inline Value document_value(const js::JsonValue& json) { return from_json(json); }
[[nodiscard]] inline Value document_value(const Value& value) { return value; }
[[nodiscard]] inline std::string document_type(const js::JsonValue& json) {
    return json.is_null() ? "null" : json.type_of();
}
[[nodiscard]] inline std::string document_type(const Value& value) { return type_name(value); }
/** The elements of an array, or null. */
[[nodiscard]] inline js::Array<js::JsonValue> document_elements(const js::JsonValue& json) {
    return json.array_value();
}
[[nodiscard]] inline const Array<Value>& document_elements(const Value& value) {
    return *value.get_if<Array<Value>>();
}
[[nodiscard]] inline bool document_array(const js::JsonValue& json) { return json.is_array(); }
[[nodiscard]] inline bool document_array(const Value& value) { return value.is<Array<Value>>(); }
[[nodiscard]] inline bool document_object(const js::JsonValue& json) { return json.is_object(); }
/** Plain data: neither an instance of a class nor an object of the platform. */
[[nodiscard]] inline bool document_object(const Value& value) {
    const auto* object = value.get_if<ObjectRef>();
    return object && !(*object)->shape->owner() && (*object)->internal.index() == 0;
}
[[nodiscard]] inline js::NativeTwins* document_twins(const js::JsonValue& json) {
    return json.twins();
}
[[nodiscard]] inline js::NativeTwins* document_twins(const Value& value) {
    if (const auto* object = value.get_if<ObjectRef>())
        return &(*object)->twins;
    const auto* values = value.get_if<Array<Value>>();
    return values ? &values->retained_storage()->twins : nullptr;
}
[[nodiscard]] inline js::TwinnedMembers<js::JsonValue>*
document_storage(const js::JsonValue& json) {
    return json.own_elements();
}
[[nodiscard]] inline js::TwinnedMembers<Value>* document_storage(const Value& value) {
    const auto* values = value.get_if<Array<Value>>();
    return values ? values->retained_storage().get() : nullptr;
}
template <typename Visit> void document_entries(const js::JsonValue& json, Visit&& visit) {
    json.for_each_entry(visit);
}
template <typename Visit> void document_entries(const Value& value, Visit&& visit) {
    const auto& object = *value.get_if<ObjectRef>();
    for (const auto& property : object->shape->properties())
        if (property.enumerable)
            visit(property.key, get(value, property.key));
}
[[noreturn]] inline void document_error(const std::string& given, const char* expected,
                                        const char* site) {
    throw js::NamedError("TypeError",
                         std::string(site) + ": " + given + " is read as " + expected + ".");
}
[[nodiscard]] inline bool document_primitive(const js::JsonValue& json, const char* type) {
    return !json.is_null() && json.type_of() == type;
}
[[nodiscard]] inline bool document_primitive(const Value& value, const char* type) {
    return !is_nullish(value) && type_of(value) == type;
}
/**
 * Whether what data gives a member is of the kind its type says. A member
 * of another kind, as one it lacks, is absent where its place holds none.
 */
template <typename T, typename Source> [[nodiscard]] bool document_fits(const Source& source) {
    if constexpr (std::is_same_v<T, double>)
        return document_primitive(source, "number");
    else if constexpr (std::is_same_v<T, std::string>)
        return document_primitive(source, "string");
    else if constexpr (std::is_same_v<T, bool>)
        return document_primitive(source, "boolean");
    else if constexpr (is_native_array<T>)
        return document_array(source);
    else if constexpr (is_native_dictionary<T>)
        return document_object(source);
    else if constexpr (js::is_ref_v<T>)
        return document_object(source) || document_array(source);
    else
        return !document_absent(source);
}
[[nodiscard]] inline bool document_absence(const js::JsonValue&) { return true; }
/** Whether a value of another kind than its place's is data, absent there: no function, instance nor other native. */
[[nodiscard]] inline bool document_absence(const Value& value) {
    const std::string type = type_of(value);
    return is_nullish(value) || document_object(value) || document_array(value) ||
           (type != "object" && type != "function");
}
/** What `source` is read as: `made`, which `read` fills, the same object each time (`js::NativeTwins`). */
template <typename T, typename Source, typename Read>
[[nodiscard]] T document_twin(const Source& source, T made, Read&& read) {
    auto* twins = document_twins(source);
    if (!twins) {
        read(made);
        return made;
    }
    if (const auto* known = twins->template get<T>())
        return *known;
    // It stands for the source before its members are read: one may hold the source.
    twins->add(made);
    try {
        read(made);
    } catch (...) {
        twins->template remove<T>();
        throw;
    }
    return made;
}

/** Whether `held`, read from `given`, is still what that gives. */
template <typename T, typename Source>
[[nodiscard]] bool still_given(const T& held, const Source& given) {
    if constexpr (is_native_optional<T>)
        return held ? still_given(*held, given) : !document_fits<typename T::value_type>(given);
    else if constexpr (std::is_same_v<T, double>) {
        const double number = document_number(given);
        return number == held || (std::isnan(number) && std::isnan(held));
    } else if constexpr (std::is_same_v<T, std::string>)
        return document_string(given) == held;
    else if constexpr (std::is_same_v<T, bool>)
        return document_boolean(given) == held;
    else if constexpr (js::is_ref_v<T> || is_native_array<T> || is_native_dictionary<T>) {
        if constexpr (js::is_ref_v<T>)
            if (!held)
                return !document_fits<T>(given);
        const auto* twins = document_twins(given);
        const auto* known = twins ? twins->template get<T>() : nullptr;
        return known && *known == held;
    } else
        return false;
}
/**
 * What a document's member read as `held` is now: what it was given until
 * the program stores another value there, else that one. `null`: what an
 * absent value is (`box_native`).
 */
template <typename Source, typename T>
[[nodiscard]] Source document_now(const T& held, const Source& given, bool null) {
    if (still_given(held, given))
        return given;
    if constexpr (std::is_same_v<T, Source>)
        return held;
    else if constexpr (std::is_same_v<Source, Value>)
        return box_native(held, null);
    else
        return to_json(box_native(held, null));
}

/** The elements of a document's array read as the native array `T` (`js::ArrayMirror`). */
template <typename T, typename Member> struct ElementsMirror final : js::ArrayMirror<Member> {
    js::Array<T> values;
    explicit ElementsMirror(js::Array<T> held) : values(std::move(held)) {}
    [[nodiscard]] std::size_t size() const override { return values.size(); }
    void read(std::size_t index, Member& element) const override {
        element = js::slot_holds(values, index)
                      ? document_now(static_cast<const T&>(values[index]), element, false)
                      : js::ArrayStorage<Member>::empty(values.slot(index));
    }
    void write(std::size_t index, const Member& element) override {
        if (slot_of<T>(element) == js::Slot::hole)
            js::array_empty_slot(values, index);
        else
            js::array_index_write(values, index) = read_document<T>(element, "An element store");
    }
    void gc_trace(const js::TraceVisitor& visitor) const override { visitor(values); }
};
/** The elements of a document's array of `count` read as a native tuple, by position: those no lane reads stay its own. */
template <typename Member> struct TupleMirror final : js::ArrayMirror<Member> {
    std::vector<std::pair<js::Callback<Member()>, js::Callback<void(Member)>>> members;
    explicit TupleMirror(std::size_t count) : members(count) {}
    [[nodiscard]] std::size_t size() const override { return members.size(); }
    void read(std::size_t index, Member& element) const override {
        if (const auto& get = members[index].first)
            element = get();
    }
    void write(std::size_t index, const Member& element) override {
        if (const auto& set = members[index].second)
            set(element);
    }
    void gc_trace(const js::TraceVisitor& visitor) const override { visitor(members); }
};

/** A document's property that reads and writes a native field from then on, whatever holds the document. */
template <typename Get, typename Set>
void forward_property(const Value& source, std::string_view key, Get get, Set set) {
    Object& object = **source.get_if<ObjectRef>();
    const auto slot = object.shape->find(key);
    if (!slot || object.shape->properties()[*slot].accessor)
        return;
    object.own_properties()[*slot].accessor = true;
    object.slots[*slot] = accessor_pair(
        Value(Function(js::make_closure(
            std::tuple<Get>{std::move(get)},
            [](auto& environment, Value, Args) -> Value { return std::get<0>(environment)(); }))),
        Value(Function(js::make_closure(std::tuple<Set>{std::move(set)},
                                        [](auto& environment, Value, Args arguments) -> Value {
                                            std::get<0>(environment)(argument(arguments, 0));
                                            return Value();
                                        }))));
}
template <typename Get, typename Set>
void forward_property(const js::JsonValue& source, std::string_view key, Get get, Set set) {
    if (source.has_own(key) && !source.own_accessor(key))
        source.define_accessor(key, js::Callback<js::JsonValue()>(std::move(get)),
                               js::Callback<void(js::JsonValue)>(std::move(set)), true);
}
/** What a document reads its member from once `object`'s `Field` holds it (`forward_member`). */
template <auto Field, typename Object, typename Source> struct ForwardedRead {
    using T = std::remove_cvref_t<decltype(std::declval<Object&>().*Field)>;
    js::Ref<Object> object;
    Source given;
    /** The empty list or dictionary the field was given, where the document has none. */
    std::optional<T> made;
    bool null;
    Source operator()() const {
        const T& held = (*object).*Field;
        if constexpr (requires { held.size(); } && requires { held == *made; })
            if (made && held == *made && held.size() == 0)
                return given;
        return document_now(held, given, null);
    }
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(object);
        visitor(given);
        visitor(made);
    }
};
template <auto Field, typename Object, typename Source> struct ForwardedWrite {
    js::Ref<Object> object;
    const char* site;
    void operator()(const Source& value) const {
        using T = std::remove_cvref_t<decltype((*object).*Field)>;
        (*object).*Field = read_document<T>(value, site);
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(object); }
};
/**
 * Makes a document's member `key`, read as `object`'s `Field`, that field.
 * `lacked`: the empty list or dictionary the field holds where the document
 * has none, which answers what it was given until the program fills or
 * replaces it.
 */
template <auto Field, typename Object, typename Source>
void forward_member(const js::Ref<Object>& object, const Source& source, const Source& given,
                    std::string_view key, bool null, const char* site, bool lacked) {
    ForwardedRead<Field, Object, Source> read{
        object, given, lacked ? std::optional((*object).*Field) : std::nullopt, null};
    ForwardedWrite<Field, Object, Source> write{object, site};
    if (auto* elements = document_storage(source)) {
        const auto index = js::json_property_index(key);
        if (!index)
            return;
        if (!elements->mirror)
            elements->mirror = std::make_unique<TupleMirror<Source>>(elements->size());
        auto* tuple = dynamic_cast<TupleMirror<Source>*>(elements->mirror.get());
        if (!tuple || *index >= tuple->members.size())
            return;
        if (!tuple->members[*index].first)
            tuple->members[*index] = {js::Callback<Source()>(std::move(read)),
                                      js::Callback<void(Source)>(std::move(write))};
        return;
    }
    forward_property(source, key, std::move(read), std::move(write));
}
template <typename T> inline constexpr bool is_never_absent = false;
template <typename T>
    requires requires { typename T::never_absent; }
inline constexpr bool is_never_absent<js::Ref<T>> = true;
} // namespace detail

/**
 * Adds the keys of a document's object, or of one held dynamically, but the
 * `excluded` ones, to those a native object keeps, in order, with the values
 * of the ones none of its `fields` holds.
 */
template <typename Keys, typename Source>
void add_document_keys(Keys& keys, const Source& source,
                       [[maybe_unused]] std::initializer_list<std::string_view> fields,
                       std::initializer_list<std::string_view> excluded = {}) {
    const auto held = [&](std::string_view key) {
        return std::is_same_v<Keys, OwnKeys> &&
               std::find(fields.begin(), fields.end(), key) == fields.end() &&
               std::find(excluded.begin(), excluded.end(), key) == excluded.end();
    };
    std::vector<std::pair<std::string, Value>> unnamed;
    Array<std::string> names;
    if constexpr (std::is_same_v<Source, Value>) {
        names = key_names(source);
        for (const auto& key : names)
            if (held(key))
                unnamed.emplace_back(key, get(source, key));
    } else
        detail::document_entries(source, [&](const std::string& key, const auto& value) {
            names.push_back(key);
            if (held(key))
                unnamed.emplace_back(key, detail::document_value(value));
        });
    const std::vector<std::string_view> views(names.begin(), names.end());
    add_keys(shape_of(keys), Shape::literal(views), excluded);
    if constexpr (std::is_same_v<Keys, OwnKeys>)
        for (auto& [key, value] : unnamed)
            keys.hold(std::move(key), std::move(value));
}

namespace detail {
/** An array or an object of data as the one of a place's several kinds it fits. */
template <typename... Each>
[[nodiscard]] std::variant<Each...> read_alternative(const Value& source, const char* site,
                                                     std::type_identity<std::variant<Each...>>) {
    std::optional<std::variant<Each...>> found;
    std::size_t fitting = 0;
    const auto consider = [&]<typename T>(std::type_identity<T>) {
        if constexpr (is_native_array<T> || is_native_dictionary<T> ||
                      requires(const T& object) { read_fields(object, source); }) {
            // A list is one of the kind's lists before a tuple.
            constexpr bool lists = (is_native_array<Each> || ...);
            const bool fits =
                document_array(source) ? is_native_array<T> || !lists : document_fits<T>(source);
            if (fits && fitting++ == 0)
                found.emplace(std::in_place_type<T>, read_document<T>(source, site));
        }
    };
    (consider(std::type_identity<Each>{}), ...);
    if (fitting != 1)
        document_error(document_type(source),
                       fitting == 0 ? "one of kinds it is none of" : "one of several kinds it fits",
                       site);
    return *std::move(found);
}
template <typename T, typename Source>
void append_elements(js::Array<T>& made, const js::Array<Source>& values, const char* site) {
    append_slots(made, values, [&](const Source& value) { return read_document<T>(value, site); });
}
} // namespace detail

/** Values of a document as a native array. */
template <typename T, typename Source>
[[nodiscard]] js::Array<T> read_elements(const js::Array<Source>& values, const char* site) {
    js::Array<T> made;
    detail::append_elements(made, values, site);
    return made;
}

/**
 * Plain data as the native `T` its place holds: a native value boxed there as
 * it is; a primitive as its type says; an array, a dictionary or a struct
 * read whole, by each field's own type (`read_fields`), and once. Data its
 * type does not describe is absent, or a TypeError where its place always
 * holds one.
 */
template <typename T, typename Source>
[[nodiscard]] T read_document(const Source& source, const char* site) {
    if constexpr (std::is_same_v<Source, Value>)
        if (auto held = native_if<T>(source))
            return *std::move(held);
    if constexpr (std::is_same_v<T, Value>)
        return detail::document_value(source);
    else if constexpr (std::is_same_v<T, js::JsonValue>)
        return to_json(source);
    else if constexpr (std::is_same_v<T, double>)
        return detail::document_number(source);
    else if constexpr (std::is_same_v<T, std::string>)
        return detail::document_string(source);
    else if constexpr (std::is_same_v<T, bool>)
        return detail::document_boolean(source);
    else if constexpr (detail::is_native_typed<T> && std::is_same_v<Source, Value>)
        return typed_array<typename T::value_type>(source, site);
    else if constexpr (detail::is_native_optional<T>) {
        if constexpr (detail::null_when_absent<typename T::value_type>)
            if (detail::document_null(source))
                return T(std::in_place, typename T::value_type());
        if (!detail::document_fits<typename T::value_type>(source) &&
            detail::document_absence(source))
            return std::nullopt;
        return T(read_document<typename T::value_type>(source, site));
    } else if constexpr (detail::is_native_array<T>) {
        if (!detail::document_array(source))
            detail::document_error(detail::document_type(source), "an array", site);
        const auto& values = detail::document_elements(source);
        if constexpr (std::is_same_v<typename T::value_type, Source>)
            return values;
        else
            return detail::document_twin(source, T(), [&](T& made) {
                detail::append_elements(made, values, site);
                if (auto* elements = detail::document_storage(source);
                    elements && !elements->mirror)
                    elements->mirror =
                        std::make_unique<detail::ElementsMirror<typename T::value_type, Source>>(
                            made);
            });
    } else if constexpr (detail::is_native_dictionary<T>) {
        if (!detail::document_object(source))
            detail::document_error(detail::document_type(source), "an object", site);
        return detail::document_twin(source, T(), [&](T& made) {
            detail::document_entries(source, [&](const std::string& key, const Source& value) {
                made.set(key, read_document<detail::DictionaryValue<T>>(value, site));
            });
        });
    } else if constexpr (js::is_ref_v<T>) {
        if constexpr (requires(const T& object) { read_fields(object, source); })
            if (detail::document_fits<T>(source))
                return detail::document_twin(
                    source, js::make_ref<typename T::element_type>(typename T::element_type{}),
                    [&](T& made) { read_fields(made, source); });
        if constexpr (!detail::is_never_absent<T>)
            if (detail::document_absence(source))
                return T();
        detail::document_error(detail::document_type(source), "an object", site);
    } else if constexpr (js::detail::is_variant_v<T>) {
        if constexpr (!std::is_same_v<Source, Value>)
            return read_document<T>(detail::document_value(source), site);
        else
            return detail::read_alternative(source, site, std::type_identity<T>{});
    } else {
        // A place no data fills (a function's, a map's): none, where it is not given.
        if constexpr (std::is_default_constructible_v<T>)
            if (detail::document_absent(source))
                return T();
        detail::document_error(detail::document_type(source), "what plain data does not hold",
                               site);
    }
}

/**
 * The member `key` of a document's object, as the native field it fills,
 * which the document reads and writes from then on. A list or a dictionary
 * the document lacks, or holds other data for, is an empty one: a program
 * checking the document still reads what it holds (`forward_member`).
 * `null`: whether the field's absent value is null.
 */
template <auto Field, typename Object, typename Source>
void read_member(const js::Ref<Object>& object, const Source& source, std::string_view key,
                 const char* site, bool null = false) {
    using T = std::remove_cvref_t<decltype((*object).*Field)>;
    const Source given = detail::document_member(source, key);
    bool lacked = false;
    if constexpr (detail::is_native_array<T> || detail::is_native_dictionary<T>)
        lacked = !detail::document_fits<T>(given) && detail::document_absence(given);
    (*object).*Field = lacked ? T() : read_document<T>(given, site);
    detail::forward_member<Field>(object, source, given, key, null, site, lacked);
}

/** A dynamic value where a native one is: the one it boxes, or plain data read as one. */
template <typename T> [[nodiscard]] T read_native(const Value& value, const char* site) {
    return read_document<T>(value, site);
}

/** `JSON.parse(text)`: bbl::js's parser (a malformed document is its SyntaxError), as values. */
[[nodiscard]] inline Value json_parse(const std::string& text) {
    return detail::from_json(js::json_parse(text));
}

/**
 * `JSON.stringify(value, null, indent)` of plain data, what is serialized of
 * it first (`json_input`): none for undefined and a function.
 */
[[nodiscard]] inline std::optional<std::string> json_stringify_optional(const Value& value,
                                                                        double indent = 0) {
    const Value input = detail::json_input(value, [] { return std::string(); });
    if (input.is<Undefined>() || input.is<Function>() || input.is<js::Symbol>())
        return std::nullopt;
    js::JsonWriter writer(static_cast<int>(std::clamp(std::trunc(indent), 0.0, 10.0)));
    std::vector<const void*> open;
    detail::json_value(writer, input, open);
    return writer.take();
}

/** `json_stringify_optional` of a value that is neither undefined nor a function. */
[[nodiscard]] inline std::string json_stringify(const Value& value, double indent = 0) {
    auto text = json_stringify_optional(value, indent);
    if (!text)
        throw Unsupported(
            "JSON.stringify of undefined or a function returns undefined, which a string "
            "result does not hold.");
    return std::move(*text);
}

/** Converts a native `bbl::js::JsonValue` to a dynamic `bbl::ir::Value`. */
[[nodiscard]] inline Value from_json(const js::JsonValue& json) { return detail::from_json(json); }

/** Converts a primitive, nullish, or dynamic value to a native `bbl::js::JsonValue`. */
[[nodiscard]] inline js::JsonValue to_json(const js::JsonValue& value) { return value; }
[[nodiscard]] inline js::JsonValue to_json(double value) {
    return js::JsonValue::from_number(value);
}
[[nodiscard]] inline js::JsonValue to_json(bool value) {
    return js::JsonValue::from_boolean(value);
}
[[nodiscard]] inline js::JsonValue to_json(const std::string& value) {
    return js::JsonValue::from_string(value);
}
[[nodiscard]] inline js::JsonValue to_json(const Value& value) {
    if (value.is<Undefined>() || value.is<Hole>())
        return js::JsonValue{};
    if (value.is<Null>())
        return js::JsonValue::null_value();
    if (const auto* b = value.get_if<bool>())
        return js::JsonValue::from_boolean(*b);
    if (const auto* n = value.get_if<double>())
        return js::JsonValue::from_number(*n);
    if (const auto* s = value.get_if<std::string>())
        return js::JsonValue::from_string(*s);
    return js::json_parse(json_stringify(value));
}

[[nodiscard]] inline js::JsonValue json_read_key(const js::JsonValue& json, double index) {
    return json.read_index(index);
}
[[nodiscard]] inline js::JsonValue json_read_key(const js::JsonValue& json,
                                                 const std::string& key) {
    return json.read_property(key);
}
[[nodiscard]] inline js::JsonValue json_read_key(const js::JsonValue& json,
                                                 const js::JsonValue& key) {
    return key.is_number() ? json.read_index(key.to_number()) : json.read_property(key.to_string());
}
[[nodiscard]] inline js::JsonValue json_read_key(const js::JsonValue& json, const Value& key) {
    if (const auto* n = key.get_if<double>())
        return json.read_index(*n);
    return json.read_property(to_string(key));
}

inline void json_set_key(const js::JsonValue& json, const std::string& key, js::JsonValue value) {
    json.set(key, std::move(value));
}
inline void json_set_key(const js::JsonValue& json, double index, js::JsonValue value) {
    json.set(js::number_to_string(index), std::move(value));
}
inline void json_set_key(const js::JsonValue& json, const js::JsonValue& key, js::JsonValue value) {
    json.set(key.to_string(), std::move(value));
}
inline void json_set_key(const js::JsonValue& json, const Value& key, js::JsonValue value) {
    json.set(to_string(key), std::move(value));
}

[[nodiscard]] inline bool json_delete(const js::JsonValue& json, const std::string& key) {
    json.remove(key);
    return true;
}

[[nodiscard]] inline js::Array<std::string> json_keys(const js::JsonValue& json) {
    return json.own_keys();
}
[[nodiscard]] inline Value json_keys_value(const js::JsonValue& json) {
    Array<Value> out;
    for (const auto& key : json.own_keys())
        out.push_back(Value(key));
    return Value(std::move(out));
}
[[nodiscard]] inline Value json_values_value(const js::JsonValue& json) {
    Array<Value> out;
    for (const auto& value : json.own_values())
        out.push_back(detail::from_json(value));
    return Value(std::move(out));
}
[[nodiscard]] inline js::Array<std::pair<std::string, js::JsonValue>>
json_native_entries(const js::JsonValue& json) {
    js::Array<std::pair<std::string, js::JsonValue>> out;
    for (const auto& key : json.own_keys())
        out.push_back(std::pair<std::string, js::JsonValue>(key, json.get(key)));
    return out;
}
[[nodiscard]] inline Value json_entries_value(const js::JsonValue& json) {
    Array<Value> out;
    for (const auto& key : json.own_keys()) {
        Array<Value> pair;
        pair.push_back(Value(key));
        pair.push_back(detail::from_json(json.get(key)));
        out.push_back(Value(std::move(pair)));
    }
    return Value(std::move(out));
}
/** `json_stringify_optional` of a parsed document's value. */
[[nodiscard]] inline std::optional<std::string> json_stringify_native(const js::JsonValue& json,
                                                                      double indent = 0) {
    if (json.is_undefined() || json.is_callable())
        return std::nullopt;
    return js::json_stringify(json, static_cast<int>(std::clamp(std::trunc(indent), 0.0, 10.0)));
}
[[nodiscard]] inline bool json_loose_equals(const js::JsonValue& left, const js::JsonValue& right) {
    if ((left.is_null() || left.is_undefined()) && (right.is_null() || right.is_undefined()))
        return true;
    if (left.kind() == right.kind())
        return left.strict_equals(right);
    return loose_equals(detail::from_json(left), detail::from_json(right));
}

// ── console.log, as Node's util.inspect formats it ───────────────────

namespace detail {
struct Inspection {
    std::size_t indentation = 0;
    std::size_t current_depth = 0;
    std::vector<const void*> seen;
};

inline constexpr std::size_t inspect_depth = 2;
inline constexpr std::size_t break_length = 80;
inline constexpr std::size_t compact = 3;
inline constexpr std::size_t max_array_length = 100;

[[nodiscard]] inline std::size_t text_length(std::string_view text) {
    return js::string_unit_count(text);
}

[[nodiscard]] inline std::string hex_escape(char16_t unit, bool upper, std::size_t digits) {
    static constexpr char lower_digits[] = "0123456789abcdef";
    static constexpr char upper_digits[] = "0123456789ABCDEF";
    std::string text;
    for (std::size_t shift = digits; shift-- > 0;)
        text.push_back((upper ? upper_digits : lower_digits)[(unit >> (shift * 4)) & 0xFu]);
    return text;
}

/** Node's `strEscape`: a quoted string literal, control characters escaped. */
[[nodiscard]] inline std::string quote(const std::string& text) {
    char16_t quote_unit = u'\'';
    if (text.find('\'') != std::string::npos) {
        if (text.find('"') == std::string::npos)
            quote_unit = u'"';
        else if (text.find('`') == std::string::npos && text.find("${") == std::string::npos)
            quote_unit = u'`';
    }
    const auto units = js::string_code_units(text);
    std::u16string escaped;
    for (std::size_t index = 0; index < units.size(); ++index) {
        const char16_t unit = units[index];
        std::string replacement;
        if ((unit == u'\'' && quote_unit == u'\'') || unit == u'\\' || unit < 0x20u ||
            (unit > 0x7eu && unit < 0xa0u)) {
            switch (unit) {
            case u'\b':
                replacement = "\\b";
                break;
            case u'\t':
                replacement = "\\t";
                break;
            case u'\n':
                replacement = "\\n";
                break;
            case u'\f':
                replacement = "\\f";
                break;
            case u'\r':
                replacement = "\\r";
                break;
            case u'\'':
                replacement = "\\'";
                break;
            case u'\\':
                replacement = "\\\\";
                break;
            default:
                replacement = "\\x" + hex_escape(unit, true, 2);
                break;
            }
        } else if (unit >= 0xd800u && unit <= 0xdfffu) {
            if (unit <= 0xdbffu && index + 1 < units.size() && units[index + 1] >= 0xdc00u &&
                units[index + 1] <= 0xdfffu) {
                escaped.push_back(unit);
                escaped.push_back(units[++index]);
                continue;
            }
            replacement = "\\u" + hex_escape(unit, false, 4);
        } else {
            escaped.push_back(unit);
            continue;
        }
        for (const char part : replacement)
            escaped.push_back(static_cast<char16_t>(part));
    }
    const std::string mark = quote_unit == u'\'' ? "'" : quote_unit == u'"' ? "\"" : "`";
    return mark + js::string_from_code_units(escaped) + mark;
}

[[nodiscard]] inline bool identifier_key(std::string_view key) {
    if (key.empty() || (key[0] >= '0' && key[0] <= '9'))
        return false;
    return std::all_of(key.begin(), key.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
               c == '_';
    });
}

[[nodiscard]] inline std::string format_number(double value) {
    return value == 0.0 && std::signbit(value) ? "-0" : js::number_to_string(value);
}

[[nodiscard]] inline std::string format_string(const std::string& text, const Inspection& context) {
    const std::size_t length = text_length(text);
    if (length > 16 && length + context.indentation + 4 > break_length) {
        std::string joined;
        std::size_t begin = 0;
        while (begin < text.size()) {
            const auto newline = text.find('\n', begin);
            const auto end = newline == std::string::npos ? text.size() : newline + 1;
            if (!joined.empty())
                joined += " +\n" + std::string(context.indentation + 2, ' ');
            joined += quote(text.substr(begin, end - begin));
            begin = end;
        }
        return joined;
    }
    return quote(text);
}

/** Node's `groupArrayElements`, for the ASCII entries this runtime measures. */
[[nodiscard]] inline std::vector<std::string>
group_array_elements(const Inspection& context, std::vector<std::string> output, bool numbers) {
    std::size_t total_length = 0, max_length = 0;
    std::size_t output_length = output.size();
    if (max_array_length < output.size())
        --output_length;
    constexpr std::size_t separator_space = 2;
    std::vector<std::size_t> data_length(output_length);
    for (std::size_t index = 0; index < output_length; ++index) {
        if (std::any_of(output[index].begin(), output[index].end(),
                        [](char c) { return static_cast<unsigned char>(c) >= 0x7fu; }))
            throw Unsupported(
                "console.log groups array entries by display width, which this runtime measures "
                "for ASCII text only.");
        const std::size_t length = output[index].size();
        data_length[index] = length;
        total_length += length + separator_space;
        max_length = std::max(max_length, length);
    }
    const std::size_t actual_max = max_length + separator_space;
    if (actual_max * 3 + context.indentation < break_length &&
        (static_cast<double>(total_length) / static_cast<double>(actual_max) > 5.0 ||
         max_length <= 6)) {
        const double average_bias =
            std::sqrt(static_cast<double>(actual_max) -
                      static_cast<double>(total_length) / static_cast<double>(output.size()));
        const double biased_max =
            std::max(static_cast<double>(actual_max) - 3.0 - average_bias, 1.0);
        const double columns = std::min(
            {js::round_js(std::sqrt(2.5 * biased_max * static_cast<double>(output_length)) /
                          biased_max),
             std::floor(static_cast<double>(break_length - context.indentation) /
                        static_cast<double>(actual_max)),
             static_cast<double>(compact * 4), 15.0});
        if (columns <= 1.0)
            return output;
        const auto column_count = static_cast<std::size_t>(columns);
        std::vector<std::size_t> max_line_length;
        for (std::size_t column = 0; column < column_count; ++column) {
            std::size_t line_length = 0;
            for (std::size_t index = column; index < output_length; index += column_count)
                line_length = std::max(line_length, data_length[index]);
            max_line_length.push_back(line_length + separator_space);
        }
        std::vector<std::string> grouped;
        for (std::size_t row = 0; row < output_length; row += column_count) {
            const std::size_t last = std::min(row + column_count, output_length);
            std::string line;
            std::size_t index = row;
            for (; index + 1 < last; ++index) {
                const std::string cell = output[index] + ", ";
                const std::size_t width = max_line_length[index - row];
                const std::string padding(width > cell.size() ? width - cell.size() : 0, ' ');
                line += numbers ? padding + cell : cell + padding;
            }
            if (numbers) {
                const std::size_t width = max_line_length[index - row] - separator_space;
                line += std::string(width > output[index].size() ? width - output[index].size() : 0,
                                    ' ') +
                        output[index];
            } else {
                line += output[index];
            }
            grouped.push_back(std::move(line));
        }
        if (max_array_length < output.size())
            grouped.push_back(output.back());
        return grouped;
    }
    return output;
}

/** Node's `reduceToSingleString` with `compact: 3` and `breakLength: 80`. */
[[nodiscard]] inline std::string reduce_to_single_string(const Inspection& context,
                                                         std::vector<std::string> output,
                                                         const std::string& open, char close,
                                                         bool array, bool numbers,
                                                         std::size_t recurse_times) {
    const std::size_t entries = output.size();
    if (array && entries > 6)
        output = group_array_elements(context, std::move(output), numbers);
    if (context.current_depth - recurse_times < compact && entries == output.size()) {
        const std::size_t start = output.size() + context.indentation + text_length(open) + 10;
        std::size_t total = output.size() + start;
        bool below = total + output.size() <= break_length;
        for (std::size_t index = 0; below && index < output.size(); ++index) {
            total += text_length(output[index]);
            below = total <= break_length;
        }
        if (below) {
            std::string joined;
            for (std::size_t index = 0; index < output.size(); ++index)
                joined += (index == 0 ? "" : ", ") + output[index];
            if (joined.find('\n') == std::string::npos)
                return open + " " + joined + " " + close;
        }
    }
    const std::string indentation = "\n" + std::string(context.indentation, ' ');
    std::string result = open + indentation + "  ";
    for (std::size_t index = 0; index < output.size(); ++index)
        result += (index == 0 ? "" : "," + indentation + "  ") + output[index];
    return result + indentation + close;
}

[[nodiscard]] inline std::string format_value(Inspection& context, const Value& value,
                                              std::size_t recurse_times);

/**
 * A Map, a Set or a typed array as Node prints it (`Map(1) { 'a' => 1 }`,
 * `Float32Array(2) [ 1, 2 ]`); a weak collection's items are unknown.
 */
[[nodiscard]] inline std::string format_builtin(Inspection& context, const Object& object,
                                                std::size_t recurse_times);

/** A property value, two columns deeper (`formatProperty`). */
[[nodiscard]] inline std::string format_member(Inspection& context, const Value& value,
                                               std::size_t recurse_times) {
    context.indentation += 2;
    std::string text = format_value(context, value, recurse_times);
    context.indentation -= 2;
    return text;
}

[[nodiscard]] inline std::string format_value(Inspection& context, const Value& value,
                                              std::size_t recurse_times) {
    if (const auto* engine_object = value.get_if<EngineObject>()) {
        const auto made = engine_object->plain();
        if (!made)
            detail::dynamic_engine_object("printed form");
        if (std::find(context.seen.begin(), context.seen.end(), engine_object->address()) !=
            context.seen.end())
            throw Unsupported("console.log of a circular structure is not represented.");
        context.seen.push_back(engine_object->address());
        std::string text = format_value(context, *made, recurse_times);
        context.seen.pop_back();
        return text;
    }
    if (const auto* text = value.get_if<std::string>())
        return format_string(*text, context);
    if (const auto* number = value.get_if<double>())
        return format_number(*number);
    if (const auto* boolean = value.get_if<bool>())
        return *boolean ? "true" : "false";
    if (const auto* bigint = value.get_if<BigInt>())
        return bigint->to_string() + "n";
    if (const auto* symbol = value.get_if<js::Symbol>())
        return symbol->to_string();
    if (value.is<Undefined>())
        return "undefined";
    if (value.is<Null>())
        return "null";
    if (value.is<Function>())
        throw Unsupported(
            "console.log of a function prints its name, which this runtime does not keep.");
    if (is_error(value))
        throw Unsupported(
            "console.log of an Error prints its stack, which this runtime does not keep: " +
            to_string(value));
    const auto* values = value.get_if<Array<Value>>();
    const auto* object = value.get_if<ObjectRef>();
    if (object && (*object)->internal.index() != 0)
        return format_builtin(context, **object, recurse_times);
    const void* identity = values ? values->identity() : static_cast<const void*>(object->get());
    if (std::find(context.seen.begin(), context.seen.end(), identity) != context.seen.end())
        throw Unsupported("console.log of a circular structure is not represented.");
    const Class* cls = object ? (*object)->shape->owner() : nullptr;
    const std::string class_name = cls ? std::string(cls->name) : "";
    const std::string open = values                             ? "["
                             : class_name.empty()               ? "{"
                             : object && is_arguments(**object) ? "[Arguments] {"
                                                                : class_name + " {";
    const auto keys =
        object ? own_keys(**object) : std::vector<std::pair<std::string, std::uint32_t>>{};
    if (values ? values->empty() : keys.empty())
        return open + (values ? "]" : "}");
    if (recurse_times > inspect_depth)
        return values ? "[Array]"
                      : "[" + (class_name.empty() ? std::string("Object") : class_name) + "]";
    ++recurse_times;
    context.seen.push_back(identity);
    context.current_depth = recurse_times;
    std::vector<std::string> output;
    bool numbers = true;
    if (values) {
        const std::size_t shown = std::min(values->size(), max_array_length);
        for (std::size_t index = 0; index < shown; ++index) {
            const auto& element = (*values)[index];
            numbers = numbers && (element.is<double>() || element.is<BigInt>());
            if (element.is<Hole>()) {
                // A run of holes is one entry (Node's formatSpecialArray).
                std::size_t run = 1;
                while (index + run < values->size() && (*values)[index + run].is<Hole>())
                    ++run;
                output.push_back("<" + std::to_string(run) + " empty item" + (run > 1 ? "s" : "") +
                                 ">");
                index += run - 1;
                continue;
            }
            output.push_back(format_member(context, element, recurse_times));
        }
        if (values->size() > shown) {
            const std::size_t remaining = values->size() - shown;
            output.push_back("... " + std::to_string(remaining) + " more item" +
                             (remaining > 1 ? "s" : ""));
        }
    } else {
        for (const auto& [key, slot] : keys) {
            const auto& member = (*object)->slots[slot];
            std::string text;
            if ((*object)->shape->properties()[slot].accessor) {
                // An accessor prints its kind, not its value (Node's `getters: false`).
                const auto& halves = *member.get_if<Array<Value>>();
                const bool getter = halves[0].is<Function>(), setter = halves[1].is<Function>();
                text = getter && setter ? "[Getter/Setter]" : getter ? "[Getter]" : "[Setter]";
            } else {
                text = format_member(context, member, recurse_times);
            }
            output.push_back((identifier_key(key) ? key : quote(key)) + ": " + text);
        }
    }
    context.seen.pop_back();
    return reduce_to_single_string(context, std::move(output), open, values ? ']' : '}',
                                   values != nullptr, numbers, recurse_times);
}
} // namespace detail

namespace detail {
[[nodiscard]] inline std::string format_builtin(Inspection& context, const Object& object,
                                                std::size_t recurse_times) {
    const std::string name(object.shape->owner()->name);
    if (const auto* regexp = std::get_if<RegExpState>(&object.internal))
        return "/" + regexp->source + "/" + regexp->flags;
    if (const auto* date = std::get_if<DateState>(&object.internal)) {
        if (!own_keys(object).empty())
            throw Unsupported("console.log of a Date with own properties is not represented.");
        return std::isfinite(*date->date) ? js::date_iso_string(date->date) : "Invalid Date";
    }
    const auto* collection = std::get_if<Collection>(&object.internal);
    const auto* numbers = detail::typed_numbers_of(object.internal);
    if (!collection && !numbers)
        throw Unsupported("console.log of a " + name + " is not represented.");
    if (collection && collection->weak())
        return name + " { <items unknown> }";
    if (!own_keys(object).empty())
        throw Unsupported("console.log of a " + name + " with own properties is not represented.");
    const std::size_t size = collection ? collection->index.size() : typed_length(*numbers);
    const std::string open = name + "(" + std::to_string(size) + ") " + (numbers ? "[" : "{");
    if (size == 0)
        return open + (numbers ? "]" : "}");
    if (recurse_times > inspect_depth)
        return "[" + name + "]";
    ++recurse_times;
    context.seen.push_back(&object);
    context.current_depth = recurse_times;
    std::vector<std::string> output;
    if (numbers) {
        const std::size_t shown = std::min(size, max_array_length);
        for (std::size_t index = 0; index < shown; ++index)
            output.push_back(format_number(
                *typed_element(*numbers, static_cast<double>(index)).get_if<double>()));
        if (size > shown)
            output.push_back("... " + std::to_string(size - shown) + " more item" +
                             (size - shown > 1 ? "s" : ""));
    } else {
        context.indentation += 2;
        for (const auto& [key, value] : collection->entries) {
            if (key.is<Hole>())
                continue;
            output.push_back(collection->keyed()
                                 ? format_value(context, key, recurse_times) + " => " +
                                       format_value(context, value, recurse_times)
                                 : format_value(context, key, recurse_times));
        }
        context.indentation -= 2;
    }
    context.seen.pop_back();
    return reduce_to_single_string(context, std::move(output), open, numbers ? ']' : '}',
                                   numbers != nullptr, true, recurse_times);
}
} // namespace detail

/** `util.inspect(value)` with Node's defaults. */
[[nodiscard]] inline std::string inspect(const Value& value) {
    detail::Inspection context;
    return detail::format_value(context, value, 0);
}

// Test-only: a translation unit defining it as 1 observes console calls.
#ifndef BBL_IR_OBSERVE_CONSOLE
#define BBL_IR_OBSERVE_CONSOLE 0
#endif

/**
 * A console method's call (`console.log(...values)`, `console.error`, ...):
 * its arguments were evaluated, and nothing is written, as the browser
 * erasure decides (docs/features.md). Only the IR test fixtures define
 * `BBL_IR_OBSERVE_CONSOLE` as 1, and the compiler never emits it: their
 * programs then print each call's line on stdout (strings as they are,
 * every other value inspected), which a test compares with Node's.
 */
inline void console_erased([[maybe_unused]] const Array<Value>& values) {
#if BBL_IR_OBSERVE_CONSOLE
#if defined(_WIN32)
    // Standalone engine entries bypass run(). Write Node's LF in either entry path.
    [[maybe_unused]] static const int previous_mode = _setmode(_fileno(stdout), _O_BINARY);
#endif
    std::string line;
    bool first = true;
    for (const auto& value : values) {
        const auto* text = value.get_if<std::string>();
        if (first && text && values.size() > 1)
            for (std::size_t index = 0; index + 1 < text->size(); ++index)
                if ((*text)[index] == '%' &&
                    std::string_view("sjdOoifc%").find((*text)[index + 1]) !=
                        std::string_view::npos)
                    throw Unsupported("console format specifiers are not represented.");
        if (!first)
            line += ' ';
        first = false;
        line += text ? *text : inspect(value);
    }
    line += '\n';
    std::fwrite(line.data(), 1, line.size(), stdout);
#endif
}

// ── exceptions ────────────────────────────────────────────────────────

/** A thrown JavaScript value; its `what()` is the uncaught report's text. */
class Thrown final : public std::exception {
public:
    explicit Thrown(Value thrown) : value(std::move(thrown)), text(describe(value)) {}
    const char* what() const noexcept override { return text.c_str(); }
    Value value;
    std::string text;

private:
    static std::string describe(const Value& value) {
        if (value.is<std::string>() || is_error(value))
            return to_string(value);
        try {
            return inspect(value);
        } catch (const Unsupported&) {
            return "a " + type_name(value);
        }
    }
};

/** `throw value`. */
[[noreturn]] inline void throw_value(Value value) { throw Thrown(std::move(value)); }

/** `object`, whose member the source reads; where it is absent, a TypeError saying `message`. */
template <typename T> [[nodiscard]] T present_object(T&& object, const char* message) {
    if (!object) [[unlikely]]
        throw_value(make_error("TypeError", message));
    return std::forward<T>(object);
}

/**
 * The value a source `catch` binds: a thrown value as it was thrown, a native
 * error (a TypeError of a null read) as an Error object. A control transfer,
 * an unsupported operation and a broken invariant are no JavaScript exception
 * and propagate.
 */
[[nodiscard]] inline Value caught(const std::exception_ptr& error) {
    try {
        std::rethrow_exception(error);
    } catch (const Thrown& thrown) {
        return thrown.value;
    } catch (const js::AbruptCompletion&) {
        throw;
    } catch (const std::logic_error&) {
        throw;
    } catch (const js::ThrownString& thrown) {
        return Value(thrown.value);
    } catch (const js::NamedError& native) {
        return native.dom_exception ? make_dom_exception(native.what(), native.name)
                                    : make_error(native.name, native.what());
    } catch (const std::exception& native) {
        return make_error("Error", native.what());
    }
}

/** A native error that may be absent (`js::Nullable<js::Error>`, a library record's `Error | null`): null, or the error as a `catch` binds it. */
[[nodiscard]] inline Value nullable_error(const js::Nullable<js::Error>& error) {
    return error.has_value() ? caught(*error) : Value(Null{});
}

// ── promises, async functions, timers ─────────────────────────────────

namespace detail {
/** `new` of the Promise class read as a value. */
[[nodiscard]] inline Value promise_construction(Args arguments);
} // namespace detail

namespace detail {
// The methods a promise answers as properties (`typeof promise.then`).
[[nodiscard]] inline Value promise_then_method(const Value& self, Args arguments);
[[nodiscard]] inline Value promise_catch_method(const Value& self, Args arguments);
[[nodiscard]] inline Value promise_finally_method(const Value& self, Args arguments);
} // namespace detail

inline const Class promise_class{"Promise",
                                 nullptr,
                                 {{"then", &detail::promise_then_method},
                                  {"catch", &detail::promise_catch_method},
                                  {"finally", &detail::promise_finally_method}},
                                 {},
                                 &detail::promise_construction,
                                 {}};

/** A promise as a value: an object holding it, one identity per promise. */
[[nodiscard]] inline Value promise_object(js::Promise<Value> promise) {
    return detail::make_builtin(promise_class, std::move(promise));
}

/**
 * A native promise of nothing (a realm engine's start), or one whose result
 * the program never reads (one it awaits as a statement), as a promise
 * value: fulfilled with undefined, or rejected with its error.
 */
template <typename T> [[nodiscard]] Value promise_void(const js::Promise<T>& source) {
    js::Promise<Value> promise;
    source.observe([promise](const T&) { promise.resolve(Value()); },
                   [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}

/**
 * A native promise of a result as a promise value: fulfilled with
 * `convert` of the result, or rejected with its error.
 */
template <typename T, typename Convert>
[[nodiscard]] Value promise_value(const js::Promise<T>& source, Convert convert) {
    js::Promise<Value> promise;
    source.observe([promise, convert](const T& result) { promise.resolve(convert(result)); },
                   [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}

/**
 * A native promise of an engine object (an object URL's texture load, an
 * audio engine, a compute storage texture) as a promise value of the
 * object boxed; of a number, a string or a boolean (a Blob's text), as one
 * of that value.
 */
template <typename T> [[nodiscard]] Value promise_boxed(const js::Promise<T>& source) {
    return promise_value(source, [](const T& result) {
        if constexpr (HeldUnboxed<T>)
            return Value(result);
        else
            return box_engine(result);
    });
}

namespace detail {
/** A rejection's reason as the exception a promise holds. */
[[nodiscard]] inline std::exception_ptr rejection(const Value& reason) {
    return std::make_exception_ptr(Thrown(reason));
}

/** A thenable that is no promise is refused: its `then` would be called. */
inline void refuse_thenable(const Value& value) {
    if (!value.is<ObjectRef>())
        return;
    PropertyCache cache;
    if (get(value, "then", cache).is<Function>())
        throw Unsupported("A thenable that is no Promise is not adopted.");
}

/** Resolves `promise` with `value`: a promise is adopted, another value fulfills it. */
inline void resolve_with(const js::Promise<Value>& promise, const Value& value) {
    if (const auto* inner = internal_of<js::Promise<Value>>(value)) {
        promise.resolve(*inner);
        return;
    }
    refuse_thenable(value);
    promise.resolve(value);
}

/** A native handler's call: its result resolves `next`, what it throws rejects it. */
template <typename Handler, typename Arg>
inline void run_native_reaction(const js::Promise<Value>& next, Handler&& handler,
                                const Arg& argument) {
    try {
        resolve_with(next, handler(argument));
    } catch (const std::logic_error&) {
        throw;
    } catch (const js::AbruptCompletion&) {
        throw;
    } catch (...) {
        next.reject(std::current_exception());
    }
}

/** A handler's call: its result resolves `next`, what it throws rejects it. */
inline void run_reaction(const js::Promise<Value>& next, const Value& handler,
                         const Value& argument) {
    run_native_reaction(
        next, [&](const Value& value) { return call(handler, Value(), Args{value}); }, argument);
}

/** The promise a value is or settles as (`Promise.resolve`'s). */
[[nodiscard]] inline js::Promise<Value> promise_of(const Value& value) {
    if (const auto* promise = internal_of<js::Promise<Value>>(value))
        return *promise;
    refuse_thenable(value);
    return js::Promise<Value>::resolved(value);
}
} // namespace detail

/** `Promise.resolve(value)`: a promise is itself. */
[[nodiscard]] inline Value promise_resolve(const Value& value = Value()) {
    if (detail::internal_of<js::Promise<Value>>(value))
        return value;
    return promise_object(detail::promise_of(value));
}

/** `Promise.reject(reason)`. */
[[nodiscard]] inline Value promise_reject(const Value& reason = Value()) {
    return promise_object(js::Promise<Value>::rejected(detail::rejection(reason)));
}

/** What `await value` waits for: the promise `value` is, or its turn. */
[[nodiscard]] inline js::Awaited<Value> awaited(const Value& value) {
    if (const auto* promise = detail::internal_of<js::Promise<Value>>(value))
        return js::Awaited<Value>(*promise);
    detail::refuse_thenable(value);
    return js::Awaited<Value>(value);
}

/** What an async function's `return value` settles its promise with: a promise is adopted. */
[[nodiscard]] inline js::AsyncReturn<Value> settlement(const Value& value) {
    if (const auto* promise = detail::internal_of<js::Promise<Value>>(value))
        return js::AsyncReturn<Value>(*promise);
    detail::refuse_thenable(value);
    return js::AsyncReturn<Value>(value);
}

namespace detail {
/** The promise of a request to an async generator: its result object, made as it is settled. */
[[nodiscard]] inline Value async_generator_step(const Value& self, const char* method,
                                                js::AsyncResumption<Value> resumption) {
    const auto& generator = receiver_of<AsyncGeneratorState>(self, method).iterator;
    js::Promise<Value> promise;
    generator.request(
        std::move(resumption),
        js::make_closure(std::tuple{promise},
                         [](auto& environment, const js::Iterator<Value>::Result& step,
                            const std::exception_ptr& error) {
                             if (error)
                                 std::get<0>(environment).reject(error);
                             else
                                 std::get<0>(environment).resolve(step_result(step));
                         }));
    return promise_object(std::move(promise));
}
inline Value async_generator_next(const Value& self, Args) {
    return async_generator_step(self, "AsyncGenerator.prototype.next", {});
}
inline Value async_generator_return(const Value& self, Args arguments) {
    return async_generator_step(
        self, "AsyncGenerator.prototype.return",
        js::AsyncResumption<Value>(std::in_place_index<1>, promise_of(argument(arguments, 0))));
}
inline Value async_generator_throw(const Value& self, Args arguments) {
    return async_generator_step(
        self, "AsyncGenerator.prototype.throw",
        js::AsyncResumption<Value>(std::in_place_index<2>, rejection(argument(arguments, 0))));
}
inline Value async_generator_self(const Value& self, Args) { return self; }
} // namespace detail

inline const Class async_generator_class{"AsyncGenerator",
                                         nullptr,
                                         {{"next", &detail::async_generator_next},
                                          {"return", &detail::async_generator_return},
                                          {"throw", &detail::async_generator_throw},
                                          {"@@asyncIterator", &detail::async_generator_self}},
                                         {},
                                         nullptr,
                                         {}};

/** `generator.next(value)` of an async generator, whose value is unread. */
inline Value async_generator_next(const Value& generator, const Value&) {
    return detail::async_generator_next(generator, {});
}
/** `generator.return(value)` of an async generator. */
inline Value async_generator_return(const Value& generator, const Value& value) {
    return detail::async_generator_return(generator, Args{value});
}
/** `generator.throw(error)` of an async generator. */
inline Value async_generator_throw(const Value& generator, const Value& error) {
    return detail::async_generator_throw(generator, Args{error});
}

/** An async generator function's call: the object of its coroutine's async iterator. */
[[nodiscard]] inline Value make_async_generator(js::AsyncIterator<Value> iterator) {
    return detail::make_builtin(async_generator_class, AsyncGeneratorState{std::move(iterator)});
}

/**
 * `for await (const x of iterable)`: async generator (or sync fallback). The
 * emitter awaits the `close()` of one left while `open()`, which no
 * destructor can.
 */
class AsyncIteration {
public:
    using Result = js::Iterator<Value>::Result;
    AsyncIteration(const AsyncIteration&) = delete;
    AsyncIteration& operator=(const AsyncIteration&) = delete;
    explicit AsyncIteration(const Value& iterable) {
        if (const auto* gen = detail::internal_of<AsyncGeneratorState>(iterable)) {
            source_.template emplace<Generator>(gen->iterator);
        } else {
            source_ = js::make_gc_shared<Synchronous>(iterable);
        }
    }
    /** Whether `step` gives a value; until the next one the iterator is open. */
    [[nodiscard]] bool takes(const Result& step) { return open_ = !step.done; }
    /** Whether leaving the loop closes the iterator: its last step gave a value. */
    [[nodiscard]] bool open() const { return open_; }
    /** AsyncIteratorClose, but for the completion it leaves by. */
    [[nodiscard]] js::Promise<Result> close() {
        open_ = false;
        if (auto* generator = std::get_if<Generator>(&source_))
            return generator->return_();
        return closed(js::Resumption<Value>(std::in_place_index<1>));
    }
    [[nodiscard]] js::Promise<Result> next() {
        open_ = false;
        if (auto* generator = std::get_if<Generator>(&source_))
            return generator->next();
        return continued([](Iteration& iteration) {
            auto value = iteration.next();
            return value ? Result{false, js::Nullable<Value>(std::move(*value))} : Result{true, {}};
        });
    }
    /** A `yield*`'s delegate goes on as its generator was resumed. */
    [[nodiscard]] js::Promise<Result> resumed(const js::Resumption<Value>& resumption) {
        if (resumption.index() == 0)
            return next();
        open_ = false;
        const auto* thrown = std::get_if<2>(&resumption);
        if (auto* generator = std::get_if<Generator>(&source_)) {
            if (thrown)
                return generator->resumed(
                    js::AsyncResumption<Value>(std::in_place_index<2>, *thrown));
            return generator->return_(detail::promise_of(std::get<1>(resumption)));
        }
        return closed(resumption);
    }

private:
    /** A synchronous iterable's iteration, closed by its steps alone, never by its release. */
    struct Synchronous {
        Iteration iteration;
        explicit Synchronous(const Value& iterable) : iteration(iterable) {}
        ~Synchronous() noexcept { iteration.abandon(); }
        void gc_trace(const js::TraceVisitor& visitor) const { visitor(iteration); }
    };
    /** A synchronous iterator's `return` or `throw`; one without a `return` ends at once. */
    [[nodiscard]] js::Promise<Result> closed(const js::Resumption<Value>& resumption) {
        std::optional<Result> step;
        try {
            step = std::get<Source>(source_)->iteration.resumed(resumption);
        } catch (...) {
            return failed();
        }
        if (!step)
            return js::Promise<Result>::resolved(
                Result{true, js::Nullable<Value>(std::get<1>(resumption))});
        return continued([&](Iteration&) { return std::move(*step); });
    }
    /** What a synchronous iterator threw rejects its step's promise. */
    [[nodiscard]] static js::Promise<Result> failed() {
        try {
            throw;
        } catch (const std::logic_error&) {
            throw;
        } catch (const js::AbruptCompletion&) {
            throw;
        } catch (const pal::WorkerTerminated&) {
            throw;
        } catch (...) {
            return js::Promise<Result>::rejected(std::current_exception());
        }
    }
    /**
     * The step `take` takes of a synchronous iterator: its value is awaited, also a done one's.
     * One that rejects closes the iterator first.
     */
    template <typename Take> [[nodiscard]] js::Promise<Result> continued(Take&& take) {
        const auto& source = std::get<Source>(source_);
        std::optional<js::Promise<Value>> value;
        bool done = false;
        try {
            const Result step = take(source->iteration);
            done = step.done;
            value = detail::promise_of(step.value ? *step.value : Value());
        } catch (...) {
            return failed();
        }
        js::Promise<Result> result;
        value->observe(js::make_closure(std::tuple{result, done},
                                        [](auto& environment, const Value& settled) {
                                            const auto& [promise, ended] = environment;
                                            promise.resolve(
                                                Result{ended, js::Nullable<Value>(settled)});
                                        }),
                       js::make_closure(std::tuple{result, source},
                                        [](auto& environment, std::exception_ptr error) {
                                            auto& [promise, held] = environment;
                                            held->iteration.leave(error);
                                            promise.reject(error);
                                        }));
        return result;
    }
    using Generator = js::AsyncIterator<Value>;
    using Source = std::shared_ptr<Synchronous>;
    std::variant<std::monostate, Generator, Source> source_;
    bool open_ = false;
};

/** `promise.then(fulfilled, rejected)` accepting native closures or Value/nullptr handlers. */
template <typename OnFulfilled, typename OnRejected = std::nullptr_t>
[[nodiscard]] inline Value native_promise_then(const Value& self, OnFulfilled&& fulfilled,
                                               OnRejected&& rejected = nullptr) {
    const auto& promise = detail::receiver_of<js::Promise<Value>>(self, "Promise.prototype.then");
    js::Promise<Value> next;
    promise.observe(
        js::make_closure(std::tuple{next, std::forward<OnFulfilled>(fulfilled)},
                         [](auto& environment, const Value& value) {
                             auto& [result, handler] = environment;
                             using H = std::decay_t<decltype(handler)>;
                             if constexpr (std::is_same_v<H, std::nullptr_t>) {
                                 result.resolve(value);
                             } else if constexpr (std::is_same_v<H, Value>) {
                                 if (handler.template is<Function>())
                                     detail::run_reaction(result, handler, value);
                                 else
                                     result.resolve(value);
                             } else {
                                 detail::run_native_reaction(result, handler, value);
                             }
                         }),
        js::make_closure(std::tuple{next, std::forward<OnRejected>(rejected)},
                         [](auto& environment, std::exception_ptr error) {
                             auto& [result, handler] = environment;
                             using H = std::decay_t<decltype(handler)>;
                             if constexpr (std::is_same_v<H, std::nullptr_t>) {
                                 result.reject(error);
                             } else if constexpr (std::is_same_v<H, Value>) {
                                 if (handler.template is<Function>())
                                     detail::run_reaction(result, handler, caught(error));
                                 else
                                     result.reject(error);
                             } else {
                                 detail::run_native_reaction(result, handler, caught(error));
                             }
                         }));
    return promise_object(std::move(next));
}

/** `promise.then(fulfilled, rejected)`: a handler that is no function passes the settlement on. */
[[nodiscard]] inline Value promise_then(const Value& self, const Value& fulfilled = Value(),
                                        const Value& rejected = Value()) {
    return native_promise_then(self, fulfilled, rejected);
}

/** `promise.catch(rejected)`. */
[[nodiscard]] inline Value promise_catch(const Value& self, const Value& rejected = Value()) {
    return promise_then(self, Value(), rejected);
}

namespace detail {
/** A `finally` callback's `result`, awaited, then the fulfilment `value` it passes on. */
[[nodiscard]] inline Value fulfilled_after(const Value& result, const Value& value) {
    return promise_then(
        promise_resolve(result),
        native_function(std::tuple{value}, [](auto& saved, Args) { return std::get<0>(saved); }));
}

/** A `finally` callback's `result`, awaited, then the rejection `reason` it passes on. */
[[nodiscard]] inline Value rejected_after(const Value& result, const Value& reason) {
    return promise_then(promise_resolve(result),
                        native_function(std::tuple{reason}, [](auto& saved, Args) -> Value {
                            throw_value(std::get<0>(saved));
                        }));
}

/** The resolving functions of `promise`: `resolve` and `reject`, in that order. */
[[nodiscard]] inline std::pair<Value, Value>
resolving_functions(const js::Promise<Value>& promise) {
    return {native_function(std::tuple{promise},
                            [](auto& environment, Args arguments) {
                                resolve_with(std::get<0>(environment), argument(arguments, 0));
                                return Value();
                            }),
            native_function(std::tuple{promise}, [](auto& environment, Args arguments) {
                std::get<0>(environment).reject(rejection(argument(arguments, 0)));
                return Value();
            })};
}
} // namespace detail

/**
 * `promise.finally(callback)`: the callback runs on either settlement, and
 * the promise it returns settles as this one did once the callback's
 * result (awaited) settles.
 */
[[nodiscard]] inline Value promise_finally(const Value& self, const Value& callback = Value()) {
    if (!callback.is<Function>())
        return promise_then(self, callback, callback);
    struct Fulfilled {
        Value operator()(std::tuple<Value>& environment, Args arguments) const {
            return detail::fulfilled_after(call(std::get<0>(environment), Value(), {}),
                                           argument(arguments, 0));
        }
    };
    struct Rejected {
        Value operator()(std::tuple<Value>& environment, Args arguments) const {
            return detail::rejected_after(call(std::get<0>(environment), Value(), {}),
                                          argument(arguments, 0));
        }
    };
    return promise_then(self, detail::native_function(std::tuple{callback}, Fulfilled{}),
                        detail::native_function(std::tuple{callback}, Rejected{}));
}

/** A promise the program settles (`fulfill_promise`, `refuse_promise`), once. */
[[nodiscard]] inline Value pending_promise() { return promise_object(js::Promise<Value>()); }

inline void fulfill_promise(const Value& promise, const Value& value) {
    detail::resolve_with(detail::receiver_of<js::Promise<Value>>(promise, "resolve"), value);
}

inline void refuse_promise(const Value& promise, const Value& reason) {
    detail::receiver_of<js::Promise<Value>>(promise, "reject").reject(detail::rejection(reason));
}

/** `promise.catch(rejected)` accepting a native closure handler. */
template <typename OnRejected>
[[nodiscard]] inline Value native_promise_catch(const Value& self, OnRejected&& rejected) {
    return native_promise_then(self, nullptr, std::forward<OnRejected>(rejected));
}

/** `promise.finally(callback)` accepting a native closure callback. */
template <typename OnFinally>
[[nodiscard]] inline Value native_promise_finally(const Value& self, OnFinally&& callback) {
    auto cb = std::forward<OnFinally>(callback);
    auto on_fulfilled =
        js::make_closure(std::tuple{cb}, [](auto& env, const Value& value) -> Value {
            return detail::fulfilled_after(std::get<0>(env)(), value);
        });
    auto on_rejected =
        js::make_closure(std::tuple{std::move(cb)}, [](auto& env, const Value& reason) -> Value {
            return detail::rejected_after(std::get<0>(env)(), reason);
        });
    return native_promise_then(self, std::move(on_fulfilled), std::move(on_rejected));
}

namespace detail {
template <typename T, typename Box>
[[nodiscard]] inline Value box_promise_value(const Box& box, [[maybe_unused]] const T& value) {
    if constexpr (std::is_same_v<std::decay_t<Box>, std::nullptr_t>)
        return Value();
    else
        return box(value);
}
} // namespace detail

/** `promise.then(fulfilled, rejected)` on a native `bbl::js::Promise<T>` without boxing `T`. */
template <typename T, typename OnFulfilled, typename OnRejected = std::nullptr_t,
          typename Box = std::nullptr_t>
[[nodiscard]] inline Value
native_typed_promise_then(const js::Promise<T>& promise, OnFulfilled&& fulfilled,
                          OnRejected&& rejected = nullptr, Box&& box = nullptr) {
    js::Promise<Value> next;
    promise.observe(
        js::make_closure(
            std::tuple{next, std::forward<OnFulfilled>(fulfilled), std::forward<Box>(box)},
            [](auto& environment, [[maybe_unused]] const T& value) {
                auto& result = std::get<0>(environment);
                auto& handler = std::get<1>(environment);
                using H = std::decay_t<decltype(handler)>;
                if constexpr (std::is_same_v<H, std::nullptr_t>) {
                    result.resolve(detail::box_promise_value(std::get<2>(environment), value));
                } else if constexpr (std::is_same_v<H, Value>) {
                    const Value boxed = detail::box_promise_value(std::get<2>(environment), value);
                    if (handler.template is<Function>())
                        detail::run_reaction(result, handler, boxed);
                    else
                        result.resolve(boxed);
                } else {
                    detail::run_native_reaction(result, handler, value);
                }
            }),
        js::make_closure(std::tuple{next, std::forward<OnRejected>(rejected)},
                         [](auto& environment, std::exception_ptr error) {
                             auto& result = std::get<0>(environment);
                             auto& handler = std::get<1>(environment);
                             using H = std::decay_t<decltype(handler)>;
                             if constexpr (std::is_same_v<H, std::nullptr_t>) {
                                 result.reject(error);
                             } else if constexpr (std::is_same_v<H, Value>) {
                                 if (handler.template is<Function>())
                                     detail::run_reaction(result, handler, caught(error));
                                 else
                                     result.reject(error);
                             } else {
                                 detail::run_native_reaction(result, handler, caught(error));
                             }
                         }));
    return promise_object(std::move(next));
}

/** `promise.catch(rejected)` on a native `bbl::js::Promise<T>`. */
template <typename T, typename OnRejected, typename Box = std::nullptr_t>
[[nodiscard]] inline Value native_typed_promise_catch(const js::Promise<T>& promise,
                                                      OnRejected&& rejected, Box&& box = nullptr) {
    return native_typed_promise_then(promise, nullptr, std::forward<OnRejected>(rejected),
                                     std::forward<Box>(box));
}

/** `promise.finally(callback)` on a native `bbl::js::Promise<T>`. */
template <typename T, typename OnFinally, typename Box = std::nullptr_t>
[[nodiscard]] inline Value native_typed_promise_finally(const js::Promise<T>& promise,
                                                        OnFinally&& callback, Box&& box = nullptr) {
    auto cb = std::forward<OnFinally>(callback);
    using Callback = std::decay_t<decltype(cb)>;
    if constexpr (std::is_same_v<Callback, Value>) {
        if (!cb.template is<Function>())
            return native_typed_promise_then(promise, cb, cb, std::forward<Box>(box));
        auto on_fulfilled = js::make_closure(
            std::tuple{cb, std::forward<Box>(box)},
            [](auto& env, [[maybe_unused]] const T& value) -> Value {
                return detail::fulfilled_after(call(std::get<0>(env), Value(), {}),
                                               detail::box_promise_value(std::get<1>(env), value));
            });
        auto on_rejected = js::make_closure(
            std::tuple{std::move(cb)}, [](auto& env, const Value& reason) -> Value {
                return detail::rejected_after(call(std::get<0>(env), Value(), {}), reason);
            });
        return native_typed_promise_then(promise, std::move(on_fulfilled), std::move(on_rejected));
    } else {
        auto on_fulfilled = js::make_closure(
            std::tuple{cb, std::forward<Box>(box)},
            [](auto& env, [[maybe_unused]] const T& value) -> Value {
                return detail::fulfilled_after(std::get<0>(env)(),
                                               detail::box_promise_value(std::get<1>(env), value));
            });
        auto on_rejected = js::make_closure(
            std::tuple{std::move(cb)}, [](auto& env, const Value& reason) -> Value {
                return detail::rejected_after(std::get<0>(env)(), reason);
            });
        return native_typed_promise_then(promise, std::move(on_fulfilled), std::move(on_rejected));
    }
}

/**
 * `new Promise(executor)`: the executor runs now with the resolving
 * functions, which settle the promise once; an executor that throws
 * rejects it.
 */
[[nodiscard]] inline Value construct_promise(const Value& executor) {
    if (!executor.is<Function>())
        throw js::NamedError("TypeError",
                             "Promise resolver " + inspect(executor) + " is not a function");
    js::Promise<Value> promise;
    const auto [resolve, reject] = detail::resolving_functions(promise);
    try {
        static_cast<void>(call(executor, Value(), Args{resolve, reject}));
    } catch (const std::logic_error&) {
        throw;
    } catch (const js::AbruptCompletion&) {
        throw;
    } catch (...) {
        promise.reject(std::current_exception());
    }
    return promise_object(std::move(promise));
}

namespace detail {
/**
 * `Promise.all` and its kin: each value of the iterable as a promise, with
 * `settled(index, value, rejected)` for each settlement; `done(values)`
 * settles the result once every one has (the count starts at one, for the
 * iteration itself). An iteration that throws rejects the result.
 */
template <typename Each>
[[nodiscard]] Value combine_promises(const Value& iterable, js::Promise<Value> result) {
    Array<Value> values;
    auto remaining = std::make_shared<std::size_t>(1);
    try {
        Iteration iteration(iterable);
        std::size_t index = 0;
        while (auto next = iteration.next()) {
            values.push_back(Value());
            ++*remaining;
            promise_of(*next).observe(
                js::make_closure(std::tuple{result, values, remaining, index},
                                 [](auto& environment, const Value& value) {
                                     auto& [promise, settled, count, at] = environment;
                                     Each::fulfilled(promise, settled, at, value);
                                     if (--*count == 0)
                                         Each::done(promise, settled);
                                 }),
                js::make_closure(std::tuple{result, values, remaining, index},
                                 [](auto& environment, std::exception_ptr error) {
                                     auto& [promise, settled, count, at] = environment;
                                     if (Each::rejected(promise, settled, at, error) &&
                                         --*count == 0)
                                         Each::done(promise, settled);
                                 }));
            ++index;
        }
    } catch (const std::logic_error&) {
        throw;
    } catch (...) {
        result.reject(std::current_exception());
        return promise_object(result);
    }
    if (--*remaining == 0)
        Each::done(result, values);
    return promise_object(result);
}

struct AllSettlements {
    static void fulfilled(const js::Promise<Value>&, Array<Value>& values, std::size_t index,
                          const Value& value) {
        values[index] = value;
    }
    /** A rejection rejects the result; it is no settlement to count. */
    static bool rejected(const js::Promise<Value>& result, Array<Value>&, std::size_t,
                         std::exception_ptr error) {
        result.reject(error);
        return false;
    }
    static void done(const js::Promise<Value>& result, const Array<Value>& values) {
        result.resolve(Value(values));
    }
};

struct SettledSettlements {
    static void fulfilled(const js::Promise<Value>&, Array<Value>& values, std::size_t index,
                          const Value& value) {
        static const Shape& shape = Shape::literal({"status", "value"});
        values[index] = make_object(shape, {Value(std::string("fulfilled")), value});
    }
    static bool rejected(const js::Promise<Value>&, Array<Value>& values, std::size_t index,
                         std::exception_ptr error) {
        static const Shape& shape = Shape::literal({"status", "reason"});
        values[index] = make_object(shape, {Value(std::string("rejected")), caught(error)});
        return true;
    }
    static void done(const js::Promise<Value>& result, const Array<Value>& values) {
        result.resolve(Value(values));
    }
};

struct RaceSettlements {
    static void fulfilled(const js::Promise<Value>& result, Array<Value>&, std::size_t,
                          const Value& value) {
        result.resolve(value);
    }
    static bool rejected(const js::Promise<Value>& result, Array<Value>&, std::size_t,
                         std::exception_ptr error) {
        result.reject(error);
        return false;
    }
    /** A race settles with its first settlement; an empty one never does. */
    static void done(const js::Promise<Value>&, Args) {}
};
} // namespace detail

/** `Promise.all(values)`: their values, once every one fulfills; the first rejection. */
[[nodiscard]] inline Value promise_all(const Value& iterable) {
    return detail::combine_promises<detail::AllSettlements>(iterable, js::Promise<Value>());
}

/** `Promise.allSettled(values)`: each one's `{ status, value }` or `{ status, reason }`. */
[[nodiscard]] inline Value promise_all_settled(const Value& iterable) {
    return detail::combine_promises<detail::SettledSettlements>(iterable, js::Promise<Value>());
}

/** `Promise.race(values)`: the first settlement. */
[[nodiscard]] inline Value promise_race(const Value& iterable) {
    return detail::combine_promises<detail::RaceSettlements>(iterable, js::Promise<Value>());
}

/** `setTimeout(callback, delay, ...arguments)` (`setInterval` when `repeat`): the timer's id. */
inline double set_timer(const Value& callback, const Value& delay,
                        std::initializer_list<Value> extra, bool repeat) {
    if (!callback.is<Function>())
        throw Unsupported("A timer whose callback is no function is not represented.");
    const double milliseconds = delay.is<Undefined>() ? 0.0 : to_number(delay);
    return static_cast<double>(pal::EventLoop::current().set_timeout(
        [callback, arguments = Array<Value>(extra)] {
            static_cast<void>(call(callback, Value(), arguments));
        },
        std::isfinite(milliseconds) && milliseconds > 0.0 ? milliseconds : 0.0, repeat));
}

/** `setTimeout(callback, delay)` (`setInterval` when `repeat`) for a native closure callback. */
inline double set_timer_callback(js::Callback<void()> callback, const Value& delay, bool repeat) {
    const double milliseconds = delay.is<Undefined>() ? 0.0 : to_number(delay);
    return static_cast<double>(pal::EventLoop::current().set_timeout(
        [callback = std::move(callback)] { callback(); },
        std::isfinite(milliseconds) && milliseconds > 0.0 ? milliseconds : 0.0, repeat));
}

/** `clearTimeout(id)` and `clearInterval(id)`: an id that names no timer does nothing. */
inline void clear_timer(const Value& id = Value()) {
    const auto* number = id.get_if<double>();
    if (number && *number >= 1.0 && std::trunc(*number) == *number)
        pal::EventLoop::current().clear_timer(static_cast<pal::EventLoop::TimerId>(*number));
}

/**
 * `requestAnimationFrame(callback)` in a realm without an engine (or once
 * its engine stopped): the callback runs at the owner window's next
 * repaint, to which the request subscribes the realm
 * (`WorkerRealm::request_animation_frame`), with its timestamp; the
 * request's id. A template on the realm, which only a build with workers
 * defines (`pal_worker.hpp`), instantiated where a realm program calls it.
 */
template <typename Realm = pal::WorkerRealm> double request_animation_frame(const Value& callback) {
    if (!callback.is<Function>())
        throw js::NamedError("TypeError", "The \"callback\" argument must be of type function.");
    return static_cast<double>(
        Realm::current().request_animation_frame([callback](double timestamp) {
            static_cast<void>(call(callback, Value(), Args{Value(timestamp)}));
        }));
}

/** `requestAnimationFrame(callback)` in a non-engine realm for a native closure callback. */
template <typename Realm = pal::WorkerRealm>
double request_animation_frame_callback(js::Callback<void(double)> callback) {
    return static_cast<double>(Realm::current().request_animation_frame(
        [callback = std::move(callback)](double timestamp) { callback(timestamp); }));
}

/** `cancelAnimationFrame(id)`: an id that names no request does nothing. */
inline void cancel_animation_frame(const Value& id = Value()) {
    const auto* number = id.get_if<double>();
    if (number && *number >= 1.0 && std::trunc(*number) == *number)
        pal::EventLoop::current().cancel_animation_frame(
            static_cast<pal::EventLoop::AnimationFrameId>(*number));
}

/**
 * `requestIdleCallback(callback, { timeout })`: the callback runs in an idle period, or once
 * `timeout` ms (> 0) passed, with an IdleDeadline of its own; the request's id.
 */
inline double request_idle_callback(const Value& callback, const Value& options = Value()) {
    if (!callback.is<Function>())
        throw js::NamedError("TypeError", "The \"callback\" argument must be of type function.");
    const Value timeout = is_nullish(options) ? Value() : get(options, "timeout");
    return static_cast<double>(pal::EventLoop::current().request_idle_callback(
        [callback](const pal::IdleDeadline& deadline) {
            static const Shape& shape = Shape::literal({"didTimeout", "timeRemaining"});
            const Value given = make_object(
                shape, {Value(deadline.did_timeout),
                        Value(Function(js::make_closure(
                            std::tuple{deadline}, [](auto& environment, Value, Args) -> Value {
                                return Value(std::get<0>(environment).time_remaining());
                            })))});
            static_cast<void>(call(callback, Value(), Args{given}));
        },
        timeout.is<Undefined>() ? 0u : js::to_uint32(to_number(timeout))));
}

/** `cancelIdleCallback(id)`: an id that names no request does nothing. */
inline void cancel_idle_callback(const Value& id) {
    pal::EventLoop::current().cancel_idle_callback(js::to_uint32(to_number(id)));
}

/** `requestIdleCallback` and `cancelIdleCallback` read as values: a realm's one function of each. */
struct IdleFunctions {
    Value request;
    Value cancel;
};
[[nodiscard]] inline const IdleFunctions& idle_functions() {
    struct Slot {
        IdleFunctions functions{
            Value(Function(js::make_closure(std::tuple{},
                                            [](auto&, Value, Args arguments) {
                                                return Value(
                                                    request_idle_callback(argument(arguments, 0),
                                                                          argument(arguments, 1)));
                                            }))),
            Value(Function(js::make_closure(std::tuple{}, [](auto&, Value, Args arguments) {
                cancel_idle_callback(argument(arguments, 0));
                return Value();
            })))};
    };
    return js::realm_scratch<Slot>().functions;
}

/** `queueMicrotask(callback)`. */
inline void queue_microtask(const Value& callback) {
    if (!callback.is<Function>())
        throw js::NamedError("TypeError", "The \"callback\" argument must be of type function.");
    pal::EventLoop::current().queue_microtask(
        [callback] { static_cast<void>(call(callback, Value(), Args{})); });
}

/** `queueMicrotask(callback)` for a native closure callback. */
inline void queue_microtask_callback(js::Callback<void()> callback) {
    pal::EventLoop::current().queue_microtask([callback = std::move(callback)] { callback(); });
}

/** `globalThis.close()`: the realm ends after this task and its microtasks. */
inline void close_realm() { pal::EventLoop::current().close(); }
namespace detail {
inline Value promise_construction(Args arguments) {
    return construct_promise(argument(arguments, 0));
}
inline Value promise_then_method(const Value& self, Args arguments) {
    return promise_then(self, argument(arguments, 0), argument(arguments, 1));
}
inline Value promise_catch_method(const Value& self, Args arguments) {
    return promise_catch(self, argument(arguments, 0));
}
inline Value promise_finally_method(const Value& self, Args arguments) {
    return promise_finally(self, argument(arguments, 0));
}
} // namespace detail

/**
 * Runs the program's entry in the running loop's task: an async entry's
 * rejection is rethrown from the reaction that observes it, the loop's
 * uncaught error.
 */
template <typename Entry> void start_entry(Entry entry) {
    if constexpr (std::is_same_v<std::invoke_result_t<Entry>, js::Promise<Value>>)
        entry().observe([](const Value&) {},
                        [](std::exception_ptr error) { std::rethrow_exception(error); });
    else
        entry();
}

/**
 * Runs the program's entry, then its event loop while a task or a timer is
 * pending, as Node runs a module; an uncaught exception, an unhandled
 * rejection or a top-level await's rejection is reported and fails the
 * process.
 */
template <typename Entry> [[nodiscard]] int run(Entry entry) {
    std::optional<js::RealmScope> realm;
    if (!js::realm_state.active)
        realm.emplace();
    try {
        pal::EventLoop loop;
        loop.run_while_pending([&] { start_entry(entry); });
    } catch (...) {
        std::fflush(stdout);
        return report_uncaught_error(std::current_exception());
    }
    std::fflush(stdout);
    return 0;
}

/**
 * The key under which the record of an event its listener passes on holds
 * the native event (`native_event_of`).
 */
inline constexpr std::string_view native_event_key = "[[event]]";

/** The native event a passed-on event record holds (`native_event_key`). */
[[nodiscard]] inline js::BaseEventRef native_event_of(const Value& record) {
    PropertyCache cache;
    const Value held = record.is<ObjectRef>() ? get(record, native_event_key, cache) : Value();
    const auto* object = held.get_if<EngineObject>();
    const auto* event = object ? object->get_if<js::BaseEventRef>() : nullptr;
    if (!event)
        throw Unsupported("A native listener called with other than a platform event its "
                          "listener passed on is not represented.");
    return *event;
}

namespace detail {
/** `native_function`'s body: its function, called with the call's arguments. */
struct CallWithArguments {
    Value operator()(auto& environment, Args arguments) const {
        return std::get<0>(environment)(arguments);
    }
};
} // namespace detail

/** A native function of the call's arguments as a function value (`drag._colliders.includes`). */
[[nodiscard]] inline Value native_function(js::Callback<Value(Args)> function) {
    return detail::native_function(std::tuple{std::move(function)}, detail::CallWithArguments{});
}

namespace detail {
/** `event_listener_value`'s body: its listener, called with the event record passed on. */
struct CallWithEvent {
    Value operator()(auto& environment, Args arguments) const {
        std::get<0>(environment)(native_event_of(arguments.empty() ? Value() : arguments[0]));
        return Value();
    }
};
} // namespace detail

/** A native listener of platform events as a function value, called with a passed-on event record. */
[[nodiscard]] inline Value event_listener_value(js::Callback<void(js::BaseEventRef)> listener) {
    return detail::native_function(std::tuple{std::move(listener)}, detail::CallWithEvent{});
}

/**
 * A call of the library method `name` on `object` (`event.composedPath()`,
 * `list.hasOwnProperty(key)`), its own property of that name where it has one;
 * a value without the method throws, as every call does.
 */
[[nodiscard]] inline Value call_named_method(const Value& object, std::string_view name,
                                             Args arguments = {}) {
    MethodCache cache;
    return call_method(object, name, cache, arguments);
}

/** `event.preventDefault()` or a propagation method: `call_named_method` of no result. */
inline void call_event_method(const Value& event, std::string_view name) {
    static_cast<void>(call_named_method(event, name));
}

/** `Object.prototype` as a value: an object that has no property but those every object inherits. */
[[nodiscard]] inline const Value& object_prototype() {
    struct Slot {
        Value prototype = make_literal();
    };
    return js::realm_scratch<Slot>().prototype;
}

/** `localStorage` or `sessionStorage` held as a value: one object per area and realm. */
[[nodiscard]] inline Value storage_value(const js::Storage& area) {
    struct Slot {
        std::vector<std::pair<js::Storage, Value>> areas;
    };
    auto& areas = js::realm_scratch<Slot>().areas;
    for (const auto& [held, value] : areas)
        if (held == area)
            return value;
    static const Shape& shape =
        Shape::literal({"getItem", "setItem", "removeItem", "clear", "key"});
    const auto method = [&](auto body) { return detail::native_function(std::tuple{area}, body); };
    Value value =
        make_object(shape, {method([](auto& held, Args arguments) {
                                const auto found =
                                    std::get<0>(held)->get_item(to_string(argument(arguments, 0)));
                                return found.has_value() ? Value(found.value()) : Value(Null{});
                            }),
                            method([](auto& held, Args arguments) {
                                std::get<0>(held)->set_item(to_string(argument(arguments, 0)),
                                                            to_string(argument(arguments, 1)));
                                return Value();
                            }),
                            method([](auto& held, Args arguments) {
                                std::get<0>(held)->remove_item(to_string(argument(arguments, 0)));
                                return Value();
                            }),
                            method([](auto& held, Args) {
                                for (const auto& key : std::get<0>(held)->keys())
                                    std::get<0>(held)->remove_item(key);
                                return Value();
                            }),
                            method([](auto& held, Args arguments) {
                                const auto keys = std::get<0>(held)->keys();
                                const auto index = js::to_uint32(to_number(argument(arguments, 0)));
                                return index < keys.size() ? Value(keys[index]) : Value(Null{});
                            })});
    define_accessor(value, "length", method([](auto& held, Args) {
                        return Value(static_cast<double>(std::get<0>(held)->keys().size()));
                    }),
                    {});
    // A property written on the area would be an entry: the write refuses.
    static_cast<void>(object_freeze(value));
    areas.emplace_back(area, value);
    return value;
}

/** `navigator.clipboard` as a value, whose `writeText` runs `Write`; reading the clipboard refuses. */
template <typename Write> [[nodiscard]] Value clipboard_value(Write) {
    static const Shape& shape = Shape::literal({"writeText", "readText"});
    return make_object(shape,
                       {native_function([](Args arguments) -> Value {
                            return Write{}(to_string(argument(arguments, 0)));
                        }),
                        native_function([](Args) -> Value {
                            throw Unsupported("navigator.clipboard.readText is not represented.");
                        })});
}

/** `navigator` as a value. */
[[nodiscard]] inline Value navigator_value(std::string platform, std::string language,
                                           double processors, double touch_points, Value gpu,
                                           Value clipboard) {
    static const Shape& shape =
        Shape::literal({"platform", "userAgent", "language", "languages", "hardwareConcurrency",
                        "maxTouchPoints", "onLine", "userAgentData", "gpu", "clipboard"});
    return make_object(
        shape, {Value(std::move(platform)), Value(std::string("Mozilla/5.0 (Native) BabylonLite")),
                Value(language), Value(Array<Value>{Value(language)}), Value(processors),
                Value(touch_points), Value(true), Value(), std::move(gpu), std::move(clipboard)});
}

/** `screen` as a value: one object, each of whose `members` is measured as it is read. */
[[nodiscard]] inline const Value&
screen_value(std::initializer_list<std::pair<std::string_view, double (*)()>> members) {
    struct Slot {
        Value screen;
    };
    auto& screen = js::realm_scratch<Slot>().screen;
    if (is_nullish(screen)) {
        screen = make_literal();
        for (const auto& [name, measure] : members)
            define_accessor(screen, name,
                            detail::native_function(
                                std::tuple{measure},
                                [](auto& held, Args) { return Value(std::get<0>(held)()); }),
                            {});
    }
    return screen;
}

inline std::string& document_title() {
    struct Slot {
        std::string title;
    };
    return js::realm_scratch<Slot>().title;
}

/** All names of the top-level Window, including the event target, share its own properties. */
[[nodiscard]] inline const Value& window_object() {
    struct Slot {
        Value window = make_literal();
        Slot() {
            Object& members = **window.get_if<ObjectRef>();
            const auto& idle = idle_functions();
            detail::add_property(members, "requestIdleCallback", idle.request, false, nullptr,
                                 false);
            detail::add_property(members, "cancelIdleCallback", idle.cancel, false, nullptr, false);
        }
    };
    return js::realm_scratch<Slot>().window;
}

[[nodiscard]] inline Value event_target_value(const DomEventTargetValue& target) {
    if (target.target.kind == DomEventTargetKind::Window) {
        if (target.owner_lifetime.expired())
            throw Unsupported("The event's Window has expired.");
        return window_object();
    }
    return box_engine(target);
}
[[nodiscard]] inline Value event_target_value(const js::Nullable<DomEventTargetValue>& target) {
    if (!target)
        return Value(Null{});
    return event_target_value(*target);
}

[[nodiscard]] inline const Value& standalone_document() {
    struct Slot {
        Value document = make_literal();
        Slot() {
            PropertyCache hidden, visibility, fullscreen;
            define(document, "hidden", Value(false), hidden);
            define(document, "visibilityState", Value(std::string("visible")), visibility);
            define(document, "fullscreenElement", Value(Null{}), fullscreen);
            define_accessor(document, "title",
                            native_function([](Args) { return Value(document_title()); }), {});
        }
    };
    return js::realm_scratch<Slot>().document;
}

/** `setEffectTexture`'s binding key (`bbl::EffectBindingKey`): a string name or numeric binding index. */
[[nodiscard]] inline std::variant<std::string, double> effect_binding_key(const Value& value) {
    if (const auto* text = value.get_if<std::string>())
        return std::variant<std::string, double>{*text};
    if (const auto* number = value.get_if<double>())
        return std::variant<std::string, double>{*number};
    throw std::runtime_error("setEffectTexture binding key must be a string or number.");
}

/** `getShaderUniform`'s result (`bbl::ShaderUniformRead`): a scalar number or Float32Array. */
[[nodiscard]] inline Value shader_uniform_value(const std::variant<double, js::F32Array>& read) {
    if (const auto* number = std::get_if<double>(&read))
        return Value(*number);
    return typed_value(std::get<js::F32Array>(read));
}

/** `typed.sort(compare)`: the typed array. */
inline Value typed_sort(const Value receiver, const Value compare_fn) {
    std::visit(
        [&](auto& typed) {
            if (!compare_fn.is<Function>()) {
                js::typed_array_sort(typed);
                return;
            }
            auto numbers = js::typed_array_number_list(typed);
            js::merge_sort(numbers, [&](double left, double right) {
                const std::array<Value, 2> packed{Value(left), Value(right)};
                return to_number(call(compare_fn, Value(), packed)) < 0.0;
            });
            js::typed_array_store_numbers(typed, numbers);
        },
        typed_numbers(receiver, "sort"));
    return receiver;
}

inline std::string base64_encode(const std::string& input) { return js::string_to_base64(input); }

inline std::string base64_decode(const std::string& input) { return js::string_from_base64(input); }

/** `new Proxy(target, handler)`: a handler with a trap nothing here runs is refused. */
inline Value make_proxy(Value target, Value handler) {
    if (!is_object_like(target) || !is_object_like(handler))
        throw js::NamedError("TypeError",
                             "Cannot create proxy with a non-object as target or handler");
    for (const std::string_view trap :
         {"ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf", "setPrototypeOf", "isExtensible",
          "preventExtensions", "apply", "construct"})
        if (!is_nullish(get(handler, trap)))
            throw Unsupported("A Proxy's `" + std::string(trap) + "` trap is not represented.");
    static const Class proxy_class{"Proxy", nullptr, {}, {}, nullptr, {}};
    return detail::make_builtin(proxy_class, ProxyState{std::make_shared<std::pair<Value, Value>>(
                                                 std::move(target), std::move(handler))});
}

} // namespace bbl::ir

namespace bbl::js {
inline ir::Value ArrayStorage<ir::Value>::empty(Slot slot) {
    return slot == Slot::hole ? ir::Value(ir::Hole{}) : ir::Value();
}
} // namespace bbl::js

namespace bbl::js::gc {
/** A binding owns an edge exactly when its value can. */
template <typename T> struct Traceable<ir::Binding<T>> : Traceable<T> {};
} // namespace bbl::js::gc