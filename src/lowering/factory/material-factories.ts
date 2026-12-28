import ts from "typescript";
import {
    addressModeByPin,
    textureFilterByPin,
} from "../../pinned-address-modes.js";
import { LoweredSource } from "../context.js";
import { MeshBuilderLowerer } from "./mesh-builders.js";
import { assertAsyncSceneBuilder } from "../scene-deferred.js";
import {
    lowerPbrAlphaCutoff,
    lowerPbrGammaAlbedo,
} from "../pbr-scene-hooks.js";
import { materialGroupIdentity } from "../material-group-identity.js";
import { recordAt } from "../../compiler/record-access.js";
import { pbrMaterialRecordSeedCpp } from "../pinned-material-defaults.js";
import { lowerNodeInputScalarSetter } from "../node-input-uniform-lowerer.js";
import { lowerPixelsTextureWrites } from "../pixels-texture-writes.js";
import { lowerPixelsTexture3DFactory } from "../pixels-texture-volume.js";
import { lowerShaderStorageNameBinding } from "../shader-storage-bindings.js";
import { lowerShaderTextureNameBinding } from "../shader-texture-bindings.js";
import {
    lowerShaderUniformApi,
    lowerShaderUniformRangeUpdates,
    lowerShaderUniformSnapshot,
} from "../shader-uniforms.js";
import { unwrapExpression } from "../../compiler/syntax.js";
import {
    renderTargetTextureRefusal,
    STANDARD_BUMP_SLOT,
} from "../../compiler/pbr-texture-slots.js";
import { stringLiteral } from "../../cpp-literals.js";

/**
 * Which per-material writes a scene reached on a Standard material.
 *
 * Most are texture slots, and one slot takes several sources —
 * `diffuseTexture` alone is written from a colour render target, a pixels
 * texture, a solid colour and a loaded image — so those are emitted per
 * reached source rather than per slot. The last two are marks rather than slots
 * (`enableMaterialUvTransform`, and the plugin signature index), which is
 * why the unit is named for the material rather than for its textures. The
 * flags travel named because seven positional booleans read as an accident.
 */
interface StandardMaterialSetters {
    diffuse: boolean;
    emissive: boolean;
    pixels: boolean;
    solid: boolean;
    diffuseFile: boolean;
    emissiveFile: boolean;
    lightmapFile?: boolean;
    /** `setStandardBumpTexture` over a loaded image. */
    bumpFile?: boolean;
    uvTransform: boolean;
    plugins: boolean;
    /** A plugin binding filled by texels or by a loaded image. */
    pluginTextures: boolean;
}

/**
 * `uniformDecls` / `samplerDecls` / `storageBufferDecls` / `attributes`:
 * the names createShaderMaterial pushed, in declaration order, built once
 * per variant from the variant table. The variant's uniform slots end with
 * its lifted source numbers and its samplers with its externalTextures,
 * which the pin's lists do not hold.
 */
const shaderDeclarationNamesCpp = `static const std::shared_ptr<ShaderMaterialMeta>& shader_variant_meta(std::uint32_t variant) {
    static const std::vector<std::shared_ptr<ShaderMaterialMeta>> variant_metas = []() {
        std::vector<std::shared_ptr<ShaderMaterialMeta>> table(upstream::shader_variant_count());
        for (std::uint32_t v = 0; v < upstream::shader_variant_count(); ++v) {
            const auto& vi = upstream::shader_variant_info(v);
            auto meta = std::make_shared<ShaderMaterialMeta>();
            const std::size_t declared_uniforms = vi.uniform_slots.size() > vi.lifted_uniforms
                ? vi.uniform_slots.size() - vi.lifted_uniforms : 0u;
            meta->uniform_decls.reserve(declared_uniforms);
            for (std::size_t i = 0; i < declared_uniforms; ++i)
                meta->uniform_decls.push_back({vi.uniform_slots[i].name, vi.uniform_slots[i].type});
            meta->storage_buffer_decls.reserve(vi.storage_buffers.size());
            for (const auto& s : vi.storage_buffers)
                meta->storage_buffer_decls.push_back({s.name, s.type});
            const std::size_t declared_samplers = vi.samplers.size() > vi.external_textures
                ? vi.samplers.size() - vi.external_textures : 0u;
            meta->sampler_decls.reserve(declared_samplers);
            for (std::size_t i = 0; i < declared_samplers; ++i) {
                const char* sample_type =
                    i < vi.sampler_shapes.size() ? vi.sampler_shapes[i].sample_type_name : "float";
                const char* view_dim =
                    i < vi.sampler_shapes.size() ? vi.sampler_shapes[i].view_dimension_name : "2d";
                meta->sampler_decls.push_back({vi.samplers[i], sample_type, view_dim});
            }
            meta->attributes.assign(vi.attributes.begin(), vi.attributes.end());
            meta->vertex_source.assign(vi.vertex_source);
            meta->fragment_source.assign(vi.fragment_source);
            table[v] = std::move(meta);
        }
        return table;
    }();
    return variant_metas.at(variant);
}

const std::vector<std::string>& shader_declaration_names(
    Engine& engine, MaterialHandle material, ShaderDeclarationList list) {
    // Each variant's lists, indexed by ShaderDeclarationList, derived from shader_variant_meta.
    static const auto variants = [] {
        std::vector<std::array<std::vector<std::string>, 4>> built(upstream::shader_variant_count());
        for (std::uint32_t variant = 0; variant < built.size(); ++variant) {
            const auto& meta = *shader_variant_meta(variant);
            const auto names = [&](ShaderDeclarationList which) -> std::vector<std::string>& {
                return built[variant][static_cast<std::size_t>(which)];
            };
            for (const auto& d : meta.uniform_decls)
                names(ShaderDeclarationList::uniforms).push_back(d.name);
            for (const auto& d : meta.sampler_decls)
                names(ShaderDeclarationList::samplers).push_back(d.name);
            for (const auto& d : meta.storage_buffer_decls)
                names(ShaderDeclarationList::storage_buffers).push_back(d.name);
            names(ShaderDeclarationList::attributes) = meta.attributes;
        }
        return built;
    }();
    return variants.at(shader_material(engine, material).shader_variant)[static_cast<std::size_t>(list)];
}

`;

/**
 * `createMaterialView(source, { features: 0 })` over a ShaderMaterial, and
 * the program its redefined properties derive. Its own record draws the
 * derived variant over slots its tables read by name
 * (`bind_shader_view_slots`).
 */
const shaderMaterialViewsCpp = `
MaterialHandle create_shader_material_view(
    Engine& engine,
    MaterialHandle source) {
    return create_no_color_material_view(engine, source, false, true, false);
}

void derive_shader_material_view(
    Engine& engine,
    MaterialHandle view,
    std::uint32_t variant,
    bool transmissive) {
    MaterialRecord& record = ${recordAt("engine.materials", "view")};
    if (!record.shader_material || record.no_color ||
        record.source_material.value == invalid_handle) {
        throw std::runtime_error("A derived program needs a ShaderMaterial view.");
    }
    apply_shader_material_variant(record, variant);
    record.shader_transmissive = transmissive;
    bind_shader_view_slots(engine, view);
}

std::uint32_t shader_material_view_variant(
    const Engine& engine,
    MaterialHandle view) {
    const MaterialRecord& record = ${recordAt("engine.materials", "view")};
    if (!record.shader_material || record.source_material.value == invalid_handle) {
        throw std::runtime_error("A derived program needs a ShaderMaterial view.");
    }
    return record.shader_variant;
}
`;

/**
 * A ShaderMaterial view's slots, read through its source by name as the
 * pin's view reads `_uniformValues`, `_textureSlots` and
 * `_storageBufferSlots` through its prototype: each name its variant
 * declares keeps the entry its table gave that name, else aliases the
 * source's slot of that name, else is the view's own.
 */
const shaderViewSlotsCpp = `namespace {

std::vector<std::string_view> shader_sampler_names(const upstream::ShaderVariantInfo& info) {
    return {info.samplers.begin(), info.samplers.end()};
}

std::vector<std::string_view> shader_storage_names(const upstream::ShaderVariantInfo& info) {
    std::vector<std::string_view> names;
    for (const auto& slot : info.storage_buffers) names.emplace_back(slot.name);
    return names;
}

// One list's table laid out for \`names\`: the entry \`previous\` (laid out for
// \`previous_names\`) gave each name, else the source slot of that name, else
// the view's own. \`moved\` takes each own entry's index in the view's lists
// before, or invalid_handle.
std::vector<std::uint32_t> shader_view_table(
    const std::vector<std::string_view>& names,
    const std::vector<std::string_view>& source_names,
    const std::vector<std::string_view>& previous_names,
    const std::vector<std::uint32_t>& previous,
    std::vector<std::uint32_t>& moved) {
    const auto index_of = [](const std::vector<std::string_view>& list, std::string_view name) {
        return static_cast<std::uint32_t>(std::find(list.begin(), list.end(), name) - list.begin());
    };
    std::vector<std::uint32_t> table;
    moved.assign(names.size(), invalid_handle);
    for (std::size_t slot = 0; slot < names.size(); ++slot) {
        const std::uint32_t before = index_of(previous_names, names[slot]);
        if (before < previous.size()) {
            table.push_back(previous[before]);
            if (previous[before] == own_shader_slot) moved[slot] = before;
            continue;
        }
        const std::uint32_t aliased = index_of(source_names, names[slot]);
        table.push_back(aliased < source_names.size() ? aliased : own_shader_slot);
    }
    return table;
}

// The view's own entries at the indices its new table gives them; a slot it
// never filled stays absent, as a material's unset slot is.
template <class Value>
void move_own_shader_slots(std::vector<Value>& list, const std::vector<std::uint32_t>& moved) {
    std::vector<Value> placed;
    for (std::size_t slot = 0; slot < moved.size(); ++slot) {
        if (moved[slot] >= list.size()) continue;
        if (placed.size() <= slot) placed.resize(slot + 1);
        placed[slot] = std::move(list[moved[slot]]);
    }
    list = std::move(placed);
}

} // namespace

// Uniform slots alias by sharing their source's value and revision; a
// view's uploads follow its own versions and its source's.
void bind_shader_view_slots(Engine& engine, MaterialHandle view) {
    MaterialRecord& record = ${recordAt("engine.materials", "view")};
    const MaterialRecord& source = ${recordAt("engine.materials", "record.source_material")};
    if (!record.shader_material || !source.shader_uniforms)
        throw std::runtime_error("A shader view's slots read a ShaderMaterial source.");
    const auto& info = upstream::shader_variant_info(record.shader_variant);
    const auto& source_info = upstream::shader_variant_info(source.shader_variant);
    const ShaderViewSlots previous = record.shader_view_slots ? *record.shader_view_slots : ShaderViewSlots{};
    const auto* previous_info = record.shader_view_slots ? &upstream::shader_variant_info(previous.variant) : nullptr;
    if (!record.shader_view_slots) {
        // A new view holds none of its source's slots.
        record.shader_textures.clear();
        record.shader_render_textures.clear();
        record.shader_csm_textures.clear();
        record.shader_external_textures.clear();
        record.shader_storage_buffers.clear();
        record.shader_texture_version = 0;
        record.shader_resource_version = 0;
        auto state = std::make_shared<ShaderUniformState>();
        state->slots = source.shader_uniforms->slots;
        state->name_table = source.shader_uniforms->name_table;
        record.shader_uniforms = std::move(state);
    } else {
        ++record.shader_texture_version;
        ++record.shader_resource_version;
    }
    auto table = std::make_shared<ShaderViewSlots>();
    table->variant = record.shader_variant;
    std::vector<std::uint32_t> moved;
    table->samplers = shader_view_table(shader_sampler_names(info), shader_sampler_names(source_info),
        previous_info ? shader_sampler_names(*previous_info) : std::vector<std::string_view>{},
        previous.samplers, moved);
    move_own_shader_slots(record.shader_textures, moved);
    move_own_shader_slots(record.shader_render_textures, moved);
    move_own_shader_slots(record.shader_csm_textures, moved);
    for (std::size_t slot = info.samplers.size() - info.external_textures; slot < info.samplers.size(); ++slot)
        if (table->samplers[slot] == own_shader_slot)
            throw std::runtime_error(std::string("A ShaderMaterial view binds its source's external texture '") +
                                     info.samplers[slot] + "', which the source does not declare.");
    table->storage_buffers = shader_view_table(shader_storage_names(info), shader_storage_names(source_info),
        previous_info ? shader_storage_names(*previous_info) : std::vector<std::string_view>{},
        previous.storage_buffers, moved);
    move_own_shader_slots(record.shader_storage_buffers, moved);
    auto& state = *record.shader_uniforms;
    state.source = source.shader_uniforms;
    for (auto& slot : state.slots) slot.offset = invalid_handle;
    for (const auto& declared : info.uniform_slots) {
        ShaderUniformSlot* slot = find_shader_uniform(state, declared.name);
        if (!slot) {
            auto values = declared.defaults;
            if (values.empty()) values = default_shader_uniform_values(declared.name, declared.count);
            state.slots.push_back(ShaderUniformSlot{declared.name, declared.type, invalid_handle,
                normalize_shader_uniform_value(declared.name, declared.type, declared.count, values)});
            slot = &state.slots.back();
        } else if (slot->type != declared.type) {
            throw std::runtime_error(std::string("A ShaderMaterial view declares uniform '") + declared.name +
                                     "' as " + declared.type + "; the slot it reads holds " + slot->type + ".");
        }
        slot->offset = declared.offset;
    }
    state.rebuild_indexes();
    record.shader_uniform_values = info.defaults;
    record.shader_uniform_values.resize(info.value_count, 0.0f);
    record.shader_uniform_upload.reset();
    record.shader_view_slots = std::move(table);
}

`;

