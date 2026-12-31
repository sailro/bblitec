#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <new>

namespace bbl::js {

/**
 * The nodes of one std::list of T. The first, a sentinel in the libraries that
 * allocate one, is in the pool itself, so an empty list takes nothing from the
 * heap; the others come from blocks that each hold as many nodes as there are.
 * An erased node is the next one handed out, so a list that loses and gains
 * entries, or is emptied and filled again, asks the heap for nothing.
 */
// NOLINTBEGIN(cppcoreguidelines-pro-type-member-init): `first_` is raw storage, which a node is made in.
template <typename T> class NodePool {
public:
    NodePool() = default;
    // NOLINTEND(cppcoreguidelines-pro-type-member-init)
    NodePool(const NodePool&) = delete;
    NodePool& operator=(const NodePool&) = delete;
    ~NodePool() {
        while (blocks_ != nullptr)
            drop_block();
    }

    /** A list's node: two links and its value. */
    struct Node {
        void* links[2];
        T value;
    };

    [[nodiscard]] void* take() {
        if (free_ != nullptr) {
            Link* node = free_;
            free_ = node->next;
            return node;
        }
        if (fresh_count_ == 0)
            add_block();
        std::byte* node = fresh_;
        fresh_ += node_size;
        --fresh_count_;
        return node;
    }
    void give(void* node) noexcept { free_ = ::new (node) Link{free_}; }

    /** Release the blocks an emptied list keeps. */
    void trim() noexcept {
        while (blocks_ != nullptr)
            drop_block();
        free_ = nullptr;
        fresh_count_ = 0;
        held_ = 1;
    }

private:
    struct Link {
        Link* next;
    };
    static constexpr std::size_t node_size = sizeof(Node);
    static constexpr std::size_t header = std::max(sizeof(Link), alignof(std::max_align_t));
    static constexpr std::uint32_t largest_block = 256;

    void add_block() {
        const std::uint32_t count = std::min(held_, largest_block);
        auto* memory = static_cast<std::byte*>(::operator new(header + count * node_size));
        blocks_ = ::new (memory) Link{blocks_};
        fresh_ = memory + header;
        fresh_count_ = count;
        held_ += count;
    }
    void drop_block() noexcept {
        Link* next = blocks_->next;
        ::operator delete(blocks_);
        blocks_ = next;
    }

    alignas(Node) std::byte first_[node_size];
    Link* free_ = nullptr;
    std::byte* fresh_ = first_;
    /** The newest block first. */
    Link* blocks_ = nullptr;
    std::uint32_t fresh_count_ = 1;
    /** The nodes handed out or fresh, the first one's included. */
    std::uint32_t held_ = 1;
};

/** The allocator that gives a std::list the nodes of a NodePool, which outlives it. */
template <typename T, typename Value> struct NodeAllocator {
    using value_type = T;
    using Pool = NodePool<Value>;

    explicit NodeAllocator(Pool& nodes) noexcept : pool(&nodes) {}
    template <typename Other>
    NodeAllocator(
        const NodeAllocator<Other, Value>& other) noexcept // NOLINT(google-explicit-constructor)
        : pool(other.pool) {}

    [[nodiscard]] T* allocate(std::size_t count) {
        if constexpr (pooled())
            return static_cast<T*>(pool->take());
        else
            return std::allocator<T>{}.allocate(count);
    }
    void deallocate(T* node, std::size_t count) noexcept {
        if constexpr (pooled())
            pool->give(node);
        else
            std::allocator<T>{}.deallocate(node, count);
    }
    template <typename Other>
    [[nodiscard]] bool operator==(const NodeAllocator<Other, Value>& other) const noexcept {
        return pool == other.pool;
    }

    Pool* pool;

private:
    /** Not a debug library's bookkeeping. The address sanitizer watches each node on the heap. */
    static constexpr bool pooled() {
#if defined(__SANITIZE_ADDRESS__)
        return false;
#else
        return sizeof(T) == sizeof(typename Pool::Node) && alignof(T) <= alignof(std::max_align_t);
#endif
    }
};

} // namespace bbl::js
