#pragma once

#include <bblite/byte_hash.hpp>
#include <bblite/js_binding.hpp>
#include <bblite/js_module_namespace.hpp>
#include <bblite/js_node_pool.hpp>
#include <bblite/js_slotted_vector.hpp>
#include <bblite/js_callback.hpp>
#include <bblite/js_error.hpp>
#include <bblite/js_accessor.hpp>
#include <bblite/js_case.hpp>
#include <bblite/js_realm_state.hpp>
#include <bblite/teardown.hpp>
#include <bblite/dom_event_state.hpp>

#if defined(_MSC_VER)
#define BBLITE_NO_UNIQUE_ADDRESS [[msvc::no_unique_address]]
#else
#define BBLITE_NO_UNIQUE_ADDRESS [[no_unique_address]]
#endif

// Plain-data JavaScript runtime support for compiled scene logic: dynamic
// arrays, nullable objects, readonly views, all-number tuples, JavaScript
// Math semantics, and the deterministic seeded Math.random replacement.
// Header-only; reached only when the entry scene compiles plain-data code.

#include <algorithm>
#include <array>
#include <bit>
#include <cassert>
#include <charconv>
#if defined(__APPLE__)
#include <boost/charconv/to_chars.hpp>
#endif
#include <chrono>
#include <cmath>
#include <concepts>
#include <cstddef>
#include <coroutine>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <limits>
#include <list>
#include <memory>
#include <map>
#include <optional>
#include <regex>
#include <initializer_list>
#include <iterator>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <typeinfo>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <variant>
#if defined(_M_X64) || defined(__x86_64__)
#include <emmintrin.h>
#endif
#include <vector>

namespace bbl::js {

class BigInt;

[[nodiscard]] inline bool object_prototype_has_property(std::string_view key) {
    for (const auto name :
         {"constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty",
          "__lookupGetter__", "__lookupSetter__", "isPrototypeOf", "propertyIsEnumerable",
          "toLocaleString", "toString", "valueOf", "__proto__"})
        if (key == name)
            return true;
    return false;
}

/** A required record field can hold undefined while retaining its own key. */
struct Undefined {
    friend bool operator==(Undefined, Undefined) = default;
};

/** A record field whose type is `null` holds null alone. */
struct Null {
    friend bool operator==(Null, Null) = default;
};

/** Transfer a compiler-owned temporary into its source binding. */
template <typename T> [[nodiscard]] T take_temporary(T& value) {
    static_assert(!std::is_const_v<T>);
    if constexpr (std::is_trivially_copyable_v<T>)
        return value;
    else
        return std::move(value);
}

// Apple's system libc++ only provides floating to_chars from macOS 13.3.
#if defined(__APPLE__)
namespace number_chars = boost::charconv;
// Request the shortest significand; Boost's general mode can choose an exact
// integer spelling with extra significant digits. JS chooses decimal layout below.
inline constexpr auto shortest_number_format = number_chars::chars_format::scientific;
#else
namespace number_chars = std;
inline constexpr auto shortest_number_format = number_chars::chars_format::general;
#endif

[[nodiscard]] inline bool number_truthy(double value);

/** ToIntegerOrInfinity: NaN and both zeros read as +0. */
[[nodiscard]] inline double to_integer_or_infinity(double value) {
    const double integer = std::trunc(value);
    return std::isnan(integer) || integer == 0.0 ? 0.0 : integer;
}

/** A Uint8ClampedArray element: a byte whose stores clamp and round half to even. */
struct ClampedByte {
    std::uint8_t value = 0;
    constexpr ClampedByte() = default;
    constexpr explicit ClampedByte(std::uint8_t byte) : value(byte) {}
    constexpr operator std::uint8_t() const { return value; }
};

/** A byte is its own ToUint8Clamp. */
[[nodiscard]] constexpr ClampedByte to_uint8_clamp(std::uint8_t value) {
    return ClampedByte{value};
}

/** ToUint8Clamp. */
[[nodiscard]] inline ClampedByte to_uint8_clamp(double value) {
    if (!(value > 0.0))
        return ClampedByte{0};
    if (value >= 255.0)
        return ClampedByte{255};
    const double floor = std::floor(value);
    const double half = floor + 0.5;
    const double rounded = half < value                   ? floor + 1.0
                           : value < half                 ? floor
                           : std::fmod(floor, 2.0) == 0.0 ? floor
                                                          : floor + 1.0;
    return ClampedByte(static_cast<std::uint8_t>(rounded));
}

template <typename T> class TypedArray;
template <typename Values, typename Owner = Values> class TypedArraySlot;
template <typename T> [[nodiscard]] T numeric_store_value(double value);

/** A double truncated to an integer; one out of its range, or NaN, is some integer of at least 2^63 as unsigned. */
[[nodiscard]] inline std::int64_t truncated_integer(double value) {
#if defined(_M_X64) || defined(__x86_64__)
    return _mm_cvttsd_si64(_mm_set_sd(value));
#else
    constexpr double limit = 9223372036854775808.0; // 2^63
    return value > -limit && value < limit ? static_cast<std::int64_t>(value)
                                           : std::numeric_limits<std::int64_t>::min();
#endif
}

/** Converts an integer double index below `length`, itself below 2^63, to `std::size_t`, or `std::nullopt`. */
[[nodiscard]] inline std::optional<std::size_t> try_array_index(std::size_t length, double index) {
    // Comparing the integer back to the source tests integrality and NaN;
    // a negative or unrepresentable one is past every length as unsigned.
    const auto native = truncated_integer(index);
    const auto position = static_cast<std::size_t>(native);
    return position < length && static_cast<double>(native) == index
               ? std::optional<std::size_t>(position)
               : std::nullopt;
}

/** Integer-indexed typed-array stores ignore absent indices, as JavaScript does. */
template <typename Values> void typed_array_write(Values&& values, double index, double value) {
    if (const auto position = try_array_index(values.size(), index)) {
        const auto element =
            numeric_store_value<typename std::remove_cvref_t<Values>::value_type>(value);
        // A native record's lanes are a plain vector or a span.
        if constexpr (requires { values.store(*position, element); })
            values.store(*position, element);
        else
            values[*position] = element;
    }
}

/** Runs a JavaScript finally block on every exit from its native scope. */
template <typename F> class Finally {
public:
    explicit Finally(F action) : action_(std::move(action)) {}
    Finally(const Finally&) = delete;
    Finally& operator=(const Finally&) = delete;
    Finally(Finally&&) = delete;
    Finally& operator=(Finally&&) = delete;
    // A finally body reached by an early exit may throw, as JavaScript's
    // does. Exceptional paths run the guard explicitly (or skip it while
    // unwinding), so this destructor never throws during unwinding.
    ~Finally() noexcept(false) { run(); }
    void run() noexcept(noexcept(action_())) {
        if (!pending_)
            return;
        pending_ = false;
        action_();
    }

private:
    F action_;
    bool pending_ = true;
};

template <typename F> [[nodiscard]] Finally<std::decay_t<F>> finally(F&& action) {
    return Finally<std::decay_t<F>>(std::forward<F>(action));
}

namespace detail {
inline constexpr std::size_t recycled_vector_capacity = 64;

template <typename Item> struct DeleteItem {
    void operator()(Item* item) const noexcept { delete item; }
};

/** The detachment bit lives as long as the vector, including a zero-length
 * one. The aliasing shared_ptr retains both in the same allocation. */
template <class Storage> struct BufferOwner {
    Storage storage;
    bool detached = false;
};

template <typename T>
using RecycledBufferOwners =
    RecycledList<BufferOwner<std::vector<T>>, 256, DeleteItem<BufferOwner<std::vector<T>>>>;

template <typename T> struct RecycleBufferOwner {
    void operator()(BufferOwner<std::vector<T>>* owner) const noexcept {
        if (!owner->detached && owner->storage.capacity() <= recycled_vector_capacity) {
            if (auto* list = recycled_list<RecycledBufferOwners<T>>()) {
                owner->storage.clear();
                const std::uint8_t allocs = owner->storage.capacity() > 0 ? 2u : 1u;
                if (list->keep(owner, allocs))
                    return;
            }
        }
        delete owner;
    }
};

template <class T, class Fill>
std::shared_ptr<std::vector<T>> make_recycled_buffer_storage(bool*& detached, Fill&& fill) {
    using Owner = BufferOwner<std::vector<T>>;
    Owner* owner = take_recycled<RecycledBufferOwners<T>>();
    if (owner == nullptr)
        owner = new Owner();
    owner->detached = false;
    try {
        std::forward<Fill>(fill)(owner->storage);
    } catch (...) {
        RecycleBufferOwner<T>{}(owner);
        throw;
    }
    std::shared_ptr<Owner> retained(owner, RecycleBufferOwner<T>{},
                                    RecycledBlockAllocator<Owner, RecycledBufferOwners<T>>{});
    detached = &retained->detached;
    auto* storage = &retained->storage;
    return {std::move(retained), storage};
}

template <class T> std::shared_ptr<std::vector<T>> buffer_storage(bool*& detached) {
    return make_recycled_buffer_storage<T>(detached, [](std::vector<T>&) {});
}
template <class T>
std::shared_ptr<std::vector<T>> buffer_storage(bool*& detached, std::size_t count) {
    return make_recycled_buffer_storage<T>(
        detached, [count](std::vector<T>& storage) { storage.assign(count, T{}); });
}
template <class T>
std::shared_ptr<std::vector<T>> buffer_storage(bool*& detached, std::size_t count, const T& value) {
    return make_recycled_buffer_storage<T>(
        detached, [count, &value](std::vector<T>& storage) { storage.assign(count, value); });
}
template <class T>
std::shared_ptr<std::vector<T>> buffer_storage(bool*& detached, std::initializer_list<T> init) {
    return make_recycled_buffer_storage<T>(
        detached, [init](std::vector<T>& storage) { storage.assign(init); });
}
template <class T>
std::shared_ptr<std::vector<T>> buffer_storage(bool*& detached, std::vector<T>&& values) {
    return make_recycled_buffer_storage<T>(
        detached, [&values](std::vector<T>& storage) { storage = std::move(values); });
}
template <class T, class Iterator>
std::shared_ptr<std::vector<T>> buffer_storage(bool*& detached, Iterator first, Iterator last) {
    return make_recycled_buffer_storage<T>(
        detached, [first, last](std::vector<T>& storage) { storage.assign(first, last); });
}
template <class T>
std::shared_ptr<std::vector<T>> retain_storage(bool*& detached,
                                               std::shared_ptr<std::vector<T>> values) {
    auto owner = std::allocate_shared<BufferOwner<std::shared_ptr<std::vector<T>>>>(
        RecycledBlockAllocator<BufferOwner<std::shared_ptr<std::vector<T>>>,
                               BufferOwner<std::shared_ptr<std::vector<T>>>>{},
        std::move(values));
    detached = &owner->detached;
    return {owner, owner->storage.get()};
}
} // namespace detail

/**
 * JavaScript ArrayBuffer storage for scene-owned binary data.
 *
 * Copies share the same bytes, matching JavaScript object identity and making
 * later typed-array/DataView slices able to retain the source buffer without
 * copying a large packaged payload.
 */
class ArrayBuffer {
public:
    ArrayBuffer() : bytes_(detail::buffer_storage<std::uint8_t>(detached_)) {}
    explicit ArrayBuffer(std::vector<std::uint8_t> bytes)
        : bytes_(detail::buffer_storage<std::uint8_t>(detached_, std::move(bytes))) {}
    explicit ArrayBuffer(std::shared_ptr<std::vector<std::uint8_t>> bytes)
        : bytes_(detail::retain_storage(detached_, std::move(bytes))) {}
    ArrayBuffer(std::unique_ptr<std::uint8_t[]> bytes, std::size_t length) {
        std::uint8_t* ptr = bytes.get();
        std::shared_ptr<std::uint8_t[]> retained(std::move(bytes));
        init_shared_bytes(std::shared_ptr<void>(std::move(retained), ptr), ptr, length);
    }
    /**
     * An ArrayBuffer backed by a shared external byte owner (e.g., a
     * copy-on-write memory-mapped file view or heap allocation). `detach()`
     * keeps `owner` alive until the last view or shared-owner reference drops,
     * so addresses held by views or zero-copy slices never dangle.
     */
    ArrayBuffer(std::shared_ptr<void> owner, std::uint8_t* data, std::size_t length) {
        init_shared_bytes(std::move(owner), data, length);
    }
    /** A SharedArrayBuffer: bytes no agent but this realm's reaches. */
    [[nodiscard]] static ArrayBuffer shared_bytes(std::vector<std::uint8_t> bytes) {
        ArrayBuffer buffer(std::move(bytes));
        buffer.shared_ = true;
        return buffer;
    }
    template <typename T>
        requires std::is_trivially_copyable_v<T>
    explicit ArrayBuffer(const TypedArray<T>& values) : ArrayBuffer(values.buffer()) {}
    template <typename T>
        requires std::is_trivially_copyable_v<T>
    explicit ArrayBuffer(const std::shared_ptr<std::vector<T>>& values)
        : ArrayBuffer(values, nullptr) {}
    template <typename T>
        requires std::is_trivially_copyable_v<T>
    explicit ArrayBuffer(std::vector<T>& values)
        : external_data_(reinterpret_cast<std::uint8_t*>(values.data())),
          external_length_(values.size() * sizeof(T)) {}
    template <typename T>
        requires std::is_trivially_copyable_v<T>
    explicit ArrayBuffer(const std::vector<T>& values)
        // JavaScript's `TypedArray.buffer` is the same mutable ArrayBuffer
        // object even when the generated C++ binding for the view is const.
        // The constness is a compiler implementation detail, not part of the
        // source value's semantics, so retain the alias instead of copying.
        : external_data_(reinterpret_cast<std::uint8_t*>(const_cast<T*>(values.data()))),
          external_length_(values.size() * sizeof(T)) {}

    [[nodiscard]] std::size_t byte_length() const {
        return bytes_          ? bytes_->size()
               : owner_length_ ? owner_length_(external_owner_.get())
                               : external_length_;
    }
    [[nodiscard]] const std::uint8_t* data() const {
        return bytes_ ? bytes_->data() : external_data_;
    }
    [[nodiscard]] std::uint8_t* data() { return bytes_ ? bytes_->data() : external_data_; }
    [[nodiscard]] const std::vector<std::uint8_t>& bytes() const {
        if (!bytes_) {
            throw std::runtime_error("A typed-array-backed ArrayBuffer has no owned byte vector.");
        }
        return *bytes_;
    }
    [[nodiscard]] const std::shared_ptr<std::vector<std::uint8_t>>& storage() const {
        return bytes_;
    }
    /** Retained shared owner keeping `data()` alive (whether vector-backed or raw-byte-backed). */
    [[nodiscard]] std::shared_ptr<const void> shared_owner() const noexcept {
        return bytes_ ? std::shared_ptr<const void>(bytes_)
                      : std::shared_ptr<const void>(external_owner_);
    }
    /**
     * The weak identity every handle of the buffer shares. Its address is inside the owner's
     * allocation, not at its start, which names a typed array owning the same storage.
     */
    [[nodiscard]] std::shared_ptr<const void> shared_identity() const noexcept {
        const auto owner = shared_owner();
        return {owner, static_cast<const char*>(owner.get()) + 1};
    }
    [[nodiscard]] bool retains_storage() const { return bytes_ || external_owner_; }
    /** Whether the buffer is a SharedArrayBuffer rather than an ArrayBuffer. */
    [[nodiscard]] bool shared() const { return shared_; }
    /** Detachment is shared by aliases and differs from an attached, empty buffer. */
    [[nodiscard]] bool detached() const { return retains_storage() && *detached_; }
    void require_attached() const {
        if (detached())
            throw NamedError("TypeError", "The ArrayBuffer is detached.");
    }
    /** Whether a transfer can detach this buffer: it owns its storage or shares a typed array's. */
    [[nodiscard]] bool detachable() const { return !shared_ && (bytes_ || clear_owner_); }
    /**
     * A transfer's detach: the bytes move out, and this buffer, its typed
     * array and every view of it read empty. The allocation stays, so an
     * address a view holds never dangles.
     */
    [[nodiscard]] std::vector<std::uint8_t> detach() {
        require_attached();
        if (!detachable())
            throw std::logic_error("This ArrayBuffer cannot be detached.");
        const std::size_t length = byte_length();
        std::vector<std::uint8_t> bytes = length > 0
                                              ? std::vector<std::uint8_t>(data(), data() + length)
                                              : std::vector<std::uint8_t>{};
        if (bytes_)
            bytes_->clear();
        else
            clear_owner_(external_owner_.get());
        *detached_ = true;
        return bytes;
    }
    [[nodiscard]] const void* identity() const {
        return bytes_ ? static_cast<const void*>(bytes_.get()) : external_owner_.get();
    }
    [[nodiscard]] friend bool operator==(const ArrayBuffer& left, const ArrayBuffer& right) {
        if (!left.retains_storage() || !right.retains_storage()) {
            throw std::runtime_error("Borrowed ArrayBuffer identity is not represented.");
        }
        return left.identity() == right.identity();
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor.storage(bytes_);
        visitor.storage(external_owner_);
    }

private:
    struct SharedBytesOwner {
        std::shared_ptr<void> owner;
        std::size_t length = 0;
        bool detached = false;
    };
    void init_shared_bytes(std::shared_ptr<void> owner, std::uint8_t* data, std::size_t length) {
        auto shared =
            std::make_shared<SharedBytesOwner>(SharedBytesOwner{std::move(owner), length, false});
        detached_ = &shared->detached;
        external_data_ = data;
        external_length_ = length;
        clear_owner_ = [](void* raw) { static_cast<SharedBytesOwner*>(raw)->length = 0; };
        owner_length_ = [](const void* raw) {
            return static_cast<const SharedBytesOwner*>(raw)->length;
        };
        external_owner_ = std::move(shared);
    }
    template <typename T>
        requires std::is_trivially_copyable_v<T>
    ArrayBuffer(const std::shared_ptr<std::vector<T>>& values, bool* detached)
        : detached_(detached),
          external_owner_(detached ? values : detail::retain_storage(detached_, values)),
          external_data_(reinterpret_cast<std::uint8_t*>(values->data())),
          external_length_(values->size() * sizeof(T)),
          clear_owner_([](void* owner) { static_cast<std::vector<T>*>(owner)->clear(); }),
          owner_length_([](const void* owner) {
              return static_cast<const std::vector<T>*>(owner)->size() * sizeof(T);
          }) {}
    ArrayBuffer(const std::shared_ptr<std::vector<std::uint8_t>>& values, bool* detached)
        : detached_(detached), bytes_(values) {}
    // Points into the allocation retained by bytes_ or external_owner_.
    bool* detached_ = nullptr;
    std::shared_ptr<std::vector<std::uint8_t>> bytes_;
    std::shared_ptr<void> external_owner_;
    std::uint8_t* external_data_ = nullptr;
    std::size_t external_length_ = 0;
    /** A typed array's storage: its element type's clear and live byte length. */
    void (*clear_owner_)(void*) = nullptr;
    std::size_t (*owner_length_)(const void*) = nullptr;
    bool shared_ = false;
    template <typename T> friend class TypedArray;
};
namespace gc {
template <> struct Traceable<ArrayBuffer> : std::false_type {};
} // namespace gc

[[nodiscard]] std::string number_to_string(double value);

/** ToIndex: NaN reads 0 and a fraction truncates; a negative or unsafe value is no index. */
[[nodiscard]] inline std::optional<std::size_t> to_index(double value) {
    const double integer = to_integer_or_infinity(value);
    if (integer < 0.0 || integer > 9007199254740991.0 ||
        integer >= static_cast<double>(std::numeric_limits<std::size_t>::max()))
        return std::nullopt;
    return static_cast<std::size_t>(integer);
}

/** ToIndex for numeric buffer-view arguments: out of range is a RangeError. */
[[nodiscard]] inline std::size_t buffer_view_index(double value) {
    const auto index = to_index(value);
    if (!index)
        throw NamedError("RangeError", "Invalid typed array length: " + number_to_string(value));
    return *index;
}

/** The class of a typed array, by its element type. */
template <typename T>
inline constexpr const char* typed_array_name =
    std::is_same_v<T, std::int8_t>     ? "Int8Array"
    : std::is_same_v<T, std::uint8_t>  ? "Uint8Array"
    : std::is_same_v<T, ClampedByte>   ? "Uint8ClampedArray"
    : std::is_same_v<T, std::int16_t>  ? "Int16Array"
    : std::is_same_v<T, std::uint16_t> ? "Uint16Array"
    : std::is_same_v<T, std::int32_t>  ? "Int32Array"
    : std::is_same_v<T, std::uint32_t> ? "Uint32Array"
    : std::is_same_v<T, float>         ? "Float32Array"
                                       : "Float64Array";

/** A view that does not start inside its buffer. */
[[noreturn]] inline void throw_view_start(double offset) {
    throw NamedError("RangeError", "Start offset " + number_to_string(offset) +
                                       " is outside the bounds of the buffer");
}

/** Numeric arrays share object identity when assigned, captured or returned.
 * Owned storage preserves the existing native vector arm. A source buffer
 * view instead retains bytes and uses scalar copies: no T object, pointer or
 * reference is invented inside a byte vector's allocation. */
template <typename T> class TypedArray {
public:
    using value_type = T;
    using iterator = typename std::vector<T>::iterator;
    using const_iterator = typename std::vector<T>::const_iterator;

    TypedArray() : values_(detail::buffer_storage<T>(detached_)) {}
    explicit TypedArray(std::size_t count) : values_(detail::buffer_storage<T>(detached_, count)) {}
    TypedArray(std::size_t count, const T& value)
        : values_(detail::buffer_storage<T>(detached_, count, value)) {}
    TypedArray(std::initializer_list<T> values)
        : values_(detail::buffer_storage<T>(detached_, values)) {}
    TypedArray(std::vector<T> values)
        : values_(detail::buffer_storage<T>(detached_, std::move(values))) {}
    explicit TypedArray(std::shared_ptr<std::vector<T>> values)
        : values_(detail::retain_storage(detached_, std::move(values))) {}
    template <typename Iterator>
    TypedArray(Iterator first, Iterator last)
        : values_(detail::buffer_storage<T>(detached_, first, last)) {}
    explicit TypedArray(const ArrayBuffer& buffer, double byte_offset = 0.0,
                        std::optional<double> length = std::nullopt) {
        if (!buffer.retains_storage()) {
            throw std::runtime_error(
                "Numeric TypedArray views require retained ArrayBuffer storage.");
        }
        const auto offset = to_index(byte_offset);
        if (!offset)
            throw_view_start(byte_offset);
        const auto require_multiple = [](std::size_t bytes, const char* what) {
            if (bytes % sizeof(T) != 0)
                throw NamedError("RangeError", std::string(what) + typed_array_name<T> +
                                                   " should be a multiple of " +
                                                   std::to_string(sizeof(T)));
        };
        require_multiple(*offset, "start offset of ");
        const std::optional<std::size_t> count =
            length ? std::optional<std::size_t>{buffer_view_index(*length)} : std::nullopt;
        buffer.require_attached();
        if (!count) {
            require_multiple(buffer.byte_length(), "byte length of ");
            if (*offset > buffer.byte_length())
                throw_view_start(byte_offset);
        } else if (*offset > buffer.byte_length() ||
                   *count > (buffer.byte_length() - *offset) / sizeof(T))
            throw NamedError("RangeError",
                             "Invalid typed array length: " + number_to_string(*length));
        view_ = std::allocate_shared<BufferView>(
            detail::RecycledBlockAllocator<BufferView, BufferView>{}, buffer, *offset,
            count ? *count : (buffer.byte_length() - *offset) / sizeof(T));
    }

    // Owned elements are reached inline; a buffer view's out-of-line paths
    // keep every element access small enough to inline.

    /** A view of a detached buffer is out of bounds and reads empty. */
    [[nodiscard]] std::size_t size() const {
        if (!view_) [[likely]]
            return values_->size();
        return view_size();
    }
    [[nodiscard]] bool empty() const { return size() == 0; }
    [[nodiscard]] ArrayBuffer buffer() const {
        if (view_)
            return view_->buffer;
        return ArrayBuffer(values_, detached_);
    }
    [[nodiscard]] std::size_t byte_offset() const {
        return view_ && !view_->buffer.detached() ? view_->offset : 0;
    }
    [[nodiscard]] std::size_t byte_length() const { return size() * sizeof(T); }
    /** Whether the elements live in owned contiguous storage rather than a buffer view. */
    [[nodiscard]] bool owns_elements() const { return !view_; }
    [[nodiscard]] const void* identity() const {
        return view_ ? static_cast<const void*>(view_.get())
                     : static_cast<const void*>(values_.get());
    }
    [[nodiscard]] std::shared_ptr<void> shared_identity() const {
        return view_ ? std::shared_ptr<void>(view_) : std::shared_ptr<void>(values_);
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor.storage(values_);
        visitor.storage(view_);
    }
    [[nodiscard]] friend bool operator==(const TypedArray& left, const TypedArray& right) {
        return left.identity() == right.identity();
    }

    [[nodiscard]] T load(std::size_t index) const {
        if (!view_) [[likely]]
            return (*values_)[index];
        return view_load(index);
    }
    /** Stores into the elements every handle of the array shares, changing none of the handles. */
    void store(std::size_t index, T value) const {
        if (!view_) [[likely]] {
            (*values_)[index] = value;
            return;
        }
        view_store(index, value);
    }
    [[nodiscard]] TypedArraySlot<TypedArray> slot(std::size_t index);

    /** Raw byte pointer for a live buffer view (never cast to `T*`), or null if owned/empty. */
    [[nodiscard]] const std::uint8_t* view_bytes() const noexcept {
        return view_ && view_size() != 0 ? view_->buffer.data() + view_->offset : nullptr;
    }

    /** Copy a validated element range, preserving raw numeric bits in views. */
    [[nodiscard]] TypedArray copy_range(std::size_t begin, std::size_t end) const {
        if (!view_)
            return TypedArray(values_->begin() + begin, values_->begin() + end);
        TypedArray result(end - begin);
        if (end != begin)
            std::memcpy(result.data(), view_bytes() + begin * sizeof(T), (end - begin) * sizeof(T));
        return result;
    }

    [[nodiscard]] T* data() { return owned().data(); }
    [[nodiscard]] const T* data() const { return owned().data(); }
    /** `data()` where `owns_elements()`, and null for a buffer view: it does not throw. */
    [[nodiscard]] T* owned_data() noexcept { return view_ ? nullptr : values_->data(); }
    [[nodiscard]] const T* owned_data() const noexcept { return view_ ? nullptr : values_->data(); }
    [[nodiscard]] iterator begin() { return owned().begin(); }
    [[nodiscard]] iterator end() { return owned().end(); }
    [[nodiscard]] const_iterator begin() const { return owned().begin(); }
    [[nodiscard]] const_iterator end() const { return owned().end(); }
    [[nodiscard]] const_iterator cbegin() const { return owned().cbegin(); }
    [[nodiscard]] const_iterator cend() const { return owned().cend(); }
    [[nodiscard]] T& operator[](std::size_t index) { return owned()[index]; }
    [[nodiscard]] const T& operator[](std::size_t index) const { return owned()[index]; }
    [[nodiscard]] T& at(std::size_t index) { return owned().at(index); }
    [[nodiscard]] const T& at(std::size_t index) const { return owned().at(index); }
    [[nodiscard]] T& front() { return owned().front(); }
    [[nodiscard]] const T& front() const { return owned().front(); }
    [[nodiscard]] T& back() { return owned().back(); }
    [[nodiscard]] const T& back() const { return owned().back(); }
    void reserve(std::size_t count) { owned().reserve(count); }
    void resize(std::size_t count) { owned().resize(count); }
    void resize(std::size_t count, const T& value) { owned().resize(count, value); }
    void clear() { owned().clear(); }
    void push_back(const T& value) { owned().push_back(value); }
    void push_back(T&& value) { owned().push_back(std::move(value)); }
    [[nodiscard]] operator std::vector<T>&() { return owned(); }
    [[nodiscard]] operator const std::vector<T>&() const { return owned(); }
    [[nodiscard]] const std::shared_ptr<std::vector<T>>& storage() const {
        static_cast<void>(owned());
        return values_;
    }

private:
    struct BufferView {
        ArrayBuffer buffer;
        std::size_t offset = 0;
        std::size_t length = 0;
        void gc_trace(const TraceVisitor& visitor) const { visitor(buffer); }
    };
    [[nodiscard]] std::vector<T>& owned() const {
        if (view_) {
            throw std::runtime_error(
                "Numeric TypedArray buffer views do not support this contiguous native access or method.");
        }
        return *values_;
    }
    [[nodiscard]] BBLITE_NOINLINE std::size_t view_size() const {
        return view_->offset + view_->length * sizeof(T) > view_->buffer.byte_length()
                   ? 0
                   : view_->length;
    }
    [[nodiscard]] BBLITE_NOINLINE T view_load(std::size_t index) const {
        if (index >= view_size())
            throw std::runtime_error("TypedArray view read exceeds its length.");
        T result;
        std::memcpy(&result, view_->buffer.data() + view_->offset + index * sizeof(T), sizeof(T));
        return result;
    }
    BBLITE_NOINLINE void view_store(std::size_t index, T value) const {
        if (index >= view_size())
            throw std::runtime_error("TypedArray view write exceeds its length.");
        std::memcpy(view_->buffer.data() + view_->offset + index * sizeof(T), &value, sizeof(T));
    }
    bool* detached_ = nullptr; // owned together with values_
    std::shared_ptr<std::vector<T>> values_;
    std::shared_ptr<BufferView> view_;
};
namespace gc {
template <typename T> struct Traceable<TypedArray<T>> : std::false_type {};
} // namespace gc

/** A typed array's bytes in place: its owned storage, or its view's range of the buffer. */
template <typename T>
[[nodiscard]] std::span<std::uint8_t> typed_array_bytes(const TypedArray<T>& values) {
    ArrayBuffer buffer = values.buffer();
    return {buffer.data() + values.byte_offset(), values.byte_length()};
}

/** A source element reference retains its evaluated view even if the RHS
 * reassigns the array binding. The compiler supplies the JS store conversion. */
/** A typed-array element as an lvalue; `Owner` holds the view (`Values`) or borrows it (`Values&`). */
template <typename Values, typename Owner> class TypedArraySlot {
public:
    using value_type = typename Values::value_type;
    TypedArraySlot(Owner owner, std::size_t index)
        : owner_(std::forward<Owner>(owner)), index_(index) {}
    TypedArraySlot(const TypedArraySlot&) = default;
    [[nodiscard]] operator value_type() const { return owner_.load(index_); }
    TypedArraySlot& operator=(value_type value) {
        owner_.store(index_, value);
        return *this;
    }
    TypedArraySlot& operator=(const TypedArraySlot& source) {
        return *this = static_cast<value_type>(source);
    }
    double operator++() { return increment(1.0, true); }
    double operator--() { return increment(-1.0, true); }
    double operator++(int) { return increment(1.0, false); }
    double operator--(int) { return increment(-1.0, false); }

private:
    double increment(double delta, bool prefix) {
        const double previous = static_cast<double>(owner_.load(index_));
        const double next = previous + delta;
        owner_.store(index_, numeric_store_value<value_type>(next));
        return prefix ? next : previous;
    }
    Owner owner_;
    std::size_t index_;
};
template <typename T>
[[nodiscard]] TypedArraySlot<TypedArray<T>> TypedArray<T>::slot(std::size_t index) {
    return {*this, index};
}

template <typename Values>
[[nodiscard]] decltype(auto) typed_array_load(const Values& values, std::size_t index) {
    if constexpr (requires { values.load(index); })
        return values.load(index);
    else
        return values[index];
}

/** A read through null or undefined: JavaScript's TypeError. */
[[noreturn]] inline void
throw_nullish_access(const char* message = "Cannot read properties of null or undefined") {
    throw NamedError("TypeError", message);
}

/** A dereference of an empty or GC-released `Ref<T>`, kept out-of-line for size and C4702. */
[[noreturn]] BBLITE_NOINLINE inline void throw_invalid_ref(const void* block) {
    if (!block)
        throw_nullish_access();
    throw std::runtime_error("Cannot access a released object.");
}

/** The object a pointer selects; a null one is a read through null or undefined. */
template <typename T> [[nodiscard]] T& present_pointee(T* pointer) {
    if (!pointer)
        throw_nullish_access();
    return *pointer;
}

/**
 * A JavaScript object reference: the plain-data records a scene declares
 * are shared by identity, and this is the handle that shares them.
 *
 * It is `std::shared_ptr` without the atomics. Compiled scene logic runs
 * on the one frame thread -- the audio device and the physics solver never
 * touch a scene record -- so every interlocked increment a `shared_ptr`
 * copy performed was paid for a race that cannot happen, and a voxel
 * mesher that reads a chunk record per block query spent a fifth of its
 * time in them. The count and the object share one allocation, as
 * `make_shared` fuses them. WeakMap keys allocate a lifetime token on demand.
 */
namespace gc {
/** Non-templated ref-counted GC block base so `Ref<T>` supports incomplete `T`. */
struct RefBase : Node {
    struct LifetimeOwnerBase {
        RefBase* block_ = nullptr;
        LifetimeOwnerBase* previous_ = nullptr;
        bool holds_lifetime_ = false;
    };
    struct IdentityToken {
        std::shared_ptr<const void> strong;
    };
    std::uint32_t count = 1;
    bool owned_by_self = true;
    LifetimeOwnerBase* active_owner = nullptr;
    // Allocated only when a WeakMap/WeakSet or weak handle asks for identity,
    // keeping the common RefBase header within 48 bytes (1 allocation total).
    mutable IdentityToken* identity = nullptr;

    void release_identity() noexcept {
        if (IdentityToken* token = std::exchange(identity, nullptr)) {
            std::shared_ptr<const void> release = std::move(token->strong);
            static_cast<void>(release);
        }
    }

    ~RefBase() override { release_identity(); }
    virtual void destroy_self() noexcept = 0;

