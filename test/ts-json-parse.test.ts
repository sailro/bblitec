import test from "node:test";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

test("ts::json_parse matches RFC-8259 values, escapes, surrogates, numbers, and errors", (t) => {
    const tools = optionalNativeFixtureTools(true);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    runGeneratedProgram(
        tools,
        "ts-json-parse/runtime",
        String.raw`
        #include <bblite/ts_runtime.hpp>
        #include <cassert>
        #include <cmath>
        #include <stdexcept>
        #include <string>
        #include <string_view>

        int main() {
            using bbl::ts::json_parse;

            const auto expect_error = [](std::string_view input) {
                bool threw = false;
                try {
                    static_cast<void>(json_parse(input));
                } catch (const std::runtime_error&) {
                    threw = true;
                }
                assert(threw);
            };

            // Empty and nested objects & arrays, whitespace handling.
            assert(json_parse(" \t\r\n{} \n").as_object().empty());
            assert(json_parse(" \t\r\n[] \n").as_array().empty());
            assert(json_parse("null").is_null());
            assert(json_parse("true").as_boolean() == true);
            assert(json_parse("false").as_boolean() == false);

            const auto nested = json_parse(R"({"b":[1,{"x":true,"y":null},[]],"a":{"k":"v"}})");
            assert(nested.as_object().size() == 2u);
            assert(nested.as_object().at("a").as_object().at("k").as_string() == "v");
            assert(nested.as_object().at("b").as_array().size() == 3u);
            assert(nested.as_object().at("b").as_array()[0].as_number() == 1.0);
            assert(nested.as_object().at("b").as_array()[1].as_object().at("x").as_boolean());
            assert(nested.as_object().at("b").as_array()[1].as_object().at("y").is_null());
            assert(nested.as_object().at("b").as_array()[2].as_array().empty());

            // Duplicate keys: last wins (matching JSON.parse).
            const auto dup = json_parse(R"({"a":1,"b":2,"a":3,"b":4,"a":5})");
            assert(dup.as_object().size() == 2u);
            assert(dup.as_object().at("a").as_number() == 5.0);
            assert(dup.as_object().at("b").as_number() == 4.0);

            // Numbers: integers, negatives, -0, floats, exponents, large numbers, underflow.
            assert(json_parse("0").as_number() == 0.0);
            assert(!std::signbit(json_parse("0").as_number()));
            const double neg_zero = json_parse("-0").as_number();
            assert(neg_zero == 0.0 && std::signbit(neg_zero));
            const double neg_zero_exp = json_parse("-0.0e0").as_number();
            assert(neg_zero_exp == 0.0 && std::signbit(neg_zero_exp));
            assert(json_parse("42").as_number() == 42.0);
            assert(json_parse("-9007199254740991").as_number() == -9007199254740991.0);
            assert(json_parse("9007199254740991").as_number() == 9007199254740991.0);
            assert(json_parse("3.141592653589793").as_number() == 3.141592653589793);
            assert(json_parse("-1.5e2").as_number() == -150.0);
            assert(json_parse("2.5E-3").as_number() == 0.0025);
            assert(json_parse("1.7976931348623157e308").as_number() == 1.7976931348623157e308);
            const double underflow_pos = json_parse("1e-500").as_number();
            assert(underflow_pos == 0.0 && !std::signbit(underflow_pos));
            const double underflow_neg = json_parse("-1e-500").as_number();
            assert(underflow_neg == 0.0 && std::signbit(underflow_neg));

            // Strings: fast unescaped ASCII, UTF-8, standard escapes, \uXXXX, surrogate pairs.
            assert(json_parse(R"("plain ascii 123")").as_string() == "plain ascii 123");
            assert(json_parse(R"("\"\\\/\b\f\n\r\t")").as_string() == "\"\\/\b\f\n\r\t");
            assert(json_parse(R"("\u0041\u00e9\u4e2d")").as_string() == "A\xC3\xA9\xE4\xB8\xAD");
            assert(json_parse(R"("\uD83D\uDE00")").as_string() == "\xF0\x9F\x98\x80");
            assert(json_parse("\"\xC3\xA9\xF0\x9F\x98\x80\"").as_string() ==
                   "\xC3\xA9\xF0\x9F\x98\x80");

            // Invalid JSON errors.
            expect_error("");
            expect_error("   ");
            expect_error("[1,]");
            expect_error(R"({"a":1,})");
            expect_error("01");
            expect_error("-01");
            expect_error("+1");
            expect_error(".5");
            expect_error("1.");
            expect_error("1e");
            expect_error("1e+");
            expect_error("1e500");
            expect_error("NaN");
            expect_error("Infinity");
            expect_error("true false");
            expect_error("123abc");
            expect_error(R"({"a":1)");
            expect_error("[1,2");
            expect_error("\"unterminated");
            expect_error("\"raw\nnewline\"");
            expect_error(std::string_view("\"\x01\"", 3));
            expect_error(R"("\x41")");
            expect_error(R"("\u123")");
            expect_error(R"("\uD800")");
            expect_error(R"("\uD800\u0041")");
            expect_error(R"("\uDC00")");
            expect_error("\"\xFF\"");
            expect_error("\"\xC0\xAF\"");

            // Recursion depth guard.
            std::string deep(600, '[');
            deep.append(600, ']');
            expect_error(deep);
        }
        `,
    );
});
