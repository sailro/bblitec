#pragma once

#include <bblite/teardown.hpp>

// A function kept out of line (a cold path, or one its inlined callers only
// call): MSVC's spelling, else the GNU attribute clang and GCC read.
#if defined(_MSC_VER) && !defined(__clang__)
#define BBLITE_NOINLINE __declspec(noinline)
#else
#define BBLITE_NOINLINE [[gnu::noinline]]
#endif

#include <algorithm>
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <deque>
#include <exception>
#include <list>
#include <map>
#include <memory>
#include <new>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <type_traits>
#include <utility>
#include <unordered_map>
#include <unordered_set>
#include <variant>
#include <vector>

namespace bbl::js {

#if BBLITE_SEPARATE_RUNTIME_UNITS
#define BBLITE_GC_INLINE
#else
#define BBLITE_GC_INLINE inline
#endif

class TraceVisitor;
namespace gc {
struct Node;
struct Registry {
    std::vector<Node*> nodes;
    /** Registered nodes when the last collection finished; the cadence counts net growth past
     * it, so values reference counting already freed do not bring the next collection forward. */
    std::size_t nodes_after_collection = 0;
    std::size_t total_allocations = 0;
    std::size_t total_detachments = 0;
    std::size_t allocations_after_collection = 0;
    std::size_t detachments_after_collection = 0;
    std::size_t collections = 0;
    unsigned frames_since_collection = 0;
    bool collecting = false;
    std::size_t weak_maps = 0; // Nonempty maps that require ephemeron tracing.
    ~Registry() noexcept;
};
// Generated JavaScript values belong to the control thread, as Ref counts do.
inline thread_local Registry registry;

struct Node {
    static constexpr std::uint32_t no_graph_index = ~std::uint32_t{0};
    std::uint32_t registry_index = 0;
    std::uint32_t graph_index = no_graph_index;
    std::uint32_t incoming = 0;
    bool reachable = false;
    bool payload_alive = false;
    bool linked = false;
    Node() = default;
    /** Registers the node; only registered nodes count toward the collection cadence. */
    void attach() {
        const auto index = registry.nodes.size();
        if (index >= no_graph_index)
            throw std::bad_alloc();
        registry.nodes.push_back(this);
        registry_index = static_cast<std::uint32_t>(index);
        linked = true;
        ++registry.total_allocations;
    }
    void detach() noexcept {
        if (!linked)
            return;
        registry.nodes[registry_index] = registry.nodes.back();
        registry.nodes[registry_index]->registry_index = registry_index;
        registry.nodes.pop_back();
        linked = false;
        ++registry.total_detachments;
    }
    virtual ~Node() { detach(); }
    Node(const Node&) = delete;
    Node& operator=(const Node&) = delete;
    virtual void trace(const TraceVisitor&) const = 0;
    virtual void clear() noexcept = 0;
    virtual std::size_t owners() const noexcept = 0;
    virtual void pin() noexcept = 0;
    virtual void unpin() noexcept = 0;
    virtual std::weak_ptr<const void> shared_owner() const noexcept { return {}; }
    virtual const std::weak_ptr<const void>* shared_owner_ptr() const noexcept { return nullptr; }
    virtual std::weak_ptr<const void> weak_owner() const noexcept { return shared_owner(); }
    virtual const void* payload_address() const noexcept { return nullptr; }
};

/** Intrusive single-threaded reference-counted GC node base. */
struct CountedNode : Node {
    std::size_t count = 1;
    ~CountedNode() override = default;
    virtual void destroy_self() noexcept = 0;

    std::size_t owners() const noexcept override { return count; }
    void retain() noexcept {
        if (count == 0 || count == std::numeric_limits<std::size_t>::max())
            std::terminate();
        ++count;
    }
    void release() noexcept {
        if (count == 0)
            std::terminate();
        if (--count == 0)
            destroy_counted();
    }
    BBLITE_NOINLINE void destroy_counted() noexcept { destroy_self(); }
    void pin() noexcept override { retain(); }
    void unpin() noexcept override { release(); }
};
using SharedNodes = std::vector<std::pair<std::weak_ptr<const void>, Node*>>;

template <typename Ptr>
[[nodiscard]] inline bool same_shared_owner(const Ptr& ptr, const Node* node) noexcept {
    if (const auto* id = node->shared_owner_ptr())
        return !ptr.owner_before(*id) && !id->owner_before(ptr);
    const auto id = node->shared_owner();
    return !ptr.owner_before(id) && !id.owner_before(ptr);
}

/** Flat open-addressed pointer map (`payload_address() -> Node*`) for O(1) GC edge resolution. */
struct PayloadMap {
    struct Slot {
        const void* key = nullptr;
        Node* value = nullptr;
    };
    std::vector<Slot> slots;
    std::size_t mask = 0;
    const std::vector<Node*>* source_nodes = nullptr;
    mutable SharedNodes fallback_shared;
    mutable bool fallback_built = false;

