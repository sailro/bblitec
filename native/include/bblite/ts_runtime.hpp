#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_json.hpp>

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#ifndef JSON_USE_IMPLICIT_CONVERSIONS
#define JSON_USE_IMPLICIT_CONVERSIONS 0
#endif
#include <nlohmann/json.hpp>

namespace bbl::ts {

namespace detail {
class JsonParser;
}

using ArrayBuffer = js::ArrayBuffer;
using Uint8Array = js::U8Array;
using DataView = js::DataView;

class TextDecoder {
public:
    [[nodiscard]] std::string decode(const Uint8Array& bytes) const {
        return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.length());
    }
};

class JsonValue {
public:
    using Array = std::vector<JsonValue>;

    /**
     * Contiguous sorted key-value store matching `std::map<std::string, JsonValue, std::less<>>`
     * lookup and sorted-key iteration semantics without per-entry heap node allocations.
     */
    class Object {
    public:
        using value_type = std::pair<std::string, JsonValue>;
        using iterator = std::vector<value_type>::iterator;
        using const_iterator = std::vector<value_type>::const_iterator;

        Object();
        Object(const Object&);
        Object(Object&&) noexcept;
        Object& operator=(const Object&);
        Object& operator=(Object&&) noexcept;
        ~Object();

        [[nodiscard]] iterator begin() noexcept;
        [[nodiscard]] iterator end() noexcept;
        [[nodiscard]] const_iterator begin() const noexcept;
        [[nodiscard]] const_iterator end() const noexcept;
        [[nodiscard]] const_iterator cbegin() const noexcept;
        [[nodiscard]] const_iterator cend() const noexcept;
        [[nodiscard]] std::size_t size() const noexcept;
        [[nodiscard]] bool empty() const noexcept;
        void reserve(std::size_t capacity);

        [[nodiscard]] const_iterator find(std::string_view key) const noexcept;
        [[nodiscard]] bool contains(std::string_view key) const noexcept;
        [[nodiscard]] std::size_t count(std::string_view key) const noexcept;
        [[nodiscard]] const JsonValue& at(std::string_view key) const;
        std::pair<iterator, bool> emplace(std::string key, JsonValue value);

        friend bool operator==(const Object& left, const Object& right);

    private:
        friend class JsonValue;
        friend class detail::JsonParser;

        void push_unsorted(std::string key, JsonValue value);
        void finalize();

        std::vector<value_type> entries_;
    };

    using Storage = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;

    JsonValue() : storage_(nullptr) {}
    explicit JsonValue(Storage storage) : storage_(std::move(storage)) {}

    [[nodiscard]] const Object& as_object() const { return require<Object>("object"); }
    [[nodiscard]] const Array& as_array() const { return require<Array>("array"); }
    [[nodiscard]] const std::string& as_string() const { return require<std::string>("string"); }
    [[nodiscard]] double as_number() const { return require<double>("number"); }
    [[nodiscard]] bool as_boolean() const { return require<bool>("boolean"); }
    [[nodiscard]] bool is_null() const { return std::holds_alternative<std::nullptr_t>(storage_); }
    [[nodiscard]] bool is_number() const { return std::holds_alternative<double>(storage_); }
    [[nodiscard]] bool is_boolean() const { return std::holds_alternative<bool>(storage_); }
    [[nodiscard]] bool is_string() const { return std::holds_alternative<std::string>(storage_); }
    [[nodiscard]] bool is_array() const { return std::holds_alternative<Array>(storage_); }
    [[nodiscard]] bool is_object() const { return std::holds_alternative<Object>(storage_); }
    [[nodiscard]] std::string stringify() const {
        js::JsonWriter writer;
        write_json(writer);
        return writer.take();
    }
    [[nodiscard]] bool truthy() const {
        if (const auto* value = std::get_if<bool>(&storage_))
            return *value;
        if (const auto* value = std::get_if<double>(&storage_))
            return *value != 0 && !std::isnan(*value);
        if (const auto* value = std::get_if<std::string>(&storage_))
            return !value->empty();
        return !is_null();
    }

    friend bool operator==(const JsonValue& left, const JsonValue& right);

    static JsonValue from_native(const nlohmann::json& value);

private:
    void write_json(js::JsonWriter& writer) const;

