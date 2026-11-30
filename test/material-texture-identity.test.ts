import { createJavaScriptFunction } from "../src/typescript-transpile.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { compileSource } from "../src/compiler.js";
import { FactoryLowerer } from "../src/lowering/factory/material-factories.js";
import { LoweringContext } from "../src/lowering/context.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

const scenePath = "corpus/babylon-lite/lab/lite/src/lite/scene149.ts";
const scene = ts.createSourceFile(
    scenePath,
    readFileSync(scenePath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
);
const resolveAlbedo = scene.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(statement) &&
        statement.name?.text === "resolveAlbedo",
);
assert.ok(resolveAlbedo);
const source = `import {createEngine,createPbrMaterial,createStandardMaterial,createSolidTexture2D,createTexture2DFromPixels} from "@babylonjs/lite";
import type {Material,Texture2D} from "@babylonjs/lite";
${resolveAlbedo.getText(scene)}
async function main() {
    const engine=await createEngine({});
    const solid=createSolidTexture2D(engine,.25,.5,.75,1);
    const pbr=createPbrMaterial({baseColorTexture:solid});
    const shared=createPbrMaterial({baseColorTexture:solid});
    const distinct=createPbrMaterial({baseColorTexture:createSolidTexture2D(engine,.25,.5,.75,1)});
    const first=resolveAlbedo(engine,pbr);
    const byMaterial=new Map<Material,Texture2D>();
    byMaterial.set(pbr,first);
    byMaterial.set(shared,solid);
    byMaterial.set(pbr,solid);
    if(byMaterial.size!==2 || byMaterial.get(pbr)!==solid || byMaterial.has(distinct)) throw new Error("material map identity");
    const held:Texture2D[]=[first,resolveAlbedo(engine,shared)];
    if(first!==solid || held[1]!==solid || first===resolveAlbedo(engine,distinct)) throw new Error("source/cross-material identity");
    const standard=createStandardMaterial();
    standard.diffuseTexture=pbr.baseColorTexture!;
    if(resolveAlbedo(engine,standard)!==solid) throw new Error("PBR to Standard identity");
    standard.diffuseTexture=solid;
    if(resolveAlbedo(engine,standard)!==solid) throw new Error("shared Standard source");
    const pixels=createTexture2DFromPixels(engine,new Uint8Array([11,22,33,255]),1,1);
    standard.diffuseTexture=pixels;
    const transferred=createStandardMaterial();
    transferred.diffuseTexture=standard.diffuseTexture!;
    if(resolveAlbedo(engine,transferred)!==pixels) throw new Error("Stored pixel transfer identity");
    if(resolveAlbedo(engine,standard)!==pixels || held[0]!==solid) throw new Error("replacement retains original arm and old alias");
    const fallback=createPbrMaterial({baseColorFactor:[.25,.5,.75,1]});
    if(resolveAlbedo(engine,fallback)===resolveAlbedo(engine,fallback)) throw new Error("fresh solid fallback identity");
    function collect(materials:Material[]) {
        let payload:unknown;
        for(const material of materials) {
            const view=material as unknown as {baseColorTexture?:unknown};
            payload??=view.baseColorTexture;
        }
        return {payload};
    }
    if(collect([fallback,pbr,distinct]).payload!==solid || collect([]).payload!==undefined)
        throw new Error("erased texture accumulator");
    let selected:unknown;
    selected??=solid;
    selected??=pixels;
    if(selected!==solid)throw new Error("first texture identity");
    selected=null;
    if(selected!==null)throw new Error("texture null reset");
    selected??=pixels;
    if(selected!==pixels)throw new Error("replacement texture identity");
    let initialized:unknown=undefined;
    initialized??=solid;
    if(initialized!==solid)throw new Error("initialized erased texture");
    let assigned:unknown;
    assigned=solid;
    if(assigned!==solid)throw new Error("assigned erased texture");
}
main();`;