    void reset(const std::vector<Node*>& nodes) {
        std::size_t cap = 64;
        const std::size_t need = nodes.size() * 2 + 8;
        while (cap < need)
            cap <<= 1;
        slots.assign(cap, Slot{});
        mask = cap - 1;
        source_nodes = &nodes;
        fallback_shared.clear();
        fallback_built = false;
    }
    static std::size_t hash_ptr(const void* ptr) noexcept {
        std::size_t x = reinterpret_cast<std::uintptr_t>(ptr);
        x ^= x >> 33;
        x *= 0xff51afd7ed558ccdULL;
        x ^= x >> 33;
        return x;
    }
    void insert(const void* key, Node* node) noexcept {
        if (!key || slots.empty())
            return;
        std::size_t i = hash_ptr(key) & mask;
        while (slots[i].key != nullptr) {
            if (slots[i].key == key)
                return;
            i = (i + 1) & mask;
        }
        slots[i] = Slot{key, node};
    }
    [[nodiscard]] Node* find(const void* key) const noexcept {
        if (!key || slots.empty())
            return nullptr;
        std::size_t i = hash_ptr(key) & mask;
        while (slots[i].key != nullptr) {
            if (slots[i].key == key)
                return slots[i].value;
            i = (i + 1) & mask;
        }
        return nullptr;
    }
    [[nodiscard]] BBLITE_GC_INLINE Node*
    find_by_owner(const std::weak_ptr<const void>& owner) const;
};

BBLITE_GC_INLINE Node* find_shared_node(const SharedNodes& shared,
                                        const std::weak_ptr<const void>& owner);
BBLITE_GC_INLINE std::size_t collect_ephemerons();
BBLITE_GC_INLINE std::size_t collect_strong_cycles();
} // namespace gc

/** Enumerates owning edges; traversing a reference never traverses its payload. */
class TraceVisitor {
public:
    using Edge = void (*)(gc::Node*, void*);
    using Trace = void (*)(const void*, const TraceVisitor&);
    using Erase = void (*)(const void*, const std::weak_ptr<const void>&);
    struct Discovery {
        gc::Node* (*shared)(const std::weak_ptr<const void>&, const void*, Trace, void*);
        void (*weak)(const std::weak_ptr<const void>&, const void*, Trace, const void*, Erase,
                     void*);
    };
    TraceVisitor(const gc::SharedNodes& shared, Edge edge, void* state = nullptr,
                 const Discovery* discovery = nullptr, const gc::PayloadMap* payloads = nullptr)
        : shared_(shared), edge_(edge), state_(state), discovery_(discovery), payloads_(payloads) {}
    void edge(gc::Node* node) const {
        if (node)
            edge_(node, state_);
    }
    void reference(gc::Node* node) const {
        if (node && (node->linked || discovery_))
            edge(node);
    }
    template <typename T>
    void ephemeron(const std::weak_ptr<const void>& key, const T& value, const void* owner,
                   Erase erase) const {
        if (discovery_)
            discovery_->weak(key, std::addressof(value), trace_value<T>, owner, erase, state_);
        else
            (*this)(value);
    }
    template <typename T> void operator()(const T& value) const {
        if constexpr (requires { gc_trace_edges(value, *this); }) {
            gc_trace_edges(value, *this);
        } else if constexpr (requires { value.gc_trace(*this); }) {
            value.gc_trace(*this);
        }
        // Unmanaged native values have no described internal edges. References
        // retained by their opaque storage remain external roots conservatively.
    }
    template <typename T> void operator()(const std::shared_ptr<T>& value) const {
        if (!value)
            return;
        if constexpr (requires { value->gc_bound_node(); }) {
            if (auto* node = value->gc_bound_node(); node && gc::same_shared_owner(value, node)) {
                edge(node);
                return;
            }
        }
        if (payloads_) {
            if (auto* node = payloads_->find(static_cast<const void*>(value.get()));
                node && gc::same_shared_owner(value, node)) {
                edge(node);
                return;
            }
        }
        const std::weak_ptr<const void> owner(value);
        if (payloads_) {
            if (auto* node = payloads_->find_by_owner(owner)) {
                edge(node);
                return;
            }
        } else if (!shared_.empty()) {
            if (auto* node = gc::find_shared_node(shared_, owner)) {
                edge(node);
                return;
            }
        }
        if (discovery_) {
            Trace trace = nullptr;
            if constexpr (!std::is_void_v<T> && requires { sizeof(T); })
                trace = trace_value<T>;
            edge(discovery_->shared(owner, value.get(), trace, state_));
        }
    }
    template <typename T> void operator()(const std::weak_ptr<T>&) const {}
    template <typename T> void operator()(const std::optional<T>& value) const {
        if (value)
            (*this)(*value);
    }
    template <typename... Ts> void operator()(const std::variant<Ts...>& value) const {
        if (!value.valueless_by_exception())
            std::visit([&](const auto& item) { (*this)(item); }, value);
    }
    template <typename... Ts> void operator()(const std::tuple<Ts...>& value) const {
        trace_tuple(value, std::index_sequence_for<Ts...>{});
    }
    template <typename A, typename B> void operator()(const std::pair<A, B>& value) const {
        trace_tuple(value, std::index_sequence<0, 1>{});
    }
    template <typename T, std::size_t N> void operator()(const std::array<T, N>& value) const {
        trace_range(value);
    }
    template <typename T, typename A> void operator()(const std::vector<T, A>& value) const {
        trace_range(value);
    }
    template <typename T, typename A> void operator()(const std::deque<T, A>& value) const {
        trace_range(value);
    }
    template <typename T, typename A> void operator()(const std::list<T, A>& value) const {
        trace_range(value);
    }
    template <typename K, typename V, typename C, typename A>
    void operator()(const std::map<K, V, C, A>& value) const {
        trace_range(value);
    }
    template <typename K, typename V, typename H, typename E, typename A>
    void operator()(const std::unordered_map<K, V, H, E, A>& value) const {
        trace_range(value);
    }
    template <typename K, typename C, typename A>
    void operator()(const std::set<K, C, A>& value) const {
        trace_range(value);
    }
    template <typename K, typename H, typename E, typename A>
    void operator()(const std::unordered_set<K, H, E, A>& value) const {
        trace_range(value);
    }
    // Views borrow their elements. Counting them would subtract another owner's
    // references and could collect objects that still have a live root.
    template <typename T, std::size_t N> void operator()(const std::span<T, N>&) const {}
    template <typename T> void operator()(const std::reference_wrapper<T>&) const {}
    template <typename T> void operator()(const std::initializer_list<T>&) const {}
    template <typename C, typename Tr, typename A>
    void operator()(const std::basic_string<C, Tr, A>&) const {}
    template <typename C, typename Tr>
    void operator()(const std::basic_string_view<C, Tr>&) const {}

private:
    template <typename T> static void trace_value(const void* value, const TraceVisitor& visitor) {
        visitor(*static_cast<const T*>(value));
    }
    template <typename T> void trace_range(const T& values) const {
        if constexpr (!std::is_scalar_v<std::remove_cvref_t<decltype(*std::begin(values))>>) {
            for (const auto& value : values)
                (*this)(value);
        }
    }
    template <std::size_t I, typename T> void trace_tuple_field(const T& value) const {
        if constexpr (!std::is_reference_v<std::tuple_element_t<I, T>>)
            (*this)(std::get<I>(value));
    }
    template <typename T, std::size_t... I>
    void trace_tuple(const T& value, std::index_sequence<I...>) const {
        (trace_tuple_field<I>(value), ...);
    }
    const gc::SharedNodes& shared_;
    Edge edge_;
    void* state_;
    const Discovery* discovery_;
    const gc::PayloadMap* payloads_;
};

namespace gc {
/**
 * Whether tracing a value can report an edge: a shared owner, or a payload
 * that describes its edges. Mirrors `TraceVisitor`'s dispatch; a container
 * type specializes it by its elements.
 */
template <typename T>
concept DescribesEdges = requires(const T& value, const TraceVisitor& visitor) {
    value.gc_trace(visitor);
} || requires(const T& value, const TraceVisitor& visitor) { gc_trace_edges(value, visitor); };
template <typename T>
concept Complete = requires { sizeof(T); };
template <typename T> struct Traceable : std::bool_constant<DescribesEdges<T>> {
    // A forward-declared record would answer false and stay cached; refuse it.
    static_assert(Complete<T>, "Traceability is decided on complete types only.");
};
/** Tuple lanes that are references borrow their value and are never traced. */
template <typename T>
struct TraceableField
    : std::bool_constant<!std::is_reference_v<T> && Traceable<std::remove_cv_t<T>>::value> {};
template <typename T> struct Traceable<std::shared_ptr<T>> : std::true_type {};
template <typename T> struct Traceable<std::optional<T>> : Traceable<T> {};
template <typename... Ts>
struct Traceable<std::variant<Ts...>> : std::disjunction<Traceable<Ts>...> {};
template <typename... Ts>
struct Traceable<std::tuple<Ts...>> : std::disjunction<TraceableField<Ts>...> {};
template <typename A, typename B>
struct Traceable<std::pair<A, B>> : std::disjunction<TraceableField<A>, TraceableField<B>> {};
template <typename T, std::size_t N> struct Traceable<std::array<T, N>> : Traceable<T> {};
template <typename T, typename A> struct Traceable<std::vector<T, A>> : Traceable<T> {};
template <typename T, typename A> struct Traceable<std::deque<T, A>> : Traceable<T> {};
template <typename T, typename A> struct Traceable<std::list<T, A>> : Traceable<T> {};
template <typename K, typename V, typename C, typename A>
struct Traceable<std::map<K, V, C, A>> : std::disjunction<Traceable<K>, Traceable<V>> {};
template <typename K, typename V, typename H, typename E, typename A>
struct Traceable<std::unordered_map<K, V, H, E, A>> : std::disjunction<Traceable<K>, Traceable<V>> {
};
template <typename K, typename C, typename A> struct Traceable<std::set<K, C, A>> : Traceable<K> {};
template <typename K, typename H, typename E, typename A>
struct Traceable<std::unordered_set<K, H, E, A>> : Traceable<K> {};
} // namespace gc

template <typename T>
inline constexpr bool gc_traceable = gc::Traceable<std::remove_cv_t<T>>::value;

namespace gc {
template <typename T> struct SharedBlock final : Node {
    template <typename... Args>
    explicit SharedBlock(Args&&... args) : value(std::forward<Args>(args)...) {
        payload_alive = true;
    }
    ~SharedBlock() override {
        detach();
        clear();
    }
    union {
        T value;
    };
    std::weak_ptr<const void> identity;
    std::shared_ptr<const void> retained;
    void trace(const TraceVisitor& visitor) const override {
        if (payload_alive)
            visitor(value);
    }
    void clear() noexcept override {
        if (std::exchange(payload_alive, false))
            std::destroy_at(std::addressof(value));
    }
    std::size_t owners() const noexcept override {
        return static_cast<std::size_t>(identity.use_count());
    }
    void pin() noexcept override { retained = identity.lock(); }
    void unpin() noexcept override { auto release = std::move(retained); }
    std::weak_ptr<const void> shared_owner() const noexcept override { return identity; }
    const std::weak_ptr<const void>* shared_owner_ptr() const noexcept override {
        return &identity;
    }
    const void* payload_address() const noexcept override { return std::addressof(value); }
};
} // namespace gc

/**
 * A heap block one thread owns until it exits. Thread storage is copied whole
 * for every thread at its start, so a table most threads never touch lives in
 * a block instead, behind a pointer in thread storage: created at its first
 * use on the thread and retired with it, newest first.
 */
struct ThreadBlock {
    /** Clears the thread's pointer to the block, then frees it. */
    using Retire = void (*)(ThreadBlock*) noexcept;
    ThreadBlock* next = nullptr;
    Retire retire = nullptr;
};

namespace detail {

/** Set once the thread retired its blocks: a block made later finds no owner. */
inline thread_local bool thread_blocks_retired = false;

struct ThreadBlocks {
    ThreadBlock* newest = nullptr;
    ~ThreadBlocks() {
        thread_blocks_retired = true;
        while (newest != nullptr) {
            ThreadBlock* block = std::exchange(newest, newest->next);
            block->retire(block);
        }
    }
};

} // namespace detail

/**
 * Hands a new block to the thread, which retires it at its exit; false, the
 * block staying the caller's, once the thread retired its blocks.
 */
[[nodiscard]] inline bool adopt_thread_block(ThreadBlock& block,
                                             ThreadBlock::Retire retire) noexcept {
    if (detail::thread_blocks_retired)
        return false;
    static thread_local detail::ThreadBlocks blocks;
    block.retire = retire;
    block.next = std::exchange(blocks.newest, &block);
    return true;
}

namespace detail {

/**
 * What allocation accounting subtracts from the heap's outstanding allocations,
 * so memory kept for reuse is not counted and a node counts as one allocation
 * wherever its block comes from: the thread's recycled lists (each list's own
 * block and every kept item, with its retained buffer if any) and its node
 * chunks (each chunk and the thread's hold on them, less one per block carved
 * and not yet freed, so the count wraps below zero). A thread counts what it
 * does: blocks freed on another thread leave both threads' counts off by them.
 */
inline thread_local std::size_t recycled_allocations_held = 0;

/** RAII guard that retains a `gc::CountedNode` for the duration of a call. */
struct CountedNodeGuard {
    gc::CountedNode* node = nullptr;
    explicit CountedNodeGuard(gc::CountedNode* target) noexcept : node(target) {
        if (node)
            node->retain();
    }
    CountedNodeGuard(const CountedNodeGuard&) = delete;
    CountedNodeGuard& operator=(const CountedNodeGuard&) = delete;
    ~CountedNodeGuard() noexcept {
        if (node)
            node->release();
    }
};

/**
 * One thread's free list of `Item`s of one kind, keeping at most `Kept`, so
 * the cells, records and containers a frame creates and drops reuse their
 * memory instead of reaching the heap each time. `Free` releases an item the
 * list does not keep. An item released on another thread joins that
 * thread's list. Inline fixed storage keeps a list one allocation, which the
 * thread's first release of an item makes (`recycled_list`).
 */
template <typename Item, std::size_t Kept, typename Free> struct RecycledList {
    RecycledList() noexcept = default;
    RecycledList(const RecycledList&) = delete;
    RecycledList& operator=(const RecycledList&) = delete;
    ~RecycledList() {
        for (std::size_t i = 0; i < count; ++i)
            Free{}(items[i]);
        recycled_allocations_held -= held_allocations;
    }
    /** A kept item, or null. */
    [[nodiscard]] Item* take() noexcept {
        if (count == 0)
            return nullptr;
        --count;
        const std::size_t allocs = item_allocs[count];
        held_allocations -= allocs;
        recycled_allocations_held -= allocs;
        return items[count];
    }
    /** Keeps `item` when there is room; the caller frees it otherwise. */
    [[nodiscard]] bool keep(Item* item, std::uint8_t allocs = 1) noexcept {
        if (count >= Kept)
            return false;
        items[count] = item;
        item_allocs[count] = allocs;
        ++count;
        held_allocations += allocs;
        recycled_allocations_held += allocs;
        return true;
    }
    std::array<Item*, Kept> items{};
    std::array<std::uint8_t, Kept> item_allocs{};
    std::size_t count = 0;
    std::size_t held_allocations = 0;
};

// The thread's list, reached through a trivially destructible pointer so a
// release during thread teardown, after the list itself is gone, still
// finds out that it is gone and frees its item directly.
template <typename List> inline thread_local List* thread_list = nullptr;
template <typename List> inline thread_local bool thread_list_retired = false;

template <typename List> struct ThreadListOwner final : ThreadBlock {
    List list;
};

/**
 * Creates the thread's recycled list, out of line, as a block of the thread
 * (`ThreadBlock`): one list per item type would otherwise fill thread storage.
 * Null where no memory is left, or once the thread retired its blocks.
 */
template <typename List> [[nodiscard]] BBLITE_NOINLINE List* init_recycled_list() noexcept {
    auto* owner = new (std::nothrow) ThreadListOwner<List>;
    if (owner == nullptr)
        return nullptr;
    // The pointer clears before the list frees its items: an item whose
    // release reaches this list again is freed directly.
    const auto retire = [](ThreadBlock* block) noexcept {
        thread_list<List> = nullptr;
        thread_list_retired<List> = true;
        --recycled_allocations_held;
        delete static_cast<ThreadListOwner<List>*>(block);
    };
    if (!adopt_thread_block(*owner, retire)) {
        delete owner;
        thread_list_retired<List> = true;
        return nullptr;
    }
    ++recycled_allocations_held;
    thread_list<List> = &owner->list;
    return thread_list<List>;
}

/**
 * The thread's list for an item to release, created by the first release;
 * null once the thread is tearing down.
 */
template <typename List> [[nodiscard]] List* recycled_list() noexcept {
    if (thread_list<List> != nullptr) [[likely]]
        return thread_list<List>;
    if (thread_list_retired<List>) [[unlikely]]
        return nullptr;
    return init_recycled_list<List>();
}

/**
 * An item the thread's list keeps, or null. A list no release created keeps
 * none, and a take creates none: an allocation reaches the heap for its item
 * alone.
 */
template <typename List> [[nodiscard]] auto* take_recycled() noexcept {
    List* list = thread_list<List>;
    return list != nullptr ? list->take() : nullptr;
}

template <typename T> struct FreeBlock {
    void operator()(T* block) const noexcept { std::allocator<T>{}.deallocate(block, 1); }
};

/**
 * The shared blocks of one payload type (the control block with its payload,
 * or a control block alone). The rebound block type owns its allocation contract.
 */
template <typename T, typename Tag> struct RecycledBlocks : RecycledList<T, 128, FreeBlock<T>> {};

/**
 * A chunk of the heap a thread carves its fresh `gc::Node` blocks from, where
 * its recycled lists are empty (a program's start): one heap allocation for
 * hundreds of nodes. Each block is preceded by its chunk's address, so any
 * thread frees it to its chunk, never to the heap; the chunk returns to the
 * heap once all its blocks are freed and its thread carves from it no more.
 */
struct NodeChunk {
    /** What `blocks` counts while the chunk's thread carves from it. */
    static constexpr std::uint32_t carving = std::uint32_t{1} << 30;
    /**
     * The blocks carved and not yet freed, plus `carving` while the chunk's
     * thread carves from it: that thread counts what it carves by itself
     * (`NodeCarver::carved`) and settles the two when it leaves the chunk,
     * so a carve writes nothing shared. The chunk is freed at zero.
     */
    std::atomic<std::uint32_t> blocks{carving};
};

inline constexpr std::size_t node_chunk_bytes = std::size_t{64} * 1024;
/** A larger block is the heap's: its chunk would end with too much unused. */
inline constexpr std::size_t node_chunk_block_bytes = 2048;
/**
 * The fresh nodes a thread takes from the heap before its first chunk: a
 * thread that makes a few nodes never holds a chunk.
 */
inline constexpr std::uint32_t node_chunk_warmup = 256;

/** A thread's carving, the only part of it in thread storage. */
struct NodeCarver {
    NodeChunk* chunk = nullptr;
    /** Bytes of `chunk` carved, its header included. */
    std::uint32_t used = 0;
    /** Blocks carved from `chunk`. */
    std::uint32_t carved = 0;
    /** Fresh nodes taken from the heap, up to `node_chunk_warmup`. */
    std::uint32_t fresh = 0;
    /** The thread leaves its chunk at its exit (a `ThreadBlock`). */
    bool adopted = false;
    /** The thread retired its blocks: its fresh nodes are the heap's. */
    bool retired = false;
};
inline thread_local NodeCarver node_carver;

/** Takes `count` off a chunk's blocks, freeing the chunk with the last. */
inline void release_node_chunk(NodeChunk* chunk, std::uint32_t count) noexcept {
    if (chunk->blocks.fetch_sub(count, std::memory_order_acq_rel) != count)
        return;
    std::destroy_at(chunk);
    ::operator delete(chunk);
    --recycled_allocations_held;
}

/** The chunk a node block was carved from, kept before it; null for a block of the heap. */
[[nodiscard]] inline NodeChunk* node_block_chunk(const void* block) noexcept {
    NodeChunk* chunk;
    std::memcpy(&chunk, static_cast<const std::byte*>(block) - sizeof chunk, sizeof chunk);
    return chunk;
}

inline void set_node_block_chunk(void* block, NodeChunk* chunk) noexcept {
    std::memcpy(static_cast<std::byte*>(block) - sizeof chunk, &chunk, sizeof chunk);
}

/** A node block of the heap: `align` bytes before it keep it aligned and hold no chunk. */
[[nodiscard]] inline void* allocate_heap_node(std::size_t bytes, std::size_t align) {
    auto* storage = static_cast<std::byte*>(::operator new(align + bytes));
    set_node_block_chunk(storage + align, nullptr);
    return storage + align;
}

/** A block carved from the thread's chunk; null where it has none, or no room in it. */
[[nodiscard]] inline void* carve_node(NodeCarver& carver, std::size_t bytes,
                                      std::size_t align) noexcept {
    if (carver.chunk == nullptr)
        return nullptr;
    const std::size_t at = (carver.used + sizeof(NodeChunk*) + align - 1) & ~(align - 1);
    if (at + bytes > node_chunk_bytes)
        return nullptr;
    void* block = reinterpret_cast<std::byte*>(carver.chunk) + at;
    set_node_block_chunk(block, carver.chunk);
    carver.used = static_cast<std::uint32_t>(at + bytes);
    ++carver.carved;
    --recycled_allocations_held;
    return block;
}

/**
 * A node block where the thread's chunk has no room: from its next chunk,
 * the full one left to the blocks carved from it. A thread still in its
 * warm-up, or one that retired its blocks, takes the block from the heap.
 */
[[nodiscard]] BBLITE_NOINLINE inline void* allocate_node_slow(std::size_t bytes,
                                                              std::size_t align) {
    NodeCarver& carver = node_carver;
    if (!carver.adopted) {
        if (carver.retired)
            return allocate_heap_node(bytes, align);
        if (carver.fresh < node_chunk_warmup) {
            ++carver.fresh;
            return allocate_heap_node(bytes, align);
        }
        auto* owner = new (std::nothrow) ThreadBlock;
        if (owner == nullptr)
            return allocate_heap_node(bytes, align);
        // The thread's exit: its chunk stays for the blocks carved from it,
        // and a node made later is the heap's.
        const auto retire = [](ThreadBlock* block) noexcept {
            NodeCarver& exiting = node_carver;
            if (exiting.chunk != nullptr)
                release_node_chunk(exiting.chunk, NodeChunk::carving - exiting.carved);
            exiting.chunk = nullptr;
            exiting.adopted = false;
            exiting.retired = true;
            --recycled_allocations_held;
            delete block;
        };
        if (!adopt_thread_block(*owner, retire)) {
            delete owner;
            carver.retired = true;
            return allocate_heap_node(bytes, align);
        }
        ++recycled_allocations_held;
        carver.adopted = true;
    }
    // The carving is unchanged where no memory is left for the chunk.
    auto* chunk = ::new (::operator new(node_chunk_bytes)) NodeChunk;
    ++recycled_allocations_held;
    if (carver.chunk != nullptr)
        release_node_chunk(carver.chunk, NodeChunk::carving - carver.carved);
    carver.chunk = chunk;
    carver.used = sizeof(NodeChunk);
    carver.carved = 0;
    return carve_node(carver, bytes, align);
}

/** Frees a node block: to its chunk, or to the heap it came from. */
inline void free_node_storage(void* block, std::size_t align) noexcept {
    if (NodeChunk* chunk = node_block_chunk(block)) {
        ++recycled_allocations_held;
        release_node_chunk(chunk, 1);
        return;
    }
    ::operator delete(static_cast<std::byte*>(block) - align);
}

/**
 * Whether a node block's storage holds its chunk before it. A block aligned
 * past what the heap gives by default is the aligned heap's alone.
 */
template <typename Block>
inline constexpr bool node_block_chunked = alignof(Block) <= __STDCPP_DEFAULT_NEW_ALIGNMENT__;
/** The alignment of a block and of the chunk address before it. */
template <typename Block>
inline constexpr std::size_t node_block_align = std::max(alignof(Block), alignof(NodeChunk*));

/** Storage for a fresh node block. */
template <typename Block> [[nodiscard]] Block* allocate_node() {
    if constexpr (!node_block_chunked<Block>) {
        return std::allocator<Block>{}.allocate(1);
    } else if constexpr (sizeof(Block) > node_chunk_block_bytes) {
        return static_cast<Block*>(allocate_heap_node(sizeof(Block), node_block_align<Block>));
    } else {
        NodeCarver& carver = node_carver;
        if (void* block = carve_node(carver, sizeof(Block), node_block_align<Block>)) [[likely]]
            return static_cast<Block*>(block);
        return static_cast<Block*>(allocate_node_slow(sizeof(Block), node_block_align<Block>));
    }
}

/** Frees the storage `allocate_node` gave, on any thread. */
template <typename Block> void free_node(Block* block) noexcept {
    if constexpr (!node_block_chunked<Block>)
        std::allocator<Block>{}.deallocate(block, 1);
    else
        free_node_storage(block, node_block_align<Block>);
}

template <typename Block> struct FreeNode {
    void operator()(Block* block) const noexcept { free_node(block); }
};

/** The destroyed `gc::Node` blocks of one type a thread keeps, each freed by `free_node`. */
template <typename Block, typename Tag>
struct RecycledNodes : RecycledList<Block, 128, FreeNode<Block>> {};

/** Destroys a recycled `gc::Node` block and returns its raw storage to the thread's pool. */
template <typename Block, typename Tag = Block>
inline void destroy_recycled_node(Block* block) noexcept {
    block->~Block();
    auto* list = recycled_list<RecycledNodes<Block, Tag>>();
    if (list != nullptr && list->keep(block))
        return;
    free_node(block);
}

/** Allocates, constructs, and (when traceable) GC-attaches a recycled `gc::Node` block. */
template <typename Block, typename Tag, bool Traceable, typename... Args>
[[nodiscard]] BBLITE_NOINLINE inline Block* create_recycled_node(Args&&... args) {
    Block* raw = take_recycled<RecycledNodes<Block, Tag>>();
    if (raw == nullptr)
        raw = allocate_node<Block>();
    Block* built = nullptr;
    try {
        built = ::new (static_cast<void*>(raw)) Block(std::forward<Args>(args)...);
    } catch (...) {
        // An allocation creates no list, also where its construction fails.
        auto* list = thread_list<RecycledNodes<Block, Tag>>;
        if (list == nullptr || !list->keep(raw))
            free_node(raw);
        throw;
    }
    if constexpr (Traceable) {
        try {
            built->attach();
        } catch (...) {
            built->destroy_self();
            throw;
        }
    }
    return built;
}

/** Shared-block memory drawn from and returned to the thread's list for `Tag`. */
template <typename T, typename Tag> struct RecycledBlockAllocator {
    using value_type = T;
    RecycledBlockAllocator() = default;
    // Implicit, as a standard allocator's rebinding conversion is.
    template <typename U> RecycledBlockAllocator(const RecycledBlockAllocator<U, Tag>&) noexcept {}
    template <typename U> struct rebind {
        using other = RecycledBlockAllocator<U, Tag>;
    };
    [[nodiscard]] T* allocate(std::size_t count) {
        if (count == 1) {
            if (T* block = take_recycled<RecycledBlocks<T, Tag>>())
                return block;
        }
        return std::allocator<T>{}.allocate(count);
    }
    void deallocate(T* block, std::size_t count) noexcept {
        if (count == 1) {
            auto* list = recycled_list<RecycledBlocks<T, Tag>>();
            if (list != nullptr && list->keep(block))
                return;
        }
        std::allocator<T>{}.deallocate(block, count);
    }
    template <typename U>
    [[nodiscard]] friend bool operator==(const RecycledBlockAllocator&,
                                         const RecycledBlockAllocator<U, Tag>&) noexcept {
        return true;
    }
};

} // namespace detail

/**
 * Shared storage with ordinary shared_ptr alias/weak semantics. A payload
 * that can own a traced edge joins cycle collection with its visitor; any
 * other payload cannot close a cycle, and reference counting releases it,
 * into the thread's recycled blocks.
 */
template <typename T, typename... Args>
[[nodiscard]] std::shared_ptr<T> make_gc_shared(Args&&... args) {
    if constexpr (!gc_traceable<T>) {
        return std::allocate_shared<T>(detail::RecycledBlockAllocator<T, T>{},
                                       std::forward<Args>(args)...);
    } else {
        auto block = std::make_shared<gc::SharedBlock<T>>(std::forward<Args>(args)...);
        block->identity = block;
        block->attach();
        auto* value = std::addressof(block->value);
        if constexpr (requires { value->gc_bind_node(block.get()); })
            value->gc_bind_node(block.get());
        return {std::move(block), value};
    }
}

/**
 * Container storage joins cycle collection only when its elements can own a
 * traced edge. Storage that cannot is acyclic: reference counting releases
 * it, and it costs the registry nothing.
 */
template <bool Traced, typename T, typename... Args>
[[nodiscard]] std::shared_ptr<T> make_gc_shared_if(Args&&... args) {
    if constexpr (Traced)
        return make_gc_shared<T>(std::forward<Args>(args)...);
    else
        return std::allocate_shared<T>(detail::RecycledBlockAllocator<T, T>{},
                                       std::forward<Args>(args)...);
}

template <typename T> [[nodiscard]] auto make_gc_cell(T&& value) {
    return make_gc_shared<std::decay_t<T>>(std::forward<T>(value));
}

/** Collect unreachable cycles at a control-thread boundary. Acyclic values
 * still die immediately through their existing reference-count operations. */
BBLITE_GC_INLINE std::size_t collect_cycles();

BBLITE_GC_INLINE std::size_t managed_node_count() noexcept;

/**
 * Periodically collects unreachable cycles at a frame boundary using a heap-scaled
 * growth threshold and bounded cadence.
 */
BBLITE_GC_INLINE void collect_at_frame_boundary();

/** Declare before generated locals so collection follows their normal teardown.
 * Exhausted memory leaves acyclic owners to process teardown; a refused
 * collection is a tracer defect, reported before the process fails. */
struct CollectOnExit {
    ~CollectOnExit() noexcept {
        try {
            collect_cycles();
        } catch (const std::bad_alloc&) {
            return;
        } catch (const std::exception& error) {
            terminate_after("cycle collection at exit", error.what());
        }
    }
};

} // namespace bbl::js

#include <bblite/js_gc_ephemerons.hpp>
