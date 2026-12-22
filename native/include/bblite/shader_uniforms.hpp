#pragma once

#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>

namespace bbl {

/**
 * The pin owns one independent Float32Array for every declared uniform. A
 * view's slot aliasing its source's shares the array and its revision
 * (`slot._v`), at the offset the view's own variant lays it out.
 */
struct ShaderUniformSlot {
    std::string name;
    std::string type;
    std::uint32_t offset = invalid_handle;
    js::F32Array value;
    std::shared_ptr<double> version = std::make_shared<double>(0.0);
};

/** `enableShaderUniformRangeUpdates`: the before-render callback each scene received. */
struct ShaderUniformRangeUpdates {
    std::vector<std::pair<std::weak_ptr<const SceneState>, js::Callback<void(double)>>> scenes;
};

struct ShaderUniformState {
    struct NameSlotEntry {
        std::uint64_t hash = 0;
        std::uint32_t slot = invalid_handle;
    };

    static constexpr std::uint64_t hash_name(std::string_view key) noexcept {
        return fnv1a_64(key);
    }

    std::vector<ShaderUniformSlot> slots;
    std::vector<NameSlotEntry> name_table;
    std::vector<std::uint32_t> offset_to_slot;
    double version = 0;
    double ubo_version = 0;
    std::shared_ptr<ShaderUniformRangeUpdates> range_updates;
    /** The numbers run-time creation options held, by uniform offset, which `uniformDecls` copies. */
    std::vector<std::pair<std::uint32_t, std::vector<double>>> creation_lanes;
    /** A view's source's slots, whose version its uploads also follow. */
    std::shared_ptr<const ShaderUniformState> source;

    void rebuild_indexes() {
        std::size_t cap = 16;
        while (cap < slots.size() * 2)
            cap <<= 1;
        name_table.assign(slots.empty() ? 0u : cap, NameSlotEntry{});
        const std::size_t mask = name_table.empty() ? 0u : name_table.size() - 1;
        std::uint32_t max_offset = 0;
        bool has_offset = false;
        for (std::size_t index = 0; index < slots.size(); ++index) {
            const std::string_view key = slots[index].name;
            const std::uint64_t h = hash_name(key);
            std::size_t pos = static_cast<std::size_t>(h) & mask;
            while (name_table[pos].slot != invalid_handle &&
                   !(name_table[pos].hash == h && slots[name_table[pos].slot].name == key))
                pos = (pos + 1) & mask;
            name_table[pos] = {h, static_cast<std::uint32_t>(index)};
            if (slots[index].offset != invalid_handle) {
                max_offset = std::max(max_offset, slots[index].offset);
                has_offset = true;
            }
        }
        offset_to_slot.assign(has_offset ? static_cast<std::size_t>(max_offset) + 1u : 0u,
                              invalid_handle);
        for (std::size_t index = 0; index < slots.size(); ++index) {
            if (slots[index].offset != invalid_handle)
                offset_to_slot[slots[index].offset] = static_cast<std::uint32_t>(index);
        }
    }

    ShaderUniformSlot* find_by_name_hashed(std::string_view name, std::uint64_t h) noexcept {
        if (name_table.empty())
            return nullptr;
        const std::size_t mask = name_table.size() - 1;
        std::size_t pos = static_cast<std::size_t>(h) & mask;
        while (true) {
            const NameSlotEntry& entry = name_table[pos];
            if (entry.slot == invalid_handle)
                return nullptr;
            if (entry.hash == h && slots[entry.slot].name == name)
                return &slots[entry.slot];
            pos = (pos + 1) & mask;
        }
    }

    ShaderUniformSlot* find_by_name(std::string_view name) noexcept {
        return find_by_name_hashed(name, hash_name(name));
    }