    std::size_t owners() const noexcept override { return count; }
    std::weak_ptr<const void> weak_owner() const noexcept override {
        return identity ? std::weak_ptr<const void>(identity->strong) : std::weak_ptr<const void>{};
    }
    const void* identity_address() const noexcept override {
        return identity ? identity->strong.get() : nullptr;
    }
    void retain() noexcept {
        if (count == 0 || count == std::numeric_limits<std::uint32_t>::max()) [[unlikely]]
            std::terminate();
        ++count;
    }
    void release() noexcept {
        if (count == 0)
            std::terminate();
        if (--count == 0)
            destroy_block();
    }
    BBLITE_NOINLINE void destroy_block() noexcept {
        if (owned_by_self) {
            owned_by_self = false;
            destroy_self();
        } else if (!active_owner) {
            std::terminate();
        }
    }
    void pin() noexcept override { retain(); }
    void unpin() noexcept override { release(); }
    [[nodiscard]] const std::shared_ptr<const void>& weak_identity_shared() const {
        if (!identity) {
            auto created = std::make_shared<IdentityToken>();
            IdentityToken* raw = created.get();
            raw->strong = std::move(created);
            identity = raw;
        }
        return identity->strong;
    }
    [[nodiscard]] std::weak_ptr<const void> weak_identity() const { return weak_identity_shared(); }
};
} // namespace gc

template <typename T> class Ref {
    struct Block;

public:
    // Each block keeps its unique storage owner until its last counted reference.
    // Receiver scopes carry that owner temporarily and count as external GC roots.
    class LifetimeOwner : private gc::RefBase::LifetimeOwnerBase {
    public:
        LifetimeOwner(const LifetimeOwner&) = delete;
        LifetimeOwner& operator=(const LifetimeOwner&) = delete;
        LifetimeOwner(LifetimeOwner&&) = delete;
        LifetimeOwner& operator=(LifetimeOwner&&) = delete;
        ~LifetimeOwner() {
            if (!block_)
                return;
            if (block_->active_owner != this) {
                // Suspended activations can release receiver scopes out of order.
                auto* successor = block_->active_owner;
                while (successor && successor->previous_ != this)
                    successor = successor->previous_;
                if (!successor || holds_lifetime_)
                    std::terminate();
                successor->previous_ = previous_;
                block_->release();
                return;
            }
            if (!holds_lifetime_)
                std::terminate();
            holds_lifetime_ = false;
            block_->release();
            block_->active_owner = previous_;
            if (previous_)
                previous_->holds_lifetime_ = true;
            else if (block_->count != 0)
                block_->owned_by_self = true;
            else
                block_->destroy_self();
        }

    private:
        friend class Ref;
        explicit LifetimeOwner(gc::RefBase* block) {
            block_ = block;
            previous_ = block ? block->active_owner : nullptr;
            if (!block_)
                return;
            block_->retain();
            if (previous_) {
                if (!previous_->holds_lifetime_)
                    std::terminate();
                previous_->holds_lifetime_ = false;
            } else {
                if (!block_->owned_by_self)
                    std::terminate();
                block_->owned_by_self = false;
            }
            holds_lifetime_ = true;
            block_->active_owner = this;
        }
    };

    using element_type = T;

    Ref() noexcept = default;
    Ref(const Ref& other) noexcept : block_(other.block_) {
        if (block_)
            block_->retain();
    }
    Ref(Ref&& other) noexcept : block_(other.block_) { other.block_ = nullptr; }
    Ref& operator=(const Ref& other) noexcept {
        auto* replacement = other.block_;
        if (replacement)
            replacement->retain();
        auto* released = block_;
        block_ = replacement;
        if (released)
            released->release();
        return *this;
    }
    Ref& operator=(Ref&& other) noexcept {
        if (this == &other)
            return *this;
        auto* released = block_;
        block_ = other.block_;
        other.block_ = nullptr;
        if (released)
            released->release();
        return *this;
    }
    ~Ref() noexcept { reset(); }

    void swap(Ref& other) noexcept {
        auto* previous = block_;
        block_ = other.block_;
        other.block_ = previous;
    }
    void reset() noexcept {
        auto* released = block_;
        block_ = nullptr;
        if (released)
            released->release();
    }
    [[nodiscard]] LifetimeOwner lifetime_owner() const { return LifetimeOwner(block_); }
    [[nodiscard]] T* get() const noexcept {
        return block_ ? std::addressof(static_cast<Block*>(block_)->value) : nullptr;
    }
    [[nodiscard]] T* get_if_alive() const noexcept {
        return (block_ && block_->payload_alive)
                   ? std::addressof(static_cast<Block*>(block_)->value)
                   : nullptr;
    }
    [[nodiscard]] T& operator*() const { return require_value(); }
    [[nodiscard]] T* operator->() const { return std::addressof(require_value()); }
    explicit operator bool() const noexcept { return block_ != nullptr; }
    /** Only a registered block is an edge; `make_ref` registers traceable payloads. */
    void gc_trace(const TraceVisitor& visitor) const { visitor.reference(block_); }
    [[nodiscard]] gc::Node* gc_node() const noexcept { return block_; }
    [[nodiscard]] std::weak_ptr<const void> weak_identity() const {
        return block_ ? block_->weak_identity() : std::weak_ptr<const void>{};
    }
    [[nodiscard]] const std::shared_ptr<const void>* weak_identity_token() const {
        return block_ ? &block_->weak_identity_shared() : nullptr;
    }

    [[nodiscard]] friend bool operator==(const Ref& left, const Ref& right) noexcept {
        return left.block_ == right.block_;
    }

    /** A reference that does not count: `lock` answers its object while a counted one holds it. */
    class Weak {
    public:
        Weak() noexcept = default;
        explicit Weak(const Ref& target)
            : identity_(target.weak_identity()), block_(target.block_) {}
        [[nodiscard]] bool expired() const noexcept { return identity_.expired(); }
        [[nodiscard]] Ref lock() const noexcept {
            if (identity_.expired() || !block_ || block_->count == 0)
                return {};
            block_->retain();
            return Ref(block_);
        }

    private:
        std::weak_ptr<const void> identity_;
        gc::RefBase* block_ = nullptr;
    };

private:
    friend class ViewedObject;

#if defined(_MSC_VER) && !defined(__clang__)
#pragma warning(push)
#pragma warning(disable : 4702)
#endif
    T& require_value() const {
        if (block_ && block_->payload_alive)
            return static_cast<Block*>(block_)->value;
        throw_invalid_ref(block_);
    }
#if defined(_MSC_VER) && !defined(__clang__)
#pragma warning(pop)
#endif

    struct Block final : gc::RefBase {
        template <typename... Args>
        explicit Block(Args&&... args) : value(std::forward<Args>(args)...) {
            this->payload_alive = true;
        }
        ~Block() override {
            this->detach();
            clear();
        }
        union {
            T value;
        };
        void trace(const TraceVisitor& visitor) const override {
            if (this->payload_alive)
                visitor(value);
        }
        void clear() noexcept override {
            if (std::exchange(this->payload_alive, false)) {
                this->release_identity();
                std::destroy_at(std::addressof(value));
            }
        }
        void destroy_self() noexcept override { detail::destroy_recycled_node<Block, T>(this); }
    };

    template <typename U, typename... Args> friend Ref<U> make_ref(Args&&... args);

    explicit Ref(gc::RefBase* block) noexcept : block_(block) {}

    gc::RefBase* block_ = nullptr;
};

namespace gc {
/**
 * A reference is an edge exactly when `make_ref` registers its payload, so a
 * container of references to edge-free payloads stays out of the registry.
 */
template <typename T> struct Traceable<Ref<T>> : Traceable<std::remove_cv_t<T>> {};
} // namespace gc

/**
 * A payload that can own a traced edge joins cycle collection; any other
 * payload cannot close a cycle, and reference counting alone releases it.
 */
template <typename T, typename... Args> [[nodiscard]] Ref<T> make_ref(Args&&... args) {
    using Block = typename Ref<T>::Block;
    Block* constructed =
        detail::create_recycled_node<Block, T, gc_traceable<T>>(std::forward<Args>(args)...);
    Ref<T> result(constructed);
    if constexpr (requires { result->bind_accessors(result); })
        result->bind_accessors(result);
    return result;
}

class JsonValue;
class ViewedObject;

/** The instance `viewed` stands for, of class struct `T`, as a document; defined beside documents. */
template <typename T> JsonValue viewed_document(const ViewedObject& viewed);

/**
 * The class instance a record type's view stands for (`instance_view`): a
 * counted, traced reference to an object of any class, whose address is the
 * view's identity. Empty in a record that is no view. A view enumerates and
 * serializes as the instance (`document`) where the instance's class has a
 * document view (`json_value_keys`).
 */
class ViewedObject {
public:
    ViewedObject() = default;
    template <typename T>
    explicit ViewedObject(const Ref<T>& object)
        : node_(object.block_), object_(object.get()), identity_(object.weak_identity()) {
        if constexpr (requires { json_value_keys(object); })
            document_ = &viewed_document<T>;
        if (node_)
            node_->pin();
    }
    ViewedObject(const ViewedObject& other)
        : node_(other.node_), object_(other.object_), identity_(other.identity_),
          document_(other.document_) {
        if (node_)
            node_->pin();
    }
    ViewedObject& operator=(ViewedObject other) noexcept {
        std::swap(node_, other.node_);
        std::swap(object_, other.object_);
        std::swap(identity_, other.identity_);
        std::swap(document_, other.document_);
        return *this;
    }
    ~ViewedObject() {
        if (node_)
            node_->unpin();
    }
    /** The instance's address, null for a record that is no view. */
    [[nodiscard]] const void* get() const noexcept { return object_; }
    /** The instance's weak-collection key (`Ref::weak_identity`). */
    [[nodiscard]] const std::weak_ptr<const void>& identity() const noexcept { return identity_; }
    /** The instance as a document: its own keys in its class's order, and their values. */
    [[nodiscard]] JsonValue document() const;
    /** The instance, of class struct `T`. */
    template <typename T> [[nodiscard]] Ref<T> object() const {
        auto* block = static_cast<typename Ref<T>::Block*>(node_);
        block->retain();
        return Ref<T>(block);
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor.reference(node_); }

private:
    gc::Node* node_ = nullptr;
    const void* object_ = nullptr;
    std::weak_ptr<const void> identity_;
    JsonValue (*document_)(const ViewedObject&) = nullptr;
};

/**
 * A JavaScript reference to a typed platform event (MouseEvent,
 * KeyboardEvent). It owns a copy of the payload, or shares the payload its
 * owner keeps; either shares the event's identity, dispatch state and
 * canceled flag with every other copy (`PlatformEventFlags`), so it stays
 * valid once the dispatch ends.
 */
template <typename T> class EventRef {
public:
    explicit EventRef(T& value) : value_(std::make_shared<T>(value)) {}
    /** A reference to a payload `value` already shares (as an aliasing pointer to its owner). */
    explicit EventRef(std::shared_ptr<T> value) : value_(std::move(value)) {}

    [[nodiscard]] T& get() const noexcept { return *value_; }
    [[nodiscard]] const void* identity() const noexcept { return value_->identity(); }
    [[nodiscard]] bool operator==(const EventRef& other) const noexcept {
        return identity() == other.identity();
    }

private:
    std::shared_ptr<T> value_;
};

/**
 * A JavaScript reference to a platform event as the common DOM Event, also
 * where it crosses a helper typed as Event. Like `EventRef`, it owns its
 * payload, of whichever platform event type.
 */
class BaseEventRef {
public:
    template <std::derived_from<PlatformEventFlags> T>
    explicit BaseEventRef(std::shared_ptr<const T> value)
        : dom(value->dom), flags_(value.get()), type_(&type_tag<T>), value_(std::move(value)) {}
    template <std::derived_from<PlatformEventFlags> T>
    explicit BaseEventRef(const T& value) : BaseEventRef(std::make_shared<const T>(value)) {}

    [[nodiscard]] const BaseEventRef& get() const noexcept { return *this; }
    [[nodiscard]] const void* identity() const noexcept { return flags_->identity(); }
    [[nodiscard]] bool operator==(const BaseEventRef& other) const noexcept {
        return identity() == other.identity();
    }
    void prevent_default() const noexcept { flags_->prevent_default(); }
    [[nodiscard]] bool is_default_prevented() const noexcept {
        return flags_->is_default_prevented();
    }
    void stop_propagation() const { bbl::dom_event_state(*this).stop_propagation(); }
    void stop_immediate_propagation() const {
        bbl::dom_event_state(*this).stop_immediate_propagation();
    }
    std::shared_ptr<bbl::DomEventState> dom;

    template <typename T> [[nodiscard]] const T& payload() const {
        if (type_ != &type_tag<T>) {
            throw std::runtime_error("The DOM event has the wrong payload type.");
        }
        return *static_cast<const T*>(value_.get());
    }

    template <typename T> [[nodiscard]] const T& as() const {
        const auto& value = payload<T>();
        if constexpr (requires { value.has_mouse_payload(); }) {
            if (!value.has_mouse_payload())
                throw std::runtime_error("The DOM event has no mouse payload.");
        }
        return value;
    }

private:
    // Non-const storage lives in writable data rather than read-only COMDATs, so
    // /OPT:ICF in size builds cannot fold distinct event payload tags together.
    template <typename T> static inline char type_tag = 0;
    const PlatformEventFlags* flags_;
    const void* type_;
    std::shared_ptr<const void> value_;
};

/** A Uint8Array view. Subarrays share storage; slices own a copy. */
class U8Array {
public:
    using value_type = std::uint8_t;
    using iterator = value_type*;
    using const_iterator = const value_type*;

    U8Array() : U8Array(ArrayBuffer(), 0, 0) {}
    explicit U8Array(std::size_t length)
        : U8Array(ArrayBuffer(std::vector<std::uint8_t>(length, std::uint8_t{0})), 0, length) {}
    explicit U8Array(const ArrayBuffer& buffer) : U8Array(buffer, 0, buffer.byte_length()) {}
    U8Array(const ArrayBuffer& buffer, std::size_t byte_offset)
        : U8Array(buffer, byte_offset, buffer.byte_length() - byte_offset) {}
    U8Array(const ArrayBuffer& buffer, std::size_t byte_offset, std::size_t length)
        : view_(std::make_shared<View>(View{buffer, byte_offset})), length_(length) {
        if (byte_offset > buffer.byte_length())
            throw_view_start(static_cast<double>(byte_offset));
        if (length > buffer.byte_length() - byte_offset)
            throw NamedError("RangeError", "Invalid typed array length: " +
                                               number_to_string(static_cast<double>(length)));
        data_ = view_->buffer.data() + byte_offset;
    }
    U8Array(const U8Array&) = default;
    U8Array& operator=(const U8Array&) = default;
    // A move takes the view block and leaves an empty, bufferless view, so a
    // moved-from value never reaches another view's bytes.
    U8Array(U8Array&& other) noexcept
        : view_(std::move(other.view_)), length_(std::exchange(other.length_, 0)),
          data_(std::exchange(other.data_, nullptr)) {}
    U8Array& operator=(U8Array&& other) noexcept {
        view_ = std::move(other.view_);
        length_ = std::exchange(other.length_, 0);
        data_ = std::exchange(other.data_, nullptr);
        return *this;
    }

    /** A view of a detached buffer is out of bounds and reads empty. */
    [[nodiscard]] std::size_t size() const {
        return view_ && view_->offset + length_ > view_->buffer.byte_length() ? 0 : length_;
    }
    [[nodiscard]] std::size_t length() const { return size(); }
    [[nodiscard]] std::uint8_t* data() { return data_; }
    [[nodiscard]] const std::uint8_t* data() const { return data_; }
    [[nodiscard]] iterator begin() { return data(); }
    [[nodiscard]] iterator end() { return data() + size(); }
    [[nodiscard]] const_iterator begin() const { return data(); }
    [[nodiscard]] const_iterator end() const { return data() + size(); }
    [[nodiscard]] std::uint8_t& operator[](std::size_t index) { return data()[index]; }
    [[nodiscard]] const std::uint8_t& operator[](std::size_t index) const { return data()[index]; }
    [[nodiscard]] std::uint8_t load(std::size_t index) const { return data()[index]; }
    void store(std::size_t index, std::uint8_t value) { data()[index] = value; }
    [[nodiscard]] TypedArraySlot<U8Array> slot(std::size_t index);
    [[nodiscard]] const void* identity() const { return view_.get(); }
    [[nodiscard]] std::shared_ptr<void> shared_identity() const { return view_; }
    [[nodiscard]] friend bool operator==(const U8Array& left, const U8Array& right) {
        return left.identity() == right.identity();
    }
    [[nodiscard]] ArrayBuffer buffer() const { return view_ ? view_->buffer : ArrayBuffer(); }
    [[nodiscard]] std::size_t byte_offset() const { return view_ ? view_->offset : 0; }
    [[nodiscard]] std::size_t byte_length() const { return size(); }
    [[nodiscard]] std::vector<std::uint8_t> to_vector() const {
        return std::vector<std::uint8_t>(data(), data() + size());
    }
    [[nodiscard]] U8Array subarray(std::size_t begin, std::size_t end) const {
        const auto length = size();
        begin = std::min(begin, length);
        end = std::min(std::max(end, begin), length);
        return U8Array(buffer(), byte_offset() + begin, end - begin);
    }
    [[nodiscard]] U8Array slice(std::size_t begin, std::size_t end) const {
        const U8Array view = subarray(begin, end);
        std::vector<std::uint8_t> copied(view.data(), view.data() + view.size());
        return U8Array(ArrayBuffer(std::move(copied)));
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor.storage(view_); }

private:
    // One block per JavaScript view object: it retains the buffer and is
    // the view's identity, so a copy of the view takes a single reference.
    struct View {
        ArrayBuffer buffer;
        std::size_t offset = 0;
        void gc_trace(const TraceVisitor& visitor) const { visitor(buffer); }
    };
    std::shared_ptr<View> view_;
    std::size_t length_ = 0;
    // The view's first byte. An ArrayBuffer never resizes its bytes (a detach
    // empties them in place), so the address holds for the view's life.
    std::uint8_t* data_ = nullptr;
};
inline TypedArraySlot<U8Array> U8Array::slot(std::size_t index) { return {*this, index}; }
namespace gc {
template <> struct Traceable<U8Array> : std::false_type {};
} // namespace gc

[[nodiscard]] inline std::uint32_t to_uint32(double value);

/** A DataView over shared ArrayBuffer storage. */
class DataView {
public:
    DataView() = default;
    explicit DataView(const ArrayBuffer& buffer, std::size_t byte_offset = 0,
                      std::size_t byte_length = std::numeric_limits<std::size_t>::max())
        : buffer_(buffer), offset_(byte_offset),
          length_(byte_length == std::numeric_limits<std::size_t>::max()
                      ? buffer.byte_length() - byte_offset
                      : byte_length) {
        buffer_.require_attached();
        if (offset_ > buffer.byte_length())
            throw_view_start(static_cast<double>(offset_));
        if (length_ > buffer.byte_length() - offset_)
            throw NamedError("RangeError", "Invalid DataView length " +
                                               number_to_string(static_cast<double>(length_)));
    }

    [[nodiscard]] ArrayBuffer buffer() const { return buffer_; }
    [[nodiscard]] std::size_t byte_offset() const {
        buffer_.require_attached();
        return offset_;
    }
    [[nodiscard]] std::size_t byte_length() const {
        buffer_.require_attached();
        return offset_ + length_ > buffer_.byte_length() ? 0 : length_;
    }
    [[nodiscard]] const void* identity() const { return identity_.get(); }
    [[nodiscard]] std::shared_ptr<void> shared_identity() const { return identity_; }
    [[nodiscard]] friend bool operator==(const DataView& left, const DataView& right) {
        return left.identity() == right.identity();
    }
    [[nodiscard]] std::uint8_t get_uint8(std::size_t offset) const {
        require(offset, 1);
        return buffer_.data()[offset_ + offset];
    }
    [[nodiscard]] std::int8_t get_int8(std::size_t offset) const {
        return static_cast<std::int8_t>(get_uint8(offset));
    }
    [[nodiscard]] std::uint16_t get_uint16(std::size_t offset, bool little_endian) const {
        require(offset, 2);
        const auto* bytes = buffer_.data() + offset_ + offset;
        return little_endian ? static_cast<std::uint16_t>(bytes[0] | (bytes[1] << 8))
                             : static_cast<std::uint16_t>((bytes[0] << 8) | bytes[1]);
    }
    [[nodiscard]] std::int16_t get_int16(std::size_t offset, bool little_endian) const {
        return static_cast<std::int16_t>(get_uint16(offset, little_endian));
    }
    [[nodiscard]] std::uint32_t get_uint32(std::size_t offset, bool little_endian) const {
        require(offset, 4);
        const auto* bytes = buffer_.data() + offset_ + offset;
        if (little_endian) {
            return static_cast<std::uint32_t>(bytes[0]) |
                   (static_cast<std::uint32_t>(bytes[1]) << 8) |
                   (static_cast<std::uint32_t>(bytes[2]) << 16) |
                   (static_cast<std::uint32_t>(bytes[3]) << 24);
        }
        return (static_cast<std::uint32_t>(bytes[0]) << 24) |
               (static_cast<std::uint32_t>(bytes[1]) << 16) |
               (static_cast<std::uint32_t>(bytes[2]) << 8) | static_cast<std::uint32_t>(bytes[3]);
    }
    [[nodiscard]] std::int32_t get_int32(std::size_t offset, bool little_endian) const {
        return static_cast<std::int32_t>(get_uint32(offset, little_endian));
    }
    [[nodiscard]] float get_float32(std::size_t offset, bool little_endian) const {
        return std::bit_cast<float>(get_uint32(offset, little_endian));
    }
    [[nodiscard]] std::uint64_t get_uint64(std::size_t offset, bool little_endian) const {
        require(offset, 8);
        const auto* bytes = buffer_.data() + offset_ + offset;
        std::uint64_t bits = 0;
        for (std::size_t index = 0; index < 8; ++index) {
            const std::size_t position = little_endian ? index : 7 - index;
            bits |= static_cast<std::uint64_t>(bytes[position]) << (8 * index);
        }
        return bits;
    }
    [[nodiscard]] double get_float64(std::size_t offset, bool little_endian) const {
        return std::bit_cast<double>(get_uint64(offset, little_endian));
    }
    // The setters store JavaScript's converted integer (ToInt8/ToUint32...)
    // or the float's bits, in the requested byte order.
    void set_uint8(std::size_t offset, double value) {
        require(offset, 1);
        buffer_.data()[offset_ + offset] = static_cast<std::uint8_t>(to_uint32(value));
    }
    void set_int8(std::size_t offset, double value) { set_uint8(offset, value); }
    void set_uint16(std::size_t offset, double value, bool little_endian) {
        store_bits(offset, 2, to_uint32(value), little_endian);
    }
    void set_int16(std::size_t offset, double value, bool little_endian) {
        set_uint16(offset, value, little_endian);
    }
    void set_uint32(std::size_t offset, double value, bool little_endian) {
        store_bits(offset, 4, to_uint32(value), little_endian);
    }
    void set_int32(std::size_t offset, double value, bool little_endian) {
        set_uint32(offset, value, little_endian);
    }
    void set_float32(std::size_t offset, double value, bool little_endian) {
        store_bits(offset, 4, std::bit_cast<std::uint32_t>(static_cast<float>(value)),
                   little_endian);
    }
    void set_float64(std::size_t offset, double value, bool little_endian) {
        store_bits(offset, 8, std::bit_cast<std::uint64_t>(value), little_endian);
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(buffer_);
        visitor.storage(identity_);
    }

private:
    void store_bits(std::size_t offset, std::size_t width, std::uint64_t bits, bool little_endian) {
        require(offset, width);
        auto* bytes = buffer_.data() + offset_ + offset;
        for (std::size_t index = 0; index < width; ++index) {
            const std::size_t position = little_endian ? index : width - 1 - index;
            bytes[position] = static_cast<std::uint8_t>(bits >> (8 * index));
        }
    }
    void require(std::size_t offset, std::size_t width) const {
        const auto length = byte_length();
        if (offset > length || width > length - offset) {
            throw NamedError("RangeError", "Offset is outside the bounds of the DataView");
        }
    }

    ArrayBuffer buffer_;
    std::size_t offset_ = 0;
    std::size_t length_ = 0;
    std::shared_ptr<char> identity_ = std::make_shared<char>();
};
namespace gc {
template <> struct Traceable<DataView> : std::false_type {};
} // namespace gc

/** The byte-level ArrayBufferView interface retains the original view's identity and storage. */
class ArrayBufferView {
public:
    ArrayBufferView() = default;
    template <typename View>
        requires requires(const View& view) {
            view.buffer();
            view.byte_offset();
            view.byte_length();
            view.shared_identity();
        }
    explicit ArrayBufferView(const View& view)
        : buffer_(view.buffer()), offset_(view.byte_offset()), length_(view.byte_length()),
          identity_(view.shared_identity()) {}

    [[nodiscard]] ArrayBuffer buffer() const { return buffer_; }
    [[nodiscard]] std::size_t byte_offset() const { return offset_; }
    /** A view of a detached buffer is out of bounds and reads empty. */
    [[nodiscard]] std::size_t byte_length() const {
        return offset_ + length_ > buffer_.byte_length() ? 0 : length_;
    }
    [[nodiscard]] const void* identity() const { return identity_.get(); }
    [[nodiscard]] std::shared_ptr<void> shared_identity() const { return identity_; }
    [[nodiscard]] friend bool operator==(const ArrayBufferView& left,
                                         const ArrayBufferView& right) {
        return left.identity() == right.identity();
    }

private:
    ArrayBuffer buffer_;
    std::size_t offset_ = 0;
    std::size_t length_ = 0;
    std::shared_ptr<void> identity_;
};

namespace detail {

template <typename Vector> using RecycledVectors = RecycledList<Vector, 256, DeleteItem<Vector>>;

/** Returns a vector to its thread's list, cleared, or frees it. */
template <typename Vector> struct RecycleVector {
    void operator()(Vector* vector) const noexcept {
        if (vector->capacity() <= recycled_vector_capacity) {
            if (auto* list = recycled_list<RecycledVectors<Vector>>()) {
                vector->clear();
                const std::uint8_t allocs = vector->capacity() > 0 ? 2u : 1u;
                if (list->keep(vector, allocs))
                    return;
            }
        }
        delete vector;
    }
};

/**
 * A fresh vector, shared: a recycled one when the thread keeps one, filled
 * by `fill` as a newly constructed vector would be.
 */
template <typename Vector, typename Fill>
[[nodiscard]] std::shared_ptr<Vector> make_recycled_vector(Fill&& fill) {
    Vector* vector = take_recycled<RecycledVectors<Vector>>();
    if (vector == nullptr)
        vector = new Vector();
    std::shared_ptr<Vector> made(vector, RecycleVector<Vector>{},
                                 RecycledBlockAllocator<Vector, RecycledVectors<Vector>>{});
    std::forward<Fill>(fill)(*vector);
    return made;
}

} // namespace detail

/**
 * Whether a default `T` is a value of its own (0, false, "", null, an empty
 * container), not the absence an empty reference, optional or handle is.
 */
template <typename T>
inline constexpr bool default_is_value_v =
    std::is_arithmetic_v<T> || std::is_same_v<T, BigInt> || std::is_same_v<T, Null> ||
    requires(T& value) { value.size(); };
template <typename First, typename Second>
inline constexpr bool default_is_value_v<std::pair<First, Second>> = true;
template <typename First, typename... Others>
inline constexpr bool default_is_value_v<std::variant<First, Others...>> =
    default_is_value_v<First>;

/** What the holes of an Array become where its elements are appended to another one. */
enum class Holes : std::uint8_t {
    /** Holes again (`concat`, `slice`). */
    kept,
    /** `undefined`, as an iteration gives them (a spread, `Array.from`). */
    undefined,
    /** Nothing (`flat`). */
    skipped,
};

[[noreturn]] BBLITE_NOINLINE inline void throw_empty_slot() {
    throw std::runtime_error("An array element that is undefined (a hole a write past the array's "
                             "end left) is read as a value of the array's element type.");
}

/**
 * What an `Array<T>` keeps its elements in, and what an empty slot keeps in
 * the place of one; an element type with a value for a hole specializes it.
 */
template <typename T> struct ArrayStorage {
    using type = SlottedVector<T>;
    /** A number's is NaN, what an operation on numbers takes `undefined` as. */
    [[nodiscard]] static T empty(Slot) {
        if constexpr (std::is_floating_point_v<T>)
            return std::numeric_limits<T>::quiet_NaN();
        else
            return T();
    }
};

/** What a `number[]` keeps its elements in: a holder that shares them with one names it. */
using NumberStorage = ArrayStorage<double>::type;

/**
 * JavaScript Array storage. Copying an Array copies the reference, not its
 * elements; explicit array-producing operations construct a fresh wrapper.
 *
 * A slot may hold no element (`Slot`). `array_holds` and `array_item` read
 * one element; `begin` and `data` refuse an Array of such slots where no
 * element stands for them, and `elements` gives what the slots keep.
 */
template <typename T> class Array {
public:
    using Storage = typename ArrayStorage<T>::type;
    using value_type = T;
    using iterator = typename Storage::iterator;
    using const_iterator = typename Storage::const_iterator;

    Array() : values_(make_storage()) {}
    Array(std::initializer_list<T> values) : values_(make_storage(values)) {}
    explicit Array(std::size_t count) : values_(make_storage(count)) {}
    Array(std::size_t count, const T& value) : values_(make_storage(count, value)) {}
    template <typename Iterator>
    Array(Iterator first, Iterator last) : values_(make_storage(first, last)) {}
    /** Rewrap a native producer's retained JavaScript array without copying it. */
    explicit Array(std::shared_ptr<Storage> values) : values_(std::move(values)) {
        if (!values_)
            throw std::runtime_error("Array requires retained storage.");
    }
    [[nodiscard]] const std::shared_ptr<Storage>& retained_storage() const { return values_; }

    [[nodiscard]] std::size_t size() const { return counted().size(); }
    [[nodiscard]] bool empty() const { return counted().empty(); }
    [[nodiscard]] T* data() { return filled().data(); }
    [[nodiscard]] const T* data() const { return filled().data(); }
    /** The slots as they are kept, an empty one's `ArrayStorage::empty`. */
    [[nodiscard]] Storage& elements() const { return current(); }
    /** Whether a slot holds no element. */
    [[nodiscard]] bool has_empty_slots() const {
        if constexpr (slotted)
            return !values_->all_filled();
        else
            return false;
    }
    /** How many leading slots hold an element: an index below it needs no other test. */
    [[nodiscard]] std::size_t filled_size() const {
        if constexpr (slotted)
            return values_->filled();
        else
            return size();
    }
    [[nodiscard]] Slot slot(std::size_t index) const {
        if constexpr (slotted)
            return values_->slot(index);
        else
            return Slot::element;
    }
    /** `SlottedVector::fill_next`. */
    [[nodiscard]] bool fill_next() const {
        if constexpr (slotted)
            return values_->fill_next();
        else
            return false;
    }
    /** Says what the slots of `[first, last)` hold, their elements already stored. */
    void set_slots(std::size_t first, std::size_t last, Slot slot) const {
        if constexpr (slotted)
            values_->set_slots(first, last, slot);
    }
    /** Grows the Array to `count` slots, the new ones empty. */
    void grow_empty(std::size_t count, Slot slot = Slot::hole)
        requires std::default_initializable<T>
    {
        if constexpr (slotted)
            values_->grow_empty(count, ArrayStorage<T>::empty(slot), slot);
        else if (count > size())
            changed().resize(count, ArrayStorage<T>::empty(slot));
    }
    /** Reverses the elements in place. */
    void reverse() {
        if constexpr (slotted)
            values_->reverse();
        else {
            std::ranges::reverse(current());
            stored(0, size());
        }
    }
    [[nodiscard]] iterator begin() { return filled().begin(); }
    [[nodiscard]] iterator end() { return counted().end(); }
    [[nodiscard]] const_iterator begin() const { return filled().begin(); }
    [[nodiscard]] const_iterator end() const { return counted().end(); }
    [[nodiscard]] T& operator[](std::size_t index) { return current(index)[index]; }
    [[nodiscard]] const T& operator[](std::size_t index) const { return current(index)[index]; }
    [[nodiscard]] T& at(std::size_t index) { return current(index).at(index); }
    [[nodiscard]] const T& at(std::size_t index) const { return current(index).at(index); }
    [[nodiscard]] T& front() { return current().front(); }
    [[nodiscard]] const T& front() const { return current().front(); }
    [[nodiscard]] T& back() { return current().back(); }
    [[nodiscard]] const T& back() const { return current().back(); }
    void push_back(const T& value) {
        reserve_for_push();
        values_->push_back(value);
    }
    void push_back(T&& value) {
        reserve_for_push();
        values_->push_back(std::move(value));
    }
    void pop_back() { changed().pop_back(); }
    void reserve(std::size_t count) { values_->reserve(count); }
    void append_range(const Array& items, Holes holes = Holes::undefined) {
        if (items.empty())
            return;
        static_cast<void>(changed());
        if (items.has_empty_slots() || identity() == items.identity()) [[unlikely]] {
            append_slots(items, holes);
            return;
        }
        reserve_additional(items.size());
        values_->insert(values_->end(), items.begin(), items.end());
    }
    template <typename... Items> void append_values(Items&&... items) const {
        if constexpr (sizeof...(Items) > 0) {
            static_cast<void>(changed());
            std::array<T, sizeof...(Items)> staged{T(std::forward<Items>(items))...};
            reserve_additional(staged.size());
            for (auto& item : staged)
                values_->push_back(std::move(item));
        }
    }
    void resize(std::size_t count) { changed().resize(count); }
    void clear() { changed().clear(); }
    iterator erase(iterator position) { return changed().erase(position); }
    iterator erase(iterator first, iterator last) { return changed().erase(first, last); }
    template <typename Iterator> iterator insert(iterator position, Iterator first, Iterator last) {
        return changed().insert(position, first, last);
    }
    iterator insert(iterator position, std::initializer_list<T> values) {
        return changed().insert(position, values);
    }

    [[nodiscard]] bool operator==(const Array& other) const { return values_ == other.values_; }
    [[nodiscard]] const void* identity() const { return values_.get(); }
    void gc_trace(const TraceVisitor& visitor) const { visitor(values_); }
    /** Hands the elements an edit in place left in `[first, last)` to the array this one reads them from (`ArrayMirror`), if any. */
    void stored(std::size_t first, std::size_t last) const {
        if constexpr (mirrors)
            if (values_->mirror) [[unlikely]]
                for (std::size_t index = first; index < last; ++index)
                    values_->mirror->write(index, (*values_)[index]);
    }
    /** Refuses an array that reads its elements from another one (`ArrayMirror`): a store through a reference is lost. */
    void require_owned() const { static_cast<void>(changed()); }

private:
    static constexpr bool slotted = requires(Storage& storage) { storage.filled(); };
    /** The slots of `items`, which has empty ones or is this array itself, one by one. */
    BBLITE_NOINLINE void append_slots(const Array& items, Holes holes) {
        const std::size_t count = items.size();
        for (std::size_t index = 0; index < count; ++index) {
            const Slot slot = items.slot(index);
            if (slot == Slot::hole && holes == Holes::skipped)
                continue;
            values_->push_back(T(items[index]));
            if (slot != Slot::element)
                set_slots(size() - 1, size(), holes == Holes::undefined ? Slot::undefined : slot);
        }
    }
    /** The elements, for a reader that takes each slot as one. */
    Storage& filled() const {
        if constexpr (default_is_value_v<T>)
            if (has_empty_slots()) [[unlikely]]
                throw_empty_slot();
        return current();
    }
    // A document's array read as a native one (`ArrayMirror`) reads its
    // elements from it, and is changed through it alone.
    static constexpr bool mirrors = requires(Storage& storage) { storage.mirror; };
    Storage& counted() const {
        if constexpr (mirrors)
            if (values_->mirror) [[unlikely]]
                values_->refresh_size();
        return *values_;
    }
    Storage& current() const {
        if constexpr (mirrors)
            if (values_->mirror) [[unlikely]]
                values_->refresh();
        return *values_;
    }
    Storage& current(std::size_t index) const {
        if constexpr (mirrors)
            if (values_->mirror) [[unlikely]]
                values_->refresh(index);
        return *values_;
    }
    Storage& changed() const {
        if constexpr (mirrors)
            if (values_->mirror) [[unlikely]]
                throw NamedError("TypeError", "Cannot change an array of plain data once the "
                                              "program holds it as an array of its type");
        return *values_;
    }
    template <typename... Args> static std::shared_ptr<Storage> make_storage(Args&&... args) {
        if constexpr (gc_traceable<T>) {
            return make_gc_shared_if<gc_traceable<T>, Storage>(std::forward<Args>(args)...);
        } else {
            return detail::make_recycled_vector<Storage>(
                [&](Storage& storage) { fill_storage(storage, std::forward<Args>(args)...); });
        }
    }
    // A recycled vector is filled in place, keeping its capacity.
    static void fill_storage(Storage&) {}
    static void fill_storage(Storage& storage, std::initializer_list<T> values) {
        storage.assign(values);
    }
    static void fill_storage(Storage& storage, std::size_t count) { storage.resize(count); }
    static void fill_storage(Storage& storage, std::size_t count, const T& value) {
        storage.assign(count, value);
    }
    template <typename Iterator>
    static void fill_storage(Storage& storage, Iterator first, Iterator last) {
        storage.assign(first, last);
    }
    // A JavaScript array literal that then grows a few elements -- the
    // per-face corner and light lists a voxel mesher builds -- would
    // otherwise pay std::vector's 1, 2, 3, 4 growth ladder: one heap
    // allocation per push for the first four pushes. Start at a small
    // fixed capacity instead, so a short-lived list is one allocation.
    static constexpr std::size_t initial_push_capacity = SlottedVector<T>::initial_capacity;
    void reserve_additional(std::size_t extra) const {
        const std::size_t size = values_->size();
        const std::size_t max_size = values_->max_size();
        const std::size_t needed = extra > max_size - size ? max_size : size + extra;
        const std::size_t cap = values_->capacity();
        if (needed > cap) {
            const std::size_t grown =
                cap == 0 ? initial_push_capacity : (cap > max_size / 2u ? max_size : cap * 2u);
            values_->reserve(needed > grown ? needed : grown);
        }
    }
    void reserve_for_push() {
        static_cast<void>(changed());
        // A SlottedVector grows so by itself.
        if constexpr (!slotted)
            if (values_->capacity() == 0)
                values_->reserve(initial_push_capacity);
    }

    std::shared_ptr<Storage> values_;
};
namespace gc {
template <typename T> struct Traceable<Array<T>> : Traceable<T> {};
} // namespace gc

template <typename T, typename Iterable>
[[nodiscard]] inline Array<T> array_from_iterable(const Iterable& values) {
    if constexpr (std::is_same_v<decltype(values.begin()), decltype(values.end())>) {
        return Array<T>(values.begin(), values.end());
    } else {
        Array<T> result;
        for (const auto& value : values)
            result.push_back(value);
        return result;
    }
}

template <typename T, typename Iterable, typename Transform>
[[nodiscard]] inline Array<T> array_from_iterable(const Iterable& values, Transform transform) {
    Array<T> result;
    if constexpr (requires { values.size(); })
        result.reserve(values.size());
    for (const auto& value : values)
        result.push_back(transform(value));
    return result;
}

/** Appends the elements of `values`: a spread's, unless `holes` says what else becomes of its holes. */
template <typename T, typename Iterable>
inline void array_append(Array<T>& target, const Iterable& values, Holes holes = Holes::undefined) {
    // A spread of itself appends the elements it held before.
    if constexpr (std::is_same_v<Iterable, Array<T>>) {
        target.append_range(values, holes);
        return;
    }
    if constexpr (std::is_same_v<decltype(values.begin()), decltype(values.end())>) {
        target.insert(target.end(), values.begin(), values.end());
    } else {
        for (const auto& value : values)
            target.push_back(value);
    }
}

namespace detail {
/** The leading slots of an array known to hold an element: every one but an Array's with an empty slot. */
template <typename Values> [[nodiscard]] inline std::size_t filled_size(const Values& values) {
    if constexpr (requires { values.filled_size(); })
        return values.filled_size();
    else
        return values.size();
}
} // namespace detail

/** Whether an array has an element at `index`: neither past its end nor in an empty slot. */
template <typename Values>
[[nodiscard]] inline bool slot_reads(const Values& values, std::size_t index) {
    if (index < detail::filled_size(values)) [[likely]]
        return true;
    if constexpr (requires { values.elements().late_element(index); })
        return values.has_empty_slots() && values.elements().late_element(index);
    else
        return false;
}

/** Whether the slot `index` within an array holds an element. */
template <typename Values>
[[nodiscard]] inline bool slot_holds(const Values& values, std::size_t index) {
    if constexpr (requires { values.elements().late_element(index); })
        return !values.has_empty_slots() || values.elements().late_element(index);
    else
        return true;
}

/**
 * The element of a slot within an Array: an empty one is refused where the
 * element type's default is a value, or `Refuses` says its absence is null.
 */
template <bool Refuses = false, typename T>
[[nodiscard]] inline const T& array_item(const Array<T>& values, std::size_t index) {
    if constexpr (Refuses || default_is_value_v<T>)
        if (!slot_holds(values, index)) [[unlikely]]
            throw_empty_slot();
    return values[index];
}

/** The Array itself, or a copy without its holes where it has some. */
template <typename T> [[nodiscard]] inline Array<T> array_without_holes(const Array<T>& values) {
    if (!values.has_empty_slots()) [[likely]]
        return values;
    Array<T> dense;
    dense.append_range(values, Holes::skipped);
    return dense;
}

/** Appends `project` of each element of `values`, its empty slots as `holes` says. */
template <typename T, typename Source, typename Project>
inline void array_append_projected(Array<T>& target, const Array<Source>& values, Project&& project,
                                   Holes holes = Holes::undefined) {
    const std::size_t count = values.size();
    for (std::size_t index = 0; index < count; ++index) {
        const Slot slot = values.slot(index);
        if (slot == Slot::element)
            target.push_back(project(values[index]));
        else if (slot == Slot::undefined || holes != Holes::skipped)
            target.grow_empty(target.size() + 1,
                              holes == Holes::undefined ? Slot::undefined : slot);
    }
}

/**
 * An array literal with spreads, its items added in the order of the calls:
 * each call completes before the next one's arguments evaluate.
 */
template <typename T> class ArrayLiteral {
public:
    ArrayLiteral&& with(T value) && {
        array_.push_back(std::move(value));
        return std::move(*this);
    }
    template <typename Iterable> ArrayLiteral&& spread(const Iterable& values) && {
        array_append(array_, values);
        return std::move(*this);
    }
    template <typename Source, typename Project>
    ArrayLiteral&& spread(const Array<Source>& values, Project&& project) && {
        array_append_projected(array_, values, std::forward<Project>(project));
        return std::move(*this);
    }
    [[nodiscard]] Array<T> made() && { return std::move(array_); }

private:
    Array<T> array_;
};

/**
 * The slot an indexed write fills in an Array whose element type has no
 * default value (an event reference): it replaces an element or appends one
 * at the end. A write further past the end would leave holes that no value
 * of the type represents, and throws.
 */
template <typename T> class ArrayAppendSlot {
public:
    ArrayAppendSlot(Array<T>& target, std::size_t index) : target_(target), index_(index) {}
    ArrayAppendSlot& operator=(T value) {
        if (index_ < target_.size())
            target_[index_] = std::move(value);
        else if (index_ == target_.size())
            target_.push_back(std::move(value));
        else
            throw std::runtime_error("This Array cannot hold holes: write its elements in order.");
        return *this;
    }

private:
    Array<T>& target_;
    std::size_t index_;
};

namespace detail {
/** The slot of an indexed write that is empty, at the end of an Array or past it, those between left empty: off the path of an overwrite. */
template <typename T> BBLITE_NOINLINE T& grown_slot(Array<T>& target, std::size_t index) {
    if (index < target.size()) {
        target.set_slots(index, index + 1, Slot::element);
        return target[index];
    }
    // The sentinel `array_index` maps every unrepresentable double to.
    // Without this refusal `index + 1` wraps to 0 and silently truncates
    // the array.
    if (index == std::numeric_limits<std::size_t>::max())
        throw std::runtime_error("Array index write out of range.");
    if (index > target.size()) [[unlikely]]
        target.grow_empty(index);
    target.push_back(T());
    return target[index];
}
} // namespace detail

/** JavaScript indexed writes grow an Array: one past the end leaves holes. */
template <typename T>
[[nodiscard]] inline decltype(auto) array_index_write(Array<T>& target, std::size_t index) {
    if constexpr (!std::default_initializable<T>) {
        return ArrayAppendSlot<T>(target, index);
    } else {
        target.require_owned();
        if (index < target.filled_size()) [[likely]]
            return target[index];
        return detail::grown_slot(target, index);
    }
}

/**
 * A prototype object `Object.getPrototypeOf` answers with: an identity that compares. Every
 * object, array and primitive has its kind's in a program that gives no object another one.
 */
enum class Prototype : std::uint8_t { object, array, string, number, boolean };

/** A value asserted to a class it is no instance of: TypeError, as a private member read throws. */
template <typename T = void> [[noreturn]] T throw_not_an_instance() {
    throw NamedError("TypeError", "Value is not an instance of the asserted class");
}

template <typename T> inline constexpr bool is_ref_v = false;
template <typename T> inline constexpr bool is_ref_v<Ref<T>> = true;

/** Whether `T` is one of the union `Variant`'s members. */
template <typename T, typename Variant> inline constexpr bool is_alternative_v = false;
template <typename T, typename... Members>
inline constexpr bool is_alternative_v<T, std::variant<Members...>> =
    (std::is_same_v<T, Members> || ...);

template <typename T> class Nullable {
public:
    Nullable() = default;
    Nullable(std::nullopt_t) {}
    // An empty reference is no object: a Map slot or record field holding
    // none reads as absent, never as a present null.
    Nullable(const T& value) {
        if (present(value))
            owned_.emplace(value);
    }
    Nullable(T&& value) {
        if (present(value))
            owned_.emplace(std::move(value));
    }
    template <typename U>
        requires(!std::is_same_v<std::remove_cvref_t<U>, Nullable> &&
                 std::is_constructible_v<T, U &&>)
    Nullable(U&& value) : owned_(std::in_place, std::forward<U>(value)) {}

    [[nodiscard]] static Nullable reference(T& value) {
        Nullable result;
        result.reference_ = &value;
        return result;
    }
    /** An iterator yield is present even when its value is an empty reference. */
    [[nodiscard]] static Nullable yielded(T value) {
        Nullable result;
        result.owned_.emplace(std::move(value));
        return result;
    }

    [[nodiscard]] bool has_value() const { return reference_ != nullptr || owned_.has_value(); }
    [[nodiscard]] T& value() {
        if (reference_)
            return *reference_;
        return require_owned(*this);
    }
    [[nodiscard]] const T& value() const {
        if (reference_)
            return *reference_;
        return require_owned(*this);
    }
    [[nodiscard]] T& operator*() { return value(); }
    [[nodiscard]] const T& operator*() const { return value(); }
    [[nodiscard]] T* operator->() { return &value(); }
    [[nodiscard]] const T* operator->() const { return &value(); }
    explicit operator bool() const { return has_value(); }
    [[nodiscard]] std::optional<T> to_optional() const {
        return has_value() ? std::optional<T>{value()} : std::nullopt;
    }
    template <typename U> [[nodiscard]] T value_or(U&& fallback) const {
        return has_value() ? value() : T(std::forward<U>(fallback));
    }
    [[nodiscard]] bool operator==(const Nullable& other) const
        requires requires(const T& left, const T& right) { left == right; }
    {
        return has_value() == other.has_value() && (!has_value() || value() == other.value());
    }
    /** Whether this holds a value equal to `other`, of any type a `T` compares with. */
    template <typename U>
        requires(!std::same_as<U, Nullable> &&
                 requires(const T& left, const U& right) { left == right; })
    [[nodiscard]] bool operator==(const U& other) const {
        return has_value() && value() == other;
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(owned_); }

    Nullable& operator=(std::nullopt_t) {
        reference_ = nullptr;
        owned_.reset();
        return *this;
    }
    Nullable& operator=(const T& value) {
        reference_ = nullptr;
        if (present(value))
            owned_ = value;
        else
            owned_.reset();
        return *this;
    }
    Nullable& operator=(T&& value) {
        reference_ = nullptr;
        if (present(value))
            owned_ = std::move(value);
        else
            owned_.reset();
        return *this;
    }
    template <typename U>
        requires(!std::is_same_v<std::remove_cvref_t<U>, Nullable> &&
                 std::is_constructible_v<T, U &&>)
    Nullable& operator=(U&& value) {
        reference_ = nullptr;
        owned_.emplace(std::forward<U>(value));
        return *this;
    }

private:
    static bool present([[maybe_unused]] const T& value) {
        if constexpr (is_ref_v<T>)
            return static_cast<bool>(value);
        else
            return true;
    }
    /** JavaScript refuses a property read through null or undefined. */
    template <typename Self> static auto& require_owned(Self& self) {
        if (!self.owned_)
            throw_nullish_access();
        return *self.owned_;
    }

    T* reference_ = nullptr;
    std::optional<T> owned_;
};
namespace gc {
template <typename T> struct Traceable<Nullable<T>> : Traceable<T> {};
} // namespace gc

/**
 * A slot that tells JavaScript's two absent values apart where the program
 * observes the difference: `undefined` until it is defined, then its value,
 * whose own empty state is `null`.
 */
template <typename T> class Tagged {
public:
    Tagged() = default;
    Tagged(T value, bool defined) : value_(std::move(value)), defined_(defined) {}
    [[nodiscard]] const T& value() const { return value_; }
    [[nodiscard]] bool defined() const { return defined_; }
    void gc_trace(const TraceVisitor& visitor) const { visitor(value_); }

private:
    T value_{};
    bool defined_ = false;
};
namespace gc {
template <typename T> struct Traceable<Tagged<T>> : Traceable<T> {};
} // namespace gc

template <typename T> struct IsNullable : std::false_type {};
template <typename T> struct IsNullable<Nullable<T>> : std::true_type {};
template <typename T> struct IsOptional : std::false_type {};
template <typename T> struct IsOptional<std::optional<T>> : std::true_type {};

/**
 * Own the JavaScript value selected by a borrowed native expression.
 * Nullable snapshots own the selected value, not a borrowed Map slot.
 */
template <typename T>
    requires(!IsNullable<std::remove_cvref_t<T>>::value)
[[nodiscard]] std::remove_cvref_t<T> snapshot_value(T&& value) {
    return std::forward<T>(value);
}
template <typename T> [[nodiscard]] Nullable<T> snapshot_value(const Nullable<T>& value) {
    return value.has_value() ? Nullable<T>{*value} : Nullable<T>{};
}

/**
 * A value the source proves present (`x!`, a read under its own presence
 * guard). JavaScript throws reading through null or undefined; an absent
 * value refuses by name, never dereferencing empty storage.
 */
template <typename Storage>
    requires IsNullable<std::remove_cvref_t<Storage>>::value ||
             IsOptional<std::remove_cvref_t<Storage>>::value
[[nodiscard]] decltype(auto) present(Storage&& value) {
    if (!value.has_value())
        throw_nullish_access();
    return *std::forward<Storage>(value);
}

[[nodiscard]] inline std::u16string string_code_units(const std::string& value);
[[nodiscard]] inline std::string string_from_code_units(const std::u16string& units);

/** JavaScript GetSubstitution for a string or RegExp match over UTF-16 units. */
[[nodiscard]] inline std::u16string match_substitution(const std::u16string& input,
                                                       std::size_t position, std::size_t length,
                                                       const std::u16string& pattern,
                                                       const std::wsmatch* groups = nullptr) {
    const std::size_t captures = groups ? groups->size() - 1 : 0;
    std::u16string output;
    for (std::size_t index = 0; index < pattern.size(); ++index) {
        const char16_t unit = pattern[index];
        if (unit != u'$' || index + 1 >= pattern.size()) {
            output.push_back(unit);
            continue;
        }
        const char16_t next = pattern[index + 1];
        if (next == u'$') {
            output.push_back(u'$');
            ++index;
        } else if (next == u'&') {
            output.append(input, position, length);
            ++index;
        } else if (next == u'`') {
            output.append(input, 0, position);
            ++index;
        } else if (next == u'\'') {
            const auto tail = std::min(position + length, input.size());
            output.append(input, tail, input.size() - tail);
            ++index;
        } else if (next >= u'0' && next <= u'9') {
            const std::size_t one = static_cast<std::size_t>(next - u'0');
            const bool two_digits = index + 2 < pattern.size() && pattern[index + 2] >= u'0' &&
                                    pattern[index + 2] <= u'9';
            const std::size_t both =
                two_digits ? one * 10 + static_cast<std::size_t>(pattern[index + 2] - u'0') : 0;
            const std::size_t group = two_digits && both >= 1 && both <= captures ? both : one;
            if (group < 1 || group > captures) {
                output.push_back(unit);
                continue;
            }
            if (const auto& capture = (*groups)[group]; capture.matched)
                output.append(capture.first, capture.second);
            index += group == both && two_digits ? 2 : 1;
        } else {
            output.push_back(unit);
        }
    }
    return output;
}

/** A replacement receives owned captures; unmatched groups remain undefined. */
struct RegExpReplacement {
    std::vector<Nullable<std::string>> groups;
    double offset = 0;
    const std::string& input;

