// Each backend's pass as the writers of the splat headers address it.
struct SplatPass : SplatPassState {
    struct Binding {
        Texture* texture;
    };
    std::array<Binding, 7> textures{};
    Buffer* order = nullptr;
    upstream::SplatUniforms uniforms{};
};
struct DawnSplatPass : SplatPassState {
    struct Block {
        Buffer* buffer = nullptr;
    };
    std::array<Texture*, 7> textures{};
    Buffer* order = nullptr;
    Block draw, pick, pick_color;
};
