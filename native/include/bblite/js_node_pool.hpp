#pragma once

#include <algorithm>
#include <cstddef>
#include <memory>
#include <new>

namespace bbl::js {

/**
 * The nodes of one std::list, taken from blocks that grow with it. An erased
 * node is the next one handed out, so a list that loses and gains entries,
 * or is emptied and filled again, asks the heap for nothing.
 */
class NodePool {
public:
    NodePool() = default;
    NodePool(const NodePool&) = delete;
    NodePool& operator=(const NodePool&) = delete;
    ~NodePool() {
        while (blocks_ != nullptr)
            drop_block();
    }

    [[nodiscard]] void* take(std::size_t size) {
        if (free_ != nullptr) {
            Link* node = free_;
            free_ = node->next;
            return node;
        }
        if (fresh_count_ == 0) {
            add_block(size);
            if (first_ == nullptr)
                first_ = fresh_ + size;
        }
        std::byte* node = fresh_;
        fresh_ += size;
        --fresh_count_;
        return node;
    }
    void give(void* node) noexcept { free_ = ::new (node) Link{free_}; }

    /** Release what an emptied list keeps, but the block of its sentinel. */
    void trim() noexcept {
        if (blocks_ == nullptr)
            return;
        while (blocks_->next != nullptr)
            drop_block();
        free_ = nullptr;
        fresh_ = first_;
        fresh_count_ = first_block - 1;
        block_count_ = 2 * first_block;
    }

private:
    struct Link {
        Link* next;
    };
    static constexpr std::size_t header = std::max(sizeof(Link), alignof(std::max_align_t));
    static constexpr std::size_t first_block = 4;
    static constexpr std::size_t last_block = 256;

    void add_block(std::size_t size) {
        auto* memory = static_cast<std::byte*>(::operator new(header + block_count_ * size));
        blocks_ = ::new (memory) Link{blocks_};
        fresh_ = memory + header;
        fresh_count_ = block_count_;
        block_count_ = std::min(2 * block_count_, last_block);
    }
    void drop_block() noexcept {
        Link* next = blocks_->next;
        ::operator delete(blocks_);
        blocks_ = next;
    }

    Link* free_ = nullptr;
    std::byte* fresh_ = nullptr;
    std::size_t fresh_count_ = 0;
    /** The newest block first. */
    Link* blocks_ = nullptr;
    /** The first entry's node: the list's sentinel is the first one taken. */
    std::byte* first_ = nullptr;
    std::size_t block_count_ = first_block;
};

/** The allocator that gives a std::list the nodes of a NodePool, which outlives it. */
template <typename T> struct NodeAllocator {
    using value_type = T;

    explicit NodeAllocator(NodePool& nodes) noexcept : pool(&nodes) {}
    template <typename Other>
    NodeAllocator(const NodeAllocator<Other>& other) noexcept // NOLINT(google-explicit-constructor)
        : pool(other.pool) {}

    [[nodiscard]] T* allocate(std::size_t count) {
        if constexpr (pooled())
            return static_cast<T*>(pool->take(sizeof(T)));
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
    [[nodiscard]] bool operator==(const NodeAllocator<Other>& other) const noexcept {
        return pool == other.pool;
    }

    NodePool* pool;

private:
    /**
     * A node is two links and its value; a debug library's bookkeeping is
     * smaller. The address sanitizer watches each node on the heap.
     */
    static constexpr bool pooled() {
#if defined(__SANITIZE_ADDRESS__)
        return false;
#else
        return sizeof(T) > 2 * sizeof(void*) && alignof(T) <= alignof(std::max_align_t);
#endif
    }
};

} // namespace bbl::js
