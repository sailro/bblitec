#pragma once

#include <bblite/js_gc.hpp>

#include <algorithm>
#include <bit>
#include <concepts>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <iterator>
#include <limits>
#include <memory>
#include <new>
#include <stdexcept>
#include <type_traits>
#include <utility>

namespace bbl::js {

/** What fills an Array's slot: an element, or no value: a hole, or the `undefined` a copy makes of one. */
enum class Slot : std::uint8_t { element, hole, undefined };

/**
 * The slots of an Array, contiguous as std::vector's, and which of them hold
 * no element.
 *
 * `filled` counts the leading slots that hold an element: an index below it
 * needs no other test, and one at or past it is past the end or behind an
 * empty slot. Slots past it are holes, unless the record at the buffer's end
 * (one `Slot` for each slot of the capacity) says what each is.
 */
template <typename T> class SlottedVector {
public:
    using value_type = T;
    using size_type = std::size_t;
    using reference = T&;
    using const_reference = const T&;
    using iterator = T*;
    using const_iterator = const T*;

    /** The slots the first element added alone makes room for: a list built by pushes is short of few of them. */
    static constexpr std::size_t initial_capacity = 8;

    SlottedVector() = default;
    // Each made empty first, so that one that throws gives its buffer back.
    explicit SlottedVector(std::size_t count) : SlottedVector() { resize(count); }
    SlottedVector(std::size_t count, const T& value) : SlottedVector() { assign(count, value); }
    SlottedVector(std::initializer_list<T> values) : SlottedVector() {
        assign(values.begin(), values.end());
    }
    template <std::input_iterator Iterator>
    SlottedVector(Iterator first, Iterator last) : SlottedVector() {
        assign(first, last);
    }
    SlottedVector(const SlottedVector& other) {
        if (other.size() == 0)
            return;
        Buffer buffer(other.size(), !other.all_filled());
        std::uninitialized_copy(other.begin(), other.end(), buffer.data);
        adopt(buffer, other.size(), other.filled());
        if (other.record_ == Record::live && !all_filled()) {
            std::memcpy(slots(), other.slots(), size());
            record_ = Record::live;
        }
    }
    SlottedVector(SlottedVector&& other) noexcept { swap(other); }
    SlottedVector& operator=(const SlottedVector& other) {
        SlottedVector copied(other);
        swap(copied);
        return *this;
    }
    SlottedVector& operator=(SlottedVector&& other) noexcept {
        SlottedVector taken(std::move(other));
        swap(taken);
        return *this;
    }
    ~SlottedVector() {
        std::destroy_n(data_, size());
        release(data_);
    }

    [[nodiscard]] std::size_t size() const { return static_cast<std::uint32_t>(counts_); }
    [[nodiscard]] bool empty() const { return size() == 0; }
    [[nodiscard]] std::size_t capacity() const { return capacity_; }
    [[nodiscard]] static constexpr std::size_t max_size() {
        return std::min<std::size_t>(std::numeric_limits<std::uint32_t>::max(),
                                     std::numeric_limits<std::size_t>::max() / (sizeof(T) + 1));
    }
    [[nodiscard]] T* data() { return data_; }
    [[nodiscard]] const T* data() const { return data_; }
    [[nodiscard]] iterator begin() { return data_; }
    [[nodiscard]] iterator end() { return data_ + size(); }
    [[nodiscard]] const_iterator begin() const { return data_; }
    [[nodiscard]] const_iterator end() const { return data_ + size(); }
    [[nodiscard]] const_iterator cbegin() const { return begin(); }
    [[nodiscard]] const_iterator cend() const { return end(); }
    [[nodiscard]] T& operator[](std::size_t index) { return data_[index]; }
    [[nodiscard]] const T& operator[](std::size_t index) const { return data_[index]; }
    [[nodiscard]] T& at(std::size_t index) { return data_[within(index)]; }
    [[nodiscard]] const T& at(std::size_t index) const { return data_[within(index)]; }
    [[nodiscard]] T& front() { return data_[0]; }
    [[nodiscard]] const T& front() const { return data_[0]; }
    [[nodiscard]] T& back() { return data_[size() - 1]; }
    [[nodiscard]] const T& back() const { return data_[size() - 1]; }

    /** How many leading slots hold an element. */
    [[nodiscard]] std::size_t filled() const {
        // Read as the half it is, in place of a shift of both.
        static_assert(std::endian::native == std::endian::little);
        std::uint32_t half = 0;
        std::memcpy(&half, reinterpret_cast<const std::byte*>(&counts_) + sizeof half, sizeof half);
        return half;
    }
    [[nodiscard]] bool all_filled() const { return counts_ >> 32 == size(); }
    /** What the slot `index`, within the size, holds. */
    [[nodiscard]] Slot slot(std::size_t index) const {
        if (index < filled()) [[likely]]
            return Slot::element;
        return record_ == Record::live ? slots()[index] : Slot::hole;
    }
    /** Whether an index has an element, off the path of the filled slots. */
    [[nodiscard]] BBLITE_NOINLINE_PURE bool late_element(std::size_t index) const noexcept {
        return index < size() && slot(index) == Slot::element;
    }
    /**
     * Makes the slot after the filled ones an element, its value to be
     * stored: the first of holes no record tells apart, or one more slot the
     * buffer has room for. Whether it did.
     */
    [[nodiscard]] bool fill_next() {
        const std::size_t slot = filled();
        if (slot < size()) {
            if (record_ == Record::live)
                return false;
            counts_ += std::uint64_t{1} << 32;
            return true;
        }
        if (slot == capacity_)
            return false;
        std::construct_at(data_ + slot);
        counts_ += both;
        return true;
    }
    /** Says what the slots of `[first, last)` hold, the value of each already stored. */
    void set_slots(std::size_t first, std::size_t last, Slot slot) {
        if (first >= last || (slot == Slot::element && last <= filled()))
            return;
        if (slot == Slot::element && first <= filled()) {
            if (record_ == Record::live)
                std::fill(slots() + first, slots() + last, slot);
            count_as(size(), last);
            fill_on();
            return;
        }
        // Holes from the first empty slot on need no record.
        if (slot == Slot::hole && last == size() && first <= filled() && record_ != Record::live) {
            if (record_ == Record::none)
                reallocate(capacity_, true);
            count_as(size(), first);
            return;
        }
        keep_record();
        std::fill(slots() + first, slots() + last, slot);
        if (slot != Slot::element)
            count_as(size(), std::min(filled(), first));
    }

    void reserve(std::size_t count) {
        if (count > capacity_)
            reallocate(count);
    }
    void push_back(const T& value) { push(value); }
    void push_back(T&& value) { push(std::move(value)); }
    void pop_back() {
        const bool full = all_filled();
        std::destroy_at(data_ + size() - 1);
        if (full) [[likely]] {
            counts_ -= both;
            return;
        }
        count_as(size() - 1, filled());
        dropped(size(), size() + 1);
    }
    void clear() noexcept {
        std::destroy_n(data_, size());
        count_as(0, 0);
        if (record_ == Record::live)
            record_ = Record::room;
    }
    /** To `count` elements, each new one a default. */
    void resize(std::size_t count) {
        if (count <= size())
            truncate(count);
        else
            append(count - size(), [](T* place, std::size_t added) {
                std::uninitialized_value_construct_n(place, added);
            });
    }
    /** To `count` slots, each new one empty, `value` in its place. */
    void grow_empty(std::size_t count, const T& value, Slot slot) {
        if (count <= size())
            return;
        const std::size_t first = size();
        // The room of a record comes with the buffer: a later store within the size moves no element.
        if (count > capacity_ || record_ == Record::none)
            reallocate(std::max(count, count > capacity_ ? grown(count) : capacity_), true);
        std::uninitialized_fill(data_ + first, data_ + count, value);
        count_as(count, filled());
        if (record_ == Record::live || slot != Slot::hole) [[unlikely]]
            record_empty(first, slot);
    }
    void assign(std::size_t count, const T& value) {
        const T kept(value);
        empty_for(count);
        std::uninitialized_fill_n(data_, count, kept);
        count_as(count, count);
    }
    template <std::input_iterator Iterator> void assign(Iterator first, Iterator last) {
        if constexpr (std::forward_iterator<Iterator>) {
            const auto count = static_cast<std::size_t>(std::distance(first, last));
            empty_for(count);
            std::uninitialized_copy(first, last, data_);
            count_as(count, count);
        } else {
            clear();
            for (; first != last; ++first)
                push_back(T(*first));
        }
    }
    void assign(std::initializer_list<T> values) { assign(values.begin(), values.end()); }
    iterator erase(const_iterator position) { return erase(position, position + 1); }
    iterator erase(const_iterator first, const_iterator last) {
        const std::size_t from = position_of(first), to = position_of(last);
        if (from == to)
            return data_ + from;
        std::move(data_ + to, data_ + size(), data_ + from);
        std::destroy(data_ + size() - (to - from), data_ + size());
        count_as(size() - (to - from),
                 to <= filled() ? filled() - (to - from) : std::min(filled(), from));
        dropped(from, to);
        return data_ + from;
    }
    /** Inserts the elements of `[first, last)`, none of them its own. */
    template <typename Iterator>
        requires std::derived_from<typename std::iterator_traits<Iterator>::iterator_category,
                                   std::forward_iterator_tag>
    iterator insert(const_iterator position, Iterator first, Iterator last) {
        const std::size_t at = position_of(position), moved = size() - at;
        const auto count = static_cast<std::size_t>(std::distance(first, last));
        if (count == 0)
            return data_ + at;
        if (at > filled())
            keep_record();
        if (count > capacity_ - size())
            grow_for(count);
        T *const place = data_ + at, *const end = data_ + size();
        if (moved == 0) {
            std::uninitialized_copy(first, last, place);
        } else if constexpr (std::is_trivially_copyable_v<T>) {
            std::memmove(place + count, place, moved * sizeof(T));
            std::uninitialized_copy(first, last, place);
        } else if (count > moved) {
            const auto within = std::next(first, static_cast<std::ptrdiff_t>(moved));
            std::uninitialized_copy(within, last, end);
            std::uninitialized_move(place, end, place + count);
            std::copy(first, within, place);
        } else {
            std::uninitialized_move(end - count, end, end);
            std::move_backward(place, end - count, end);
            std::copy(first, last, place);
        }
        const bool among = at <= filled();
        count_as(size() + count, among ? filled() + count : filled());
        if (record_ == Record::live) {
            std::memmove(slots() + at + count, slots() + at, moved);
            std::fill_n(slots() + at, count, Slot::element);
        }
        return data_ + at;
    }
    iterator insert(const_iterator position, std::initializer_list<T> values) {
        return insert(position, values.begin(), values.end());
    }
    /** Reverses the slots in place. */
    void reverse() {
        std::reverse(begin(), end());
        if (all_filled())
            return;
        keep_record();
        std::reverse(slots(), slots() + size());
        count_as(size(), 0);
        fill_on();
    }
    void swap(SlottedVector& other) noexcept {
        std::swap(data_, other.data_);
        std::swap(counts_, other.counts_);
        std::swap(capacity_, other.capacity_);
        std::swap(record_, other.record_);
    }
    void gc_trace(const TraceVisitor& visitor) const {
        if constexpr (!std::is_scalar_v<T>)
            for (const T& value : *this)
                visitor(value);
    }

private:
    /** The record of the slots: none, room for one, or one that says what each slot of the capacity holds. */
    enum class Record : std::uint8_t { none, room, live };

    /** One in both halves of `counts_`. */
    static constexpr std::uint64_t both = (std::uint64_t{1} << 32) | 1;
    void count_as(std::size_t slots, std::size_t elements) noexcept {
        counts_ = (static_cast<std::uint64_t>(elements) << 32) | slots;
    }

    /** Asked in member functions alone: an Array of a type not complete yet is one. */
    [[nodiscard]] static constexpr bool over_aligned() {
        return alignof(T) > __STDCPP_DEFAULT_NEW_ALIGNMENT__;
    }
    [[nodiscard]] static T* allocate(std::size_t bytes) {
        if constexpr (over_aligned())
            return static_cast<T*>(::operator new(bytes, std::align_val_t(alignof(T))));
        else
            return static_cast<T*>(::operator new(bytes));
    }
    static void release(T* data) noexcept {
        if constexpr (over_aligned())
            ::operator delete(data, std::align_val_t(alignof(T)));
        else
            ::operator delete(data);
    }
    /** A buffer until `adopt` takes it. */
    struct Buffer {
        T* data;
        std::size_t capacity;
        bool recorded;
        Buffer(std::size_t count, bool record)
            : data(allocate(checked(count) * (sizeof(T) + (record ? 1 : 0)))), capacity(count),
              recorded(record) {}
        Buffer(const Buffer&) = delete;
        Buffer& operator=(const Buffer&) = delete;
        ~Buffer() { release(data); }
    };
    static std::size_t checked(std::size_t count) {
        if (count > max_size())
            throw std::length_error("An array is too long.");
        return count;
    }
    /** Takes `buffer`, which holds `size` elements, in the place of its own. */
    void adopt(Buffer& buffer, std::size_t slots, std::size_t elements) noexcept {
        std::swap(data_, buffer.data);
        count_as(slots, elements);
        capacity_ = static_cast<std::uint32_t>(buffer.capacity);
        record_ = buffer.recorded ? Record::room : Record::none;
    }
    BBLITE_NOINLINE void reallocate(std::size_t count, bool recorded = false) {
        const bool live = record_ == Record::live && !all_filled();
        Buffer buffer(count, recorded || !all_filled());
        std::uninitialized_move(begin(), end(), buffer.data);
        std::destroy_n(data_, size());
        const Slot* const slots = live ? this->slots() : nullptr;
        adopt(buffer, size(), filled());
        if (slots) {
            std::memcpy(this->slots(), slots, size());
            std::fill(this->slots() + size(), this->slots() + capacity_, Slot::element);
            record_ = Record::live;
        }
    }
    [[nodiscard]] std::size_t grown(std::size_t needed) const {
        const std::size_t more =
            capacity_ == 0 ? initial_capacity : std::size_t{capacity_} + capacity_ / 2;
        return std::max(needed, std::min<std::size_t>(max_size(), more));
    }
    void grow_for(std::size_t added) { reallocate(grown(size() + added)); }
    /** Drops the elements, with room for `count` others. */
    void empty_for(std::size_t count) {
        if (size() != 0) [[unlikely]]
            clear();
        if (count > capacity_) [[unlikely]]
            reallocate(count);
    }
    template <typename Construct> void append(std::size_t count, Construct&& construct) {
        if (count == 0)
            return;
        if (!all_filled())
            keep_record();
        if (count > std::size_t{capacity_} - size())
            grow_for(count);
        construct(data_ + size(), count);
        count_as(size() + count, all_filled() ? size() + count : filled());
    }
    void truncate(std::size_t count) {
        const std::size_t old = size();
        std::destroy(data_ + count, data_ + old);
        count_as(count, std::min(filled(), count));
        dropped(count, old);
    }
    template <typename Value> void push(Value&& value) {
        if (size() == capacity_) [[unlikely]] {
            // `value` may be one of the elements that move.
            T kept(std::forward<Value>(value));
            grow_for(1);
            std::construct_at(data_ + size(), std::move(kept));
        } else
            std::construct_at(data_ + size(), std::forward<Value>(value));
        if (all_filled()) [[likely]] {
            counts_ += both;
            return;
        }
        keep_record();
        count_as(size() + 1, filled());
    }
    [[nodiscard]] Slot* slots() { return reinterpret_cast<Slot*>(data_ + capacity_); }
    [[nodiscard]] const Slot* slots() const {
        return reinterpret_cast<const Slot*>(data_ + capacity_);
    }
    /** Has a live record of the slots, those past the size `element`. */
    BBLITE_NOINLINE void keep_record() {
        if (record_ == Record::live)
            return;
        if (record_ == Record::none)
            reallocate(capacity_, true);
        std::fill(slots(), slots() + filled(), Slot::element);
        std::fill(slots() + filled(), slots() + size(), Slot::hole);
        std::fill(slots() + size(), slots() + capacity_, Slot::element);
        record_ = Record::live;
    }
    /** Says what the empty slots from `first` on hold, where that is no hole alone. */
    BBLITE_NOINLINE void record_empty(std::size_t first, Slot slot) {
        keep_record();
        std::fill(slots() + first, slots() + size(), slot);
    }
    /** Moves the end of the filled slots past the elements that follow it. */
    void fill_on() {
        if (record_ == Record::live)
            while (filled() < size() && slots()[filled()] == Slot::element)
                count_as(size(), filled() + 1);
    }
    /** The slots `[first, last)` are gone, those after them moved down. */
    void dropped(std::size_t first, std::size_t last) {
        if (record_ != Record::live)
            return;
        const std::size_t moved = size() - first;
        std::memmove(slots() + first, slots() + last, moved);
        std::fill_n(slots() + first + moved, last - first, Slot::element);
        fill_on();
    }
    [[nodiscard]] std::size_t position_of(const_iterator position) const {
        return static_cast<std::size_t>(position - data_);
    }
    [[nodiscard]] std::size_t within(std::size_t index) const {
        if (index >= size())
            throw std::out_of_range("An array's index is out of its range.");
        return index;
    }

    T* data_ = nullptr;
    /** The size in the low half and `filled` in the high one: a push and a pop move both in one store. */
    std::uint64_t counts_ = 0;
    std::uint32_t capacity_ = 0;
    Record record_ = Record::none;
};

namespace gc {
template <typename T> struct Traceable<SlottedVector<T>> : Traceable<T> {};
} // namespace gc

} // namespace bbl::js