test("the unchanged scene149 fallback observes source textures and fresh fallback factories", async () => {
    const pin = await import("@babylonjs/lite");
    const writes: number[][] = [];
    const engine = {
        _device: {
            createTexture: () => ({ createView: () => ({}) }),
            createSampler: () => ({}),
            queue: {
                writeTexture: (_target: object, bytes: Uint8Array) =>
                    writes.push([...bytes]),
            },
        },
    };
    const js = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
        },
    }).outputText;
    await createJavaScriptFunction(
        "require",
        "exports",
        js.replace(/main\(\);\s*$/, "return main();"),
    )(() => ({ ...pin, createEngine: async () => engine }), {});
    assert.deepEqual(writes, [
        [64, 128, 191, 255],
        [64, 128, 191, 255],
        [11, 22, 33, 255],
        [64, 128, 191, 255],
        [64, 128, 191, 255],
    ]);
});

test("native material getters retain producer variants, replacement aliases and exact149 fallback order", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const result = compileSource(source);
    assert.ok(
        result.manifest.features.includes("material:source-texture-read"),
    );
    assert.ok(
        !compileSource(`import {createEngine,createStandardMaterial,createSolidTexture2D} from "@babylonjs/lite";
        async function main(){const engine=await createEngine({});const material=createStandardMaterial();
        material.diffuseTexture=createSolidTexture2D(engine,1,1,1,1);}`).manifest.features.includes(
            "material:source-texture-read",
        ),
    );
    const lowerer = new FactoryLowerer(new LoweringContext());
    const texture = lowerer.lowerFileTextureFactory().source;
    const pbr = lowerer.lowerPbrMaterialFactory().source;
    const standard = lowerer.lowerStandardMaterialSetters({
        solid: true,
        pixels: true,
        diffuseFile: true,
        diffuse: false,
        emissive: false,
        emissiveFile: false,
        uvTransform: false,
        plugins: false,
        pluginTextures: false,
    }).source;
    const pixel = lowerer.lowerPixelsTextureFactory().source;
    const functions = [
        cppFunction(
            texture,
            "[[maybe_unused]] static TextureData solid_texture_data(",
        ),
        cppFunction(
            texture,
            "[[maybe_unused]] static FileTexture retained_solid_texture(",
        ),
        cppFunction(texture, "SolidTexture create_solid_texture("),
        cppFunction(texture, "FileTexture solid_texture_file("),
        cppFunction(pbr, "MaterialHandle create_pbr_material("),
        cppFunction(pbr, "void set_pbr_texture("),
        cppFunction(
            lowerer.lowerStandardMaterialFactory().source,
            "MaterialHandle create_standard_material(",
        ),
        cppFunction(standard, "MaterialRecord& standard_slot_material("),
        cppFunction(standard, "TextureData& take_standard_diffuse_slot("),
        cppFunction(standard, "void set_standard_diffuse_solid_texture("),
        cppFunction(standard, "void set_standard_diffuse_pixels_texture("),
        cppFunction(standard, "void set_standard_diffuse_file_texture("),
        cppFunction(pixel, "PixelsTexture create_texture_2d_from_bytes("),
    ].join("\n");
    const directory = resolve("artifacts/test-material-texture-identity");
    mkdirSync(directory, { recursive: true });
    const input = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        input,
        `#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <cassert>
#include <cmath>
namespace bbl {
Engine create_engine(EngineOptions) {return {};}
${functions}
PixelsTexture create_texture_2d_from_pixels(Engine& engine,const js::U8Array& pixels,double width,double height,PixelsTextureOptions options) {
    return create_texture_2d_from_bytes(engine,pixels.to_vector(),width,height,options);
}
}
#define main source_main
${result.cpp}
#undef main
int main() {
    assert(source_main()==0);
    bbl::Engine engine;
    auto a=bbl::create_standard_material(engine), b=bbl::create_standard_material(engine);
    bbl::PixelsTexture pixels; pixels.identity=42; pixels.width=1; pixels.height=1;
    pixels.rgba=std::vector<std::uint8_t>{11,22,33,255};
    bbl::set_standard_diffuse_pixels_texture(engine,a,pixels);
    bbl::set_standard_diffuse_pixels_texture(engine,b,pixels);
    const auto old=bbl::material_source_texture(engine,a,bbl::MaterialTextureSlot::diffuse);
    assert(std::holds_alternative<bbl::PixelsTexture>(old));
    assert(old==bbl::StoredTexture{pixels} && old==bbl::material_source_texture(engine,b,bbl::MaterialTextureSlot::diffuse));
    bbl::FileTexture file; file.identity=42; file.data.srgb=true; file.width=1; file.height=1;
    file.data.bytes=std::vector<std::uint8_t>{44,55,66,255};file.data.rgba_width=1;file.data.rgba_height=1;
    bbl::set_standard_diffuse_file_texture(engine,a,file);
    assert(bbl::material_source_texture(engine,a,bbl::MaterialTextureSlot::diffuse)==bbl::StoredTexture{file});
    assert(old!=bbl::StoredTexture{file});
    auto pbr=bbl::create_pbr_material(engine,{});
    bbl::set_pbr_texture(engine,pbr,bbl::MaterialTextureSlot::base_color,file);
    assert(bbl::material_source_texture(engine,pbr,bbl::MaterialTextureSlot::base_color)==bbl::StoredTexture{file});
    bbl::set_standard_diffuse_texture(engine,b,bbl::material_source_texture(engine,pbr,bbl::MaterialTextureSlot::base_color));
    assert(bbl::material_source_texture(engine,b,bbl::MaterialTextureSlot::diffuse)==bbl::StoredTexture{file});
    // The diffuse slot samples through the bound texture's own encoding.
    const auto diffuse_srgb=[&]{ return engine.materials[b.value].base_color_texture.srgb; };
    assert(diffuse_srgb());
    bbl::set_standard_diffuse_texture(engine,b,old);
    assert(!diffuse_srgb());
    engine.materials.clear();
    assert(std::get<bbl::PixelsTexture>(old).rgba[2]==33);
}`,
    );
    runNativeFixtureCompiler(tools, [
        "/Od",
        input,
        `/Fe:${executable}`,
        `/Fo:${resolve(directory, "check.obj")}`,
    ]);
    execFileSync(executable, [], { stdio: "pipe" });
});