    template <typename T> [[nodiscard]] Nullable<T> argument(std::size_t index) const {
        const auto convert = []<typename V>(const V& value) -> Nullable<T> {
            if constexpr (std::is_constructible_v<T, V>)
                return T(value);
            else
                throw std::runtime_error(
                    "RegExp callback argument does not match its declared type.");
        };
        if (index < groups.size()) {
            if (!groups[index])
                return std::nullopt;
            return convert(*groups[index]);
        } else if (index == groups.size()) {
            return convert(offset);
        } else if (index == groups.size() + 1) {
            return convert(input);
        } else
            return std::nullopt;
    }
};

/**
 * RegExp aliases share their expression and lastIndex, measured in UTF-16 units.
 * A `unicode` expression is the compiler's rewrite of a `u` pattern over UTF-16
 * units, each atom consuming whole code points: matches start at code point
 * boundaries and an empty match advances by one code point.
 *
 * Capture lists hold `Group`: `Nullable<std::string>` keeps an unmatched capture
 * undefined, as JavaScript does; `std::string` serves a site whose pattern
 * leaves no capture unmatched, and refuses one that is.
 */
class RegExp {
public:
    RegExp() = default;
    RegExp(std::string source, bool global, bool ignore_case, bool unicode = false)
        : state_(std::make_shared<State>(source, global, ignore_case, unicode)) {}

    [[nodiscard]] explicit operator bool() const { return static_cast<bool>(state_); }
    [[nodiscard]] const void* get() const { return state_.get(); }
    [[nodiscard]] const void* identity() const { return state_.get(); }
    friend bool operator==(const RegExp& left, const RegExp& right) {
        return left.state_ == right.state_;
    }

    [[nodiscard]] double& last_index() const { return state().last_index; }

    template <typename Group = std::string>
    [[nodiscard]] Nullable<Array<Group>> exec(const std::string& input) const {
        const auto units = wide(input);
        const auto requested = state().global && !std::isnan(last_index())
                                   ? std::max(0.0, std::trunc(last_index()))
                                   : 0.0;
        if (requested > static_cast<double>(units.size())) {
            if (state().global)
                last_index() = 0.0;
            return std::nullopt;
        }
        const auto start = static_cast<std::size_t>(requested);
        std::wsmatch match;
        const auto position = search(units, start, match);
        if (!position) {
            if (state().global)
                last_index() = 0.0;
            return std::nullopt;
        }
        if (state().global) {
            last_index() = static_cast<double>(*position + match.length());
        }
        return captures<Group>(match);
    }

    /** String.prototype[Symbol.split]: pieces between matches, each match's captures after its piece. */
    template <typename Group = std::string>
    [[nodiscard]] Array<Group> split(const std::string& input) const {
        Array<Group> result;
        const auto units = wide(input);
        std::wsmatch match;
        if (units.empty()) {
            if (!match_at(units, 0, match))
                result.push_back(Group(input));
            return result;
        }
        std::size_t previous = 0;
        for (std::size_t position = 0; position < units.size();) {
            // The first sticky match at or after `position` is the leftmost match there.
            const auto found = search(units, position, match);
            if (!found || *found >= units.size())
                break;
            position = *found;
            const auto end =
                std::min(position + static_cast<std::size_t>(match.length()), units.size());
            if (end == previous) {
                position = advance(units, position);
                continue;
            }
            result.push_back(Group(narrow(units.substr(previous, position - previous))));
            for (std::size_t index = 1; index < match.size(); ++index)
                result.push_back(capture<Group>(match[index], index));
            previous = end;
            position = end;
        }
        result.push_back(Group(narrow(units.substr(previous))));
        return result;
    }

    template <typename Group = std::string>
    [[nodiscard]] Nullable<Array<Group>> match(const std::string& input) const {
        if (!state().global) {
            // A non-global match is exec from the start; lastIndex is untouched.
            std::wsmatch found;
            const auto units = wide(input);
            if (!search(units, 0, found))
                return std::nullopt;
            return captures<Group>(found);
        }
        Array<Group> result;
        const auto units = wide(input);
        if (state().global)
            last_index() = 0.0;
        std::size_t start = 0;
        std::wsmatch found;
        while (start <= units.size()) {
            const auto position = search(units, start, found);
            if (!position)
                break;
            result.push_back(Group(narrow(found.str())));
            start = *position + static_cast<std::size_t>(found.length());
            if (found.length() == 0)
                start = advance(units, start);
        }
        return result.empty() ? Nullable<Array<Group>>(std::nullopt)
                              : Nullable<Array<Group>>(std::move(result));
    }

    template <typename Group = std::string>
    [[nodiscard]] Array<Array<Group>> match_all(const std::string& input) const {
        if (!state().global) {
            throw NamedError("TypeError", "String.matchAll requires a global RegExp.");
        }
        Array<Array<Group>> result;
        const auto units = wide(input);
        const auto requested =
            std::isnan(last_index()) ? 0.0 : std::max(0.0, std::trunc(last_index()));
        if (requested > static_cast<double>(units.size()))
            return result;
        std::size_t start = static_cast<std::size_t>(requested);
        std::wsmatch found;
        while (start <= units.size()) {
            const auto position = search(units, start, found);
            if (!position)
                break;
            result.push_back(captures<Group>(found));
            start = *position + static_cast<std::size_t>(found.length());
            if (found.length() == 0)
                start = advance(units, start);
        }
        return result;
    }

    [[nodiscard]] std::string replace(const std::string& input,
                                      const std::string& replacement) const {
        const auto pattern = string_code_units(replacement);
        const auto units = string_code_units(input);
        std::u16string output;
        std::size_t consumed = 0;
        for_each_replacement_match(units, [&](std::size_t position, const std::wsmatch& match) {
            const auto length = static_cast<std::size_t>(match.length());
            output.append(units, consumed, position - consumed);
            output += match_substitution(units, position, length, pattern, &match);
            // NOLINTNEXTLINE(clang-analyzer-deadcode.DeadStores): read by subsequent matches and trailing append.
            consumed = position + length;
        });
        output.append(units, consumed);
        return string_from_code_units(output);
    }

    template <typename Callback>
    [[nodiscard]] std::string replace_with(const std::string& input, Callback&& callback,
                                           bool require_global = false) const {
        if (require_global && !state().global)
            throw NamedError("TypeError", "String.replaceAll requires a global RegExp.");
        // Collect before invoking any callback: callback effects cannot change the match list.
        const auto units = string_code_units(input);
        std::vector<RegExpReplacement> matches;
        for_each_replacement_match(units, [&](std::size_t position, const std::wsmatch& match) {
            RegExpReplacement result{{}, static_cast<double>(position), input};
            result.groups.reserve(match.size());
            for (const auto& group : match)
                result.groups.push_back(group.matched ? Nullable<std::string>(narrow(group.str()))
                                                      : std::nullopt);
            matches.push_back(std::move(result));
        });
        std::u16string output;
        std::size_t end = 0;
        for (const auto& match : matches) {
            const auto position = static_cast<std::size_t>(match.offset);
            output.append(units, end, position - end);
            output += string_code_units(callback(match));
            end = position + string_code_units(*match.groups[0]).size();
        }
        output.append(units, end, units.size() - end);
        return string_from_code_units(output);
    }

    [[nodiscard]] bool test(const std::string& input) const { return exec(input).has_value(); }

private:
    static std::wstring wide(const std::string& input) {
        const auto units = string_code_units(input);
        return {units.begin(), units.end()};
    }
    static std::string narrow(const std::wstring& input) {
        return string_from_code_units({input.begin(), input.end()});
    }
    static bool lead_surrogate(wchar_t unit) { return unit >= 0xD800 && unit <= 0xDBFF; }
    static bool trail_surrogate(wchar_t unit) { return unit >= 0xDC00 && unit <= 0xDFFF; }
    struct State {
        std::wregex expression;
        bool global;
        bool unicode;
        double last_index = 0;
        State(const std::string& source, bool global_, bool ignore_case, bool unicode_)
            : expression(wide(source), ignore_case ? std::regex_constants::ECMAScript |
                                                         std::regex_constants::icase
                                                   : std::regex_constants::ECMAScript),
              global(global_), unicode(unicode_) {}
    };
    std::shared_ptr<State> state_;

    /** One capture as `Group`; a string-typed site refuses an unmatched one. */
    template <typename Group>
    static Group capture(const std::wssub_match& group, std::size_t index) {
        if (group.matched)
            return Group(narrow(group.str()));
        if constexpr (std::is_same_v<Group, std::string>)
            throw std::runtime_error("RegExp capture " + std::to_string(index) +
                                     " did not participate in the match; reading it as a string "
                                     "is not represented.");
        else
            return Group{};
    }

    template <typename Group> static Array<Group> captures(const std::wsmatch& match) {
        Array<Group> groups;
        groups.reserve(match.size());
        for (std::size_t index = 0; index < match.size(); ++index)
            groups.push_back(capture<Group>(match[index], index));
        return groups;
    }

    [[nodiscard]] State& state() const {
        if (!state_)
            throw_nullish_access();
        return *state_;
    }

    /** AdvanceStringIndex: one code point in unicode mode, one unit otherwise. */
    std::size_t advance(const std::wstring& input, std::size_t index) const {
        return state().unicode && index + 1 < input.size() && lead_surrogate(input[index]) &&
                       trail_surrogate(input[index + 1])
                   ? index + 2
                   : index + 1;
    }

    /** A match starting exactly at `position`. */
    bool match_at(const std::wstring& input, std::size_t position, std::wsmatch& match) const {
        const auto flags = (position == 0 ? std::regex_constants::match_default
                                          : std::regex_constants::match_prev_avail) |
                           std::regex_constants::match_continuous;
        return std::regex_search(input.cbegin() + static_cast<std::ptrdiff_t>(position),
                                 input.cend(), match, state().expression, flags);
    }

    /** The first match at or after `start`, as its UTF-16 index. */
    std::optional<std::size_t> search(const std::wstring& input, std::size_t start,
                                      std::wsmatch& match) const {
        if (!state().unicode) {
            const auto flags = start == 0 ? std::regex_constants::match_default
                                          : std::regex_constants::match_prev_avail;
            if (!std::regex_search(input.cbegin() + static_cast<std::ptrdiff_t>(start),
                                   input.cend(), match, state().expression, flags))
                return std::nullopt;
            return start + static_cast<std::size_t>(match.position());
        }
        // A start inside a surrogate pair begins at the pair, as V8 reads lastIndex.
        if (start > 0 && start < input.size() && trail_surrogate(input[start]) &&
            lead_surrogate(input[start - 1]))
            --start;
        for (std::size_t position = start; position <= input.size();
             position = advance(input, position))
            if (match_at(input, position, match))
                return position;
        return std::nullopt;
    }

