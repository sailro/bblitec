// What the dynamic runtime refuses by name (`Unsupported`), where JavaScript answers something else.
#include <bblite/ir_engine.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/runtime.hpp>

#include <cassert>
#include <iostream>
#include <string>
#include <string_view>

namespace {

using namespace bbl;
using namespace bbl::ir;

/** Whether `run` refuses with a message naming `construct`. */
template <typename Run> [[nodiscard]] bool refuses(std::string_view construct, Run&& run) {
    try {
        run();
    } catch (const Unsupported& refusal) {
        return std::string_view(refusal.what()).find(construct) != std::string_view::npos;
    }
    return false;
}

[[nodiscard]] Value text(std::string_view value) { return Value(std::string(value)); }

[[nodiscard]] Value function_value() {
    return Value(
        Function(js::make_closure(std::tuple{}, [](auto&, Value, Args) { return Value(); })));
}

/** A static member the program reaches by name has no dynamic use, and a function's own ones no delete. */
void check_function_members() {
    const Class cls{"Made", nullptr, {}, {}, nullptr, {{"count", nullptr}}};
    const Class derived{"Derived", &cls, {}, {}, nullptr, {}};
    for (const Value& made : {class_value(cls), class_value(derived)}) {
        assert(has_property(made, text("count")));
        assert(refuses("'count'", [&] { static_cast<void>(get(made, "count")); }));
        assert(refuses("'count'", [&] {
            PropertyCache cache;
            set(made, "count", Value(1.0), cache);
        }));
    }
    assert(refuses("'count'", [&] { static_cast<void>(remove(class_value(cls), "count")); }));
    const Value function = function_value();
    assert(refuses("'name'", [&] { static_cast<void>(remove(function, "name")); }));
    assert(refuses("'prototype'",
                   [&] { static_cast<void>(has_property(function, text("prototype"))); }));
    const Value hidden = make_object(Shape::literal({"enumerable"}), {Value(false)});
    assert(refuses("'length'", [&] {
        static_cast<void>(object_define_property(function, text("length"), hidden));
    }));
}

/** A handler with a trap nothing runs. */
void check_proxy_traps() {
    for (const char* trap :
         {"ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf", "setPrototypeOf", "isExtensible",
          "preventExtensions", "apply", "construct"}) {
        const Value handler = make_literal();
        PropertyCache cache;
        set(handler, trap, function_value(), cache);
        assert(refuses(trap, [&] { static_cast<void>(make_proxy(make_literal(), handler)); }));
    }
}

/** An engine object's member takes a plain value, and no accessor or attribute. */
void check_engine_definitions() {
    Engine engine;
    const auto reads = install_engine_object_reads(engine);
    MeshRecord record;
    engine.materials.emplace_back();
    record.material = MaterialHandle{0, 0};
    const Value mesh = box_engine(store_mesh_record(engine, std::move(record)));
    const auto define = [&](std::string_view key, std::string_view field, const Value& value) {
        const Value descriptor = make_literal();
        PropertyCache cache;
        set(descriptor, field, value, cache);
        static_cast<void>(object_define_property(mesh, text(key), descriptor));
    };
    define("name", "value", text("named"));
    assert(to_string(get(mesh, "name")) == "named");
    assert(refuses("'name'", [&] { define("name", "get", function_value()); }));
    assert(refuses("'name'", [&] { define("name", "writable", Value(false)); }));
    assert(refuses("'unknown'", [&] { define("unknown", "value", Value(1.0)); }));
}

} // namespace

int main() {
    const js::RealmScope realm;
    check_function_members();
    check_proxy_traps();
    check_engine_definitions();
    std::cout << "ok\n";
    return 0;
}