    template <typename T> [[nodiscard]] const T& require(const char* expected) const {
        const T* value = std::get_if<T>(&storage_);
        if (!value)
            throw std::runtime_error(std::string("Expected JSON ") + expected + ".");
        return *value;
    }

    Storage storage_;
};

inline JsonValue::Object::Object() = default;
inline JsonValue::Object::Object(const Object&) = default;
inline JsonValue::Object::Object(Object&&) noexcept = default;
inline JsonValue::Object& JsonValue::Object::operator=(const Object&) = default;
inline JsonValue::Object& JsonValue::Object::operator=(Object&&) noexcept = default;
inline JsonValue::Object::~Object() = default;

inline JsonValue::Object::iterator JsonValue::Object::begin() noexcept { return entries_.begin(); }
inline JsonValue::Object::iterator JsonValue::Object::end() noexcept { return entries_.end(); }
inline JsonValue::Object::const_iterator JsonValue::Object::begin() const noexcept {
    return entries_.begin();
}
inline JsonValue::Object::const_iterator JsonValue::Object::end() const noexcept {
    return entries_.end();
}
inline JsonValue::Object::const_iterator JsonValue::Object::cbegin() const noexcept {
    return entries_.cbegin();
}
inline JsonValue::Object::const_iterator JsonValue::Object::cend() const noexcept {
    return entries_.cend();
}
inline std::size_t JsonValue::Object::size() const noexcept { return entries_.size(); }
inline bool JsonValue::Object::empty() const noexcept { return entries_.empty(); }
inline void JsonValue::Object::reserve(std::size_t capacity) { entries_.reserve(capacity); }

inline JsonValue::Object::const_iterator
JsonValue::Object::find(std::string_view key) const noexcept {
    if (entries_.size() <= 8u) {
        for (auto it = entries_.begin(); it != entries_.end(); ++it) {
            if (it->first == key)
                return it;
        }
        return entries_.end();
    }
    const auto it = std::lower_bound(
        entries_.begin(), entries_.end(), key,
        [](const value_type& entry, std::string_view target) noexcept {
            return entry.first < target;
        });
    if (it != entries_.end() && it->first == key)
        return it;
    return entries_.end();
}

inline bool JsonValue::Object::contains(std::string_view key) const noexcept {
    return find(key) != entries_.end();
}

inline std::size_t JsonValue::Object::count(std::string_view key) const noexcept {
    return contains(key) ? 1u : 0u;
}

inline const JsonValue& JsonValue::Object::at(std::string_view key) const {
    const auto found = find(key);
    if (found == entries_.end())
        throw std::out_of_range("JsonValue::Object missing key '" + std::string(key) + "'.");
    return found->second;
}

inline std::pair<JsonValue::Object::iterator, bool>
JsonValue::Object::emplace(std::string key, JsonValue value) {
    const auto it = std::lower_bound(
        entries_.begin(), entries_.end(), std::string_view(key),
        [](const value_type& entry, std::string_view target) noexcept {
            return entry.first < target;
        });
    if (it != entries_.end() && it->first == key)
        return {it, false};
    return {entries_.emplace(it, std::move(key), std::move(value)), true};
}

inline void JsonValue::Object::push_unsorted(std::string key, JsonValue value) {
    entries_.emplace_back(std::move(key), std::move(value));
}

inline void JsonValue::Object::finalize() {
    if (entries_.size() <= 1u)
        return;
    // Fast path: check if already strictly sorted (common in glTF JSON).
    bool strictly_sorted = true;
    for (std::size_t i = 1; i < entries_.size(); ++i) {
        if (!(entries_[i - 1].first < entries_[i].first)) {
            strictly_sorted = false;
            break;
        }
    }
    if (strictly_sorted)
        return;
    std::stable_sort(entries_.begin(), entries_.end(),
                     [](const value_type& a, const value_type& b) noexcept {
                         return a.first < b.first;
                     });
    std::size_t write = 0;
    for (std::size_t read = 0; read < entries_.size(); ++read) {
        if (read + 1 < entries_.size() && entries_[read].first == entries_[read + 1].first)
            continue;
        if (write != read)
            entries_[write] = std::move(entries_[read]);
        ++write;
    }
    entries_.resize(write);
}

