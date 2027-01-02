#include <bblite/ir_clone.hpp>
#include <bblite/ir_engine.hpp>
#include <bblite/ir_local_cubemap.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/ir_web.hpp>
#include <bblite/js_generator.hpp>
#include <bblite/library_runtime.hpp>
#include <bblite/pal_event_loop.hpp>
#include <bblite/pinned_records.hpp>
#include <bblite/runtime.hpp>

#include "ui-let-go.hpp"

#include <atomic>
#include <cassert>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace {

using namespace bbl;
using namespace bbl::ir;

void check_view_properties() {
    js::WeakIdentity weak;
    {
        const Value view = typed_value_from<std::uint8_t>(Array<double>{2.0});
        weak = view.get_if<ObjectRef>()->weak_identity();
        const Value peer = typed_value_from<std::uint8_t>(Array<double>{3.0});
        PropertyCache cache;
        set(view, "01", Value(4.0), cache);
        set(peer, "01", Value(5.0), cache);
        PropertyCache read;
        assert(to_number(get(view, "01", read)) == 4.0);
        const Value locked = make_object(Shape::literal({"value", "writable", "configurable"}),
                                         {view, Value(false), Value(false)});
        static_cast<void>(object_define_property(view, Value(std::string("01")), locked));
        set(view, "01", Value(6.0), cache, Strictness::sloppy);
        set(peer, "01", Value(7.0), cache);
        assert(!remove(view, "01", Strictness::sloppy));
        assert(!remove(view, "0", Strictness::sloppy));
        assert(remove(view, "-0", Strictness::sloppy));
        assert(to_number(get(peer, "01", read)) == 7.0);
        assert(get(view, "01", read) == view);
        static_cast<void>(js::collect_cycles());
        assert(get(view, "01") == view);
        assert(to_number(element(view, 0.0)) == 2.0);
    }
    static_cast<void>(js::collect_cycles());
    assert(weak.expired());
}

/** A WeakRef keeps no target alive: an object, a native box, an array or a buffer goes, in a cycle too. */
void check_weak_references() {
    const js::RealmScope realm;
    const auto deref = [](const Value& reference) { return weak_ref_deref(reference); };
    const auto check = [&](Value target) {
        const Value reference = make_weak_ref(target);
        static_cast<void>(js::collect_cycles());
        assert(deref(reference) == target);
        const Value other = make_weak_ref(target);
        target = Value();
        static_cast<void>(js::collect_cycles());
        assert(deref(reference).is<Undefined>());
        assert(deref(other).is<Undefined>());
    };
    check(make_literal());
    check(Value(Array<Value>{Value(1.0)}));
    check(typed_value_from<float>(Array<double>{2.0}));
    check(make_array_buffer(8.0));
    // The native handles made here are gone before the check.
    const auto boxed = [](const auto& make) { return box_native(make()); };
    Value numbers = boxed([] { return js::Array<double>{1.0, 2.0}; });
    check(std::move(numbers));
    Value lanes = boxed([] { return js::F32Array(3); });
    static_cast<void>(get(lanes, "buffer"));
    check(std::move(lanes));
    const Value cyclic = [] {
        const Value object = make_literal();
        PropertyCache cache;
        set(object, "self", object, cache);
        return make_weak_ref(object);
    }();
    static_cast<void>(js::collect_cycles());
    assert(deref(cyclic).is<Undefined>());
    // The reference held by its own target.
    const Value held = [] {
        const Value object = make_literal();
        const Value reference = make_weak_ref(object);
        PropertyCache cache;
        set(object, "reference", reference, cache);
        return reference;
    }();
    static_cast<void>(js::collect_cycles());
    assert(deref(held).is<Undefined>());
}

/** An ArrayBuffer's weak entry is found through each view of it, apart from a typed array's own, and goes with it. */
void check_buffer_weak_keys() {
    const js::RealmScope realm;
    js::WeakIdentity weak;
    const Value map = make_weak_map();
    {
        const js::F32Array numbers(4);
        const Value typed = box_native(numbers);
        const Value buffer = get(typed, "buffer");
        const Value payload = make_literal();
        weak = payload.get_if<ObjectRef>()->weak_identity();
        static_cast<void>(weak_map_set(map, weak_key_identity(buffer), payload));
        assert(weak_map_get(map, weak_key_identity(typed)).is<Undefined>());
        assert(weak_map_get(map, weak_key_identity(get(box_native(numbers), "buffer"))) == payload);
        static_cast<void>(js::collect_cycles());
        assert(!weak.expired());
    }
    static_cast<void>(js::collect_cycles());
    assert(weak.expired());
}

/** A weak entry goes with its buffer where its value is a view of it. */
void check_buffer_view_values() {
    const js::RealmScope realm;
    const auto check = [](const js::ArrayBuffer& buffer, const auto& view) {
        const std::weak_ptr<const void> bytes = buffer.shared_identity();
        js::WeakMap<std::remove_cvref_t<decltype(view(buffer))>> views;
        views.set(js::WeakKey(buffer.shared_identity()), view(buffer));
        return std::pair{bytes, views};
    };
    const auto released = [&](const auto& view) {
        const auto [bytes, views] = check(js::U8Array(8).buffer(), view);
        static_cast<void>(js::collect_cycles());
        assert(bytes.expired());
    };
    released([](const js::ArrayBuffer& buffer) { return js::DataView(buffer); });
    released([](const js::ArrayBuffer& buffer) { return js::U8Array(buffer); });
    released([](const js::ArrayBuffer& buffer) { return js::F32Array(buffer, 4, 1); });
    // The program's own objects, and a buffer something else keeps.
    const Value map = make_weak_map();
    std::weak_ptr<const void> bytes;
    const Value kept = make_array_buffer(8.0);
    {
        const Value buffer = make_array_buffer(8.0);
        bytes = Collection::weak_key_of(buffer)->weak;
        static_cast<void>(
            weak_map_set(map, weak_key_identity(buffer), make_data_view(buffer, Value(), Value())));
        static_cast<void>(
            weak_map_set(map, weak_key_identity(kept), make_data_view(kept, Value(), Value())));
    }
    static_cast<void>(js::collect_cycles());
    assert(bytes.expired());
    assert(get(weak_map_get(map, weak_key_identity(kept)), "buffer") == kept);
}

