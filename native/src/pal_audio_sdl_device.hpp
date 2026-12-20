#pragma once

/**
 * SDL3 behind LabSound's own `lab::AudioDevice` seam.
 *
 * LabSound abstracts the platform stream behind one pure-virtual class --
 * `start`/`stop`/`isRunning`/`backendReinitialize` plus a
 * `render(frames, out, in)` that pulls the graph a 128-frame quantum at a
 * time -- and every shipped backend (RtAudio, miniaudio, mock) is exactly
 * one translation unit implementing it. `AudioDevice` is public, so this
 * backend lives here rather than in a fork: SDL3 is already this
 * project's platform layer, and nothing else about LabSound changes.
 *
 * SDL3's model is a pull callback: `SDL_OpenAudioDeviceStream` installs a
 * "get" callback saying how many bytes the device wants right now, the
 * callback renders that many frames interleaved, and
 * `SDL_PutAudioStreamData` hands them over. SDL owns the audio thread and
 * the conversion to the hardware format, so the graph always runs at the
 * rate it was configured with.
 *
 * Included by `pal_audio_labsound.cpp` alone.
 */

#include "LabSound/core/AudioBus.h"
#include "LabSound/core/AudioDevice.h"
#include "LabSound/core/AudioNode.h"
#include "LabSound/extended/VectorMath.h"

#include <SDL3/SDL.h>
#include "pal_runtime_trace.hpp"

#include <algorithm>
#include <atomic>
#include <charconv>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <functional>
#include <limits>
#include <string>
#include <string_view>
#include <cstdio>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <vector>

namespace bbl::pal::detail {

/**
 * SDL's audio subsystem for the run. SDL's main thread initializes it, once,
 * never a worker; device streams then open and close on any thread and never
 * quit it (SDL_Quit at exit does). A host whose realm runs on another thread
 * announces the initialization before starting that realm and performs it
 * while the realm starts; device opens wait for it. The main thread performs
 * it before it ever waits on that realm, so the wait always ends.
 */
class SdlAudioSubsystem {
public:
    static SdlAudioSubsystem& instance() {
        static SdlAudioSubsystem subsystem;
        return subsystem;
    }

    /** On SDL's main thread: device opens wait for `initialize` and wake the host on demand. */
    void announce(std::function<void()> on_request = {}) {
        const std::lock_guard lock(mutex_);
        on_request_ = std::move(on_request);
        if (state_ != State::initialized || !SDL_WasInit(SDL_INIT_AUDIO)) {
            state_ = State::announced;
            requested_.store(false, std::memory_order_release);
        }
    }
    /** On SDL's main thread: initialize for the run, again after SDL_Quit or a failure. */
    void initialize() {
        {
            const std::lock_guard lock(mutex_);
            if (state_ == State::initialized && SDL_WasInit(SDL_INIT_AUDIO)) {
                requested_.store(false, std::memory_order_release);
                return;
            }
        }
        const bool initialized = SDL_InitSubSystem(SDL_INIT_AUDIO);
        {
            const std::lock_guard lock(mutex_);
            // The thread that opens a device cannot read the main thread's SDL error.
            error_ = initialized ? "" : SDL_GetError();
            state_ = initialized ? State::initialized : State::failed;
            requested_.store(false, std::memory_order_release);
        }
        ready_.notify_all();
    }
    /** Lock-free check for the main thread: whether a worker is waiting on lazy init. */
    bool requested() const noexcept { return requested_.load(std::memory_order_acquire); }
    /** On SDL's main thread during teardown: detach wake callback and unblock any waiter. */
    void cancel() {
        bool notify = false;
        {
            const std::lock_guard lock(mutex_);
            on_request_ = {};
            requested_.store(false, std::memory_order_release);
            if (state_ == State::announced) {
                error_ = "Window host closed before audio initialization.";
                state_ = State::failed;
                notify = true;
            }
        }
        if (notify)
            ready_.notify_all();
    }
    /** A new context's step on its realm: initialize on SDL's main thread; elsewhere, refuse
     * unless the main thread has initialized or announced it. */
    void prepare() {
        if (SDL_IsMainThread()) {
            initialize();
            return;
        }
        const std::lock_guard lock(mutex_);
        if (state_ == State::absent)
            throw std::runtime_error("Audio: SDL initializes its audio subsystem on its main "
                                     "thread, which has neither initialized nor announced it.");
    }
    /** Any thread, before a device opens: whether SDL's audio is up, once announced work ends. */
    bool available(std::string* error = nullptr) {
        std::unique_lock lock(mutex_);
        if (state_ == State::announced) {
            if (SDL_IsMainThread()) {
                lock.unlock();
                initialize();
                lock.lock();
            } else {
                requested_.store(true, std::memory_order_release);
                auto notify = on_request_;
                if (notify) {
                    lock.unlock();
                    notify();
                    lock.lock();
                }
            }
        }
        ready_.wait(lock, [&] { return state_ != State::announced; });
        if (error && state_ == State::failed)
            *error = error_;
        return state_ == State::initialized;
    }

private:
    enum class State { absent, announced, initialized, failed };
    std::mutex mutex_;
    std::condition_variable ready_;
    State state_ = State::absent;
    std::atomic<bool> requested_{false};
    std::function<void()> on_request_;
    std::string error_;
};

inline std::runtime_error playback_device_error(const char* operation, const std::string& reason) {
    return std::runtime_error(std::string("Audio: SDL could not open a playback device. ") +
                              operation + ": " + reason);
}

class AudioDeviceSdl3 final : public lab::AudioDevice {
public:
    AudioDeviceSdl3(const lab::AudioStreamConfig& input_config,
                    const lab::AudioStreamConfig& output_config)
        : lab::AudioDevice(input_config, output_config) {
        SDL_AudioSpec spec{};
        spec.format = SDL_AUDIO_F32;
        spec.channels =
            static_cast<int>(_outConfig.desired_channels ? _outConfig.desired_channels : 2);
        spec.freq = static_cast<int>(
            _outConfig.desired_samplerate > 0.0f ? _outConfig.desired_samplerate : 48000.0f);

        stream_.value = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec,
                                                  &AudioDeviceSdl3::feed, this);
        if (!stream_.value)
            throw playback_device_error("SDL_OpenAudioDeviceStream", SDL_GetError());