inline bool operator==(const JsonValue::Object& left, const JsonValue::Object& right) {
    return left.entries_ == right.entries_;
}

inline bool operator==(const JsonValue& left, const JsonValue& right) {
    return left.storage_ == right.storage_;
}

inline JsonValue JsonValue::from_native(const nlohmann::json& value) {
    if (value.is_null())
        return JsonValue();
    if (value.is_boolean())
        return JsonValue(Storage{value.get<bool>()});
    if (value.is_number())
        return JsonValue(Storage{value.get<double>()});
    if (value.is_string())
        return JsonValue(Storage{value.get<std::string>()});
    if (value.is_array()) {
        Array result;
        result.reserve(value.size());
        for (const nlohmann::json& element : value)
            result.push_back(from_native(element));
        return JsonValue(Storage{std::move(result)});
    }
    if (value.is_object()) {
        Object result;
        result.reserve(value.size());
        for (auto iterator = value.begin(); iterator != value.end(); ++iterator) {
            result.push_unsorted(iterator.key(), from_native(iterator.value()));
        }
        result.finalize();
        return JsonValue(Storage{std::move(result)});
    }
    throw std::runtime_error("Unsupported JSON value kind.");
}

inline void JsonValue::write_json(js::JsonWriter& writer) const {
    if (is_null())
        writer.null_value();
    else if (is_boolean())
        writer.boolean(as_boolean());
    else if (is_number())
        writer.number(as_number());
    else if (is_string())
        writer.string(as_string());
    else if (is_array()) {
        writer.begin_array();
        for (const auto& value : as_array())
            value.write_json(writer);
        writer.end_array();
    } else {
        writer.begin_object();
        for (const auto& [key, value] : as_object()) {
            writer.key(key);
            value.write_json(writer);
        }
        writer.end_object();
    }
}

namespace detail {

/** Self-contained RFC-8259 recursive-descent parser constructing `JsonValue` directly. */
class JsonParser {
public:
    static constexpr std::size_t kMaxDepth = 512;

    explicit JsonParser(std::string_view input) noexcept
        : data_(input.data()), cur_(input.data()), end_(input.data() + input.size()) {}

    [[nodiscard]] JsonValue parse() {
        skip_ws();
        if (cur_ == end_)
            fail("unexpected end of input");
        JsonValue root = parse_value(0);
        skip_ws();
        if (cur_ != end_)
            fail("unexpected trailing token");
        return root;
    }

private:
    [[noreturn]] void fail(const char* message) const {
        const std::size_t offset = static_cast<std::size_t>(cur_ - data_);
        throw std::runtime_error(std::string("JSON parse error at byte ") +
                                 std::to_string(offset) + ": " + message + ".");
    }

    static bool is_digit(char c) noexcept { return c >= '0' && c <= '9'; }

    void skip_ws() noexcept {
        while (cur_ < end_) {
            const char c = *cur_;
            if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
                ++cur_;
            } else {
                break;
            }
        }
    }

    void expect_literal(const char* literal, std::size_t length) {
        if (static_cast<std::size_t>(end_ - cur_) < length ||
            std::memcmp(cur_, literal, length) != 0) {
            fail("invalid literal");
        }
        cur_ += length;
    }