/** An element's weak entry goes with the element, which the tree it is in keeps. */
void check_element_weak_keys() {
    const js::RealmScope realm;
    Engine engine;
    const auto reads = install_engine_object_reads(engine);
    // As `named_element` answers, whose UI build this check has not.
    engine_object_reads().named = [](const EngineObject& object) -> std::optional<EngineObject> {
        if (auto element = bbl::ir::detail::HandleUnion<UiElementRef>::widen(object))
            return EngineObject(*std::move(element));
        return std::nullopt;
    };
    const auto element = [&] { return store_ui_element_record(engine, UiElementRecord{}); };
    const Value marks = make_weak_map();
    const Value seen = make_weak_set();
    js::WeakMap<double> counts;
    // What the entry of `key` holds, which holds the element in turn.
    const auto marked = [&](const Value& key) {
        const Value payload = make_literal();
        PropertyCache cache;
        set(payload, "element", key, cache);
        static_cast<void>(weak_map_set(marks, weak_key_identity(key), payload));
        static_cast<void>(weak_set_add(seen, weak_key_identity(key)));
        counts.set(weak_key_identity(key), 7.0);
        return payload.get_if<ObjectRef>()->weak_identity();
    };
    UiElementRef parent = element();
    js::WeakIdentity in_tree;
    js::WeakIdentity alone;
    UiElementHandle child;
    {
        const UiElementRef held = element();
        child = held;
        engine.ui_elements[parent.value].children.push_back(held);
        engine.ui_elements[held.value].parent = parent;
        in_tree = marked(box_engine(held));
        const UiElementRef detached = element();
        alone = marked(box_engine(detached));
        // The event target naming the element is one key with it, whichever set the entry.
        const Value target = box_engine(dom_target_value(engine, DomEventTarget::node(detached)));
        assert(weak_collection_has(marks, weak_key_identity(target)));
        assert(counts.get(weak_key_identity(target)) == 7.0);
        assert(!weak_collection_has(marks, weak_key_identity(box_engine(parent))));
        assert(weak_collection_delete(seen, weak_key_identity(target)));
        assert(!weak_collection_has(seen, weak_key_identity(box_engine(detached))));
        static_cast<void>(weak_set_add(seen, weak_key_identity(target)));
        assert(weak_collection_has(seen, weak_key_identity(box_engine(detached))));
        static_cast<void>(js::collect_cycles());
        assert(!alone.expired());
    }
    static_cast<void>(js::collect_cycles());
    reclaim_ui_elements(engine);
    assert(alone.expired());
    assert(!in_tree.expired());
    {
        const Value found = box_engine(ui_element_ref(engine, child));
        assert(weak_collection_has(marks, weak_key_identity(found)));
        assert(weak_collection_has(seen, weak_key_identity(found)));
        assert(counts.get(weak_key_identity(found)) == 7.0);
    }
    parent = {};
    static_cast<void>(js::collect_cycles());
    reclaim_ui_elements(engine);
    assert(in_tree.expired());
    assert(!ui_element_live(engine, child));
}

/** Freezing keeps an object on a shape its like share, which no write cache holds. */
void check_frozen_shapes() {
    const Shape& shape = Shape::literal({"frozen_a", "frozen_b"});
    const auto made = [&] { return make_object(shape, {Value(1.0), Value(2.0)}); };
    const Value first = object_freeze(made());
    const Value second = object_freeze(made());
    assert((*first.get_if<ObjectRef>())->shape == (*second.get_if<ObjectRef>())->shape);
    assert(object_is_frozen(first) && object_is_frozen(second) && !object_is_frozen(made()));

    // One cache serves a site's read and its write (`o.frozen_a += 1`).
    PropertyCache cache;
    assert(to_number(get(first, "frozen_a", cache)) == 1.0);
    set(first, "frozen_a", Value(9.0), cache, Strictness::sloppy);
    set(first, "frozen_c", Value(9.0), cache, Strictness::sloppy);
    assert(!remove(first, "frozen_b", Strictness::sloppy));
    set_field(first, shape, 0, "frozen_a", Value(9.0), Strictness::sloppy);
    assert(to_number(get(first, "frozen_a", cache)) == 1.0);
    assert(!has_own(first, "frozen_c") && has_own(first, "frozen_b"));
    const Value open = made();
    set(open, "frozen_a", Value(9.0), cache);
    assert(to_number(get(open, "frozen_a", cache)) == 9.0);

    // An object in dictionary mode is frozen in place.
    const Value own = made();
    assert(remove(own, "frozen_b"));
    static_cast<void>(object_freeze(own));
    set(own, "frozen_a", Value(9.0), cache, Strictness::sloppy);
    assert(object_is_frozen(own) && to_number(get(own, "frozen_a")) == 1.0);
}

/** An element store releases what it replaces last: it may own the array and the stored value. */
void check_element_store_ownership() {
    js::WeakIdentity weak;
    const Object* owner = nullptr;
    {
        const Value made = make_object(Shape::literal({"list", "text"}),
                                       {Value(), Value(std::string("released with its owner"))});
        const ObjectRef& reference = *made.get_if<ObjectRef>();
        reference->slots[0] = Value(Array<Value>{made});
        weak = reference.weak_identity();
        owner = &*reference;
    }
    // Only the array's element owns the object, and only the object the array.
    assert(!weak.expired());
    ir::detail::store_element(*owner->slots[0].get_if<Array<Value>>(), 0.0, owner->slots[1]);
    assert(weak.expired());

    // Growing past the end moves the elements the stored value may be one of.
    Array<Value> grown{Value(std::string("an element that owns its characters"))};
    ir::detail::store_element(grown, 40.0, std::as_const(grown)[0]);
    assert(grown.size() == 41 && to_string(grown[40]) == to_string(grown[0]));
    assert(grown[20].is<Hole>());
}

/** A site reads the lengths of typed arrays, then of other objects, through one cache. */
void check_typed_length_cache() {
    PropertyCache cache;
    const Value two = typed_value_from<float>(Array<double>{1.0, 2.0});
    const Value three = typed_value_from<float>(Array<double>{1.0, 2.0, 3.0});
    const Value object = make_object(Shape::literal({"length"}), {Value(7.0)});
    for (int pass = 0; pass < 2; ++pass) {
        assert(to_number(get(two, "length", cache)) == 2.0);
        assert(to_number(get_in(three, "length", cache)) == 3.0);
        assert(to_number(get(object, "length", cache)) == 7.0);
    }
    set(two, "length", Value(9.0), cache, Strictness::sloppy);
    assert(to_number(get(two, "length", cache)) == 2.0);
}

