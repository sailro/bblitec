#pragma once

/** The records an SSAO plan is made of. */

#include <bblite/pinned_layout.hpp>

#include <array>
#include <cstdint>
#include <optional>
#include <span>
#include <string_view>

namespace bbl::upstream {

/** Where an owned texture's extent comes from: its source, half of it rounded up, one texel. */
enum class SsaoExtent : std::uint8_t { source, half, unit };

/** One texture the task owns, as the pin created it. */
struct SsaoTextureInfo {
    std::string_view label;
    std::string_view format;
    SsaoExtent extent;
    /** The pin's AO chain, `ssao_mip_level_count` levels; one otherwise. */
    bool chain;
    /** The pin's `GPUTextureUsage` bits. */
    std::uint32_t usage;
};

enum class SsaoTextureSource : std::uint8_t { owned, depth, normal, velocity };

/** How a storage buffer the task owns is sized. */
enum class SsaoBufferSize : std::uint8_t {
    fixed,
    /** `ssaoMotionMaskCellCount(width, height) * 16` over the working extent. */
    motion_cells,
};

/** One storage buffer the task owns, as the pin created it. */
struct SsaoBufferInfo {
    std::string_view label;
    SsaoBufferSize size;
    /** A fixed buffer's bytes. */
    std::uint32_t bytes;
    /** The pin's `GPUBufferUsage` bits. */
    std::uint32_t usage;
};

/** One view a pass binds or draws into. */
struct SsaoViewInfo {
    SsaoTextureSource source;
    /** The task-level texture an owned view names. */
    std::uint32_t texture;
    /** Relative to the pass's chain level when `relative`. */
    std::int32_t base_mip;
    /** Zero views every level from `base_mip`. */
    std::uint32_t mip_count;
    bool relative;
};

/** A pipeline-overridable constant, by its name. */
struct SsaoConstantInfo {
    std::string_view name;
    double value;
};

/** One compute or fullscreen render program the pin built. */
struct SsaoProgramInfo {
    bool compute;
    /** The compute or fragment stage's deployed stem. */
    std::string_view stem;
    std::string_view vertex_stem;
    std::string_view vertex_entry;
    std::string_view entry;
    std::span<const SsaoConstantInfo> constants;
    std::span<const std::string_view> targets;
    /** The pin's own group-0 layout. */
    std::span<const PinnedLayoutEntry> layout;
    std::uint32_t workgroup_x;
    std::uint32_t workgroup_y;
};

/** The decision block a uniform buffer the pin writes is filled from. */
enum class SsaoUniformBlock : std::uint16_t { params, full_params, temporal };

struct SsaoUniformInfo {
    SsaoUniformBlock block;
    std::uint32_t bytes;
};

struct SsaoSamplerInfo {
    bool min_linear;
    bool mag_linear;
};

enum class SsaoResourceKind : std::uint8_t { uniform, view, sampler, buffer };

/** What one layout entry of a pass binds: a uniform block, a view, a sampler or a buffer. */
struct SsaoResourceInfo {
    SsaoResourceKind kind;
    std::uint16_t index;
};

struct SsaoAttachmentInfo {
    std::uint32_t view;
    std::array<double, 4> clear;
};

enum class SsaoPassStage : std::uint8_t { compute, render, clear, clear_buffer };

/** One pass, in the pin's encoding order. */
struct SsaoPassInfo {
    std::string_view label;
    SsaoPassStage stage;
    std::uint32_t program;
    /** One per layout entry of the program, in layout order. */
    std::span<const SsaoResourceInfo> resources;
    /**
     * The layout entry whose storage view's extent a dispatch covers; -1 for
     * a dispatch covering the working extent, and for every other stage.
     */
    std::int32_t domain;
    /** A buffer clear's buffer, or the buffer a draw reads its arguments from; -1 for none. */
    std::int32_t buffer;
    std::span<const SsaoAttachmentInfo> attachments;
    /** Repeated for levels 1..levels-1 of this owned chain; -1 runs once. */
    std::int32_t repeat_texture;
    /**
     * A dispatch the pin encodes in the compute pass of the one before it;
     * a repeated dispatch's levels share one pass. GPU task timing counts
     * the pin's passes.
     */
    bool continues;
};

/** The live settings a mode was composed for. */
struct SsaoModeKeyInfo {
    std::string_view quality;
    bool normal;
    bool temporal;
    /** Motion pruning's transport extension is installed. */
    bool pruning;
};

/** One working mode: its textures, its output and the passes of both history parities. */
struct SsaoModeInfo {
    bool half{};
    SsaoModeKeyInfo key;
    /** The task-level textures and buffers the mode uses. */
    std::span<const std::uint32_t> textures;
    std::span<const std::uint32_t> buffers;
    /** The task-level texture published as `outputTexture`. */
    std::uint32_t output{};
    std::span<const SsaoViewInfo> views;
    std::array<std::span<const SsaoPassInfo>, 2> frames;
    /** The frame a disabled task encodes: its output cleared to the AO identity. */
    std::span<const SsaoPassInfo> disabled;
    /** `SsaoGpu.samplingFootprint`, set by a working-resolution adapter. */
    std::optional<double> sampling_footprint;
};

struct SsaoPlanInfo {
    std::span<const SsaoUniformInfo> uniforms;
    /** Every texture and buffer a mode owns; a mode switch keeps the ones both use. */
    std::span<const SsaoTextureInfo> textures;
    std::span<const SsaoBufferInfo> buffers;
    /** Full modes first, then half modes when the adapter is reached. */
    std::span<const SsaoModeInfo> modes;
};

} // namespace bbl::upstream
