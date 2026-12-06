#pragma once

// A native provider-backed node-particle set's emitter provider as the IR
// program holds it: a program function the set samples each frame, its
// result the emitter's world matrix, a Float32Array.

#include <bblite/ir_runtime.hpp>

#include <utility>

namespace bbl::ir {

/** A program's provider function, called with no argument: its result, as a Float32Array. */
struct ProgramF32ArrayProvider {
    Value function;
    js::F32Array operator()() const {
        return typed_array<float>(call(function, Value(), js::Array<Value>{}),
                                  "A node-particle emitter provider's result");
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(function); }
};

/** `withNodeParticleEmitterProvider`'s provider as the native set's callback. */
[[nodiscard]] inline js::Callback<js::F32Array()> f32_array_callback(Value function) {
    return js::Callback<js::F32Array()>(ProgramF32ArrayProvider{std::move(function)});
}

} // namespace bbl::ir