    ShaderUniformSlot* find_by_offset(std::uint32_t offset) noexcept {
        if (offset < offset_to_slot.size()) {
            const std::uint32_t index = offset_to_slot[offset];
            if (index != invalid_handle)
                return &slots[index];
        }
        return nullptr;
    }
};

/** `material._uniformVersion` as an upload reads it: a view's follows its own and its source's. */
inline double shader_uniform_version(const ShaderUniformState& state) {
    return state.source ? state.version + state.source->version : state.version;
}

/** Live aliases never invalidate this per-material serialized packet themselves. */
struct ShaderUniformUploadState {
    double version = -1;
    std::vector<std::int32_t> slot_versions;
};

using ShaderUniformRead = std::variant<double, js::F32Array>;

struct ShaderUniformInput {
    enum class Kind : std::uint8_t { scalar, f32, f32_bytes, f64, callback };
    Kind kind = Kind::scalar;
    std::size_t size_value = 0;
    double scalar_value = 0.0;
    const void* data = nullptr;
    double (*callback)(const void*, std::size_t) = nullptr;

    static constexpr ShaderUniformInput from_scalar(double value) noexcept {
        return {Kind::scalar, 1u, value, nullptr, nullptr};
    }
    static constexpr ShaderUniformInput from_f32(const float* values, std::size_t count) noexcept {
        return {Kind::f32, count, 0.0, values, nullptr};
    }
    static constexpr ShaderUniformInput from_f32_bytes(const std::uint8_t* bytes,
                                                       std::size_t count) noexcept {
        return {Kind::f32_bytes, count, 0.0, bytes, nullptr};
    }
    static constexpr ShaderUniformInput from_f64(const double* values, std::size_t count) noexcept {
        return {Kind::f64, count, 0.0, values, nullptr};
    }
    static constexpr ShaderUniformInput from_callback(const void* context, std::size_t count,
                                                      double (*read)(const void*,
                                                                     std::size_t)) noexcept {
        return {Kind::callback, count, 0.0, context, read};
    }