void check_cpp1_concurrent_realms_and_restarts() {
    static const Class widget_class{"Widget", nullptr, {}, {}, nullptr, {}};
    static const PrivateName static_secret{"#secret", &widget_class, true,
                                           PrivateName::Member::field};
    static const Method widget_method{"ping",
                                      [](const Value&, Args) -> Value { return Value(42.0); }};

    // Sequential realm restarts on one thread must release all realm scratch and GC nodes.
    for (int iteration = 0; iteration < 3; ++iteration) {
        int exit_callbacks_ran = 0;
        {
            const js::RealmScope realm;
            static thread_local Value simulated_global;
            static thread_local PropertyCache simulated_cache;
            on_realm_exit([] {
                simulated_global = {};
                simulated_cache = {};
            });
            // Keep a non-capturing exit probe via thread_local pointer.
            static thread_local int* probe = nullptr;
            probe = &exit_callbacks_ran;
            on_realm_exit([] {
                if (probe)
                    ++(*probe);
            });

            Value cycle_a = make_literal();
            Value cycle_b = make_literal();
            set(cycle_a, "other", cycle_b, simulated_cache);
            set(cycle_b, "other", cycle_a, simulated_cache);
            simulated_global = cycle_a;

            const Value cls = class_value(widget_class);
            private_define(cls, static_secret, Value(static_cast<double>(iteration)));
            assert(to_number(private_get(cls, static_secret)) == static_cast<double>(iteration));

            const Value fn = method_value(widget_method);
            assert(to_number(call(fn, Value(), {})) == 42.0);

            auto refs = library::texture_references();
            refs.set(cycle_a.get_if<ObjectRef>()->weak_identity(), 1.0);
            assert(refs.has(cycle_a.get_if<ObjectRef>()->weak_identity()));

            StoredEngine engine(std::make_shared<Engine>());
            const auto reads = install_engine_object_reads(*engine);
            remember_engine_canvas(*engine, UiElementRef{UiElementHandle{7, 0}});
            assert(engine_canvas(*engine).value == 7u);
        }
        assert(exit_callbacks_ran == 1);
        assert(js::gc::registry.nodes.empty());
        assert(js::gc::registry.weak_maps == 0);
    }

    // Concurrent worker realms must operate independently without data races or leaks.
    std::atomic<int> passed{0};
    std::vector<std::thread> workers;
    constexpr int worker_count = 4;
    workers.reserve(worker_count);
    for (int id = 0; id < worker_count; ++id) {
        workers.emplace_back([id, &passed] {
            for (int round = 0; round < 2; ++round) {
                {
                    const js::RealmScope realm;
                    check_view_properties();
                    check_frozen_shapes();
                    check_element_store_ownership();
                    check_typed_length_cache();
                    const Value cls = class_value(widget_class);
                    const double expected = static_cast<double>(id * 100 + round);
                    private_define(cls, static_secret, Value(expected));
                    assert(to_number(private_get(cls, static_secret)) == expected);

                    const Value fn = method_value(widget_method);
                    assert(to_number(call(fn, Value(), {})) == 42.0);

                    Value obj = make_literal();
                    PropertyCache cache;
                    for (int k = 0; k < 20; ++k) {
                        const std::string key = "w" + std::to_string(id) + "_" + std::to_string(k);
                        set(obj, key, Value(static_cast<double>(k + id)), cache);
                    }
                    assert(to_number(get(obj, "w" + std::to_string(id) + "_19", cache)) ==
                           static_cast<double>(19 + id));

                    auto refs = library::texture_references();
                    refs.set(obj.get_if<ObjectRef>()->weak_identity(), expected);
                    const auto found = refs.get(obj.get_if<ObjectRef>()->weak_identity());
                    assert(found.has_value() && *found == expected);

                    StoredEngine engine(std::make_shared<Engine>());
                    const auto reads = install_engine_object_reads(*engine);
                    remember_engine_canvas(*engine, UiElementRef{UiElementHandle{
                                                        static_cast<std::uint32_t>(id + 1), 0}});
                    assert(engine_canvas(*engine).value == static_cast<std::uint32_t>(id + 1));
                }
                assert(js::gc::registry.nodes.empty());
                assert(js::gc::registry.weak_maps == 0);
            }
            ++passed;
        });
    }
    for (auto& worker : workers)
        worker.join();
    assert(passed.load() == worker_count);
}

void check_cpp2_ir_weak_collections() {
    {
        const js::RealmScope realm;
        const Value wm = make_weak_map();
        const Value ws = make_weak_set();
        const std::size_t baseline_nodes = js::gc::registry.nodes.size();

        {
            Value key = make_literal();
            Value val = make_literal();
            PropertyCache cache;
            // Ephemeron cycle: key -> (WeakMap) -> val -> key.
            set(val, "back", key, cache);
            static_cast<void>(map_set(wm, key, val));
            static_cast<void>(set_add(ws, key));
            assert(js::gc::registry.weak_maps >= 2);
            assert(collection_has(wm, key));
            assert(map_get(wm, key) == val);
            assert(collection_has(ws, key));
        }

        // Dropping key and val must let ephemeron GC reclaim both and prune both collections.
        static_cast<void>(js::collect_cycles());
        assert(js::gc::registry.weak_maps == 0);
        assert(js::gc::registry.nodes.size() == baseline_nodes);

        // A composite handle has padding. Reboxing the same slot must find it without
        // sending every light in a container to one hash bucket.
        const Value lights = make_set();
        std::unordered_set<std::size_t> hashes;
        for (std::uint32_t slot = 0; slot < 128; ++slot) {
            const Value key = box_engine(ClusteredLightHandle{slot, {2}, false});
            static_cast<void>(set_add(lights, key));
            hashes.insert(ir::detail::KeyHash{}(key));
        }
        assert(hashes.size() > 64);
        assert(collection_has(lights, box_engine(ClusteredLightHandle{7, {2}, false})));
        assert(!collection_has(lights, box_engine(ClusteredLightHandle{7, {3}, false})));
        assert(!collection_has(lights, box_engine(ClusteredLightHandle{7, {2}, true})));

        // Weak maps sharing one box as their key own what it holds once.
        const Value engine = box_engine(StoredEngine(std::make_shared<Engine>()));
        const Value tracked = make_literal();
        js::WeakMap<double> widths, heights, depths;
        widths.set(weak_key_identity(tracked), 0.0);
        widths.set(weak_key_identity(engine), 1.0);
        heights.set(weak_key_identity(engine), 2.0);
        depths.set(weak_key_identity(engine), 3.0);
        static_cast<void>(js::collect_cycles());
        assert(widths.get(weak_key_identity(engine)) == 1.0);
        assert(heights.get(weak_key_identity(engine)) == 2.0);
        assert(depths.get(weak_key_identity(engine)) == 3.0);

        // EngineObject keys remain supported in IR WeakMap/WeakSet.
        const Value mesh_key = box_engine(MeshHandle{3, 1});
        static_cast<void>(map_set(wm, mesh_key, Value(99.0)));
        assert(collection_has(wm, mesh_key));
        assert(to_number(map_get(wm, mesh_key)) == 99.0);

        // A pick must resolve to the original object, not another occupant of its slot.
        PickingInfo pick;
        assert(picked_node(pick).is<js::Null>());
        pick.hit = true;
        pick.picked_kind = PickedNodeKind::mesh;
        pick.picked_index = 3;
        pick.state->picked_generation = 1;
        const Value hit = picked_node(pick);
        assert(strict_equals(hit, mesh_key));
        assert(to_number(map_get(wm, hit)) == 99.0);
        pick.state->picked_generation = 2;
        assert(!strict_equals(picked_node(pick), hit));
        assert(!collection_has(wm, picked_node(pick)));
        // A named range can be empty without excluding the entire mesh.
        const auto range = make_object(Shape::literal({"count", "start"}), {box(0.0), box(2.0)});
        const auto entry =
            make_object(Shape::literal({"mesh", "thinInstanceRange"}), {mesh_key, range});
        const auto bytes = typed_value_from<std::uint8_t>(Array<double>{9.0, 7.0});
        const Value data(Function(js::make_closure(
            std::tuple{mesh_key, bytes}, [](auto& captures, Value self, Args args) -> Value {
                assert(truthy(get(self, "vertex")));
                if (!strict_equals(std::get<0>(captures), args[0]))
                    return Value(js::Null{});
                return typed_subarray(std::get<1>(captures), 1.0, 2.0);
            })));
        const auto storage = make_object(
            Shape::literal({"name", "type", "vertex", "data"}),
            {box(std::string("mask")), box(std::string("array<u32>")), box(true), data});
        const auto rule = make_object(
            Shape::literal({"key", "wgsl", "storage"}),
            {box(std::string("test")), box(std::string("code")), make_array({storage})});
        const auto options = pick_options(
            make_object(Shape::literal({"ignore", "discard"}), {make_array({entry}), rule}));
        assert(options.ignore.size() == 1 && options.ignore[0].mesh == (MeshHandle{3, 1}));
        assert(options.ignore[0].thin_instance_range);
        assert((*options.ignore[0].thin_instance_range == std::array<double, 2>{2, 0}));
        assert(options.discard && options.discard->storage.size() == 1);
        const auto& binding = options.discard->storage.front();
        assert(binding.vertex && !binding.data(MeshHandle{3, 2}));
        assert(binding.data(MeshHandle{3, 1}) == std::vector<std::uint8_t>{7});
        set_element(bytes, 1.0, 4.0);
        assert(binding.data(MeshHandle{3, 1}) == std::vector<std::uint8_t>{4});
        assert(collection_delete(wm, mesh_key));
        assert(!collection_has(wm, mesh_key));
    }
    assert(js::gc::registry.nodes.empty());
    assert(js::gc::registry.weak_maps == 0);
}