        _outConfig.desired_channels = static_cast<std::uint32_t>(spec.channels);
        _outConfig.desired_samplerate = static_cast<float>(spec.freq);
        sample_rate_ = static_cast<float>(spec.freq);
        sampling_info_.epoch[0] = sampling_info_.epoch[1] =
            std::chrono::high_resolution_clock::now();

        // Everything the callback needs is allocated HERE, not on the
        // audio thread. `SDL_OpenAudioDeviceStream` opens the device
        // paused, so no callback can run before `start()` -- and the
        // callback's deadline is a couple of milliseconds, which is not
        // where a heap allocation belongs. `additional_amount` varies
        // per call (SDL over-estimates for buffering and resampling), so
        // the scratch is sized from the device's own buffer size with
        // headroom and the callback clamps to it rather than growing.
        const int quantum = lab::AudioNode::ProcessingSizeInFrames;
        render_bus_ = std::make_unique<lab::AudioBus>(_outConfig.desired_channels, quantum, true);
        render_bus_->setSampleRate(sample_rate_);
        if (_inConfig.desired_channels) {
            input_bus_ = std::make_unique<lab::AudioBus>(_inConfig.desired_channels, quantum, true);
            input_bus_->setSampleRate(sample_rate_);
        }

        SDL_AudioSpec device_spec{};
        int device_frames = 0;
        if (!SDL_GetAudioDeviceFormat(SDL_GetAudioStreamDevice(stream_.value), &device_spec,
                                      &device_frames) ||
            device_frames <= 0) {
            device_frames = 4096;
        }
        // Four device buffers of headroom, and never less than a quantum:
        // SDL asks for at most one buffer at a time in practice, and a
        // request past the scratch is clipped rather than reallocated.
        scratch_.assign(static_cast<std::size_t>(std::max(device_frames * 4, quantum)) *
                            static_cast<std::size_t>(spec.channels),
                        0.0f);
    }

    bool set_sink_id(std::string_view sink_id) {
        SDL_AudioDeviceID target_id = SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK;
        if (!sink_id.empty() && sink_id != "default") {
            std::uint64_t parsed = 0;
            const char* begin = sink_id.data();
            const char* end = begin + sink_id.size();
            const auto [ptr, ec] = std::from_chars(begin, end, parsed);
            if (ec != std::errc{} || ptr != end || parsed == 0 ||
                parsed > std::numeric_limits<SDL_AudioDeviceID>::max()) {
                return false;
            }
            target_id = static_cast<SDL_AudioDeviceID>(parsed);
        }
        if (target_id == current_device_id_)
            return true;

        SDL_AudioSpec spec{};
        spec.format = SDL_AUDIO_F32;
        spec.channels =
            static_cast<int>(_outConfig.desired_channels ? _outConfig.desired_channels : 2);
        spec.freq = static_cast<int>(sample_rate_ > 0.0f ? sample_rate_ : 48000.0f);

        // Open paused first so an invalid or unplugged device leaves the live route intact.
        SDL_AudioStream* next_stream =
            SDL_OpenAudioDeviceStream(target_id, &spec, &AudioDeviceSdl3::feed, this);
        if (!next_stream)
            return false;

        const bool was_running = running_;
        SDL_PauseAudioStreamDevice(stream_.value);
        SDL_DestroyAudioStream(stream_.value);
        stream_.value = next_stream;
        current_device_id_ = target_id;
        if (was_running)
            SDL_ResumeAudioStreamDevice(stream_.value);
        return true;
    }

    void start() override {
        if (!SDL_ResumeAudioStreamDevice(stream_.value))
            return;
        running_ = true;
    }

    void stop() override {
        SDL_PauseAudioStreamDevice(stream_.value);
        running_ = false;
    }