    template <typename Visit>
    void for_each_replacement_match(const std::u16string& input, Visit&& visit) const {
        const std::wstring units(input.begin(), input.end());
        if (state().global)
            last_index() = 0.0;
        std::size_t start = 0;
        std::wsmatch match;
        while (start <= units.size()) {
            const auto position = search(units, start, match);
            if (!position)
                break;
            visit(*position, match);
            if (!state().global)
                break;
            start = *position + static_cast<std::size_t>(match.length());
            if (match.length() == 0)
                start = advance(units, start);
        }
    }
};

/**
 * JavaScript unions flatten null and undefined. Map.get therefore returns
 * one Nullable<T> when the stored value is already Nullable<T>, rather than
 * the C++-mechanical Nullable<Nullable<T>>.
 */
template <typename V> struct MapGetResult {
    using Type = Nullable<V>;

    [[nodiscard]] static Type missing() { return {}; }
    [[nodiscard]] static Type found(V& value) { return Type::reference(value); }
};

template <typename T> struct MapGetResult<Nullable<T>> {
    using Type = Nullable<T>;

    [[nodiscard]] static Type missing() { return {}; }
    [[nodiscard]] static Type found(Nullable<T>& value) {
        return value.has_value() ? Type::reference(*value) : Type{};
    }
};

/**
 * A nullable JavaScript object is already an empty/shared reference. The
 * lookup hands back a reference into the map's own slot, as the Nullable
 * arm above already does for plain values: a caller that keeps the object
 * copies it into a typed local, while an optional chain that reads one
 * field and drops it -- `defs[id]?.flag`, the hottest lookup a block
 * registry serves -- binds the reference and pays no refcount traffic.
 * The slot is a list node, so the reference outlives every insertion.
 */
namespace detail {
/**
 * The empty reference a missed lookup hands back. Constant-initialized at
 * namespace scope, so a miss -- an absent registry id read in a hot loop --
 * reads it without the guard a function-local static checks on every call.
 */
template <typename T> inline constinit const Ref<T> empty_ref{};
template <typename Signature> inline const Callback<Signature> empty_callback{};
template <typename Table> inline const GenericCallback<Table> empty_generic_callback{};
} // namespace detail

template <typename T> struct MapGetResult<Ref<T>> {
    using Type = const Ref<T>&;

    [[nodiscard]] static Type missing() { return detail::empty_ref<T>; }
    [[nodiscard]] static Type found(Ref<T>& value) { return value; }
};

/** Stored callbacks carry absence in their empty function identity. */
template <typename R, typename... Args> struct MapGetResult<Callback<R(Args...)>> {
    using Type = const Callback<R(Args...)>&;

    [[nodiscard]] static Type missing() { return detail::empty_callback<R(Args...)>; }
    [[nodiscard]] static Type found(Callback<R(Args...)>& value) { return value; }
};

template <typename Table> struct MapGetResult<GenericCallback<Table>> {
    using Type = const GenericCallback<Table>&;

    [[nodiscard]] static Type missing() { return detail::empty_generic_callback<Table>; }
    [[nodiscard]] static Type found(GenericCallback<Table>& value) { return value; }
};

/** An unmapped arguments object owns indexed values independently of the rest array. */
template <typename T> class Arguments {
public:
    using Result = std::remove_cvref_t<typename MapGetResult<T>::Type>;
    Arguments() = default;
    explicit Arguments(const Array<T>& values) : values_(values.begin(), values.end()) {}
    [[nodiscard]] double length() const { return static_cast<double>(values_.size()); }
    [[nodiscard]] Result get(double index) const;
    [[nodiscard]] bool operator==(const Arguments& other) const { return values_ == other.values_; }
    [[nodiscard]] const void* identity() const { return values_.identity(); }
    void gc_trace(const TraceVisitor& visitor) const { visitor(values_); }

private:
    Array<T> values_;
};
namespace gc {
template <typename T> struct Traceable<Arguments<T>> : Traceable<T> {};
} // namespace gc

/** ToNumber of a number or an absent value held natively: undefined (an empty optional) is NaN, null zero. */
[[nodiscard]] inline double held_number(Undefined) noexcept {
    return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] inline double held_number(Null) noexcept { return 0.0; }
template <typename T>
    requires std::is_arithmetic_v<T>
[[nodiscard]] double held_number(T value) noexcept {
    return static_cast<double>(value);
}
template <typename T> [[nodiscard]] double held_number(const std::optional<T>& value) noexcept {
    return value ? held_number(*value) : held_number(Undefined{});
}
template <typename... T> [[nodiscard]] double held_number(const std::variant<T...>& value) {
    return std::visit([](const auto& held) { return held_number(held); }, value);
}

/**
 * Stable insertion-order iteration for JavaScript Map and Set.
 *
 * JavaScript permits the current entry to be deleted during `for...of` and
 * visits entries appended before the iterator reaches the end. A list keeps
 * nodes stable while the active bit retains a deleted current node until an
 * iterator has safely advanced past it.
 */
template <typename T> struct InsertionOrderedSlot {
    T value;
    bool active = true;
    void gc_trace(const TraceVisitor& visitor) const { visitor(value); }
};

template <typename T> struct InsertionOrderedStorage {
    using Slot = InsertionOrderedSlot<T>;
    using Slots = std::list<Slot, NodeAllocator<Slot, Slot>>;

    void sweep_deleted() {
        for (auto entry = entries.begin(); entry != entries.end();) {
            entry = entry->active ? std::next(entry) : entries.erase(entry);
        }
    }

    NodePool<Slot> nodes;
    Slots entries{NodeAllocator<Slot, Slot>(nodes)};
    std::size_t iterator_count = 0;
    gc::Node* allocation = nullptr;
    void gc_bind_node(gc::Node* node) noexcept { allocation = node; }
};

template <typename T, bool IsConst> class InsertionOrderedIterator {
private:
    using Storage = InsertionOrderedStorage<T>;
    using Slots = typename Storage::Slots;
    using BaseIterator =
        std::conditional_t<IsConst, typename Slots::const_iterator, typename Slots::iterator>;

public:
    using iterator_category = std::forward_iterator_tag;
    using value_type = T;
    using difference_type = std::ptrdiff_t;
    using reference = std::conditional_t<IsConst, const T&, T&>;
    using pointer = std::conditional_t<IsConst, const T*, T*>;

    InsertionOrderedIterator(std::shared_ptr<Storage> storage, BaseIterator current,
                             BaseIterator end)
        : storage_(std::move(storage)), allocation_(storage_->allocation), current_(current),
          end_(end) {
        ++storage_->iterator_count;
        skip_deleted();
    }
    InsertionOrderedIterator(const InsertionOrderedIterator& other)
        : storage_(other.storage_), allocation_(other.allocation_), current_(other.current_),
          end_(other.end_) {
        if (storage_ && storage_alive())
            ++storage_->iterator_count;
    }
    InsertionOrderedIterator(InsertionOrderedIterator&& other) noexcept
        : storage_(std::move(other.storage_)), allocation_(other.allocation_),
          current_(other.current_), end_(other.end_) {}
    InsertionOrderedIterator& operator=(const InsertionOrderedIterator& other) {
        if (this == &other)
            return *this;
        release();
        storage_ = other.storage_;
        allocation_ = other.allocation_;
        current_ = other.current_;
        end_ = other.end_;
        if (storage_ && storage_alive())
            ++storage_->iterator_count;
        return *this;
    }
    InsertionOrderedIterator& operator=(InsertionOrderedIterator&& other) noexcept {
        if (this == &other)
            return *this;
        release();
        storage_ = std::move(other.storage_);
        allocation_ = other.allocation_;
        current_ = other.current_;
        end_ = other.end_;
        return *this;
    }
    ~InsertionOrderedIterator() { release(); }

    [[nodiscard]] reference operator*() const { return current_->value; }
    [[nodiscard]] pointer operator->() const { return std::addressof(current_->value); }
    InsertionOrderedIterator& operator++() {
        ++current_;
        skip_deleted();
        return *this;
    }
    InsertionOrderedIterator operator++(int) {
        InsertionOrderedIterator previous = *this;
        ++(*this);
        return previous;
    }
    [[nodiscard]] bool operator==(const InsertionOrderedIterator& other) const {
        return current_ == other.current_;
    }
    [[nodiscard]] bool operator!=(const InsertionOrderedIterator& other) const {
        return !(*this == other);
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(storage_); }

private:
    [[nodiscard]] bool storage_alive() const { return !allocation_ || allocation_->payload_alive; }
    void release() {
        if (!storage_)
            return;
        // Cycle collection may already have destroyed the storage payload.
        // This iterator's shared owner still keeps its control node alive.
        if (!storage_alive()) {
            storage_.reset();
            return;
        }
        assert(storage_->iterator_count > 0);
        --storage_->iterator_count;
        if (storage_->iterator_count == 0) {
            storage_->sweep_deleted();
        }
        storage_.reset();
    }
    void skip_deleted() {
        while (current_ != end_ && !current_->active)
            ++current_;
    }

    std::shared_ptr<Storage> storage_;
    gc::Node* allocation_ = nullptr;
    BaseIterator current_;
    BaseIterator end_;
};

// Insertion-ordered JavaScript Map and Set containers.
namespace detail {
template <typename T> inline constexpr bool is_variant_v = false;
template <typename... T> inline constexpr bool is_variant_v<std::variant<T...>> = true;

template <typename T> inline constexpr bool is_pair_v = false;
template <typename First, typename Second>
inline constexpr bool is_pair_v<std::pair<First, Second>> = true;

template <typename T> inline constexpr bool is_tagged_v = false;
template <typename T> inline constexpr bool is_tagged_v<Tagged<T>> = true;

/** A number key's hash under SameValueZero: every NaN is one key and -0 is the +0 key. */
[[nodiscard]] inline std::size_t number_key_hash(double value) noexcept {
    if (std::isnan(value)) [[unlikely]]
        value = std::numeric_limits<double>::quiet_NaN();
    else
        value += 0.0; // -0 + 0 is +0
    return static_cast<std::size_t>(std::bit_cast<std::uint64_t>(value));
}

/**
 * SameValue, with `SignedZeros`, or SameValueZero, the key equality of
 * JavaScript Map and Set: NaN is NaN, and -0 is +0 only under SameValueZero.
 * A short string -- a chunk coordinate, an id -- compares inline; the
 * library's variable-length compare is a call that costs more than such a
 * key's bytes.
 */
template <bool SignedZeros, typename T>
[[nodiscard]] bool same_value_as(const T& left, const T& right) {
    if constexpr (std::is_floating_point_v<T>) {
        if constexpr (SignedZeros) {
            if (left == T{} && right == T{})
                return std::signbit(left) == std::signbit(right);
        }
        return left == right || (std::isnan(left) && std::isnan(right));
    } else if constexpr (std::is_same_v<T, std::string>) {
        const std::size_t size = left.size();
        if (size != right.size())
            return false;
        constexpr std::size_t short_key = 16;
        if (size > short_key)
            return std::memcmp(left.data(), right.data(), size) == 0;
        for (std::size_t index = 0; index < size; ++index) {
            if (left[index] != right[index])
                return false;
        }
        return true;
    } else if constexpr (IsNullable<T>::value) {
        return left.has_value() == right.has_value() &&
               (!left.has_value() || same_value_as<SignedZeros>(*left, *right));
    } else if constexpr (is_tagged_v<T>) {
        return left.defined() == right.defined() &&
               (!left.defined() || same_value_as<SignedZeros>(left.value(), right.value()));
    } else if constexpr (is_variant_v<T>) {
        return left.index() == right.index() &&
               std::visit(
                   [](const auto& first, const auto& second) {
                       if constexpr (std::is_same_v<decltype(first), decltype(second)>)
                           return same_value_as<SignedZeros>(first, second);
                       else
                           return false;
                   },
                   left, right);
    } else if constexpr (is_pair_v<T>) {
        return same_value_as<SignedZeros>(left.first, right.first) &&
               same_value_as<SignedZeros>(left.second, right.second);
    } else if constexpr (requires { left.same_value_zero(right); }) {
        // A value carrying several kinds (a parsed document) owns its rule;
        // its numbers keep their signed zeros apart under SameValue.
        if constexpr (SignedZeros && requires { left.to_number(); }) {
            if (left.is_number() && right.is_number())
                return same_value_as<true>(left.to_number(), right.to_number());
        }
        return left.same_value_zero(right);
    } else if constexpr (
        !requires { left == right; } &&
        requires {
            left.value;
            right.value;
        }) {
        return same_value_as<SignedZeros>(left.value, right.value);
    } else {
        return std::equal_to<T>{}(left, right);
    }
}

template <typename T> [[nodiscard]] bool same_value_zero(const T& left, const T& right) {
    return same_value_as<false>(left, right);
}

/** The key Map.prototype.set and Set.prototype.add store: -0 becomes +0. */
template <typename T> [[nodiscard]] decltype(auto) stored_key(const T& key) {
    if constexpr (std::is_floating_point_v<T>) {
        return key == 0 ? T{} : key;
    } else if constexpr (IsNullable<T>::value) {
        return key.has_value() ? T{stored_key(*key)} : T{};
    } else if constexpr (is_tagged_v<T>) {
        return key.defined() ? T{stored_key(key.value()), true} : T{};
    } else if constexpr (is_variant_v<T>) {
        T stored = key;
        std::visit(
            [](auto& member) {
                if constexpr (std::is_floating_point_v<std::remove_cvref_t<decltype(member)>>) {
                    if (member == 0)
                        member = 0;
                }
            },
            stored);
        return stored;
    } else if constexpr (requires { key.stored_key(); }) {
        return key.stored_key();
    } else {
        return key;
    }
}
} // namespace detail

/**
 * The hash a Map or Set index files a key under. It need not spread its
 * bits -- the index mixes every hash before placing it -- so a number
 * hashes its canonical bits, an object its identity and a string its bytes.
 */
template <typename T> struct ValueHash {
    [[nodiscard]] std::size_t operator()(const T& value) const noexcept {
        if constexpr (std::is_floating_point_v<T>) {
            return detail::number_key_hash(static_cast<double>(value));
        } else if constexpr (std::is_integral_v<T> || std::is_enum_v<T>) {
            return static_cast<std::size_t>(value);
        } else if constexpr (std::is_pointer_v<T>) {
            return static_cast<std::size_t>(reinterpret_cast<std::uintptr_t>(value));
        } else if constexpr (std::is_same_v<T, std::string>) {
            // A key such as a chunk coordinate ("-3,12") is one step of
            // overlapping loads, where the library's hash walks it bytewise.
            return static_cast<std::size_t>(hash_bytes(value.data(), value.size()));
        } else if constexpr (requires { value.value; }) {
            return ValueHash<std::remove_cvref_t<decltype(value.value)>>{}(value.value);
        } else if constexpr (is_ref_v<T>) {
            // An object keys a Set or Map by identity.
            return ValueHash<const void*>{}(value.get());
        } else if constexpr (requires { value.identity(); }) {
            return ValueHash<std::remove_cvref_t<decltype(value.identity())>>{}(value.identity());
        } else if constexpr (requires { value.key_hash(); }) {
            return value.key_hash();
        } else if constexpr (detail::is_variant_v<T>) {
            return std::visit(
                [](const auto& held) {
                    return ValueHash<std::remove_cvref_t<decltype(held)>>{}(held);
                },
                value);
        } else if constexpr (std::is_same_v<T, Undefined> || std::is_same_v<T, Null>) {
            return sizeof(T) + std::is_same_v<T, Null>;
        } else {
            return std::hash<T>{}(value);
        }
    }
};

/** Owned native keys compare both their engine and their resource. */
template <typename First, typename Second> struct ValueHash<std::pair<First, Second>> {
    [[nodiscard]] std::size_t operator()(const std::pair<First, Second>& value) const
        noexcept(noexcept(ValueHash<First>{}(value.first)) &&
                 noexcept(ValueHash<Second>{}(value.second))) {
        return std::rotl(ValueHash<First>{}(value.first), 1) ^ ValueHash<Second>{}(value.second);
    }
};

template <typename T> struct ValueHash<Tagged<T>> {
    [[nodiscard]] std::size_t operator()(const Tagged<T>& value) const
        noexcept(noexcept(ValueHash<T>{}(std::declval<const T&>()))) {
        return value.defined() ? ValueHash<T>{}(value.value()) : 0;
    }
};

/** Optional keys hash their payload, with one stable hash for absence. */
template <typename T> struct ValueHash<Nullable<T>> {
    [[nodiscard]] std::size_t operator()(const Nullable<T>& value) const
        noexcept(noexcept(ValueHash<T>{}(std::declval<const T&>()))) {
        return value.has_value() ? ValueHash<T>{}(*value) : 0;
    }
};

/** A stored function hashes by the identity its equality already uses. */
template <typename Sig> struct ValueHash<Callback<Sig>> {
    [[nodiscard]] std::size_t operator()(const Callback<Sig>& value) const noexcept {
        return value.identity();
    }
};

template <typename Table> struct ValueHash<GenericCallback<Table>> {
    [[nodiscard]] std::size_t operator()(const GenericCallback<Table>& value) const noexcept {
        return value.identity();
    }
};

template <typename... T> struct ValueHash<std::variant<T...>> {
    [[nodiscard]] std::size_t operator()(const std::variant<T...>& value) const {
        return std::visit(
            [](const auto& member) { return ValueHash<std::decay_t<decltype(member)>>{}(member); },
            value);
    }
};

namespace detail {
/**
 * A Map or Set index: open addressing over the positions of the entries,
 * which live in their insertion-ordered list. A cell holds its key's mixed
 * hash (never zero; zero marks an empty cell) and the entry's position, and
 * a lookup compares the key the entry itself holds, so the index copies no
 * key. Linear probing from the hash's high bits, growth by doubling past
 * three-quarters full, and an erase that shifts the cells after it back, so
 * a probe ends at the first empty cell and no deleted cell ever lengthens it.
 */
template <typename Position> class HashIndex {
public:
    struct Cell {
        std::uint64_t tag = 0;
        Position position{};
    };

    /**
     * A key's ValueHash mixed into a tag by one odd multiply, whose high bits
     * -- the home cell -- depend on every bit of the hash. Keys that differ a
     * little, as ids and chunk coordinates do, land spread apart.
     */
    [[nodiscard]] static std::uint64_t tag_of(std::size_t hash) noexcept {
        return (static_cast<std::uint64_t>(hash) * 0x9E3779B97F4A7C15ull) | 1u;
    }

    [[nodiscard]] std::size_t size() const noexcept { return count_; }

    /** Visits every occupied cell's stored position in place (e.g. compaction renumbering). */
    template <typename Fn> void for_each_position(Fn&& fn) {
        if (count_ == 0)
            return;
        const std::size_t cap = capacity();
        for (std::size_t i = 0; i < cap; ++i) {
            if (cells_[i].tag != 0)
                fn(cells_[i].position);
        }
    }

    /** The cell filed under `tag` whose entry `matches`, or null. */
    template <typename Matches>
    [[nodiscard]] Cell* find(std::uint64_t tag, Matches&& matches) const {
        if (!cells_)
            return nullptr;
        for (std::size_t index = home(tag);; index = (index + 1) & mask_) {
            Cell& cell = cells_[index];
            if (cell.tag == 0)
                return nullptr;
            if (cell.tag == tag && matches(cell.position))
                return &cell;
        }
    }

    /** Make room for `expected` total cells without incremental rehashes. */
    void reserve(std::size_t expected) {
        if (expected == 0)
            return;
        constexpr std::size_t max_size = (std::numeric_limits<std::size_t>::max)();
        if (expected > (max_size / 4u) * 3u)
            throw std::bad_alloc();
        std::size_t target = capacity() == 0 ? minimum_capacity : capacity();
        while (expected > (target / 4u) * 3u) {
            if (target > max_size / 2u)
                throw std::bad_alloc();
            target *= 2u;
        }
        if (target > capacity())
            rehash(target);
    }

    /** Make room for one more cell, so the `insert` that follows cannot throw. */
    void reserve_one() {
        if ((count_ + 1) * 4 > capacity() * 3)
            rehash(capacity() == 0 ? minimum_capacity : capacity() * 2);
    }

    /** File a position whose key the index does not hold, after `reserve_one`. */
    void insert(std::uint64_t tag, Position position) noexcept {
        place(tag, position);
        ++count_;
    }

    void erase(Cell* cell) noexcept {
        auto hole = static_cast<std::size_t>(cell - cells_.get());
        for (std::size_t next = (hole + 1) & mask_;; next = (next + 1) & mask_) {
            Cell& candidate = cells_[next];
            if (candidate.tag == 0)
                break;
            // The candidate fills the hole unless its home lies after the
            // hole, where a probe for it would never reach the hole.
            if (((next - home(candidate.tag)) & mask_) >= ((next - hole) & mask_)) {
                cells_[hole] = candidate;
                hole = next;
            }
        }
        cells_[hole] = Cell{};
        --count_;
    }

    /**
     * Empty the index. A map cleared and refilled every frame keeps its
     * cells, as an erased one does, instead of growing them again; only a
     * table past `kept_capacity` -- a one-off bulk load -- is released, which
     * the result says.
     */
    bool clear() noexcept {
        if (capacity() > kept_capacity) {
            reset();
            return true;
        }
        if (count_ > 0) {
            std::fill_n(cells_.get(), capacity(), Cell{});
            count_ = 0;
        }
        return false;
    }

    /** Empty the index and release its table storage immediately. */
    void reset() noexcept {
        cells_.reset();
        mask_ = 0;
        shift_ = 64;
        count_ = 0;
    }

private:
    static constexpr std::size_t minimum_capacity = 4;
    // 64 Ki cells (1 MiB in a release build): room for 49,152 keys.
    static constexpr std::size_t kept_capacity = std::size_t{1} << 16;

    [[nodiscard]] std::size_t capacity() const noexcept { return cells_ ? mask_ + 1 : 0; }
    [[nodiscard]] std::size_t home(std::uint64_t tag) const noexcept {
        return static_cast<std::size_t>(tag >> shift_);
    }
    void place(std::uint64_t tag, Position position) noexcept {
        std::size_t index = home(tag);
        while (cells_[index].tag != 0)
            index = (index + 1) & mask_;
        cells_[index] = Cell{tag, position};
    }
    void rehash(std::size_t capacity) {
        auto previous = std::exchange(cells_, std::make_unique<Cell[]>(capacity));
        const std::size_t previous_capacity = previous ? mask_ + 1 : 0;
        mask_ = capacity - 1;
        shift_ = static_cast<unsigned>(64 - std::countr_zero(capacity));
        for (std::size_t index = 0; index < previous_capacity; ++index) {
            if (previous[index].tag != 0)
                place(previous[index].tag, previous[index].position);
        }
    }

    std::unique_ptr<Cell[]> cells_;
    std::size_t count_ = 0;
    std::size_t mask_ = 0;
    unsigned shift_ = 64;
};
} // namespace detail

/**
 * The container shell Map and Set share: insertion-ordered slots, the hash
 * index from a key to its slot, the erase that soft-deletes under a live
 * iterator, and the iterator surface over the slots. The derived containers
 * keep only their own entry shape and lookup API: Map indexes
 * `std::pair<K, V>` by the pair's first, Set indexes the value by itself.
 */
template <typename EntryT, typename KeyT> class IndexedInsertionOrdered {
public:
    using Slot = InsertionOrderedSlot<EntryT>;
    using Iterator = InsertionOrderedIterator<EntryT, false>;
    using ConstIterator = InsertionOrderedIterator<EntryT, true>;

    [[nodiscard]] bool operator==(const IndexedInsertionOrdered& other) const {
        return storage_ == other.storage_;
    }

    [[nodiscard]] bool has(const KeyT& key) const { return locate(key) != nullptr; }
    template <typename Query>
        requires std::is_same_v<Query, KeyT>
    [[nodiscard]] bool has(const Nullable<Query>& key) const {
        return key && has(*key);
    }
    template <typename Query>
        requires std::is_same_v<Query, KeyT>
    [[nodiscard]] bool erase(const Nullable<Query>& key) {
        return key && erase(*key);
    }
    [[nodiscard]] bool erase(const KeyT& key) {
        Storage& storage = *storage_;
        auto* cell = find_cell(key, tag_of(key));
        if (cell == nullptr)
            return false;
        const auto slot = cell->position;
        storage.index.erase(cell);
        forget_dense_key(key);
        if (storage.iterator_count > 0) {
            slot->active = false;
        } else {
            storage.entries.erase(slot);
        }
        return true;
    }
    void clear() {
        const bool released = storage_->index.clear();
        if constexpr (dense_keys) {
            if (storage_->dense.slots) {
                storage_->dense.slots->clear();
                storage_->dense.held = 0;
            }
        }
        if (storage_->iterator_count > 0) {
            for (Slot& entry : storage_->entries) {
                entry.active = false;
            }
        } else {
            storage_->entries.clear();
            if (released)
                storage_->nodes.trim();
        }
    }
    [[nodiscard]] Iterator begin() {
        return Iterator(storage_, storage_->entries.begin(), storage_->entries.end());
    }
    [[nodiscard]] Iterator end() {
        return Iterator(storage_, storage_->entries.end(), storage_->entries.end());
    }
    [[nodiscard]] ConstIterator begin() const {
        const auto& entries = storage_->entries;
        return ConstIterator(storage_, entries.cbegin(), entries.cend());
    }
    [[nodiscard]] ConstIterator end() const {
        const auto& entries = storage_->entries;
        return ConstIterator(storage_, entries.cend(), entries.cend());
    }
    void reserve(std::size_t count) { storage_->index.reserve(count); }
    [[nodiscard]] std::size_t size() const { return storage_->index.size(); }
    [[nodiscard]] const void* identity() const { return storage_.get(); }
    void gc_trace(const TraceVisitor& visitor) const { visitor(storage_); }

protected:
    using OrderedStorage = InsertionOrderedStorage<EntryT>;
    using Index = detail::HashIndex<typename OrderedStorage::Slots::iterator>;
    static constexpr bool dense_keys = std::is_same_v<KeyT, double>;
    /**
     * Number keys that are small non-negative integers -- a table keyed by
     * block, tile or enum id, or by the ids its owner counts up -- are also
     * indexed by their value, read like an array, once the map has served
     * `dense_after` lookups: position k holds key k's slot, or null. It holds
     * every present key below its size, and is at least as long as the
     * largest one below `dense_limit`; it is longer than that where the keys
     * it `held` fill half of it. It is built from the entries when the map
     * turns hot and kept key by key by insert and erase; until then, and once
     * few of its keys are left, a map carries only the null pointer.
     */
    struct DenseKeys {
        std::unique_ptr<std::vector<Slot*>> slots;
        std::size_t held = 0;
        std::uint32_t lookups = 0;
    };
    struct NoDenseKeys {};
    struct Storage : OrderedStorage {
        Index index;
        std::conditional_t<dense_keys, DenseKeys, NoDenseKeys> dense;
        void gc_trace(const TraceVisitor& visitor) const { visitor(this->entries); }
    };

    /** The key an entry is indexed under, inside the entry (a Set's entry is its key). */
    [[nodiscard]] static const KeyT* entry_key(const EntryT& entry) {
        if constexpr (std::is_same_v<EntryT, KeyT>)
            return &entry;
        else
            return &entry.first;
    }
    [[nodiscard]] static std::uint64_t tag_of(const KeyT& key) {
        return Index::tag_of(ValueHash<KeyT>{}(key));
    }

    /** The slot holding `key`, or null: a reader's lookup. */
    [[nodiscard]] Slot* locate(const KeyT& key) const {
        if constexpr (dense_keys) {
            DenseKeys& dense = storage_->dense;
            if (dense.slots) {
                const auto& slots = *dense.slots;
                if (const auto position = dense_position(key)) {
                    if (*position < slots.size())
                        return slots[*position];
                    if (*position < dense_limit)
                        return nullptr;
                }
            } else if (++dense.lookups == dense_after) [[unlikely]] {
                return locate_indexing(key);
            }
        }
        return locate(key, tag_of(key));
    }
    /** The slot holding `key`, whose tag the caller has, or null. */
    [[nodiscard]] Slot* locate(const KeyT& key, std::uint64_t tag) const {
        const auto* cell = find_cell(key, tag);
        return cell == nullptr ? nullptr : &*cell->position;
    }
    /** Append a not-yet-present entry and index it under its key's `tag`. */
    template <typename Entry> void insert(std::uint64_t tag, Entry&& entry) {
        Storage& storage = *storage_;
        // Every allocation precedes the append, so a failed one leaves the
        // entries and both indexes as they were.
        storage.index.reserve_one();
        const std::optional<std::size_t> position = reserve_dense_key(*entry_key(entry));
        storage.entries.push_back(Slot{std::forward<Entry>(entry)});
        const auto slot = std::prev(storage.entries.end());
        storage.index.insert(tag, slot);
        if constexpr (dense_keys) {
            if (position) {
                (*storage.dense.slots)[*position] = &*slot;
                ++storage.dense.held;
            }
        }
    }

    std::shared_ptr<Storage> storage_ =
        make_gc_shared_if<gc_traceable<EntryT> || gc_traceable<KeyT>, Storage>();

private:
    // Lookups a number-keyed map serves before it indexes its dense keys.
    static constexpr std::uint32_t dense_after = 64;
    // A map's dense index holds every number key below this.
    static constexpr std::size_t dense_limit = 256;

    [[nodiscard]] typename Index::Cell* find_cell(const KeyT& key, std::uint64_t tag) const {
        return storage_->index.find(tag, [&](const auto& position) {
            return detail::same_value_zero(*entry_key(position->value), key);
        });
    }

    /**
     * The position a dense index would give a number key: itself, when it is
     * an integer. A negative one is past every length, and -0 is the +0 key.
     */
    [[nodiscard]] static std::optional<std::size_t> dense_position(double key) {
        constexpr double limit = 4294967296.0;
        if (!(std::fabs(key) < limit))
            return std::nullopt;
        // Signed: one conversion each way, where an unsigned one branches.
        const auto integer = static_cast<std::int64_t>(key);
        if (static_cast<double>(integer) != key)
            return std::nullopt;
        return static_cast<std::size_t>(integer);
    }

    /** The lookup that turns the map hot, out of the way of every other one. */
    [[nodiscard]] BBLITE_NOINLINE Slot* locate_indexing(const KeyT& key) const {
        index_dense_keys();
        return locate(key);
    }

    /** Index every dense key the entries hold: the map has turned hot. */
    void index_dense_keys() const {
        DenseKeys& dense = storage_->dense;
        dense.slots = std::make_unique<std::vector<Slot*>>();
        dense.held = 0;
        const std::size_t limit = std::bit_floor(2 * this->size());
        if (limit > dense_limit) {
            file_dense_keys(0, limit);
            if (2 * dense.held >= limit)
                return;
            dense.slots->clear();
            dense.held = 0;
        }
        file_dense_keys(0, dense_limit);
        if (few_dense_keys())
            cool_dense_keys();
    }

    /** Whether the dense index answers too few lookups, or is too empty, to be worth a test of every key. */
    [[nodiscard]] bool few_dense_keys() const {
        const DenseKeys& dense = storage_->dense;
        const std::size_t length = dense.slots->size();
        return 8 * dense.held < std::max(this->size(), length > dense_limit ? length : 1);
    }

    /** File the entries whose keys lie in [`from`, `to`) by their value. */
    void file_dense_keys(std::size_t from, std::size_t to) const {
        DenseKeys& dense = storage_->dense;
        auto& slots = *dense.slots;
        for (Slot& slot : storage_->entries) {
            if (!slot.active)
                continue;
            const auto position = dense_position(*entry_key(slot.value));
            if (!position || *position < from || *position >= to)
                continue;
            if (*position >= slots.size())
                slots.resize(*position + 1);
            slots[*position] = &slot;
            ++dense.held;
        }
    }

    /** Too few keys are dense: look again after so many lookups that filing the entries costs each of them little. */
    void cool_dense_keys() const {
        DenseKeys& dense = storage_->dense;
        dense.slots.reset();
        dense.lookups = dense_after - dense_after * static_cast<std::uint32_t>(this->size() + 1);
    }

    /** Lengthen the dense index past `dense_limit`, with the keys filed so far by their hash alone. */
    BBLITE_NOINLINE void extend_dense_keys(std::size_t length) {
        auto& slots = *storage_->dense.slots;
        const std::size_t covered = slots.size();
        slots.resize(length);
        file_dense_keys(covered, length);
    }

    /** Room in the dense index for `key` about to be inserted: its position, if it has one. */
    [[nodiscard]] std::optional<std::size_t> reserve_dense_key(const KeyT& key) {
        if constexpr (dense_keys) {
            auto& slots = storage_->dense.slots;
            if (!slots)
                return std::nullopt;
            const auto position = dense_position(key);
            if (!position || *position < slots->size())
                return position;
            if (*position < dense_limit) {
                slots->resize(*position + 1);
                return position;
            }
            const std::size_t most = 2 * (storage_->dense.held + 1);
            if (*position >= most)
                return std::nullopt;
            const std::size_t length = std::bit_ceil(*position + 1);
            if (length > most)
                return std::nullopt;
            extend_dense_keys(length);
            return position;
        } else {
            static_cast<void>(key);
            return std::nullopt;
        }
    }

    /** Forget `key`'s dense position once it is erased. */
    void forget_dense_key(const KeyT& key) {
        if constexpr (dense_keys) {
            DenseKeys& dense = storage_->dense;
            if (!dense.slots)
                return;
            const auto position = dense_position(key);
            if (!position || *position >= dense.slots->size())
                return;
            (*dense.slots)[*position] = nullptr;
            --dense.held;
            if (few_dense_keys())
                cool_dense_keys();
        } else {
            static_cast<void>(key);
        }
    }
};

template <typename K, typename V> class Map : public IndexedInsertionOrdered<std::pair<K, V>, K> {
private:
    using Base = IndexedInsertionOrdered<std::pair<K, V>, K>;
    using Base::insert;
    using Base::locate;
    using Base::storage_;

public:
    using Entry = std::pair<K, V>;

    // Its storage traces its entries, whose types may still be incomplete where a map is a member.
    Map() {} // NOLINT(modernize-use-equals-default)
    Map(std::initializer_list<Entry> entries) {
        for (const Entry& entry : entries)
            set(entry.first, entry.second);
    }

    [[nodiscard]] typename MapGetResult<V>::Type get(const K& key) const {
        auto* slot = locate(key);
        return slot == nullptr ? MapGetResult<V>::missing()
                               : MapGetResult<V>::found(slot->value.second);
    }
    [[nodiscard]] auto get_owned(const K& key) const { return snapshot_value(get(key)); }
    template <typename OptionalKey>
        requires std::is_same_v<OptionalKey, K>
    [[nodiscard]] typename MapGetResult<V>::Type get(const Nullable<OptionalKey>& key) const {
        return key.has_value() ? get(*key) : MapGetResult<V>::missing();
    }
    template <typename OptionalKey>
        requires std::is_same_v<OptionalKey, K>
    [[nodiscard]] auto get_owned(const Nullable<OptionalKey>& key) const {
        return snapshot_value(get(key));
    }
    [[nodiscard]] V& at(const K& key) {
        auto* slot = locate(key);
        if (slot == nullptr) {
            throw std::out_of_range("Map key is not present.");
        }
        return slot->value.second;
    }
    [[nodiscard]] const V& at(const K& key) const {
        const auto* slot = locate(key);
        if (slot == nullptr) {
            throw std::out_of_range("Map key is not present.");
        }
        return slot->value.second;
    }
    template <typename Value = V>
        requires std::is_convertible_v<Value&&, V>
    Map& set(const K& key, Value&& value) {
        const auto tag = Base::tag_of(key);
        auto* slot = locate(key, tag);
        if (slot == nullptr) {
            // The value may alias the key: the entry copies the key first.
            insert(tag, Entry{detail::stored_key(key), std::forward<Value>(value)});
        } else {
            V replacement = std::forward<Value>(value);
            slot->value.second = std::move(replacement);
        }
        return *this;
    }
};
namespace gc {
template <typename K, typename V>
struct Traceable<Map<K, V>> : std::disjunction<Traceable<K>, Traceable<V>> {};
} // namespace gc

/**
 * An object the source types by an index signature (`Record<string, V>`),
 * stored as the Map of its own properties: every Map operation applies, and
 * a Map converts to one. Where JavaScript tells the two apart it is a plain
 * object (a structured clone writes and reads one).
 */
template <typename K, typename V> class Dictionary : public Map<K, V> {
public:
    using Map<K, V>::Map;
    Dictionary() = default;
    // NOLINTNEXTLINE(google-explicit-constructor): a Map operation's result stays the dictionary.
    Dictionary(Map<K, V> entries) : Map<K, V>(std::move(entries)) {}
};
/** A dictionary literal of `count` fields, set in the order of the calls (`ArrayLiteral`). */
template <typename K, typename V> class DictionaryLiteral {
public:
    explicit DictionaryLiteral(std::size_t count) { entries_.reserve(count); }
    DictionaryLiteral&& with(const K& key, V value) && {
        entries_.set(key, std::move(value));
        return std::move(*this);
    }
    [[nodiscard]] Dictionary<K, V> made() && { return std::move(entries_); }

private:
    Dictionary<K, V> entries_;
};
namespace gc {
template <typename K, typename V> struct Traceable<Dictionary<K, V>> : Traceable<Map<K, V>> {};
} // namespace gc

using WeakIdentity = std::weak_ptr<const void>;

/**
 * A WeakMap key: either a GC-traced heap object's weak identity (ephemeron)
 * or a type-erased value identity (an engine handle's, a native function's)
 * whose entry lasts with the collection.
 */
struct WeakKey {
    struct ValueKey {
        const std::type_info* type = nullptr;
        std::size_t hash = 0;
        std::shared_ptr<const void> data;
        bool (*equals)(const void*, const void*) = nullptr;

        [[nodiscard]] bool operator==(const ValueKey& other) const {
            return type == other.type && hash == other.hash && equals && other.equals &&
                   equals(data.get(), other.data.get());
        }
    };
    struct ValueKeyHash {
        [[nodiscard]] std::size_t operator()(const ValueKey& key) const noexcept {
            return key.hash;
        }
    };

    WeakIdentity weak{};
    const void* raw_ptr = nullptr;
    std::optional<ValueKey> value;

    WeakKey() = default;
    // NOLINTNEXTLINE(google-explicit-constructor): WeakIdentity promotes directly to a WeakKey.
    WeakKey(WeakIdentity identity) : weak(std::move(identity)) {
        if (const auto locked = weak.lock())
            raw_ptr = locked.get();
    }
    template <typename T>
    // NOLINTNEXTLINE(google-explicit-constructor): shared_ptr promotes directly to a WeakKey.
    WeakKey(const std::shared_ptr<T>& object) : weak(object), raw_ptr(object.get()) {}
    template <typename T>
    // NOLINTNEXTLINE(google-explicit-constructor): Ref promotes directly to a WeakKey.
    WeakKey(const Ref<T>& object) {
        if (const auto* token = object.weak_identity_token()) {
            weak = *token;
            raw_ptr = token->get();
        }
    }
    [[nodiscard]] static WeakKey from_value(const std::type_info* type, std::size_t hash,
                                            std::shared_ptr<const void> data,
                                            bool (*equals)(const void*, const void*)) {
        WeakKey key;
        key.value = ValueKey{type, hash, std::move(data), equals};
        return key;
    }
    /** A function's, by the identity every value holding it shares (`next_callback_identity`). */
    [[nodiscard]] static WeakKey from_identity(std::size_t identity) {
        return from_value(&typeid(WeakKey), identity, nullptr,
                          [](const void*, const void*) { return true; });
    }
    [[nodiscard]] bool is_value() const { return value.has_value(); }
    [[nodiscard]] bool valid() const {
        return is_value() || (raw_ptr != nullptr && !weak.expired());
    }
};

/** Weak object keys do not retain their payloads. Expired entries are reclaimed on access and GC. */
template <typename V> class WeakMap {
    struct Storage {
        struct Entry {
            WeakIdentity key;
            const void* ptr = nullptr;
            // Empty once a read released a dead key's payload; a write or a
            // collection then drops the entry.
            std::optional<V> value;
        };
        using Index = detail::HashIndex<std::size_t>;
        using ValueEntries = std::unordered_map<WeakKey::ValueKey, V, WeakKey::ValueKeyHash>;
        Storage() = default;
        Storage(const Storage&) = delete;
        Storage& operator=(const Storage&) = delete;
        ~Storage() {
            if (!entries.empty())
                --gc::registry.weak_maps;
        }
        mutable std::vector<Entry> entries;
        mutable Index index;
        mutable ValueEntries value_entries;
        mutable std::size_t cursor = 0;

        [[nodiscard]] static bool owner_equal(const WeakIdentity& a,
                                              const WeakIdentity& b) noexcept {
            return !a.owner_before(b) && !b.owner_before(a);
        }
        [[nodiscard]] static std::uint64_t tag_of(const void* ptr) noexcept {
            return Index::tag_of(static_cast<std::size_t>(reinterpret_cast<std::uintptr_t>(ptr)));
        }
        [[nodiscard]] typename Index::Cell* find_cell(const WeakIdentity& key,
                                                      const void* ptr) const noexcept {
            if (!ptr)
                return nullptr;
            return index.find(tag_of(ptr), [&](std::size_t idx) {
                return entries[idx].ptr == ptr && owner_equal(entries[idx].key, key);
            });
        }
        void erase_at(std::size_t idx, typename Index::Cell* cell) const {
            // Move payload out before mutating containers so ~V() sees a consistent table.
            const std::optional<V> removed = std::move(entries[idx].value);
            index.erase(cell);
            const std::size_t last = entries.size() - 1;
            if (idx != last) {
                Entry moved = std::move(entries[last]);
                entries.pop_back();
                entries[idx] = std::move(moved);
                if (auto* moved_cell = index.find(tag_of(entries[idx].ptr),
                                                  [&](std::size_t pos) { return pos == last; })) {
                    moved_cell->position = idx;
                }
            } else {
                entries.pop_back();
            }
            if (entries.empty()) {
                cursor = 0;
                std::vector<Entry>{}.swap(entries);
                index.reset();
                --gc::registry.weak_maps;
            } else if (cursor >= entries.size()) {
                cursor = 0;
            }
            static_cast<void>(removed);
        }
        void erase_by_identity(const WeakIdentity& key) const {
            if (const auto locked = key.lock()) {
                if (auto* cell = find_cell(key, locked.get())) {
                    erase_at(cell->position, cell);
                    return;
                }
            }
            for (std::size_t i = 0; i < entries.size(); ++i) {
                if (owner_equal(entries[i].key, key)) {
                    if (auto* cell = index.find(tag_of(entries[i].ptr),
                                                [&](std::size_t pos) { return pos == i; })) {
                        erase_at(i, cell);
                    }
                    return;
                }
            }
        }
        void prune(std::size_t budget = 4) const {
            const auto count = std::min(budget, entries.size());
            for (std::size_t i = 0; i < count && !entries.empty(); ++i) {
                if (cursor >= entries.size())
                    cursor = 0;
                const std::size_t idx = cursor;
                if (entries[idx].key.expired()) {
                    if (auto* cell = index.find(tag_of(entries[idx].ptr),
                                                [&](std::size_t pos) { return pos == idx; })) {
                        erase_at(idx, cell);
                    } else {
                        ++cursor;
                    }
                } else {
                    ++cursor;
                }
            }
        }
        /**
         * Releases the payloads of a few dead keys in place. A read sweeps this
         * way: `prune` moves entries, and the reference a lookup returned must
         * outlive the lookups that follow it.
         */
        void release_dead(std::size_t budget = 8) const {
            const auto count = std::min(budget, entries.size());
            for (std::size_t i = 0; i < count && !entries.empty(); ++i) {
                if (cursor >= entries.size())
                    cursor = 0;
                auto& entry = entries[cursor++];
                if (entry.value && entry.key.expired()) {
                    // ~V() runs once the slot is empty, as in `erase_at`.
                    const std::optional<V> released = std::exchange(entry.value, std::nullopt);
                    static_cast<void>(released);
                }
            }
        }
        /** The live entry of an object key, after a bounded sweep of dead ones. */
        [[nodiscard]] typename Index::Cell* live_cell(const WeakKey& key) const {
            release_dead();
            if (!key.raw_ptr) {
                if (!entries.empty() && !owner_equal(key.weak, WeakIdentity{}))
                    erase_by_identity(key.weak);
                return nullptr;
            }
            auto* cell = find_cell(key.weak, key.raw_ptr);
            if (cell && key.weak.expired()) {
                erase_at(cell->position, cell);
                return nullptr;
            }
            return cell;
        }
        void gc_trace(const TraceVisitor& visitor) const {
            prune(entries.size());
            for (const auto& entry : entries) {
                if (!entry.value)
                    continue;
                visitor.ephemeron(entry.key, *entry.value, this,
                                  [](const void* owner, const WeakIdentity& key) {
                                      static_cast<const Storage*>(owner)->erase_by_identity(key);
                                  });
            }
            for (const auto& [key, value] : value_entries) {
                // Every holder of the key shares its data: one managed node.
                visitor(key.data);
                visitor(value);
            }
        }
    };
    // Registered whatever its values: each collection prunes the entries
    // whose keys died, even when no value can own a traced edge.
    std::shared_ptr<Storage> storage_ = make_gc_shared<Storage>();

public:
    /** JavaScript's `===`, searches and Map keys: one weak map whatever names it. */
    [[nodiscard]] bool operator==(const WeakMap& other) const { return storage_ == other.storage_; }
    [[nodiscard]] const void* identity() const { return storage_.get(); }

    [[nodiscard]] typename MapGetResult<V>::Type get(const WeakKey& key) const {
        if (key.is_value()) {
            const auto found = storage_->value_entries.find(*key.value);
            return found == storage_->value_entries.end() ? MapGetResult<V>::missing()
                                                          : MapGetResult<V>::found(found->second);
        }
        const auto* cell = storage_->live_cell(key);
        return cell ? MapGetResult<V>::found(*storage_->entries[cell->position].value)
                    : MapGetResult<V>::missing();
    }
    [[nodiscard]] auto get_owned(const WeakKey& key) const { return snapshot_value(get(key)); }
    [[nodiscard]] bool has(const WeakKey& key) const {
        if (key.is_value())
            return storage_->value_entries.contains(*key.value);
        return storage_->live_cell(key) != nullptr;
    }
    WeakMap& set(const WeakKey& key, const V& value) {
        if (key.is_value()) {
            storage_->value_entries.insert_or_assign(*key.value, value);
            return *this;
        }
        storage_->prune();
        // CanBeHeldWeakly: only an insertion refuses a key that is no live object.
        if (!key.raw_ptr || key.weak.expired())
            throw NamedError("TypeError", "Invalid value used as weak map key");
        if (auto* cell = storage_->find_cell(key.weak, key.raw_ptr)) {
            storage_->entries[cell->position].value = value;
            return *this;
        }
        storage_->index.reserve_one();
        const std::size_t pos = storage_->entries.size();
        storage_->entries.push_back(typename Storage::Entry{key.weak, key.raw_ptr, value});
        storage_->index.insert(Storage::tag_of(key.raw_ptr), pos);
        if (storage_->entries.size() == 1)
            ++gc::registry.weak_maps;
        return *this;
    }
    bool erase(const WeakKey& key) {
        if (key.is_value())
            return storage_->value_entries.erase(*key.value) > 0;
        storage_->prune();
        auto* cell = storage_->find_cell(key.weak, key.raw_ptr);
        if (!cell)
            return false;
        const bool alive = !key.weak.expired();
        storage_->erase_at(cell->position, cell);
        return alive;
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(storage_); }
};
namespace gc {
template <typename V> struct Traceable<WeakMap<V>> : Traceable<V> {};
} // namespace gc

/**
 * `Date.now()`: milliseconds since the Unix epoch on the system clock. A
 * fixed-delta capture paces the performance clock, not this one, exactly
 * as a browser's Date keeps wall time under a paced animation frame.
 */
[[nodiscard]] inline double epoch_milliseconds() {
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    return static_cast<double>(std::chrono::duration_cast<std::chrono::milliseconds>(now).count());
}

using Date = Ref<double>;
/** A Web Storage area object; js_storage.hpp creates `localStorage` and `sessionStorage`. */
struct StorageArea {
    Nullable<std::string> (*get_item)(const std::string&) = nullptr;
    void (*set_item)(const std::string&, const std::string&) = nullptr;
    void (*remove_item)(const std::string&) = nullptr;
    /** Every key it holds, in an order that stays the same while the keys do. */
    std::vector<std::string> (*keys)() = nullptr;
};
using Storage = Ref<StorageArea>;
using DateTimeFormat = Ref<std::string>;
#ifdef __ANDROID__
std::string android_time_zone();
#elif defined(__APPLE__)
std::string macos_time_zone();
#endif

[[nodiscard]] inline DateTimeFormat make_date_time_format() {
#ifdef __ANDROID__
    return make_ref<std::string>(android_time_zone());
#elif defined(__APPLE__)
    return make_ref<std::string>(macos_time_zone());
#else
    return make_ref<std::string>(std::chrono::current_zone()->name());
#endif
}

/** ECMAScript TimeClip: finite milliseconds within 100 million days. */
[[nodiscard]] inline double date_time_clip(double value) {
    if (!std::isfinite(value) || std::abs(value) > 8640000000000000.0)
        return std::numeric_limits<double>::quiet_NaN();
    return value == 0.0 ? 0.0 : std::trunc(value) + 0.0;
}

[[nodiscard]] inline Date make_date(double milliseconds) {
    return make_ref<double>(date_time_clip(milliseconds));
}

/** The calendar and clock fields a Date getter reads from a time value. */
enum class DateField { year, month, date, weekday, hours, minutes, seconds, milliseconds };

namespace date_detail {
constexpr double milliseconds_per_day = 86400000.0;

/** Proleptic Gregorian days since 1970-01-01 (Hinnant's days_from_civil). */
[[nodiscard]] constexpr std::int64_t days_from_civil(std::int64_t year, unsigned month,
                                                     unsigned day) {
    year -= month <= 2 ? 1 : 0;
    const std::int64_t era = (year >= 0 ? year : year - 399) / 400;
    const auto year_of_era = static_cast<unsigned>(year - era * 400);
    const unsigned day_of_year = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1;
    const unsigned day_of_era =
        year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    return era * 146097 + static_cast<std::int64_t>(day_of_era) - 719468;
}

struct CivilDate {
    std::int64_t year;
    unsigned month; // 1..12
    unsigned day;   // 1..31
};

/** The civil date of a day count since 1970-01-01 (Hinnant's civil_from_days). */
[[nodiscard]] constexpr CivilDate civil_from_days(std::int64_t days) {
    days += 719468;
    const std::int64_t era = (days >= 0 ? days : days - 146096) / 146097;
    const auto day_of_era = static_cast<unsigned>(days - era * 146097);
    const unsigned year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36524 - day_of_era / 146096) / 365;
    const unsigned day_of_year =
        day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    const unsigned shifted_month = (5 * day_of_year + 2) / 153;
    const unsigned day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    const unsigned month = shifted_month < 10 ? shifted_month + 3 : shifted_month - 9;
    return {static_cast<std::int64_t>(year_of_era) + era * 400 + (month <= 2 ? 1 : 0), month, day};
}

/** ToIntegerOrInfinity over a finite number. */
[[nodiscard]] inline double integer(double value) { return std::trunc(value) + 0.0; }

/** A clipped time value as whole days since 1970-01-01 and milliseconds into that day. */
struct DayTime {
    std::int64_t day;
    std::int64_t within_day;
};

[[nodiscard]] inline DayTime day_time(double time) {
    // A clipped time value is an integer within 8.64e15, exact in 64 bits.
    constexpr std::int64_t day_length = 86400000;
    const auto milliseconds = static_cast<std::int64_t>(time);
    std::int64_t day = milliseconds / day_length, within_day = milliseconds % day_length;
    if (within_day < 0) {
        within_day += day_length;
        --day;
    }
    return {day, within_day};
}
} // namespace date_detail

struct ParsedDateTime {
    double milliseconds;
    bool local;
};

/** ECMAScript Date Time String Format; implementation-specific legacy formats refuse. */
[[nodiscard]] inline ParsedDateTime parse_date_time_string(std::string_view text) {
    std::size_t cursor = 0;
    const auto unsupported = []() -> void {
        throw std::runtime_error("Date parsing requires the standardized date-time string format.");
    };
    const auto take = [&](char token) {
        if (cursor < text.size() && text[cursor] == token) {
            ++cursor;
            return true;
        }
        return false;
    };
    const auto digits = [&](std::size_t count) {
        unsigned value = 0;
        for (std::size_t index = 0; index < count; ++index) {
            if (cursor == text.size() || text[cursor] < '0' || text[cursor] > '9')
                unsupported();
            value = value * 10 + static_cast<unsigned>(text[cursor++] - '0');
        }
        return value;
    };
    const bool negative = take('-');
    const bool expanded = negative || take('+');
    const auto year_digits = digits(expanded ? 6 : 4);
    const std::int64_t year =
        negative ? -static_cast<std::int64_t>(year_digits) : static_cast<std::int64_t>(year_digits);
    unsigned month = 1, day = 1;
    if (take('-')) {
        month = digits(2);
        if (take('-'))
            day = digits(2);
    }
    unsigned hours = 0, minutes = 0, seconds = 0, milliseconds = 0;
    const bool timed = take('T');
    bool local = timed;
    int offset = 0;
    if (timed) {
        hours = digits(2);
        if (!take(':'))
            unsupported();
        minutes = digits(2);
        if (take(':')) {
            seconds = digits(2);
            if (take('.'))
                milliseconds = digits(3);
        }
        if (take('Z')) {
            local = false;
        } else if (cursor < text.size() && (text[cursor] == '+' || text[cursor] == '-')) {
            const bool west = text[cursor++] == '-';
            const auto offset_hours = digits(2);
            if (!take(':'))
                unsupported();
            const auto offset_minutes = digits(2);
            if (offset_hours > 23 || offset_minutes > 59)
                return {std::numeric_limits<double>::quiet_NaN(), false};
            offset = static_cast<int>(offset_hours * 60 + offset_minutes) * (west ? -1 : 1);
            local = false;
        }
    }
    if (cursor != text.size())
        unsupported();
    if ((negative && year_digits == 0) || month < 1 || month > 12 || day < 1 || day > 31 ||
        hours > 24 || minutes > 59 || seconds > 59 ||
        (hours == 24 && (minutes != 0 || seconds != 0 || milliseconds != 0)))
        return {std::numeric_limits<double>::quiet_NaN(), false};
    const double time = static_cast<double>(date_detail::days_from_civil(year, month, day)) *
                            date_detail::milliseconds_per_day +
                        static_cast<double>(hours) * 3600000.0 +
                        static_cast<double>(minutes) * 60000.0 +
                        static_cast<double>(seconds) * 1000.0 + milliseconds -
                        static_cast<double>(offset) * 60000.0;
    return {time, local};
}

/** One field of an integral time value read as UTC: NaN for an invalid date. */
[[nodiscard]] inline double date_time_field(double time, DateField field) {
    using namespace date_detail;
    if (std::isnan(time))
        return time;
    const auto [day, within_day] = day_time(time);
    switch (field) {
    case DateField::year:
        return static_cast<double>(civil_from_days(day).year);
    case DateField::month:
        return static_cast<double>(civil_from_days(day).month - 1);
    case DateField::date:
        return static_cast<double>(civil_from_days(day).day);
    case DateField::weekday:
        return static_cast<double>(((day + 4) % 7 + 7) % 7);
    case DateField::hours: {
        const std::int64_t hours = within_day / 3600000;
        return static_cast<double>(hours);
    }
    case DateField::minutes:
        return static_cast<double>(within_day / 60000 % 60);
    case DateField::seconds:
        return static_cast<double>(within_day / 1000 % 60);
    case DateField::milliseconds:
        return static_cast<double>(within_day % 1000);
    }
    return std::numeric_limits<double>::quiet_NaN();
}