void check_array_property_cycles() {
    {
        const js::RealmScope realm;
        js::WeakIdentity original, copy;
        {
            const Value array = make_array();
            original = array.get_if<Array<Value>>()->retained_storage();
            PropertyCache cache;
            set(array, "edge", array, cache);
            static_cast<void>(js::collect_cycles());
            assert(get(array, "edge") == array);

            // An empty array has no element buffer to identify it by.
            const Value cloned = structured_clone(array);
            copy = cloned.get_if<Array<Value>>()->retained_storage();
            assert(cloned != array && get(cloned, "edge") == cloned);
            set_element(array, 3.0, 9.0);
            assert(get(array, "edge") == array && length_of(cloned) == 0);
        }
        static_cast<void>(js::collect_cycles());
        assert(original.expired() && copy.expired());
        assert(js::gc::registry.weak_maps == 0);
    }
    assert(js::gc::registry.nodes.empty());
}

/** A function's own properties go with it, also where they refer back to it. */
void check_function_property_lifetime() {
    {
        const js::RealmScope realm;
        const auto held = std::make_shared<int>(0);
        for (int index = 0; index < 100; ++index) {
            const Value function(Function(
                js::make_closure(std::tuple{held}, [](auto&, Value, Args) { return Value(); })));
            PropertyCache cache;
            set(function, "self", function, cache);
            assert(get(function, "self") == function);
        }
        static_cast<void>(js::collect_cycles());
        assert(held.use_count() == 1);
        assert(js::gc::registry.weak_maps == 0);
    }
    assert(js::gc::registry.nodes.empty());
}

/** A loaded environment lives as long as the program holds the load's result. */
void check_held_environment_lifetime() {
    const js::RealmScope realm;
    Engine engine;
    Scene scene;
    scene.engine = &engine;
    std::weak_ptr<const EnvironmentState> dropped;
    for (int load = 0; load < 3; ++load) {
        scene.state->environment_identity = next_scene_uniform_object_identity();
        auto state = std::make_shared<const EnvironmentState>();
        const std::weak_ptr<const EnvironmentState> loaded = state;
        const EnvironmentIdentity environment = hold_environment(scene, std::move(state));
        assert(dropped.expired());
        assert(held_environment(environment) == loaded.lock());
        const EnvironmentIdentity named{scene.engine, scene.state,
                                        scene.state->environment_identity};
        assert(environment == named);
        dropped = loaded;
    }
    assert(dropped.expired());
}

/** `map` leaves a hole for an element its callback removed, and visits none it added. */
void check_map_over_a_shortened_array() {
    const js::RealmScope realm;
    const js::Array<double> values{1.0, 2.0, 3.0};
    const auto shortened = native_map(values, [&](double value, double) {
        js::Array<double>(values).resize(2);
        return value;
    });
    assert(shortened.size() == 3 && shortened.slot(2) == js::Slot::hole);
    assert(js::array_holds(shortened, 1.0) && !js::array_holds(shortened, 2.0));
    const auto grown = native_map(values, [&](double value, double) {
        js::Array<double>(values).push_back(value);
        return value;
    });
    assert(grown.size() == 2 && values.size() == 4);
}

/** An event a camera predicate keeps answers no method once the predicate returned. */
void check_event_kept_by_a_predicate() {
    struct Event {
        int prevented = 0;
    };
    const js::RealmScope realm;
    const auto kept = std::make_shared<Value>();
    const auto convert = [](const Event& event) {
        return event_method(
            event, +[](const Event& each) { ++const_cast<Event&>(each).prevented; });
    };
    const Value function(
        Function(js::make_closure(std::tuple{kept}, [](auto& held, Value, Args arguments) {
            *std::get<0>(held) = arguments[0];
            static_cast<void>(call(arguments[0], Value(), Args{}));
            return Value(true);
        })));
    const auto dynamic = event_predicate<Event>(function, convert);
    const auto native =
        native_event_predicate<Event>(js::Callback<bool(Value)>([kept](const Value& event) {
                                          *kept = event;
                                          static_cast<void>(call(event, Value(), Args{}));
                                          return true;
                                      }),
                                      convert);
    for (const auto& predicate : {dynamic, native}) {
        Event event;
        assert(predicate(event) && event.prevented == 1);
        static_cast<void>(call(*kept, Value(), Args{}));
        assert(event.prevented == 1);
    }
}

struct LateScratch {
    int uses = 0;
};
struct ScratchUser {
    bool armed = false;
    ~ScratchUser() {
        if (armed)
            ++js::realm_scratch<LateScratch>().uses;
    }
};
/** A value made while a realm clears its own is cleared with it. */
void check_scratch_made_during_teardown() {
    {
        const js::RealmScope realm;
        js::realm_scratch<ScratchUser>().armed = true;
    }
    assert(js::realm_state.clear_scratch.empty());
    const js::RealmScope realm;
    assert(js::realm_scratch<LateScratch>().uses == 0);
}