    bool isRunning() const override { return running_; }

    void backendReinitialize() override {
        stop();
        start();
    }

    /**
     * The graph pull, in the shape every LabSound backend implements it:
     * one 128-frame quantum at a time, de-interleaved to interleaved
     * through `vclip` (which clips and strides in one pass), with the
     * unconsumed tail of a quantum carried across callbacks in
     * `remainder_` because SDL asks for arbitrary byte counts.
     */
    int render(int requested_frames, void* output_buffer, void* /*input_buffer*/) override {
        const int quantum = lab::AudioNode::ProcessingSizeInFrames;
        int frames = requested_frames;
        if (!render_bus_)
            return 0;

        float* out = static_cast<float*>(output_buffer);
        const int channels = static_cast<int>(_outConfig.desired_channels);

        while (frames > 0) {
            if (remainder_ > 0) {
                const int samples = std::min(remainder_, frames);
                for (int channel = 0; channel < channels; ++channel) {
                    lab::AudioChannel* source = render_bus_->channel(channel);
                    lab::VectorMath::vclip(source->data() + quantum - remainder_, /*src_stride*/ 1,
                                           &kLow, &kHigh, out + channel, /*dst_stride*/ channels,
                                           samples);
                }
                out += channels * samples;
                frames -= samples;
                remainder_ -= samples;
                continue;
            }

            // The low bit of `current_sample_frame` selects the epoch slot
            // written last, so time and epoch stay atomically readable from
            // the graph -- LabSound's own convention, copied exactly.
            const std::int32_t index =
                1 - static_cast<std::int32_t>(sampling_info_.current_sample_frame & 1);
            const std::uint64_t base = sampling_info_.current_sample_frame & ~1ull;
            sampling_info_.sampling_rate = sample_rate_;
            sampling_info_.current_sample_frame = base + quantum + index;
            sampling_info_.current_time =
                sampling_info_.current_sample_frame / static_cast<double>(sample_rate_);
            sampling_info_.epoch[index] = std::chrono::high_resolution_clock::now();

            _destinationNode->render(sourceProvider(), input_bus_.get(), render_bus_.get(), quantum,
                                     sampling_info_);
            remainder_ = quantum;
        }
        return requested_frames;
    }

private:
    static void SDLCALL feed(void* userdata, SDL_AudioStream* stream, int additional_amount,
                             int /*total*/) {
        auto* self = static_cast<AudioDeviceSdl3*>(userdata);
        if (!self || additional_amount <= 0)
            return;

        const int channels = static_cast<int>(self->_outConfig.desired_channels);
        if (channels <= 0)
            return;

        int frames = additional_amount / (channels * static_cast<int>(sizeof(float)));
        if (frames <= 0)
            return;

        // Clamp rather than grow: allocating here would be an allocation
        // on the audio thread. A request past the scratch is served short,
        // and SDL asks again on the next callback.
        const int capacity = static_cast<int>(self->scratch_.size()) / channels;
        frames = std::min(frames, capacity);
        if (frames <= 0)
            return;

        self->render(frames, self->scratch_.data(), nullptr);
        const bool submitted = SDL_PutAudioStreamData(
            stream, self->scratch_.data(), frames * channels * static_cast<int>(sizeof(float)));
        if (self->stream_.trace && submitted) {
            self->stream_.frames += static_cast<std::uint64_t>(frames);
            for (int sample = 0; sample < frames * channels; ++sample) {
                self->stream_.peak = std::max(
                    self->stream_.peak, std::abs(self->scratch_[static_cast<std::size_t>(sample)]));
            }
        }
    }

    static constexpr float kLow = -1.0f;
    static constexpr float kHigh = 1.0f;

    struct StreamOwner {
        SDL_AudioStream* value = nullptr;
        bool trace = runtime_trace_enabled();
        std::uint64_t frames = 0;
        float peak = 0.f;
        StreamOwner() = default;
        StreamOwner(const StreamOwner&) = delete;
        StreamOwner& operator=(const StreamOwner&) = delete;
        ~StreamOwner() {
            if (value)
                SDL_DestroyAudioStream(value);
            // stdio, not iostream: a destructor must not reach a stream
            // that can be configured to throw.
            if (trace && value)
                std::fprintf(stderr, "[bblite trace] audio playback frames=%llu peak=%g\n",
                             static_cast<unsigned long long>(frames), static_cast<double>(peak));
        }
    };

    std::unique_ptr<lab::AudioBus> render_bus_;
    std::unique_ptr<lab::AudioBus> input_bus_;
    lab::SamplingInfo sampling_info_{};
    std::vector<float> scratch_;
    int remainder_ = 0;
    bool running_ = false;
    float sample_rate_ = 0.0f;
    SDL_AudioDeviceID current_device_id_ = SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK;
    // Destroy first, including when construction throws: closing the stream
    // joins its callback before the scratch and buses die. The subsystem it
    // opened under stays up for the run (`SdlAudioSubsystem`).
    StreamOwner stream_;
};

} // namespace bbl::pal::detail
