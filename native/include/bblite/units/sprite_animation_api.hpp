#pragma once

/** The sprite animation manager's calls. */

#include <bblite/runtime.hpp>

#include <cstdint>

namespace bbl::upstream {

inline SpriteAnimationManagerHandle create_sprite_animation_manager(Engine& engine) {
    engine.sprite_animation_managers.push_back(SpriteAnimationManagerRecord{});
    return SpriteAnimationManagerHandle{
        static_cast<std::uint32_t>(engine.sprite_animation_managers.size() - 1)};
}

void play_sprite_frame_animation(Engine& engine, SpriteAnimationManagerHandle manager,
                                 SpriteAnimationTarget target, double from, double to, bool loop,
                                 double delay_ms, bool remove_when_finished);

void update_sprite_animation_manager(Engine& engine, SpriteAnimationManagerHandle manager,
                                     double delta_ms);

} // namespace bbl::upstream