[[nodiscard]] inline double date_utc_field(const Date& date, DateField field) {
    return date_time_field(*date, field);
}

/**
 * MakeDate(MakeDay(year, month, date), MakeTime(...)) clipped. Years and
 * months beyond V8's ranges are NaN.
 */
[[nodiscard]] inline double date_make(double year, double month, double date, double hours,
                                      double minutes, double seconds, double milliseconds) {
    using namespace date_detail;
    const double nan = std::numeric_limits<double>::quiet_NaN();
    if (!std::isfinite(hours) || !std::isfinite(minutes) || !std::isfinite(seconds) ||
        !std::isfinite(milliseconds))
        return nan;
    const double time = integer(hours) * 3600000.0 + integer(minutes) * 60000.0 +
                        integer(seconds) * 1000.0 + integer(milliseconds);
    if (!std::isfinite(year) || !std::isfinite(month) || !std::isfinite(date) ||
        std::abs(year) > 1000000.0 || std::abs(month) > 10000000.0)
        return nan;
    const double whole_month = integer(month);
    const double year_month = integer(year) + std::floor(whole_month / 12.0);
    const double month_in_year = whole_month - std::floor(whole_month / 12.0) * 12.0;
    const auto first = static_cast<double>(days_from_civil(
        static_cast<std::int64_t>(year_month), static_cast<unsigned>(month_in_year) + 1, 1));
    const double day = first + integer(date) - 1.0;
    const double value = day * milliseconds_per_day + time;
    return std::isfinite(value) ? date_time_clip(value) : nan;
}

/** `Date.UTC`: {@link date_make}, a year 0..99 meaning 1900..1999. */
[[nodiscard]] inline double date_utc(double year, double month, double date, double hours,
                                     double minutes, double seconds, double milliseconds) {
    if (!std::isnan(year)) {
        const double truncated = date_detail::integer(year);
        if (truncated >= 0.0 && truncated <= 99.0)
            year = 1900.0 + truncated;
    }
    return date_make(year, month, date, hours, minutes, seconds, milliseconds);
}

/**
 * A time value with the fields from `first` on replaced by `given`, the
 * others kept, all read in one zone: the `set<Field>` arithmetic. An invalid
 * time stays invalid, except that a year setter starts from +0.
 */
[[nodiscard]] inline double date_with_fields(double time, DateField first,
                                             std::initializer_list<double> given) {
    if (first == DateField::weekday)
        throw std::logic_error("A Date has no weekday setter.");
    if (std::isnan(time)) {
        if (first != DateField::year)
            return time;
        time = 0.0;
    }
    using namespace date_detail;
    const auto [day, within_day] = day_time(time);
    const auto civil = civil_from_days(day);
    const std::int64_t hours = within_day / 3600000;
    double fields[] = {static_cast<double>(civil.year),
                       static_cast<double>(civil.month - 1),
                       static_cast<double>(civil.day),
                       static_cast<double>(hours),
                       static_cast<double>(within_day / 60000 % 60),
                       static_cast<double>(within_day / 1000 % 60),
                       static_cast<double>(within_day % 1000)};
    // The weekday sits between date and hours in DateField; no field stores it.
    auto index = static_cast<std::size_t>(first) - (first > DateField::weekday ? 1 : 0);
    for (const double value : given)
        fields[index++] = value;
    return date_make(fields[0], fields[1], fields[2], fields[3], fields[4], fields[5], fields[6]);
}

/** `Date.prototype.setUTC<Field>`: stores and returns the new time value. */
inline double date_set_utc(const Date& date, DateField first, std::initializer_list<double> given) {
    *date = date_with_fields(*date, first, given);
    return *date;
}

[[nodiscard]] inline std::string date_iso_string(const Date& date) {
    if (!std::isfinite(*date))
        throw NamedError("RangeError", "Invalid time value");
    using namespace date_detail;
    const auto [day, within_day] = day_time(*date);
    const auto civil = civil_from_days(day);
    const auto digits = [](std::int64_t value, std::size_t width) {
        auto text = std::to_string(value);
        if (text.size() < width)
            text.insert(0, width - text.size(), '0');
        return text;
    };
    const auto year_text = civil.year >= 0 && civil.year <= 9999
                               ? digits(civil.year, 4)
                               : std::string(civil.year < 0 ? "-" : "+") +
                                     digits(civil.year < 0 ? -civil.year : civil.year, 6);
    return year_text + "-" + digits(civil.month, 2) + "-" + digits(civil.day, 2) + "T" +
           digits(within_day / 3600000, 2) + ":" + digits(within_day / 60000 % 60, 2) + ":" +
           digits(within_day / 1000 % 60, 2) + "." + digits(within_day % 1000, 3) + "Z";
}

/** JavaScript SameValue over numbers: NaN equals NaN and the signed zeros differ. */
[[nodiscard]] inline bool same_value(double left, double right) {
    return detail::same_value_as<true>(left, right);
}

/** Immediate snapshot of JavaScript Map.prototype.keys iteration order. */
template <typename K, typename V> [[nodiscard]] inline Array<K> map_keys(const Map<K, V>& map) {
    Array<K> keys;
    keys.reserve(map.size());
    for (const auto& entry : map)
        keys.push_back(entry.first);
    return keys;
}

template <typename T> class Set : public IndexedInsertionOrdered<T, T> {
private:
    using Base = IndexedInsertionOrdered<T, T>;
    using Base::insert;
    using Base::locate;
    using Base::storage_;

public:
    using Slot = typename Base::Slot;

    // As a map's: its members' type may still be incomplete.
    Set() {} // NOLINT(modernize-use-equals-default)
    Set(std::initializer_list<T> values) {
        for (const T& value : values)
            add(value);
    }
    explicit Set(const Array<T>& values) {
        for (const T& value : values)
            add(value);
    }

    Set& add(const T& value) {
        const auto tag = Base::tag_of(value);
        if (locate(value, tag) == nullptr) {
            insert(tag, detail::stored_key(value));
        }
        return *this;
    }
};
namespace gc {
template <typename T> struct Traceable<Set<T>> : Traceable<T> {};
} // namespace gc

template <typename T> struct GeneratorPromise;

/** Internal completion bypasses source catch handlers while running finally. */
struct GeneratorClose : AbruptCompletion {};

template <typename Close> void close_iterator(Close&& close, int exceptions) {
    if (dropping_activations)
        return;
    if (std::uncaught_exceptions() > exceptions) {
        try {
            close();
        } catch (...) {
            // IteratorClose preserves the exception already unwinding.
            return;
        }
    } else
        close();
}

/** How a suspended generator goes on: `next()`, `return(value)` or `throw(error)`. */
template <typename T> using Resumption = std::variant<std::monostate, T, std::exception_ptr>;

/** A stored JavaScript iterator: aliases share one advancing cursor. */
template <typename T> class Iterator {
public:
    using promise_type = GeneratorPromise<T>;
    struct Result {
        bool done;
        Nullable<T> value;
        void gc_trace(const TraceVisitor& visitor) const { visitor(value); }
    };
    Iterator() = default;
    template <typename Pull>
        requires(!std::is_same_v<std::remove_cvref_t<Pull>, Iterator>)
    explicit Iterator(Pull&& pull) : pull_(std::forward<Pull>(pull)) {}
    /** A generator's: `resume` also runs its `return` and `throw`. */
    template <typename Pull, typename Resume>
    Iterator(Pull&& pull, Resume&& resume)
        : pull_(std::forward<Pull>(pull)), resume_(std::forward<Resume>(resume)) {}
    [[nodiscard]] Result next() const {
        if (resume_)
            return resume_(Resumption<T>{});
        auto value = pull_();
        return {!value.has_value(), std::move(value)};
    }
    /** A generator's `next`, `return` or `throw`: another iterator has only the first. */
    [[nodiscard]] Result resumed(const Resumption<T>& resumption) const {
        if (!resume_)
            throw NamedError("TypeError", "Iterator has no return method.");
        return resume_(resumption);
    }
    void close() const {
        if (resume_)
            static_cast<void>(resume_(Resumption<T>(std::in_place_index<1>)));
    }
    class Cursor {
    public:
        explicit Cursor(Iterator source) : source_(std::move(source)), value_(source_.pull_()) {}
        Cursor(const Cursor&) = delete;
        Cursor& operator=(const Cursor&) = delete;
        Cursor(Cursor&& other) noexcept
            : source_(std::exchange(other.source_, {})), value_(std::move(other.value_)),
              exceptions_(other.exceptions_) {}
        ~Cursor() noexcept(false) {
            if (value_ && source_.resume_)
                close_iterator([&] { source_.close(); }, exceptions_);
        }
        T& operator*() { return *value_; }
        const T& operator*() const { return *value_; }
        Cursor& operator++() {
            value_ = source_.pull_();
            return *this;
        }
        bool operator==(std::default_sentinel_t) const { return !value_.has_value(); }

    private:
        Iterator source_;
        Nullable<T> value_;
        int exceptions_ = std::uncaught_exceptions();
    };
    [[nodiscard]] Cursor begin() const { return Cursor(*this); }
    [[nodiscard]] std::default_sentinel_t end() const { return {}; }
    [[nodiscard]] std::size_t identity() const { return pull_.identity(); }
    friend bool operator==(const Iterator& left, const Iterator& right) {
        return left.pull_ == right.pull_;
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(pull_);
        visitor(resume_);
    }

private:
    Callback<Nullable<T>()> pull_;
    Callback<Result(const Resumption<T>&)> resume_;
};

/** Shared suspend/yield/close protocol for sync and async generator promises. */
template <typename T> struct GeneratorPromiseBase {
    // Not an aggregate: a coroutine's promise is then default-constructed,
    // never initialized from the coroutine's parameters.
    GeneratorPromiseBase() = default;
    std::exception_ptr error;
    /** How the pending yield goes on, which it takes when the body resumes. */
    Resumption<T> resumption;
    /** The value of the return completion that unwinds the body, or did (`closed`). */
    Nullable<T> returned;
    bool closed = false;
    std::suspend_always initial_suspend() const noexcept { return {}; }
    /** What resumes the pending yield: a `return` or a `throw` leaves it by an exception. */
    void resume_yield() {
        auto received = std::exchange(resumption, {});
        if (received.index() == 0) [[likely]]
            return;
        if (const auto* thrown = std::get_if<2>(&received))
            std::rethrow_exception(*thrown);
        returned = std::move(std::get<1>(received));
        throw GeneratorClose{};
    }
    void return_void() const noexcept {}
    void unhandled_exception() noexcept {
        try {
            throw;
        } catch (const GeneratorClose&) {
            // Requested close completes the generator normally.
            closed = true;
        } catch (...) {
            error = std::current_exception();
        }
    }
    /** The done result of a body that ended without an error. */
    [[nodiscard]] typename Iterator<T>::Result ended() {
        return {true, closed ? std::move(returned) : Nullable<T>()};
    }
    void trace_completion(const TraceVisitor& visitor) const {
        if (const auto* value = std::get_if<1>(&resumption))
            visitor(*value);
        visitor(returned);
    }
};

template <typename T> struct GeneratorPromise : GeneratorPromiseBase<T> {
    GeneratorPromise() = default;
    Nullable<T> value;
    Iterator<T> get_return_object();
    std::suspend_always final_suspend() const noexcept { return {}; }
    struct Yield {
        GeneratorPromise* promise;
        bool await_ready() const noexcept { return false; }
        void await_suspend(std::coroutine_handle<>) const noexcept {}
        void await_resume() const { promise->resume_yield(); }
    };
    Yield yield_value(T result) {
        value = std::move(result);
        return {this};
    }
};

namespace detail {

/**
 * Intrusive registration for suspended generator and async-generator frames so
 * RealmScope teardown destroys abandoned frames whose opaque C++ coroutine
 * locals hold GC references before CollectOnExit sweeps cycles.
 */
struct CoroutineFrameNode {
    CoroutineFrameNode* prev = nullptr;
    CoroutineFrameNode* next = nullptr;
    void* owner = nullptr;
    void (*dispose)(void*) noexcept = nullptr;
};

struct CoroutineFrameList {
    CoroutineFrameNode head{};
    CoroutineFrameList() noexcept {
        head.prev = &head;
        head.next = &head;
    }
    CoroutineFrameList(const CoroutineFrameList&) = delete;
    CoroutineFrameList& operator=(const CoroutineFrameList&) = delete;
    void link(CoroutineFrameNode& node) noexcept {
        if (node.next)
            return;
        node.prev = head.prev;
        node.next = &head;
        head.prev->next = &node;
        head.prev = &node;
    }
    static void unlink(CoroutineFrameNode& node) noexcept {
        if (!node.next)
            return;
        node.prev->next = node.next;
        node.next->prev = node.prev;
        node.prev = nullptr;
        node.next = nullptr;
    }
    ~CoroutineFrameList() noexcept {
        while (head.next != &head) {
            CoroutineFrameNode* node = head.next;
            unlink(*node);
            if (node->dispose)
                node->dispose(node->owner);
        }
    }
};

[[nodiscard]] inline CoroutineFrameList& coroutine_frames() {
    return realm_scratch<CoroutineFrameList>();
}

} // namespace detail

/** A generator call owns suspended source locals; aliases share its position. */
template <typename T> struct GeneratorFrame {
    std::coroutine_handle<GeneratorPromise<T>> handle;
    detail::CoroutineFrameNode frame_node{};
    bool started = false;
    bool executing = false;
    explicit GeneratorFrame(std::coroutine_handle<GeneratorPromise<T>> frame) : handle(frame) {
        frame_node.owner = this;
        frame_node.dispose = &dispose_node;
        detail::coroutine_frames().link(frame_node);
    }
    ~GeneratorFrame() {
        detail::CoroutineFrameList::unlink(frame_node);
        destroy_handle();
    }
    void destroy_handle() noexcept {
        if (handle) {
            const ActivationDrop dropping;
            std::exchange(handle, {}).destroy();
        }
    }
    static void dispose_node(void* owner) noexcept {
        static_cast<GeneratorFrame*>(owner)->destroy_handle();
    }
    void gc_trace(const TraceVisitor& visitor) const {
        if (handle) {
            visitor(handle.promise().value);
            handle.promise().trace_completion(visitor);
        }
    }
    typename Iterator<T>::Result resume(const Resumption<T>& resumption) {
        if (executing)
            throw NamedError("TypeError", "Generator is already running");
        if (handle && resumption.index() != 0 && !started)
            destroy_handle();
        if (!handle) {
            if (const auto* thrown = std::get_if<2>(&resumption))
                std::rethrow_exception(*thrown);
            if (const auto* returned = std::get_if<1>(&resumption))
                return {true, Nullable<T>(*returned)};
            return {true, {}};
        }
        started = true;
        executing = true;
        auto& promise = handle.promise();
        promise.resumption = resumption;
        promise.value = std::nullopt;
        handle.resume();
        executing = false;
        if (!handle.done())
            return {false, std::move(promise.value)};
        const auto error = promise.error;
        auto result = promise.ended();
        std::exchange(handle, {}).destroy();
        if (error)
            std::rethrow_exception(error);
        return result;
    }
};

template <typename T> Iterator<T> GeneratorPromise<T>::get_return_object() {
    auto frame = make_gc_shared<GeneratorFrame<T>>(
        std::coroutine_handle<GeneratorPromise<T>>::from_promise(*this));
    const auto pull = make_closure(frame, [](auto& owner) {
        auto step = owner->resume({});
        return step.done ? Nullable<T>() : std::move(step.value);
    });
    return Iterator<T>(
        pull, make_closure(std::move(frame), [](auto& owner, const Resumption<T>& resumption) {
            return owner->resume(resumption);
        }));
}

/** Keep the last yielded slot pinned until the next pull. Deleting it or
 * clearing the Set can then append entries before iteration resumes. */
template <typename Yield, typename T, bool Entries> struct SetCursor {
    std::optional<Set<T>> values;
    std::optional<InsertionOrderedIterator<T, true>> cursor;
    Nullable<Yield> operator()() {
        if (!values)
            return {};
        const Set<T>& source = *values;
        if (cursor)
            ++*cursor;
        else
            cursor.emplace(source.begin());
        if (*cursor == source.end()) {
            cursor.reset();
            values.reset();
            return {};
        }
        const T value = **cursor;
        if constexpr (Entries)
            return Nullable<Yield>::yielded(Yield{value, value});
        else
            return Nullable<Yield>::yielded(value);
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(values);
        visitor(cursor);
    }
};

template <typename Yield, bool Entries, typename T>
[[nodiscard]] Iterator<Yield> set_iterator(const Set<T>& values) {
    return Iterator<Yield>(SetCursor<Yield, T, Entries>{values, {}});
}

/** Which part of each entry a Map iterator yields. */
enum class MapPart { keys, values, entries };

/** One step of a `keys`, `values` or `entries` iterator over a key and its value. */
template <typename Yield, MapPart Part, typename K, typename V>
[[nodiscard]] Nullable<Yield> map_part_yielded(const K& key, const V& value) {
    if constexpr (Part == MapPart::keys)
        return Nullable<Yield>::yielded(key);
    else if constexpr (Part == MapPart::values)
        return Nullable<Yield>::yielded(value);
    else
        return Nullable<Yield>::yielded(Yield{key, value});
}

/** The default projector keeps no state while accepting the existing nullptr sentinel. */
struct NoMapEntryProjector {
    constexpr NoMapEntryProjector() = default;
    constexpr NoMapEntryProjector(std::nullptr_t) noexcept {}
};

/** A live Map iterator, pinned to its last yielded slot as SetCursor is. */
template <typename Yield, typename K, typename V, MapPart Part,
          typename EntryProjector = std::nullptr_t>
struct MapCursor {
    std::optional<Map<K, V>> values;
    std::optional<InsertionOrderedIterator<std::pair<K, V>, true>> cursor;
    using ProjectorStorage = std::conditional_t<std::is_same_v<EntryProjector, std::nullptr_t>,
                                                NoMapEntryProjector, EntryProjector>;
    BBLITE_NO_UNIQUE_ADDRESS ProjectorStorage project_entry{};
    Nullable<Yield> operator()() {
        if (!values)
            return {};
        const Map<K, V>& source = *values;
        if (cursor)
            ++*cursor;
        else
            cursor.emplace(source.begin());
        if (*cursor == source.end()) {
            cursor.reset();
            values.reset();
            return {};
        }
        const auto& entry = **cursor;
        if constexpr (Part == MapPart::entries && !std::is_same_v<EntryProjector, std::nullptr_t>)
            return Nullable<Yield>::yielded(project_entry(entry.first, entry.second));
        else
            return map_part_yielded<Yield, Part>(entry.first, entry.second);
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(values);
        visitor(cursor);
    }
};

template <typename Yield, MapPart Part, typename K, typename V,
          typename EntryProjector = std::nullptr_t>
[[nodiscard]] Iterator<Yield> map_iterator(const Map<K, V>& values, EntryProjector project = {}) {
    // Only stateless entry conversion is accepted; the cursor traces every owner itself.
    static_assert(std::is_same_v<EntryProjector, std::nullptr_t> ||
                  std::is_empty_v<EntryProjector>);
    return Iterator<Yield>(
        MapCursor<Yield, K, V, Part, EntryProjector>{values, {}, std::move(project)});
}

/**
 * A stored JavaScript iterable: each iteration calls its source's
 * `[Symbol.iterator]()`. An Array, Set or Map opens a fresh live iterator;
 * an iterator source returns itself, so iterations share its position.
 */
template <typename T> class Iterable {
public:
    Iterable() = default;
    explicit Iterable(Callback<Iterator<T>()> open) : open_(std::move(open)) {}
    [[nodiscard]] Iterator<T> iterator() const { return open_(); }
    [[nodiscard]] auto begin() const { return iterator().begin(); }
    [[nodiscard]] std::default_sentinel_t end() const { return {}; }
    void gc_trace(const TraceVisitor& visitor) const { visitor(open_); }

private:
    Callback<Iterator<T>()> open_;
};

template <typename T> using Span = std::span<T>;

/**
 * Fixed-length JavaScript numeric array storage.
 *
 * A TypeScript tuple is still an Array object: assigning it to another field
 * or record preserves identity, while `[...tuple]` explicitly makes a copy.
 * Keeping the fixed extent avoids the allocation and bounds metadata of the
 * general Array wrapper without losing that reference behavior.
 */
template <std::size_t N> class Tuple {
public:
    using value_type = double;
    using Storage = std::array<double, N>;
    using RetainedStorage = NumberStorage;
    using iterator = typename RetainedStorage::iterator;
    using const_iterator = typename RetainedStorage::const_iterator;

    Tuple()
        : values_(detail::make_recycled_vector<RetainedStorage>(
              [](RetainedStorage& storage) { storage.resize(N); })) {}
    Tuple(std::initializer_list<double> values)
        : values_(detail::make_recycled_vector<RetainedStorage>(
              [&](RetainedStorage& storage) { storage.assign(values); })) {
        if (values.size() != N) {
            throw std::runtime_error("Tuple initializer has the wrong length.");
        }
    }
    Tuple(Storage values)
        : values_(detail::make_recycled_vector<RetainedStorage>(
              [&](RetainedStorage& storage) { storage.assign(values.begin(), values.end()); })) {}
    /** The same JavaScript array as a number Array of exactly N elements. */
    explicit Tuple(std::shared_ptr<RetainedStorage> values) : values_(std::move(values)) {
        if (!values_ || values_->size() != N)
            throw std::runtime_error("An array asserted as a " + std::to_string(N) +
                                     "-element tuple has another length.");
    }
    [[nodiscard]] const std::shared_ptr<RetainedStorage>& retained_storage() const {
        return values_;
    }

    [[nodiscard]] double& operator[](std::size_t index) { return (*values_)[index]; }
    [[nodiscard]] const double& operator[](std::size_t index) const { return (*values_)[index]; }
    [[nodiscard]] constexpr std::size_t size() const { return N; }
    [[nodiscard]] constexpr bool empty() const { return N == 0; }
    [[nodiscard]] const void* identity() const { return values_.get(); }
    [[nodiscard]] bool operator==(const Tuple& other) const { return values_ == other.values_; }
    [[nodiscard]] bool operator==(const Array<double>& other) const {
        return identity() == other.identity();
    }
    [[nodiscard]] double* data() { return values_->data(); }
    [[nodiscard]] const double* data() const { return values_->data(); }
    [[nodiscard]] iterator begin() { return values_->begin(); }
    [[nodiscard]] const_iterator begin() const { return values_->begin(); }
    [[nodiscard]] iterator end() { return values_->end(); }
    [[nodiscard]] const_iterator end() const { return values_->end(); }

    [[nodiscard]] Tuple clone() const {
        Tuple result;
        std::copy(values_->begin(), values_->end(), result.values_->begin());
        return result;
    }

private:
    std::shared_ptr<RetainedStorage> values_;
};

/** Fixed heterogeneous tuple lanes retain the identity of the JS array. */
template <typename... T> class Product {
public:
    using Storage = std::tuple<T...>;
    Product() : values_(make_gc_shared_if<gc_traceable<Storage>, Storage>()) {}
    Product(T... values)
        : values_(make_gc_shared_if<gc_traceable<Storage>, Storage>(std::move(values)...)) {}
    template <std::size_t I> [[nodiscard]] auto& get() const { return std::get<I>(*values_); }
    [[nodiscard]] constexpr std::size_t size() const { return sizeof...(T); }
    [[nodiscard]] const void* identity() const { return values_.get(); }
    [[nodiscard]] bool operator==(const Product& other) const { return values_ == other.values_; }
    void gc_trace(const TraceVisitor& visitor) const { visitor(values_); }

private:
    std::shared_ptr<Storage> values_;
};
namespace gc {
template <typename... T> struct Traceable<Product<T...>> : Traceable<std::tuple<T...>> {};
} // namespace gc

/**
 * Primitive number spelling for JavaScript string interpolation, written
 * into a caller's buffer. The finite path uses the shortest round-trippable
 * spelling supplied by `to_chars`, with an integer fast path for the
 * coordinates and ids a scene keys its maps by; the exceptional spellings
 * follow ECMAScript rather than the implementation-defined C library names.
 * This is the one formatter, shared by `number_to_string` and `concat`, so a
 * key built either way spells the same text.
 */
using NumberTextBuffer = std::array<char, 64>;

[[nodiscard]] inline std::string_view format_number(double value, NumberTextBuffer& buffer) {
    if (std::isnan(value))
        return "NaN";
    if (value == std::numeric_limits<double>::infinity())
        return "Infinity";
    if (value == -std::numeric_limits<double>::infinity())
        return "-Infinity";
    constexpr double int32_min = -2147483648.0;
    constexpr double int32_limit = 2147483648.0;
    if (value >= int32_min && value < int32_limit) {
        const auto integer = static_cast<std::int32_t>(value);
        if (static_cast<double>(integer) == value) {
            // Integer coordinates and ids are repeatedly interpolated into
            // JavaScript string keys. A small direct-mapped working set per
            // execution thread keeps those pure conversions from rerunning
            // to_chars in hot Map/Set loops; a collision only replaces an
            // entry and never affects the returned spelling.
            struct CachedIntegerText {
                std::int32_t value = 0;
                std::uint8_t length = 0;
                bool valid = false;
                std::array<char, 12> text{};
            };
            static thread_local std::array<CachedIntegerText, 32> cache;
            auto& entry = cache[static_cast<std::uint32_t>(integer) & 31u];
            if (!entry.valid || entry.value != integer) {
                const auto converted = std::to_chars(
                    entry.text.data(), entry.text.data() + entry.text.size(), integer);
                assert(converted.ec == std::errc{});
                entry.value = integer;
                entry.length = static_cast<std::uint8_t>(converted.ptr - entry.text.data());
                entry.valid = true;
            }
            return std::string_view(entry.text.data(), entry.length);
        }
    }
    NumberTextBuffer shortest;
    const auto converted = number_chars::to_chars(
        shortest.data(), shortest.data() + shortest.size(), value, shortest_number_format);
    assert(converted.ec == std::errc{});
    const auto exponent_start = std::find(shortest.data(), converted.ptr, 'e');
    char* output = buffer.data();
    if (exponent_start == converted.ptr) {
        output = std::copy(shortest.data(), converted.ptr, output);
    } else {
        int exponent = 0;
        const char* exponent_digits = exponent_start + 1;
        if (*exponent_digits == '+')
            ++exponent_digits;
        [[maybe_unused]] const auto parsed =
            std::from_chars(exponent_digits, converted.ptr, exponent);
        assert(parsed.ec == std::errc{} && parsed.ptr == converted.ptr);
        if (exponent >= -6 && exponent < 21) {
            // JavaScript uses fixed notation in [1e-6, 1e21).
            const char* digits = shortest.data();
            if (*digits == '-') {
                *output++ = *digits++;
            }
            int point = exponent + 1;
            if (point <= 0) {
                *output++ = '0';
                *output++ = '.';
                for (int zero = point; zero < 0; ++zero)
                    *output++ = '0';
            }
            for (; digits != exponent_start; ++digits) {
                if (*digits == '.')
                    continue;
                if (point == 0 && exponent >= 0)
                    *output++ = '.';
                *output++ = *digits;
                --point;
            }
            while (point-- > 0)
                *output++ = '0';
        } else {
            output = std::copy(shortest.data(), exponent_start + 1, output);
            if (exponent >= 0)
                *output++ = '+';
            const auto written = std::to_chars(output, buffer.data() + buffer.size(), exponent);
            assert(written.ec == std::errc{});
            output = written.ptr;
        }
    }
    return std::string_view(buffer.data(), static_cast<std::size_t>(output - buffer.data()));
}

[[nodiscard]] inline std::string number_to_string(double value) {
    NumberTextBuffer buffer;
    return std::string(format_number(value, buffer));
}

[[nodiscard]] inline std::string error_to_string(const std::string& name,
                                                 const std::string& message) {
    if (name.empty())
        return message;
    if (message.empty())
        return name;
    return name + ": " + message;
}

/**
 * JavaScript string concatenation, `a + b + c` and a template literal
 * alike, built in one buffer. The operand-at-a-time `std::string +` chain
 * this replaces made a temporary per operator, and a number operand went
 * through a `std::string` of its own before it was appended; here each
 * number is spelled straight into the result. A concatenation is not
 * sequenced in C++ either way, so this changes nothing about evaluation
 * order.
 */
/**
 * A number operand of a concatenation. The wrapper is explicit so that a
 * boolean, which JavaScript spells "true"/"false", can never reach the
 * number formatter through an implicit conversion.
 */
struct NumberPart {
    explicit NumberPart(double value) : value(value) {}
    double value;
};

/** A number operand that may be absent, which then joins as `absent`. */
struct OptionalNumberPart {
    OptionalNumberPart(const std::optional<double>& value, std::string_view absent)
        : value(value), absent(absent) {}
    std::optional<double> value;
    std::string_view absent;
};

/** The text of a string operand that may be absent, which then joins as `absent`; read in place. */
[[nodiscard]] inline std::string_view text_or(const std::optional<std::string>& value,
                                              std::string_view absent) {
    return value ? std::string_view(*value) : absent;
}
/** The text of a boolean operand that may be absent, which then joins as `absent`. */
[[nodiscard]] inline std::string_view text_or(const std::optional<bool>& value,
                                              std::string_view absent) {
    return value ? std::string_view(*value ? "true" : "false") : absent;
}

/** Whether `part` begins with a lone low surrogate that would join `tail`'s trailing lone high one (WTF-8). */
[[nodiscard]] inline bool joins_lone_surrogates(std::string_view tail, std::string_view part) {
    const auto size = tail.size();
    return size >= 3 && part.size() >= 3 && static_cast<unsigned char>(tail[size - 3]) == 0xedu &&
           (static_cast<unsigned char>(tail[size - 2]) & 0xf0u) == 0xa0u &&
           (static_cast<unsigned char>(tail[size - 1]) & 0xc0u) == 0x80u &&
           static_cast<unsigned char>(part[0]) == 0xedu &&
           (static_cast<unsigned char>(part[1]) & 0xf0u) == 0xb0u &&
           (static_cast<unsigned char>(part[2]) & 0xc0u) == 0x80u;
}

inline void concat_append(std::string& target, std::string_view part) {
    // New neighbors can turn two WTF-8 lone surrogates into one UTF-8
    // scalar. Keep storage canonical so ordinary native equality agrees.
    const auto size = target.size();
    if (joins_lone_surrogates(target, part)) {
        const auto high = ((static_cast<unsigned char>(target[size - 2]) & 0x0fu) << 6u) |
                          (static_cast<unsigned char>(target[size - 1]) & 0x3fu);
        const auto low = ((static_cast<unsigned char>(part[1]) & 0x0fu) << 6u) |
                         (static_cast<unsigned char>(part[2]) & 0x3fu);
        const auto point = 0x10000u + (high << 10u) + low;
        target.resize(size - 3);
        target.push_back(static_cast<char>(0xf0u | (point >> 18u)));
        for (unsigned byte = 3; byte > 0; --byte)
            target.push_back(static_cast<char>(0x80u | ((point >> (6u * (byte - 1u))) & 0x3fu)));
        part.remove_prefix(3);
    }
    target.append(part);
}
inline void concat_append(std::string& target, NumberPart part) {
    NumberTextBuffer buffer;
    target.append(format_number(part.value, buffer));
}
inline void concat_append(std::string& target, const OptionalNumberPart& part) {
    if (part.value)
        concat_append(target, NumberPart(*part.value));
    else
        concat_append(target, part.absent);
}

/**
 * One operand of a short concatenation copied into its stack buffer at
 * `out`: false when it does not fit, or would join two lone surrogates
 * (`concat_append` owns that rewrite).
 */
[[nodiscard]] inline bool concat_spell(char*& out, const char* begin, const char* end,
                                       std::string_view part) {
    if (part.size() > static_cast<std::size_t>(end - out) ||
        joins_lone_surrogates(std::string_view(begin, static_cast<std::size_t>(out - begin)), part))
        return false;
    out = std::copy(part.begin(), part.end(), out);
    return true;
}
[[nodiscard]] inline bool concat_spell(char*& out, const char*, const char* end, NumberPart part) {
    NumberTextBuffer buffer;
    const std::string_view spelled = format_number(part.value, buffer);
    if (spelled.size() > static_cast<std::size_t>(end - out))
        return false;
    out = std::copy(spelled.begin(), spelled.end(), out);
    return true;
}

[[nodiscard]] inline bool concat_spell(char*& out, const char* begin, const char* end,
                                       const OptionalNumberPart& part) {
    return part.value ? concat_spell(out, begin, end, NumberPart(*part.value))
                      : concat_spell(out, begin, end, part.absent);
}

// A long concatenation's reservation: its text operands, and room for the
// longest number spelling (25 characters) per number.
[[nodiscard]] inline std::size_t concat_size(std::string_view part) { return part.size(); }
[[nodiscard]] inline std::size_t concat_size(NumberPart) { return 25; }
[[nodiscard]] inline std::size_t concat_size(const OptionalNumberPart&) { return 25; }

template <typename... Parts> [[nodiscard]] inline std::string concat(const Parts&... parts) {
    // A short result -- a key such as "-3,12" -- is assembled in one stack
    // buffer and constructed once; a longer one grows into one reservation.
    std::array<char, 64> text{};
    char* out = text.data();
    if ((concat_spell(out, text.data(), text.data() + text.size(), parts) && ...))
        return std::string(text.data(), static_cast<std::size_t>(out - text.data()));
    std::string result;
    result.reserve((std::size_t{0} + ... + concat_size(parts)));
    (concat_append(result, parts), ...);
    return result;
}

/**
 * The recent results of a pure function of numbers that returns a string --
 * a Map key such as "3,-2" -- so repeated arguments reuse the spelling
 * instead of recomputing it. Arguments compare by bit pattern; only a result
 * held in the string's inline buffer is kept, so a reuse never allocates.
 */
template <std::size_t Arguments, std::size_t Entries = 4> class RecentStrings {
public:
    template <typename Compute>
    [[nodiscard]] std::string remember(const std::array<double, Arguments>& arguments,
                                       Compute&& compute) {
        std::array<std::uint64_t, Arguments> bits{};
        for (std::size_t index = 0; index < Arguments; ++index)
            bits[index] = std::bit_cast<std::uint64_t>(arguments[index]);
        for (const Entry& entry : entries_) {
            if (!entry.valid)
                continue;
            bool same = true;
            for (std::size_t index = 0; index < Arguments; ++index)
                same = same && entry.bits[index] == bits[index];
            if (same)
                return entry.result;
        }
        std::string result = std::forward<Compute>(compute)();
        if (result.size() <= std::string().capacity()) {
            entries_[next_] = Entry{bits, result, true};
            next_ = (next_ + 1) % Entries;
        }
        return result;
    }

private:
    struct Entry {
        std::array<std::uint64_t, Arguments> bits{};
        std::string result;
        bool valid = false;
    };
    std::array<Entry, Entries> entries_{};
    std::size_t next_ = 0;
};

// The fraction digits toFixed and toExponential take: ToIntegerOrInfinity of
// the argument, which must lie in [0, 100].
[[nodiscard]] inline int number_fraction_digits(double precision, const char* argument) {
    const double integer = std::isnan(precision) ? 0.0 : std::trunc(precision);
    if (integer < 0 || integer > 100)
        throw NamedError("RangeError", std::string(argument) + " must be between 0 and 100");
    return static_cast<int>(integer);
}

// Whether to_chars's ties-to-even rounding of the finite nonzero `value` at
// `digits` decimals (a negative count rounds to a multiple of 10^-digits)
// took the smaller of two equally near candidates, where ECMAScript takes the
// larger magnitude. The test reads the exact binary fraction, not a rounded
// multiplication by 10^digits.
[[nodiscard]] inline bool number_tie_rounded_down(double value, int digits) {
    const auto bits = std::bit_cast<std::uint64_t>(std::abs(value));
    const auto encoded_exponent = static_cast<int>((bits >> 52u) & 0x7ffu);
    const std::uint64_t significand =
        (bits & 0x000fffffffffffffull) | (encoded_exponent ? 0x0010000000000000ull : 0);
    assert(significand != 0);
    const int trailing = std::countr_zero(significand);
    const int exponent = encoded_exponent ? encoded_exponent - 1075 : -1074;
    // |value| * 10^digits is odd * 5^digits * 2^(exponent + trailing + digits):
    // a tie is an odd count of halves.
    if (exponent + trailing + digits != -1)
        return false;
    std::uint64_t halves = significand >> trailing;
    // A negative count divides by 5^-digits, which the odd significand must hold.
    for (int power = digits; power < 0; ++power) {
        if (halves % 5 != 0)
            return false;
        halves /= 5;
    }
    // The candidates are (halves - 1) / 2 and (halves + 1) / 2, and 5^digits is
    // 1 modulo 4: ties-to-even took the smaller when halves is 1 modulo 4.
    return (halves & 3u) == 1u;
}

// Runtime Number.prototype.toFixed for retained UI values. JavaScript falls
// back to its ordinary number spelling at 1e21, preserves the exceptional
// spellings, and prints positive or negative zero without a minus sign.
[[nodiscard]] inline std::string number_to_fixed(double value, double precision) {
    const int digits = number_fraction_digits(precision, "toFixed() digits argument");
    if (std::isnan(value))
        return "NaN";
    if (value == std::numeric_limits<double>::infinity())
        return "Infinity";
    if (value == -std::numeric_limits<double>::infinity())
        return "-Infinity";
    if (std::abs(value) >= 1e21)
        return number_to_string(value);
    if (value == 0.0) {
        return digits == 0 ? std::string("0")
                           : std::string("0.") + std::string(static_cast<std::size_t>(digits), '0');
    }
    std::array<char, 160> buffer{};
    const auto converted = number_chars::to_chars(buffer.data(), buffer.data() + buffer.size(),
                                                  value, number_chars::chars_format::fixed, digits);
    assert(converted.ec == std::errc{});
    // The last digit a rounded-down tie kept is even, so the increment never carries.
    if (number_tie_rounded_down(value, digits))
        ++converted.ptr[-1];
    return std::string(buffer.data(), converted.ptr);
}

