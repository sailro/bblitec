#pragma once

#include "pal_sdl_gpu_shared.hpp"
#include <bblite/js_data.hpp>
#include <bblite/pal_gpu_timestamp.hpp>
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <exception>
#include <limits>
#include <utility>

#ifndef SDL_BBLITE_GPU_TIMESTAMPS
#error Rebuild SDL with the maintained gpu-timestamp-queries.patch.
#endif

namespace bbl::pal {

/** Exact integer conversion, including frequencies whose fractional product overflows uint64. */
inline std::uint64_t sdl_timestamp_nanoseconds(std::uint64_t ticks, std::uint64_t frequency) {
    constexpr std::uint64_t scale = 1000000000;
    if (!frequency || ticks / frequency > std::numeric_limits<std::uint64_t>::max() / scale)
        throw std::runtime_error("GPU timestamp duration or frequency is invalid.");
    const auto seconds = ticks / frequency;
    const auto remainder = ticks % frequency;
    std::uint64_t fraction = 0;
    if (remainder <= std::numeric_limits<std::uint64_t>::max() / scale) {
        fraction = remainder * scale / frequency;
    } else {
        std::uint64_t residual = 0;
        for (std::uint64_t bit = 1ULL << 29; bit; bit >>= 1) {
            fraction *= 2;
            if (residual >= frequency - residual) {
                residual -= frequency - residual;
                ++fraction;
            } else {
                residual += residual;
            }
            if ((scale & bit) != 0) {
                if (residual >= frequency - remainder) {
                    residual -= frequency - remainder;
                    ++fraction;
                } else {
                    residual += remainder;
                }
            }
        }
    }
    const auto result = seconds * scale;
    if (fraction > std::numeric_limits<std::uint64_t>::max() - result)
        throw std::runtime_error("GPU timestamp duration exceeds the nanosecond range.");
    return result + fraction;
}

/** Keep backward samples backward so the source timer can reject them. */
inline void normalize_sdl_gpu_timestamps(std::vector<std::uint64_t>& values,
                                         std::uint64_t frequency) {
    if (values.empty())
        return;
    const auto origin = *std::min_element(values.begin(), values.end());
    for (auto& value : values)
        value = sdl_timestamp_nanoseconds(value - origin, frequency);
}

struct SdlGpuTimestampTransfer {
    OwnedSdlTransfer buffer;
    std::shared_ptr<OwnedSdlFence> fence;
    explicit SdlGpuTimestampTransfer(SDL_GPUDevice* device, Uint32 count)
        : buffer(nullptr, {device}) {
        SDL_GPUTransferBufferCreateInfo info{};
        info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD;
        info.size = count * static_cast<Uint32>(sizeof(Uint64));
        buffer.reset(SDL_CreateGPUTransferBuffer(device, &info));
        if (!buffer)
            gpu_error("SDL timestamp readback allocation");
    }
};

struct SdlGpuTimestampQuerySet final : GpuTimestampQuerySet {
    SDL_GPUDevice* device;
    SDL_GPUTimestampQueryPool* pool;
    const std::uint32_t count;
    const std::uint64_t frequency;
    std::vector<std::shared_ptr<SdlGpuTimestampTransfer>> transfers;

    SdlGpuTimestampQuerySet(SDL_GPUDevice* owner, std::uint32_t capacity)
        : device(owner), pool(SDL_BBLiteCreateGPUTimestampQueryPool(owner, capacity)),
          count(capacity), frequency(SDL_BBLiteGetGPUTimestampFrequency(owner)) {
        if (!pool)
            gpu_error("SDL timestamp query allocation");
    }
    ~SdlGpuTimestampQuerySet() override {
        // The timer reuses its pool. Final release can also follow an aborted frame.
        SDL_WaitForGPUIdle(device);
        SDL_BBLiteReleaseGPUTimestampQueryPool(device, pool);
    }