test("a render target's texture held as data takes a Standard diffuse slot as the target", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const lowerer = new FactoryLowerer(new LoweringContext());
    const standard = lowerer.lowerStandardMaterialSetters({
        solid: false,
        pixels: true,
        diffuseFile: true,
        diffuse: true,
        emissive: false,
        emissiveFile: false,
        uvTransform: false,
        plugins: false,
        pluginTextures: false,
    }).source;
    const functions = [
        cppFunction(
            lowerer.lowerStandardMaterialFactory().source,
            "MaterialHandle create_standard_material(",
        ),
        cppFunction(standard, "MaterialRecord& standard_slot_material("),
        cppFunction(standard, "TextureData& take_standard_diffuse_slot("),
        cppFunction(standard, "void set_standard_diffuse_pixels_texture("),
        cppFunction(standard, "void set_standard_diffuse_file_texture("),
        cppFunction(standard, "void set_standard_diffuse_render_texture("),
    ].join("\n");
    const directory = resolve("artifacts/test-material-render-texture-slot");
    mkdirSync(directory, { recursive: true });
    const input = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        input,
        `#include <bblite/runtime.hpp>
#include <iostream>
namespace bbl {
${functions}
}
int main() {
    bbl::Engine engine;
    bbl::RenderTargetRecord target;
    target.has_color = true;
    target.samples = 1;
    engine.render_targets.push_back(target);
    bbl::RenderTextureRef reference;
    reference.target = bbl::RenderTargetHandle{0};
    // The facade a render target's texture is in a Texture2D's storage.
    const bbl::FileTexture facade = bbl::retained_render_texture(engine, reference);
    const auto material = bbl::create_standard_material(engine);
    bbl::set_standard_diffuse_texture(engine, material, bbl::StoredTexture{facade});
    const auto& record = engine.materials[material.value];
    std::cout << record.has_diffuse_render_texture
              << (record.diffuse_render_texture.target == reference.target)
              << !record.base_color_texture.render_source << "\\n";
}`,
    );
    runNativeFixtureCompiler(tools, [
        "/Od",
        // The program makes render-target textures (createRenderTargetTexture).
        "/DBBLITE_STANDARD_DIFFUSE_RENDER_TEXTURE=1",
        input,
        `/Fe:${executable}`,
        `/Fo:${resolve(directory, "check.obj")}`,
    ]);
    assert.equal(
        execFileSync(executable, [], { encoding: "utf8" }).trim(),
        "111",
    );
});

const RENDER_TARGET_BUMP_REFUSAL =
    "Standard bumpTexture binds a texture of its own texels; a render target's texture does not bind there.";

