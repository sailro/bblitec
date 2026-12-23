#pragma once

/**
 * Shared internal types and helpers across the LabSound audio PAL
 * translation units (`pal_audio_labsound*.cpp`).
 */

#include <bblite/features/has_audio_analyser.hpp>
#include <bblite/features/has_audio_buffer_source.hpp>
#include <bblite/features/has_audio_decode_file.hpp>
#include <bblite/features/has_audio_media_stream.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/js_error.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_audio.hpp>

#if BBLITE_WORKERS
#include <bblite/pal_event_loop.hpp>
#include <bblite/platform_event_listeners.hpp>
#endif

#include "pal_audio_handles.hpp"

#include "LabSound/core/AudioContext.h"
#include "LabSound/core/AudioDevice.h"
#include "LabSound/core/AudioNodeOutput.h"
#include "LabSound/core/AudioParam.h"
#include "LabSound/core/AudioScheduledSourceNode.h"
#include "LabSound/extended/AudioContextLock.h"
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
#include "LabSound/core/AudioBus.h"
#endif
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
#include <bblite/pal_media_stream.hpp>
#include <mutex>
#endif
#if BBLITE_AUDIO_CAPTURE
#include "LabSound/extended/RecorderNode.h"
#endif

#include <algorithm>
#include <array>
#include <cstdint>
#include <memory>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {

struct AudioContextState {
    enum class Status { Running, Suspended, Closed };
    Status status = Status::Running;
    double sample_rate = 48000.0;
    double closed_time = 0.0;
#if BBLITE_WORKERS
    bool polling_events = false;
#endif
};

struct AudioSourceState {
    bool started = false;
    bool completed = false;
#if BBLITE_WORKERS
    std::weak_ptr<EventLoop::Inbox> inbox;
    std::uint64_t completion = 0;
    bool event_pull = false;
    void post_completion() {
        const auto id = std::exchange(completion, 0);
        if (id)
            if (auto target = inbox.lock())
                target->post(std::make_unique<CompletionEvent>(id));
    }
#endif
};

#if BBLITE_HAS_AUDIO_ANALYSER
struct AudioAnalyserScratch {
    std::vector<std::uint8_t> bytes;
    std::vector<float> floats;
};
#endif

struct AudioNodeRecord {
    std::shared_ptr<lab::AudioNode> node;
    std::shared_ptr<AudioSourceState> source;
#if BBLITE_HAS_AUDIO_ANALYSER
    std::unique_ptr<AudioAnalyserScratch> analyser_scratch;
#endif
#if BBLITE_WORKERS
    std::array<PlatformEventListeners<void()>, 2> ended;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(ended); }
#endif
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    bool source_loop = false;
    double source_loop_start = 0.0;
    double source_loop_end = 0.0;
    AudioBufferHandle buffer{};
#endif
#if BBLITE_HAS_AUDIO_MEDIA_STREAM
    /** A MediaStreamAudioDestinationNode's `stream`. */
    MediaStreamHandle stream;
#endif
};

#if BBLITE_HAS_AUDIO_MEDIA_STREAM
/**
 * The stereo samples a stream destination renders, read by the stream sources
 * of any context (each its own audio thread, or offline renders in turn). A
 * reader starts at the position it was created at and keeps at most the last
 * `capacity` frames behind.
 */
class MediaStreamAudioTap {
public:
    static constexpr std::size_t capacity = std::size_t{1} << 16;
    explicit MediaStreamAudioTap(double sample_rate)
        : sample_rate_(sample_rate), samples_(2 * capacity) {}
    [[nodiscard]] double sample_rate() const noexcept { return sample_rate_; }
    [[nodiscard]] std::uint64_t position() const {
        std::lock_guard lock(mutex_);
        return written_;
    }
    /** Appends `frames` stereo frames; null channels write silence. */
    void write(const float* left, const float* right, int frames) {
        std::lock_guard lock(mutex_);
        for (int frame = 0; frame < frames; ++frame) {
            const auto slot = static_cast<std::size_t>(
                                  (written_ + static_cast<std::uint64_t>(frame)) % capacity) *
                              2;
            samples_[slot] = left ? left[frame] : 0.0f;
            samples_[slot + 1] = right ? right[frame] : 0.0f;
        }
        written_ += static_cast<std::uint64_t>(frames);
    }
    /** Copies up to `frames` frames after `cursor` and advances it; returns how many. */
    int read(std::uint64_t& cursor, float* left, float* right, int frames) {
        std::lock_guard lock(mutex_);
        if (written_ - cursor > capacity)
            cursor = written_ - capacity;
        const auto count = static_cast<int>(
            std::min<std::uint64_t>(static_cast<std::uint64_t>(frames), written_ - cursor));
        for (int frame = 0; frame < count; ++frame) {
            const auto slot =
                static_cast<std::size_t>((cursor + static_cast<std::uint64_t>(frame)) % capacity) *
                2;
            left[frame] = samples_[slot];
            right[frame] = samples_[slot + 1];
        }
        cursor += static_cast<std::uint64_t>(count);
        return count;
    }

private:
    const double sample_rate_;
    mutable std::mutex mutex_;
    std::vector<float> samples_;
    std::uint64_t written_ = 0;
};
#endif

