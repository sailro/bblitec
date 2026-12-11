#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_encoding.hpp>
#include <cstdint>
#include <iterator>
#include <span>
#include <string>
#include <vector>

namespace bbl::js {
namespace search_params_detail {
/** A hexadecimal digit's value, or -1. */
[[nodiscard]] inline int hex_digit(char c) {
    const int digit = radix_digit(c);
    return digit < 16 ? digit : -1;
}

inline std::string decode(std::string_view input) {
    std::string bytes;
    for (std::size_t i = 0; i < input.size(); ++i) {
        if (input[i] == '+')
            bytes.push_back(' ');
        else if (input[i] == '%' && i + 2 < input.size() && hex_digit(input[i + 1]) >= 0 &&
                 hex_digit(input[i + 2]) >= 0) {
            bytes.push_back(
                static_cast<char>(16 * hex_digit(input[i + 1]) + hex_digit(input[i + 2])));
            i += 2;
        } else
            bytes.push_back(input[i]);
    }
    return decode_utf8(bytes);
}

inline void append_percent_encoded(std::string& output, unsigned char byte) {
    constexpr char hex[] = "0123456789ABCDEF";
    output.push_back('%');
    output.push_back(hex[byte >> 4]);
    output.push_back(hex[byte & 15]);
}

inline std::string encode(std::string_view input) {
    std::string output;
    for (const unsigned char byte : input) {
        if (byte == ' ')
            output.push_back('+');
        else if ((byte >= 'a' && byte <= 'z') || (byte >= 'A' && byte <= 'Z') ||
                 (byte >= '0' && byte <= '9') || byte == '*' || byte == '-' || byte == '.' ||
                 byte == '_')
            output.push_back(static_cast<char>(byte));
        else
            append_percent_encoded(output, byte);
    }
    return output;
}
} // namespace search_params_detail

namespace uri_detail {
/** The characters `encodeURI` leaves and `decodeURI` keeps escaped: uriReserved and '#'. */
constexpr std::string_view reserved = ";/?:@&=+$,#";

/** ECMAScript Encode: UTF-8 octets outside the unescaped set; unpaired surrogates throw. */
inline std::string encode(std::string_view input, std::string_view extra_unescaped) {
    const auto text = scalar_string(input, true);
    std::string output;
    for (const unsigned char byte : text) {
        if ((byte >= 'a' && byte <= 'z') || (byte >= 'A' && byte <= 'Z') ||
            (byte >= '0' && byte <= '9') ||
            std::string_view("-_.!~*'()").find(byte) != std::string_view::npos ||
            extra_unescaped.find(byte) != std::string_view::npos)
            output.push_back(static_cast<char>(byte));
        else
            search_params_detail::append_percent_encoded(output, byte);
    }
    return output;
}

/**
 * ECMAScript Decode: each escape sequence of one UTF-8 encoded code point
 * becomes that code point; an escaped ASCII character in `preserved` keeps
 * its escape. A malformed escape or encoding throws URIError.
 */
inline std::string decode(std::string_view input, std::string_view preserved) {
    const auto malformed = [] { return NamedError("URIError", "URI malformed"); };
    // The octet escaped at `index`, which must be a '%' and two hex digits.
    const auto octet = [&](std::size_t index) -> unsigned {
        if (index + 2 >= input.size() || input[index] != '%')
            throw malformed();
        const int high = search_params_detail::hex_digit(input[index + 1]),
                  low = search_params_detail::hex_digit(input[index + 2]);
        if (high < 0 || low < 0)
            throw malformed();
        return static_cast<unsigned>(high * 16 + low);
    };
    std::string output;
    output.reserve(input.size());
    for (std::size_t index = 0; index < input.size();) {
        if (input[index] != '%') {
            output.push_back(input[index++]);
            continue;
        }
        const unsigned lead = octet(index);
        if (lead < 0x80u) {
            if (preserved.find(static_cast<char>(lead)) != std::string_view::npos)
                output.append(input.substr(index, 3));
            else
                output.push_back(static_cast<char>(lead));
            index += 3;
            continue;
        }
        const unsigned count = lead >= 0xf0u   ? (lead >= 0xf8u ? 0u : 4u)
                               : lead >= 0xe0u ? 3u
                               : lead >= 0xc0u ? 2u
                                               : 0u;
        if (count == 0)
            throw malformed();
        std::string octets(1, static_cast<char>(lead));
        for (unsigned position = 1; position < count; ++position) {
            const unsigned continuation = octet(index + 3 * position);
            if ((continuation & 0xc0u) != 0x80u)
                throw malformed();
            octets.push_back(static_cast<char>(continuation));
        }
        if (!decode_utf8(octets, true))
            throw malformed();
        output += octets;
        index += 3 * count;
    }
    return output;
}
} // namespace uri_detail

/** ECMAScript component encoding uses UTF-8 and rejects unpaired UTF-16 surrogates. */
inline std::string encode_uri_component(std::string_view input) {
    return uri_detail::encode(input, {});
}

/** `encodeURI`: as the component encoding, but URI reserved characters and '#' stay. */
inline std::string encode_uri(std::string_view input) {
    return uri_detail::encode(input, uri_detail::reserved);
}

inline std::string decode_uri_component(std::string_view input) {
    return uri_detail::decode(input, {});
}

/** `decodeURI`: escapes of URI reserved characters and '#' remain escaped. */
inline std::string decode_uri(std::string_view input) {
    return uri_detail::decode(input, uri_detail::reserved);
}

/** RFC 4648 base64 of `bytes`, padded. */
inline std::string bytes_to_base64(std::span<const std::uint8_t> bytes) {
    constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string output;
    output.reserve((bytes.size() + 2) / 3 * 4);
    for (std::size_t index = 0; index < bytes.size(); index += 3) {
        const std::size_t count = std::min<std::size_t>(3, bytes.size() - index);
        std::uint32_t chunk = 0;
        for (std::size_t offset = 0; offset < 3; ++offset)
            chunk = (chunk << 8) | (offset < count ? bytes[index + offset] : 0u);
        for (std::size_t digit = 0; digit < 4; ++digit)
            output.push_back(digit <= count ? alphabet[(chunk >> (18 - 6 * digit)) & 63] : '=');
    }
    return output;
}

/** `btoa(data)`: base64 of each UTF-16 unit as one byte; a unit above 0xFF is an InvalidCharacterError. */
inline std::string string_to_base64(const std::string& input) {
    const auto units = string_code_units(input);
    std::vector<std::uint8_t> bytes;
    bytes.reserve(units.size());
    for (const char16_t unit : units) {
        if (unit > 0xFF)
            throw NamedError(
                "InvalidCharacterError",
                "The string to be encoded contains characters outside of the Latin1 range.");
        bytes.push_back(static_cast<std::uint8_t>(unit));
    }
    return bytes_to_base64(bytes);
}

/** Forgiving-base64 decode into raw bytes, or an InvalidCharacterError. */
inline std::vector<std::uint8_t> base64_to_bytes(std::string_view input) {
    const auto invalid = [] {
        return NamedError("InvalidCharacterError",
                          "The string to be decoded is not correctly encoded.");
    };
    std::string data;
    data.reserve(input.size());
    for (const char ch : input) {
        const auto byte = static_cast<unsigned char>(ch);
        if (byte != 0x09 && byte != 0x0A && byte != 0x0C && byte != 0x0D && byte != 0x20)
            data.push_back(ch);
    }
    if (data.size() % 4 == 0 && !data.empty() && data.back() == '=') {
        data.pop_back();
        if (!data.empty() && data.back() == '=')
            data.pop_back();
    }
    if (data.size() % 4 == 1)
        throw invalid();
    std::vector<std::uint8_t> output;
    output.reserve(data.size() * 3 / 4);
    std::uint32_t buffer = 0;
    int bits = 0;
    for (const char ch : data) {
        std::uint32_t value = 0;
        if (ch >= 'A' && ch <= 'Z')
            value = static_cast<std::uint32_t>(ch - 'A');
        else if (ch >= 'a' && ch <= 'z')
            value = static_cast<std::uint32_t>(ch - 'a' + 26);
        else if (ch >= '0' && ch <= '9')
            value = static_cast<std::uint32_t>(ch - '0' + 52);
        else if (ch == '+')
            value = 62;
        else if (ch == '/')
            value = 63;
        else
            throw invalid();
        buffer = ((buffer << 6) | value) & 0xFFFFFFu;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            output.push_back(static_cast<std::uint8_t>((buffer >> bits) & 0xFFu));
        }
    }
    return output;
}

