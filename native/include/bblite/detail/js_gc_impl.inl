#pragma once

#include <bblite/js_gc.hpp>

#include <bit>
#include <chrono>

namespace bbl::js {

namespace gc {

/** Shared storage outside the registry, a node only of the collection that reached it. */
struct DiscoveredShared final : Node {
    std::weak_ptr<const void> identity;
    std::shared_ptr<const void> retained;
    const void* value = nullptr;
    TraceVisitor::Trace visit = nullptr;
    void trace(const TraceVisitor& visitor) const override {
        // Nothing else holds the storage between two steps of a survey.
        const auto held = visit ? identity.lock() : nullptr;
        if (held)
            visit(value, visitor);
    }
    // Its weak-map entry releases acyclic storage; its ordinary owner destroys the payload.
    void clear() noexcept override {}
    std::size_t owners() const noexcept override {
        return static_cast<std::size_t>(identity.use_count());
    }
    void pin() noexcept override { retained = identity.lock(); }
    void unpin() noexcept override { auto release = std::move(retained); }
    const std::weak_ptr<const void>* shared_owner() const noexcept override { return &identity; }
    const void* identity_address() const noexcept override { return value; }
};

/** Flat open-addressed map from a node's identity address to its place in the graph. */
class AddressIndex {
    struct Slot {
        const void* key = nullptr;
        std::uint32_t place = Node::no_graph_index;
    };
    std::vector<Slot> slots_;
    std::size_t used_ = 0;

    [[nodiscard]] Slot& slot_of(const void* key) noexcept {
        std::uint64_t hash = reinterpret_cast<std::uintptr_t>(key);
        hash ^= hash >> 33;
        hash *= 0xff51afd7ed558ccdULL;
        hash ^= hash >> 33;
        const std::size_t mask = slots_.size() - 1;
        auto at = static_cast<std::size_t>(hash) & mask;
        while (slots_[at].key != nullptr && slots_[at].key != key)
            at = (at + 1) & mask;
        return slots_[at];
    }

public:
    explicit AddressIndex(std::size_t expected) : slots_(std::bit_ceil(expected + 64)) {}
    /** The place recorded for `key`, to read or to write. */
    [[nodiscard]] std::uint32_t& operator[](const void* key) {
        if (used_ * 2 >= slots_.size()) {
            std::vector<Slot> previous(slots_.size() * 2);
            previous.swap(slots_);
            for (const auto& entry : previous)
                if (entry.key != nullptr)
                    slot_of(entry.key) = entry;
        }
        auto& slot = slot_of(key);
        if (slot.key == nullptr) {
            slot.key = key;
            ++used_;
        }
        return slot.place;
    }
    [[nodiscard]] std::uint32_t find(const void* key) const noexcept {
        return const_cast<AddressIndex*>(this)->slot_of(key).place;
    }
};

/**
 * One collection of unreachable cycles, in two parts.
 *
 * The survey walks the registered nodes, counts the edges into each and marks what the nodes
 * with other owners reach. It can stop after any unit of work while the program runs on, so its
 * answer is a guess: it retains nothing, learns of destroyed nodes (`forget`), and an owner the
 * program added or dropped meanwhile leaves a count wrong.
 *
 * `settle` then decides in one go, over the nodes the survey left unmarked. An unreachable node
 * stays unreachable, so all garbage the survey met is among them; and the suspects whose owners
 * are all suspects are garbage whatever the rest of the heap holds, so the rest is not read.
 */
class CycleGraph final : public TraceVisitor::Sink {
    static constexpr std::uint32_t none = Node::no_graph_index;
    enum class Phase : std::uint8_t { enroll, trace, keys, aliases, roots, mark, suspects, done };
    struct Place {
        Node* node = nullptr;              // Null once destroyed.
        std::uint32_t edges = none;        // Its strong edges, in `links_`.
        std::uint32_t weak_entries = none; // The entries it holds, in `weak_`.
        std::uint32_t awaiting = none;     // The entries its marking releases, in `weak_`.
        std::uint32_t alias = none;        // The registered node of the same shared storage.
        bool suspect = false;
    };
    struct Link {
        std::uint32_t target;
        std::uint32_t next;
    };
    struct WeakEntry {
        std::weak_ptr<const void> identity;
        const void* owner;
        TraceVisitor::Erase erase;
        std::uint32_t holder;
        std::uint32_t key;
        std::uint32_t next;
        std::uint32_t values = none; // The edges its value owns, in `links_`.
        std::uint32_t next_awaiting = none;
    };
    std::vector<Place> places_;
    AddressIndex addresses_;
    std::map<std::weak_ptr<const void>, DiscoveredShared, std::owner_less<>> discovered_;
    std::vector<Link> links_;
    std::vector<WeakEntry> weak_;
    std::vector<std::uint32_t> retrace_;
    std::vector<std::uint32_t> pending_;
    std::vector<std::uint32_t> suspects_;
    std::vector<Node*> pinned_;
    Phase phase_ = Phase::enroll;
    std::size_t cursor_;
    std::uint32_t current_ = none;
    std::uint32_t entry_ = none;
    bool settling_ = false;