    std::size_t size() const noexcept { return size_value; }
    double load(std::size_t index) const {
        switch (kind) {
        case Kind::scalar:
            return scalar_value;
        case Kind::f32:
            return static_cast<double>(static_cast<const float*>(data)[index]);
        case Kind::f32_bytes: {
            float lane = 0.0f;
            std::memcpy(&lane, static_cast<const std::uint8_t*>(data) + index * sizeof(float),
                        sizeof(float));
            return static_cast<double>(lane);
        }
        case Kind::f64:
            return static_cast<const double*>(data)[index];
        case Kind::callback:
            return callback(data, index);
        }
        return 0.0;
    }
};

/**
 * Direct f32/f32-view/scalar/f64 fast path for `set_shader_uniform_slot`: avoids
 * per-lane `ShaderUniformInput::load` dispatch, `math_fround` on already-f32 lanes,
 * and bounds-checked `TypedArray::load`/`store` while preserving exact IEEE-754 `!=`
 * change detection (`-0.0 == +0.0`, `NaN != NaN`) and version increments.
 * Returns true if handled (written or unchanged), false to fall back.
 */
inline bool try_write_shader_uniform_fast(ShaderUniformState& state, ShaderUniformSlot& slot,
                                          const ShaderUniformInput& input) noexcept {
    if (!slot.value.owns_elements())
        return false;
    const std::size_t count = slot.value.size();
    if (input.size() != count)
        return false;
    float* dst = slot.value.owned_data();
    bool changed = false;
    const auto write_lanes = [](float* d, std::size_t n, auto read_lane) noexcept {
        bool any = false;
        for (std::size_t i = 0; i < n; ++i) {
            const float dv = d[i];
            const float sv = read_lane(i);
            const bool ne = dv != sv;
            any |= ne;
            d[i] = ne ? sv : dv;
        }
        return any;
    };
    if (input.kind == ShaderUniformInput::Kind::f32) {
        const auto* src = static_cast<const float*>(input.data);
        if (dst != src) {
            const auto write_disjoint = [&](float* __restrict d, const float* __restrict s,
                                            std::size_t n) noexcept {
                return write_lanes(d, n, [s](std::size_t i) noexcept { return s[i]; });
            };
            changed = write_disjoint(dst, src, count);
        } else {
            // Identical buffer: a NaN lane still evaluates `d != d` as true and bumps versions.
            for (std::size_t i = 0; i < count; ++i)
                changed |= (dst[i] != src[i]);
        }
    } else if (input.kind == ShaderUniformInput::Kind::f32_bytes) {
        const auto* src = static_cast<const std::uint8_t*>(input.data);
        changed = write_lanes(dst, count, [src](std::size_t i) noexcept {
            float sv = 0.0f;
            std::memcpy(&sv, src + i * sizeof(float), sizeof(float));
            return sv;
        });
    } else if (input.kind == ShaderUniformInput::Kind::scalar) {
        const float v = js::fround_f32(input.scalar_value);
        if (dst[0] != v) {
            dst[0] = v;
            changed = true;
        }
    } else if (input.kind == ShaderUniformInput::Kind::f64) {
        const auto* src = static_cast<const double*>(input.data);
        for (std::size_t i = 0; i < count; ++i) {
            const float v = js::fround_f32(src[i]);
            if (dst[i] != v) {
                dst[i] = v;
                changed = true;
            }
        }
    } else {
        return false;
    }
    if (changed) {
        (*slot.version) = (js::bitwise_or((*slot.version), 0.0) + 1.0);
        state.version++;
        state.ubo_version = state.version;
    }
    return true;
}

/**
 * One entry of a slot map a ShaderMaterial view installs: its key, the
 * identity of the slot object, and what that object holds (`current` of a
 * texture or storage slot, `value` of a uniform slot).
 */
struct ShaderViewSlotEntry {
    std::string name;
    std::weak_ptr<const void> identity;
    std::variant<js::Nullable<StoredTexture>, js::Nullable<StorageBufferHandle>, js::F32Array> held;
};

/** `current` of a ShaderMaterial's `_textureSlots` entry for declared sampler `slot`. */
js::Nullable<StoredTexture> shader_slot_texture(Engine& engine, MaterialHandle material,
                                                std::uint32_t slot);
/** `current` of a ShaderMaterial's `_storageBufferSlots` entry for declared storage buffer `slot`. */
js::Nullable<StorageBufferHandle>
shader_slot_storage_buffer(Engine& engine, MaterialHandle material, std::uint32_t slot);
/** `value` of a ShaderMaterial's `_uniformValues` entry for uniform `name` of `count` lanes. */
js::F32Array shader_slot_uniform_value(Engine& engine, MaterialHandle material,
                                       const std::string& name, const std::string& type,
                                       std::uint32_t count);
/** Records that the slot object of `identity` is the material's declared `slot` of `list`. */
void register_shader_slot_read(Engine& engine, MaterialHandle material, ShaderDeclarationList list,
                               std::uint32_t slot, std::weak_ptr<const void> identity);
/** `Object.defineProperties(view, { <slot map>: { value } })`: the view's slots become the map's. */
void install_shader_view_slots(Engine& engine, MaterialHandle view, ShaderDeclarationList list,
                               const std::vector<ShaderViewSlotEntry>& entries);

ShaderUniformRead get_shader_uniform(Engine& engine, MaterialHandle material,
                                     std::string_view name);
void set_shader_uniform_input(Engine& engine, MaterialHandle material, std::string_view name,
                              const ShaderUniformInput& input);
const std::vector<float>& shader_uniform_render_values(const MaterialRecord& material);
void enable_shader_uniform_range_updates(Engine& engine, Scene& scene, MaterialHandle material);

template <class Value>
[[nodiscard]] inline ShaderUniformInput make_shader_uniform_input(const Value& value) noexcept {
    if constexpr (requires {
                      value.is_scalar();
                      value.scalar();
                      value.f32_data();
                      value.size();
                  }) {
        if (value.is_scalar())
            return ShaderUniformInput::from_scalar(value.scalar());
        return ShaderUniformInput::from_f32(value.f32_data(), value.size());
    } else if constexpr (std::is_arithmetic_v<Value>) {
        return ShaderUniformInput::from_scalar(static_cast<double>(value));
    } else {
        if constexpr (requires {
                          value.data();
                          value.size();
                      }) {
            using Elem = std::remove_cv_t<std::remove_pointer_t<decltype(value.data())>>;
            if constexpr (std::is_same_v<Elem, float> || std::is_same_v<Elem, double>) {
                bool contiguous = true;
                if constexpr (requires { value.owns_elements(); })
                    contiguous = value.owns_elements();
                if (contiguous) {
                    if constexpr (std::is_same_v<Elem, float>)
                        return ShaderUniformInput::from_f32(value.data(), value.size());
                    else
                        return ShaderUniformInput::from_f64(value.data(), value.size());
                }
                if constexpr (std::is_same_v<Elem, float> && requires { value.view_bytes(); }) {
                    if (const std::uint8_t* bytes = value.view_bytes())
                        return ShaderUniformInput::from_f32_bytes(bytes, value.size());
                }
            }
        }
        return ShaderUniformInput::from_callback(
            &value, value.size(), [](const void* context, std::size_t index) {
                const auto& held = *static_cast<const Value*>(context);
                if constexpr (requires { held.load(index); })
                    return static_cast<double>(held.load(index));
                else
                    return static_cast<double>(held[index]);
            });
    }
}

/**
 * Inline fast path for `set_shader_uniform`: validates the material handle,
 * resolves the declared uniform slot using the (constant-foldable) name hash,
 * and writes direct scalar/f32/f32-view/f64 inputs without crossing a TU boundary.
 * Returns false on invalid handles, unknown names, or callback inputs so
 * `set_shader_uniform_input` handles errors and pinned fallbacks identically.
 */
inline bool try_set_shader_uniform_inline(Engine& engine, MaterialHandle handle,
                                          std::string_view name, std::uint64_t name_hash,
                                          const ShaderUniformInput& input) noexcept {
    MaterialRecord* material = handle_find(engine.materials, handle);
    if (!material || !material->shader_material || !material->shader_uniforms)
        return false;
    auto& state = *material->shader_uniforms;
    ShaderUniformSlot* slot = state.find_by_name_hashed(name, name_hash);
    return slot != nullptr && try_write_shader_uniform_fast(state, *slot, input);
}

/** Pre-hashed uniform name (consteval for literals, constexpr fallback for dynamic views). */
struct ShaderUniformName {
    std::string_view text;
    std::uint64_t hash;

    template <std::size_t N>
    explicit consteval ShaderUniformName(const char (&literal)[N]) noexcept
        : text(literal, N - 1),
          hash(ShaderUniformState::hash_name(std::string_view(literal, N - 1))) {}

    explicit constexpr ShaderUniformName(std::string_view name) noexcept
        : text(name), hash(ShaderUniformState::hash_name(name)) {}
};

template <class Value>
inline void set_shader_uniform(Engine& engine, MaterialHandle material, ShaderUniformName name,
                               const Value& value) {
    const ShaderUniformInput input = make_shader_uniform_input(value);
    if (try_set_shader_uniform_inline(engine, material, name.text, name.hash, input))
        return;
    set_shader_uniform_input(engine, material, name.text, input);
}

template <class... Values>
void set_shader_uniform(Engine& engine, MaterialHandle material, ShaderUniformName name,
                        const std::variant<Values...>& value) {
    std::visit([&](const auto& item) { set_shader_uniform(engine, material, name, item); }, value);
}

template <class Value>
inline void set_shader_uniform(Engine& engine, MaterialHandle material, std::string_view name,
                               const Value& value) {
    set_shader_uniform(engine, material, ShaderUniformName(name), value);
}

} // namespace bbl