// Runtime Number.prototype.toExponential: the significand to_chars rounds to
// `digits` decimals, a tie taking the larger magnitude as for toFixed.
[[nodiscard]] inline std::string number_to_exponential(double value, double precision) {
    if (!std::isfinite(value))
        return number_to_string(value);
    const int digits = number_fraction_digits(precision, "toExponential() argument");
    std::string result = value < 0.0 ? "-" : "";
    int exponent = 0;
    if (value == 0.0) {
        result += '0';
        if (digits > 0) {
            result += '.';
            result.append(static_cast<std::size_t>(digits), '0');
        }
    } else {
        std::array<char, 128> buffer{};
        const auto converted =
            number_chars::to_chars(buffer.data(), buffer.data() + buffer.size(), std::abs(value),
                                   number_chars::chars_format::scientific, digits);
        assert(converted.ec == std::errc{});
        const std::string_view text(buffer.data(),
                                    static_cast<std::size_t>(converted.ptr - buffer.data()));
        const auto marker = text.find('e');
        [[maybe_unused]] const auto parsed =
            std::from_chars(text.data() + marker + 2, converted.ptr, exponent);
        assert(parsed.ec == std::errc{});
        if (text[marker + 1] == '-')
            exponent = -exponent;
        // The printed exponent: a carry that raised it leaves no tie there.
        if (number_tie_rounded_down(value, digits - exponent))
            ++buffer[marker - 1];
        result.append(buffer.data(), marker);
    }
    result += exponent < 0 ? "e-" : "e+";
    result += std::to_string(exponent < 0 ? -exponent : exponent);
    return result;
}

// Runtime Number.prototype.toPrecision with a precision: the `precision`
// significant digits toExponential rounds, spelled in fixed notation where
// their exponent e is -6 <= e < precision, in exponential notation otherwise.
[[nodiscard]] inline std::string number_to_precision(double value, double precision) {
    if (!std::isfinite(value))
        return number_to_string(value);
    const double integer = std::isnan(precision) ? 0.0 : std::trunc(precision);
    if (integer < 1 || integer > 100)
        throw NamedError("RangeError", "toPrecision() argument must be between 1 and 100");
    const int digits = static_cast<int>(integer);
    const std::string exponential = number_to_exponential(value, digits - 1);
    const auto marker = exponential.find('e');
    const int exponent = std::stoi(exponential.substr(marker + 1));
    if (exponent < -6 || exponent >= digits)
        return exponential;
    const bool negative = exponential.front() == '-';
    std::string significand;
    for (std::size_t index = negative ? 1 : 0; index < marker; ++index)
        if (exponential[index] != '.')
            significand += exponential[index];
    std::string result = negative ? "-" : "";
    if (exponent >= 0) {
        const auto whole = static_cast<std::size_t>(exponent) + 1;
        result.append(significand, 0, whole);
        if (whole < significand.size()) {
            result += '.';
            result.append(significand, whole);
        }
    } else {
        result += "0.";
        result.append(static_cast<std::size_t>(-exponent - 1), '0');
        result += significand;
    }
    return result;
}

[[nodiscard]] inline double math_sign(double value) {
    if (std::isnan(value) || value == 0.0)
        return value;
    return value > 0.0 ? 1.0 : -1.0;
}

[[nodiscard]] inline float fround_f32(double value) noexcept {
    // Clamp overflow explicitly: an out-of-range floating conversion is
    // undefined in C++, while JavaScript returns the corresponding infinity.
    // Negated comparison lets NaN through directly, preserving its exact NaN bits.
    constexpr double max_f32 = static_cast<double>(std::numeric_limits<float>::max());
    if (!(std::abs(value) > max_f32)) [[likely]]
        return static_cast<float>(value);
    constexpr double overflow = 0x1.ffffffp127;
    const float mag = std::abs(value) >= overflow ? std::numeric_limits<float>::infinity()
                                                  : std::numeric_limits<float>::max();
    return std::signbit(value) ? -mag : mag;
}

[[nodiscard]] inline double math_fround(double value) noexcept {
    return static_cast<double>(fround_f32(value));
}

[[nodiscard]] inline double math_clz32(double value) {
    return static_cast<double>(std::countl_zero(numeric_store_value<std::uint32_t>(value)));
}

[[nodiscard]] inline bool number_is_integer(double value) {
    return std::isfinite(value) && std::trunc(value) == value;
}

[[nodiscard]] inline bool number_is_safe_integer(double value) {
    return number_is_integer(value) && std::abs(value) <= 9007199254740991.0;
}

/**
 * ECMA-262's relative-index rule: a negative index counts back from the
 * end, and either sign clamps into `[0, length]`. Every ranged builtin the
 * lowerer serves -- `slice`, `fill`, `copyWithin` -- resolves each of its
 * endpoints through exactly this, so it is stated once here rather than
 * once per operation.
 */
[[nodiscard]] inline std::size_t relative_index(std::size_t length, double raw) {
    if (std::isnan(raw))
        return 0;
    const double size = static_cast<double>(length);
    double index = std::trunc(raw);
    if (index < 0.0)
        index += size;
    if (index <= 0.0)
        return 0;
    if (index >= size)
        return length;
    return static_cast<std::size_t>(index);
}

[[nodiscard]] inline std::pair<std::size_t, std::size_t>
relative_slice_bounds(std::size_t length, double begin_value, double end_value) {
    const auto begin = relative_index(length, begin_value);
    // An end before the begin is an empty range in every one of these
    // operations -- the spec writes it as a `max(final - from, 0)` count
    // rather than as a clamp, and the two agree on every input.
    const auto end = std::max(begin, relative_index(length, end_value));
    return {begin, end};
}

/** ASCII lowercase of one byte; other bytes, UTF-8 included, are unchanged. */
[[nodiscard]] constexpr char ascii_lower(char character) {
    return character >= 'A' && character <= 'Z' ? static_cast<char>(character - 'A' + 'a')
                                                : character;
}

/** ASCII lowercase, the one case fold of header names, URL schemes and hosts and MIME types. */
[[nodiscard]] inline std::string string_lower(std::string value) {
    for (char& character : value)
        character = ascii_lower(character);
    return value;
}

/** JavaScript's WhiteSpace and LineTerminator code points, which trimming and number parsing skip. */
[[nodiscard]] inline bool is_js_whitespace(char32_t point) {
    return (point >= 0x09 && point <= 0x0d) || point == 0x20 || point == 0xa0 || point == 0x1680 ||
           (point >= 0x2000 && point <= 0x200a) || point == 0x2028 || point == 0x2029 ||
           point == 0x202f || point == 0x205f || point == 0x3000 || point == 0xfeff;
}

/** The code point of the (W)UTF-8 sequence starting at `index`, and its byte length. */
[[nodiscard]] inline std::pair<char32_t, std::size_t> code_point_at(const std::string& value,
                                                                    std::size_t index) {
    const auto lead = static_cast<unsigned char>(value[index]);
    const std::size_t length = lead < 0x80u ? 1 : lead < 0xe0u ? 2 : lead < 0xf0u ? 3 : 4;
    if (index + length > value.size())
        return {static_cast<char32_t>(lead), 1};
    char32_t point = length == 1 ? lead : lead & (0x7fu >> length);
    for (std::size_t byte = 1; byte < length; ++byte)
        point = (point << 6u) | (static_cast<unsigned char>(value[index + byte]) & 0x3fu);
    return {point, length};
}

// The first byte past the leading JavaScript white space.
[[nodiscard]] inline std::size_t trimmed_begin(const std::string& value) {
    std::size_t begin = 0;
    while (begin < value.size()) {
        const auto [point, length] = code_point_at(value, begin);
        if (!is_js_whitespace(point))
            break;
        begin += length;
    }
    return begin;
}

// The end of the text before the trailing JavaScript white space, never before `begin`.
[[nodiscard]] inline std::size_t trimmed_end(const std::string& value, std::size_t begin) {
    std::size_t end = value.size();
    while (end > begin) {
        std::size_t start = end - 1;
        while (start > begin && (static_cast<unsigned char>(value[start]) & 0xc0u) == 0x80u)
            --start;
        if (!is_js_whitespace(code_point_at(value, start).first))
            break;
        end = start;
    }
    return end;
}

[[nodiscard]] inline std::string string_trim(const std::string& value) {
    const std::size_t begin = trimmed_begin(value);
    return value.substr(begin, trimmed_end(value, begin) - begin);
}

[[nodiscard]] inline std::string string_trim_start(const std::string& value) {
    return value.substr(trimmed_begin(value));
}

[[nodiscard]] inline std::string string_trim_end(const std::string& value) {
    return value.substr(0, trimmed_end(value, 0));
}

/**
 * The end of the longest decimal literal at `index` (an optional sign,
 * digits with an optional fraction, and an exponent when digits follow
 * it), or `index` itself when it has no digits.
 */
[[nodiscard]] inline std::size_t decimal_literal_end(std::string_view value, std::size_t index) {
    const auto digit = [&](std::size_t at) {
        return at < value.size() && value[at] >= '0' && value[at] <= '9';
    };
    const std::size_t start = index;
    if (index < value.size() && (value[index] == '+' || value[index] == '-'))
        ++index;
    std::size_t digits = 0;
    for (; digit(index); ++index)
        ++digits;
    if (index < value.size() && value[index] == '.')
        for (++index; digit(index); ++index)
            ++digits;
    if (digits == 0)
        return start;
    if (index < value.size() && (value[index] == 'e' || value[index] == 'E')) {
        std::size_t exponent = index + 1;
        if (exponent < value.size() && (value[exponent] == '+' || value[exponent] == '-'))
            ++exponent;
        if (digit(exponent)) {
            while (digit(exponent))
                ++exponent;
            index = exponent;
        }
    }
    return index;
}

/** A signed `Infinity` at `index`: its value and where it ends. */
[[nodiscard]] inline std::optional<std::pair<double, std::size_t>>
infinity_at(std::string_view value, std::size_t index) {
    const bool has_sign = index < value.size() && (value[index] == '+' || value[index] == '-');
    const std::size_t word = index + (has_sign ? 1 : 0);
    if (value.substr(word, 8) != "Infinity")
        return std::nullopt;
    const double infinity = std::numeric_limits<double>::infinity();
    return std::pair{has_sign && value[index] == '-' ? -infinity : infinity, word + 8};
}

/** A letter or digit's value as a digit of radix up to 36, or -1. */
[[nodiscard]] inline int radix_digit(char character) {
    return character >= '0' && character <= '9'   ? character - '0'
           : character >= 'a' && character <= 'z' ? character - 'a' + 10
           : character >= 'A' && character <= 'Z' ? character - 'A' + 10
                                                  : -1;
}

/**
 * An unsigned `0x`/`0o`/`0b` integer literal's value, correctly rounded
 * (NaN when it has no digits or one outside its radix), or nothing when
 * `text` is not one.
 */
[[nodiscard]] inline std::optional<double> radix_integer_literal(std::string_view text) {
    if (text.size() < 2 || text[0] != '0')
        return std::nullopt;
    const char tag = text[1];
    const int bits = tag == 'x' || tag == 'X'   ? 4
                     : tag == 'o' || tag == 'O' ? 3
                     : tag == 'b' || tag == 'B' ? 1
                                                : 0;
    if (bits == 0)
        return std::nullopt;
    // The digits' bits, regrouped as hexadecimal, which strtod rounds correctly.
    std::string binary;
    for (const char character : text.substr(2)) {
        const int digit = radix_digit(character);
        if (digit < 0 || digit >= (1 << bits))
            return std::numeric_limits<double>::quiet_NaN();
        for (int bit = bits - 1; bit >= 0; --bit)
            binary.push_back(((digit >> bit) & 1) != 0 ? '1' : '0');
    }
    if (binary.empty())
        return std::numeric_limits<double>::quiet_NaN();
    binary.insert(0, (4 - binary.size() % 4) % 4, '0');
    std::string hexadecimal = "0x";
    for (std::size_t at = 0; at < binary.size(); at += 4) {
        int nibble = 0;
        for (std::size_t bit = at; bit < at + 4; ++bit)
            nibble = nibble * 2 + (binary[bit] - '0');
        hexadecimal.push_back("0123456789abcdef"[nibble]);
    }
    return std::strtod(hexadecimal.c_str(), nullptr);
}

/**
 * JavaScript `parseFloat`: leading white space, then a signed decimal
 * literal or `Infinity`; anything else in front is NaN and anything after
 * the number is ignored.
 */
[[nodiscard]] inline double parse_float(const std::string& value) {
    const std::size_t start = trimmed_begin(value);
    if (const auto infinity = infinity_at(value, start))
        return infinity->first;
    const std::size_t end = decimal_literal_end(value, start);
    return end == start ? std::numeric_limits<double>::quiet_NaN()
                        : std::strtod(value.substr(start, end - start).c_str(), nullptr);
}

/**
 * `Number.prototype.toString(radix)`: the radix as an integer (NaN is 0),
 * checked before anything else; the shortest fraction that names the number,
 * as browsers spell it; radix 10 is the ordinary spelling.
 */
[[nodiscard]] inline std::string number_to_string_radix(double value, double radix_value) {
    const double whole = std::isnan(radix_value) ? 0.0 : std::trunc(radix_value);
    if (whole < 2.0 || whole > 36.0)
        throw NamedError("RangeError", "toString() radix argument must be between 2 and 36");
    const int radix = static_cast<int>(whole);
    if (radix == 10 || !std::isfinite(value))
        return number_to_string(value);
    constexpr std::string_view digits = "0123456789abcdefghijklmnopqrstuvwxyz";
    const double magnitude = std::fabs(value);
    double integer = std::floor(magnitude);
    double fraction = magnitude - integer;
    // Half the distance to the next double: digits below it name no other number.
    double delta =
        fraction == 0.0
            ? 1.0
            : std::max(std::numeric_limits<double>::denorm_min(),
                       0.5 * (std::nextafter(magnitude, std::numeric_limits<double>::infinity()) -
                              magnitude));
    std::string fraction_digits;
    while (fraction >= delta) {
        fraction *= radix;
        delta *= radix;
        const int digit = static_cast<int>(fraction);
        fraction_digits += digits[static_cast<std::size_t>(digit)];
        fraction -= digit;
        if ((fraction > 0.5 || (fraction == 0.5 && (digit & 1) != 0)) && fraction + delta > 1.0) {
            // Rounded up: a last digit that cannot grow carries to the one before.
            while (!fraction_digits.empty() &&
                   fraction_digits.back() == digits[static_cast<std::size_t>(radix - 1)])
                fraction_digits.pop_back();
            if (fraction_digits.empty())
                integer += 1.0;
            else
                fraction_digits.back() = digits[digits.find(fraction_digits.back()) + 1];
            break;
        }
    }
    // The integer digits come out least significant first; those below a double's precision are 0.
    constexpr double exact_integers = 9007199254740992.0;
    std::string low_digits;
    if (integer >= exact_integers) {
        while (integer / radix >= exact_integers) {
            integer /= radix;
            low_digits += '0';
        }
        while (integer >= exact_integers) {
            const double remainder = std::fmod(integer, static_cast<double>(radix));
            low_digits += digits[static_cast<std::size_t>(remainder)];
            integer = (integer - remainder) / radix;
        }
        std::reverse(low_digits.begin(), low_digits.end());
    }
    // The sign and the 53 bits left, in the smallest radix.
    std::array<char, 54> high_digits{};
    std::size_t first = high_digits.size();
    auto rest = static_cast<std::uint64_t>(integer);
    const auto base = static_cast<unsigned>(radix);
    if (std::has_single_bit(base)) {
        const int width = std::countr_zero(base);
        do {
            high_digits[--first] = digits[static_cast<std::size_t>(rest & (base - 1u))];
            rest >>= width;
        } while (rest != 0);
    } else {
        do {
            high_digits[--first] = digits[static_cast<std::size_t>(rest % base)];
            rest /= base;
        } while (rest != 0);
    }
    if (value < 0.0)
        high_digits[--first] = '-';
    std::string result(high_digits.data() + first, high_digits.size() - first);
    result += low_digits;
    if (!fraction_digits.empty())
        result += '.' + fraction_digits;
    return result;
}

/** The bytes of the encoded sequence starting at `offset`, cut at the end of `value`. */
[[nodiscard]] inline std::size_t string_sequence_size(std::string_view value, std::size_t offset) {
    const auto lead = static_cast<unsigned char>(value[offset]);
    const std::size_t count = lead < 0x80u              ? 1u
                              : (lead & 0xe0u) == 0xc0u ? 2u
                              : (lead & 0xf0u) == 0xe0u ? 3u
                              : (lead & 0xf8u) == 0xf0u ? 4u
                                                        : 1u;
    return std::min(count, value.size() - offset);
}

// JavaScript string iteration yields one Unicode code point as a string.
// Native strings are UTF-8, so retain each complete encoded sequence.
[[nodiscard]] inline Array<std::string> string_characters(const std::string& value) {
    Array<std::string> result;
    for (std::size_t offset = 0; offset < value.size();) {
        const std::size_t count = string_sequence_size(value, offset);
        result.push_back(value.substr(offset, count));
        offset += count;
    }
    return result;
}

// UTF-16 indexing over native UTF-8 strings. Lone surrogates use WTF-8 so
// slicing through a surrogate pair retains the JavaScript code unit.
class StringCodeUnitCursor {
public:
    explicit StringCodeUnitCursor(const std::string& value) : value_(value) {}

    [[nodiscard]] std::optional<char16_t> next() {
        if (trailing_)
            return std::exchange(trailing_, std::nullopt);
        if (index_ == value_.size())
            return {};
        const auto lead = static_cast<unsigned char>(value_[index_++]);
        if (lead >= 0x80u && (lead < 0xc2u || lead > 0xf4u))
            throw std::runtime_error("Invalid UTF-8 string.");
        std::uint32_t point = lead;
        const unsigned count = lead < 0x80 ? 0u : lead < 0xe0 ? 1u : lead < 0xf0 ? 2u : 3u;
        if (count)
            point &= (1u << (6u - count)) - 1u;
        for (unsigned byte = 0; byte < count; ++byte) {
            if (index_ == value_.size() ||
                (static_cast<unsigned char>(value_[index_]) & 0xc0u) != 0x80u)
                throw std::runtime_error("Invalid UTF-8 string.");
            point = (point << 6u) | (static_cast<unsigned char>(value_[index_++]) & 0x3fu);
        }
        if ((count == 1 && point < 0x80u) || (count == 2 && point < 0x800u) ||
            (count == 3 && point < 0x10000u) || point > 0x10ffffu)
            throw std::runtime_error("Invalid UTF-8 string.");
        if (point > 0xffffu) {
            point -= 0x10000u;
            trailing_ = static_cast<char16_t>(0xdc00u + (point & 0x3ffu));
            return static_cast<char16_t>(0xd800u + (point >> 10u));
        }
        return static_cast<char16_t>(point);
    }

private:
    const std::string& value_;
    std::size_t index_ = 0;
    std::optional<char16_t> trailing_;
};

[[nodiscard]] inline double string_char_code_at(const std::string& value, double index_value) {
    const double index = std::isnan(index_value) ? 0.0 : std::trunc(index_value);
    if (index >= 0 && std::isfinite(index)) {
        StringCodeUnitCursor cursor(value);
        std::size_t position = 0;
        while (const auto unit = cursor.next()) {
            if (static_cast<double>(position++) == index)
                return static_cast<double>(*unit);
        }
    }
    return std::numeric_limits<double>::quiet_NaN();
}

[[nodiscard]] inline std::u16string string_code_units(const std::string& value) {
    std::u16string units;
    StringCodeUnitCursor cursor(value);
    while (const auto unit = cursor.next())
        units.push_back(*unit);
    return units;
}

/** `String.prototype.split`; an empty separator splits between UTF-16 code units (a pair's halves too). */
[[nodiscard]] inline Array<std::string> string_split(const std::string& value,
                                                     const std::string& separator) {
    Array<std::string> result;
    if (separator.empty()) {
        StringCodeUnitCursor cursor(value);
        while (const auto unit = cursor.next())
            result.push_back(string_from_code_units(std::u16string(1, *unit)));
        return result;
    }
    std::size_t begin = 0;
    while (true) {
        const std::size_t end = value.find(separator, begin);
        if (end == std::string::npos) {
            result.push_back(value.substr(begin));
            return result;
        }
        result.push_back(value.substr(begin, end - begin));
        begin = end + separator.size();
    }
}

/** `String.prototype.toUpperCase`: Unicode's full mapping (`ß` -> `SS`), locale-independent. */
[[nodiscard]] inline std::string string_to_upper_case(const std::string& value) {
    using namespace unicode_case;
    std::string result;
    result.reserve(value.size());
    for (std::size_t index = 0; index < value.size();) {
        const auto [point, length] = code_point_at(value, index);
        if (const char* text = special_text(upper_specials, point))
            result += text;
        else if (const char32_t mapped = mapped_point(upper_runs, point); mapped != point)
            append_utf8(result, mapped);
        else
            result.append(value, index, length);
        index += length;
    }
    return result;
}

/**
 * Unicode's Final_Sigma: a capital sigma ends a word when a cased letter
 * precedes it and none follows (skipping case-ignorable points each way).
 */
[[nodiscard]] inline bool final_sigma(const std::string& value, std::size_t index,
                                      std::size_t length) {
    using namespace unicode_case;
    bool preceded = false;
    for (std::size_t at = index; at > 0;) {
        std::size_t lead = at - 1;
        while (lead > 0 && (static_cast<unsigned char>(value[lead]) & 0xc0u) == 0x80u)
            --lead;
        const char32_t point = code_point_at(value, lead).first;
        at = lead;
        if (in_ranges(case_ignorable_ranges, point))
            continue;
        preceded = in_ranges(cased_ranges, point);
        break;
    }
    if (!preceded)
        return false;
    for (std::size_t at = index + length; at < value.size();) {
        const auto [point, size] = code_point_at(value, at);
        at += size;
        if (!in_ranges(case_ignorable_ranges, point))
            return !in_ranges(cased_ranges, point);
    }
    return true;
}

/** `String.prototype.toLowerCase`: Unicode's full mapping with Final_Sigma, locale-independent. */
[[nodiscard]] inline std::string string_to_lower_case(const std::string& value) {
    using namespace unicode_case;
    std::string result;
    result.reserve(value.size());
    for (std::size_t index = 0; index < value.size();) {
        const auto [point, length] = code_point_at(value, index);
        if (point == 0x3a3 && final_sigma(value, index, length))
            append_utf8(result, 0x3c2);
        else if (const char* text = special_text(lower_specials, point))
            result += text;
        else if (const char32_t mapped = mapped_point(lower_runs, point); mapped != point)
            append_utf8(result, mapped);
        else
            result.append(value, index, length);
        index += length;
    }
    return result;
}

/** UTF-16 code units in canonical WTF-8 text: one per sequence, two per four-byte one. */
[[nodiscard]] inline std::size_t string_unit_count(std::string_view value) {
    std::size_t count = 0;
    for (const char byte : value) {
        const auto bits = static_cast<unsigned char>(byte);
        if ((bits & 0xc0u) != 0x80u)
            count += bits >= 0xf0u ? 2u : 1u;
    }
    return count;
}

// The UTF-16 position searches over canonical WTF-8 storage, where a pair is
// one four-byte sequence and a lone surrogate three bytes. A needle holding
// no lone surrogate can neither begin nor end inside a pair of the receiver,
// so its byte matches are exactly its UTF-16 matches: the search runs over
// bytes and converts only a position (walking the prefix up to it) or a
// found offset. A needle holding a lone surrogate searches UTF-16 units.
namespace string_search_detail {
/**
 * Where a position lands: the clamped UTF-16 position (ToIntegerOrInfinity,
 * NaN and negatives 0, at most the length) and the byte offset of the code
 * point it starts, or of the pair it falls inside.
 */
struct Landing {
    std::size_t position;
    std::size_t offset;
    bool inside_pair;
};

[[nodiscard]] inline Landing land(std::string_view value, double position) {
    const double target = position > 0.0 ? std::trunc(position) : 0.0;
    std::size_t index = 0, offset = 0;
    while (offset < value.size() && static_cast<double>(index) < target) {
        const std::size_t size = string_sequence_size(value, offset);
        if (size == 4 && static_cast<double>(index + 1) == target)
            return {index + 1, offset, true};
        index += size == 4 ? 2u : 1u;
        offset += size;
    }
    return {index, offset, false};
}

[[nodiscard]] inline bool holds_lone_surrogate(std::string_view search) {
    for (std::size_t at = 0; at + 1 < search.size(); ++at)
        if (static_cast<unsigned char>(search[at]) == 0xedu &&
            static_cast<unsigned char>(search[at + 1]) >= 0xa0u)
            return true;
    return false;
}

/** A position over UTF-16 units, clamped as `land` clamps it. */
[[nodiscard]] inline std::size_t unit_position(std::size_t length, double position) {
    return relative_index(length, position > 0.0 ? position : 0.0);
}

[[nodiscard]] inline double found_index(std::size_t index) {
    return index == std::string::npos ? -1.0 : static_cast<double>(index);
}
} // namespace string_search_detail

/** `String.prototype.indexOf`: the first UTF-16 index at or after the position. */
[[nodiscard]] inline double string_index_of(const std::string& value, const std::string& search,
                                            double position = 0.0) {
    using namespace string_search_detail;
    if (holds_lone_surrogate(search)) {
        const auto units = string_code_units(value);
        return found_index(
            units.find(string_code_units(search), unit_position(units.size(), position)));
    }
    const auto at = land(value, position);
    // The empty needle is found at the position itself; any other cannot
    // begin at a pair's second half, so the search starts after the pair.
    if (search.empty())
        return static_cast<double>(at.position);
    const std::size_t from = at.offset + (at.inside_pair ? 4u : 0u);
    const std::size_t found = value.find(search, from);
    return found == std::string::npos
               ? -1.0
               : static_cast<double>(
                     at.position + (at.inside_pair ? 1u : 0u) +
                     string_unit_count(std::string_view(value).substr(from, found - from)));
}

/** `String.prototype.includes`: whether the needle occurs at or after the position. */
[[nodiscard]] inline bool string_includes(const std::string& value, const std::string& search,
                                          double position = 0.0) {
    using namespace string_search_detail;
    if (search.empty())
        return true;
    if (holds_lone_surrogate(search))
        return string_index_of(value, search, position) >= 0.0;
    const auto at = land(value, position);
    return value.find(search, at.offset + (at.inside_pair ? 4u : 0u)) != std::string::npos;
}

/** `String.prototype.lastIndexOf`: the last UTF-16 index at or before the position (NaN is +∞). */
[[nodiscard]] inline double
string_last_index_of(const std::string& value, const std::string& search,
                     double position = std::numeric_limits<double>::infinity()) {
    using namespace string_search_detail;
    const double from = std::isnan(position) ? std::numeric_limits<double>::infinity() : position;
    if (holds_lone_surrogate(search)) {
        const auto units = string_code_units(value);
        return found_index(
            units.rfind(string_code_units(search), unit_position(units.size(), from)));
    }
    // A position at or past the byte length is past the UTF-16 length too.
    if (from >= static_cast<double>(value.size())) {
        if (search.empty())
            return static_cast<double>(string_unit_count(value));
        const std::size_t found = value.rfind(search);
        return found == std::string::npos ? -1.0
                                          : static_cast<double>(string_unit_count(
                                                std::string_view(value).substr(0, found)));
    }
    const auto at = land(value, from);
    if (search.empty())
        return static_cast<double>(at.position);
    // Inside a pair the latest start is the pair's own.
    const std::size_t found = value.rfind(search, at.offset);
    return found == std::string::npos
               ? -1.0
               : static_cast<double>(string_unit_count(std::string_view(value).substr(0, found)));
}

/** `String.prototype.startsWith` with a UTF-16 start position. */
[[nodiscard]] inline bool string_starts_with(const std::string& value, const std::string& prefix,
                                             double position = 0.0) {
    using namespace string_search_detail;
    if (holds_lone_surrogate(prefix)) {
        const auto units = string_code_units(value);
        return std::u16string_view(units)
            .substr(unit_position(units.size(), position))
            .starts_with(string_code_units(prefix));
    }
    const auto at = land(value, position);
    // A pair's second half begins only the empty prefix.
    return at.inside_pair ? prefix.empty()
                          : std::string_view(value).substr(at.offset).starts_with(prefix);
}

/** `String.prototype.endsWith` with a UTF-16 end position (an absent one is the length). */
[[nodiscard]] inline bool
string_ends_with(const std::string& value, const std::string& suffix,
                 double end_position = std::numeric_limits<double>::infinity()) {
    using namespace string_search_detail;
    if (holds_lone_surrogate(suffix)) {
        const auto units = string_code_units(value);
        return std::u16string_view(units)
            .substr(0, unit_position(units.size(), end_position))
            .ends_with(string_code_units(suffix));
    }
    if (end_position >= static_cast<double>(value.size()))
        return value.ends_with(suffix);
    const auto at = land(value, end_position);
    // A pair's first half ends only the empty suffix.
    return at.inside_pair ? suffix.empty()
                          : std::string_view(value).substr(0, at.offset).ends_with(suffix);
}

[[nodiscard]] inline std::string string_from_code_units(const std::u16string& units) {
    std::string result;
    for (std::size_t index = 0; index < units.size(); ++index) {
        std::uint32_t point = units[index];
        if (point >= 0xd800u && point <= 0xdbffu && index + 1 < units.size() &&
            units[index + 1] >= 0xdc00u && units[index + 1] <= 0xdfffu) {
            point = 0x10000u + ((point - 0xd800u) << 10u) + (units[++index] - 0xdc00u);
        }
        if (point < 0x80u)
            result.push_back(static_cast<char>(point));
        else {
            const unsigned count = point < 0x800u ? 1u : point < 0x10000u ? 2u : 3u;
            result.push_back(static_cast<char>((0xffu << (7u - count)) | (point >> (6u * count))));
            for (unsigned byte = count; byte > 0; --byte)
                result.push_back(
                    static_cast<char>(0x80u | ((point >> (6u * (byte - 1u))) & 0x3fu)));
        }
    }
    return result;
}

[[nodiscard]] inline double string_length(const std::string& value) {
    return static_cast<double>(string_unit_count(value));
}

/** `String.prototype.slice`, over UTF-16 units; ASCII text slices its bytes. */
[[nodiscard]] inline std::string string_slice(const std::string& value, double begin_value,
                                              double end_value) {
    if (string_unit_count(value) == value.size()) {
        const auto [begin, end] = relative_slice_bounds(value.size(), begin_value, end_value);
        return value.substr(begin, end - begin);
    }
    const auto units = string_code_units(value);
    const auto [begin, end] = relative_slice_bounds(units.size(), begin_value, end_value);
    return string_from_code_units(units.substr(begin, end - begin));
}

[[nodiscard]] inline std::string string_substring(const std::string& value, double start,
                                                  double end) {
    const auto units = string_code_units(value);
    auto first = relative_index(units.size(), std::isnan(start) ? 0.0 : std::max(0.0, start));
    auto last = relative_index(units.size(), std::isnan(end) ? 0.0 : std::max(0.0, end));
    if (first > last)
        std::swap(first, last);
    return string_from_code_units(units.substr(first, last - first));
}

/** `String.prototype.substr(start, length)`, over UTF-16 units. */
[[nodiscard]] inline std::string string_substr(const std::string& value, double start,
                                               double length) {
    const auto units = string_code_units(value);
    const auto first = relative_index(units.size(), start);
    const double count =
        std::clamp(to_integer_or_infinity(length), 0.0, static_cast<double>(units.size() - first));
    return string_from_code_units(units.substr(first, static_cast<std::size_t>(count)));
}

[[nodiscard]] inline std::string string_repeat(const std::string& value, double count) {
    const double given = count;
    count = std::isnan(count) ? 0.0 : std::trunc(count);
    if (!std::isfinite(count) || count < 0.0)
        throw NamedError("RangeError", "Invalid count value: " + number_to_string(given));
    if (value.empty() || count == 0.0)
        return {};
    std::string result;
    // V8's longest string.
    if (count * string_length(value) > 536870888.0)
        throw NamedError("RangeError", "Invalid string length");
    const auto repetitions = static_cast<std::size_t>(count);
    result.reserve(value.size() * repetitions);
    for (std::size_t index = 0; index < repetitions; ++index)
        concat_append(result, value);
    return result;
}

[[nodiscard]] inline Nullable<std::string> string_relative_at(const std::string& value,
                                                              double index) {
    index = std::isnan(index) ? 0.0 : std::trunc(index);
    if (!std::isfinite(index))
        return {};
    if (index < 0.0)
        index += string_length(value);
    if (index < 0.0)
        return {};
    StringCodeUnitCursor cursor(value);
    for (std::size_t offset = 0; const auto unit = cursor.next(); ++offset)
        if (static_cast<double>(offset) == index)
            return string_from_code_units(std::u16string(1, *unit));
    return {};
}

/** Numeric string properties index UTF-16 code units without truncating or wrapping. */
[[nodiscard]] inline Nullable<std::string> string_index(const std::string& value, double index) {
    if (!std::isfinite(index) || index < 0.0 || std::trunc(index) != index)
        return {};
    return string_relative_at(value, index);
}

/**
 * A function-local view of a string nothing changes: its length, counted
 * once, and its UTF-16 units, which are its bytes where it is ASCII and are
 * decoded once, up to the last one read, where it is not.
 */
class StringIndex {
public:
    explicit StringIndex(const std::string& value) : text_(value), cursor_(value) {}
    StringIndex(const StringIndex&) = delete;
    StringIndex& operator=(const StringIndex&) = delete;

    [[nodiscard]] std::optional<char16_t> at(double index) {
        if (!(index >= 0.0 && index < length()) || std::trunc(index) != index)
            return {};
        const auto position = static_cast<std::size_t>(index);
        if (*length_ == text_.size())
            return static_cast<char16_t>(text_[position]);
        while (units_.size() <= position)
            units_.push_back(cursor_.next().value());
        return units_[position];
    }

    /** `text.length`. */
    [[nodiscard]] double length() {
        if (!length_)
            length_ = string_unit_count(text_);
        return static_cast<double>(*length_);
    }

private:
    const std::string& text_;
    StringCodeUnitCursor cursor_;
    std::u16string units_;
    std::optional<std::size_t> length_;
};

[[nodiscard]] inline double string_length(StringIndex& value) { return value.length(); }

[[nodiscard]] inline Nullable<std::string> string_index(StringIndex& value, double index) {
    const auto unit = value.at(index);
    return unit ? Nullable<std::string>(string_from_code_units(std::u16string(1, *unit)))
                : Nullable<std::string>{};
}

[[nodiscard]] inline double string_char_code_at(StringIndex& value, double index) {
    const auto unit = value.at(std::isnan(index) ? 0.0 : std::trunc(index));
    return unit ? static_cast<double>(*unit) : std::numeric_limits<double>::quiet_NaN();
}

/** The code point `unit` starts: with the unit `next()` gives where the two are a pair. */
template <typename Next> [[nodiscard]] double code_point_from(char16_t unit, Next&& next) {
    std::uint32_t point = unit;
    if (point >= 0xd800u && point <= 0xdbffu) {
        const std::optional<char16_t> low = next();
        if (low && *low >= 0xdc00u && *low <= 0xdfffu)
            point = 0x10000u + ((point - 0xd800u) << 10u) + (*low - 0xdc00u);
    }
    return static_cast<double>(point);
}

[[nodiscard]] inline Nullable<double> string_code_point_at(const std::string& value, double index) {
    index = std::isnan(index) ? 0.0 : std::trunc(index);
    if (!std::isfinite(index) || index < 0.0)
        return {};
    StringCodeUnitCursor cursor(value);
    for (std::size_t offset = 0; const auto unit = cursor.next(); ++offset)
        if (static_cast<double>(offset) == index)
            return code_point_from(*unit, [&] { return cursor.next(); });
    return {};
}

[[nodiscard]] inline Nullable<double> string_code_point_at(StringIndex& value, double index) {
    index = std::isnan(index) ? 0.0 : std::trunc(index);
    const auto unit = value.at(index);
    return unit ? Nullable<double>(code_point_from(*unit, [&] { return value.at(index + 1.0); }))
                : Nullable<double>{};
}

template <typename Replacement>
[[nodiscard]] std::string string_replace_matches(const std::string& value,
                                                 const std::string& search,
                                                 Replacement&& replacement, bool all) {
    const auto input = string_code_units(value);
    const auto pattern = string_code_units(search);
    std::u16string result;
    std::size_t consumed = 0, position = input.find(pattern);
    while (position != std::u16string::npos) {
        result.append(input, consumed, position - consumed);
        result += replacement(input, pattern, position);
        consumed = position + pattern.size();
        if (!all || (pattern.empty() && position == input.size()))
            break;
        position = input.find(pattern, position + std::max<std::size_t>(1, pattern.size()));
    }
    result.append(input, consumed);
    return string_from_code_units(result);
}

[[nodiscard]] inline std::string string_replace(const std::string& value, const std::string& search,
                                                const std::string& replacement, bool all) {
    const auto substitute = string_code_units(replacement);
    return string_replace_matches(
        value, search,
        [&](const auto& input, const auto& pattern, std::size_t position) {
            return match_substitution(input, position, pattern.size(), substitute);
        },
        all);
}

template <typename Replacement>
[[nodiscard]] std::string string_replace_with(const std::string& value, const std::string& search,
                                              Replacement&& replacement, bool all) {
    return string_replace_matches(
        value, search,
        [&](const auto&, const auto& pattern, std::size_t position) {
            return string_code_units(
                replacement(string_from_code_units(pattern), static_cast<double>(position), value));
        },
        all);
}

/**
 * JavaScript's string-to-number conversion: white space around a signed
 * decimal literal, a signed `Infinity` or an unsigned `0x`/`0o`/`0b`
 * integer; white space alone is 0 and anything else NaN.
 */
[[nodiscard]] inline double number_from_string(const std::string& value) {
    const std::size_t begin = trimmed_begin(value);
    const std::string_view text(value.data() + begin, trimmed_end(value, begin) - begin);
    if (text.empty())
        return 0.0;
    if (const auto infinity = infinity_at(text, 0); infinity && infinity->second == text.size())
        return infinity->first;
    if (const auto integer = radix_integer_literal(text))
        return *integer;
    return decimal_literal_end(text, 0) == text.size()
               ? std::strtod(std::string(text).c_str(), nullptr)
               : std::numeric_limits<double>::quiet_NaN();
}

/**
 * How many digits name their number as a 64-bit integer that becomes the
 * right double: 19 fit in radix 10, which rounds once, and 10 are exact in
 * every radix (36^10 < 2^53).
 */