/**
 * The slot objects a program reads out of a ShaderMaterial's
 * `_uniformValues`, `_textureSlots` and `_storageBufferSlots`. A uniform
 * slot's `value` is the material's own array, shared as the pin shares it;
 * a texture or storage slot's `current` is what the slot holds at the read,
 * and its record's identity names the slot it is, which a view installing
 * it aliases (`install_shader_view_slots`).
 */
const shaderSlotMapReadsCpp = `js::Nullable<StoredTexture> shader_slot_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot) {
    MaterialRecord& record = shader_material(engine, material);
    const auto owner = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
    const bool render_bound = owner.slot < owner.material.shader_render_textures.size() &&
                              owner.material.shader_render_textures[owner.slot].has_value();
#if BBLITE_SHADOWS_CSM
    const bool csm_bound = owner.slot < owner.material.shader_csm_textures.size() &&
                           owner.material.shader_csm_textures[owner.slot].value != invalid_handle;
#else
    constexpr bool csm_bound = false;
#endif
    if (render_bound || csm_bound)
        throw std::runtime_error("A ShaderMaterial texture slot read holds a render-target or shadow texture, which its 'current' does not represent natively.");
    if (owner.slot >= owner.material.shader_textures.size() ||
        !owner.material.shader_textures[owner.slot].data.has_image())
        return {};
    return StoredTexture{owner.material.shader_textures[owner.slot]};
}

js::Nullable<StorageBufferHandle> shader_slot_storage_buffer(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot) {
    MaterialRecord& record = shader_material(engine, material);
    const auto owner = shader_slot_owner(engine, record, ShaderDeclarationList::storage_buffers, slot);
    if (owner.slot >= owner.material.shader_storage_buffers.size() ||
        owner.material.shader_storage_buffers[owner.slot].value == invalid_handle)
        return {};
    return owner.material.shader_storage_buffers[owner.slot];
}

// A system uniform has no slot natively; the pin's holds its default.
js::F32Array shader_slot_uniform_value(
    Engine& engine,
    MaterialHandle material,
    const std::string& name,
    const std::string& type,
    std::uint32_t count) {
    auto& state = *shader_material(engine, material).shader_uniforms;
    if (const ShaderUniformSlot* slot = find_shader_uniform(state, name)) return slot->value;
    return normalize_shader_uniform_value(name, type, count, default_shader_uniform_values(name, count));
}

void register_shader_slot_read(
    Engine& engine,
    MaterialHandle material,
    ShaderDeclarationList list,
    std::uint32_t slot,
    std::weak_ptr<const void> identity) {
    const MaterialRecord& record = shader_material(engine, material);
    ShaderSlotRead read{std::move(identity), material, list, slot};
    if (record.shader_view_slots) {
        const auto& table = list == ShaderDeclarationList::samplers ? record.shader_view_slots->samplers
                                                                    : record.shader_view_slots->storage_buffers;
        if (table.at(slot) != own_shader_slot) {
            read.material = record.source_material;
            read.slot = table[slot];
        }
    }
    std::erase_if(engine.shader_slot_reads, [](const ShaderSlotRead& held) { return held.identity.expired(); });
    engine.shader_slot_reads.push_back(std::move(read));
}

`;

/**
 * The slot maps `Object.defineProperties` gives a ShaderMaterial view, as
 * the pin's bindings read them by declared name (createShaderBindGroup,
 * writeCustomUniforms): a slot object read from the view's source aliases
 * that slot, any other is the view's own. A uniform slot read from the
 * source shares its array; a declared uniform the map lacks packs as zero.
 */
const shaderViewSlotInstallCpp = `void install_shader_view_slots(
    Engine& engine,
    MaterialHandle view,
    ShaderDeclarationList list,
    const std::vector<ShaderViewSlotEntry>& entries) {
    MaterialRecord& record = ${recordAt("engine.materials", "view")};
    if (!record.shader_material || !record.shader_view_slots)
        throw std::runtime_error("Slot maps are installed on a ShaderMaterial view.");
    const MaterialHandle source = record.source_material;
    const auto& info = upstream::shader_variant_info(record.shader_variant);
    const auto entry_of = [&](std::string_view name) -> const ShaderViewSlotEntry* {
        const auto found = std::find_if(entries.begin(), entries.end(), [&](const auto& entry) { return entry.name == name; });
        return found == entries.end() ? nullptr : &*found;
    };
    if (list == ShaderDeclarationList::uniforms) {
        auto& state = *record.shader_uniforms;
        const auto& from = ${recordAt("engine.materials", "source")}.shader_uniforms->slots;
        std::vector<ShaderUniformSlot> slots;
        for (const auto& entry : entries) {
            const auto& value = std::get<js::F32Array>(entry.held);
            const auto shared = std::find_if(from.begin(), from.end(), [&](const auto& slot) { return slot.value == value; });
            ShaderUniformSlot slot = shared != from.end() ? *shared : ShaderUniformSlot{entry.name, "", invalid_handle, value};
            slot.name = entry.name;
            slot.offset = invalid_handle;
            slots.push_back(std::move(slot));
        }
        for (const auto& declared : info.uniform_slots) {
            const auto slot = std::find_if(slots.begin(), slots.end(), [&](const auto& held) { return held.name == declared.name; });
            if (slot == slots.end()) continue;
            if (slot->type.empty() && slot->value.size() == declared.count) {
                slot->type = declared.type;
            } else if (slot->type != declared.type) {
                throw std::runtime_error(std::string("A ShaderMaterial view declares uniform '") + declared.name +
                                         "' as " + declared.type + "; the slot its map holds does not.");
            }
            slot->offset = declared.offset;
        }
        state.slots = std::move(slots);
        state.rebuild_indexes();
        ++state.version;
        record.shader_uniform_upload.reset();
        return;
    }
    const bool samplers = list == ShaderDeclarationList::samplers;
    if (!samplers && list != ShaderDeclarationList::storage_buffers)
        throw std::runtime_error("A ShaderMaterial view installs uniform, texture or storage slot maps.");
    const auto names = samplers ? shader_sampler_names(info) : shader_storage_names(info);
    const std::size_t declared = samplers ? names.size() - info.external_textures : names.size();
    auto table = std::make_shared<ShaderViewSlots>(*record.shader_view_slots);
    auto& slots = samplers ? table->samplers : table->storage_buffers;
    std::vector<std::pair<std::uint32_t, const ShaderViewSlotEntry*>> owned;
    for (std::uint32_t slot = 0; slot < declared; ++slot) {
        const ShaderViewSlotEntry* entry = entry_of(names[slot]);
        if (!entry)
            throw std::runtime_error(std::string("A ShaderMaterial view's slot map holds no slot for '") +
                                     std::string(names[slot]) + "', which its variant declares.");
        const auto read = std::find_if(engine.shader_slot_reads.begin(), engine.shader_slot_reads.end(), [&](const ShaderSlotRead& held) {
            return !held.identity.owner_before(entry->identity) && !entry->identity.owner_before(held.identity) &&
                   !held.identity.expired();
        });
        if (read == engine.shader_slot_reads.end()) {
            slots[slot] = own_shader_slot;
            owned.emplace_back(slot, entry);
        } else if (read->list != list || read->material.value != source.value) {
            throw std::runtime_error(std::string("A ShaderMaterial view's slot map holds, for '") + std::string(names[slot]) +
                                     "', a slot of a material other than its source.");
        } else {
            slots[slot] = read->slot;
        }
    }
    if (samplers) {
        record.shader_textures.clear();
        record.shader_render_textures.clear();
        record.shader_csm_textures.clear();
    } else {
        record.shader_storage_buffers.clear();
    }
    record.shader_view_slots = std::move(table);
    for (const auto& [slot, entry] : owned) {
        if (samplers) {
            const auto& current = std::get<js::Nullable<StoredTexture>>(entry->held);
            if (current.has_value()) set_shader_pixels_texture(engine, view, slot, current.value());
        } else {
            const auto& current = std::get<js::Nullable<StorageBufferHandle>>(entry->held);
            if (current.has_value()) set_shader_storage_buffer(engine, view, slot, current.value());
        }
    }
    ++record.shader_texture_version;
    ++record.shader_resource_version;
}

`;

/**
 * The material/texture half of the factory unit, completing the class:
 * node, shader, PBR, grid and Standard material factories plus the
 * pixels/file texture factories and the Standard texture setters.
 */
export class FactoryLowerer extends MeshBuilderLowerer {
    public lowerNodeMaterialFactory(): LoweredSource {
        assertAsyncSceneBuilder(
            this.context,
            this.context.functionDeclaration(
                "src/scene/scene-material-group.ts",
                "getMaterialGroup",
            ).declaration,
        );
        const modulePath = "src/material/node/node-material.ts";
        const { declaration } = this.context.functionDeclaration(
            modulePath,
            "parseNodeMaterialFromSnippet",
        );
        // Composition owns the WGSL and layouts. Each runtime construction
        // still owns fresh public input handles and private texture slots.
        const material = this.context.objectInitializer(
            declaration,
            "material",
        );
        this.context.assertExpressionShape(
            this.context.propertyInitializer(material, "_needsAlphaBlending"),
            "graph.needsAlphaBlending",
            "NodeMaterial alpha blending",
        );
        this.context.assertExpressionShape(
            this.context.propertyInitializer(material, "_buildGroup"),
            "_buildGroup",
            "NodeMaterial mesh group builder",
        );
        for (const [property, variable] of [
            ["inputs", "inputs"],
            ["_textureSlots", "textureSlots"],
        ]) {
            this.context.assertExpressionShape(
                this.context.propertyInitializer(material, property!),
                variable!,
                `NodeMaterial retained ${property}`,
            );
        }
        return {
            modulePath,
            symbolName: "parseNodeMaterialFromSnippet",
            header: "",
            source: `// ${this.context.provenance(
                modulePath,
                "parseNodeMaterialFromSnippet",
            )}
#include <bblite/node_material.hpp>
#include <bblite/upstream/node_variants.hpp>

#include <algorithm>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl {
${lowerNodeInputScalarSetter(this.context)}
NodeMaterialTexture node_material_texture(
    std::string name,
    FileTexture texture) {
    return NodeMaterialTexture{
        std::move(name),
        std::move(texture)};
}

NodeMaterialTexture node_material_texture(
    std::string name,
    const PixelsTexture& texture) {
    return NodeMaterialTexture{std::move(name), texture};
}

NodeMaterialTexture node_material_texture(
    std::string name,
    const SolidTexture& texture) {
    return NodeMaterialTexture{std::move(name), StoredTexture{texture}};
}

NodeMaterialTexture node_material_texture(
    std::string name,
    const StoredTexture& texture) {
    return NodeMaterialTexture{std::move(name), texture};
}

static FileTexture bound_node_texture(const StoredTexture& texture) {
    return std::visit([](const auto& stored) -> FileTexture {
        using T = std::decay_t<decltype(stored)>;
        if constexpr (std::is_same_v<T, FileTexture>) {
            return stored;
        } else if constexpr (std::is_same_v<T, PixelsTexture>) {
            FileTexture normalized;
            normalized.data = pixels_texture_data(stored);
            normalized.width = stored.width;
            normalized.height = stored.height;
            normalized.identity = stored.identity;
            return normalized;
        } else if constexpr (std::is_same_v<T, SolidTexture>) {
            return solid_file_texture(stored);
        } else if constexpr (std::is_same_v<T, RenderTexture>) {
            FileTexture normalized;
            normalized.data = render_texture_data(stored);
            normalized.width = stored.width;
            normalized.height = stored.height;
            normalized.identity = stored.identity;
            return normalized;
        } else {
            throw std::runtime_error(
                "Sprite render textures bind to sprite atlases and renderers, not node material slots.");
        }
    }, texture);
}

// The graph was compiled at generation by the pin's own emitter and
// pipeline builder; what remains at run time is which composed program a
// draw uses, and the fixed-function state that program was built with.
MaterialHandle create_node_material(
    Engine& engine,
    std::uint32_t variant,
    std::vector<NodeMaterialTexture> textures) {
    const upstream::NodeVariantEntry& entry =
        upstream::node_variants.at(variant);
    MaterialRecord material;
    material.node_material = true;
    material.source_group_builder = ${materialGroupIdentity(this.context, "node")};
    material.shader_variant = variant;
    material.double_sided = !entry.back_face_culling;
    material.alpha_mode = entry.alpha_blending
        ? MaterialAlphaMode::blend
        : MaterialAlphaMode::opaque;
    material.node_inputs = std::make_shared<NodeMaterialInputsState>();
    auto& owner = *material.node_inputs;
    owner.uniforms = std::make_shared<NodeUniformState>();
    owner.uniforms->values.assign(
        upstream::node_variant_uniform_floats.begin() + entry.first_uniform_float,
        upstream::node_variant_uniform_floats.begin() + entry.first_uniform_float + entry.ubo_bytes / sizeof(float));
    for (const auto& input : upstream::node_variant_inputs) {
        if (input.variant != variant) continue;
        auto handle = std::make_shared<NodeInputState>();
        handle->type = input.type;
        handle->uniforms = owner.uniforms;
        handle->values = std::span<float>{owner.uniforms->values}.subspan(input.first_float, input.float_count);
        owner.inputs.set(std::string(input.name), handle);
    }
    // The graph's declared bindings, in the pin's own allocation order,
    // resolved by name against what the scene supplied -- the join
    // parseNodeMaterialFromSnippet performs when it fills _textureSlots.
    // Missing values remain null until the deferred mesh builder reads them.
    for (std::size_t index = 0; index < entry.texture_count; ++index) {
        const upstream::NodeVariantTexture& binding =
            upstream::node_variant_textures.at(entry.first_texture + index);
        const auto supplied = std::find_if(
            textures.begin(),
            textures.end(),
            [&](const NodeMaterialTexture& candidate) {
                return candidate.name == binding.name;
            });
        auto handle = std::make_shared<NodeInputState>();
        handle->type = "texture2d";
        if (supplied != textures.end()) {
            handle->texture = supplied->texture;
        }
        owner.inputs.set(std::string(binding.name), handle);
        owner.texture_slots.emplace_back(binding.name, std::move(handle));
    }
    return store_material_record(engine, std::move(material));
}

void queue_node_material_group(Scene& scene, MeshHandle mesh) {
    Engine& engine = *scene.engine;
    const MaterialHandle material = ${recordAt("engine.meshes", "mesh")}.material;
    if (!handle_names_record(engine.materials, material) ||
        !${recordAt("engine.materials", "material")}.node_material) return;
    auto& groups = scene.state->node_material_groups;
    const auto found = std::find_if(groups.begin(), groups.end(),
        [material](const auto& group) {
            return group->initial_material == material;
        });
    if (found != groups.end()) {
        (*found)->meshes.push_back(mesh);
        return;
    }
    auto group = std::make_shared<NodeMaterialGroupState>();
    group->initial_material = material;
    group->meshes.push_back(mesh);
    groups.push_back(group);
    const std::weak_ptr<SceneState> owner = scene.state;
    scene.deferred_builders.emplace_back([owner, group] {
        const auto state = owner.lock();
        if (!state || state->disposed) return;
        Engine& engine = *state->engine;
        std::vector<std::uint32_t> captured;
        for (const MeshHandle mesh : group->meshes) {
            // _buildGroup is keyed by the material at addToScene, but its
            // builder reads each mesh's current material when it runs.
            const auto current = ${recordAt("engine.meshes", "mesh")}.material;
            if (std::find(captured.begin(), captured.end(), current.value) !=
                captured.end()) continue;
            auto& record = ${recordAt("engine.materials", "current")};
            if (!record.node_inputs) {
                throw std::runtime_error("Deferred node group lost its node material.");
            }
            std::vector<FileTexture> textures;
            for (const auto& [name, slot] : record.node_inputs->texture_slots) {
                if (!slot->texture) {
                    throw std::runtime_error(
                        "NodeMaterial: texture binding '" + name +
                        "' not set. Provide it via options.textures.");
                }
                textures.push_back(bound_node_texture(*slot->texture));
            }
            record.shader_textures = std::move(textures);
            captured.push_back(current.value);
        }
        if (state->complete_material_group) {
            auto scene = Scene::from_state(state);
            state->complete_material_group(scene, group->initial_material);
        }
    }, SceneDeferredFailure::promise_rejection);
}

} // namespace bbl
`,
        };
    }

