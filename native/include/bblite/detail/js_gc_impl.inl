#pragma once

#include <bblite/js_gc.hpp>

namespace bbl::js {

BBLITE_GC_INLINE gc::Registry::~Registry() noexcept {
    // Pin the complete registry before clearing cycles; payload destruction
    // can publish more nodes, which join the same teardown.
    collecting = true;
    std::size_t pinned = 0;
    std::size_t cleared = 0;
    for (;;) {
        while (pinned < nodes.size()) {
            nodes[pinned]->pin();
            ++pinned;
        }
        while (cleared < pinned) {
            nodes[cleared]->clear();
            ++cleared;
        }
        if (pinned == nodes.size())
            break;
    }
    // Longer-lived invalid roots must not touch a destroyed thread registry.
    while (!nodes.empty()) {
        auto* node = nodes.back();
        node->detach();
        node->unpin();
    }
}

namespace gc {

BBLITE_GC_INLINE Node* find_shared_node(const SharedNodes& shared,
                                        const std::weak_ptr<const void>& owner) {
    const std::owner_less<> less;
    const auto found = std::lower_bound(
        shared.begin(), shared.end(), owner,
        [less](const auto& entry, const auto& key) { return less(entry.first, key); });
    // lower_bound already establishes !less(found->first, owner).
    return found != shared.end() && !less(owner, found->first) ? found->second : nullptr;
}

BBLITE_GC_INLINE Node* PayloadMap::find_by_owner(const std::weak_ptr<const void>& owner) const {
    if (!fallback_built) {
        fallback_built = true;
        if (source_nodes) {
            fallback_shared.reserve(source_nodes->size());
            for (auto* node : *source_nodes) {
                auto id = node->shared_owner();
                if (!id.expired())
                    fallback_shared.emplace_back(std::move(id), node);
            }
            std::sort(fallback_shared.begin(), fallback_shared.end(),
                      [](const auto& left, const auto& right) {
                          return std::owner_less<>{}(left.first, right.first);
                      });
        }
    }
    return fallback_shared.empty() ? nullptr : find_shared_node(fallback_shared, owner);
}

/** The strong-reference pass of `collect_cycles`, with no weak map to trace. */
BBLITE_GC_INLINE std::size_t collect_strong_cycles() {
    const auto nodes = registry.nodes;
    SharedNodes shared;
    PayloadMap payloads;
    payloads.reset(nodes);
    for (auto* node : nodes) {
        if (const void* addr = node->payload_address())
            payloads.insert(addr, node);
    }
    // Finish allocating before pinning nodes or invoking any payload visitor.
    std::vector<Node*> pending;
    pending.reserve(nodes.size());
    registry.collecting = true;
    struct Collection {
        const std::vector<Node*>& nodes;
        ~Collection() {
            for (auto* node : nodes)
                node->unpin();
            registry.collecting = false;
        }
    } collection{nodes};
    for (auto* node : nodes) {
        node->pin();
        node->incoming = 0;
        node->reachable = false;
    }
    const TraceVisitor count(
        shared, [](Node* node, void*) { ++node->incoming; }, nullptr, nullptr, &payloads);
    for (const auto* node : nodes)
        node->trace(count);
    const TraceVisitor mark(
        shared,
        [](Node* node, void* state) {
            if (node->reachable)
                return;
            node->reachable = true;
            static_cast<std::vector<Node*>*>(state)->push_back(node);
        },
        &pending, nullptr, &payloads);
    for (auto* node : nodes) {
        // Every counted edge is one owner, and the pin taken above is
        // another, so a node reporting fewer owners than edges has a tracer
        // that enumerated one edge twice. Clearing it would free a live
        // value, so the collector refuses instead.
        if (node->owners() < static_cast<std::size_t>(node->incoming) + 1) {
            throw std::logic_error("A gc_trace over-reports the edges into a managed node: " +
                                   std::to_string(node->incoming) + " incoming edge(s) against " +
                                   std::to_string(node->owners()) + " owner(s).");
        }
        if (node->owners() > static_cast<std::size_t>(node->incoming) + 1)
            mark.edge(node);
    }
    while (!pending.empty()) {
        auto* node = pending.back();
        pending.pop_back();
        node->trace(mark);
    }
    std::size_t collected = 0;
    for (auto* node : nodes) {
        if (node->reachable)
            continue;
        node->clear();
        ++collected;
    }
    return collected;
}

/** Acyclic shared storage needs graph identity only while weak entries are collected. */
struct DiscoveredShared final : Node {
    std::weak_ptr<const void> identity;
    std::shared_ptr<const void> retained;
    const void* value = nullptr;
    TraceVisitor::Trace visit = nullptr;
    mutable bool scanned = false;
    void trace(const TraceVisitor& visitor) const override {
        scanned = true;
        if (visit)
            visit(value, visitor);
    }
    // Its weak-map entry releases acyclic storage; its ordinary owner destroys the payload.
    void clear() noexcept override {}
    std::size_t owners() const noexcept override {
        return static_cast<std::size_t>(identity.use_count());
    }
    void pin() noexcept override { retained = identity.lock(); }
    void unpin() noexcept override { auto release = std::move(retained); }
    std::weak_ptr<const void> shared_owner() const noexcept override { return identity; }
    const std::weak_ptr<const void>* shared_owner_ptr() const noexcept override {
        return &identity;
    }
};

/** Control-block-exact ephemeron graph with intrusive node indexing and flat edge pools. */
class EphemeronGraph {
    static constexpr std::uint32_t no_link = ~std::uint32_t{0};
    struct WeakEdges {
        std::weak_ptr<const void> identity;
        Node* key = nullptr;
        std::vector<Node*> values;
        const void* owner = nullptr;
        TraceVisitor::Erase erase = nullptr;
        std::uint32_t next = no_link;
    };
    struct StrongLink {
        Node* target;
        std::uint32_t next;
    };
    SharedNodes shared_;
    PayloadMap payloads_;
    std::map<std::weak_ptr<const void>, std::unique_ptr<DiscoveredShared>, std::owner_less<>>
        extra_;
    std::vector<Node*> nodes_;
    std::vector<std::uint32_t> strong_head_;
    std::vector<std::uint32_t> weak_head_;
    std::vector<StrongLink> strong_pool_;
    std::vector<WeakEdges> weak_pool_;
    std::vector<Node*> scans_;
    std::size_t current_index_ = 0;
    std::vector<Node*>* values_ = nullptr;