    void validate_utf8_sequence() {
        const auto b0 = static_cast<unsigned char>(*cur_);
        if (b0 >= 0xC2u && b0 <= 0xDFu) {
            if (static_cast<std::size_t>(end_ - cur_) < 2u)
                fail("truncated UTF-8 sequence");
            const auto b1 = static_cast<unsigned char>(cur_[1]);
            if ((b1 & 0xC0u) != 0x80u)
                fail("invalid UTF-8 continuation byte");
            cur_ += 2;
            return;
        }
        if (b0 >= 0xE0u && b0 <= 0xEFu) {
            if (static_cast<std::size_t>(end_ - cur_) < 3u)
                fail("truncated UTF-8 sequence");
            const auto b1 = static_cast<unsigned char>(cur_[1]);
            const auto b2 = static_cast<unsigned char>(cur_[2]);
            if ((b0 == 0xE0u && (b1 < 0xA0u || b1 > 0xBFu)) ||
                (b0 == 0xEDu && (b1 < 0x80u || b1 > 0x9Fu)) ||
                (b0 != 0xE0u && b0 != 0xEDu && (b1 & 0xC0u) != 0x80u) || (b2 & 0xC0u) != 0x80u) {
                fail("invalid UTF-8 sequence");
            }
            cur_ += 3;
            return;
        }
        if (b0 >= 0xF0u && b0 <= 0xF4u) {
            if (static_cast<std::size_t>(end_ - cur_) < 4u)
                fail("truncated UTF-8 sequence");
            const auto b1 = static_cast<unsigned char>(cur_[1]);
            const auto b2 = static_cast<unsigned char>(cur_[2]);
            const auto b3 = static_cast<unsigned char>(cur_[3]);
            if ((b0 == 0xF0u && (b1 < 0x90u || b1 > 0xBFu)) ||
                (b0 == 0xF4u && (b1 < 0x80u || b1 > 0x8Fu)) ||
                (b0 != 0xF0u && b0 != 0xF4u && (b1 & 0xC0u) != 0x80u) || (b2 & 0xC0u) != 0x80u ||
                (b3 & 0xC0u) != 0x80u) {
                fail("invalid UTF-8 sequence");
            }
            cur_ += 4;
            return;
        }
        fail("invalid UTF-8 lead byte");
    }

    std::uint32_t parse_hex4() {
        if (static_cast<std::size_t>(end_ - cur_) < 4u)
            fail("truncated unicode escape");
        std::uint32_t value = 0;
        for (int i = 0; i < 4; ++i) {
            const char c = *cur_++;
            std::uint32_t nibble = 0;
            if (c >= '0' && c <= '9')
                nibble = static_cast<std::uint32_t>(c - '0');
            else if (c >= 'a' && c <= 'f')
                nibble = static_cast<std::uint32_t>(10 + (c - 'a'));
            else if (c >= 'A' && c <= 'F')
                nibble = static_cast<std::uint32_t>(10 + (c - 'A'));
            else
                fail("invalid hex digit in unicode escape");
            value = (value << 4) | nibble;
        }
        return value;
    }

    static void append_utf8(std::string& out, std::uint32_t cp) {
        if (cp <= 0x7Fu) {
            out.push_back(static_cast<char>(cp));
        } else if (cp <= 0x7FFu) {
            out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
            out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
        } else if (cp <= 0xFFFFu) {
            out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
            out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
            out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
        } else {
            out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
            out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
            out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
            out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
        }
    }