    public lowerShaderMaterialFactory({
        rangeUpdates = false,
        declarationLists = false,
        creationLanes = false,
        views = false,
        slotMaps = false,
    }: {
        rangeUpdates?: boolean;
        /** The scene reads a ShaderMaterial's declaration lists. */
        declarationLists?: boolean;
        /** A creation keeps its run-time uniform defaults' own numbers. */
        creationLanes?: boolean;
        /** The scene may create material views (`material_views.cpp`). */
        views?: boolean;
        /** The scene reads or installs a ShaderMaterial's slot maps. */
        slotMaps?: boolean;
    } = {}): LoweredSource {
        const modulePath = "src/material/shader/shader-material.ts";
        const { declaration } = this.context.functionDeclaration(
            modulePath,
            "createShaderMaterial",
        );
        const isNullishDefault = (
            expression: ts.Expression,
            leftPath: string,
            fallback: (value: ts.Expression) => boolean,
        ): boolean => {
            const unwrapped = this.context.unwrapExpression(expression);
            return (
                ts.isBinaryExpression(unwrapped) &&
                unwrapped.operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionToken &&
                this.context.propertyPath(unwrapped.left)?.join(".") ===
                    leftPath &&
                fallback(unwrapped.right)
            );
        };
        const needAlphaBlending = this.context.variableInitializer(
            declaration,
            "needAlphaBlending",
        );
        if (
            !isNullishDefault(
                needAlphaBlending,
                "options.needAlphaBlending",
                (fallback) =>
                    ts.isPrefixUnaryExpression(fallback) &&
                    fallback.operator === ts.SyntaxKind.ExclamationToken &&
                    ts.isPrefixUnaryExpression(fallback.operand) &&
                    fallback.operand.operator ===
                        ts.SyntaxKind.ExclamationToken &&
                    this.context
                        .propertyPath(fallback.operand.operand)
                        ?.join(".") === "options.blend",
            )
        ) {
            this.context.contractError(
                needAlphaBlending,
                "Expected alpha blending to fall back to the blend state.",
            );
        }
        const returned = this.context.returnObject(declaration);
        this.context.assertExpressionShape(
            this.context.propertyInitializer(returned, "_tic"),
            "options.useThinInstanceColors",
            "Shader thin-instance color option storage",
        );
        for (const contract of [
            {
                property: "needAlphaTesting",
                path: "options.needAlphaTesting",
                fallback: (value: ts.Expression): boolean =>
                    value.kind === ts.SyntaxKind.FalseKeyword,
            },
            {
                property: "backFaceCulling",
                path: "options.backFaceCulling",
                fallback: (value: ts.Expression): boolean =>
                    value.kind === ts.SyntaxKind.TrueKeyword,
            },
            {
                property: "depthWrite",
                path: "options.depthWrite",
                fallback: (value: ts.Expression): boolean =>
                    ts.isPrefixUnaryExpression(value) &&
                    value.operator === ts.SyntaxKind.ExclamationToken &&
                    ts.isIdentifier(value.operand) &&
                    value.operand.text === "needAlphaBlending",
            },
        ]) {
            const expression = this.context.propertyInitializer(
                returned,
                contract.property,
            );
            if (
                !isNullishDefault(expression, contract.path, contract.fallback)
            ) {
                this.context.contractError(
                    expression,
                    `Unexpected '${contract.property}' default.`,
                );
            }
        }
        return {
            modulePath,
            symbolName:
                "createShaderMaterial,setShaderUniform,setShaderFloat,setShaderVector3,setShaderTexture,setAlphaToCoverage",
            header: "",
            source: `// ${this.context.provenance(modulePath, "createShaderMaterial")}
#include <bblite/shader_uniforms.hpp>
#include <bblite/features/shadows_csm.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <stdexcept>
${rangeUpdates ? "#include <bit>\n#include <iterator>\n#include <utility>\n" : ""}
namespace bbl {

${lowerShaderUniformApi(this.context)}
${lowerShaderUniformSnapshot(this.context)}
${rangeUpdates ? lowerShaderUniformRangeUpdates(this.context) : ""}

// The generated shader-variant table carries the pinned fixed-function
// mapping (needAlphaBlending -> blend alpha mode, backFaceCulling ->
// double-sided, needAlphaTesting, depthWrite) and its system uniforms'
// dependencies; a material view derived from another program takes them
// the same way.
${declarationLists ? "static const std::shared_ptr<ShaderMaterialMeta>& shader_variant_meta(std::uint32_t variant);\n\n" : ""}void apply_shader_material_variant(
    MaterialRecord& material,
    std::uint32_t variant) {
    const upstream::ShaderVariantInfo& info =
        upstream::shader_variant_info(variant);
    material.shader_variant = variant;
    material.shader_thin_instance_colors = info.thin_instance_color_option;
    material.double_sided = !info.back_face_culling;
    material.shader_alpha_testing = info.alpha_testing;
    material.shader_depth_write = info.depth_write;
    material.alpha_mode =
        info.alpha_blending ? MaterialAlphaMode::blend : MaterialAlphaMode::opaque;
    material.shader_system_dependencies = info.system_dependencies;
    // shaderSystemDependencies: the packet's union of its slots' bits.
    material.shader_system_dependency_mask = 0;
    for (const auto bits : info.system_dependencies) material.shader_system_dependency_mask |= bits;${
        declarationLists
            ? `
    material.shader_meta = shader_variant_meta(variant);`
            : ""
    }
}

// The reflected uniform layout carries the createShaderMaterial
// defaultValue floats.
MaterialHandle create_shader_material(
    Engine& engine,
    std::uint32_t variant) {
    const upstream::ShaderVariantInfo& info =
        upstream::shader_variant_info(variant);
    MaterialRecord material;
    material.shader_material = true;
    material.source_group_builder = ${materialGroupIdentity(this.context, "shader")};
    apply_shader_material_variant(material, variant);
    material.shader_uniform_values = info.defaults;
    material.shader_uniform_values.resize(info.value_count, 0.0f);
    material.shader_uniforms = std::make_shared<ShaderUniformState>();
    material.shader_uniform_snapshot = shader_uniform_render_values;
    material.shader_alpha_cutoff = shader_material_alpha_cutoff;
    material.shader_packet_initialize = initialize_shader_packet_camera_cache;
    for (const auto& slot : info.uniform_slots) {
        auto values = slot.defaults;
        if (values.empty()) values = default_shader_uniform_values(slot.name, slot.count);
        material.shader_uniforms->slots.push_back(ShaderUniformSlot{
            slot.name, slot.type, slot.offset,
            normalize_shader_uniform_value(slot.name, slot.type, slot.count, values)});
    }
    material.shader_uniforms->rebuild_indexes();
    return store_material_record(engine, std::move(material));
}

MaterialRecord& shader_material(Engine& engine, MaterialHandle handle) {
    if (!handle_names_record(engine.materials, handle)) {
        throw std::runtime_error("Invalid shader material handle.");
    }
    MaterialRecord& material = ${recordAt("engine.materials", "handle")};
    if (!material.shader_material || !material.shader_uniforms) {
        throw std::runtime_error("Material is not a shader material.");
    }
    return material;
}

${views ? shaderViewSlotsCpp : ""}${slotMaps ? shaderSlotMapReadsCpp : ""}${slotMaps && views ? shaderViewSlotInstallCpp : ""}// Construction installs defaults without the setter's equal-value suppression.
void initialize_shader_uniform_values(
    Engine& engine, MaterialHandle material, std::uint32_t offset,
    std::uint32_t count, const float* values) {
    auto& record = shader_material(engine, material);
    if (auto* slot = record.shader_uniforms->find_by_offset(offset)) {
        slot->value = normalize_shader_uniform_value(slot->name, slot->type, slot->value.size(), std::vector<float>(values, values + count));
        return;
    }
    throw std::runtime_error("Shader uniform initialization offset is absent.");
}

${
    creationLanes
        ? `// A default the run time decides: the material keeps the option's own numbers,
// which the pin's \`uniformDecls\` copies, beside the floats it initializes.
void initialize_shader_uniform_creation_values(
    Engine& engine, MaterialHandle material, std::uint32_t offset,
    std::uint32_t count, const double* values) {
    std::vector<float> lanes;
    lanes.reserve(count);
    for (std::uint32_t lane = 0; lane < count; ++lane) lanes.push_back(static_cast<float>(values[lane]));
    initialize_shader_uniform_values(engine, material, offset, count, lanes.data());
    shader_material(engine, material).shader_uniforms->creation_lanes.emplace_back(
        offset, std::vector<double>(values, values + count));
}

// One number of a uniform's run-time creation default; a view reads its
// source's.
double shader_uniform_creation_lane(
    Engine& engine, MaterialHandle material, std::uint32_t offset,
    std::uint32_t lane) {
    const MaterialRecord& record = ${recordAt("engine.materials", "material")};
    const MaterialHandle owner =
        record.source_material.value == invalid_handle ? material : record.source_material;
    for (const auto& [at, lanes] : shader_material(engine, owner).shader_uniforms->creation_lanes)
        if (at == offset && lane < lanes.size()) return lanes[lane];
    throw std::runtime_error("A shader uniform's creation default is absent.");
}

`
        : ""
}// Offset setter shared by setShaderUniform/setShaderFloat/
// setShaderVector3: the compiler resolves (variant, uniform name) to the
// flat value offset through the reflected layout at compile time.
void set_shader_uniform_values(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    std::uint32_t count,
    const float* values) {
    auto& state = *shader_material(engine, material).shader_uniforms;
    if (auto* slot = state.find_by_offset(offset)) {
        set_shader_uniform_slot(state, slot, slot->name,
            ShaderUniformInput::from_f32(values, count));
        return;
    }
    throw std::runtime_error("Shader uniform write offset is absent.");
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0) {
    const float values[1] = {v0};
    set_shader_uniform_values(engine, material, offset, 1u, values);
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0,
    float v1) {
    const float values[2] = {v0, v1};
    set_shader_uniform_values(engine, material, offset, 2u, values);
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0,
    float v1,
    float v2) {
    const float values[3] = {v0, v1, v2};
    set_shader_uniform_values(engine, material, offset, 3u, values);
}

void set_shader_uniform_value(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t offset,
    float v0,
    float v1,
    float v2,
    float v3) {
    const float values[4] = {v0, v1, v2, v3};
    set_shader_uniform_values(engine, material, offset, 4u, values);
}

${lowerShaderTextureNameBinding(this.context)}

// setShaderTexture: the pin stores the Texture2D on the slot the sampler
// name owns and bumps _resourceVersion so the group-1 bind group rebuilds.
// A view's slot is the one its table names; the versions that move are those
// of the material the call names.
// Texture uploads and resource groups follow separate versions: replacing
// storage changes a group without re-uploading its unchanged images.
void set_shader_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    FileTexture texture) {
    MaterialRecord& record = shader_material(engine, material);
    const auto [slots, at] = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
    if (slots.shader_textures.size() <= at) {
        slots.shader_textures.resize(at + 1);
    }
    const FileTexture& previous = slots.shader_textures[at];
    const bool same_image = texture.data.pixels
        ? previous.data.pixels == texture.data.pixels
        : texture.identity != 0 && previous.identity == texture.identity;
    const bool render_bound = at < slots.shader_render_textures.size() &&
                              slots.shader_render_textures[at].has_value();
#if BBLITE_SHADOWS_CSM
    const bool csm_bound = at < slots.shader_csm_textures.size() &&
                          slots.shader_csm_textures[at].value != invalid_handle;
#else
    constexpr bool csm_bound = false;
#endif
    if (same_image && !render_bound && !csm_bound &&
        previous.data.sampler == texture.data.sampler &&
        previous.data.srgb == texture.data.srgb &&
        previous.data.rgba_width == texture.data.rgba_width &&
        previous.data.rgba_height == texture.data.rgba_height &&
        previous.data.invert_y == texture.data.invert_y &&
        previous.data.premultiply_alpha == texture.data.premultiply_alpha &&
        previous.data.gpu_source == texture.data.gpu_source)
        return;
    slots.shader_textures[at] = std::move(texture);
    if (at < slots.shader_render_textures.size())
        slots.shader_render_textures[at].reset();
#if BBLITE_SHADOWS_CSM
    if (at < slots.shader_csm_textures.size())
        slots.shader_csm_textures[at] = {};
#endif
    ++record.shader_texture_version;
    ++record.shader_resource_version;
}

// A render target's colour texture in the same slot: each draw binds the
// target's current texture, so a rebuilt target or a later write is what the
// next frame samples.
void set_shader_render_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    RenderTextureRef texture) {
    MaterialRecord& record = shader_material(engine, material);
    const bool transmission = texture.source == RenderTextureSource::transmission_color ||
                              texture.source == RenderTextureSource::transmission_depth;
    if (texture.source != RenderTextureSource::render_target && !transmission)
        throw std::runtime_error("setShaderTexture requires a render target or transmission texture.");
    const auto [slots, at] = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
    if (slots.shader_textures.size() <= at) {
        slots.shader_textures.resize(at + 1);
    }
    if (slots.shader_render_textures.size() <= at) {
        slots.shader_render_textures.resize(at + 1);
    }
    const auto& previous = slots.shader_render_textures[at];
    if (previous && previous->source == texture.source &&
        previous->target == texture.target && previous->task == texture.task &&
        previous->depth_only == texture.depth_only)
        return;
    slots.shader_render_textures[at] = texture;
    slots.shader_textures[at] = {};
#if BBLITE_SHADOWS_CSM
    if (at < slots.shader_csm_textures.size())
        slots.shader_csm_textures[at] = {};
#endif
    ++record.shader_texture_version;
    ++record.shader_resource_version;
}

void set_shader_storage_buffer(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    StorageBufferHandle buffer) {
    MaterialRecord& record = shader_material(engine, material);
    if (buffer.value >= engine.storage_buffers.size() ||
        ${recordAt("engine.storage_buffers", "buffer")}.disposed) {
        throw std::runtime_error("Invalid shader storage buffer.");
    }
    const auto [slots, at] = shader_slot_owner(engine, record, ShaderDeclarationList::storage_buffers, slot);
    if (slots.shader_storage_buffers.size() <= at) {
        slots.shader_storage_buffers.resize(at + 1);
    }
    if (slots.shader_storage_buffers[at] == buffer)
        return;
    slots.shader_storage_buffers[at] = buffer;
    ++record.shader_resource_version;
}

${lowerShaderStorageNameBinding(this.context)}

${declarationLists ? shaderDeclarationNamesCpp : ""}#if BBLITE_SHADOWS_CSM
void set_shader_csm_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    ShadowGeneratorHandle generator) {
    MaterialRecord& record = shader_material(engine, material);
    require_csm_receiver_generator(engine, generator);
    const auto [slots, at] = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
    if (slots.shader_textures.size() <= at) {
        slots.shader_textures.resize(at + 1);
    }
    if (slots.shader_csm_textures.size() <= at) {
        slots.shader_csm_textures.resize(at + 1);
    }
    if (slots.shader_csm_textures[at].value == generator.value)
        return;
    slots.shader_csm_textures[at] = generator;
    slots.shader_textures[at] = {};
    if (at < slots.shader_render_textures.size())
        slots.shader_render_textures[at].reset();
    ++record.shader_texture_version;
    ++record.shader_resource_version;
}
#endif

void set_shadow_caster_material(
    Engine& engine,
    MaterialHandle material,
    MaterialHandle caster) {
    MaterialRecord& record = shader_material(engine, material);
    static_cast<void>(shader_material(engine, caster));
    record.shadow_caster_material = caster;
}

// The same Texture2D slot, filled by caller-provided RGBA pixels. The pin has
// one Texture2D interface for file and pixels producers; the native material
// normalizes both to the TextureData record consumed by the PALs.
void set_shader_pixels_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    const PixelsTexture& texture) {
    require_planar_pixels_texture(texture);
    MaterialRecord& record = shader_material(engine, material);
    const auto [slots, at] = shader_slot_owner(engine, record, ShaderDeclarationList::samplers, slot);
    if (at < slots.shader_textures.size()) {
        const FileTexture& previous = slots.shader_textures[at];
        const bool render_bound = at < slots.shader_render_textures.size() &&
                                  slots.shader_render_textures[at].has_value();
#if BBLITE_SHADOWS_CSM
        const bool csm_bound = at < slots.shader_csm_textures.size() &&
                               slots.shader_csm_textures[at].value != invalid_handle;
#else
        constexpr bool csm_bound = false;
#endif
        if (!render_bound && !csm_bound && previous.data.pixels == texture.rgba.state() &&
            previous.data.sampler == texture.sampler && previous.data.srgb == texture.srgb &&
            previous.data.rgba_width == texture.width &&
            previous.data.rgba_height == texture.height &&
            previous.data.uv_transform == texture.uv_transform &&
            previous.data.uv_invert_y == texture.uv_invert_y &&
            !previous.data.invert_y && !previous.data.premultiply_alpha &&
            !previous.data.gpu_source)
            return;
    }
    FileTexture normalized;
    normalized.data = pixels_texture_image(texture);
    set_shader_texture(engine, material, slot, std::move(normalized));
}

void set_shader_pixels_texture(
    Engine& engine,
    MaterialHandle material,
    std::uint32_t slot,
    const StoredTexture& texture) {
    // The slot's declaration and the texture agree on depth, or the pin throws.
    const auto& info = upstream::shader_variant_info(shader_material(engine, material).shader_variant);
    shader_texture_slot_by_name(engine, material, info.samplers.at(slot), stored_texture_is_depth(texture));
    std::visit(
        [&](const auto& stored) {
            using T = std::decay_t<decltype(stored)>;
            if constexpr (std::is_same_v<T, FileTexture>) {
                set_shader_texture(engine, material, slot, stored);
            } else if constexpr (std::is_same_v<T, PixelsTexture>) {
                set_shader_pixels_texture(engine, material, slot, stored);
            } else if constexpr (std::is_same_v<T, SolidTexture>) {
                set_shader_texture(engine, material, slot, stored_file_texture(texture));
            } else if constexpr (std::is_same_v<T, RenderTexture>) {
                if (!stored.source)
                    throw std::runtime_error("Stored render textures require a render-target owner.");
                set_shader_render_texture(engine, material, slot, stored.source->reference);
            } else if constexpr (std::is_same_v<T, CsmReceiverTexture>) {
#if BBLITE_SHADOWS_CSM
                set_shader_csm_texture(engine, material, slot, stored.generator);
#else
                throw std::runtime_error("CSM receiver textures require CSM shadows.");
#endif
            } else {
                throw std::runtime_error(
                    "Sprite render textures bind to sprite atlases and renderers, not shader material slots.");
            }
        },
        texture);
}

void set_alpha_to_coverage(
    Engine& engine,
    MaterialHandle material,
    bool enabled) {
    shader_material(engine, material).alpha_to_coverage = enabled;
}

} // namespace bbl
`,
        };
    }