    /** An address names the first live node that has it: an alias shares one with its target. */
    void name(const void* address, std::uint32_t place) {
        auto& named = addresses_[address];
        if (named == none || !places_[named].node)
            named = place;
    }
    std::uint32_t add(Node* node) {
        if (node->graph_index != none)
            return node->graph_index;
        if (places_.size() >= none)
            throw std::bad_alloc();
        const auto place = static_cast<std::uint32_t>(places_.size());
        if (const void* address = node->identity_address())
            name(address, place);
        places_.push_back(Place{node});
        node->graph_index = place;
        node->incoming = 0;
        node->reachable = false;
        return place;
    }
    [[nodiscard]] std::uint32_t resolved(std::uint32_t place) const {
        return place != none && places_[place].alias != none ? places_[place].alias : place;
    }
    void link(std::uint32_t target, std::uint32_t& head) {
        links_.push_back(Link{target, head});
        head = static_cast<std::uint32_t>(links_.size() - 1);
    }

    void edge(Node* node) override {
        auto target = node->graph_index;
        if (settling_) {
            target = resolved(target);
            // Only the suspects' own edges, and those of an entry with a suspect key, may
            // account for a suspect's owners.
            if (target == none || !places_[target].suspect ||
                (entry_ == none && !places_[current_].suspect))
                return;
            node = places_[target].node;
        } else if (target == none) {
            target = add(node);
        }
        ++node->incoming;
        link(target, entry_ == none ? places_[current_].edges : weak_[entry_].values);
    }
    [[nodiscard]] Node* node_at(const void* address) const override {
        const auto place = addresses_.find(address);
        auto* node = place == none ? nullptr : places_[place].node;
        return node && node->linked ? node : nullptr;
    }
    /** The node of storage outside the registry, made where the survey first meets it. */
    [[nodiscard]] DiscoveredShared* discovered(const std::weak_ptr<const void>& owner,
                                               const void* value) {
        // Most edges name the storage by the address its first one did.
        if (const auto place = addresses_.find(value); place != none) {
            auto* node = places_[place].node;
            if (node && !node->linked && same_shared_owner(owner, node))
                return static_cast<DiscoveredShared*>(node);
        }
        auto found = discovered_.find(owner);
        if (found == discovered_.end()) {
            if (settling_)
                return nullptr;
            found = discovered_.try_emplace(owner).first;
            found->second.identity = owner;
            found->second.value = value;
            add(&found->second);
        }
        return &found->second;
    }
    void shared(const std::weak_ptr<const void>& owner, const void* value,
                TraceVisitor::Trace visit) override {
        auto* node = discovered(owner, value);
        if (!node)
            return;
        // An opaque alias may have reached the storage before one that knows its type.
        if (!settling_ && follows_unregistered && visit && !node->visit) {
            name(value, node->graph_index);
            node->value = value;
            node->visit = visit;
            if (node->graph_index < cursor_)
                retrace_.push_back(node->graph_index);
        }
        edge(node);
    }
    void weak(const std::weak_ptr<const void>& key, const void* value, TraceVisitor::Trace visit,
              const void* owner, TraceVisitor::Erase erase) override {
        std::uint32_t key_place = none;
        if (settling_) {
            key_place = place_of(key);
            if (!places_[current_].suspect && (key_place == none || !places_[key_place].suspect))
                return;
        }
        auto& head = places_[current_].weak_entries;
        weak_.push_back(WeakEntry{key, owner, erase, current_, key_place, head});
        head = static_cast<std::uint32_t>(weak_.size() - 1);
        entry_ = head;
        visit(value, TraceVisitor(*this));
        entry_ = none;
    }