    std::string parse_string() {
        ++cur_; // consume opening '"'
        const char* const start = cur_;
        while (cur_ < end_) {
            const auto byte = static_cast<unsigned char>(*cur_);
            if (byte == '"') {
                std::string result(start, static_cast<std::size_t>(cur_ - start));
                ++cur_;
                return result;
            }
            if (byte == '\\' || byte < 0x20u)
                break;
            if (byte >= 0x80u) {
                validate_utf8_sequence();
                continue;
            }
            ++cur_;
        }
        if (cur_ == end_)
            fail("unterminated string");
        if (static_cast<unsigned char>(*cur_) < 0x20u)
            fail("unescaped control character in string");

        std::string out(start, static_cast<std::size_t>(cur_ - start));
        for (;;) {
            const char* const chunk = cur_;
            while (cur_ < end_) {
                const auto byte = static_cast<unsigned char>(*cur_);
                if (byte == '"' || byte == '\\' || byte < 0x20u)
                    break;
                if (byte >= 0x80u) {
                    validate_utf8_sequence();
                    continue;
                }
                ++cur_;
            }
            if (cur_ > chunk)
                out.append(chunk, static_cast<std::size_t>(cur_ - chunk));
            if (cur_ == end_)
                fail("unterminated string");
            if (*cur_ == '"') {
                ++cur_;
                return out;
            }
            if (static_cast<unsigned char>(*cur_) < 0x20u)
                fail("unescaped control character in string");
            ++cur_; // consume '\'
            if (cur_ == end_)
                fail("unterminated escape sequence");
            const char escaped = *cur_++;
            switch (escaped) {
            case '"':
                out.push_back('"');
                break;
            case '\\':
                out.push_back('\\');
                break;
            case '/':
                out.push_back('/');
                break;
            case 'b':
                out.push_back('\b');
                break;
            case 'f':
                out.push_back('\f');
                break;
            case 'n':
                out.push_back('\n');
                break;
            case 'r':
                out.push_back('\r');
                break;
            case 't':
                out.push_back('\t');
                break;
            case 'u': {
                std::uint32_t cp = parse_hex4();
                if (cp >= 0xD800u && cp <= 0xDBFFu) {
                    if (static_cast<std::size_t>(end_ - cur_) < 6u || cur_[0] != '\\' ||
                        cur_[1] != 'u') {
                        fail("unpaired high surrogate");
                    }
                    cur_ += 2;
                    const std::uint32_t low = parse_hex4();
                    if (low < 0xDC00u || low > 0xDFFFu)
                        fail("invalid low surrogate");
                    cp = 0x10000u + (((cp - 0xD800u) << 10) | (low - 0xDC00u));
                } else if (cp >= 0xDC00u && cp <= 0xDFFFu) {
                    fail("unpaired low surrogate");
                }
                append_utf8(out, cp);
                break;
            }
            default:
                fail("invalid escape sequence");
            }
        }
    }

#if !defined(__APPLE__) && !defined(__ANDROID__)
    static bool is_underflow(const char* begin, const char* end) noexcept {
        const char* p = begin;
        if (p < end && *p == '-')
            ++p;
        bool seen_dot = false;
        std::int64_t sig_exp = 0;
        bool found_nonzero = false;
        while (p < end && *p != 'e' && *p != 'E') {
            if (*p == '.') {
                seen_dot = true;
            } else if (!found_nonzero) {
                if (*p != '0') {
                    found_nonzero = true;
                    if (seen_dot)
                        --sig_exp;
                } else if (seen_dot) {
                    --sig_exp;
                }
            } else if (!seen_dot) {
                ++sig_exp;
            }
            ++p;
        }
        if (!found_nonzero)
            return true;
        std::int64_t exp_val = 0;
        if (p < end && (*p == 'e' || *p == 'E')) {
            ++p;
            bool exp_neg = false;
            if (p < end && (*p == '+' || *p == '-')) {
                exp_neg = (*p == '-');
                ++p;
            }
            constexpr std::int64_t kClamp = 1'000'000'000LL;
            while (p < end) {
                if (exp_val < kClamp)
                    exp_val = exp_val * 10 + (*p - '0');
                ++p;
            }
            if (exp_neg)
                exp_val = -exp_val;
        }
        return (sig_exp + exp_val) < 0;
    }
#endif

    double parse_number() {
        const char* const start = cur_;
        const bool negative = (*cur_ == '-');
        if (negative)
            ++cur_;
        if (cur_ == end_)
            fail("invalid number");
        const char* const digits_start = cur_;
        if (*cur_ == '0') {
            ++cur_;
            if (cur_ < end_ && is_digit(*cur_))
                fail("leading zero in number");
        } else if (*cur_ >= '1' && *cur_ <= '9') {
            ++cur_;
            while (cur_ < end_ && is_digit(*cur_))
                ++cur_;
        } else {
            fail("invalid number");
        }
        bool has_frac = false;
        if (cur_ < end_ && *cur_ == '.') {
            has_frac = true;
            ++cur_;
            if (cur_ == end_ || !is_digit(*cur_))
                fail("invalid fraction in number");
            while (cur_ < end_ && is_digit(*cur_))
                ++cur_;
        }
        bool has_exp = false;
        if (cur_ < end_ && (*cur_ == 'e' || *cur_ == 'E')) {
            has_exp = true;
            ++cur_;
            if (cur_ < end_ && (*cur_ == '+' || *cur_ == '-'))
                ++cur_;
            if (cur_ == end_ || !is_digit(*cur_))
                fail("invalid exponent in number");
            while (cur_ < end_ && is_digit(*cur_))
                ++cur_;
        }
        if (!has_frac && !has_exp && static_cast<std::size_t>(cur_ - digits_start) <= 15u) {
            std::uint64_t acc = 0;
            for (const char* p = digits_start; p < cur_; ++p)
                acc = acc * 10u + static_cast<std::uint64_t>(*p - '0');
            const double value = static_cast<double>(acc);
            return negative ? -value : value;
        }
#if defined(__APPLE__) || defined(__ANDROID__)
        char stack_buf[64];
        std::string heap_buf;
        const std::size_t len = static_cast<std::size_t>(cur_ - start);
        const char* cstr = nullptr;
        if (len < sizeof(stack_buf)) {
            std::memcpy(stack_buf, start, len);
            stack_buf[len] = '\0';
            cstr = stack_buf;
        } else {
            heap_buf.assign(start, len);
            cstr = heap_buf.c_str();
        }
        char* end_ptr = nullptr;
        const double value = std::strtod(cstr, &end_ptr);
        if (end_ptr != cstr + len || !std::isfinite(value))
            fail("number out of range");
        return value;
#else
        double value = 0.0;
        const auto [ptr, ec] = std::from_chars(start, cur_, value);
        if (ec == std::errc::result_out_of_range) {
            if (is_underflow(start, cur_))
                return negative ? -0.0 : 0.0;
            fail("number out of range");
        }
        if (ec != std::errc{} || ptr != cur_ || !std::isfinite(value))
            fail("invalid number");
        return value;
#endif
    }