[[nodiscard]] constexpr std::size_t integer_digits(int radix) { return radix == 10 ? 19 : 10; }

/**
 * The number more than `integer_digits` digits name. Radix 10 and the powers
 * of two round once, to even; another radix is accumulated in parts of 32
 * bits, whose rounding is the one browsers give.
 */
[[nodiscard]] inline double long_digits_value(std::string_view digits, int radix) {
    if (radix == 10)
        return std::strtod(std::string(digits).c_str(), nullptr);
    if (std::has_single_bit(static_cast<unsigned>(radix))) {
        // 54 bits, then one that says whether any later one is set.
        const int width = std::countr_zero(static_cast<unsigned>(radix));
        std::uint64_t bits = 0;
        int dropped = 0;
        bool sticky = false;
        for (const char each : digits)
            for (int bit = width - 1; bit >= 0; --bit) {
                const bool set = ((radix_digit(each) >> bit) & 1) != 0;
                if ((bits >> 53u) == 0) {
                    bits = bits * 2 + (set ? 1u : 0u);
                } else {
                    dropped += dropped < 4096 ? 1 : 0;
                    sticky = sticky || set;
                }
            }
        return std::ldexp(static_cast<double>(bits * 2 + (sticky ? 1u : 0u)), dropped - 1);
    }
    constexpr std::uint32_t maximum_multiplier = 0xffffffffu / 36u;
    const auto base = static_cast<std::uint32_t>(radix);
    double result = 0.0;
    for (std::size_t index = 0; index < digits.size();) {
        std::uint32_t part = 0;
        std::uint32_t multiplier = 1;
        for (; index < digits.size() && multiplier * base <= maximum_multiplier; ++index) {
            part = part * base + static_cast<std::uint32_t>(radix_digit(digits[index]));
            multiplier *= base;
        }
        result = result * multiplier + part;
    }
    return result;
}

/** JavaScript parseInt over a string and a validated literal radix. */
[[nodiscard]] inline double parse_int(const std::string& value, int radix) {
    std::size_t index = trimmed_begin(value);
    bool negative = false;
    if (index < value.size() && (value[index] == '+' || value[index] == '-')) {
        negative = value[index] == '-';
        ++index;
    }
    const bool allow_prefix = radix == 0 || radix == 16;
    if (radix == 0)
        radix = 10;
    if (allow_prefix && index + 1 < value.size() && value[index] == '0' &&
        (value[index + 1] == 'x' || value[index + 1] == 'X')) {
        index += 2;
        radix = 16;
    }
    const std::size_t begin = index;
    // Wraps past `integer_digits`, where it is not read.
    std::uint64_t integer = 0;
    for (; index < value.size(); ++index) {
        const int digit = radix_digit(value[index]);
        if (digit < 0 || digit >= radix)
            break;
        integer = integer * static_cast<unsigned>(radix) + static_cast<unsigned>(digit);
    }
    const std::size_t count = index - begin;
    if (count == 0)
        return std::numeric_limits<double>::quiet_NaN();
    const double parsed =
        count <= integer_digits(radix)
            ? static_cast<double>(integer)
            : long_digits_value(std::string_view(value).substr(begin, count), radix);
    return negative ? -parsed : parsed;
}

[[nodiscard]] inline std::string string_from_char_code(double value) {
    const double finite = std::isfinite(value) ? std::trunc(value) : 0.0;
    const double wrapped = std::fmod(finite, 65536.0);
    const auto code = static_cast<std::uint16_t>(wrapped < 0.0 ? wrapped + 65536.0 : wrapped);
    return string_from_code_units(std::u16string(1, static_cast<char16_t>(code)));
}

/** `String.fromCharCode` over its code units: an argument list or a spread sequence. */
template <typename Range>
[[nodiscard]] inline std::string string_from_char_codes(const Range& values) {
    std::string result;
    result.reserve(values.size());
    for (const double value : values) {
        concat_append(result, string_from_char_code(value));
    }
    return result;
}

[[nodiscard]] inline std::string string_from_char_codes(std::initializer_list<double> values) {
    return string_from_char_codes<std::initializer_list<double>>(values);
}

/** `String.fromCodePoint`: each value must be an integer code point; adjacent surrogates pair. */
[[nodiscard]] inline std::string string_from_code_points(std::initializer_list<double> values) {
    std::u16string units;
    units.reserve(values.size());
    for (const double value : values) {
        if (!(value >= 0.0 && value <= 1114111.0) || std::trunc(value) != value)
            throw NamedError("RangeError", "Invalid code point " + number_to_string(value));
        auto point = static_cast<std::uint32_t>(value);
        if (point > 0xffffu) {
            point -= 0x10000u;
            units.push_back(static_cast<char16_t>(0xd800u + (point >> 10u)));
            units.push_back(static_cast<char16_t>(0xdc00u + (point & 0x3ffu)));
        } else
            units.push_back(static_cast<char16_t>(point));
    }
    return string_from_code_units(units);
}

// The UTF-16 units `padStart`/`padEnd` add: none once the value reaches the
// length or when the fill is empty.
[[nodiscard]] inline std::size_t pad_needed(const std::string& value, double target_length_value,
                                            const std::string& fill) {
    const auto target_length =
        static_cast<std::size_t>(std::max(0.0, std::trunc(target_length_value)));
    const std::size_t length = string_unit_count(value);
    return length >= target_length || fill.empty() ? 0 : target_length - length;
}

// `fill` repeated to exactly `needed` UTF-16 units, appended in place.
inline void append_fill(std::string& target, std::size_t needed, const std::string& fill) {
    if (string_unit_count(fill) == fill.size()) {
        const std::size_t end = target.size() + needed;
        target.reserve(end);
        while (target.size() < end)
            target += fill;
        target.resize(end);
        return;
    }
    const auto units = string_code_units(fill);
    std::u16string padding;
    padding.reserve(needed);
    while (padding.size() < needed)
        padding += units;
    padding.resize(needed);
    concat_append(target, string_from_code_units(padding));
}

[[nodiscard]] inline std::string
string_pad_start(const std::string& value, double target_length_value, const std::string& fill) {
    const std::size_t needed = pad_needed(value, target_length_value, fill);
    if (needed == 0)
        return value;
    std::string result;
    result.reserve(needed + value.size());
    append_fill(result, needed, fill);
    concat_append(result, value);
    return result;
}

[[nodiscard]] inline std::string
string_pad_end(const std::string& value, double target_length_value, const std::string& fill) {
    const std::size_t needed = pad_needed(value, target_length_value, fill);
    if (needed == 0)
        return value;
    std::string result = value;
    append_fill(result, needed, fill);
    return result;
}

/** `String.prototype.charAt`: the code unit at the index, or the empty string. */
[[nodiscard]] inline std::string string_char_at(const std::string& value, double index) {
    // Unlike `at`, a negative index never counts from the end.
    if (index <= -1.0)
        return {};
    const auto unit = string_relative_at(value, index);
    return unit.has_value() ? *unit : std::string{};
}

[[nodiscard]] inline std::string string_char_at(StringIndex& value, double index) {
    const auto unit = value.at(std::isnan(index) ? 0.0 : std::trunc(index));
    return unit ? string_from_code_units(std::u16string(1, *unit)) : std::string{};
}

/** `values.length`: a size is below 2^63, and a signed one is a double in one instruction. */
template <typename Values> [[nodiscard]] inline double array_length(const Values& values) {
    return static_cast<double>(static_cast<std::int64_t>(values.size()));
}

template <typename T>
[[nodiscard]] inline Array<T> array_slice(const Array<T>& values, double begin_value,
                                          double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    const auto first = values.elements().begin();
    Array<T> sliced(first + begin, first + end);
    if (values.has_empty_slots()) [[unlikely]]
        for (std::size_t index = begin; index < end; ++index)
            sliced.set_slots(index - begin, index - begin + 1, values.slot(index));
    return sliced;
}

/** A slice of a readonly view is a new array the caller owns. */
template <typename T>
[[nodiscard]] inline Array<std::remove_const_t<T>> array_slice(Span<T> values, double begin_value,
                                                               double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    return Array<std::remove_const_t<T>>(values.begin() + begin, values.begin() + end);
}

/** JavaScript Array.join with an explicit element-to-string projection. */
template <typename Range, typename Projection>
[[nodiscard]] inline std::string array_join(const Range& values, const std::string& separator,
                                            Projection projection) {
    std::string result;
    // An empty slot of an Array is an empty text.
    if constexpr (requires { values.has_empty_slots(); })
        if (values.has_empty_slots()) [[unlikely]] {
            for (std::size_t index = 0; index < values.size(); ++index) {
                if (index > 0)
                    concat_append(result, separator);
                if (values.slot(index) == Slot::element)
                    concat_append(result, projection(values[index]));
            }
            return result;
        }
    bool first = true;
    for (const auto& value : values) {
        if (!first) {
            concat_append(result, separator);
        }
        concat_append(result, projection(value));
        first = false;
    }
    return result;
}

template <typename Range>
[[nodiscard]] inline std::string array_join(const Range& values, const std::string& separator) {
    return array_join(values, separator, [](const auto& value) -> const auto& { return value; });
}

/**
 * A stable merge sort asking only whether `b` goes before `a`: a
 * comparator need not be consistent (std::stable_sort's would be undefined).
 */
template <typename T, typename Before> void merge_sort(std::vector<T>& values, Before before) {
    std::vector<T> merged(values.size());
    for (std::size_t width = 1; width < values.size(); width *= 2) {
        for (std::size_t low = 0; low < values.size(); low += 2 * width) {
            const std::size_t middle = std::min(low + width, values.size());
            const std::size_t high = std::min(low + 2 * width, values.size());
            std::size_t left = low, right = middle, out = low;
            while (left < middle && right < high)
                merged[out++] =
                    before(values[right], values[left]) ? values[right++] : values[left++];
            while (left < middle)
                merged[out++] = values[left++];
            while (right < high)
                merged[out++] = values[right++];
        }
        std::swap(values, merged);
    }
}

/** `Array.prototype.sort()` with no comparator over strings: stable, ascending UTF-16
 * code units. An `Array` shares its storage, so the caller's array is the one sorted. */
template <typename Strings> [[nodiscard]] inline Strings string_array_sort(Strings values) {
    std::stable_sort(values.begin(), values.end(),
                     [](const std::string& left, const std::string& right) {
                         return string_code_units(left) < string_code_units(right);
                     });
    return values;
}

/** `%TypedArray%.prototype.subarray`: a view over the same bytes for a numeric range. */
template <typename Values>
[[nodiscard]] inline Values typed_array_subarray(const Values& values, double begin_value,
                                                 double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    using Element = typename Values::value_type;
    return Values(values.buffer(),
                  static_cast<double>(values.byte_offset() + begin * sizeof(Element)),
                  static_cast<double>(end - begin));
}

/** `%TypedArray%.prototype.slice` copies a numeric range into fresh storage. */
template <typename Values>
[[nodiscard]] inline Values typed_array_slice(const Values& values, double begin_value,
                                              double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    if constexpr (requires { values.copy_range(begin, end); })
        return values.copy_range(begin, end);
    else
        return Values(values.begin() + begin, values.begin() + end);
}

/** `subarray` and `slice` of the Uint8Array view, whose storage is its own class. */
[[nodiscard]] inline U8Array typed_array_subarray(const U8Array& values, double begin_value,
                                                  double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    return values.subarray(begin, end);
}
[[nodiscard]] inline U8Array typed_array_slice(const U8Array& values, double begin_value,
                                               double end_value) {
    const auto [begin, end] = relative_slice_bounds(values.size(), begin_value, end_value);
    return values.slice(begin, end);
}

/** `%TypedArray%.prototype.reverse`: the elements reversed in place; the result is the receiver. */
template <typename Values> inline Values typed_array_reverse(Values values) {
    values.buffer().require_attached();
    for (std::size_t low = 0, high = values.size(); low + 1 < high; ++low, --high) {
        const auto first = values.load(low);
        values.store(low, values.load(high - 1));
        values.store(high - 1, first);
    }
    return values;
}

/** `ArrayBuffer`/`SharedArrayBuffer.prototype.slice`: a new buffer of the same class holding a copy of the relative byte range. */
[[nodiscard]] inline ArrayBuffer array_buffer_slice(const ArrayBuffer& buffer, double begin_value,
                                                    double end_value) {
    buffer.require_attached();
    const auto [begin, end] = relative_slice_bounds(buffer.byte_length(), begin_value, end_value);
    std::vector<std::uint8_t> bytes(buffer.data() + begin, buffer.data() + end);
    if (buffer.shared())
        return ArrayBuffer::shared_bytes(std::move(bytes));
    return ArrayBuffer(std::move(bytes));
}

// `array.indexOf(value)` — the first strictly-equal element, or -1.
// JavaScript compares primitives by value and objects by identity, and
// every element type reaching here is a scalar or a handle id, so a
// plain `==` is that comparison. NaN matches nothing in either
// language, for the same reason.
// One search over every indexed container (Array, a readonly span, a pinned
// body's std::vector, a constant std::array, a typed array's numbers). The
// needle takes the container's element type, so a literal argument converts
// to it instead of deducing a second, conflicting type.
// The search starts at the relative index `from`.
template <typename Values>
[[nodiscard]] inline double
array_index_of(const Values& values, const typename Values::value_type& value, double from = 0.0) {
    for (std::size_t index = relative_index(values.size(), from); index < values.size(); ++index) {
        if (values[index] == value && slot_holds(values, index))
            return static_cast<double>(index);
    }
    return -1.0;
}

/** `includes(value, fromIndex)`: SameValueZero, so a NaN needle finds a NaN element. */
template <typename Values>
[[nodiscard]] inline bool
array_includes(const Values& values, const typename Values::value_type& value, double from = 0.0) {
    for (std::size_t index = relative_index(values.size(), from); index < values.size(); ++index) {
        if (detail::same_value_zero(static_cast<typename Values::value_type>(values[index]),
                                    value) &&
            slot_holds(values, index))
            return true;
    }
    return false;
}

/** `array_index_of` a value that may be undefined, which an undefined slot is and a hole is not. */
template <typename T>
[[nodiscard]] inline double array_index_of(const Array<T>& values, const std::optional<T>& value,
                                           double from = 0.0) {
    if (value)
        return array_index_of(values, *value, from);
    for (std::size_t index = relative_index(values.size(), from);
         values.has_empty_slots() && index < values.size(); ++index)
        if (values.slot(index) == Slot::undefined)
            return static_cast<double>(index);
    return -1.0;
}

/** `array_includes` of a value that may be undefined, as every empty slot is to it. */
template <typename T>
[[nodiscard]] inline bool array_includes(const Array<T>& values, const std::optional<T>& value,
                                         double from = 0.0) {
    if (value)
        return array_includes(values, *value, from);
    for (std::size_t index = relative_index(values.size(), from);
         values.has_empty_slots() && index < values.size(); ++index)
        if (values.slot(index) != Slot::element)
            return true;
    return false;
}

template <typename Values, typename T>
    requires std::is_enum_v<T>
[[nodiscard]] inline double array_index_of(const Values& values, const Nullable<T>& value,
                                           double from = 0.0) {
    return value ? array_index_of(values, *value, from) : -1.0;
}

// `array.pop()!` — the non-null assertion states the array is not empty. A
// nullable element is its own absent state; any other element has none, so an
// empty pop refuses by name in every build configuration instead of reading
// freed storage. An unasserted `pop()` lowers to `array_pop_or_absent`.
template <typename T> inline T array_pop(Array<T>& values) {
    if (values.empty()) [[unlikely]] {
        if constexpr (std::is_same_v<T, typename MapGetResult<T>::Type>)
            return {};
        else
            throw std::runtime_error("Array pop on an empty array.");
    }
    T last = array_item(values, values.size() - 1);
    values.pop_back();
    return last;
}

// A temporary wrapper still owns the array being mutated. Reuse the lvalue
// operation without copying its elements or retaining ordinary receivers again.
template <typename T> inline T array_pop(Array<T>&& values) { return array_pop(values); }

// `array.shift()!` — same contract as `array_pop`.
template <typename T> inline T array_shift(Array<T>& values) {
    if (values.empty()) [[unlikely]] {
        if constexpr (std::is_same_v<T, typename MapGetResult<T>::Type>)
            return {};
        else
            throw std::runtime_error("Array shift on an empty array.");
    }
    T first = array_item(values, 0);
    values.erase(values.elements().begin());
    return first;
}

template <typename T> inline T array_shift(Array<T>&& values) { return array_shift(values); }

/**
 * What `array.pop()` and `array.shift()` yield: the removed element, or
 * absent -- JavaScript's `undefined` -- for an empty array. Null and
 * undefined are one absent state, so a nullable element is its own result,
 * and an object reference is absent as the empty reference.
 */
template <typename T> struct ArrayRemovalResult {
    using Type = Nullable<T>;
};
template <typename T> struct ArrayRemovalResult<Nullable<T>> {
    using Type = Nullable<T>;
};
template <typename T> struct ArrayRemovalResult<Ref<T>> {
    using Type = Ref<T>;
};

template <typename T>
inline typename ArrayRemovalResult<T>::Type array_pop_or_absent(Array<T>& values) {
    if (values.empty())
        return {};
    const bool held = slot_holds(values, values.size() - 1);
    T last = values.back();
    values.pop_back();
    return held ? typename ArrayRemovalResult<T>::Type(std::move(last))
                : typename ArrayRemovalResult<T>::Type();
}

template <typename T>
inline typename ArrayRemovalResult<T>::Type array_pop_or_absent(Array<T>&& values) {
    return array_pop_or_absent(values);
}

template <typename T>
inline typename ArrayRemovalResult<T>::Type array_shift_or_absent(Array<T>& values) {
    if (values.empty())
        return {};
    const bool held = slot_holds(values, 0);
    T first = std::move(values.front());
    values.erase(values.elements().begin());
    return held ? typename ArrayRemovalResult<T>::Type(std::move(first))
                : typename ArrayRemovalResult<T>::Type();
}

template <typename T>
inline typename ArrayRemovalResult<T>::Type array_shift_or_absent(Array<T>&& values) {
    return array_shift_or_absent(values);
}

// `array.unshift(...items)` inserts the arguments at the front in source
// order and returns the new JavaScript length.
template <typename T>
inline double array_unshift(Array<T>& values, std::initializer_list<T> inserted) {
    values.insert(values.elements().begin(), inserted.begin(), inserted.end());
    return static_cast<double>(values.size());
}

// `array.reverse()` mutates and returns the same JavaScript array object.
template <typename T> inline Array<T>& array_reverse(Array<T>& values) {
    values.reverse();
    return values;
}

template <typename T> inline Array<T> array_reverse(Array<T>&& values) {
    array_reverse(values);
    return std::move(values);
}

// The callback methods: `callback(element, index)` over the length the call
// starts with, skipping an index the callback removed. Each element is copied
// before the call, which may rewrite its slot or resize the array, and the
// array itself is held, as the callback may reassign what it was read from.
// `Values` is an array or a typed array, both handles on shared elements.

/** Grows an Array to `count` slots, the new ones empty. */
template <typename T>
inline void array_leave_empty(Array<T>& values, std::size_t count, Slot slot = Slot::hole) {
    if (count <= values.size()) [[likely]]
        return;
    if constexpr (std::default_initializable<T>)
        values.grow_empty(count, slot);
    else
        throw std::runtime_error("This Array cannot hold holes: write its elements in order.");
}

/** `delete values[index]`, of a slot within an Array: it holds no element, and no value. */
template <typename T> void array_empty_slot(Array<T>& values, std::size_t index) {
    if constexpr (std::default_initializable<T>) {
        if (index >= values.size())
            return;
        values.require_owned();
        values[index] = ArrayStorage<T>::empty(Slot::hole);
        values.set_slots(index, index + 1, Slot::hole);
    } else
        throw std::runtime_error("This Array cannot hold holes: write its elements in order.");
}

/** An Array's slot as a callback that takes `undefined` is given it: its element, none where it is empty. */
template <typename T> struct ElementSlot {
    const T* element = nullptr;
    [[nodiscard]] std::optional<T> optional() const {
        return element ? std::optional<T>(*element) : std::nullopt;
    }
    /** The element, where the callback takes no undefined. */
    [[nodiscard]] const T& present() const {
        if (!element) [[unlikely]]
            throw_empty_slot();
        return *element;
    }
    /** The number an operation takes it as: NaN for undefined. */
    [[nodiscard]] double number() const {
        return element ? static_cast<double>(*element) : std::numeric_limits<double>::quiet_NaN();
    }
};
/** What a callback of an array's elements is given for each: the element, or its `ElementSlot` where it takes that. */
template <typename F, typename T>
using GivenElement =
    std::conditional_t<std::is_invocable_v<F&, const T&, double>, const T&, ElementSlot<T>>;
template <typename F, typename T>
using ElementResult = std::remove_cvref_t<std::invoke_result_t<F&, GivenElement<F, T>, double>>;
/**
 * The callback's call for an element, or for none (`undefined`: an empty
 * slot, one the array has no more), which one taking an element is given as
 * its type's own absence, and refuses where the type has none.
 */
template <typename F, typename T>
decltype(auto) call_for_element(F& callback, const T* element, double index) {
    if constexpr (std::is_invocable_v<F&, const T&, double>) {
        if (!element) [[unlikely]] {
            if constexpr (std::default_initializable<T> && !default_is_value_v<T>) {
                const T none = ArrayStorage<T>::empty(Slot::undefined);
                return callback(none, index);
            } else
                throw_empty_slot();
        }
        return callback(*element, index);
    } else
        return callback(ElementSlot<T>{element}, index);
}

/**
 * Calls `visit(element, index)` from `first` on until one answers true;
 * whether one did. The element is null where the slot holds none: a hole, or
 * one the array has no more, is visited only where `VisitsHoles` (`find`,
 * `findIndex`), and passed over elsewhere. `Searches` where `visit` mostly
 * only reads: its loop then keeps one bound.
 */
template <bool VisitsHoles = false, bool Searches = VisitsHoles, typename Values, typename Visit>
bool array_visit(const Values& values, Visit&& visit, std::size_t first = 0) {
    using T = typename Values::value_type;
    const std::size_t length = values.size();
    for (std::size_t index = first;; ++index) {
        if (!Searches || index >= std::min(length, detail::filled_size(values))) {
            if (index >= length)
                return false;
            if (!slot_reads(values, index)) [[unlikely]] {
                if constexpr (!VisitsHoles) {
                    if (index >= values.size())
                        return false;
                    if constexpr (requires { values.slot(index); })
                        if (values.slot(index) == Slot::hole)
                            continue;
                }
                if (visit(static_cast<T*>(nullptr), static_cast<double>(index)))
                    return true;
                continue;
            }
        }
        // NOLINTNEXTLINE(performance-unnecessary-copy-initialization): what `visit` calls may change the array.
        T element = values[index];
        if (visit(std::addressof(element), static_cast<double>(index)))
            return true;
    }
}

template <typename Values, typename F> void array_for_each(Values values, F&& callback) {
    array_visit(values, [&](const auto* element, double index) {
        call_for_element(callback, element, index);
        return false;
    });
}

template <typename Values, typename F> [[nodiscard]] bool array_some(Values values, F&& callback) {
    return array_visit<false, true>(values, [&](const auto* element, double index) {
        return static_cast<bool>(call_for_element(callback, element, index));
    });
}

template <typename Values, typename F> [[nodiscard]] bool array_every(Values values, F&& callback) {
    return !array_visit<false, true>(values, [&](const auto* element, double index) {
        return !static_cast<bool>(call_for_element(callback, element, index));
    });
}

/** `find`: the first element the callback accepts, as `R`, whose default is none. */
template <typename R, typename T, typename F>
[[nodiscard]] R array_find(Array<T> values, F&& callback) {
    R found{};
    array_visit<true>(values, [&](T* element, double index) {
        if (!call_for_element(callback, static_cast<const T*>(element), index))
            return false;
        if (element)
            found = R(std::move(*element));
        return true;
    });
    return found;
}

template <typename T, typename F>
[[nodiscard]] double array_find_index(Array<T> values, F&& callback) {
    double found = -1.0;
    array_visit<true>(values, [&](const T* element, double index) {
        if (!call_for_element(callback, element, index))
            return false;
        found = index;
        return true;
    });
    return found;
}

/** `filter`, as an `Out` of what `project` makes of each element kept. */
template <typename Out, typename T, typename Project, typename F>
[[nodiscard]] Out array_filter(Array<T> values, Project&& project, F&& callback) {
    Out kept;
    array_visit(values, [&](T* element, double index) {
        if (!call_for_element(callback, static_cast<const T*>(element), index))
            return false;
        if (element)
            kept.push_back(project(std::move(*element)));
        else
            array_leave_empty(kept, kept.size() + 1, Slot::undefined);
        return false;
    });
    return kept;
}

/** `map`, of `R` elements, or of what the callback returns: a slot it passes over is a hole of the result. */
template <typename R = void, typename T, typename F>
[[nodiscard]] auto array_map(Array<T> values, F&& callback) {
    using Item =
        typename std::conditional_t<std::is_void_v<R>, std::type_identity<ElementResult<F, T>>,
                                    std::type_identity<R>>::type;
    const std::size_t length = values.size();
    Array<Item> mapped;
    mapped.reserve(length);
    array_visit(values, [&](const T* element, double index) {
        array_leave_empty(mapped, static_cast<std::size_t>(index));
        mapped.push_back(call_for_element(callback, element, index));
        return false;
    });
    array_leave_empty(mapped, length);
    return mapped;
}

namespace detail {
/** What a `reduce`'s callback makes of `accumulator` and an element (`call_for_element`). */
template <typename A, typename T, typename F>
A accumulated(F& callback, A& accumulator, const T* element, double index) {
    auto given = [&]<typename Element>(const Element& present, double at)
        requires std::is_invocable_v<F&, A&&, const Element&, double>
    { return callback(std::move(accumulator), present, at); };
    return call_for_element(given, element, index);
}
} // namespace detail

/** `reduce(callback, initial)`, from the element at `first`. */
template <typename A, typename T, typename F>
[[nodiscard]] A array_reduce(Array<T> values, F&& callback, A accumulator, std::size_t first = 0) {
    array_visit(
        values,
        [&](const T* element, double index) {
            accumulator = detail::accumulated(callback, accumulator, element, index);
            return false;
        },
        first);
    return accumulator;
}

/** `reduce(callback)`: the first element seeds it; an empty array is a TypeError. */
template <typename A, typename T, typename F>
[[nodiscard]] A array_reduce_first(Array<T> values, F&& callback) {
    std::size_t first = 0;
    while (first < values.size() && values.slot(first) == Slot::hole)
        ++first;
    if (first == values.size())
        throw NamedError("TypeError", "Reduce of empty array with no initial value");
    return array_reduce(values, std::forward<F>(callback), A(array_item(values, first)), first + 1);
}

/** `reduceRight(callback, initial)`. */
template <typename A, typename T, typename F>
[[nodiscard]] A array_reduce_right(Array<T> values, F&& callback, A accumulator) {
    for (std::size_t index = values.size(); index-- > 0;) {
        if (index >= values.size() || values.slot(index) == Slot::hole)
            continue;
        const bool held = slot_holds(values, index);
        const T element = values[index];
        accumulator =
            detail::accumulated(callback, accumulator, held ? std::addressof(element) : nullptr,
                                static_cast<double>(index));
    }
    return accumulator;
}

/**
 * `fill(value, start, end)` — the ranged form, over any container the
 * lowerer serves. Both endpoints are relative indices, so a negative one
 * counts back from the end and an end at or before the start writes
 * nothing; `relative_slice_bounds` is that rule, shared with `slice`.
 */
template <typename Values, typename T>
inline Values& array_fill_range(Values& values, const T& value, double start, double end) {
    const auto [from, to] = relative_slice_bounds(values.size(), start, end);
    if constexpr (requires { values.store(0, value); }) {
        for (std::size_t index = from; index < to; ++index)
            values.store(index, value);
    } else if constexpr (requires { values.has_empty_slots(); }) {
        const auto first = values.elements().begin();
        std::fill(first + static_cast<std::ptrdiff_t>(from),
                  first + static_cast<std::ptrdiff_t>(to), value);
        values.set_slots(from, to, Slot::element);
        values.stored(from, to);
    } else
        std::fill(values.begin() + static_cast<std::ptrdiff_t>(from),
                  values.begin() + static_cast<std::ptrdiff_t>(to), value);
    return values;
}

// Full-array fill shares the range implementation across all storage forms.
template <typename Values, typename T> inline Values& array_fill(Values& values, const T& value) {
    return array_fill_range(values, value, 0.0, std::numeric_limits<double>::infinity());
}

/**
 * `%TypedArray%.prototype.copyWithin(target, start, end)`.
 *
 * The spec copies `min(final - from, len - to)` elements and states that
 * the copy behaves as if through an intermediate list, so an overlapping
 * run keeps the source bytes -- `std::copy` cannot promise that when the
 * target is inside the source, and `std::memmove` is exactly what can, so
 * the trivially-copyable element types these containers hold move through
 * `std::copy_backward` when the run overlaps forwards.
 */
template <typename Values>
inline Values& array_copy_within(Values& values, double target, double start, double end) {
    const auto to = relative_index(values.size(), target);
    const auto [from, final] = relative_slice_bounds(values.size(), start, end);
    const auto count = std::min(final - from, values.size() - to);
    if (count == 0 || from == to)
        return values;
    if constexpr (requires { values.has_empty_slots(); })
        if (values.has_empty_slots()) [[unlikely]] {
            const auto copied =
                array_slice(values, static_cast<double>(from), static_cast<double>(from + count));
            for (std::size_t index = 0; index < count; ++index) {
                const Slot slot = copied.slot(index);
                if (slot == Slot::hole) {
                    array_empty_slot(values, to + index);
                    continue;
                }
                values[to + index] = copied[index];
                values.set_slots(to + index, to + index + 1, slot);
            }
            return values;
        }
    if constexpr (requires {
                      values.byte_offset();
                      values.load(0);
                  }) {
        auto bytes = values.buffer();
        using Element = typename Values::value_type;
        std::memmove(bytes.data() + values.byte_offset() + to * sizeof(Element),
                     bytes.data() + values.byte_offset() + from * sizeof(Element),
                     count * sizeof(Element));
    } else {
        const auto begin = values.begin();
        const auto offset = [](std::size_t index) { return static_cast<std::ptrdiff_t>(index); };
        if (to < from)
            std::copy(begin + offset(from), begin + offset(from + count), begin + offset(to));
        else
            std::copy_backward(begin + offset(from), begin + offset(from + count),
                               begin + offset(to + count));
        if constexpr (requires { values.stored(to, to + count); })
            values.stored(to, to + count);
    }
    return values;
}

template <typename Result, typename Values>
[[nodiscard]] inline Result array_relative_at(const Values& values, double index) {
    index = std::isnan(index) ? 0.0 : std::trunc(index);
    if (index < 0.0)
        index += static_cast<double>(values.size());
    if (index < 0.0 || index >= static_cast<double>(values.size()) ||
        !slot_holds(values, static_cast<std::size_t>(index)))
        return {};
    return values[static_cast<std::size_t>(index)];
}

namespace detail {
/** The index of the last slot of the first `from + 1` `holds` accepts, or -1. */
template <typename Holds>
[[nodiscard]] inline double last_index(std::size_t size, double from, Holds&& holds) {
    if (size == 0)
        return -1.0;
    from = std::isnan(from) ? 0.0 : std::trunc(from);
    if (from < 0.0)
        from += static_cast<double>(size);
    if (from < 0.0)
        return -1.0;
    const auto start = static_cast<std::size_t>(std::min(from, static_cast<double>(size - 1)));
    for (auto remaining = start + 1; remaining > 0; --remaining)
        if (holds(remaining - 1))
            return static_cast<double>(remaining - 1);
    return -1.0;
}
} // namespace detail

template <typename Values>
[[nodiscard]] inline double
array_last_index_of(const Values& values, const typename Values::value_type& value,
                    double from = std::numeric_limits<double>::infinity()) {
    return detail::last_index(values.size(), from, [&](std::size_t index) {
        return values[index] == value && slot_holds(values, index);
    });
}

/** `array_last_index_of` a value that may be undefined, which an undefined slot is and a hole is not. */
template <typename T>
[[nodiscard]] inline double
array_last_index_of(const Array<T>& values, const std::optional<T>& value,
                    double from = std::numeric_limits<double>::infinity()) {
    if (value)
        return array_last_index_of(values, *value, from);
    if (!values.has_empty_slots())
        return -1.0;
    return detail::last_index(values.size(), from, [&](std::size_t index) {
        return values.slot(index) == Slot::undefined;
    });
}

template <typename Values, typename T>
    requires std::is_enum_v<T>
[[nodiscard]] inline double array_last_index_of(const Values& values, const Nullable<T>& value,
                                                double from) {
    return value ? array_last_index_of(values, *value, from) : -1.0;
}

template <typename T, typename Inserted>
inline Array<T> array_splice_insertions(Array<T>& values, double start, double count,
                                        const Inserted& inserted) {
    const auto first = relative_index(values.size(), start);
    count = std::isnan(count) ? 0.0 : std::max(0.0, std::trunc(count));
    const auto removed =
        static_cast<std::size_t>(std::min(count, static_cast<double>(values.size() - first)));
    auto result =
        array_slice(values, static_cast<double>(first), static_cast<double>(first + removed));
    const auto begin = values.elements().begin() + static_cast<std::ptrdiff_t>(first);
    values.erase(begin, begin + static_cast<std::ptrdiff_t>(removed));
    const auto place = values.elements().begin() + static_cast<std::ptrdiff_t>(first);
    if constexpr (requires { inserted.has_empty_slots(); }) {
        const auto& items = inserted.elements();
        values.insert(place, items.begin(), items.end());
        if (inserted.has_empty_slots()) [[unlikely]]
            for (std::size_t index = 0; index < items.size(); ++index)
                values.set_slots(first + index, first + index + 1, inserted.slot(index));
    } else
        values.insert(place, inserted.begin(), inserted.end());
    return result;
}

template <typename T>
inline Array<T> array_splice(Array<T>& values, double start, double count,
                             std::initializer_list<T> inserted) {
    return array_splice_insertions(values, start, count, inserted);
}

template <typename T>
inline Array<T> array_splice(Array<T>& values, double start, double count,
                             const Array<T>& inserted) {
    // Expanded arguments have their values before the receiver is modified.
    if (values == inserted) {
        Array<T> copy;
        copy.append_range(inserted);
        return array_splice_insertions(values, start, count, copy);
    }
    return array_splice_insertions(values, start, count, inserted);
}

/** The length of `Array.from({ length })`: ToLength of `count`, a RangeError past an array's. */
[[nodiscard]] inline std::size_t array_from_length(double count) {
    if (std::isnan(count) || count <= 0.0)
        return 0;
    count = std::trunc(count);
    if (count > 4294967295.0)
        throw NamedError("RangeError", "Invalid array length");
    return static_cast<std::size_t>(count);
}

[[nodiscard]] inline std::size_t array_index(double index) {
    // The raw fast-path conversion for indices the compiler proved in
    // bounds. It must still be defined over the full double domain — a
    // negative, non-finite, or 2^64-and-up value makes the bare cast
    // undefined behavior — so everything unrepresentable maps to the
    // SIZE_MAX sentinel, which every internal range check rejects.
    return index >= 0.0 && index < 18446744073709551616.0 ? static_cast<std::size_t>(index)
                                                          : std::numeric_limits<std::size_t>::max();
}

namespace detail {
/** `array_element_write` past the filled slots: off the path of an overwrite. */
template <typename T>
BBLITE_NOINLINE decltype(auto) late_element_write(Array<T>& target, double index) {
    if (const auto position = try_array_index(4294967295u, index)) {
        if constexpr (std::default_initializable<T>)
            if (*position == target.size() && !target.has_empty_slots()) [[likely]] {
                target.push_back(T());
                return target.back();
            }
        return array_index_write(target, *position);
    }
    throw std::runtime_error("Array index write out of range: " + number_to_string(index) + ".");
}
} // namespace detail

/**
 * The slot `array[index] = value` writes (`array_index_write`), of an index nothing proved. A
 * key that is no array index names a property, which an array of native elements has no place
 * for: it throws.
 */
template <typename T>
[[nodiscard]] inline decltype(auto) array_element_write(Array<T>& target, double index) {
    if constexpr (std::default_initializable<T>) {
        target.require_owned();
        if (const auto position = try_array_index(target.filled_size(), index)) [[likely]]
            return target[*position];
        // The next one, of an array filled in order.
        if (const std::size_t next = target.filled_size();
            index == static_cast<double>(next) && target.fill_next())
            return target[next];
    }
    return detail::late_element_write(target, index);
}

// `array.splice(index, 1)` — remove one element and shift the tail down,
// the removal form the reached subset compiles (the particle sweep, a
// graph's native task list).
template <typename Values> inline void array_splice_one(Values& values, double index) {
    const auto position = array_index(index);
    if (position >= values.size()) [[unlikely]] {
        throw std::runtime_error("Array splice index out of range.");
    }
    values.erase(values.begin() + static_cast<std::ptrdiff_t>(position));
}

/** `key in array` for a number key: an integral index below the length (`-0` is index 0). */
[[nodiscard]] inline bool array_has_index(double length, double key) {
    return key >= 0.0 && key < length && std::trunc(key) == key;
}

[[nodiscard]] inline std::size_t array_length_value(double count) {
    if (!std::isfinite(count) || count < 0.0 || count > 4294967295.0 || std::trunc(count) != count)
        throw NamedError("RangeError", "Invalid array length");
    return array_index(count);
}

/** `new Array(count)` as `Values`, whose every slot is a hole. */
template <typename Values> [[nodiscard]] inline Values array_of_holes(double count) {
    Values made;
    made.grow_empty(array_length_value(count));
    return made;
}

// A length write in place of removals: one that grows the array is refused.
template <typename T> inline void array_truncate(Array<T>& values, double count) {
    const auto size = array_length_value(count);
    if (size > values.size()) [[unlikely]] {
        throw std::runtime_error("Array length assignment must not grow the array.");
    }
    values.resize(size);
}

/** A length write: growth leaves holes. */
template <typename T> inline void array_set_length(Array<T>& values, double count) {
    const auto size = array_length_value(count);
    if (size > values.size())
        array_leave_empty(values, size);
    else
        values.resize(size);
}

// An accessor's getter returns the array by handle: the copy shares the
// storage the length write must change, as the getter's object does.
template <typename T> inline void array_truncate(Array<T>&& values, double count) {
    array_truncate(values, count);
}
template <typename T> inline void array_set_length(Array<T>&& values, double count) {
    array_set_length(values, count);
}