    std::shared_ptr<SdlGpuTimestampTransfer> acquire_transfer() {
        for (const auto& transfer : transfers) {
            if (transfer.use_count() == 1 &&
                (!transfer->fence ||
                 (*transfer->fence && SDL_QueryGPUFence(device, transfer->fence->get())))) {
                transfer->fence.reset();
                return transfer;
            }
        }
        auto transfer = std::make_shared<SdlGpuTimestampTransfer>(device, count);
        transfers.push_back(transfer);
        return transfer;
    }
};

inline void encode_sdl_gpu_timestamp(SDL_GPUCommandBuffer* command,
                                     const GpuTimestampWrite& write) {
    const auto* queries = dynamic_cast<const SdlGpuTimestampQuerySet*>(write.query_set.get());
    if (!queries || write.index >= queries->count)
        throw std::runtime_error("SDL timestamp query index or backend is invalid.");
    if (!SDL_BBLiteWriteGPUTimestamp(command, queries->pool, write.index))
        gpu_error("SDL timestamp write");
}

/**
 * One source pass, whose timestamps SDL_GPU writes outside passes: the begin
 * one now, the end one when the returned scope runs or closes. A source pass
 * can span several native passes.
 */
inline auto sdl_timed_pass(SDL_GPUCommandBuffer* command,
                           const std::optional<GpuTaskPassTimestamps>& writes) {
    if (writes && writes->begin)
        encode_sdl_gpu_timestamp(command, *writes->begin);
    return js::finally([command, end = writes ? std::optional(writes->end) : std::nullopt] {
        if (end && std::uncaught_exceptions() == 0)
            encode_sdl_gpu_timestamp(command, *end);
    });
}

/** Every resolve owns distinct storage while the query heap is reused on the queue. */
struct SdlGpuTimestampReadback final : GpuTimestampReadback {
    std::shared_ptr<SdlGpuTimestampQuerySet> queries;
    std::shared_ptr<SdlGpuTimestampTransfer> transfer;
    std::uint32_t count;

    SdlGpuTimestampReadback(std::shared_ptr<SdlGpuTimestampQuerySet> source, std::uint32_t length)
        : queries(std::move(source)), count(length) {
        if (!count || count > queries->count ||
            count > std::numeric_limits<Uint32>::max() / sizeof(Uint64))
            throw std::runtime_error("SDL timestamp resolve range is invalid.");
        transfer = queries->acquire_transfer();
        SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(queries->device)};
        if (!command)
            gpu_error("SDL timestamp resolve command");
        if (!SDL_BBLiteResolveGPUTimestamps(command, queries->pool, count, transfer->buffer.get()))
            gpu_error("SDL timestamp resolve");
        transfer->fence = std::make_shared<OwnedSdlFence>(
            command.submit_with_fence(), OwnedSdlFence::deleter_type{queries->device});
        if (!*transfer->fence)
            gpu_error("SDL timestamp resolve submit");
    }

    SdlGpuTimestampReadback(std::shared_ptr<SdlGpuTimestampQuerySet> source, std::uint32_t length,
                            SDL_GPUCommandBuffer* command,
                            std::shared_ptr<OwnedSdlFence> shared_fence)
        : queries(std::move(source)), count(length) {
        if (!count || count > queries->count ||
            count > std::numeric_limits<Uint32>::max() / sizeof(Uint64))
            throw std::runtime_error("SDL timestamp resolve range is invalid.");
        transfer = queries->acquire_transfer();
        if (!SDL_BBLiteResolveGPUTimestamps(command, queries->pool, count, transfer->buffer.get()))
            gpu_error("SDL timestamp resolve");
        transfer->fence = std::move(shared_fence);
    }

    std::optional<std::vector<std::uint64_t>> poll() override {
        if (!transfer->fence || !*transfer->fence ||
            !SDL_QueryGPUFence(queries->device, transfer->fence->get()))
            return std::nullopt;
        std::vector<std::uint64_t> values(count);
        const auto* mapped = static_cast<const Uint64*>(
            SDL_MapGPUTransferBuffer(queries->device, transfer->buffer.get(), false));
        if (!mapped)
            gpu_error("SDL timestamp readback map");
        std::memcpy(values.data(), mapped, values.size() * sizeof(Uint64));
        SDL_UnmapGPUTransferBuffer(queries->device, transfer->buffer.get());
        normalize_sdl_gpu_timestamps(values, queries->frequency);
        return values;
    }
};

/** Opt-in per-pass GPU timestamp dump (`BBLITE_GPU_PASS_PROFILE=1`, default OFF). */
struct SdlGpuPassProfiler {
    struct Span {
        std::string name;
        std::uint32_t begin = 0;
        std::uint32_t end = 0;
    };

    static bool enabled() noexcept {
        static const bool active = environment_variable("BBLITE_GPU_PASS_PROFILE") == "1";
        return active;
    }

    /** The timestamps one timed frame can write. */
    static constexpr std::uint32_t capacity = 256;

    /** One timestamp between two passes: the interval it names ends at the next mark. */
    struct Mark {
        std::string name;
        std::uint32_t query = 0;
    };

    bool active_frame = false;
    long active_frame_index = 0;
    std::uint32_t next_query = 0;
    std::vector<Span> active_spans;
    std::vector<Mark> active_marks;
    std::shared_ptr<SdlGpuTimestampQuerySet> queries;
    std::unique_ptr<SdlGpuTimestampReadback> pending;
    long pending_frame_index = 0;
    std::vector<Span> pending_spans;
    std::vector<Mark> pending_marks;

