import test from "node:test";
import assert from "node:assert/strict";
import {
    jsSameValue,
    jsStringLength,
    jsNumberToString,
    jsNumberAt,
    jsTypedArraySet,
    jsArrayFromIterable,
    jsArrayJoin,
    jsStringPositionSearch,
    jsNumberTruthy,
    jsStringArraySort,
    jsToUint8,
    jsPresentPointee,
    jsNamedError,
    jsConcat,
    jsNumberPart,
    jsBufferViewIndex,
    jsMakeGcShared,
    jsRegExp,
} from "../src/compiler/js-cpp-spelling.js";

test("the JavaScript spellings are bbl::js calls", () => {
    assert.equal(jsSameValue("a", "b"), "bbl::js::same_value(a, b)");
    assert.equal(jsStringLength("s"), "bbl::js::string_length(s)");
    assert.equal(jsNumberToString("x"), "bbl::js::number_to_string(x)");
    assert.equal(jsNumberAt("a", "i"), "bbl::js::number_at(a, i)");
    assert.equal(
        jsTypedArraySet("a", "b", "2"),
        "bbl::js::typed_array_set(a, b, 2)",
    );
    assert.equal(
        jsArrayFromIterable("double", "xs"),
        "bbl::js::array_from_iterable<double>(xs)",
    );
    assert.equal(
        jsArrayFromIterable("double", "xs", "fn"),
        "bbl::js::array_from_iterable<double>(xs, fn)",
    );
    assert.equal(jsArrayJoin("xs", "sep"), "bbl::js::array_join(xs, sep)");
    assert.equal(
        jsStringPositionSearch("string_index_of", "s", "sub"),
        "bbl::js::string_index_of(s, sub)",
    );
    assert.equal(
        jsStringPositionSearch("string_last_index_of", "s", "sub", "3"),
        "bbl::js::string_last_index_of(s, sub, 3)",
    );
    assert.equal(jsNumberTruthy("n"), "bbl::js::number_truthy(n)");
    assert.equal(jsStringArraySort("xs"), "bbl::js::string_array_sort(xs)");
    assert.equal(jsToUint8("v"), "bbl::js::to_uint8(v)");
    assert.equal(jsPresentPointee("p"), "bbl::js::present_pointee(p)");
    assert.equal(
        jsNamedError('"TypeError"', '"bad"'),
        'bbl::js::NamedError("TypeError", "bad")',
    );
    assert.equal(jsConcat(["a", "b"]), "bbl::js::concat(a, b)");
    assert.equal(jsNumberPart("n"), "bbl::js::NumberPart(n)");
    assert.equal(jsBufferViewIndex("i"), "bbl::js::buffer_view_index(i)");
    assert.equal(jsMakeGcShared("Foo"), "bbl::js::make_gc_shared<Foo>()");
    assert.equal(
        jsRegExp('"a"', true, false),
        'bbl::js::RegExp("a", true, false)',
    );
});