    /**
     * `pixels-texture.ts`: a texture the caller hands its own RGBA bytes.
     *
     * The bytes are baked, so what is lowered is the rest of the pin's
     * factory — the two size checks and the sampler, whose four fields the
     * caller may override and whose defaults are read off the pin's own
     * `?? "…"` rather than restated. A call naming none of them emits the
     * same text it always did, because the defaults ride the signature.
     * `writes` adds the lowered `updateTexture2DFromPixels`, `volumes` the
     * lowered `createTexture3DFromPixels`.
     */
    public lowerPixelsTextureFactory({
        writes = false,
        volumes = false,
    }: { writes?: boolean; volumes?: boolean } = {}): LoweredSource {
        const module = "src/texture/pixels-texture.ts";
        const { declaration } = this.context.functionDeclaration(
            module,
            "createTexture2DFromPixels",
        );
        // The sampler the pin settles when the caller overrides nothing,
        // which is every reached call. Each field is checked as the pin
        // writes it and then emitted through the shared name-to-enumerator
        // tables, so the default and the enumerator cannot drift apart and a
        // mode with no row fails generation naming it.
        const sampler = this.context.variableInitializer(
            declaration,
            "samplerDesc",
        );
        if (!ts.isObjectLiteralExpression(sampler)) {
            this.context.contractError(
                sampler,
                "Expected the pinned pixels-texture sampler literal.",
            );
        }
        const samplerDefault = (
            name: string,
            fallback: string,
            table: Readonly<Record<string, string>>,
        ): string => {
            this.context.assertExpressionShape(
                this.context.propertyInitializer(sampler, name),
                `options.${name} ?? "${fallback}"`,
                `createTexture2DFromPixels ${name}`,
            );
            const enumerator = table[fallback];
            if (!enumerator) {
                this.context.contractError(
                    sampler,
                    `Pinned createTexture2DFromPixels defaults ${name} to '${fallback}', which has no runtime enumerator.`,
                );
            }
            return enumerator;
        };
        const addressU = samplerDefault(
            "addressModeU",
            "clamp-to-edge",
            addressModeByPin,
        );
        const addressV = samplerDefault(
            "addressModeV",
            "clamp-to-edge",
            addressModeByPin,
        );
        const minFilter = samplerDefault(
            "minFilter",
            "nearest",
            textureFilterByPin,
        );
        const magFilter = samplerDefault(
            "magFilter",
            "nearest",
            textureFilterByPin,
        );
        // The byte count the pin requires, which the baked buffer has to
        // meet for the same reason it does upstream.
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "expected"),
            "width * height * 4",
            "createTexture2DFromPixels expected byte count",
        );
        const volumeFactory = volumes
            ? `
${lowerPixelsTexture3DFactory(this.context)}`
            : "";
        return {
            modulePath: module,
            symbolName: "createTexture2DFromPixels",
            header: "",
            source: `// ${this.context.provenance(module, "createTexture2DFromPixels")}
#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/pal.hpp>
${writes ? "#include <bblite/pal_pixels_texture.hpp>" : ""}
#include <optional>
#include <stdexcept>
#include <string>
#include <variant>

namespace bbl {

namespace {

PixelsTexture create_texture_2d_from_bytes(
    Engine& engine,
    std::vector<std::uint8_t> bytes,
    double width,
    double height,
    PixelsTextureOptions options) {
    if (width < 1.0 || height < 1.0) {
        throw std::runtime_error(
            "createTexture2DFromPixels: width/height must be >= 1");
    }
    PixelsTexture texture;
    texture.rgba = std::move(bytes);
    texture.width = static_cast<std::uint32_t>(width);
    texture.height = static_cast<std::uint32_t>(height);
    texture.srgb = options.srgb;
    texture.identity = engine.next_pixels_texture_identity++;
    const std::size_t expected =
        static_cast<std::size_t>(texture.width) *
        static_cast<std::size_t>(texture.height) * 4u;
    if (texture.rgba.size() < expected) {
        throw std::runtime_error(
            "createTexture2DFromPixels: data too short for " +
            std::to_string(texture.width) + "x" +
            std::to_string(texture.height) + " RGBA");
    }
    texture.sampler.min_filter =
        options.has_min_filter ? options.min_filter : ${minFilter};
    texture.sampler.mag_filter =
        options.has_mag_filter ? options.mag_filter : ${magFilter};
    texture.sampler.mipmap_mode = TextureMipmapMode::nearest;
    texture.sampler.address_u =
        options.has_address_u ? options.address_u : ${addressU};
    texture.sampler.address_v =
        options.has_address_v ? options.address_v : ${addressV};
    texture.sampler.max_anisotropy = 1.0f;
    texture.sampler.max_lod = 0.0f;
    return texture;
}

} // namespace

PixelsTexture create_texture_2d_from_pixels(
    Engine& engine,
    const std::string& path,
    double width,
    double height,
    PixelsTextureOptions options) {
    return create_texture_2d_from_bytes(
        engine, pal::read_binary_file(path), width, height, options);
}

PixelsTexture create_texture_2d_from_pixels(
    Engine& engine,
    const js::U8Array& pixels,
    double width,
    double height,
    PixelsTextureOptions options) {
    return create_texture_2d_from_bytes(
        engine, pixels.to_vector(), width, height, options);
}

// A whole-texture queue write: every copy and binding shares the texels.
void update_pixels_texture(
    [[maybe_unused]] Engine& engine,
    PixelsTexture& texture,
    const js::U8Array& pixels) {
    const std::size_t expected =
        static_cast<std::size_t>(texture.width) *
        static_cast<std::size_t>(texture.height) * 4u;
    if (pixels.size() < expected) {
        throw std::runtime_error(
            "update pixels texture: data too short");
    }
    texture.rgba = pixels.to_vector();
}
${
    writes
        ? `
${lowerPixelsTextureWrites(this.context)}
`
        : ""
}${volumeFactory}
} // namespace bbl
`,
        };
    }

    /**
     * The two scene-code Texture2D sources, in a translation unit of their
     * own.
     *
     * They live in the pin's own `src/texture/` rather than in any material
     * module, and a scene can reach them without reaching PBR at all -- a
     * custom shader material binding a loaded image is the case. Bundling
     * them into the PBR factory made `loadTexture2D` an undefined symbol
     * for such a scene, which is upstream's boundary expressed wrongly
     * here; `texture_pixels.cpp` already carries the third source this way.
     */
    public lowerFileTextureFactory(): LoweredSource {
        const solidModule = "src/texture/solid-texture.ts";
        const textureModule = "src/texture/texture-2d.ts";
        const { declaration: createSolidTexture } =
            this.context.functionDeclaration(
                solidModule,
                "createSolidTexture2D",
            );
        const quantizedChannels = this.context.countNodes(
            createSolidTexture,
            (node) =>
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                ts.isIdentifier(node.expression.expression) &&
                node.expression.expression.text === "Math" &&
                node.expression.name.text === "round" &&
                node.arguments.length === 1 &&
                ts.isBinaryExpression(node.arguments[0]!) &&
                node.arguments[0].operatorToken.kind ===
                    ts.SyntaxKind.AsteriskToken &&
                ts.isNumericLiteral(node.arguments[0].right) &&
                Number(node.arguments[0].right.text) === 255,
        );
        if (quantizedChannels !== 4) {
            this.context.contractError(
                createSolidTexture,
                `Expected four 8-bit quantized channels, found ${quantizedChannels}.`,
            );
        }
        if (
            !this.context.hasNode(
                createSolidTexture,
                (node) =>
                    ts.isPropertyAssignment(node) &&
                    this.context.propertyName(node.name) === "format" &&
                    ts.isStringLiteral(node.initializer) &&
                    node.initializer.text === "rgba8unorm",
            )
        ) {
            this.context.contractError(
                createSolidTexture,
                "Expected rgba8unorm solid textures.",
            );
        }
        // The sampler a solid texel is read through. `SolidTexture` carries
        // no sampler of its own -- the texel is the whole value -- so every
        // slot that binds one restates this choice in C++ (the Standard
        // diffuse setter and `node_material_texture`). Pinning the call
        // here is what makes those restatements checked rather than
        // remembered: a pin that switched to `getNearestSampler` would
        // otherwise keep shading through our linear filter.
        if (
            !this.context.hasNode(
                createSolidTexture,
                (node) =>
                    ts.isCallExpression(node) &&
                    ts.isIdentifier(node.expression) &&
                    node.expression.text === "getBilinearSampler",
            )
        ) {
            this.context.contractError(
                createSolidTexture,
                "Expected solid textures to sample through " +
                    "getBilinearSampler.",
            );
        }
        this.context.functionDeclaration(textureModule, "loadTexture2D");
        // `loadTexture2D` is the memoizing wrapper; the upload and the
        // sampler it builds live in the impl it defers to.
        const loadTexture = this.context.functionDeclaration(
            textureModule,
            "loadTexture2DImpl",
        ).declaration;
        // The sampler's anisotropy is the one pinned default that is a rule
        // rather than a constant: the intrinsic restates it beside the other
        // defaults, so the shape it restates is asserted here. A pin that
        // changes either arm, or the condition it forks on, refuses
        // generation instead of shading through a different filter.
        const anisotropy = this.context.findNodes(
            loadTexture,
            (node): node is ts.PropertyAssignment =>
                ts.isPropertyAssignment(node) &&
                this.context.propertyName(node.name) === "maxAnisotropy",
        )[0];
        if (!anisotropy) {
            this.context.contractError(
                loadTexture,
                "Pinned loadTexture2DImpl no longer sets maxAnisotropy.",
            );
        }
        this.context.assertExpressionShape(
            anisotropy.initializer,
            "allLinear ? 4 : 1",
            "loadTexture2D sampler anisotropy",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(loadTexture, "allLinear"),
            'minF === "linear" && magF === "linear" && mipF === "linear"',
            "loadTexture2D all-linear test",
        );
        return {
            modulePath: textureModule,
            symbolName: "loadTexture2D,createSolidTexture2D",
            header: "",
            source: `// ${this.context.provenance(
                textureModule,
                "loadTexture2D",
                `${solidModule}#createSolidTexture2D`,
            )}
