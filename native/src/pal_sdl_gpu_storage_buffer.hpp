#pragma once

#include "pal_sdl_gpu_shared.hpp"
#include <bblite/pal_storage_buffer.hpp>
#include <limits>

namespace bbl::pal {

/** SDL materializes uniform bytes with PushGPUComputeUniformData at each dispatch. */
struct SdlUniformBuffer final : StorageBufferAllocation {
    SDL_GPUDevice* device = nullptr;
    const void* device_identity() const override { return device; }
    std::optional<std::size_t> buffer_capacity() const override { return bytes.size(); }
    std::vector<std::uint8_t> bytes;
    void destroy() override { bytes.clear(); }
    void write_buffer_bytes(std::size_t offset, std::span<const std::uint8_t> source) override {
        if (offset > bytes.size() || source.size() > bytes.size() - offset)
            throw std::runtime_error("Uniform buffer write exceeds allocation.");
        std::copy(source.begin(), source.end(),
                  bytes.begin() + static_cast<std::ptrdiff_t>(offset));
    }
};

/** Bills one staging into `uploads` to the thread's active storage write profile, if any. */
class SdlProfiledStaging {
public:
    explicit SdlProfiledStaging(const GpuBufferUploadBatch& uploads) noexcept : uploads_(uploads) {
        if (profile_)
            start_ms_ = monotonic_milliseconds();
    }
    [[nodiscard]] SdlStorageWriteProfile* profile() const noexcept { return profile_; }
    /** Bills the staging's bytes to the profile, which is not null, and returns its time. */
    [[nodiscard]] double finish() const noexcept {
        profile_->staged_bytes += uploads_.pending_bytes() - pending_bytes_;
        profile_->folded_count +=
            static_cast<std::uint32_t>(uploads_.folded_writes() - folded_writes_);
        profile_->zeroed_bytes += uploads_.zeroed_bytes() - zeroed_bytes_;
        return monotonic_milliseconds() - start_ms_;
    }

private:
    SdlStorageWriteProfile* const profile_ = active_sdl_storage_write_profile();
    const GpuBufferUploadBatch& uploads_;
    const std::size_t pending_bytes_ = uploads_.pending_bytes();
    const std::uint64_t folded_writes_ = uploads_.folded_writes();
    const std::uint64_t zeroed_bytes_ = uploads_.zeroed_bytes();
    double start_ms_ = 0.0;
};

struct SdlStorageBuffer final : StorageBufferAllocation {
    explicit SdlStorageBuffer(SDL_GPUDevice* owner) : device(owner) {}
    SDL_GPUDevice* device;
    SDL_GPUBuffer* buffer = nullptr;
    std::size_t byte_length = 0;
    const void* device_identity() const override { return device; }
    std::optional<std::size_t> buffer_capacity() const override { return byte_length; }
    ~SdlStorageBuffer() override { destroy(); }
    void destroy() override {
        if (!buffer)
            return;
        if (auto* staged = SdlStagedWrites::batch_for(device))
            staged->discard(buffer);
        SDL_ReleaseGPUBuffer(device, std::exchange(buffer, nullptr));
    }
    void write_buffer_bytes(std::size_t offset, std::span<const std::uint8_t> bytes) override {
        if (!buffer)
            throw std::runtime_error("GPU buffer has been destroyed.");
        if (auto* staged = SdlStagedWrites::batch_for(device); staged && !bytes.empty()) {
            const SdlProfiledStaging profiled{*staged};
            staged->update(buffer, offset, bytes.data(), bytes.size());
            if (SdlStorageWriteProfile* const profile = profiled.profile()) {
                ++profile->write_count;
                profile->write_bytes += bytes.size();
                profile->write_ms += profiled.finish();
            }
        } else {
            write_sdl_gpu_buffer(device, buffer, offset, bytes);
        }
    }
};

inline std::shared_ptr<StorageBufferAllocation>
create_sdl_gpu_storage_buffer(SDL_GPUDevice* device, const StorageBufferDescriptor& options,
                              std::optional<std::span<const std::uint8_t>> initial) {
    if (options.byte_length > std::numeric_limits<Uint32>::max())
        throw std::runtime_error("Storage buffer exceeds SDL's API size range.");
    const auto role = [&](StorageBufferRole value) {
        return (options.roles & static_cast<std::uint32_t>(value)) != 0;
    };
    SDL_GPUBufferUsageFlags usage =
        SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ;
    if (role(StorageBufferRole::copy_src))
        usage |= SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE;
    if (role(StorageBufferRole::vertex))
        usage |= SDL_GPU_BUFFERUSAGE_VERTEX;
    if (role(StorageBufferRole::index))
        usage |= SDL_GPU_BUFFERUSAGE_INDEX;
    if (role(StorageBufferRole::indirect))
        usage |= SDL_GPU_BUFFERUSAGE_INDIRECT;
    const std::span<const std::uint8_t> initial_bytes =
        initial ? *initial : std::span<const std::uint8_t>{};
    if (initial_bytes.size() > options.byte_length)
        throw std::runtime_error("Storage buffer initial bytes exceed allocation.");
    // WebGPU clears newly allocated bytes, including padding beyond an initial view.
    if (role(StorageBufferRole::uniform)) {
        auto allocation = std::make_shared<SdlUniformBuffer>();
        allocation->device = device;
        allocation->bytes.assign(initial_bytes.begin(), initial_bytes.end());
        allocation->bytes.resize(options.byte_length, 0);
        return allocation;
    }
    auto allocation = std::make_shared<SdlStorageBuffer>(device);
    allocation->byte_length = options.byte_length;
    SDL_GPUBufferCreateInfo descriptor{};
    descriptor.usage = usage;
    descriptor.size = static_cast<Uint32>(options.byte_length);
    SdlStorageWriteProfile* const profile = active_sdl_storage_write_profile();
    const double create_start_ms = profile ? monotonic_milliseconds() : 0.0;
    allocation->buffer = SDL_CreateGPUBuffer(device, &descriptor);
    if (profile) {
        ++profile->create_count;
        profile->create_ms += monotonic_milliseconds() - create_start_ms;
    }
    if (!allocation->buffer)
        gpu_error("SDL_CreateGPUBuffer storage");
    if (!options.label.empty())
        SDL_SetGPUBufferName(device, allocation->buffer, options.label.c_str());
    if (options.byte_length != 0) {
        // The one upload is filled in the batch's own staging (`fill_new_buffer`): the initial
        // bytes are copied once, and the bytes beyond them are cleared unless the write that
        // follows the creation replaces them.
        if (auto* staged = SdlStagedWrites::batch_for(device)) {
            const SdlProfiledStaging profiled{*staged};
            staged->fill_new_buffer(allocation->buffer, options.byte_length, initial_bytes);
            if (profile)
                profile->fill_ms += profiled.finish();
        } else {
            GpuBufferUploadBatch uploads(device);
            uploads.fill_new_buffer(allocation->buffer, options.byte_length, initial_bytes);
            uploads.submit();
        }
    }
    return allocation;
}

} // namespace bbl::pal