    std::size_t add(Node* node) {
        if (node->graph_index != Node::no_graph_index)
            return node->graph_index;
        const std::size_t idx = nodes_.size();
        if (idx >= Node::no_graph_index)
            throw std::bad_alloc();
        // Reserve all parallel arrays before mutating node state so std::bad_alloc
        // never leaves a stale graph_index or unpaired pin on an untracked node.
        const auto grow = [](auto& vec, std::size_t need) {
            if (need > vec.capacity())
                vec.reserve(std::max<std::size_t>(16, std::max(need, vec.capacity() * 2)));
        };
        grow(nodes_, idx + 1);
        grow(strong_head_, idx + 1);
        grow(weak_head_, idx + 1);
        grow(scans_, scans_.size() + 1);
        nodes_.push_back(node);
        strong_head_.push_back(no_link);
        weak_head_.push_back(no_link);
        scans_.push_back(node);
        node->graph_index = static_cast<std::uint32_t>(idx);
        node->pin();
        node->incoming = 0;
        node->reachable = false;
        return idx;
    }
    void edge(Node* node) {
        add(node);
        ++node->incoming;
        if (values_) {
            values_->push_back(node);
        } else {
            const auto link = static_cast<std::uint32_t>(strong_pool_.size());
            strong_pool_.push_back(StrongLink{node, strong_head_[current_index_]});
            strong_head_[current_index_] = link;
        }
    }
    Node* shared(const std::weak_ptr<const void>& identity, const void* value,
                 TraceVisitor::Trace visit) {
        auto found = extra_.find(identity);
        if (found == extra_.end()) {
            auto node = std::make_unique<DiscoveredShared>();
            node->identity = identity;
            found = extra_.emplace(identity, std::move(node)).first;
        }
        auto& node = *found->second;
        if (!node.visit && visit) {
            if (node.scanned)
                scans_.push_back(&node);
            node.value = value;
            node.visit = visit;
        }
        return &node;
    }
    TraceVisitor visitor() {
        static constexpr TraceVisitor::Discovery discovery{
            [](const std::weak_ptr<const void>& identity, const void* value,
               TraceVisitor::Trace visit, void* graph) -> Node* {
                return static_cast<EphemeronGraph*>(graph)->shared(identity, value, visit);
            },
            [](const std::weak_ptr<const void>& identity, const void* value,
               TraceVisitor::Trace visit, const void* owner, TraceVisitor::Erase erase,
               void* graph) {
                auto& self = *static_cast<EphemeronGraph*>(graph);
                WeakEdges entry{identity, nullptr, {}, owner, erase, no_link};
                struct RestoreValues {
                    std::vector<Node*>*& target;
                    std::vector<Node*>* previous;
                    ~RestoreValues() { target = previous; }
                } restore{self.values_, std::exchange(self.values_, &entry.values)};
                visit(value, self.visitor());
                const auto link = static_cast<std::uint32_t>(self.weak_pool_.size());
                entry.next = self.weak_head_[self.current_index_];
                self.weak_pool_.push_back(std::move(entry));
                self.weak_head_[self.current_index_] = link;
            }};
        return {shared_,
                [](Node* node, void* graph) { static_cast<EphemeronGraph*>(graph)->edge(node); },
                this, &discovery, &payloads_};
    }

public:
    ~EphemeronGraph() {
        for (auto* node : nodes_)
            node->graph_index = Node::no_graph_index;
        for (auto* node : nodes_)
            node->unpin();
    }
    void discover(const std::vector<Node*>& roots) {
        payloads_.reset(roots);
        nodes_.reserve(roots.size() * 2);
        strong_head_.reserve(roots.size() * 2);
        weak_head_.reserve(roots.size() * 2);
        strong_pool_.reserve(roots.size() * 4);
        scans_.reserve(roots.size() * 2);
        for (auto* node : roots) {
            if (const void* addr = node->payload_address())
                payloads_.insert(addr, node);
        }
        for (auto* node : roots)
            add(node);
        const auto trace = visitor();
        for (std::size_t index = 0; index < scans_.size(); ++index) {
            Node* scan = scans_[index];
            current_index_ = scan->graph_index;
            scan->trace(trace);
        }
        if (!weak_pool_.empty()) {
            bool need_fallback_keys = false;
            for (auto& entry : weak_pool_) {
                if (auto locked = entry.identity.lock()) {
                    if (auto* candidate = payloads_.find(locked.get());
                        candidate && same_shared_owner(entry.identity, candidate)) {
                        entry.key = candidate;
                    } else {
                        need_fallback_keys = true;
                    }
                }
            }
            if (need_fallback_keys) {
                SharedNodes keys;
                keys.reserve(nodes_.size());
                for (auto* node : nodes_) {
                    auto identity = node->weak_owner();
                    if (!identity.expired())
                        keys.emplace_back(std::move(identity), node);
                }
                std::sort(keys.begin(), keys.end(), [](const auto& a, const auto& b) {
                    return std::owner_less<>{}(a.first, b.first);
                });
                for (auto& entry : weak_pool_) {
                    if (!entry.key && !entry.identity.expired())
                        entry.key = find_shared_node(keys, entry.identity);
                }
            }
        }
    }
    std::size_t collect() {
        std::vector<Node*> pending;
        pending.reserve(nodes_.size());
        const auto mark = [&](Node* node) {
            if (!node->reachable) {
                node->reachable = true;
                pending.push_back(node);
            }
        };
        for (auto* node : nodes_) {
            if (node->owners() < static_cast<std::size_t>(node->incoming) + 1)
                throw std::logic_error("A gc_trace over-reports ownership in a weak collection.");
            if (node->owners() > static_cast<std::size_t>(node->incoming) + 1)
                mark(node);
        }
        const bool has_weak = !weak_pool_.empty();
        std::unordered_map<Node*, std::vector<const WeakEdges*>> waiting;
        const auto mark_values = [&](const WeakEdges& entry) {
            for (auto* node : entry.values)
                mark(node);
        };
        while (!pending.empty()) {
            auto* node = pending.back();
            pending.pop_back();
            const std::size_t idx = node->graph_index;
            for (std::uint32_t link = strong_head_[idx]; link != no_link;
                 link = strong_pool_[link].next) {
                mark(strong_pool_[link].target);
            }
            if (has_weak) {
                for (std::uint32_t link = weak_head_[idx]; link != no_link;
                     link = weak_pool_[link].next) {
                    const auto& entry = weak_pool_[link];
                    if (entry.identity.expired())
                        continue;
                    if (!entry.key || entry.key->reachable)
                        mark_values(entry);
                    else
                        waiting[entry.key].push_back(&entry);
                }
                if (!waiting.empty()) {
                    if (const auto found = waiting.find(node); found != waiting.end()) {
                        for (const auto* entry : found->second)
                            mark_values(*entry);
                        waiting.erase(found);
                    }
                }
            }
        }
        for (const auto& entry : weak_pool_) {
            if (entry.identity.expired() || (entry.key && !entry.key->reachable))
                entry.erase(entry.owner, entry.identity);
        }
        std::size_t collected = 0;
        for (auto* node : nodes_) {
            if (!node->reachable) {
                if (node->payload_alive)
                    ++collected;
                node->clear();
            }
        }
        return collected;
    }
};

BBLITE_GC_INLINE std::size_t collect_ephemerons() {
    registry.collecting = true;
    struct Reset {
        ~Reset() { registry.collecting = false; }
    } reset;
    EphemeronGraph graph;
    graph.discover(registry.nodes);
    return graph.collect();
}

} // namespace gc

BBLITE_GC_INLINE std::size_t collect_cycles() {
    auto& registry = gc::registry;
    if (registry.collecting || registry.nodes.empty())
        return 0;
    const auto collected =
        registry.weak_maps != 0 ? gc::collect_ephemerons() : gc::collect_strong_cycles();
    // Unreachable nodes left the registry as the collection released its pins.
    registry.nodes_after_collection = registry.nodes.size();
    registry.allocations_after_collection = registry.total_allocations;
    registry.detachments_after_collection = registry.total_detachments;
    registry.frames_since_collection = 0;
    ++registry.collections;
    return collected;
}

BBLITE_GC_INLINE std::size_t managed_node_count() noexcept { return gc::registry.nodes.size(); }

BBLITE_GC_INLINE void collect_at_frame_boundary() {
    auto& registry = gc::registry;
    if (registry.nodes.empty())
        return;
    ++registry.frames_since_collection;
    const std::size_t count = registry.nodes.size();
    if (count <= 2048) {
        if (registry.frames_since_collection >= 60 ||
            (registry.frames_since_collection >= 8 &&
             count >= registry.nodes_after_collection + 1024)) {
            collect_cycles();
        }
        return;
    }
    // Scale the growth threshold and periodic cadence with the live heap so
    // large scenes avoid frequent full-heap cycle scans while still reclaiming
    // leaked cycles within a bounded interval.
    const std::size_t growth_threshold =
        std::max<std::size_t>(4096, registry.nodes_after_collection / 2);
    if (registry.frames_since_collection >= 30 &&
        count >= registry.nodes_after_collection + growth_threshold) {
        collect_cycles();
        return;
    }
    const std::size_t periodic_cadence = std::max<std::size_t>(1800, count / 16);
    if (registry.frames_since_collection >= periodic_cadence &&
        (registry.total_allocations != registry.allocations_after_collection ||
         registry.total_detachments != registry.detachments_after_collection)) {
        collect_cycles();
    }
}

namespace detail {

BBLITE_GC_INLINE void* allocate_heap_bytes(std::size_t bytes, std::size_t align) {
    if (align > __STDCPP_DEFAULT_NEW_ALIGNMENT__)
        return ::operator new(bytes, std::align_val_t{align});
    return ::operator new(bytes);
}

BBLITE_GC_INLINE void free_heap_bytes(void* block, std::size_t align) noexcept {
    if (align > __STDCPP_DEFAULT_NEW_ALIGNMENT__)
        ::operator delete(block, std::align_val_t{align});
    else
        ::operator delete(block);
}

BBLITE_GC_INLINE void* allocate_heap_node(std::size_t bytes, std::size_t align) {
    auto* storage = static_cast<std::byte*>(::operator new(align + bytes));
    set_node_block_chunk(storage + align, nullptr);
    return storage + align;
}

BBLITE_GC_INLINE void free_heap_node(void* block, std::size_t align) noexcept {
    ::operator delete(static_cast<std::byte*>(block) - align);
}

BBLITE_GC_INLINE void* allocate_node_slow(std::size_t bytes, std::size_t align) {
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

} // namespace detail

} // namespace bbl::js