#include <bblite/runtime.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_texture_texels.hpp>

#include <algorithm>
#include <cmath>

namespace bbl {

// src/texture/texture-2d.ts loadTexture2D: the encoded image bytes load at
// startup (the compiler materialized the asset), and the sampler mirrors the
// pinned defaults (linear filters, repeat addressing, invertY true, srgb
// false; mip sampling clamps to the base level when mipMaps is false).
FileTexture load_file_texture(
    Engine& engine,
    const TextureImageSource& source,
    TextureSamplerState sampler,
    bool invert_y,
    bool srgb,
    bool premultiply_alpha) {
    const auto key = file_texture_cache_key(source.name, sampler, invert_y, srgb, premultiply_alpha);
    if (const auto found = engine.file_texture_cache.find(key); found != engine.file_texture_cache.end()) {
        return found->second;
    }
    std::vector<std::uint8_t> bytes = pal::texture_image_bytes(source);
    return pal::cache_file_texture(engine, key, pal::decode_file_texture(
        file_texture_record(engine, sampler, invert_y, srgb, premultiply_alpha), std::move(bytes)));
}

SolidTexture create_solid_texture(
    Engine& engine,
    float r,
    float g,
    float b,
    float a) {
    // The pin's own rounding, performed once. The texel is what reaches the
    // GPU; the float view is that same byte over 255, because a slot that
    // bakes the texture into a fallback and a slot that uploads it must not
    // disagree about the value.
    const auto quantize = [](float value) {
        return static_cast<std::uint8_t>(
            std::lround(std::clamp(value, 0.0f, 1.0f) * 255.0f));
    };
    SolidTexture texture;
    texture.identity = engine.next_file_texture_identity++;
    texture.texel = {quantize(r), quantize(g), quantize(b), quantize(a)};
    texture.color = Color4{
        static_cast<float>(texture.texel[0]) / 255.0f,
        static_cast<float>(texture.texel[1]) / 255.0f,
        static_cast<float>(texture.texel[2]) / 255.0f,
        static_cast<float>(texture.texel[3]) / 255.0f,
    };
    return texture;
}

} // namespace bbl
`,
        };
    }

    /** `alphaCutoff`: the scene reaches `setPbrAlphaCutoff`. */
    public lowerPbrMaterialFactory(
        options: { alphaCutoff?: boolean } = {},
    ): LoweredSource {
        const pbrModule = "src/material/pbr/pbr-material.ts";
        // The opt-in setters replaced the unlit/skyboxMode options. Each is
        // one stamp plus an unconditional extension registration, and the
        // stamped field name is what `composeScenePbrVariants` hands the
        // pinned composer: a renamed one would compose a fragment missing
        // that arm rather than failing, so every stamp is pinned by shape.
        // The `isEnabled` guards stay where the pin keeps them, in the UBO
        // writers.
        for (const [module, symbol, stamp] of [
            ["set-unlit.ts", "setPbrUnlit", "mat._unlit = true"],
            ["set-skybox.ts", "setPbrSkybox", "mat._skyboxMode = true"],
            ["set-emissive.ts", "setPbrEmissive", "mat._emissiveColor = color"],
            ["set-sheen.ts", "setPbrSheen", "mat._sheen = sheen"],
            [
                "set-clearcoat.ts",
                "setPbrClearCoat",
                "mat._clearCoat = clearCoat",
            ],
            [
                "set-iridescence.ts",
                "setPbrIridescence",
                "mat._iridescence = iridescence",
            ],
            // The lightmap's own stamp is a public field rather than a
            // `_x`, and it is the one the extension's `detect` reads first
            // (`if (!m.lightmapTexture) return { f: 0, f2: 0 }`), so a
            // rename there would compose every lightmapped material as an
            // ordinary one rather than failing.
            [
                "enable-pbr-lightmap.ts",
                "setPbrLightmap",
                "material.lightmapTexture = texture",
            ],
        ] as const) {
            const { declaration } = this.context.functionDeclaration(
                `src/material/pbr/${module}`,
                symbol,
            );
            // `setPbrUnlit`'s optional tint is a second assignment, so the
            // stamp is located by its own left-hand path rather than by
            // being the only one.
            const target = stamp.slice(0, stamp.indexOf(" "));
            const stamps = this.context
                .findNodes(
                    declaration,
                    (node): node is ts.BinaryExpression =>
                        ts.isBinaryExpression(node) &&
                        node.operatorToken.kind === ts.SyntaxKind.EqualsToken,
                )
                .filter(
                    (node) =>
                        this.context.propertyPath(node.left)?.join(".") ===
                        target,
                );
            if (stamps.length !== 1) {
                this.context.contractError(
                    declaration,
                    `Expected ${symbol} to stamp ${stamp}.`,
                );
            }
            this.context.assertExpressionShape(stamps[0]!, stamp, symbol);
        }
        const { declaration: createPbrMaterial } =
            this.context.functionDeclaration(pbrModule, "createPbrMaterial");
        const returned = this.context.returnObject(createPbrMaterial);
        this.context.assertExpressionShape(
            this.context.propertyInitializer(returned, "_buildGroup"),
            "getPbrGroupBuilder()",
            "PBR material group builder",
        );
        if (
            !returned.properties.some(
                (property) =>
                    ts.isSpreadAssignment(property) &&
                    ts.isIdentifier(property.expression) &&
                    property.expression.text === "props",
            )
        ) {
            this.context.contractError(
                returned,
                "Expected PBR props to be preserved.",
            );
        }
        const uboVersion = this.context.propertyInitializer(
            returned,
            "_uboVersion",
        );
        if (!ts.isNumericLiteral(uboVersion) || Number(uboVersion.text) !== 0) {
            this.context.contractError(
                uboVersion,
                "Expected initial PBR UBO version 0.",
            );
        }
        return {
            modulePath: pbrModule,
            symbolName:
                "createPbrMaterial,setPbrUnlit,setPbrSkybox,setPbrEmissive,setPbrIridescence,setPbrLightmap,setPbrMetallicReflectance,setPbrSubsurface" +
                (options.alphaCutoff ? ",setPbrAlphaCutoff" : ""),
            header: "",
            source: `// ${this.context.provenance(pbrModule, "createPbrMaterial")}
#include <bblite/runtime.hpp>

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <utility>

namespace bbl {

${lowerPbrGammaAlbedo(this.context)}${options.alphaCutoff ? lowerPbrAlphaCutoff(this.context) : ""}
// createPbrMaterial's texture props and their assignments: the slot takes
// the texture whole, whatever its storage -- texels, sampler and the
// texture-object properties (a base colour's encoding travels with the
// image, as upstream keeps the format on the Texture2D its caller made) --
// and the base colour keeps its source texture for reads. The pinned
// collector binds each slot with its own sampler; a counted slot rebinds.
void set_pbr_texture(
    Engine& engine,
    MaterialHandle material,
    MaterialTextureSlot slot,
    StoredTexture texture) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    TextureData data = stored_texture_data(texture);
    switch (slot) {
    case MaterialTextureSlot::base_color:
        record.base_color_texture = std::move(data);
        record.source_albedo_texture = std::move(texture);
        record.has_public_base_color_texture = true;
        return;
    case MaterialTextureSlot::orm:
        record.metallic_roughness_texture = std::move(data);
        ++record.orm_texture_generation;
        return;
    case MaterialTextureSlot::normal:
        record.normal_texture = std::move(data);
        return;
    case MaterialTextureSlot::occlusion:
        record.has_occlusion_texture = data.has_image();
        record.occlusion_texture = std::move(data);
        ++record.occlusion_texture_generation;
        return;
    case MaterialTextureSlot::bent_normal:
        record.bent_normal_texture = std::move(data);
        return;
    case MaterialTextureSlot::emissive:
    case MaterialTextureSlot::diffuse:
        break;
    }
    throw std::runtime_error("The texture slot is no PBR texture prop.");
}

