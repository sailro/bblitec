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

/** The strong-reference pass of `collect_cycles`, with no weak map to trace. */
BBLITE_GC_INLINE std::size_t collect_strong_cycles() {
    const auto nodes = registry.nodes;
    SharedNodes shared;
    shared.reserve(nodes.size());
    for (auto* node : nodes) {
        auto identity = node->shared_owner();
        if (!identity.expired())
            shared.emplace_back(std::move(identity), node);
    }
    std::sort(shared.begin(), shared.end(), [](const auto& left, const auto& right) {
        return std::owner_less<>{}(left.first, right.first);
    });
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
    const TraceVisitor count(shared, [](Node* node, void*) { ++node->incoming; });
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
        &pending);
    for (auto* node : nodes) {
        // Every counted edge is one owner, and the pin taken above is
        // another, so a node reporting fewer owners than edges has a tracer
        // that enumerated one edge twice. Clearing it would free a live
        // value, so the collector refuses instead.
        if (node->owners() < node->incoming + 1) {
            throw std::logic_error("A gc_trace over-reports the edges into a managed node: " +
                                   std::to_string(node->incoming) + " incoming edge(s) against " +
                                   std::to_string(node->owners()) + " owner(s).");
        }
        if (node->owners() > node->incoming + 1)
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
};

/** Control-block-exact ephemeron graph with dense node indexing. */
class EphemeronGraph {
    struct WeakEdges {
        std::weak_ptr<const void> identity;
        Node* key = nullptr;
        std::vector<Node*> values;
        const void* owner = nullptr;
        TraceVisitor::Erase erase = nullptr;
    };
    struct Edges {
        std::vector<Node*> strong;
        std::vector<WeakEdges> weak;
    };
    SharedNodes shared_;
    std::map<std::weak_ptr<const void>, std::unique_ptr<DiscoveredShared>, std::owner_less<>>
        extra_;
    std::unordered_map<Node*, std::size_t> index_of_;
    std::vector<Edges> edges_;
    std::vector<Node*> nodes_;
    std::vector<Node*> scans_;
    std::size_t current_index_ = 0;
    std::vector<Node*>* values_ = nullptr;

    std::size_t add(Node* node) {
        const auto [it, inserted] = index_of_.try_emplace(node, nodes_.size());
        if (!inserted)
            return it->second;
        edges_.emplace_back();
        nodes_.push_back(node);
        node->pin();
        node->incoming = 0;
        node->reachable = false;
        scans_.push_back(node);
        return it->second;
    }
    void edge(Node* node) {
        add(node);
        ++node->incoming;
        (values_ ? *values_ : edges_[current_index_].strong).push_back(node);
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
                WeakEdges entry{identity, nullptr, {}, owner, erase};
                struct RestoreValues {
                    std::vector<Node*>*& target;
                    std::vector<Node*>* previous;
                    ~RestoreValues() { target = previous; }
                } restore{self.values_, std::exchange(self.values_, &entry.values)};
                visit(value, self.visitor());
                self.edges_[self.current_index_].weak.push_back(std::move(entry));
            }};
        return {shared_,
                [](Node* node, void* graph) { static_cast<EphemeronGraph*>(graph)->edge(node); },
                this, &discovery};
    }

public:
    ~EphemeronGraph() {
        for (auto* node : nodes_)
            node->unpin();
    }
    void discover(const std::vector<Node*>& roots) {
        shared_.reserve(roots.size());
        nodes_.reserve(roots.size() * 2);
        edges_.reserve(roots.size() * 2);
        scans_.reserve(roots.size() * 2);
        index_of_.reserve(roots.size() * 2 + 1);
        for (auto* node : roots) {
            auto identity = node->shared_owner();
            if (!identity.expired())
                shared_.emplace_back(std::move(identity), node);
        }
        std::sort(shared_.begin(), shared_.end(), [](const auto& a, const auto& b) {
            return std::owner_less<>{}(a.first, b.first);
        });
        for (auto* node : roots)
            add(node);
        const auto trace = visitor();
        for (std::size_t index = 0; index < scans_.size(); ++index) {
            Node* scan = scans_[index];
            current_index_ = index_of_.at(scan);
            scan->trace(trace);
        }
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
        for (auto& edges : edges_) {
            for (auto& entry : edges.weak)
                entry.key = find_shared_node(keys, entry.identity);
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
            if (node->owners() < node->incoming + 1)
                throw std::logic_error("A gc_trace over-reports ownership in a weak collection.");
            if (node->owners() > node->incoming + 1)
                mark(node);
        }
        std::unordered_map<Node*, std::vector<const WeakEdges*>> waiting;
        const auto mark_values = [&](const WeakEdges& entry) {
            for (auto* node : entry.values)
                mark(node);
        };
        while (!pending.empty()) {
            auto* node = pending.back();
            pending.pop_back();
            const auto& node_edges = edges_[index_of_.at(node)];
            for (auto* child : node_edges.strong)
                mark(child);
            for (const auto& entry : node_edges.weak) {
                if (entry.identity.expired())
                    continue;
                if (!entry.key || entry.key->reachable)
                    mark_values(entry);
                else
                    waiting[entry.key].push_back(&entry);
            }
            if (const auto found = waiting.find(node); found != waiting.end()) {
                for (const auto* entry : found->second)
                    mark_values(*entry);
                waiting.erase(found);
            }
        }
        for (auto& edges : edges_) {
            for (const auto& entry : edges.weak) {
                if (entry.identity.expired() || (entry.key && !entry.key->reachable))
                    entry.erase(entry.owner, entry.identity);
            }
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
    if (registry.frames_since_collection >= 600 &&
        (registry.total_allocations != registry.allocations_after_collection ||
         registry.total_detachments != registry.detachments_after_collection)) {
        collect_cycles();
    }
}

} // namespace bbl::js