    void begin_frame(SDL_GPUDevice* device, long frame_index) {
        if (!enabled())
            return;
        poll();
        active_frame = false;
        if (pending || frame_index <= 0 || (frame_index % 300) != 0)
            return;
        if (!queries) {
            if (SDL_BBLiteGetGPUTimestampFrequency(device) == 0)
                return;
            queries = std::make_shared<SdlGpuTimestampQuerySet>(device, capacity);
        }
        active_frame = true;
        active_frame_index = frame_index;
        next_query = 0;
        active_spans.clear();
        active_marks.clear();
    }

    /** Whether the timed frame still has `count` timestamps to give. */
    [[nodiscard]] bool can_mark(std::uint32_t count) const noexcept {
        return active_frame && queries && next_query + count <= queries->count;
    }

    /**
     * Ends the interval the previous mark named and starts `name`; an empty name starts none.
     * SDL_GPU writes timestamps outside passes, so the caller ends its pass first.
     */
    void mark(SDL_GPUCommandBuffer* command, std::string name) {
        if (!can_mark(1u))
            return;
        const std::uint32_t query = next_query++;
        if (!SDL_BBLiteWriteGPUTimestamp(command, queries->pool, query))
            gpu_error("SDL pass profile timestamp mark");
        active_marks.push_back({std::move(name), query});
    }

    template <class NameFn>
    auto scope(SDL_GPUCommandBuffer* command, NameFn&& name_fn) {
        const bool record = active_frame && queries && next_query + 2u <= queries->count;
        std::uint32_t end_index = 0;
        if (record) {
            const std::uint32_t begin_index = next_query;
            end_index = next_query + 1u;
            next_query += 2u;
            active_spans.push_back({std::forward<NameFn>(name_fn)(), begin_index, end_index});
            if (!SDL_BBLiteWriteGPUTimestamp(command, queries->pool, begin_index))
                gpu_error("SDL pass profile timestamp begin");
        }
        return js::finally([this, command, record, end_index] {
            if (record && std::uncaught_exceptions() == 0) {
                if (!SDL_BBLiteWriteGPUTimestamp(command, queries->pool, end_index))
                    gpu_error("SDL pass profile timestamp end");
            }
        });
    }

    void end_frame() {
        if (!active_frame)
            return;
        active_frame = false;
        if (!queries || next_query == 0)
            return;
        pending = std::make_unique<SdlGpuTimestampReadback>(queries, next_query);
        pending_frame_index = active_frame_index;
        pending_spans = std::move(active_spans);
        pending_marks = std::move(active_marks);
    }

    void poll() {
        if (!pending)
            return;
        const auto raw = pending->poll();
        if (!raw)
            return;
        /** The milliseconds between two timestamps, summed by name and printed slowest first. */
        struct Totals {
            std::vector<std::pair<std::string, double>> by_name;
            double total_ms = 0.0;

            void add(const std::vector<std::uint64_t>& values, const std::string& name,
                     std::uint32_t begin, std::uint32_t end) {
                if (end >= values.size() || values[end] < values[begin])
                    return;
                const double ms = static_cast<double>(values[end] - values[begin]) / 1e6;
                total_ms += ms;
                const auto it = std::find_if(by_name.begin(), by_name.end(),
                                             [&](const std::pair<std::string, double>& entry) {
                                                 return entry.first == name;
                                             });
                if (it != by_name.end())
                    it->second += ms;
                else
                    by_name.emplace_back(name, ms);
            }

            void print(const char* tag, long frame_index) {
                std::stable_sort(
                    by_name.begin(), by_name.end(),
                    [](const std::pair<std::string, double>& a,
                       const std::pair<std::string, double>& b) { return a.second > b.second; });
                std::fprintf(stderr, "[gpu][%s] frame=%ld total_ms=%.3f |", tag, frame_index,
                             total_ms);
                for (const auto& [name, ms] : by_name)
                    std::fprintf(stderr, " %s=%.3f", name.c_str(), ms);
                std::fputc('\n', stderr);
            }
        };
        Totals passes;
        for (const Span& span : pending_spans)
            passes.add(*raw, span.name, span.begin, span.end);
        passes.print("passes", pending_frame_index);
        Totals groups;
        for (std::size_t index = 0; index + 1u < pending_marks.size(); ++index) {
            const Mark& opened = pending_marks[index];
            if (!opened.name.empty())
                groups.add(*raw, opened.name, opened.query, pending_marks[index + 1u].query);
        }
        if (!groups.by_name.empty())
            groups.print("scene-groups", pending_frame_index);
        pending.reset();
        pending_spans.clear();
        pending_marks.clear();
    }
};

} // namespace bbl::pal