// src/material/pbr/set-unlit.ts and set-skybox.ts: the optional PBR
// features are opt-in setters that flag an existing material and
// register their fragment extension.
void set_pbr_unlit(
    Engine& engine,
    MaterialHandle material,
    std::optional<Color3> unlit_color) {
    ${recordAt("engine.materials", "material")}.unlit = true;
    // The pin guards the store, so a call without a tint leaves whatever
    // tint the material already carries rather than resetting it.
    if (unlit_color) {
        ${recordAt("engine.materials", "material")}.unlit_color = *unlit_color;
    }
}

void set_pbr_emissive(
    Engine& engine,
    MaterialHandle material,
    Color3 color) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.emissive_factor = color;
    record.has_emissive_color = true;
}

// set-metallic-reflectance.ts conditionally copies the supplied fields and
// always registers the reflectance fragment. Registration is represented in
// the scene-material manifest; the native record holds the fields its pinned
// UBO writer and texture bindings read.
void set_pbr_metallic_reflectance(
    Engine& engine,
    MaterialHandle material,
    bool has_color,
    Color3 color,
    FileTexture metallic_texture,
    FileTexture reflectance_texture) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.has_metallic_reflectance = true;
    if (has_color) {
        record.metallic_reflectance_color = color;
    }
    if (metallic_texture.data.has_image()) {
        record.metallic_reflectance_texture =
            std::move(metallic_texture.data);
    }
    if (reflectance_texture.data.has_image()) {
        record.reflectance_texture =
            std::move(reflectance_texture.data);
    }
}

// set-subsurface.ts assigns the nested record and registers its fragment.
// This reached slice carries the scalar translucency inputs and the one
// linear thickness map Scene 26 supplies.
void set_pbr_subsurface(
    Engine& engine,
    MaterialHandle material,
    float intensity,
    Color3 color,
    Color3 diffusion_distance,
    float minimum_thickness,
    float maximum_thickness,
    FileTexture thickness_texture) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.has_subsurface = true;
    record.subsurface_intensity = intensity;
    record.subsurface_color = color;
    record.subsurface_diffusion_distance = diffusion_distance;
    record.subsurface_minimum_thickness = minimum_thickness;
    record.subsurface_maximum_thickness = maximum_thickness;
    if (thickness_texture.data.has_image()) {
        record.thickness_texture = std::move(thickness_texture.data);
    }
}

void set_pbr_skybox(Engine& engine, MaterialHandle material) {
    ${recordAt("engine.materials", "material")}.skybox_mode = true;
}

// src/material/pbr/set-sheen.ts, set-clearcoat.ts and set-iridescence.ts
// store the layer's props whole, and each fragment's writer skips a layer
// that is not \`isEnabled\` (\`has_sheen\`, \`has_clearcoat\`,
// \`has_iridescence\`). The compiler resolved the writers' own defaults at
// the call site, so the values arrive already defaulted.
void set_pbr_sheen(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    Color3 color,
    float roughness,
    float intensity) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.has_sheen = enabled;
    record.sheen_color = color;
    record.sheen_roughness = roughness;
    record.sheen_intensity = intensity;
}

// The sheen tint texture modulates the colour. It is applied whether or not
// the layer is enabled, matching the pin, where the props object carries the
// texture and the UBO writer is what consults isEnabled.
void set_pbr_sheen_texture(
    Engine& engine,
    MaterialHandle material,
    FileTexture texture) {
    ${recordAt("engine.materials", "material")}.sheen_color_texture =
        std::move(texture.data);
}

void set_pbr_clearcoat(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    float intensity,
    float roughness,
    float index_of_refraction,
    float normal_scale) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.has_clearcoat = enabled;
    record.clearcoat_intensity = intensity;
    record.clearcoat_roughness = roughness;
    record.clearcoat_index_of_refraction = index_of_refraction;
    record.clearcoat_normal_scale = normal_scale;
}

void set_pbr_iridescence(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    float intensity,
    float index_of_refraction,
    float minimum_thickness,
    float maximum_thickness) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.has_iridescence = enabled;
    record.iridescence_intensity = intensity;
    record.iridescence_index_of_refraction = index_of_refraction;
    record.iridescence_minimum_thickness = minimum_thickness;
    record.iridescence_maximum_thickness = maximum_thickness;
}

// src/material/pbr/enable-pbr-lightmap.ts#setPbrLightmap. The setter's other
// four stamps -- the coord index, the shadowmap blend, the gamma decode and
// the _uv2Mask claim -- are composition input, already spent on the variant
// this material draws through; what survives to run time is the texture the
// extension's own bind hook binds and the level writeLightmapUBO reads,
// whose nullish 1 the record's own default carries.
void set_pbr_lightmap(
    Engine& engine,
    MaterialHandle material,
    FileTexture texture,
    float level) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.lightmap_texture = std::move(texture.data);
    record.lightmap_level = level;
}

// src/material/pbr/fragments/anisotropy-fragment.ts#pbrExt.writeUbo: the
// isEnabled guard is the writer's own, so a disabled layer writes no slice.
// The defaults -- an intensity of one and a [1, 0] direction -- are that
// same writer's own nullish arms, resolved at the call site.
void set_pbr_anisotropy(
    Engine& engine,
    MaterialHandle material,
    bool enabled,
    float intensity,
    Vec2 direction) {
    MaterialRecord& record = ${recordAt("engine.materials", "material")};
    record.has_anisotropy = enabled;
    record.anisotropy_intensity = intensity;
    record.anisotropy_direction = direction;
}

MaterialHandle create_pbr_material(
    Engine& engine,
    PbrMaterialOptions options) {
    MaterialRecord material;
${pbrMaterialRecordSeedCpp("material", "    ")}
    material.source_pbr_group_builder = true;
    material.pbr_composition_profile = options.composition_profile;
    // The pin's createPbrMaterial is {...props}: a solid texture IS the
    // texture -- createSolidTexture2D writes the rounded texel into a 1x1
    // rgba8unorm sampled without decode -- and the factors stay the options'
    // values. The texels ride the slots' fallback bytes; folding them into
    // the factors would double-apply against the composed fragment, which
    // samples the slot and declares no factor field for them.
    material.base_color_fallback = options.base_color.texel;
    material.base_color_srgb = false;
    material.orm_fallback = options.orm.texel;
    material.base_color_factor = options.base_color_factor;
    material.has_public_base_color_texture = options.has_base_color_texture;
    if (options.has_base_color_texture) {
        material.source_albedo_texture = options.base_color;
    }
    material.source_base_color_factor = std::move(options.source_base_color_factor);
    project_material_source_colors(material);
    material.roughness_factor = options.roughness_factor;
    material.metallic_factor = options.metallic_factor;
    material.direct_intensity = options.direct_intensity;
    material.environment_intensity = options.environment_intensity;
    material.alpha = options.alpha;
    material.reflectance = options.reflectance;
    material.unlit = options.unlit;
    material.double_sided = options.double_sided;
    material.source_double_sided = options.source_double_sided;
    material.specular_aa = options.specular_aa;
    material.skybox_mode = options.skybox_mode;
    material.transmission_factor = options.transmission_factor;
    material.index_of_refraction = options.index_of_refraction;
    material.thickness = options.thickness;
    material.use_thickness_as_depth = options.use_thickness_as_depth;
    material.attenuation_color = options.attenuation_color;
    material.attenuation_distance = options.attenuation_distance;
    material.occlusion_strength = options.occlusion_strength;
    material.use_physical_light_falloff = options.use_physical_light_falloff;
    material.metallic_f0_factor = options.metallic_f0_factor;
    material.specular_weight = options.metallic_f0_factor;
    material.has_ior = false;
    material.has_volume = options.has_volume;
    // The authored \`alphaBlend\` only: the alpha half of the pin's blend
    // term is read live when the renderer buckets the draw.
    material.alpha_mode = options.alpha_blend
        ? MaterialAlphaMode::blend
        : MaterialAlphaMode::opaque;
    material.has_occlusion_texture = true;
    return store_material_record(engine, std::move(material));
}

} // namespace bbl
`,
        };
    }

    /**
     * The two Standard texture slots a frame-graph attachment can fill.
     *
     * They are one lowering because they are one shape: store the
     * reference, raise the flag. Each is gated on the feature named after
     * it, so a scene reaching neither compiles neither -- which is what
     * kept them apart before, in the Standard factory and the no-colour
     * view TU, neither of which is named for them.
     */
    public lowerStandardMaterialSetters(
        reached: StandardMaterialSetters,
    ): LoweredSource {
        const {
            diffuse,
            emissive,
            pixels,
            solid,
            diffuseFile,
            emissiveFile,
            lightmapFile,
            bumpFile,
            uvTransform,
            plugins,
            pluginTextures,
        } = reached;
        // The material module that owns `diffuseTexture` -- the property
        // every arm below writes. `rtt.ts` is where only ONE of the sources
        // comes from, so naming it here attributed the pixels setter and the
        // enabler to a module that contains neither.
        const materialModule =
            "src/material/standard/create-standard-material.ts";
        if (lightmapFile) {
            const declaration = this.context.functionDeclaration(
                "src/material/standard/set-std-lightmap.ts",
                "setStandardLightmapTexture",
            ).declaration;
            this.context.assertStatementShapes(
                declaration,
                declaration.body!.statements,
                "mat._lightmapTexture = texture; _registerStdExt(stdLightmapExt);",
                "Standard lightmap setter and extension registration",
            );
        }
        if (bumpFile) {
            const declaration = this.context.functionDeclaration(
                "src/material/standard/set-std-bump.ts",
                "setStandardBumpTexture",
            ).declaration;
            this.context.assertStatementShapes(
                declaration,
                declaration.body!.statements,
                "mat._bumpTexture = texture; _registerStdExt(bumpStdExt);",
                "Standard bump setter and extension registration",
            );
        }
        if (uvTransform) {
            // The pin's enabler is a mark plus a lazy module preload; the
            // preload has no native counterpart, so the assignment is the
            // whole of it and its shape is asserted before it is restated
            // as a record write.
            const marks = this.context
                .functionDeclaration(
                    "src/material/enable-material-uv-transform.ts",
                    "enableMaterialUvTransform",
                )
                .declaration.body!.statements.filter((statement) =>
                    ts.isExpressionStatement(statement),
                );
            if (marks.length !== 1) {
                throw new Error(
                    "Pinned enableMaterialUvTransform no longer marks the " +
                        "material with exactly one statement.",
                );
            }
            this.context.assertExpressionShape(
                marks[0]!.expression,
                "std._hasUvTx = true",
                "enableMaterialUvTransform mark",
            );
        }
        return {
            modulePath: materialModule,
            symbolName: [
                ...(diffuse ? ["material.diffuseTexture"] : []),
                ...(emissive ? ["setStandardEmissiveTexture"] : []),
                ...(pixels ? ["material.diffuseTexture#pixels"] : []),
                ...(solid ? ["material.diffuseTexture#solid"] : []),
                ...(diffuseFile ? ["material.diffuseTexture#file"] : []),
                ...(emissiveFile ? ["setStandardEmissiveTexture#file"] : []),
                ...(lightmapFile ? ["setStandardLightmapTexture"] : []),
                ...(bumpFile ? ["setStandardBumpTexture"] : []),
                ...(uvTransform ? ["enableMaterialUvTransform"] : []),
                ...(plugins ? ["material.plugins"] : []),
                ...(pluginTextures ? ["material.plugins#bindTextures"] : []),
            ].join(","),
            header: "",
            source: `// ${this.context.provenance(
                materialModule,
                "diffuseTexture",
                [
                    ...(diffuse || emissive
                        ? ["src/texture/rtt.ts#createRenderTargetTexture"]
                        : []),
                    ...(emissive
                        ? [
                              "src/material/standard/set-std-emissive.ts" +
                                  "#setStandardEmissiveTexture",
                          ]
                        : []),
                    ...(pixels ? ["src/texture/pixels-texture.ts"] : []),
                    ...(solid ? ["src/texture/solid-texture.ts"] : []),
                    ...(diffuseFile || emissiveFile
                        ? ["src/texture/texture-2d.ts"]
                        : []),
                    ...(uvTransform
                        ? [
                              "src/material/enable-material-uv-transform.ts" +
                                  "#enableMaterialUvTransform",
                          ]
                        : []),
                    ...(plugins
                        ? [
                              "src/material/plugin/std-plugin-bridge.ts" +
                                  "#registerStdPlugins",
                          ]
                        : []),
                    ...(pluginTextures
                        ? [
                              "src/material/plugin/plugin-bridge-shared.ts" +
                                  "#bindPluginTextures",
                          ]
                        : []),
                ].join(" and "),
            )}
#include <bblite/runtime.hpp>
${
    diffuseFile && pixels
        ? "#include <bblite/features/standard_diffuse_render_texture.hpp>\n"
        : ""
}#include <stdexcept>