void check_cpp4_weak_engine_and_traced_dispatcher_cleanup() {
    {
        const js::RealmScope realm;
        WeakEngine weak_engine;
        library::PbrMaterial pbr_mat;
        {
            StoredEngine engine(std::make_shared<Engine>());
            weak_engine = WeakEngine{engine};
            assert(weak_engine.live());
            assert(weak_engine.try_get() == &*engine);

            MaterialRecord mat;
            mat.metallic_factor = 0.25f;
            const MaterialHandle handle = store_material_record(*engine, std::move(mat));
            pbr_mat = library::pbr_material(engine, handle);
            assert(pbr_mat.record().metallic_factor == 0.25f);

            // A structural view of a material reads the optional property, not the
            // renderer's default. Its first write keeps the source double and updates the GPU lane.
            const auto reads = install_engine_object_reads(*engine);
            const Value material = box_engine(handle);
            const Value name(std::string("environmentIntensity"));
            PropertyCache intensity;
            assert(!has_property(material, name));
            assert(get(material, "environmentIntensity", intensity).is<Undefined>());
            const auto version = pbr_mat.record().ubo_version;
            set(material, "environmentIntensity", Value(0.123456789), intensity);
            assert(has_property(material, name));
            assert(to_number(get(material, "environmentIntensity", intensity)) == 0.123456789);
            assert(pbr_mat.record().environment_intensity == static_cast<float>(0.123456789));
            assert(pbr_mat.record().ubo_version > version);

            // Proxy pointer dispatcher with a traced cleanup closure forming a cycle through canvas.
            {
                Value canvas = make_literal();
                Array<Value> listeners;
                auto dispatcher = js::make_gc_shared<PointerDragDispatcher>();
                dispatcher->cleanup = js::make_closure(std::tuple{canvas, listeners}, [](auto&) {});
                PropertyCache cache;
                set(canvas, "dispatcher_listener",
                    Value(Function(
                        js::make_closure(std::tuple{dispatcher},
                                         [](auto&, Value, Args) -> Value { return Value(); }))),
                    cache);
                proxy_pointer_dispatchers(*engine).set(canvas.get_if<ObjectRef>()->weak_identity(),
                                                       dispatcher);
                assert(pointer_dispatcher(*engine, canvas) == dispatcher);
            }
            static_cast<void>(js::collect_cycles());
            assert(js::gc::registry.weak_maps == 0);
        }

        // After Engine destruction, WeakEngine and PbrMaterial fail cleanly instead of UAF.
        assert(!weak_engine.live());
        assert(weak_engine.try_get() == nullptr);
        bool weak_threw = false;
        try {
            static_cast<void>(*weak_engine);
        } catch (const std::runtime_error&) {
            weak_threw = true;
        }
        assert(weak_threw);

        bool pbr_threw = false;
        try {
            static_cast<void>(pbr_mat.record());
        } catch (const std::runtime_error&) {
            pbr_threw = true;
        }
        assert(pbr_threw);
    }
    assert(js::gc::registry.nodes.empty());
    assert(js::gc::registry.weak_maps == 0);
}

void check_cpp5_bounded_shapes_and_dictionary_mode() {
    {
        const js::RealmScope realm;
        const std::size_t before_depth = Shape::shared_shape_count();
        Value deep = make_literal();
        PropertyCache cache;
        for (int i = 0; i < 200; ++i)
            set(deep, "deep_" + std::to_string(i), Value(static_cast<double>(i)), cache);
        const std::size_t after_depth = Shape::shared_shape_count();
        assert(after_depth - before_depth <= Shape::max_shared_properties);
        assert((*deep.get_if<ObjectRef>())->dictionary != nullptr);
        for (int i = 0; i < 200; ++i)
            assert(to_number(get(deep, "deep_" + std::to_string(i), cache)) ==
                   static_cast<double>(i));

        // Deletion in dictionary mode keeps dict_index_ consistent.
        assert(remove(deep, "deep_50"));
        assert(get(deep, "deep_50", cache).is<Undefined>());
        assert(to_number(get(deep, "deep_49", cache)) == 49.0);
        assert(to_number(get(deep, "deep_51", cache)) == 51.0);
        assert(to_number(get(deep, "deep_199", cache)) == 199.0);

        // Fan-out from one shape is capped at Shape::max_transitions.
        const std::size_t before_fanout = Shape::shared_shape_count();
        std::vector<Value> objects;
        objects.reserve(100);
        for (int i = 0; i < 100; ++i) {
            Value obj = make_literal();
            PropertyCache site;
            set(obj, "fanout_unique_" + std::to_string(i), Value(static_cast<double>(i)), site);
            objects.push_back(std::move(obj));
        }
        const std::size_t after_fanout = Shape::shared_shape_count();
        assert(after_fanout - before_fanout <= Shape::max_transitions);
        for (int i = 0; i < 100; ++i) {
            PropertyCache site;
            assert(to_number(get(objects[static_cast<std::size_t>(i)],
                                 "fanout_unique_" + std::to_string(i), site)) ==
                   static_cast<double>(i));
        }
    }
    assert(js::gc::registry.nodes.empty());
}

void check_cpp6_engine_slot_recycling_and_eviction() {
    const js::RealmScope realm;
    Engine engine;

    // StorageBufferHandle generational recycling.
    const std::vector<float> initial_storage(16, 0.0f);
    StorageBufferHandle first_buf = create_storage_buffer(engine, initial_storage, "buf0");
    dispose_storage_buffer(engine, first_buf);
    for (int i = 0; i < 200; ++i) {
        StorageBufferHandle h = create_storage_buffer(engine, initial_storage, "buf");
        assert(h.value == 0u);
        assert(h.generation == static_cast<std::uint32_t>(i + 1));
        dispose_storage_buffer(engine, h);
    }
    assert(engine.storage_buffers.size() == 1u);
    bool stale_buf_threw = false;
    try {
        static_cast<void>(handle_at(engine.storage_buffers, first_buf));
    } catch (const std::out_of_range&) {
        stale_buf_threw = true;
    }
    assert(stale_buf_threw);

    // MaterialHandle generational recycling.
    MaterialHandle first_mat = store_material_record(engine, MaterialRecord{});
    retire_material_record(engine, first_mat);
    for (int i = 0; i < 200; ++i) {
        MaterialHandle h = store_material_record(engine, MaterialRecord{});
        assert(h.value == 0u);
        assert(h.generation == static_cast<std::uint32_t>(i + 1));
        retire_material_record(engine, h);
    }
    assert(engine.materials.size() == 1u);
    bool stale_mat_threw = false;
    try {
        static_cast<void>(handle_at(engine.materials, first_mat));
    } catch (const std::out_of_range&) {
        stale_mat_threw = true;
    }
    assert(stale_mat_threw);

    // RenderTargetHandle generational recycling.
    RenderTargetHandle first_rt = store_render_target_record(engine, RenderTargetRecord{});
    retire_render_target_record(engine, first_rt);
    for (int i = 0; i < 200; ++i) {
        RenderTargetHandle h = store_render_target_record(engine, RenderTargetRecord{});
        assert(h.value == 0u);
        assert(h.generation == static_cast<std::uint32_t>(i + 1));
        retire_render_target_record(engine, h);
    }
    assert(engine.render_targets.size() == 1u);
    bool stale_rt_threw = false;
    try {
        static_cast<void>(handle_at(engine.render_targets, first_rt));
    } catch (const std::out_of_range&) {
        stale_rt_threw = true;
    }
    assert(stale_rt_threw);

    // Retained render texture must not alias a retired render target's recycled slot.
    {
        const RenderTargetHandle rt0 = store_render_target_record(engine, RenderTargetRecord{});
        RenderTextureRef ref0;
        ref0.source = RenderTextureSource::render_target;
        ref0.target = rt0;
        const RenderTexture facade0 = retained_render_texture(engine, ref0);
        retire_render_target_record(engine, rt0);
        const RenderTargetHandle rt1 = store_render_target_record(engine, RenderTargetRecord{});
        assert(rt1.value == rt0.value);
        assert(rt1.generation == rt0.generation + 1);
        RenderTextureRef ref1;
        ref1.source = RenderTextureSource::render_target;
        ref1.target = rt1;
        const RenderTexture facade1 = retained_render_texture(engine, ref1);
        assert(facade1.identity != facade0.identity);
        assert(facade1.source && facade1.source->reference.target == rt1);
        retire_render_target_record(engine, rt1);
    }

    // FrameTaskRecord free-list recycling with generational TaskHandle.
    TaskHandle first_task = append_frame_task(engine, FrameTaskRecord{});
    retire_frame_task(engine, first_task);
    for (int i = 0; i < 200; ++i) {
        TaskHandle h = append_frame_task(engine, FrameTaskRecord{});
        assert(h.value == 0u);
        assert(h.generation == static_cast<std::uint32_t>(i + 1));
        retire_frame_task(engine, h);
    }
    assert(engine.frame_tasks.size() == 1u);
    bool stale_task_threw = false;
    try {
        static_cast<void>(handle_at(engine.frame_tasks, first_task));
    } catch (const std::out_of_range&) {
        stale_task_threw = true;
    }
    assert(stale_task_threw);

    // UiElementRecord free-list recycling.
    const UiElementRef first_ui = store_ui_element_record(engine, UiElementRecord{});
    let_go_of(engine, first_ui);
    for (int i = 0; i < 200; ++i) {
        const UiElementRef h = store_ui_element_record(engine, UiElementRecord{});
        assert(h.value == 0u);
        assert(h.generation == static_cast<std::uint32_t>(i + 1));
        let_go_of(engine, h);
    }
    assert(engine.ui_elements.size() == 1u);
    bool stale_ui_threw = false;
    try {
        static_cast<void>(handle_at(engine.ui_elements, first_ui));
    } catch (const std::out_of_range&) {
        stale_ui_threw = true;
    }
    assert(stale_ui_threw);

    // Mesh identity token eviction on slot reuse.
    for (int i = 0; i < 200; ++i) {
        MeshRecord record;
        const MeshHandle h = store_mesh_record(engine, std::move(record));
        static_cast<void>(engine.mesh_identities.at(engine_object_identity(h)));
        retire_mesh_record(engine, h);
    }
    // At most 1 token for the retired slot + 1 for the active slot.
    assert(engine.mesh_identities.size() <= 2u);
}