/** `atob(data)`: forgiving-base64 decode, each byte one UTF-16 unit, or an InvalidCharacterError. */
inline std::string string_from_base64(const std::string& input) {
    const auto bytes = base64_to_bytes(input);
    std::u16string output;
    output.reserve(bytes.size());
    for (const std::uint8_t byte : bytes)
        output.push_back(static_cast<char16_t>(byte));
    return string_from_code_units(output);
}

/**
 * String-initialized URLSearchParams retain the ordered query list across aliases. A URL's
 * query object carries the URL's update steps, which a mutation runs with the serialized list.
 */
class SearchParams {
    using Entries = std::vector<std::pair<std::string, std::string>>;
    struct State {
        Entries entries;
        /** The owning URL's "update steps"; absent for a standalone object. */
        std::function<void(const std::string&)> update;
    };
    std::shared_ptr<State> entries_;

    static Entries parse(std::string_view input) {
        const auto text = usv_string(input);
        std::string_view remaining(text);
        Entries entries;
        while (!remaining.empty()) {
            const auto end = remaining.find('&');
            const auto field = remaining.substr(0, end);
            if (!field.empty()) {
                const auto equals = field.find('=');
                entries.emplace_back(search_params_detail::decode(field.substr(0, equals)),
                                     equals == std::string_view::npos
                                         ? ""
                                         : search_params_detail::decode(field.substr(equals + 1)));
            }
            if (end == std::string_view::npos)
                break;
            remaining.remove_prefix(end + 1);
        }
        return entries;
    }

public:
    SearchParams() = default;
    explicit SearchParams(const std::string& input) : entries_(std::make_shared<State>()) {
        std::string_view text(input);
        if (text.starts_with('?'))
            text.remove_prefix(1);
        entries_->entries = parse(text);
    }
    /**
     * A record initializer's own properties in order, each a two-string pair
     * appended as USVStrings (the constructor's record step).
     */
    template <class Pairs> [[nodiscard]] static SearchParams from_pairs(const Pairs& pairs) {
        SearchParams params;
        params.entries_ = std::make_shared<State>();
        for (const auto& pair : pairs) {
            auto item = std::begin(pair);
            const std::string_view name = *item;
            const std::string_view value = *++item;
            params.entries_->entries.emplace_back(usv_string(name), usv_string(value));
        }
        return params;
    }
    /** A URL's query object: `query` without its '?', and the URL's update steps. */
    [[nodiscard]] static SearchParams for_url(std::string_view query,
                                              std::function<void(const std::string&)> update) {
        SearchParams params;
        params.entries_ = std::make_shared<State>(State{parse(query), std::move(update)});
        return params;
    }
    /** The URL's query changed (`search`, `href`): its object takes the parsed list. */
    void replace_query(std::string_view query) const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        entries_->entries = parse(query);
    }
    const void* get() const noexcept { return entries_.get(); }
    explicit operator bool() const noexcept { return static_cast<bool>(entries_); }
    bool operator==(const SearchParams& other) const noexcept { return entries_ == other.entries_; }
    void gc_trace(const TraceVisitor& visitor) const { visitor(entries_); }
    Nullable<std::string> get(const std::string& key) const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        const auto name = usv_string(key);
        for (const auto& [candidate, value] : entries_->entries)
            if (candidate == name)
                return value;
        return std::nullopt;
    }
    /** The current list's entry at `index`, or null past its end: one iterator step. */
    [[nodiscard]] const std::pair<std::string, std::string>* entry_at(std::size_t index) const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        return index < entries_->entries.size() ? &entries_->entries[index] : nullptr;
    }
    bool has(const std::string& key) const { return get(key).has_value(); }
    bool has(const std::string& key, const std::string& value) const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        const auto name = usv_string(key), expected = usv_string(value);
        return std::any_of(
            entries_->entries.begin(), entries_->entries.end(),
            [&](const auto& item) { return item.first == name && item.second == expected; });
    }
    void set(const std::string& key, const std::string& value) const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        const auto name = usv_string(key);
        const auto replacement = usv_string(value);
        auto& entries = entries_->entries;
        auto first = std::find_if(entries.begin(), entries.end(),
                                  [&](const auto& item) { return item.first == name; });
        if (first == entries.end()) {
            entries.emplace_back(name, replacement);
        } else {
            first->second = replacement;
            entries.erase(std::remove_if(std::next(first), entries.end(),
                                         [&](const auto& item) { return item.first == name; }),
                          entries.end());
        }
        updated();
    }
    /** `delete(key)`: drops every entry named `key`. */
    void remove(const std::string& key) const { remove_entries(usv_string(key), std::nullopt); }
    /** `delete(key, value)`: drops the entries named `key` holding `value`. */
    void remove(const std::string& key, const std::string& value) const {
        remove_entries(usv_string(key), usv_string(value));
    }
    std::string to_string() const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        std::string result;
        for (const auto& [key, value] : entries_->entries) {
            if (!result.empty())
                result.push_back('&');
            result += search_params_detail::encode(key);
            result.push_back('=');
            result += search_params_detail::encode(value);
        }
        return result;
    }