    /** Where the graph holds the object a weak key names, if it does. */
    [[nodiscard]] std::uint32_t place_of(const std::weak_ptr<const void>& key) const {
        const auto locked = key.lock();
        if (!locked)
            return none;
        const auto place = addresses_.find(locked.get());
        if (place != none && places_[place].node) {
            const auto owner = places_[place].node->weak_owner();
            if (!owner.owner_before(key) && !key.owner_before(owner))
                return resolved(place);
        }
        const auto found = discovered_.find(key);
        return found == discovered_.end() ? none : resolved(found->second.graph_index);
    }
    void trace(std::uint32_t place) {
        current_ = place;
        if (const auto* node = places_[place].node)
            node->trace(TraceVisitor(*this));
    }
    void mark(std::uint32_t place) {
        place = resolved(place);
        auto* node = places_[place].node;
        if (!node || node->reachable || (settling_ && !places_[place].suspect))
            return;
        node->reachable = true;
        pending_.push_back(place);
    }
    void mark_all(std::uint32_t link) {
        for (; link != none; link = links_[link].next)
            mark(links_[link].target);
    }
    /** Marks what a marked node owns, and the values of entries whose key and map are both marked.
     */
    void follow(std::uint32_t place) {
        mark_all(places_[place].edges);
        for (auto at = places_[place].weak_entries; at != none; at = weak_[at].next) {
            auto& entry = weak_[at];
            const auto key = resolved(entry.key);
            if (entry.identity.expired())
                continue;
            if (key == none || !places_[key].node || places_[key].node->reachable ||
                (settling_ && !places_[key].suspect))
                mark_all(entry.values);
            else
                entry.next_awaiting = std::exchange(places_[key].awaiting, at);
        }
        for (auto at = std::exchange(places_[place].awaiting, none); at != none;
             at = weak_[at].next_awaiting)
            mark_all(weak_[at].values);
    }
    void begin(Phase phase) {
        phase_ = phase;
        cursor_ = 0;
    }
    /** One unit of the survey. */
    void work() {
        const auto place = static_cast<std::uint32_t>(cursor_);
        switch (phase_) {
        case Phase::enroll:
            // Downward: a node that leaves the registry is replaced by its last one, already
            // enrolled. Nodes the program makes meanwhile join where an edge reaches them.
            cursor_ = std::min(cursor_, registry.nodes.size());
            if (cursor_ == 0)
                begin(Phase::trace);
            else
                add(registry.nodes[--cursor_]);
            break;
        case Phase::trace:
            if (cursor_ < places_.size()) {
                ++cursor_;
                trace(place);
            } else if (!retrace_.empty()) {
                const auto again = retrace_.back();
                retrace_.pop_back();
                trace(again);
            } else {
                begin(Phase::keys);
            }
            break;
        case Phase::keys:
            if (cursor_ == weak_.size())
                begin(discovered_.empty() ? Phase::roots : Phase::aliases);
            else
                weak_[cursor_++].key = place_of(weak_[place].identity);
            break;
        case Phase::aliases:
            if (cursor_ == places_.size())
                begin(Phase::roots);
            else if (auto* node = places_[cursor_++].node;
                     node && node->linked && node->owners() > node->incoming) {
                // A pointer to another address of the storage was taken for storage of its own.
                if (const auto* owner = node->shared_owner())
                    if (const auto found = discovered_.find(*owner); found != discovered_.end()) {
                        places_[found->second.graph_index].alias = place;
                        node->incoming += found->second.incoming;
                    }
            }
            break;
        case Phase::roots:
            if (cursor_ == places_.size())
                begin(Phase::mark);
            else if (const auto& candidate = places_[cursor_++];
                     candidate.node && candidate.alias == none &&
                     candidate.node->owners() > candidate.node->incoming)
                mark(place);
            break;
        case Phase::mark:
            if (pending_.empty()) {
                begin(Phase::suspects);
            } else {
                const auto next = pending_.back();
                pending_.pop_back();
                follow(next);
            }
            break;
        case Phase::suspects:
            if (cursor_ == places_.size())
                begin(Phase::done);
            else if (const auto& candidate = places_[cursor_++];
                     candidate.node && candidate.alias == none && !candidate.node->reachable)
                suspects_.push_back(place);
            break;
        case Phase::done:
            break;
        }
    }
    void pin(Node* node) {
        pinned_.push_back(node);
        node->pin();
    }
    void unpin() noexcept {
        while (!pinned_.empty()) {
            auto* node = pinned_.back();
            pinned_.pop_back();
            node->unpin();
        }
    }

public:
    explicit CycleGraph(Registry& nodes)
        : addresses_(nodes.nodes.size()), cursor_(nodes.nodes.size()) {
        follows_unregistered = nodes.weak_maps != 0;
        places_.reserve(nodes.nodes.size() * 2);
        registry.graph = this;
    }
    CycleGraph(const CycleGraph&) = delete;
    CycleGraph& operator=(const CycleGraph&) = delete;
    ~CycleGraph() {
        registry.graph = nullptr;
        for (const auto& place : places_)
            if (place.node)
                place.node->graph_index = none;
        unpin();
    }
    void forget(std::uint32_t place) noexcept { places_[place].node = nullptr; }