js::AsyncIterator<double> hanging_async_gen(js::Promise<double> never_resolves, bool* destroyed) {
    struct Guard {
        bool* flag;
        ~Guard() { *flag = true; }
    } guard{destroyed};
    const double value = co_await never_resolves;
    co_yield value;
}

js::Iterator<Value> cyclic_sync_gen(Value holder, bool* destroyed) {
    struct Guard {
        bool* flag;
        ~Guard() { *flag = true; }
    } guard{destroyed};
    // Keep holder (which will point back to this Iterator!) as an opaque coroutine local.
    co_yield holder;
}

void check_cpp7_generators_and_coroutine_teardown() {
    // 1. AsyncGeneratorFrame self-cycle (keepAlive) collected during live EventLoop.
    bool async_destroyed = false;
    {
        const js::RealmScope realm;
        pal::EventLoop loop;
        loop.run([&] {
            {
                js::Promise<double> never;
                auto gen = hanging_async_gen(never, &async_destroyed);
                static_cast<void>(gen.next());
            }
            // No external roots remain, only AsyncGeneratorFrame::keepAlive self-cycle + continuation.
            static_cast<void>(js::collect_cycles());
            assert(async_destroyed);
            loop.close();
        });
    }
    assert(async_destroyed);
    assert(js::gc::registry.nodes.empty());

    // 2. GeneratorFrame with opaque C++ coroutine local holding a strong cycle to the Iterator.
    bool sync_destroyed = false;
    {
        const js::RealmScope realm;
        Value holder = make_literal();
        auto iter = cyclic_sync_gen(holder, &sync_destroyed);
        const Value gen_val = make_generator(iter);
        PropertyCache cache;
        set(holder, "self_gen", gen_val, cache);
        // Pull once so the coroutine is suspended holding `holder` in its opaque C++ frame.
        MethodCache next_cache;
        static_cast<void>(call_method(gen_val, "next", next_cache, {}));
        assert(!sync_destroyed);
    }
    // RealmScope teardown runs CoroutineFrameList before CollectOnExit, destroying the frame and cycle.
    assert(sync_destroyed);
    assert(js::gc::registry.nodes.empty());
}

js::AsyncIterator<double> terminating_async_gen(pal::EventLoop& loop, bool* destroyed) {
    struct Guard {
        bool* flag;
        ~Guard() { *flag = true; }
    } guard{destroyed};
    static_cast<void>(co_await js::Promise<double>::resolved(1.0));
    loop.inbox()->terminate();
}

/** A worker terminated while its async generator runs its last step ends that worker's realm alone. */
void check_async_generator_ends_in_terminated_realm() {
    for (const bool observed : {true, false}) {
        bool destroyed = false;
        bool reacted = false;
        {
            const js::RealmScope realm;
            pal::EventLoop loop;
            try {
                loop.run([&] {
                    auto generator = terminating_async_gen(loop, &destroyed);
                    const auto step = generator.next();
                    if (observed)
                        static_cast<void>(step.then([&](const auto& result) {
                            reacted = true;
                            return result.done;
                        }));
                });
            } catch (const pal::WorkerTerminated&) {
            }
        }
        assert(destroyed && !reacted);
        assert(js::gc::registry.nodes.empty());
    }
}

js::Iterator<Value> finally_gen(int* closed) {
    try {
        co_yield Value(1.0);
        co_yield Value(2.0);
    } catch (const js::GeneratorClose&) {
        ++*closed;
        throw;
    }
}

js::Promise<js::PromiseVoid> awaiting_loop(js::Promise<double> pending, int* closed) {
    Iteration iteration(make_generator(finally_gen(closed)));
    while (auto value = iteration.next())
        static_cast<void>(co_await pending);
    co_return js::PromiseVoid{};
}

/** An activation dropped with its realm runs no more program code; one that ends closes its iterator. */
void check_dropped_activation_closes_no_iterator() {
    for (const bool terminate : {false, true}) {
        int closed = 0;
        {
            const js::RealmScope realm;
            pal::EventLoop loop;
            try {
                loop.run([&] {
                    static_cast<void>(awaiting_loop(js::Promise<double>(), &closed));
                    if (terminate)
                        loop.inbox()->terminate();
                    else
                        loop.close();
                });
            } catch (const pal::WorkerTerminated&) {
            }
        }
        assert(closed == 0);
        assert(js::gc::registry.nodes.empty());
    }
    int closed = 0;
    {
        const js::RealmScope realm;
        Iteration iteration(make_generator(finally_gen(&closed)));
        static_cast<void>(iteration.next());
    }
    assert(closed == 1);
}