namespace bbl {

namespace {

MaterialRecord& standard_slot_material(
    Engine& engine,
    MaterialHandle material) {
    if (!handle_names_record(engine.materials, material)) {
        throw std::runtime_error("Invalid material handle.");
    }
    return ${recordAt("engine.materials", "material")};
}

} // namespace
${
    diffuse || pixels || solid || diffuseFile
        ? `
// Upstream diffuseTexture is ONE field, and every write to it replaces
// whatever was there. The record splits it into two representations -- a
// render-target reference behind has_diffuse_render_texture, and the
// base_color_texture bytes -- and the render-target half WINS at binding
// resolution in both PALs, so a slot left holding a stale mark shades
// through the wrong texture or aborts the pass outright. Every arm below
// therefore takes the slot through this, which empties both halves first.
// One writer per slot is the type-level rule; clearing per arm was the
// whack-a-mole that made this necessary.
TextureData& take_standard_diffuse_slot(
    Engine& engine,
    MaterialHandle material) {
    MaterialRecord& record = standard_slot_material(engine, material);
    record.has_diffuse_render_texture = false;
    record.base_color_texture = TextureData{};
    record.source_albedo_texture.reset();
    return record.base_color_texture;
}
`
        : ""
}${
                diffuse
                    ? `
// The plain material.diffuseTexture write, for the one source the reached
// slice gives it: a colour render target.
//
// rtt.ts hands that attachment back as a Texture2D carrying invertY: true,
// and isStandardUvInverted reads exactly that property off the diffuse
// texture, so the material's UV block flips V. A loaded image carries no
// such property -- loadTexture2D flips at upload instead -- which is why
// the record's uv_invert_y and invert_y are separate fields.
void set_standard_diffuse_render_texture(
    Engine& engine,
    MaterialHandle material,
    RenderTextureRef texture) {
    take_standard_diffuse_slot(engine, material).uv_invert_y = true;
    MaterialRecord& record = standard_slot_material(engine, material);
    record.diffuse_render_texture = texture;
    // Set after the take, which clears it: this is the arm the mark
    // belongs to.
    record.has_diffuse_render_texture = true;
}
`
                    : ""
            }${
                emissive
                    ? `
// The pinned setter stores the texture and registers the emissive
// extension; registration is a bundling concern with no native
// counterpart, because generation composes against every Standard
// extension the pin ships.
void set_standard_emissive_texture(
    Engine& engine,
    MaterialHandle material,
    RenderTextureRef texture) {
    MaterialRecord& record = standard_slot_material(engine, material);
    record.emissive_render_texture = texture;
    record.has_emissive_render_texture = true;
}
`
                    : ""
            }${
                pixels
                    ? `
// The same slot, filled by a createTexture2DFromPixels texture. Upstream
// has one Texture2D whatever built it and the assignment is a plain field
// write, so the record takes the texels, the sampler, and the texture-object
// properties a marked material's UV transform reads back. rgba_width/height
// are what tell the shared upload these bytes are already texels rather than
// an encoded file.
void set_standard_diffuse_pixels_texture(
    Engine& engine,
    MaterialHandle material,
    const PixelsTexture& texture) {
    take_standard_diffuse_slot(engine, material) = pixels_texture_data(texture);
    standard_slot_material(engine, material).source_albedo_texture = texture;
}
`
                    : ""
            }${
                solid
                    ? `
// The same slot, filled by a createSolidTexture2D texture -- the fourth
// source it takes. That factory is the pin's own one-texel Texture2D: it
// rounds the four channels into a 1x1 rgba8unorm texture and samples it
// through getBilinearSampler. So the slot carries the texel as
// already-decoded bytes, through the one solid_texture_data every slot that
// takes a solid texture shares. The whole TextureData is replaced because
// the pin replaces the Texture2D object, and uv_invert_y stays false
// because the returned object carries no invertY property, which is exactly
// what isStandardUvInverted reads back off the diffuse slot.
void set_standard_diffuse_solid_texture(
    Engine& engine,
    MaterialHandle material,
    const SolidTexture& texture) {
    take_standard_diffuse_slot(engine, material) =
        solid_texture_data(texture);
    standard_slot_material(engine, material).source_albedo_texture = texture;
}
`
                    : ""
            }${
                diffuseFile
                    ? `
// The same slot, filled by a loaded image -- the third source it takes, and
// the one the .babylon loader already fills for a material it builds. The
// texture object travels whole because the pin has one Texture2D whatever
// loaded it: the upload flip, the sampler and the texture-object invertY
// the Standard UV block reads are all properties of the texture rather than
// of the slot.
void set_standard_diffuse_file_texture(
    Engine& engine,
    MaterialHandle material,
    const FileTexture& texture) {
    take_standard_diffuse_slot(engine, material) = texture.data;
    standard_slot_material(engine, material).source_albedo_texture = texture;
}
`
                    : ""
            }${
                diffuseFile && pixels
                    ? `
// Runtime dispatch for a stored texture whose concrete variant is unknown at
// lowering time. Emitted here rather than in runtime.hpp so the shared PCH
// stays free of per-scene feature macro headers.
void set_standard_diffuse_texture(
    Engine& engine,
    MaterialHandle material,
    const StoredTexture& texture) {
    std::visit(
        [&](const auto& source) {
            using T = std::decay_t<decltype(source)>;
            if constexpr (std::is_same_v<T, FileTexture>) {
                set_standard_diffuse_file_texture(engine, material, source);
            } else if constexpr (std::is_same_v<T, PixelsTexture>) {
                set_standard_diffuse_pixels_texture(engine, material, source);
            } else if constexpr (std::is_same_v<T, SolidTexture>) {
                set_standard_diffuse_file_texture(
                    engine, material, solid_file_texture(source));
            } else if constexpr (std::is_same_v<T, RenderTexture>) {
#if BBLITE_STANDARD_DIFFUSE_RENDER_TEXTURE
                if (!source.source) {
                    throw std::runtime_error(
                        "Stored render textures require a render-target owner.");
                }
                set_standard_diffuse_render_texture(
                    engine, material, source.source->reference);
#else
                static_cast<void>(source);
                throw std::runtime_error(
                    "Standard diffuse render textures were not enabled for this build.");
#endif
            } else {
                static_cast<void>(source);
                throw std::runtime_error(
                    "Sprite render textures bind to sprite atlases and renderers, not standard material diffuse slots.");
            }
        },
        texture);
}
`
                    : ""
            }${
                emissiveFile
                    ? `
// setStandardEmissiveTexture over a loaded image. The render-texture arm
// beside it writes its own pair because a render target is bound as a view
// rather than uploaded; an image fills the record slot the .babylon loader
// fills, and the composed variant takes the non-depth arm of the pin's own
// emissive extension because only a depth render target carries
// _sampleType === "depth".
void set_standard_emissive_file_texture(
    Engine& engine,
    MaterialHandle material,
    const FileTexture& texture) {
    standard_slot_material(engine, material).emissive_texture = texture.data;
}
`
                    : ""
            }${
                lightmapFile
                    ? `
// set-std-lightmap.ts: the file texture retains its upload, sampler,
// transform and encoding. Generation performs the extension registration.
void set_standard_lightmap_texture(Engine& engine, MaterialHandle material, const FileTexture& texture) {
    auto& record = standard_slot_material(engine, material);
    if (!record.standard_material) throw std::runtime_error("Standard lightmap requires a Standard material.");
    record.lightmap_texture = texture.data;
}
`
                    : ""
            }${
                bumpFile
                    ? `
// set-std-bump.ts: the normal-map slot the .babylon loader fills, from a
// loaded image or null. Generation performs the extension registration.
// Generation refuses a render target's texture it knows of; one held as
// data (its facade) refuses here.
void set_standard_bump_texture(Engine& engine, MaterialHandle material, const StoredTexture& texture) {
    auto& record = standard_slot_material(engine, material);
    if (!record.standard_material) throw std::runtime_error("Standard bump texture requires a Standard material.");
    if (stored_render_texture(texture)) throw std::runtime_error(${stringLiteral(renderTargetTextureRefusal(STANDARD_BUMP_SLOT))});
    record.bump_texture = stored_texture_data(texture);
}
`
                    : ""
            }${
                uvTransform
                    ? `
// src/material/enable-material-uv-transform.ts enableMaterialUvTransform
//
// Upstream this marks the material and preloads the extension's fragment
// module so the group builder can compose it. Generation composes against
// the extension either way, so the mark is the whole native contract: it is
// what stdUvTransformExt._meshFeatures reads back, and therefore what
// standard_material_features ORs into the variant key.
void enable_material_uv_transform(
    Engine& engine,
    MaterialHandle material) {
    standard_slot_material(engine, material).has_uv_transform = true;
}
`
                    : ""
            }${
                plugins
                    ? `
// src/material/plugin/std-plugin-bridge.ts registerStdPlugins
//
// Upstream this walks the scene's meshes and pre-bakes a per-signature
// index into each Standard plugin material's cached _renderFeatures, because
// _computeStandardMaterialFeatures is not extension-extensible and the index
// has to be there before the build reads it. Generation performs the same
// numbering (the pin is handed the lists in this order and checked), so what
// travels here is the index the material carries -- and
// standard_material_features shifts it back into the variant key exactly as
// the pin's OR does.
void set_material_plugins(
    Engine& engine,
    MaterialHandle material,
    std::uint8_t signature_index) {
    MaterialRecord& record = standard_slot_material(engine, material);
    record.plugin_signature_index = signature_index;
    // Upstream a second \`material.plugins = [...]\` replaces the list the
    // bridge reads, so the textures the previous list bound go with it.
    record.plugin_textures.clear();
    record.plugin_uniform_writers.reset();
    record.plugin_uniform_states.clear();
}

// \`material.plugins = [...material.plugins, plugin]\`: the list grows, so the
// textures and uniform writers its earlier plugins bound stay, and the new
// plugin's follow them.
void set_material_plugin_signature(
    Engine& engine,
    MaterialHandle material,
    std::uint8_t signature_index) {
    standard_slot_material(engine, material).plugin_signature_index = signature_index;
}

void add_material_plugin_uniform_writer(
    Engine& engine, MaterialHandle material, MaterialRecord::PluginUniformWriter writer) {
    auto& writers = standard_slot_material(engine, material).plugin_uniform_writers;
    if (!writers) writers = std::make_shared<std::vector<MaterialRecord::PluginUniformWriter>>();
    writers->push_back(std::move(writer));
}
`
                    : ""
            }${
                pluginTextures
                    ? `
// src/material/plugin/plugin-bridge-shared.ts bindPluginTextures
//
// One texture a plugin's bindTextures pushed, appended in that order --
// which is the order the pin pushes the bind entries in, and therefore the
// order the composed fragment declared its getSamplers pairs. This arm
// takes a createTexture2DFromPixels texture: the texels are the value, and
// rgba_width/height are what tell the shared upload so.
void add_material_plugin_pixels_texture(
    Engine& engine,
    MaterialHandle material,
    const PixelsTexture& texture,
    std::string texture_name,
    std::string sampler_name) {
    standard_slot_material(engine, material)
        .plugin_textures.push_back(MaterialPluginTexture{
            pixels_texture_data(texture), std::move(texture_name), std::move(sampler_name)});
}

// The same binding filled by a loaded image. The texture object travels
// whole because the pin has one Texture2D whatever loaded it: the upload
// flip, the sampler and the encoding its view takes are the texture's.
void add_material_plugin_file_texture(
    Engine& engine,
    MaterialHandle material,
    const FileTexture& texture,
    std::string texture_name,
    std::string sampler_name) {
    standard_slot_material(engine, material).plugin_textures.push_back(
        MaterialPluginTexture{texture.data, std::move(texture_name), std::move(sampler_name)});
}
`
                    : ""
            }
} // namespace bbl
`,
        };
    }

    public lowerStandardMaterialFactory(): LoweredSource {
        const modulePath = "src/material/standard/create-standard-material.ts";
        const symbolName = "createStandardMaterial";
        const { file, declaration } = this.context.functionDeclaration(
            modulePath,
            symbolName,
        );
        const returnStatement = declaration.body!.statements.find(
            (statement): statement is ts.ReturnStatement =>
                ts.isReturnStatement(statement) &&
                statement.expression !== undefined,
        );
        if (!returnStatement?.expression)
            throw new Error("Upstream standard material return was not found.");
        const object = unwrapExpression(returnStatement.expression);
        if (!ts.isObjectLiteralExpression(object))
            throw new Error("Upstream standard material defaults changed.");
        const tuple = (name: string): string =>
            this.context.cppColor3(
                this.context.numericTuple(
                    this.context.propertyInitializer(object, name),
                    file,
                ),
            );
        const scalar = (name: string): string =>
            this.context.floatLiteral(
                this.context.numericValue(
                    this.context.propertyInitializer(object, name),
                    file,
                ),
            );
        return {
            modulePath,
            symbolName,
            header: "",
            source: `// ${this.context.provenance(modulePath, symbolName)}
#include <bblite/runtime.hpp>