test("refuses a render target's texture on the Standard bump slot at compile time", () => {
    assert.throws(
        () =>
            compileSource(`
        import {createEngine,createRenderTargetTexture,createStandardMaterial,setStandardBumpTexture} from "@babylonjs/lite";
        const engine=await createEngine(new OffscreenCanvas(1,1));
        const target=createRenderTargetTexture(engine,{format:"rgba8unorm",samples:1,size:{width:4,height:4}});
        const material=createStandardMaterial();
        setStandardBumpTexture(material,target.texture);
    `),
        (error: Error) => error.message.includes(RENDER_TARGET_BUMP_REFUSAL),
    );
});

test("refuses a render target's texture held as data on the Standard bump slot at run time", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const lowerer = new FactoryLowerer(new LoweringContext());
    const standard = lowerer.lowerStandardMaterialSetters({
        solid: false,
        pixels: false,
        diffuseFile: false,
        diffuse: false,
        emissive: false,
        emissiveFile: false,
        bumpFile: true,
        uvTransform: false,
        plugins: false,
        pluginTextures: false,
    }).source;
    const functions = [
        cppFunction(
            lowerer.lowerStandardMaterialFactory().source,
            "MaterialHandle create_standard_material(",
        ),
        cppFunction(standard, "MaterialRecord& standard_slot_material("),
        cppFunction(standard, "void set_standard_bump_texture("),
    ].join("\n");
    const directory = resolve("artifacts/test-material-render-texture-bump");
    mkdirSync(directory, { recursive: true });
    const input = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        input,
        `#include <bblite/runtime.hpp>
#include <iostream>
namespace bbl {
${functions}
}
int main() {
    bbl::Engine engine;
    bbl::RenderTargetRecord target;
    target.has_color = true;
    target.samples = 1;
    engine.render_targets.push_back(target);
    bbl::RenderTextureRef reference;
    reference.target = bbl::RenderTargetHandle{0};
    const bbl::FileTexture facade = bbl::retained_render_texture(engine, reference);
    const auto material = bbl::create_standard_material(engine);
    try {
        bbl::set_standard_bump_texture(engine, material, bbl::StoredTexture{facade});
    } catch (const std::runtime_error& error) {
        std::cout << error.what() << "\\n";
    }
    std::cout << !engine.materials[material.value].bump_texture.render_source << "\\n";
}`,
    );
    runNativeFixtureCompiler(tools, [
        "/Od",
        input,
        `/Fe:${executable}`,
        `/Fo:${resolve(directory, "check.obj")}`,
    ]);
    assert.deepEqual(
        execFileSync(executable, [], { encoding: "utf8" })
            .trim()
            .split(/\r?\n/),
        [RENDER_TARGET_BUMP_REFUSAL, "1"],
    );
});

test("refuses a render target's texture held as data on a material plugin texture at run time", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const directory = resolve("artifacts/test-material-render-texture-plugin");
    mkdirSync(directory, { recursive: true });
    const input = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        input,
        `#include <bblite/runtime.hpp>
#include <cstdlib>
#include <iostream>
namespace bbl {
// Neither arm is reached: the render target's facade refuses first.
void add_material_plugin_pixels_texture(Engine&, MaterialHandle, const PixelsTexture&, std::string, std::string) { std::abort(); }
void add_material_plugin_file_texture(Engine&, MaterialHandle, const FileTexture&, std::string, std::string) { std::abort(); }
}
int main() {
    bbl::Engine engine;
    bbl::RenderTargetRecord target;
    target.has_color = true;
    target.samples = 1;
    engine.render_targets.push_back(target);
    bbl::RenderTextureRef reference;
    reference.target = bbl::RenderTargetHandle{0};
    const bbl::FileTexture facade = bbl::retained_render_texture(engine, reference);
    try {
        bbl::add_material_plugin_texture(engine, bbl::MaterialHandle{0}, bbl::StoredTexture{facade}, "oneT", "oneS");
    } catch (const std::runtime_error& error) {
        std::cout << error.what() << "\\n";
    }
}`,
    );
    runNativeFixtureCompiler(tools, [
        "/Od",
        input,
        `/Fe:${executable}`,
        `/Fo:${resolve(directory, "check.obj")}`,
    ]);
    assert.equal(
        execFileSync(executable, [], { encoding: "utf8" }).trim(),
        "MaterialPlugin texture oneT binds a texture of its own texels; a render target's texture does not bind there.",
    );
});