void check_cpp8_value_variant_lifecycle() {
    {
        const js::RealmScope realm;
        std::vector<Value> values;
        values.emplace_back(Undefined{});
        values.emplace_back(Null{});
        values.emplace_back(Hole{});
        values.emplace_back(true);
        values.emplace_back(3.14);
        values.emplace_back(std::string("hello world long string to force heap allocation"));
        values.emplace_back(js::BigInt::from_number(123456789));
        values.emplace_back(make_literal());
        values.emplace_back(make_array({Value(1.0), Value(2.0)}));
        values.emplace_back(Value(Function(js::make_closure(
            std::tuple<>{}, [](auto&, Value, Args) -> Value { return Value(7.0); }))));
        values.emplace_back(box_engine(MeshHandle{1, 0}));

        // Copy-assign and move-assign across all pairs of alternatives.
        Value slot;
        for (const Value& each : values) {
            slot = each;
            Value copy(slot);
            Value moved(std::move(copy));
            slot = std::move(moved);
        }
    }
    assert(js::gc::registry.nodes.empty());
}

void check_cpp9_object_slots_and_tagged_closure_retention() {
    // 1. ObjectSlots inline (<=6), self-aliasing push across heap spill, move, erase, and GC trace.
    {
        const js::RealmScope realm;
        ObjectSlots inline_slots;
        for (int i = 0; i < 6; ++i)
            inline_slots.emplace_back(static_cast<double>(i));
        assert(inline_slots.size() == 6);
        ObjectSlots moved_inline(std::move(inline_slots));
        assert(inline_slots.empty());
        assert(moved_inline.size() == 6);
        // Self-aliasing push that forces inline -> heap grow.
        moved_inline.push_back(moved_inline[0]);
        assert(moved_inline.size() == 7);
        assert(*moved_inline[6].get_if<double>() == 0.0);
        for (int i = 7; i < 16; ++i)
            moved_inline.push_back(Value(std::string("slot-") + std::to_string(i)));
        ObjectSlots moved_heap(std::move(moved_inline));
        assert(moved_inline.empty());
        assert(moved_heap.size() == 16);
        moved_heap.erase(moved_heap.begin() + 2);
        assert(moved_heap.size() == 15);
        assert(*moved_heap[2].get_if<double>() == 3.0);

        // Self-cycle stored inside inline slots must be collected cleanly by GC.
        Value a = make_literal();
        Value b = make_literal();
        PropertyCache cache;
        set(a, "peer", b, cache);
        set(b, "peer", a, cache);
    }
    assert(js::gc::registry.nodes.empty());

    // 2. TaggedClosureEnv retains the Callable across property overwrite mid-call.
    {
        const js::RealmScope realm;
        static constexpr char tag_a = 0;
        struct Env {
            js::Ref<Binding<double>> counter;
            void gc_trace(const js::TraceVisitor& visitor) const { visitor(counter); }
        };
        auto counter = js::make_ref<Binding<double>>();
        counter->init(10.0);
        Value obj = make_literal();
        PropertyCache prop_cache;
        set(obj, "step",
            Value(Function(js::make_tagged_closure(
                &tag_a, Env{counter}, [](auto&, Value, Args) -> Value { return Value(-1.0); }))),
            prop_cache);
        MethodCache method_cache;
        const auto resolved = resolve_method(obj, "step", method_cache);
        auto env = calls_tagged_closure<Env>(resolved, &tag_a);
        assert(env);
        // Overwrite the property while `env` is active; `env->counter` must remain valid.
        set(obj, "step", Value(42.0), prop_cache);
        env->counter->ref("counter") += 5.0;
        assert(env->counter->ref("counter") == 15.0);
    }
    assert(js::gc::registry.nodes.empty());
}

void check_cpp10_boxed_mesh_lease_and_weak_identity() {
    {
        const js::RealmScope realm;
        Engine engine;
        const auto reads = install_engine_object_reads(engine);
        engine.materials.emplace_back();

        const auto make_mesh = [&](std::size_t matrix_floats) {
            MeshRecord record;
            record.material = MaterialHandle{0, 0};
            if (matrix_floats > 0) {
                auto pool = std::make_shared<ThinInstancePoolData>();
                pool->matrices = js::F32Array(matrix_floats);
                pool->capacity = static_cast<double>(matrix_floats / 16);
                record.thin_instances = std::move(pool);
            }
            return store_mesh_record(engine, std::move(record));
        };

        const MeshHandle m0 = make_mesh(32);
        const Value registered = make_map();
        js::WeakMap<double> ranges;
        const Value seen = make_weak_set();
        {
            const Value boxed = box_engine(m0);
            static_cast<void>(map_set(registered, boxed, box_engine(MaterialHandle{0, 0})));
            ranges.set(weak_key_identity(boxed), 42.0);
            static_cast<void>(weak_set_add(seen, weak_key_identity(boxed)));
        }

        // Retiring m0 while registered holds a boxed key keeps its slot and thinInstances readable.
        retire_mesh_record(engine, m0);
        assert(engine.free_mesh_slots.empty());
        const MeshHandle m1 = make_mesh(0);
        assert(m1.value != m0.value);

        {
            Iteration it(collection_iterator(registered, IteratorState::Kind::keys));
            const auto next = it.next();
            assert(next.has_value());
            PropertyCache ti_cache, mat_cache, matrices_cache, len_cache;
            const Value ti = get(*next, "thinInstances", ti_cache);
            assert(!is_nullish(ti));
            const Value matrices = get(ti, "matrices", matrices_cache);
            assert(to_number(get(matrices, "length", len_cache)) == 32.0);
            const Value mat = get(*next, "material", mat_cache);
            const MaterialHandle expected_mat{0, 0};
            assert(unbox_engine<MaterialHandle>(mat, "material") == expected_mat);
            const auto found = ranges.get(weak_key_identity(*next));
            assert(found.has_value() && *found == 42.0);
            assert(weak_collection_has(seen, weak_key_identity(*next)));
            assert(collection_delete(registered, *next));
        }

        // Once the last strong box is dropped, store_mesh_record reclaims m0's slot and expires weak entries.
        const MeshHandle m2 = make_mesh(0);
        assert(m2.value == m0.value && m2.generation == m0.generation + 1);
        assert(!ranges.get(weak_key_identity(box_engine(m0))).has_value());
        assert(!weak_collection_has(seen, weak_key_identity(box_engine(m0))));
        assert(!ranges.get(weak_key_identity(box_engine(m2))).has_value());

        // Boxing the stale handle does not throw or pin, and reading through it still refuses.
        const Value stale = box_engine(m0);
        bool refused = false;
        try {
            PropertyCache cache;
            static_cast<void>(get(stale, "thinInstances", cache));
        } catch (const std::out_of_range&) {
            refused = true;
        }
        assert(refused);

        // A mesh held only by weak collections (native WeakMap + dynamic WeakSet) frees its slot on retire.
        const MeshHandle m_weak = make_mesh(16);
        {
            const Value boxed = box_engine(m_weak);
            ranges.set(weak_key_identity(boxed), 99.0);
            static_cast<void>(weak_set_add(seen, weak_key_identity(boxed)));
        }
        retire_mesh_record(engine, m_weak);
        assert(engine.free_mesh_slots.size() == 1 && engine.free_mesh_slots[0] == m_weak.value);
        // Weak lookup before slot reuse still resolves while the retired record sits in its slot,
        // and drops its temporary pin once the boxed lookup key dies.
        {
            const Value lookup = box_engine(m_weak);
            const auto found_before = ranges.get(weak_key_identity(lookup));
            assert(found_before.has_value() && *found_before == 99.0);
            assert(weak_collection_has(seen, weak_key_identity(lookup)));
        }
        const MeshHandle m_reused = make_mesh(0);
        assert(m_reused.value == m_weak.value && m_reused.generation == m_weak.generation + 1);
        assert(!ranges.get(weak_key_identity(box_engine(m_weak))).has_value());
        assert(!weak_collection_has(seen, weak_key_identity(box_engine(m_weak))));
    }
    assert(js::gc::registry.nodes.empty());
    assert(js::gc::registry.weak_maps == 0);
}

