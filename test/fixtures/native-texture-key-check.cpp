#include <cassert>

int main() {
    assert(generated_main() == 0);
    bbl::FileTexture file;
    file.identity = 7;
    file.width = 1;
    auto alias = file;
    alias.width = 8;
    bbl::FileTexture other = file;
    other.identity = 8;
    bbl::PixelsTexture pixels;
    pixels.identity = 7;
    pixels.width = 1;
    auto pixels_alias = pixels;
    pixels_alias.srgb = true;
    pixels_alias.width = 8;

    bbl::SolidTexture solid;
    solid.identity = 7;
    solid.texel = {255, 0, 0, 255};
    auto solid_alias = solid;
    solid_alias.texel = {0, 255, 0, 255};
    bbl::RenderTexture render;
    render.identity = 7;
    render.width = 16;
    auto render_alias = render;
    render_alias.width = 32;
    bbl::SpriteRenderTexture sprite_render;
    sprite_render.identity = 7;
    sprite_render.width = 16;
    auto sprite_render_alias = sprite_render;
    sprite_render_alias.width = 32;

    bbl::js::Map<bbl::StoredTexture, double> values;
    values.set(bbl::StoredTexture{file}, 1);
    values.set(bbl::StoredTexture{alias}, 2);
    values.set(bbl::StoredTexture{other}, 3);
    values.set(bbl::StoredTexture{pixels}, 4);
    values.set(bbl::StoredTexture{solid}, 6);
    values.set(bbl::StoredTexture{solid_alias}, 7);
    values.set(bbl::StoredTexture{render}, 8);
    values.set(bbl::StoredTexture{render_alias}, 9);
    values.set(bbl::StoredTexture{sprite_render}, 10);
    values.set(bbl::StoredTexture{sprite_render_alias}, 11);
    assert(values.size() == 6);
    assert(values.at(bbl::StoredTexture{file}) == 2);
    assert(values.at(bbl::StoredTexture{pixels_alias}) == 4);
    assert(values.at(bbl::StoredTexture{solid}) == 7);
    assert(values.at(bbl::StoredTexture{render}) == 9);
    assert(values.at(bbl::StoredTexture{sprite_render}) == 11);

    auto retained = values;
    values.clear();
    assert(retained.size() == 0);
    retained.set(bbl::StoredTexture{pixels_alias}, 5);
    assert(values.at(bbl::StoredTexture{pixels}) == 5);

    bbl::js::Set<bbl::StoredTexture> keys;
    keys.add(bbl::StoredTexture{file});
    keys.add(bbl::StoredTexture{alias});
    keys.add(bbl::StoredTexture{other});
    keys.add(bbl::StoredTexture{pixels});
    keys.add(bbl::StoredTexture{solid});
    keys.add(bbl::StoredTexture{solid_alias});
    keys.add(bbl::StoredTexture{render});
    keys.add(bbl::StoredTexture{render_alias});
    keys.add(bbl::StoredTexture{sprite_render});
    keys.add(bbl::StoredTexture{sprite_render_alias});
    assert(keys.size() == 6);
    assert(keys.has(bbl::StoredTexture{pixels_alias}));
    assert(keys.has(bbl::StoredTexture{solid_alias}));
    assert(keys.has(bbl::StoredTexture{render_alias}));
    assert(keys.has(bbl::StoredTexture{sprite_render_alias}));
    assert(keys.erase(bbl::StoredTexture{alias}));
    assert(!keys.has(bbl::StoredTexture{file}));
    assert(keys.has(bbl::StoredTexture{pixels}));
    assert(keys.erase(bbl::StoredTexture{solid_alias}));
    assert(!keys.has(bbl::StoredTexture{solid}));
    assert(keys.erase(bbl::StoredTexture{render_alias}));
    assert(!keys.has(bbl::StoredTexture{render}));
    assert(keys.erase(bbl::StoredTexture{sprite_render_alias}));
    assert(!keys.has(bbl::StoredTexture{sprite_render}));
    return 0;
}
