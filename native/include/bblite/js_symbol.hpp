#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_realm_state.hpp>

#include <atomic>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>

namespace bbl::js {

/**
 * A JavaScript Symbol: a unique identity with an optional description. Copies
 * share the identity; two symbols are equal only when they are the same one.
 * A property it keys is held under `key()`, a text no JavaScript string is:
 * it starts with a byte UTF-8 never holds.
 */
class Symbol {
public:
    Symbol() = default;
    [[nodiscard]] static Symbol create(Nullable<std::string> description) {
        static std::atomic<std::uint64_t> made{0};
        Symbol symbol;
        symbol.data_ = std::make_shared<const Data>(
            Data{std::move(description),
                 key_mark + std::to_string(made.fetch_add(1, std::memory_order_relaxed))});
        return symbol;
    }
    /** `Symbol.iterator`, whose properties are held under the compiler's name for it. */
    [[nodiscard]] static Symbol iterator() {
        static const std::shared_ptr<const Data> data =
            std::make_shared<const Data>(Data{std::string("Symbol.iterator"), "@@iterator"});
        Symbol symbol;
        symbol.data_ = data;
        return symbol;
    }
    /** `Symbol.for(key)`: the realm's registered symbol for a key. */
    [[nodiscard]] static Symbol registered(const std::string& key) {
        auto& registry = registered_symbols();
        const auto found = registry.find(key);
        if (found != registry.end())
            return found->second;
        Symbol symbol = create(Nullable<std::string>(key));
        registry.emplace(key, symbol);
        return symbol;
    }
    /** `Symbol.keyFor(symbol)`: its registry key, or undefined for another symbol. */
    [[nodiscard]] Nullable<std::string> registry_key() const {
        for (const auto& [key, symbol] : registered_symbols()) {
            if (symbol == *this)
                return key;
        }
        return std::nullopt;
    }
    [[nodiscard]] Nullable<std::string> description() const { return data().description; }
    /** `Symbol.prototype.toString`: `Symbol(description)`. */
    [[nodiscard]] std::string to_string() const {
        const auto& text = data().description;
        return "Symbol(" + (text.has_value() ? *text : std::string()) + ")";
    }
    /** The text its properties are held under. */
    [[nodiscard]] const std::string& key() const { return data().key; }
    /** Whether a property's key is a symbol's (`key`). */
    [[nodiscard]] static bool is_key(std::string_view key) noexcept {
        return key.starts_with(key_mark);
    }
    [[nodiscard]] const void* identity() const noexcept { return data_.get(); }
    friend bool operator==(const Symbol& left, const Symbol& right) noexcept {
        return left.data_ == right.data_;
    }

private:
    static constexpr char key_mark = '\xFF';
    struct Data {
        Nullable<std::string> description;
        std::string key;
    };
    [[nodiscard]] const Data& data() const {
        if (!data_)
            throw std::runtime_error("A symbol binding read before its assignment.");
        return *data_;
    }
    struct Registry {
        std::unordered_map<std::string, Symbol> symbols;
    };
    static std::unordered_map<std::string, Symbol>& registered_symbols() {
        return realm_scratch<Registry>().symbols;
    }
    std::shared_ptr<const Data> data_;
};

} // namespace bbl::js

template <> struct std::hash<bbl::js::Symbol> {
    std::size_t operator()(const bbl::js::Symbol& symbol) const noexcept {
        return std::hash<const void*>{}(symbol.identity());
    }
};