/** A native object a mesh takes as its parent: the pin's `IWorldMatrixProvider`. */
struct HostProvider {
    js::TypedArray<float> world_matrix;
    double version = 0.0;
};
std::optional<Value> native_get(const js::Ref<HostProvider>& host, std::string_view key) {
    if (key == "worldMatrix")
        return box_native(host->world_matrix);
    if (key == "worldMatrixVersion")
        return Value(host->version);
    return std::nullopt;
}
void native_keys(const js::Ref<HostProvider>&, std::vector<std::string_view>& keys) {
    keys.insert(keys.end(), {"worldMatrix", "worldMatrixVersion"});
}

void check_mesh_provider_parents() {
    {
        const js::RealmScope realm;
        Engine engine;
        const auto reads = install_engine_object_reads(engine);
        const MeshHandle mesh = store_mesh_record(engine, MeshRecord{});
        const Value boxed = box_engine(mesh);
        const auto host_at = [](double x) {
            auto host = js::make_ref<HostProvider>(HostProvider{js::TypedArray<float>(16)});
            js::typed_array_write(host->world_matrix, 12.0, x);
            return host;
        };
        const auto place = [&](const Value& parent) {
            PropertyCache cache;
            set(boxed, "parent", parent, cache);
            assert(mesh_parent_value(engine, mesh) == parent);
            return handle_at(engine.meshes, mesh).provider_world()[12];
        };
        const auto preview = host_at(3.0);
        const auto built = host_at(7.0);
        // Each object is another parent, whether the program holds it natively or dynamically.
        assert(place(box_native(preview)) == 3.0f);
        assert(place(box_native(built)) == 7.0f);
        const Value dynamic = make_object(Shape::literal({"worldMatrix", "worldMatrixVersion"}),
                                          {box_native(preview->world_matrix), Value(0.0)});
        assert(place(dynamic) == 3.0f);
        // The same object again is an unchanged parent, whichever box holds it.
        assert(place(box_native(built)) == 7.0f);
        const auto version = handle_at(engine.meshes, mesh).transform_version;
        assert(place(box_native(built)) == 7.0f);
        assert(handle_at(engine.meshes, mesh).transform_version == version);
        PropertyCache cache;
        set(boxed, "parent", Value(js::Null{}), cache);
        assert(mesh_parent_value(engine, mesh) == Value(js::Null{}));
        assert(!handle_at(engine.meshes, mesh).provider_object);
    }
    assert(js::gc::registry.nodes.empty());
}

/** A program's lists reach the engine whichever way it holds them. */
void check_native_uniform_lists() {
    const js::RealmScope realm;
    const auto lanes_of = [](const Value& value) {
        const UniformLanes lanes = uniform_lanes(value);
        return std::vector<float>(lanes.f32_data(), lanes.f32_data() + lanes.size());
    };
    const std::vector<float> expected{1.0f, 2.0f, 3.0f};
    assert(lanes_of(box_native(js::Array<double>{1.0, 2.0, 3.0})) == expected);
    assert(lanes_of(make_array({Value(1.0), Value(2.0), Value(3.0)})) == expected);
    js::TypedArray<double> wide(3);
    for (std::size_t lane = 0; lane < 3; ++lane)
        js::typed_array_write(wide, static_cast<double>(lane), static_cast<double>(lane) + 1.0);
    assert(lanes_of(box_native(wide)) == expected);
}

/** Lists of data whose elements a place takes as of one of several kinds. */
void check_data_of_several_kinds() {
    using Item = std::variant<js::Array<double>, double, std::string>;
    const Value data = make_array(
        {make_array({box(1.0), box(2.0)}), box(3.0), box(std::string("four")), make_array({})});
    const auto items = read_native<js::Array<Item>>(data, "items");
    assert(items.size() == 4);
    assert(std::get<js::Array<double>>(items[0])[1] == 2.0);
    assert(std::get<double>(items[1]) == 3.0);
    assert(std::get<std::string>(items[2]) == "four");
    assert(std::get<js::Array<double>>(items[3]).empty());
    bool refused = false;
    try {
        static_cast<void>(read_native<Item>(make_literal(), "items"));
    } catch (const js::NamedError&) {
        refused = true;
    }
    assert(refused);
}

/** A comparator that contradicts itself orders the elements somehow, never out of range. */
void check_inconsistent_comparators() {
    js::Array<double> values;
    for (std::size_t index = 0; index < 64; ++index)
        values.push_back(static_cast<double>(index));
    std::size_t calls = 0;
    static_cast<void>(
        pinned::array_sort(values, [&](double, double) { return calls++ % 60 == 0 ? 1.0 : -1.0; }));
    double sum = 0.0;
    for (const double value : values)
        sum += value;
    assert(values.size() == 64 && sum == 2016.0);
    static_cast<void>(pinned::array_sort(values, [](double a, double b) { return a - b; }));
    assert(values[0] == 0.0 && values[63] == 63.0);
}

} // namespace

int main() {
    check_weak_references();
    check_buffer_weak_keys();
    check_buffer_view_values();
    check_element_weak_keys();
    check_cpp1_concurrent_realms_and_restarts();
    check_cpp2_ir_weak_collections();
    check_array_property_cycles();
    check_function_property_lifetime();
    check_held_environment_lifetime();
    check_scratch_made_during_teardown();
    check_map_over_a_shortened_array();
    check_event_kept_by_a_predicate();
    check_cpp4_weak_engine_and_traced_dispatcher_cleanup();
    check_cpp5_bounded_shapes_and_dictionary_mode();
    check_cpp6_engine_slot_recycling_and_eviction();
    check_cpp7_generators_and_coroutine_teardown();
    check_async_generator_ends_in_terminated_realm();
    check_dropped_activation_closes_no_iterator();
    check_cpp8_value_variant_lifecycle();
    check_cpp9_object_slots_and_tagged_closure_retention();
    check_cpp10_boxed_mesh_lease_and_weak_identity();
    check_mesh_provider_parents();
    check_native_uniform_lists();
    check_data_of_several_kinds();
    check_inconsistent_comparators();
    std::cout << "ok\n";
    return 0;
}
