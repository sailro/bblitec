#pragma once

// A native provider-backed node-particle set's emitter provider as the IR
// program holds it: a program function the set samples each frame, its
// result the emitter's world matrix, a Float32Array.

#include <bblite/ir_runtime.hpp>

#include <utility>

namespace bbl::ir {

/** A program's provider function, called with no argument: its result, as a typed array of `T`. */
template <typename T> struct ProgramTypedArrayProvider {
    Value function;
    js::TypedArray<T> operator()() const {
        return typed_array<T>(call(function, Value(), Args{}),
                              "A node-particle emitter provider's result");
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(function); }
};

/** `withNodeParticleEmitterProvider`'s provider, held dynamically, as the native set's callback. */
template <typename T>
[[nodiscard]] js::Callback<js::TypedArray<T>()> typed_array_callback(Value function) {
    return js::Callback<js::TypedArray<T>()>(ProgramTypedArrayProvider<T>{std::move(function)});
}

} // namespace bbl::ir