namespace bbl {

MaterialHandle create_standard_material(Engine& engine) {
    MaterialRecord material;
    material.standard_material = true;
    material.source_group_builder = ${materialGroupIdentity(this.context, "standard")};
    material.diffuse_color = ${tuple("diffuseColor")};
    material.source_diffuse_color = std::make_shared<std::vector<double>>(
        std::initializer_list<double>{${this.context.numericTuple(this.context.propertyInitializer(object, "diffuseColor"), file).join(", ")}});
    material.alpha = ${scalar("alpha")};
    material.specular_color = ${tuple("specularColor")};
    material.specular_power = ${scalar("specularPower")};
    material.emissive_factor = ${tuple("emissiveColor")};
    material.ambient_color = ${tuple("ambientColor")};
    material.lightmap_level = ${scalar("lightmapLevel")};
    material.lightmap_coord_index = ${scalar("lightmapCoordIndex")};
    material.lightmap_shadowmap = ${(() => {
        const value = this.context.propertyInitializer(
            object,
            "useLightmapAsShadowmap",
        );
        if (
            value.kind !== ts.SyntaxKind.TrueKeyword &&
            value.kind !== ts.SyntaxKind.FalseKeyword
        )
            return this.context.contractError(
                value,
                "Standard lightmap blend default must be boolean.",
            );
        return value.kind === ts.SyntaxKind.TrueKeyword;
    })()};
    // MaterialRecord's own default is the glTF MASK cutoff, which the
    // loader wants and this factory does not: the pin ships
    // \`alphaCutOff: 0\`, no alpha test at all. Folding it here is what
    // keeps a scene-created Standard material from discarding the texels
    // a loaded one is supposed to.
    material.alpha_cutoff = ${scalar("alphaCutOff")};
    return store_material_record(engine, std::move(material));
}

} // namespace bbl
`,
        };
    }

    /**
     * `releaseMaterialViewGpu`: a shader material view drops the custom
     * uniform state it does not share with its source, and its next use
     * repacks from zero bytes, as `ensureCustomUbo` recreates the buffer.
     */
    private lowerMaterialViewGpuRelease(): string {
        const module = "src/material/shader/shader-material-view-gpu.ts";
        const { declaration: release } = this.context.functionDeclaration(
            module,
            "releaseMaterialViewGpu",
        );
        this.context.assertStatementShapes(
            release,
            release.body!.statements,
            "if (isMaterialView(view) && isShaderMaterial(view)) { _retireShaderMaterialViewGpu(engine, view); }",
            "Material view GPU release",
        );
        const { declaration: retire } = this.context.functionDeclaration(
            module,
            "_retireShaderMaterialViewGpu",
        );
        this.context.assertStatementShapes(
            retire,
            retire.body!.statements,
            'if (!Object.hasOwn(view, "_shaderCustomUbo") || !view._shaderCustomUbo) { return; } const buffer = view._shaderCustomUbo; const owner = Object.hasOwn(view, "_shaderCustomEngine") ? view._shaderCustomEngine : undefined; view._shaderCustomUbo = null; view._shaderCustomData = null; view._shaderCustomBytes = null; view._shaderCustomVersion = -1; view._shaderCustomEngine = undefined; retireGpuResources(owner ?? engine, () => buffer.destroy());',
            "Shader material view custom buffer retirement",
        );
        return `

// ${this.context.provenance(module, "releaseMaterialViewGpu", `${module}#_retireShaderMaterialViewGpu`)}
// Neither backend holds a custom uniform buffer of the view's own: SDL_GPU
// pushes the packed block per draw, and Dawn writes it into the drawing
// mesh's bindings, released with the mesh.
void release_material_view_gpu(
    Engine& engine,
    MaterialHandle view) {
    MaterialRecord& record = ${recordAt("engine.materials", "view")};
    if (record.source_material.value == invalid_handle || !record.shader_material) {
        return;
    }
    const MaterialRecord& source = ${recordAt("engine.materials", "record.source_material")};
    if (!record.shader_uniform_upload ||
        record.shader_uniform_upload == source.shader_uniform_upload) {
        return;
    }
    record.shader_uniform_upload.reset();
}`;
    }

    public lowerNoColorMaterialViews(
        esmShadows = false,
        nodeEsmCasters = false,
        nodePcfCasters = false,
        viewGpuRelease = false,
        shaderViews = false,
        shaderMaterials = shaderViews,
    ): LoweredSource {
        const nodeCasters = nodeEsmCasters || nodePcfCasters;
        const standardModule = "src/material/standard/no-color-view.ts";
        const esmModule = "src/material/standard/esm-shadow-view.ts";
        const pbrModule = "src/material/pbr/no-color-view.ts";
        const shaderModule = "src/material/shader/no-color-view.ts";
        const shaderView = this.context.functionDeclaration(
            shaderModule,
            "createShaderNoColorMaterialView",
        );
        const shaderReturn = this.context.findNodes(
            shaderView.declaration,
            ts.isReturnStatement,
        )[0]?.expression;
        if (!shaderReturn)
            this.context.contractError(
                shaderView.declaration,
                "Expected a shader material view return.",
            );
        this.context.assertExpressionShape(
            shaderReturn,
            "createMaterialView(source, { features: 0 })",
            "Shader no-color view",
        );
        const viewModule = "src/material/material-view.ts";
        const dirtyModule = "src/material/material-dirty.ts";
        for (const [modulePath, functionName, flag] of [
            [
                standardModule,
                "createStandardNoColorMaterialView",
                "NO_COLOR_OUTPUT",
            ],
            [pbrModule, "createPbrNoColorMaterialView", "PBR2_NO_COLOR_OUTPUT"],
            ...(esmShadows
                ? ([
                      [
                          esmModule,
                          "createStandardEsmShadowMaterialView",
                          "ESM_SHADOW_OUTPUT",
                      ],
                  ] as const)
                : []),
        ] as const) {
            const { declaration } = this.context.functionDeclaration(
                modulePath,
                functionName,
            );
            if (
                !this.context.hasNode(
                    declaration,
                    (node) =>
                        ts.isBinaryExpression(node) &&
                        node.operatorToken.kind === ts.SyntaxKind.BarToken &&
                        ts.isIdentifier(node.right) &&
                        node.right.text === flag,
                )
            ) {
                this.context.contractError(
                    declaration,
                    `Expected no-color feature flag '${flag}'.`,
                );
            }
        }
        const { declaration: createMaterialView } =
            this.context.functionDeclaration(viewModule, "createMaterialView");
        if (
            !this.context.hasNode(
                createMaterialView,
                (node) =>
                    ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    ts.isIdentifier(node.expression.expression) &&
                    node.expression.expression.text === "Object" &&
                    node.expression.name.text === "create" &&
                    node.arguments.length >= 1 &&
                    ts.isIdentifier(node.arguments[0]!) &&
                    node.arguments[0].text === "src",
            )
        ) {
            this.context.contractError(
                createMaterialView,
                "Expected material views to inherit from their source.",
            );
        }
        const { declaration: markMaterialUboDirty } =
            this.context.functionDeclaration(
                dirtyModule,
                "markMaterialUboDirty",
            );
        if (
            !this.context.hasNode(
                markMaterialUboDirty,
                (node) =>
                    ts.isPostfixUnaryExpression(node) &&
                    node.operator === ts.SyntaxKind.PlusPlusToken &&
                    ts.isPropertyAccessExpression(node.operand) &&
                    ts.isIdentifier(node.operand.expression) &&
                    node.operand.expression.text === "source" &&
                    node.operand.name.text === "_uboVersion",
            )
        ) {
            this.context.contractError(
                markMaterialUboDirty,
                "Expected source UBO version invalidation.",
            );
        }
        return {
            modulePath: viewModule,
            symbolName:
                "createStandardNoColorMaterialView,createPbrNoColorMaterialView,createShaderNoColorMaterialView,markMaterialUboDirty" +
                (esmShadows
                    ? ",createStandardEsmShadowMaterialView," +
                      "createPbrEsmShadowMaterialView"
                    : "") +
                (nodeEsmCasters ? ",createNodeEsmShadowMaterialView" : "") +
                (nodeCasters ? ",createNodeNoColorMaterialView" : "") +
                (viewGpuRelease ? ",releaseMaterialViewGpu" : "") +
                (shaderViews ? ",createMaterialView" : ""),
            header: "",
            source: `// ${this.context.provenance(
                viewModule,
                "createMaterialView",
                `${standardModule}#createStandardNoColorMaterialView, ${pbrModule}#createPbrNoColorMaterialView, ${shaderModule}#createShaderNoColorMaterialView, and ${dirtyModule}#markMaterialUboDirty`,
            )}
#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl {
namespace {

MaterialHandle create_no_color_material_view(
    Engine& engine,
    MaterialHandle source,
    bool standard,
    bool shader = false,
    bool no_color = true) {
    if (!handle_names_record(engine.materials, source)) {
        throw std::runtime_error("Invalid source material handle.");
    }
    const MaterialRecord& source_record = ${recordAt("engine.materials", "source")};
    if (source_record.standard_material != standard || source_record.shader_material != shader) {
        throw std::runtime_error(
            "No-color material view family does not match its source.");
    }
    MaterialRecord view = source_record;
    view.no_color = no_color;
    view.source_material =
        source_record.source_material.value == invalid_handle
            ? source
            : source_record.source_material;
${
    shaderMaterials
        ? `    // A shader view reads its slots through its source's.
    view.shader_view_slots.reset();
    const MaterialHandle created = store_material_record(engine, std::move(view));
    if (shader) bind_shader_view_slots(engine, created);
    return created;`
        : `    return store_material_record(engine, std::move(view));`
}
}

} // namespace

MaterialHandle create_standard_no_color_material_view(
    Engine& engine,
    MaterialHandle source) {
    return create_no_color_material_view(engine, source, true);
}

MaterialHandle create_pbr_no_color_material_view(
    Engine& engine,
    MaterialHandle source) {
    return create_no_color_material_view(engine, source, false);
}

MaterialHandle create_shader_no_color_material_view(
    Engine& engine,
    MaterialHandle source) {
    return create_no_color_material_view(engine, source, false, true);
}
${shaderViews ? shaderMaterialViewsCpp : ""}
${
    !nodeCasters
        ? ""
        : `
MaterialHandle create_node_no_color_material_view(
    Engine& engine,
    MaterialHandle source) {
    if (!handle_names_record(engine.materials, source)) {
        throw std::runtime_error("Invalid source material handle.");
    }
    const MaterialRecord& source_record = ${recordAt("engine.materials", "source")};
    if (!source_record.node_material) {
        throw std::runtime_error(
            "Node no-color material view does not match its source.");
    }
    MaterialRecord view = source_record;
    view.no_color = true;
    view.source_material =
        source_record.source_material.value == invalid_handle
            ? source
            : source_record.source_material;
    return store_material_record(engine, std::move(view));
}
`
}
${
    !esmShadows
        ? ""
        : `
// The ESM caster's view, one body for all three families. Same inheritance
// as the no-colour view above, a different pass bit: each family's own
// \`create*EsmShadowMaterialView\` clears the blend flag and ORs its ESM
// output bit, and what differs between them is only which family the source
// must belong to.
namespace {

enum class EsmShadowFamily { standard, pbr, node };

bool material_is(const MaterialRecord& record, EsmShadowFamily family) {
    switch (family) {
        case EsmShadowFamily::standard: return record.standard_material;
        case EsmShadowFamily::node: return record.node_material;
        case EsmShadowFamily::pbr:
            return !record.standard_material && !record.node_material;
    }
    return false;
}

MaterialHandle create_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator,
    EsmShadowFamily family) {
    if (!handle_names_record(engine.materials, source)) {
        throw std::runtime_error("Invalid source material handle.");
    }
    const MaterialRecord& source_record = ${recordAt("engine.materials", "source")};
    if (!material_is(source_record, family)) {
        throw std::runtime_error(
            "ESM shadow material view family does not match its source.");
    }
    MaterialRecord view = source_record;
    view.esm_shadow = true;
    view.source_material =
        source_record.source_material.value == invalid_handle
            ? source
            : source_record.source_material;
    view.esm_shadow_generator = generator;
    return store_material_record(engine, std::move(view));
}

} // namespace

MaterialHandle create_standard_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator) {
    return create_esm_shadow_material_view(
        engine,
        source,
        generator,
        EsmShadowFamily::standard);
}

MaterialHandle create_pbr_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator) {
    return create_esm_shadow_material_view(
        engine,
        source,
        generator,
        EsmShadowFamily::pbr);
}
`
}${
                !nodeEsmCasters
                    ? ""
                    : `
// The node family's own wrapper. Its view rides the same variant row the
// receiver does -- the module the ESM bit selects was compiled beside it --
// so nothing here names a second variant.
MaterialHandle create_node_esm_shadow_material_view(
    Engine& engine,
    MaterialHandle source,
    ShadowGeneratorHandle generator) {
    return create_esm_shadow_material_view(
        engine,
        source,
        generator,
        EsmShadowFamily::node);
}
`
            }

void mark_material_ubo_dirty(
    Engine& engine,
    MaterialHandle material) {
    if (material.value >= engine.materials.size()) {
        throw std::runtime_error("Invalid material handle.");
    }
    const MaterialHandle source = ${recordAt("engine.materials", "material")}.source_material;
    ++${recordAt("engine.materials", "source.value == invalid_handle ? material : source")}.ubo_version;
}${viewGpuRelease ? this.lowerMaterialViewGpuRelease() : ""}

} // namespace bbl
`,
        };
    }
}