#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
struct AudioBufferRecord {
    std::uint32_t handle = 0;
    std::vector<bbl::js::F32Array> channels;
    lab::AudioBus bus;
    AudioBufferRecord(std::uint32_t channel_count, std::uint32_t frames)
        : bus(static_cast<int>(channel_count), static_cast<int>(frames), false) {}
};
#endif

struct DecodedAudio {
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE && BBLITE_HAS_AUDIO_DECODE_FILE
    // Declared before `bus` so channel storage outlives the non-owning AudioBus view.
    std::vector<std::vector<float>> channels;
    std::unique_ptr<lab::AudioBus> bus;
#endif
};

struct AudioGraphNode {
    std::shared_ptr<lab::AudioNode> node;
    std::weak_ptr<AudioNodeRecord> javascript;
    std::shared_ptr<AudioSourceState> source;
    /** Every node an edge reaches: the union of the two lists below. */
    std::vector<lab::AudioNode*> outputs;
    /** Nodes whose input this node feeds, and nodes one of whose parameters it drives. */
    std::vector<lab::AudioNode*> node_edges;
    std::vector<lab::AudioNode*> param_edges;
    double retire_after = -1.0;
    bool reached = false;
    /** A stream destination: the context pulls it every quantum. */
    bool automatic_pull = false;
};

struct ContextRecord {
    ContextRecord() = default;
    ContextRecord(ContextRecord&&) noexcept = default;
    ContextRecord& operator=(ContextRecord&&) = delete;
    ~ContextRecord();

    std::shared_ptr<lab::AudioContext> context;
    std::shared_ptr<AudioContextState> state = std::make_shared<AudioContextState>();
    std::shared_ptr<lab::AudioDestinationNode> destination;
    std::shared_ptr<detail::AudioDeviceSdl3> device;
    /**
     * A capture context records through the pin's own answer to the same
     * question -- a recorder tapping the destination's input -- because
     * `offlineRender` reuses one quantum-sized bus rather than
     * accumulating.
     */
#if BBLITE_AUDIO_CAPTURE
    std::shared_ptr<lab::RecorderNode> recorder;
#endif
    /** The stream a new context requests; `channels`/`sample_rate` are what it got. */
    static constexpr int requested_channels = 2;
    static constexpr double requested_sample_rate = 48000.0;
    int channels = requested_channels;
    /**
     * Not derivable from `context->sampleRate()`: that reads the
     * destination's `SamplingInfo`, which is zero on an offline context
     * until a render has run.
     */
    double sample_rate = requested_sample_rate;
    /** Index 0 is the node `ctx.destination` names; see `audio_create_context`. */
    audio_handles::Registry<AudioNodeRecord> nodes;
    AudioNodeHandle destination_handle;
    std::unordered_map<lab::AudioNode*, AudioGraphNode> graph;
    // Reuse one buffer for completed sources, then the reachability walk.
    std::vector<lab::AudioNode*> collection_work;
    bool has_draining_tails = false;
#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
    audio_handles::Registry<AudioBufferRecord> buffers;
#endif
};

std::unordered_map<std::uint32_t, ContextRecord>& contexts();
ContextRecord& require_context(std::uint32_t id);
std::shared_ptr<lab::AudioNode> require_node(ContextRecord& record, AudioNodeHandle node);
std::shared_ptr<lab::AudioNode> require_node(AudioNodeHandle node);
void register_graph_node(ContextRecord& context, const AudioNodeHandle& handle);
AudioNodeHandle insert_node(AudioContextHandle context, ContextRecord& record,
                            std::shared_ptr<AudioNodeRecord> value);
double graph_tail(ContextRecord& context, lab::AudioNode* source, lab::ContextRenderLock& lock);
void collect_audio_graph(ContextRecord& context);
std::shared_ptr<lab::AudioParam> require_param(AudioParamHandle handle);

#if BBLITE_HAS_AUDIO_BUFFER_SOURCE
std::shared_ptr<AudioBufferRecord> require_buffer(AudioBufferHandle buffer);
AudioBufferHandle allocate_audio_buffer(AudioContextHandle context, std::uint32_t channels,
                                        std::uint32_t frames, double sample_rate);
#endif

#if BBLITE_WORKERS
void poll_audio_events(std::uint32_t id);
void retain_audio_completion(const AudioNodeHandle& node);
bool release_unobserved_audio_completion(const AudioNodeHandle& node);
#endif

template <typename Node> AudioNodeHandle create_node(AudioContextHandle context) {
    ContextRecord& record = require_context(context.value);
    auto value = js::make_gc_shared<AudioNodeRecord>();
    value->node = std::make_shared<Node>(*record.context);
    if constexpr (std::is_base_of_v<lab::AudioScheduledSourceNode, Node>) {
        value->source = std::make_shared<AudioSourceState>();
        // The PAL pumps events on the control thread. Weak ownership keeps
        // queued completion notifications from retaining the source.
        std::weak_ptr<AudioSourceState> completion = value->source;
        std::static_pointer_cast<Node>(value->node)->setOnEnded([completion] {
            if (auto state = completion.lock()) {
                state->completed = true;
#if BBLITE_WORKERS
                state->post_completion();
#endif
            }
        });
    }
    return insert_node(context, record, std::move(value));
}

} // namespace bbl::pal
