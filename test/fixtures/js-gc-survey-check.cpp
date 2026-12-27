#include <bblite/js_data.hpp>

#include <algorithm>
#include <cassert>
#include <cstdio>
#include <random>

using namespace bbl::js;

/** An object of a program whose edges change between two frames. */
struct Actor {
    static inline int live = 0;
    int id;
    bool destroyed = false;
    std::vector<Ref<Actor>> links;
    Array<Ref<Actor>> list;
    std::shared_ptr<Ref<Actor>> cell = make_gc_shared<Ref<Actor>>();
    explicit Actor(int value) : id(value) { ++live; }
    ~Actor() {
        destroyed = true;
        --live;
    }
    void gc_trace(const TraceVisitor& visitor) const {
        visitor(links);
        visitor(list);
        visitor(cell);
    }
};

struct World {
    std::mt19937 random{7};
    std::vector<Ref<Actor>> roots;
    WeakMap<Ref<Actor>> notes;
    int next = 0;

    std::size_t pick(std::size_t count) { return random() % count; }
    Ref<Actor> make() { return make_ref<Actor>(next++); }

    /** What the roots reach, an entry's value counting only through its key. */
    std::vector<Ref<Actor>> reachable() const {
        std::vector<Ref<Actor>> found;
        std::set<const Actor*> seen;
        const auto visit = [&](const Ref<Actor>& actor) {
            if (actor && seen.insert(actor.get()).second)
                found.push_back(actor);
        };
        for (const auto& root : roots)
            visit(root);
        for (std::size_t at = 0; at < found.size(); ++at) {
            const auto actor = found[at];
            assert(!actor->destroyed);
            for (const auto& link : actor->links)
                visit(link);
            for (const auto& item : actor->list)
                visit(item);
            visit(*actor->cell);
            if (const auto note = notes.get(actor))
                visit(note);
        }
        return found;
    }
};

/** Drives frames until the collection under way ends, or a new one ends. */
void finish_collection() {
    const auto collections = gc::registry.collections;
    for (int frame = 0; frame < 100000; ++frame) {
        collect_at_frame_boundary();
        if (gc::registry.collections > collections && !gc::registry.graph)
            return;
        // Garbage that cannot close a cycle leaves a trace: the cadence sees a changed heap.
        static_cast<void>(make_ref<Ref<Actor>>());
    }
    assert(false);
}

/** Moves edges at random while collections run: what is reachable lives, the rest goes. */
void changing_world() {
    World world;
    for (int index = 0; index < 400; ++index)
        world.roots.push_back(world.make());
    std::size_t surveyed = 0;
    for (int frame = 0; frame < 6000; ++frame) {
        for (int change = 0; change < 12; ++change) {
            auto from = world.roots[world.pick(world.roots.size())];
            for (std::size_t depth = world.pick(6); depth > 0 && !from->links.empty(); --depth)
                from = from->links[world.pick(from->links.size())];
            auto to =
                world.pick(3) == 0 ? world.roots[world.pick(world.roots.size())] : world.make();
            switch (world.pick(8)) {
            case 0:
                from->list.push_back(to);
                if (from->list.size() > 12)
                    from->list.clear();
                break;
            case 1:
                *from->cell = to;
                break;
            case 2:
                // The value reaches its key: only the weak rule lets the pair go.
                to->links.push_back(from);
                world.notes.set(from, to);
                break;
            case 3:
                // Handed over: every edge the survey counted may be gone, and another made.
                if (to != from && !from->links.empty()) {
                    to->links.push_back(std::move(from->links.back()));
                    from->links.pop_back();
                    from->links.push_back(to);
                }
                break;
            case 4:
                world.roots[world.pick(world.roots.size())] = to;
                break;
            default:
                to->links.push_back(from);
                from->links.push_back(to);
                if (from->links.size() > 8)
                    from->links.erase(from->links.begin());
                break;
            }
        }
        collect_at_frame_boundary();
        surveyed += gc::registry.graph != nullptr;
        if (frame % 500 == 0)
            static_cast<void>(world.reachable());
    }
    assert(surveyed > 100 && gc::registry.collections > 1);
    // A collection of an unchanged heap is exact.
    finish_collection();
    finish_collection();
    assert(world.reachable().size() == static_cast<std::size_t>(Actor::live));
    world.roots.resize(100);
    finish_collection();
    finish_collection();
    assert(world.reachable().size() == static_cast<std::size_t>(Actor::live));
}

/** Storage a second pointer names belongs to one node, whichever pointer an edge holds. */
struct Part;
struct Whole {
    std::shared_ptr<Part> part;
    void gc_trace(const TraceVisitor& visitor) const { visitor(part); }
};
struct Part {
    std::shared_ptr<Part> back;
    void gc_trace(const TraceVisitor& visitor) const { visitor(back); }
};

void aliased_storage(bool weak) {
    WeakMap<Ref<Actor>> notes;
    const auto anchor = make_ref<Actor>(-1);
    if (weak)
        notes.set(anchor, anchor);
    std::vector<Ref<Actor>> heap;
    for (int index = 0; index < 4000; ++index)
        heap.push_back(make_ref<Actor>(index));
    std::weak_ptr<Whole> whole_identity;
    std::weak_ptr<Part> part_identity;
    std::shared_ptr<Part> root;
    {
        auto part = make_gc_shared<Part>();
        auto whole = make_gc_shared<Whole>(part);
        whole_identity = whole;
        part_identity = part;
        part->back = root = std::shared_ptr<Part>(whole, part.get());
    }
    finish_collection();
    assert(!whole_identity.expired() && !part_identity.expired());
    root.reset();
    finish_collection();
    finish_collection();
    assert(whole_identity.expired() && part_identity.expired());
}

/** A full collection takes over from a survey under way. */
void interrupted_survey() {
    std::vector<Ref<Actor>> heap;
    for (int index = 0; index < 40000; ++index)
        heap.push_back(make_ref<Actor>(index));
    while (!gc::registry.graph)
        collect_at_frame_boundary();
    const auto live = Actor::live;
    {
        auto first = make_ref<Actor>(0);
        first->links.push_back(first);
    }
    heap.resize(100);
    assert(Actor::live == 101 && live == 40000);
    // The survey counted nodes that are gone.
    assert(gc::registry.graph && collect_cycles() > 0 && !gc::registry.graph);
    assert(Actor::live == 100);
}

int main() {
    changing_world();
    assert(collect_cycles() > 0 && Actor::live == 0);
    aliased_storage(false);
    aliased_storage(true);
    collect_cycles();
    interrupted_survey();
    collect_cycles();
    assert(Actor::live == 0 && managed_node_count() == 0);
    std::puts("gc-survey: ok");
}