    /** Surveys until it is complete, or `stop` answers true between two units. */
    template <typename Stop> [[nodiscard]] bool survey(const Stop& stop) {
        while (phase_ != Phase::done) {
            if (stop())
                return false;
            work();
        }
        return true;
    }

    /** Clears the garbage among the suspects and counts it. */
    std::size_t settle() {
        settling_ = true;
        std::erase_if(suspects_, [this](std::uint32_t place) {
            const auto* node = places_[place].node;
            return !node || node->owners() == 0;
        });
        for (const auto place : suspects_)
            places_[place].suspect = true;
        // The maps outside the suspects that hold an entry for one.
        std::vector<std::uint32_t> holders;
        for (const auto& entry : weak_) {
            const auto key = resolved(entry.key);
            const auto& holder = places_[entry.holder];
            if (key != none && places_[key].suspect && !holder.suspect && holder.node &&
                (holders.empty() || holders.back() != entry.holder))
                holders.push_back(entry.holder);
        }
        weak_.clear();
        links_.clear();
        for (const auto* places : {&suspects_, &holders})
            for (const auto place : *places) {
                auto& reset = places_[place];
                reset.edges = reset.weak_entries = reset.awaiting = none;
                pin(reset.node);
                reset.node->incoming = 0;
            }
        for (const auto* places : {&suspects_, &holders})
            for (const auto place : *places)
                trace(place);
        for (const auto place : suspects_) {
            const auto* node = places_[place].node;
            // Every counted edge is one owner, and the pin is another, so a node reporting
            // fewer owners than edges has a tracer that enumerated one edge twice. Clearing it
            // would free a live value, so the collector refuses instead.
            const auto known = static_cast<std::size_t>(node->incoming) + 1;
            if (node->owners() < known)
                throw std::logic_error("A gc_trace over-reports the edges into a managed node: " +
                                       std::to_string(node->incoming) +
                                       " incoming edge(s) against " +
                                       std::to_string(node->owners()) + " owner(s).");
            if (node->owners() > known)
                mark(place);
        }
        for (const auto place : holders)
            follow(place);
        while (!pending_.empty()) {
            const auto next = pending_.back();
            pending_.pop_back();
            follow(next);
        }
        for (const auto& entry : weak_)
            if (entry.identity.expired() || (entry.key != none && places_[entry.key].suspect &&
                                             !places_[entry.key].node->reachable))
                entry.erase(entry.owner, entry.identity);
        std::size_t collected = 0;
        for (const auto place : suspects_) {
            auto* node = places_[place].node;
            if (node->reachable)
                continue;
            if (node->payload_alive)
                ++collected;
            node->clear();
        }
        // The garbage leaves the registry here.
        unpin();
        return collected;
    }
    [[nodiscard]] bool settled() const noexcept { return settling_; }

