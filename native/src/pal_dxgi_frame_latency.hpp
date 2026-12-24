#pragma once
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <atomic>
#include <cstdint>
#include <cstdio>

namespace bbl::pal {
/**
 * Tracks 1:1 token accounting for a DXGI `FRAME_LATENCY_WAITABLE_OBJECT` semaphore so
 * unwaited presents (splash, UI-only, frozen, minimized) never leave permanent surplus tokens
 * and waiter-thread completions never race with polling.
 *
 * Invariant: across all calls since `reset()`, `waits - held_token + debt == presents`, where
 * `held_token` is `token_acquired_` (0 or 1). When `try_acquire()` returns true, `debt == 0`
 * and `held_token == 1`, keeping queued presents bounded by DXGI's `SetMaximumFrameLatency`.
 */
class DxgiFrameLatencyGate {
public:
    void reset(HANDLE handle) {
        handle_ = handle;
        token_acquired_.store(false, std::memory_order_release);
        debt_ = 0;
        failed_ = false;
    }

    [[nodiscard]] bool available() const { return handle_ != nullptr && !failed_; }
    [[nodiscard]] bool failed() const { return failed_; }
    [[nodiscard]] std::uint32_t debt() const { return debt_; }
    [[nodiscard]] bool token_acquired() const {
        return token_acquired_.load(std::memory_order_acquire);
    }

    /**
     * Records a completed `IDXGISwapChain::Present()` in any mode (paced or unpaced).
     * Consumes the held token if one was acquired; otherwise drains one token immediately or
     * carries a debt to be paid off before the next paced frame can acquire.
     */
    void on_present() {
        if (!handle_ || failed_)
            return;
        if (token_acquired_.exchange(false, std::memory_order_acq_rel))
            return;
        if (poll_handle() == PollResult::busy)
            ++debt_;
    }

    /**
     * Ensures all accumulated unwaited-present debt is drained and one token is held for the next
     * `Present()`. Checks `waiter_active` strictly before reading `token_acquired_` so a waiter
     * completion (`token_acquired_ = true` before clearing active) can never be double-polled.
     * Returns true if ready to present (or if failed and falling back), false if waiting.
     */
    template <typename ArmWaiter>
    bool try_acquire(bool waiter_active, bool waiter_failed, ArmWaiter&& arm_waiter) {
        if (!handle_ || failed_)
            return true;
        if (waiter_failed) {
            failed_ = true;
            return true;
        }
        if (waiter_active)
            return false;
        while (debt_ > 0) {
            if (token_acquired_.exchange(false, std::memory_order_acq_rel)) {
                --debt_;
                continue;
            }
            const PollResult result = poll_handle();
            if (result == PollResult::acquired) {
                --debt_;
                continue;
            }
            if (result == PollResult::busy) {
                arm_waiter(handle_, token_acquired_);
                return false;
            }
            return true;
        }
        if (token_acquired_.load(std::memory_order_acquire))
            return true;
        const PollResult result = poll_handle();
        if (result == PollResult::acquired) {
            token_acquired_.store(true, std::memory_order_release);
            return true;
        }
        if (result == PollResult::busy) {
            arm_waiter(handle_, token_acquired_);
            return false;
        }
        return true;
    }

private:
    enum class PollResult { acquired, busy, failed };

    PollResult poll_handle() {
        const DWORD poll = WaitForSingleObjectEx(handle_, 0, FALSE);
        if (poll == WAIT_OBJECT_0)
            return PollResult::acquired;
        if (poll == WAIT_TIMEOUT)
            return PollResult::busy;
        std::fprintf(stderr,
                     "[window-present] WaitForSingleObjectEx on swapchain latency handle failed "
                     "(%lu); falling back to compositor pacing\n",
                     static_cast<unsigned long>(GetLastError()));
        failed_ = true;
        return PollResult::failed;
    }

    HANDLE handle_ = nullptr;
    std::atomic<bool> token_acquired_{false};
    std::uint32_t debt_ = 0;
    bool failed_ = false;
};
} // namespace bbl::pal
#endif