template <typename T> [[nodiscard]] inline bool array_has_index(const T& values, double index) {
    return try_array_index(values.size(), index).has_value();
}

/**
 * The position of an index `array_has_index` accepted. Such an index is
 * an integer below 2^63, so the signed conversion is exact and one
 * instruction -- the same one the check made -- where a direct unsigned
 * conversion guards the high half on every access.
 */
[[nodiscard]] inline std::size_t accepted_index(double index) {
    return static_cast<std::size_t>(static_cast<std::int64_t>(index));
}

/** Whether `values[index]` is an element: `array_has_index`, of a slot that holds one. */
template <typename T> [[nodiscard]] inline bool array_holds(const T& values, double index) {
    if (try_array_index(detail::filled_size(values), index)) [[likely]]
        return true;
    if constexpr (requires { values.elements().late_element(0); }) {
        if (values.has_empty_slots()) [[unlikely]] {
            const auto position = try_array_index(values.size(), index);
            return position && values.elements().late_element(*position);
        }
    }
    return false;
}

/** A numeric array read: an absent element is `undefined`, NaN as a number. */
template <typename Values>
[[nodiscard]] inline double number_at(const Values& values, double index) {
    return array_has_index(values, index)
               ? static_cast<double>(typed_array_load(values, accepted_index(index)))
               : std::numeric_limits<double>::quiet_NaN();
}

template <typename T> typename Arguments<T>::Result Arguments<T>::get(double index) const {
    if (!array_has_index(values_, index))
        return Result{};
    return Result(values_[accepted_index(index)]);
}

template <typename T> [[nodiscard]] inline T& missing_array_value() {
    // Re-defaulted on every miss so a stray write through one missed index
    // cannot persist into every later miss of the same element type.
    T& slot = realm_scratch<T>();
    slot = T{};
    return slot;
}

template <typename T> [[nodiscard]] inline const T& missing_array_value_readonly() {
    // Never handed out mutably, so one immutable default serves every miss
    // without the mutable slot's per-miss re-defaulting.
    static const T missing{};
    return missing;
}

template <typename T> [[nodiscard]] inline T& array_at_or_default(Array<T>& values, double index) {
    return array_has_index(values, index) ? values[accepted_index(index)]
                                          : missing_array_value<T>();
}

template <typename T>
[[nodiscard]] inline const T& array_at_or_default(const Array<T>& values, double index) {
    return array_has_index(values, index) ? values[accepted_index(index)]
                                          : missing_array_value_readonly<T>();
}

template <typename T, std::size_t Extent>
[[nodiscard]] inline const T& array_at_or_default(std::span<T, Extent> values, double index) {
    return array_has_index(values, index) ? values[accepted_index(index)]
                                          : missing_array_value_readonly<std::remove_const_t<T>>();
}

/** A generated constant array or a table's rows. */
template <typename T, std::size_t N>
[[nodiscard]] inline const T& array_at_or_default(const std::array<T, N>& values, double index) {
    return array_has_index(values, index) ? values[accepted_index(index)]
                                          : missing_array_value_readonly<T>();
}

// Cold: kept out of the reads and stores that call it, so they inline.
[[noreturn]] BBLITE_NOINLINE inline void throw_index_error(const char* site, const char* operation,
                                                           double index, std::size_t size) {
    throw std::runtime_error(std::string(site) + ": array " + operation + " index " +
                             number_to_string(index) + " is out of bounds for length " +
                             number_to_string(static_cast<double>(size)) + ".");
}
[[noreturn]] BBLITE_NOINLINE inline void throw_slot_error(const char* site, double index) {
    throw std::runtime_error(std::string(site) + ": array read index " + number_to_string(index) +
                             " is a hole: it is undefined, which the array's element type does "
                             "not hold.");
}

/**
 * A runtime index read the compiler could not prove in bounds.
 *
 * JavaScript would yield `undefined`; the plain-data model has no
 * undefined number, struct, or handle to yield, and no reached scene
 * depends on reading one (source-tested reads already ride
 * `array_at_or_default` with its found flag). So an out-of-bounds read
 * here is a scene or compiler defect, and it refuses by name in every
 * build configuration, carrying the scene source location the emission
 * recorded. Indices the compiler does prove in bounds keep the raw
 * `values[array_index(i)]` fast path and never reach this function.
 */
template <typename Values>
[[nodiscard]] inline auto& array_index_checked(Values& values, double index, const char* site) {
    if (!array_holds(values, index)) [[unlikely]] {
        if (array_has_index(values, index))
            throw_slot_error(site, index);
        throw_index_error(site, "read", index, values.size());
    }
    return values[accepted_index(index)];
}

[[nodiscard]] inline U8Array::value_type array_index_checked(U8Array&& values, double index,
                                                             const char* site) {
    return array_index_checked(values, index, site);
}
template <typename T>
[[nodiscard]] inline T array_index_checked(const TypedArray<T>& values, double index,
                                           const char* site) {
    if (!array_has_index(values, index))
        throw_index_error(site, "read", index, values.size());
    return values.load(accepted_index(index));
}
template <typename T>
[[nodiscard]] inline T array_index_checked(Array<T>&& values, double index, const char* site) {
    return array_index_checked(values, index, site);
}
template <typename T>
[[nodiscard]] inline T array_index_checked(TypedArray<T>& values, double index, const char* site) {
    return array_index_checked(std::as_const(values), index, site);
}

/** `values[index] = next(values[index])` of an array of numbers, `next` changing no array: its slot found once. */
template <typename Next>
inline void array_element_update(Array<double>& values, double index, Next&& next) {
    if (const auto position = try_array_index(values.filled_size(), index)) [[likely]] {
        double& number = values[*position];
        number = next(number);
    } else {
        // An empty slot holds NaN, what the undefined of one past the end is to an operator too.
        const auto late = try_array_index(values.size(), index);
        const double number = late ? values[*late] : std::numeric_limits<double>::quiet_NaN();
        detail::late_element_write(values, index) = next(number);
    }
}

/** `array_index_checked` of the array or typed array of numbers a variant holds. */
template <typename... Containers>
[[nodiscard]] inline double array_index_checked(const std::variant<Containers...>& values,
                                                double index, const char* site) {
    return std::visit(
        [&](const auto& held) {
            return static_cast<double>(array_index_checked(held, index, site));
        },
        values);
}
template <typename... Containers>
[[nodiscard]] inline double array_index_checked(std::variant<Containers...>& values, double index,
                                                const char* site) {
    return array_index_checked(std::as_const(values), index, site);
}

/**
 * `values[index] = value` of the array or typed array of numbers a variant
 * holds: an array grows to the index, a typed array drops a store out of
 * its range.
 */
template <typename... Containers>
inline void number_index_write(std::variant<Containers...>& values, double index, double value) {
    std::visit(
        [&](auto& held) {
            if constexpr (requires { held.store(std::size_t{}, {}); })
                typed_array_write(held, index, value);
            else
                array_element_write(held, index) = value;
        },
        values);
}

/**
 * The store form of `array_index_checked` for fixed-length storage
 * (typed arrays and tuples). JavaScript drops an out-of-range typed
 * store silently; nothing reached depends on that, so it refuses like
 * the read does rather than hiding the defect.
 */
template <typename Values>
[[nodiscard]] inline auto& array_store_checked(Values& values, double index, const char* site) {
    if (!array_has_index(values, index)) [[unlikely]] {
        throw_index_error(site, "write", index, values.size());
    }
    return values[accepted_index(index)];
}
template <typename T>
[[nodiscard]] inline TypedArraySlot<TypedArray<T>>
array_store_checked(TypedArray<T>& values, double index, const char* site) {
    if (!array_has_index(values, index))
        throw_index_error(site, "write", index, values.size());
    return values.slot(accepted_index(index));
}
[[nodiscard]] inline TypedArraySlot<U8Array> array_store_checked(U8Array& values, double index,
                                                                 const char* site) {
    if (!array_has_index(values, index))
        throw_index_error(site, "write", index, values.size());
    return values.slot(accepted_index(index));
}

// JavaScript `**`: a NaN exponent, or a base of magnitude 1 under an infinite
// exponent, is NaN where C pow answers 1.
[[nodiscard]] inline double power_js(double base, double exponent) {
    if (std::isnan(exponent) || (std::isinf(exponent) && std::fabs(base) == 1.0))
        return std::numeric_limits<double>::quiet_NaN();
    return std::pow(base, exponent);
}

[[nodiscard]] inline bool number_truthy(double value) { return value != 0.0 && !std::isnan(value); }

/** Numeric `value || other`: 0 and NaN give `other`. */
[[nodiscard]] inline double number_or(double value, double other) {
    return number_truthy(value) ? value : other;
}

// JavaScript typed arrays reached by the compiled subset.
using U8CArray = TypedArray<ClampedByte>;
using F64Array = TypedArray<double>;
using F32Array = TypedArray<float>;
using U16Array = TypedArray<std::uint16_t>;
using I16Array = TypedArray<std::int16_t>;
using I8Array = TypedArray<std::int8_t>;
using U32Array = TypedArray<std::uint32_t>;
using I32Array = TypedArray<std::int32_t>;

/** A numeric index signature can write through arrays with different element storage. */
class NumericArrayView {
public:
    using value_type = double;
    NumericArrayView() = default;
    template <typename Values>
        requires requires(const Values& values) {
            values.size();
            values.identity();
        }
    explicit NumericArrayView(Values values)
        : owner_(std::make_shared<Model<Values>>(std::move(values))) {}

    [[nodiscard]] std::size_t size() const { return owner_ ? owner_->size() : 0; }
    [[nodiscard]] const void* identity() const { return owner_ ? owner_->identity() : nullptr; }
    [[nodiscard]] double load(std::size_t index) const { return owner_->load(index); }
    [[nodiscard]] double operator[](std::size_t index) const { return load(index); }
    void store(std::size_t index, double value) { owner_->store(index, value); }
    [[nodiscard]] double read(double index, const char* site) const {
        if (!array_has_index(*this, index))
            throw_index_error(site, "read", index, size());
        return load(accepted_index(index));
    }
    [[nodiscard]] TypedArraySlot<NumericArrayView> slot(double index, const char* site) const {
        if (!(index >= 0.0 && std::floor(index) == index && index < 4294967295.0)) {
            throw_index_error(site, "write", index, size());
        }
        return {*this, static_cast<std::size_t>(index)};
    }
    [[nodiscard]] friend bool operator==(const NumericArrayView& left,
                                         const NumericArrayView& right) {
        return left.identity() == right.identity();
    }

private:
    struct Owner {
        virtual ~Owner() = default;
        virtual std::size_t size() const = 0;
        virtual const void* identity() const = 0;
        virtual double load(std::size_t index) const = 0;
        virtual void store(std::size_t index, double value) = 0;
    };
    template <typename Values> struct Model final : Owner {
        explicit Model(Values source) : values(std::move(source)) {}
        std::size_t size() const override { return values.size(); }
        const void* identity() const override { return values.identity(); }
        double load(std::size_t index) const override {
            return static_cast<double>(typed_array_load(values, index));
        }
        void store(std::size_t index, double value) override {
            if constexpr (requires { array_index_write(values, index); }) {
                array_index_write(values, index) = value;
            } else {
                if (index >= size())
                    throw std::runtime_error("Numeric index write exceeds fixed array storage.");
                if constexpr (requires { values.store(index, value); }) {
                    values.store(index, numeric_store_value<typename Values::value_type>(value));
                } else {
                    values[index] = value;
                }
            }
        }
        Values values;
    };
    std::shared_ptr<Owner> owner_;
};

/**
 * A top-level constant's binding that generation proved no code reads before
 * its declaration runs: the interface of `bbl::ir::Binding`, with no temporal
 * dead zone for a read to check. The value is absent until `init`, so a
 * thread that never runs the program makes none, and a realm's exit
 * (`= {}`) releases it.
 */
template <typename T> class InitializedBinding {
public:
    constexpr InitializedBinding() noexcept = default;
    /** The bound value, to read or to write: its name serves the checked binding only. */
    [[nodiscard]] T& ref(const char*) noexcept { return *value_; }
    /** The declaration's run: the binding's value. */
    void init(T value) { value_.emplace(std::move(value)); }

private:
    std::optional<T> value_;
};

namespace detail {
/**
 * ToUint32 of a value `to_uint32` does not convert through int64: NaN and the
 * infinities are zero; a finite one, of magnitude 2^63 or more, is an integer
 * already, whose exact remainder modulo 2^32 `fmod` gives with its sign.
 */
[[nodiscard]] BBLITE_NOINLINE inline std::uint32_t to_uint32_slow(double value) noexcept {
    if (!std::isfinite(value))
        return 0u;
    const double wrapped = std::fmod(value, 4294967296.0);
    return static_cast<std::uint32_t>(wrapped < 0.0 ? wrapped + 4294967296.0 : wrapped);
}
} // namespace detail

// ECMAScript ToUint32: modulo 2^32 with truncation toward zero.
[[nodiscard]] inline std::uint32_t to_uint32(double value) {
    // Almost every reached conversion is of a magnitude below 2^63, which one
    // comparison tells: it is false for NaN, for the infinities and for every
    // value an int64 cannot hold (-2^63, which it can, takes the slow path to
    // the same zero). C++ truncates floating-to-integer conversion toward
    // zero, and conversion from signed int64 to uint32 is defined modulo 2^32,
    // which together are exactly ECMAScript ToUint32 for this range.
    if (std::fabs(value) < 9223372036854775808.0) [[likely]]
        return static_cast<std::uint32_t>(static_cast<std::int64_t>(value));
    return detail::to_uint32_slow(value);
}

template <std::integral Value> [[nodiscard]] inline std::uint32_t to_uint32(Value value) {
    return static_cast<std::uint32_t>(value);
}

// ECMAScript ToInt32 of a ToUint32 result: the same bits, which C++20
// conversion to a signed type keeps (modulo 2^32).
[[nodiscard]] constexpr std::int32_t uint32_as_int32(std::uint32_t value) noexcept {
    return static_cast<std::int32_t>(value);
}

/**
 * Bitwise expression intermediates stay in their specified 32-bit lane.
 *
 * JavaScript exposes a Number at an assignment/call boundary, so both wrappers
 * convert to double there. Nested operations consume the bits directly instead
 * of converting an exact int32 to double and immediately running ToUint32 on it
 * again. This is representation-only: signed bitwise results and unsigned
 * right-shift results retain their distinct JavaScript numeric values.
 */
struct SignedBitwiseNumber {
    std::uint32_t bits = 0;
    [[nodiscard]] operator double() const { return static_cast<double>(uint32_as_int32(bits)); }
};

struct UnsignedBitwiseNumber {
    std::uint32_t bits = 0;
    [[nodiscard]] operator double() const { return static_cast<double>(bits); }
};

template <typename Lane>
    requires requires(const Lane& lane) {
        { lane.bits } -> std::convertible_to<std::uint32_t>;
    }
[[nodiscard]] inline std::uint32_t to_uint32(Lane lane) {
    return lane.bits;
}

/** An absent number is `undefined`, which converts as NaN: `~~undefined` is 0. */
[[nodiscard]] inline std::uint32_t to_uint32(const Nullable<double>& value) {
    return value ? to_uint32(*value) : 0u;
}

/**
 * WebIDL [EnforceRange] onto the unsigned `Integer`: the value truncated, or none when it is not
 * finite or outside `Integer`'s range, checked before any floating-to-integer conversion.
 */
template <std::unsigned_integral Integer>
[[nodiscard]] inline std::optional<Integer> enforce_range(double value) {
    const double integer = std::trunc(value);
    // One past the largest value: a power of two a double holds exactly.
    constexpr double end = static_cast<double>(std::numeric_limits<Integer>::max()) + 1.0;
    if (!std::isfinite(integer) || integer < 0.0 || integer >= end)
        return std::nullopt;
    return static_cast<Integer>(integer);
}

// ECMAScript Math.imul: multiply the two ToUint32 values modulo 2^32,
// then expose the low word as a signed 32-bit JavaScript number. Unsigned
// multiplication gives the specified wrap without relying on signed overflow.
template <typename Left, typename Right>
[[nodiscard]] inline SignedBitwiseNumber math_imul(Left left, Right right) {
    return {to_uint32(left) * to_uint32(right)};
}

template <typename Value> [[nodiscard]] inline SignedBitwiseNumber bitwise_not(Value value) {
    return {~to_uint32(value)};
}

template <typename Left, typename Right>
[[nodiscard]] inline SignedBitwiseNumber bitwise_and(Left left, Right right) {
    return {to_uint32(left) & to_uint32(right)};
}

template <typename Left, typename Right>
[[nodiscard]] inline SignedBitwiseNumber bitwise_or(Left left, Right right) {
    return {to_uint32(left) | to_uint32(right)};
}

template <typename Left, typename Right>
[[nodiscard]] inline SignedBitwiseNumber bitwise_xor(Left left, Right right) {
    return {to_uint32(left) ^ to_uint32(right)};
}

template <typename Left, typename Right>
[[nodiscard]] inline SignedBitwiseNumber shift_left(Left left, Right right) {
    const std::uint32_t count = to_uint32(right) & 31u;
    return {to_uint32(left) << count};
}

template <typename Left, typename Right>
[[nodiscard]] inline SignedBitwiseNumber shift_right(Left left, Right right) {
    const std::uint32_t count = to_uint32(right) & 31u;
    const std::uint32_t value = to_uint32(left);
    const std::uint32_t shifted =
        count == 0u ? value
                    : (value >> count) |
                          ((value & 0x80000000u) != 0u ? (~std::uint32_t{0} << (32u - count)) : 0u);
    return {shifted};
}

template <typename Left, typename Right>
[[nodiscard]] inline UnsignedBitwiseNumber shift_right_unsigned(Left left, Right right) {
    const std::uint32_t count = to_uint32(right) & 31u;
    return {to_uint32(left) >> count};
}

[[nodiscard]] inline std::uint16_t to_uint16(double value) {
    return static_cast<std::uint16_t>(to_uint32(value));
}

[[nodiscard]] inline std::int32_t to_int32(double value) {
    return uint32_as_int32(to_uint32(value));
}

[[nodiscard]] inline std::int16_t to_int16(double value) {
    const std::uint16_t wrapped = to_uint16(value);
    return wrapped <= 0x7fffu
               ? static_cast<std::int16_t>(wrapped)
               : static_cast<std::int16_t>(static_cast<std::int32_t>(wrapped) - 0x10000);
}

[[nodiscard]] inline std::uint8_t to_uint8(double value) {
    return static_cast<std::uint8_t>(to_uint32(value));
}

[[nodiscard]] inline std::int8_t to_int8(double value) {
    return std::bit_cast<std::int8_t>(to_uint8(value));
}
template <typename T> [[nodiscard]] T numeric_store_value(double value) {
    if constexpr (std::is_floating_point_v<T>)
        return static_cast<T>(value);
    else if constexpr (std::is_same_v<T, ClampedByte>)
        return to_uint8_clamp(value);
    else if constexpr (std::is_same_v<T, std::uint8_t>)
        return to_uint8(value);
    else if constexpr (std::is_same_v<T, std::int8_t>)
        return to_int8(value);
    else if constexpr (std::is_same_v<T, std::uint16_t>)
        return to_uint16(value);
    else if constexpr (std::is_same_v<T, std::int16_t>)
        return to_int16(value);
    else if constexpr (std::is_same_v<T, std::uint32_t>)
        return to_uint32(value);
    else {
        static_assert(std::is_same_v<T, std::int32_t>);
        return to_int32(value);
    }
}

/**
 * A JavaScript number handed to a native parameter the way an emscripten
 * binding hands it: converted to whatever arithmetic type the parameter
 * declares, as a store of the number into that type converts it.
 */
struct NumberArgument {
    double value;
    template <typename T>
        requires std::is_arithmetic_v<T>
    operator T() const {
        return numeric_store_value<T>(value);
    }
};

/**
 * ValidateAtomicAccess: the element ToIndex reads, inside the view's length,
 * or a RangeError. One realm owns its memory (no agent shares it), so each
 * Atomics operation is the plain element access it is on a non-shared buffer.
 */
template <typename Values>
[[nodiscard]] std::size_t atomic_index(const Values& values, double index) {
    static_assert(std::is_integral_v<typename Values::value_type>,
                  "Atomics operate on integer typed arrays.");
    const double integer = to_integer_or_infinity(index);
    if (integer < 0.0 || integer >= static_cast<double>(values.size()))
        throw NamedError("RangeError", "Invalid atomic access index");
    return static_cast<std::size_t>(integer);
}

/** `Atomics.load(typedArray, index)`. */
template <typename Values> [[nodiscard]] double atomics_load(const Values& values, double index) {
    return static_cast<double>(values.load(atomic_index(values, index)));
}

/** `Atomics.store`: stores the element and returns ToIntegerOrInfinity(value). */
template <typename Values> double atomics_store(Values values, double index, double value) {
    const std::size_t element = atomic_index(values, index);
    const double integer = to_integer_or_infinity(value);
    values.store(element, numeric_store_value<typename Values::value_type>(integer));
    return integer;
}

enum class AtomicOperation { add, sub, bit_and, bit_or, bit_xor, exchange };

/** The read-modify-write operations: wrapping element arithmetic, the old element returned. */
template <AtomicOperation Operation, typename Values>
double atomics_modify(Values values, double index, double value) {
    using T = typename Values::value_type;
    using Bits = std::make_unsigned_t<T>;
    const std::size_t element = atomic_index(values, index);
    const auto operand = static_cast<Bits>(numeric_store_value<T>(to_integer_or_infinity(value)));
    const T previous = values.load(element);
    const auto old = static_cast<Bits>(previous);
    Bits result = operand;
    if constexpr (Operation == AtomicOperation::add)
        result = static_cast<Bits>(old + operand);
    else if constexpr (Operation == AtomicOperation::sub)
        result = static_cast<Bits>(old - operand);
    else if constexpr (Operation == AtomicOperation::bit_and)
        result = static_cast<Bits>(old & operand);
    else if constexpr (Operation == AtomicOperation::bit_or)
        result = static_cast<Bits>(old | operand);
    else if constexpr (Operation == AtomicOperation::bit_xor)
        result = static_cast<Bits>(old ^ operand);
    values.store(element, static_cast<T>(result));
    return static_cast<double>(previous);
}

/** `Atomics.compareExchange`: both operands compare and store as element values. */
template <typename Values>
double atomics_compare_exchange(Values values, double index, double expected, double replacement) {
    using T = typename Values::value_type;
    const std::size_t element = atomic_index(values, index);
    const T expected_element = numeric_store_value<T>(to_integer_or_infinity(expected));
    const T replacement_element = numeric_store_value<T>(to_integer_or_infinity(replacement));
    const T previous = values.load(element);
    if (previous == expected_element)
        values.store(element, replacement_element);
    return static_cast<double>(previous);
}

/** `Atomics.notify` on an Int32Array: no agent of this realm can wait, so none wakes. */
[[nodiscard]] inline double atomics_notify(const TypedArray<std::int32_t>& values, double index,
                                           std::optional<double> count) {
    static_cast<void>(atomic_index(values, index));
    if (count)
        static_cast<void>(to_integer_or_infinity(*count));
    return 0.0;
}

/** `Atomics.isLockFree(size)`: element sizes 1, 2, 4 and 8, as V8 answers on 64-bit hosts. */
[[nodiscard]] inline bool atomics_is_lock_free(double size) {
    const double integer = to_integer_or_infinity(size);
    return integer == 1.0 || integer == 2.0 || integer == 4.0 || integer == 8.0;
}

/** ToIndex of a typed array's length: NaN reads 0, a negative or unsafe length throws a RangeError. */
[[nodiscard]] inline std::size_t typed_array_length(double count) {
    const auto length = to_index(count);
    if (!length)
        throw NamedError("RangeError", "Invalid typed array length: " + number_to_string(count));
    return *length;
}

[[nodiscard]] inline F32Array f32_array_sized(double count) {
    return F32Array(typed_array_length(count), 0.0f);
}

[[nodiscard]] inline U32Array u32_array_sized(double count) {
    return U32Array(typed_array_length(count), 0u);
}

[[nodiscard]] inline U8CArray u8c_array_sized(double count) {
    return U8CArray(typed_array_length(count), ClampedByte{});
}

template <typename Output, typename Values, typename Convert>
[[nodiscard]] inline Output typed_array_from_values(const Values& values, Convert convert) {
    if constexpr (std::is_same_v<Output, U8Array>) {
        U8Array result(values.size());
        for (std::size_t index = 0; index < values.size(); ++index) {
            result[index] = convert(static_cast<double>(typed_array_load(values, index)));
        }
        return result;
    } else {
        Output result;
        result.reserve(values.size());
        for (std::size_t index = 0; index < values.size(); ++index) {
            result.push_back(convert(static_cast<double>(typed_array_load(values, index))));
        }
        return result;
    }
}

template <typename Values> [[nodiscard]] inline F32Array f32_array_from(const Values& values) {
    return typed_array_from_values<F32Array>(
        values, [](double value) { return static_cast<float>(value); });
}

template <typename Values> [[nodiscard]] inline U32Array u32_array_from(const Values& values) {
    return typed_array_from_values<U32Array>(values, [](double value) { return to_uint32(value); });
}

template <typename Values> [[nodiscard]] inline I32Array i32_array_from(const Values& values) {
    return typed_array_from_values<I32Array>(values, to_int32);
}

/**
 * A typed array as the array methods read it: `size()` is its length and
 * `operator[]` the number an element holds at the time of the read, through
 * a view's bytes as through owned storage, so a callback's writes reach
 * later reads.
 */
template <typename Values> class TypedArrayNumbers {
public:
    using value_type = double;
    class const_iterator {
    public:
        using iterator_category = std::input_iterator_tag;
        using value_type = double;
        using difference_type = std::ptrdiff_t;
        using pointer = void;
        using reference = double;
        const_iterator() = default;
        const_iterator(const Values* values, std::size_t index) : values_(values), index_(index) {}
        [[nodiscard]] double operator*() const {
            return static_cast<double>(typed_array_load(*values_, index_));
        }
        const_iterator& operator++() {
            ++index_;
            return *this;
        }
        const_iterator operator++(int) {
            auto previous = *this;
            ++index_;
            return previous;
        }
        [[nodiscard]] bool operator==(const const_iterator& other) const {
            return index_ == other.index_;
        }

    private:
        const Values* values_ = nullptr;
        std::size_t index_ = 0;
    };
    explicit TypedArrayNumbers(Values values) : values_(std::move(values)) {}
    [[nodiscard]] std::size_t size() const { return values_.size(); }
    [[nodiscard]] bool empty() const { return values_.size() == 0; }
    [[nodiscard]] double operator[](std::size_t index) const {
        return static_cast<double>(typed_array_load(values_, index));
    }
    [[nodiscard]] const_iterator begin() const { return {&values_, 0}; }
    [[nodiscard]] const_iterator end() const { return {&values_, size()}; }

private:
    Values values_;
};

template <typename Values>
[[nodiscard]] inline TypedArrayNumbers<Values> typed_array_numbers(const Values& values) {
    return TypedArrayNumbers<Values>(values);
}

/** The elements as an owned list of numbers: the list a comparator sort orders. */
template <typename Values>
[[nodiscard]] inline std::vector<double> typed_array_number_list(const Values& values) {
    std::vector<double> numbers;
    numbers.reserve(values.size());
    for (const double number : typed_array_numbers(values))
        numbers.push_back(number);
    return numbers;
}

/** Writes back a list read from the same array, so every number converts exactly. */
template <typename Values, typename Numbers>
inline void typed_array_store_numbers(Values values, const Numbers& numbers) {
    for (std::size_t index = 0; index < numbers.size() && index < values.size(); ++index)
        values.store(index, numeric_store_value<typename Values::value_type>(numbers[index]));
}

/** `%TypedArray%.prototype.sort()`: stable numeric order, -0 before +0, NaN last. */
template <typename Values> inline Values typed_array_sort(Values values) {
    const auto less = [](double left, double right) {
        if (std::isnan(left))
            return false;
        if (std::isnan(right))
            return true;
        if (left != right)
            return left < right;
        return std::signbit(left) && !std::signbit(right);
    };
    // Contiguous element storage sorts in place; a view over a buffer's bytes
    // sorts its numbers and writes them back.
    if constexpr (std::is_same_v<Values, U8Array>) {
        std::stable_sort(values.data(), values.data() + values.size(), less);
    } else if (values.owns_elements()) {
        std::stable_sort(values.begin(), values.end(), less);
    } else {
        auto numbers = typed_array_number_list(values);
        std::stable_sort(numbers.begin(), numbers.end(), less);
        typed_array_store_numbers(values, numbers);
    }
    return values;
}

/** TypedArray.set checks the whole run before writing, even for an empty source. */
[[nodiscard]] inline std::size_t typed_array_set_start(std::size_t length, std::size_t count,
                                                       double offset) {
    const auto start = to_index(offset);
    if (!start || *start > length || count > length - *start) [[unlikely]]
        throw NamedError("RangeError", "offset is out of bounds");
    return *start;
}

/** Same-kind copies preserve raw bits, including NaN payloads, even for overlapping views. */
template <typename T>
inline void typed_array_set(TypedArray<T> target, const TypedArray<T>& source, double offset) {
    auto target_bytes = target.buffer();
    const auto source_bytes = source.buffer();
    target_bytes.require_attached();
    source_bytes.require_attached();
    const auto start = typed_array_set_start(target.size(), source.size(), offset);
    if (source.empty())
        return;
    std::memmove(target_bytes.data() + target.byte_offset() + start * sizeof(T),
                 source_bytes.data() + source.byte_offset(), source.size() * sizeof(T));
}

/** The same `set` for the Uint8Array view, whose storage is its own class. */
inline void typed_array_set(U8Array target, const U8Array& source, double offset) {
    target.buffer().require_attached();
    source.buffer().require_attached();
    const auto start = typed_array_set_start(target.size(), source.size(), offset);
    if (source.size() != 0)
        std::memmove(target.data() + start, source.data(), source.size());
}

/** The same `set`, over the owned storage a lowered pinned body keeps a typed array in. */
template <typename Storage>
    requires(!requires(const Storage& view) { view.buffer(); })
inline void typed_array_set(Storage& target, const Storage& source, double offset) {
    const auto start = typed_array_set_start(target.size(), source.size(), offset);
    std::copy(source.begin(), source.end(), target.begin() + static_cast<std::ptrdiff_t>(start));
}

/**
 * `Math.hypot` as V8 computes it: an infinity wins over NaN, then each
 * magnitude is scaled by the largest one and the squares are summed with
 * Kahan compensation, so the result is bitwise the browser's. One home
 * rather than one per generated translation unit, for the reason
 * `round_js` below has one.
 */
template <typename Range> [[nodiscard]] inline double hypot_js(const Range& values) {
    double largest = 0.0;
    bool nan = false;
    for (double value : values) {
        if (std::isnan(value))
            nan = true;
        else if (std::fabs(value) > largest)
            largest = std::fabs(value);
    }
    if (largest == std::numeric_limits<double>::infinity())
        return largest;
    if (nan)
        return std::numeric_limits<double>::quiet_NaN();
    if (largest == 0.0)
        return 0.0;
    double sum = 0.0;
    double compensation = 0.0;
    for (double value : values) {
        const double scaled = std::fabs(value) / largest;
        // Separate statements: no compiler fuses the square into the
        // subtraction (V8 rounds each operation).
        const double square = scaled * scaled;
        const double summand = square - compensation;
        const double preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    return std::sqrt(sum) * largest;
}

[[nodiscard]] inline double hypot_js(std::initializer_list<double> values) {
    return hypot_js<std::initializer_list<double>>(values);
}

/**
 * `Math.max` (`Maximum`) or `Math.min` of two operands at ECMA-262's rules:
 * NaN when either is NaN, and `-0` ordered below `+0`. Equal operands tie
 * on their sign bits -- the maximum ANDs them (`+0` wins), the minimum ORs
 * them (`-0` wins) -- and equal nonzero operands share every bit.
 *
 * The ordering is a select; NaN and ties are predicted branches, so a
 * loop-carried fold (a running bound) waits on one compare-select per step
 * rather than on the blends a fully branchless step chains, and no library
 * `signbit` call spills the operands.
 */
template <bool Maximum, std::floating_point Number>
[[nodiscard]] inline Number math_extreme_step(Number left, Number right) {
    using Bits =
        std::conditional_t<sizeof(Number) == sizeof(std::uint64_t), std::uint64_t, std::uint32_t>;
    static_assert(sizeof(Bits) == sizeof(Number));
    // A NaN is the one value unequal to itself; a sum with one is NaN.
    if (left != left || right != right) [[unlikely]] {
        return left + right;
    }
    if (left == right) [[unlikely]] {
        const Bits left_bits = std::bit_cast<Bits>(left);
        const Bits right_bits = std::bit_cast<Bits>(right);
        return std::bit_cast<Number>(
            static_cast<Bits>(Maximum ? left_bits & right_bits : left_bits | right_bits));
    }
    if constexpr (Maximum) {
        return left > right ? left : right;
    } else {
        return left < right ? left : right;
    }
}

/**
 * `Math.max` (`Maximum`) or `Math.min` over `values`, at ECMA-262's rules: a
 * NaN operand makes the result NaN, `-0` orders below `+0`, and an empty
 * list is -Infinity for the maximum and +Infinity for the minimum. None of
 * that is `std::max`/`std::min`'s, and a third argument to either is its
 * comparator. The result is one of the operands, that infinity or NaN, so it
 * is exact at the width it is computed in.
 */
template <bool Maximum, typename Number, typename Range, typename Projection>
[[nodiscard]] inline Number math_extreme_in(const Range& values, Projection number_of) {
    auto value = std::begin(values);
    const auto end = std::end(values);
    if (value == end) {
        return Maximum ? -std::numeric_limits<Number>::infinity()
                       : std::numeric_limits<Number>::infinity();
    }
    // Seeded with the first operand rather than the empty list's infinity,
    // which would cost every call one more step.
    Number result = number_of(*value);
    while (++value != end) {
        result = math_extreme_step<Maximum>(result, number_of(*value));
    }
    return result;
}

/** Over operands that are numbers already, each at the width `Number`. */
template <bool Maximum, typename Number, typename Range>
[[nodiscard]] inline Number math_extreme_in(const Range& values) {
    return math_extreme_in<Maximum, Number>(
        values, [](const auto& value) { return static_cast<Number>(value); });
}

/** Over a range of JavaScript numbers: a rest array or a spread source. */
template <bool Maximum, typename Range>
[[nodiscard]] inline double math_extreme(const Range& values) {
    return math_extreme_in<Maximum, double>(values);
}

/**
 * One operand of a `Math.max`/`Math.min` argument list: any native number,
 * as the JavaScript Number it denotes. A braced list of `double` would
 * refuse an integer lane or a `std::uint32_t` option field as narrowing;
 * this converts each one exactly as an arithmetic operand would.
 */
struct MathOperand {
    template <typename Value>
        requires std::convertible_to<Value, double>
    MathOperand(Value value) : number(static_cast<double>(value)) {}
    [[nodiscard]] operator double() const { return number; }
    double number;
};

/** Over two operands, with no argument list to build. */
template <bool Maximum>
[[nodiscard]] inline double math_extreme(MathOperand left, MathOperand right) {
    return math_extreme_step<Maximum>(left.number, right.number);
}

/**
 * Over a call's own argument list, at JavaScript's width. The braced list
 * evaluates its operands left to right, as JavaScript's argument list does.
 */
template <bool Maximum>
[[nodiscard]] inline double math_extreme(std::initializer_list<MathOperand> operands) {
    return math_extreme_in<Maximum, double>(operands);
}

/**
 * `Math.round`, at ECMA-262's own rule rather than C's.
 *
 * The two differ on a negative tie: JavaScript rounds halves toward
 * +Infinity (`Math.round(-0.5)` is `-0`), while `std::round` rounds halves
 * away from zero (`-1`). The spec's rule is "the integer closest to x, ties
 * toward +Infinity", which is `floor(x) + (x - floor(x) >= 0.5)` -- written
 * that way rather than as `floor(x + 0.5)` because the addition is not
 * exact for large magnitudes, where `floor(x) == x` makes this branch return
 * `x` unchanged, as the spec requires.
 */
[[nodiscard]] inline double round_js(double value) {
    if (!std::isfinite(value) || value == 0.0) {
        return value;
    }
    const double floored = std::floor(value);
    // A negative value that rounds to zero is -0 (`Math.round(-0.4)`).
    return std::copysign(value - floored >= 0.5 ? floored + 1.0 : floored, value);
}

// Deterministic Math.random: mulberry32 over a pinned seed. The browser
// reference capture installs the identical generator before module load, so
// both sides consume the same sequence (recorded as a fidelity adaptation).
inline std::uint32_t& random_state() { return realm_state.random; }

inline void seed_random(std::uint32_t seed) { random_state() = seed; }

// A source assignment replaces the function object, not the built-in
// generator's state. Saving this callback preserves an override's closure
// identity; an empty callback denotes the built-in generator.
inline Callback<double()>& random_override() {
    struct RandomOverride {
        Callback<double()> callback;
    };
    return realm_scratch<RandomOverride>().callback;
}

inline void set_random_override(Callback<double()> callback) {
    random_override() = std::move(callback);
}

[[nodiscard]] inline double random_builtin() {
    std::uint32_t& state = random_state();
    state += 0x6D2B79F5u;
    std::uint32_t t = state;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + (t ^ (t >> 7)) * (t | 61u);
    return static_cast<double>((t ^ (t >> 14))) / 4294967296.0;
}

[[nodiscard]] inline Callback<double()> random_function() {
    const auto& override = random_override();
    if (override)
        return override;
    struct BuiltinRandom {
        Callback<double()> callback{random_builtin};
    };
    return realm_scratch<BuiltinRandom>().callback;
}

[[nodiscard]] inline double random_js() {
    const auto& override = random_override();
    return override ? override() : random_builtin();
}

} // namespace bbl::js

namespace bbl {

/** The JavaScript value of an event's optional target (`currentTarget`, `relatedTarget`). */
inline js::Nullable<DomEventTargetValue> dom_target_value(Engine& engine,
                                                          std::optional<DomEventTarget> target) {
    if (!target)
        return std::nullopt;
    return dom_target_value(engine, *target);
}

} // namespace bbl

#include <bblite/js_text_codec.hpp>
#include <bblite/js_search_params.hpp>