    /** Lets go of one node; false once the graph holds none and is quick to destroy. */
    [[nodiscard]] bool release_one() {
        if (!places_.empty()) {
            if (auto* node = places_.back().node)
                node->graph_index = none;
            places_.pop_back();
        } else if (!discovered_.empty()) {
            discovered_.erase(discovered_.begin());
        } else {
            return false;
        }
        return true;
    }
};

BBLITE_GC_INLINE void forget_graph_node(std::uint32_t graph_index) noexcept {
    if (registry.graph)
        registry.graph->forget(graph_index);
}

/** While it lives, a collection asked for by a tracer or a destructor does nothing. */
struct Collecting {
    Collecting() { registry.collecting = true; }
    Collecting(const Collecting&) = delete;
    Collecting& operator=(const Collecting&) = delete;
    ~Collecting() { registry.collecting = false; }
};

/** Clears the garbage a complete survey found, and restarts the cadence. */
BBLITE_GC_INLINE std::size_t settle_collection(CycleGraph& graph) {
    const auto collected = graph.settle();
    registry.nodes_after_collection = registry.nodes.size();
    registry.allocations_after_collection = registry.total_allocations;
    registry.detachments_after_collection = registry.total_detachments;
    registry.frames_since_collection = 0;
    ++registry.collections;
    return collected;
}

/** A frame's share of the collection under way: at 240 frames a second, one sixteenth of a frame.
 */
inline constexpr std::chrono::microseconds survey_slice{250};

BBLITE_GC_INLINE void advance_collection() {
    const Collecting collecting;
    auto& graph = *registry.graph;
    const auto end = std::chrono::steady_clock::now() + survey_slice;
    unsigned units = 0;
    const auto spent = [&] { return ++units % 32 == 0 && std::chrono::steady_clock::now() >= end; };
    try {
        if (graph.settled()) {
            while (!spent())
                if (!graph.release_one()) {
                    delete std::exchange(registry.graph, nullptr);
                    return;
                }
        } else if (graph.survey(spent)) {
            settle_collection(graph);
        }
    } catch (...) {
        delete registry.graph;
        throw;
    }
}

} // namespace gc

BBLITE_GC_INLINE gc::Registry::~Registry() noexcept {
    // Pin the complete registry before clearing cycles; payload destruction
    // can publish more nodes, which join the same teardown.
    collecting = true;
    delete graph;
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

BBLITE_GC_INLINE std::size_t collect_cycles() {
    auto& registry = gc::registry;
    if (registry.collecting || registry.nodes.empty())
        return 0;
    const gc::Collecting collecting;
    delete registry.graph;
    gc::CycleGraph graph(registry);
    static_cast<void>(graph.survey([] { return false; }));
    return gc::settle_collection(graph);
}

BBLITE_GC_INLINE std::size_t managed_node_count() noexcept { return gc::registry.nodes.size(); }

BBLITE_GC_INLINE void collect_at_frame_boundary() {
    auto& registry = gc::registry;
    if (registry.graph) {
        gc::advance_collection();
        return;
    }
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
    // large scenes survey it rarely while still reclaiming leaked cycles
    // within a bounded interval.
    const std::size_t growth_threshold =
        std::max<std::size_t>(4096, registry.nodes_after_collection / 2);
    const std::size_t periodic_cadence = std::max<std::size_t>(1800, count / 16);
    if ((registry.frames_since_collection >= 30 &&
         count >= registry.nodes_after_collection + growth_threshold) ||
        (registry.frames_since_collection >= periodic_cadence &&
         (registry.total_allocations != registry.allocations_after_collection ||
          registry.total_detachments != registry.detachments_after_collection))) {
        static_cast<void>(new gc::CycleGraph(registry));
        gc::advance_collection();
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
