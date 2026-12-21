import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
    nativeFixtureVcpkgRoot,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const cppCheck = String.raw`
#include <bblite/ts_runtime.hpp>
#include <bblite/js_json.hpp>

#include <cassert>
#include <cmath>
#include <cstdint>
#include <exception>
#include <limits>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace {

void check_ts_json() {
    using bbl::ts::JsonValue;
    using bbl::ts::json_parse;

    // Scalar roots, including -0 and -0.0 sign preservation.
    assert(json_parse("null").is_null());
    assert(!json_parse("null").truthy());
    assert(json_parse("true").is_boolean() && json_parse("true").as_boolean());
    assert(json_parse("true").truthy());
    assert(!json_parse("false").as_boolean() && !json_parse("false").truthy());
    const auto neg_zero = json_parse("-0");
    assert(neg_zero.is_number() && neg_zero.as_number() == 0.0 && std::signbit(neg_zero.as_number()));
    const auto neg_zero_real = json_parse("-0.0");
    assert(neg_zero_real.is_number() && neg_zero_real.as_number() == 0.0 &&
           std::signbit(neg_zero_real.as_number()));
    const auto pos_zero = json_parse("0");
    assert(pos_zero.is_number() && !std::signbit(pos_zero.as_number()));

    // Embedded NULs in strings and keys + as_string_view vs as_string.
    const auto nul_doc = json_parse(R"({"a\u0000b":"x\u0000y"})");
    assert(nul_doc.is_object());
    const std::string nul_key("a\0b", 3);
    const std::string nul_val("x\0y", 3);
    assert(nul_doc.as_object().contains(nul_key));
    assert(nul_doc.as_object().at(nul_key).as_string_view() == nul_val);
    assert(nul_doc.as_object().at(nul_key).as_string() == nul_val);

    // Duplicate keys (last-wins) and sorted iteration / direct stringify parity.
    const std::string dup_text =
        R"({"z":1,"a":{"k":"old","k":"new"},"m":[1,-0,"hi"],"z":2})";
    const auto parsed = json_parse(dup_text);
    const auto native = JsonValue::from_native(nlohmann::json::parse(dup_text));
    // Stringify before materializing `parsed.as_object()` exercises direct yyjson stringify.
    assert(parsed.stringify() == R"({"a":{"k":"new"},"m":[1,0,"hi"],"z":2})");
    assert(parsed == native);
    const auto& root_obj = parsed.as_object();
    assert(root_obj.size() == 3u);
    assert(root_obj.at("z").as_number() == 2.0);
    assert(root_obj.at("a").as_object().at("k").as_string_view() == "new");
    assert(std::signbit(root_obj.at("m").as_array().at(1).as_number()));

    // Stable pointer identity across repeated calls & copy lifetime survival.
    const auto* arr_ptr = &root_obj.at("m").as_array();
    assert(arr_ptr == &root_obj.at("m").as_array());
    JsonValue escaped;
    {
        auto scoped = json_parse(R"({"nested":{"label":"survivor","items":[10,20,30]}})");
        escaped = scoped.as_object().at("nested");
    }
    assert(escaped.is_object());
    assert(escaped.as_object().at("label").as_string() == "survivor");
    assert(escaped.as_object().at("items").as_array().size() == 3u);
    assert(escaped.as_object().at("items").as_array().at(2).as_number() == 30.0);

    // Self-subtree assignment must not use-after-free.
    {
        auto self = json_parse(R"({"inner":{"v":42}})");
        self = self.as_object().at("inner");
        assert(self.as_object().at("v").as_number() == 42.0);
        self = self.as_object().at("v");
        assert(self.as_number() == 42.0);
    }

    // Concurrent lazy materialization across threads returns identical pointers.
    {
        const auto shared = json_parse(
            R"({"clips":[{"name":"a","frames":[1,2,3]},{"name":"b","frames":[4,5,6]}]})");
        const auto& clips = shared.as_object().at("clips").as_array();
        std::vector<const JsonValue::Object*> clip0_addrs(4, nullptr);
        std::vector<const std::string*> name0_addrs(4, nullptr);
        std::vector<std::thread> workers;
        for (std::size_t t = 0; t < 4; ++t) {
            workers.emplace_back([&, t] {
                const auto& c0 = clips[0].as_object();
                clip0_addrs[t] = &c0;
                name0_addrs[t] = &c0.at("name").as_string();
                assert(c0.at("frames").as_array().at(2).as_number() == 3.0);
                assert(clips[1].as_object().at("name").as_string_view() == "b");
            });
        }
        for (auto& worker : workers)
            worker.join();
        for (std::size_t t = 1; t < 4; ++t) {
            assert(clip0_addrs[t] == clip0_addrs[0]);
            assert(name0_addrs[t] == name0_addrs[0]);
        }
    }

    // Malformed JSON throws an exception (std::runtime_error under yyjson,
    // nlohmann::json::parse_error under nlohmann::json).
    for (const std::string_view bad : {"", "{", "[1,]", "true false", "\"\\uD800\""}) {
        bool threw = false;
        try {
            static_cast<void>(json_parse(bad));
        } catch (const std::exception&) {
            threw = true;
        }
        assert(threw);
    }
}

void check_js_json() {
    using bbl::js::JsonValue;
    using bbl::js::NamedError;
    using bbl::js::json_parse;
    using bbl::js::json_parse_revived;
    using bbl::js::json_stringify;

    // -0 and -0.0 sign preservation and large uint64 precision.
    const auto neg_zero = json_parse("-0");
    assert(neg_zero.is_number() && neg_zero.to_number() == 0.0 &&
           std::signbit(neg_zero.to_number()));
    const auto neg_zero_real = json_parse("-0.0");
    assert(neg_zero_real.is_number() && neg_zero_real.to_number() == 0.0 &&
           std::signbit(neg_zero_real.to_number()));
    assert(json_parse("18446744073709551615").to_number() ==
           static_cast<double>(std::numeric_limits<std::uint64_t>::max()));

    // Embedded NULs in keys and values.
    const auto nul_obj = json_parse(R"({"k\u00001":"v\u00002"})");
    assert(nul_obj.get(std::string("k\0" "1", 3)).string_value() == std::string("v\0" "2", 3));

    // Duplicate keys retain first-occurrence property order and last-wins value.
    assert(json_stringify(json_parse(
               R"({"z":{"old":0},"2":2,"a":[],"1":1,"z":{"new":[false,{},"\u00e9"]}})")) ==
           "{\"1\":1,\"2\":2,\"z\":{\"new\":[false,{},\"\xc3\xa9\"]},\"a\":[]}");

    // Large object (> 32 keys) with duplicates keeps first-occurrence order & last-wins value.
    std::string big = "{";
    for (int i = 0; i < 40; ++i) {
        if (i > 0)
            big += ",";
        big += "\"k" + std::to_string(i) + "\":" + std::to_string(i);
    }
    big += ",\"k5\":555,\"k0\":999}";
    const auto parsed_big = json_parse(big);
    assert(parsed_big.get("k0").to_number() == 999.0);
    assert(parsed_big.get("k5").to_number() == 555.0);
    assert(parsed_big.get("k39").to_number() == 39.0);
    const auto keys = parsed_big.own_keys();
    assert(keys.size() == 40u);
    assert(keys[0] == "k0" && keys[5] == "k5" && keys[39] == "k39");

    // Reviver support.
    const auto revived = json_parse_revived(
        R"({"keep":2,"drop":3})", [](const std::string& key, const JsonValue& value) {
            if (key == "drop")
                return JsonValue{};
            if (key == "keep")
                return JsonValue::from_number(value.to_number() * 10.0);
            return value;
        });
    assert(json_stringify(revived) == R"({"keep":20})");

    // Malformed inputs throw NamedError("SyntaxError", ...).
    for (const std::string& bad :
         std::vector<std::string>{"", "{ not json", "true false", "[1,]", "{\"a\":}", "\"\\uD800\""}) {
        bool rejected = false;
        try {
            static_cast<void>(json_parse(bad));
        } catch (const NamedError& error) {
            rejected = error.name == "SyntaxError";
        }
        assert(rejected);
    }
}

} // namespace

int main() {
    check_ts_json();
    check_js_json();
    return 0;
}
`;

test("ts::json_parse and js::json_parse match semantics with BBLITE_HAS_YYJSON=0 and =1", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    runGeneratedProgram(tools, "json-yyjson/nlohmann", cppCheck, {
        flags: ["/DBBLITE_HAS_YYJSON=0"],
    });
    if (existsSync(join(nativeFixtureVcpkgRoot, "lib/yyjson.lib"))) {
        runGeneratedProgram(tools, "json-yyjson/yyjson", cppCheck, {
            flags: ["/DBBLITE_HAS_YYJSON=1"],
        });
    }
});