private:
    void remove_entries(const std::string& name, const std::optional<std::string>& value) const {
        if (!entries_)
            throw std::runtime_error("URLSearchParams receiver is absent.");
        auto& entries = entries_->entries;
        entries.erase(std::remove_if(entries.begin(), entries.end(),
                                     [&](const auto& item) {
                                         return item.first == name &&
                                                (!value || item.second == *value);
                                     }),
                      entries.end());
        updated();
    }
    /** The owning URL's update steps run after every change. */
    void updated() const {
        if (entries_->update)
            entries_->update(to_string());
    }
};

/** A URLSearchParams iterator: an index into the list as it is at each step. */
template <typename Yield, MapPart Part> struct SearchParamsCursor {
    SearchParams params;
    std::size_t index = 0;
    Nullable<Yield> operator()() {
        const auto* entry = params.entry_at(index);
        if (!entry)
            return {};
        ++index;
        return map_part_yielded<Yield, Part>(entry->first, entry->second);
    }
    void gc_trace(const TraceVisitor& visitor) const { visitor(params); }
};

template <typename Yield, MapPart Part>
[[nodiscard]] Iterator<Yield> search_params_iterator(const SearchParams& params) {
    if (!params)
        throw std::runtime_error("URLSearchParams receiver is absent.");
    return Iterator<Yield>(SearchParamsCursor<Yield, Part>{params, 0});
}
} // namespace bbl::js
