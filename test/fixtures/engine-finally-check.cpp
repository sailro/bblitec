#include <bblite/runtime.hpp>

#define main generated_main
#include "program.hpp"
#undef main
#include <cassert>

namespace {
unsigned finalized = 0;
}

namespace bbl {
Engine create_engine(EngineOptions) { return {}; }
void defer_start_continuation(Engine& engine, std::function<void()> callback) {
    engine.deferred_callbacks.push_back(std::move(callback));
}
void stop_engine(Engine&) { ++finalized; }
void start_engine(Engine& engine) {
    assert(engine.deferred_callbacks.size() == 1);
    auto callbacks = std::move(engine.deferred_callbacks);
    engine.deferred_callbacks.clear();
    callbacks.front()();
    assert(engine.deferred_callbacks.empty());
    // The continuation ran the finalizer; the guard's own end runs none.
    assert(finalized == 1);
}
} // namespace bbl

int main() {
    assert(generated_main() == 0 && finalized == 1);
    unsigned cleanups = 0;
    {
        auto action = bbl::js::finally([&] { ++cleanups; });
        action.run();
        action.run();
        assert(cleanups == 1);
    }
    assert(cleanups == 1);
    try {
        auto action = bbl::js::finally([&] {
            ++cleanups;
            throw std::runtime_error("cleanup");
        });
        action.run();
    } catch (const std::runtime_error&) {
    }
    assert(cleanups == 2);
}
