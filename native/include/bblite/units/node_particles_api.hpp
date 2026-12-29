#pragma once

/** A node particle set's calls. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>

#include <array>
#include <optional>

namespace bbl::upstream {

/**
 * The billboard createParticleBillboard builds for one frozen node-particle
 * system: the pin's grid atlas over the texture the graph loaded, at the
 * buffer's capacity, on the blend its mode selects.
 */
BillboardSystemHandle create_node_particle_billboard(Engine& engine, int set_index,
                                                     int system_index);

/**
 * syncParticleBillboard over the baked buffer: one
 * addBillboardSpriteIndex per live particle, in buffer order.
 */
void sync_node_particle_billboard(Engine& engine, int set_index, int system_index,
                                  BillboardSystemHandle billboard);

/**
 * registerNodeParticleSet over a set the scene froze: one billboard per
 * system, in `set.systems` order, each synced once and added to the scene.
 *
 * The pin's per-frame callback animates and re-synchronizes, and both are
 * the identity here: generation measured a further step against the baked
 * state and refused the registration when anything moved.
 */
void register_node_particle_set(Engine& engine, Scene& scene, int request);

void set_frozen_node_particle_sheet(int set, int system, double width, double height,
                                    bbl::js::I32Array cells);

double node_particle_frozen_capacity(int set, int system);

double node_particle_frozen_alive(int set, int system);

bbl::js::Nullable<double> node_particle_frozen_column(int set, int system, const char* column,
                                                      double index);

void write_node_particle_column(int set, int system, const char* column, double index,
                                double value);

/** The provider wrapper samples immediately; each started frame samples again. */
std::array<float, 16>
sample_node_particle_emitter(const bbl::js::Callback<bbl::js::F32Array()>& provider);

void initialize_native_node_particle_set(int set,
                                         const bbl::js::Callback<bbl::js::F32Array()>& provider,
                                         const std::array<float, 16>& snapshot);

void start_native_node_particle_system(int set, int system);

void stop_native_node_particle_system(int set, int system);

void animate_native_node_particle_system(int set, int system, double ratio);

void set_native_node_particle_scalar(int set, int system, const char* name, double value);

double native_node_particle_alive(int set, int system);

double native_node_particle_capacity(int set, int system);

/**
 * registerNodeParticleSet2D, or its exact-blend form, over the systems
 * binding `request` walks.
 */
void register_node_particle_set_2d(Engine& engine, SpriteRendererHandle renderer, int request,
                                   std::optional<std::array<double, 2>> origin = {});

/**
 * `bridge.originPx[axis] = value` on a live pure-2D binding's bridge: the
 * mapping the per-frame sync reads, moved by scene code.
 */
void set_node_particle_2d_origin(int request, int bridge, int axis, double value);

/** `bridge.system.buffer.alive` on a live pure-2D binding's bridge. */
double node_particle_2d_alive(int request, int bridge);

} // namespace bbl::upstream