    JsonValue parse_object(std::size_t depth) {
        if (depth >= kMaxDepth)
            fail("maximum nesting depth exceeded");
        ++cur_; // consume '{'
        JsonValue::Object object;
        skip_ws();
        if (cur_ < end_ && *cur_ == '}') {
            ++cur_;
            return JsonValue(JsonValue::Storage{std::move(object)});
        }
        for (;;) {
            if (cur_ == end_ || *cur_ != '"')
                fail("expected string key in object");
            std::string key = parse_string();
            skip_ws();
            if (cur_ == end_ || *cur_ != ':')
                fail("expected ':' after object key");
            ++cur_;
            skip_ws();
            JsonValue value = parse_value(depth + 1);
            object.push_unsorted(std::move(key), std::move(value));
            skip_ws();
            if (cur_ == end_)
                fail("unterminated object");
            if (*cur_ == ',') {
                ++cur_;
                skip_ws();
                continue;
            }
            if (*cur_ == '}') {
                ++cur_;
                break;
            }
            fail("expected ',' or '}' in object");
        }
        object.finalize();
        return JsonValue(JsonValue::Storage{std::move(object)});
    }

    JsonValue parse_array(std::size_t depth) {
        if (depth >= kMaxDepth)
            fail("maximum nesting depth exceeded");
        ++cur_; // consume '['
        JsonValue::Array array;
        skip_ws();
        if (cur_ < end_ && *cur_ == ']') {
            ++cur_;
            return JsonValue(JsonValue::Storage{std::move(array)});
        }
        for (;;) {
            array.push_back(parse_value(depth + 1));
            skip_ws();
            if (cur_ == end_)
                fail("unterminated array");
            if (*cur_ == ',') {
                ++cur_;
                skip_ws();
                continue;
            }
            if (*cur_ == ']') {
                ++cur_;
                break;
            }
            fail("expected ',' or ']' in array");
        }
        return JsonValue(JsonValue::Storage{std::move(array)});
    }

    JsonValue parse_value(std::size_t depth) {
        if (cur_ == end_)
            fail("unexpected end of input");
        switch (*cur_) {
        case '{':
            return parse_object(depth);
        case '[':
            return parse_array(depth);
        case '"':
            return JsonValue(JsonValue::Storage{parse_string()});
        case 't':
            expect_literal("true", 4);
            return JsonValue(JsonValue::Storage{true});
        case 'f':
            expect_literal("false", 5);
            return JsonValue(JsonValue::Storage{false});
        case 'n':
            expect_literal("null", 4);
            return JsonValue();
        case '-':
        case '0':
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
        case '8':
        case '9':
            return JsonValue(JsonValue::Storage{parse_number()});
        default:
            fail("unexpected character");
        }
    }

    const char* data_;
    const char* cur_;
    const char* end_;
};

} // namespace detail

inline JsonValue json_parse(std::string_view text) { return detail::JsonParser(text).parse(); }

template <typename T> class Promise {
public:
    explicit Promise(T value) : value_(std::move(value)) {}
    T& value() { return value_; }

private:
    T value_;
};

template <typename T> T await(Promise<T> promise) { return std::move(promise.value()); }

} // namespace bbl::ts
