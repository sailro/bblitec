import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { reachedImageCodecs } from "../src/image-codecs.js";
import { compileIrSource } from "../src/ir/compile.js";
import {
    headlessRealmHost,
    irRuntimeMacroFlags,
    nativeFixtureVcpkgRoot,
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runFixtureExecutable,
    runGeneratedProgram,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

function run(name: string, source: string, flags: readonly string[]) {
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    const executable = join(directory, "check.exe");
    runNativeFixtureCompiler(tools!, [
        "/DBBLITE_WORKERS=1",
        "/DBBLITE_HAS_IMAGE_DECODER=1",
        ...flags,
        source,
        "native/src/js_gc.cpp",
        "native/src/pal_image.cpp",
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        join(nativeFixtureVcpkgRoot, "lib/SDL3.lib"),
        join(nativeFixtureVcpkgRoot, "lib/SDL3_image.lib"),
    ]);
    return runFixtureExecutable(executable, {
        timeoutMs: 15000,
        env: {
            ...tools!.environment,
            PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools!.environment.PATH ?? ""}`,
        },
    }).replaceAll("\r\n", "\n");
}

test("bitmap operations only reach the codecs they use", () => {
    const { manifest, cpp } = compileIrSource(
        `
const bytes=new Uint8ClampedArray([10,20,30,255]);
void createImageBitmap(new ImageData(bytes,1,1)).then(bitmap=>bitmap.close());`,
        { fileName: "pixels.ts" },
    );
    assert.match(cpp, /bbl::ir::bitmap_from_data/);
    assert.ok(!manifest.features.includes("image:runtime-decode"));
    assert.ok(!manifest.features.includes("image:canvas-encode"));
    const decoded = compileIrSource(
        `
void createImageBitmap(new Blob(["bytes"]),{premultiplyAlpha:"none",colorSpaceConversion:"none"});`,
        { fileName: "decode.ts" },
    );
    assert.deepEqual(reachedImageCodecs(".", [], decoded.manifest.features), [
        "png",
        "jpeg",
        "webp",
    ]);
    assert.ok(!decoded.manifest.features.includes("image:canvas-encode"));
    const plain = compileIrSource("console.log(42);", { fileName: "plain.ts" });
    assert.doesNotMatch(plain.cpp, /ir_canvas.hpp/);
});

test("a synchronous OffscreenCanvas has no window or codec dependency", () => {
    const { cpp, manifest } = compileIrSource(
        `
const c = new OffscreenCanvas(2, 2);
c.width = 3;
c.height = 4;
const ctx = c.getContext("2d")!;
ctx.imageSmoothingEnabled = false;
console.log(c.width, c.height, ctx === c.getContext("2d"), ctx.canvas === c, ctx.imageSmoothingEnabled);
ctx.fillStyle = "#abcdef";
ctx.fillRect(0, 0, 1, 1);
console.log(ctx.getImageData(0, 0, 2, 2).data[0]);
ctx.imageSmoothingQuality = "high";
const blank = new ImageData(2, 1);
const patch = new ImageData(new Uint8ClampedArray([10, 20, 30, 255]), 1);
ctx.putImageData(patch, 0, 0);
console.log(ctx.getImageData(0, 0, 1, 1).data[2], ctx.imageSmoothingQuality, blank.data.length, patch.height);`,
        { fileName: "standalone.ts" },
    );
    assert.deepEqual(manifest.features, ["core"]);
    if (tools)
        assert.equal(
            runGeneratedProgram(tools, "ir-offscreen-basic", cpp, {
                flags: OBSERVE_CONSOLE_FLAGS,
                timeoutMs: 10000,
            }).replaceAll("\r\n", "\n"),
            "3 4 true true false\n171\n30 high 8 1\n",
        );
});

test("unsupported bitmap sources, contexts and drawing operations refuse explicitly", () => {
    for (const [operation, reason] of [
        ['c.getContext("webgl");', /known context '2d'/],
        ["void createImageBitmap(c);", /requires ImageData or a Blob/],
        ['c.getContext("2d")!.drawImage(c,0,0);', /requires an ImageBitmap/],
        ['c.getContext("2d")!.strokeRect(0,0,1,1);', /Offscreen 2D strokeRect/],
        ['c.getContext("2d")!.globalAlpha = 0.5;', /Offscreen 2D globalAlpha/],
        ['console.log(c.getContext("2d")!.filter);', /Offscreen 2D filter/],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(
                    "const c = new OffscreenCanvas(2,2);" + operation,
                    { fileName: "refuse.ts" },
                ),
            reason,
        );
});

test(
    "offscreen canvas pixels, transfer ownership and encoding",
    { skip: !tools },
    () => {
        assert.equal(
            run(
                "offscreen-canvas-2d",
                "test/fixtures/offscreen-canvas-2d-check.cpp",
                [],
            ),
            "ok\n",
        );
    },
);

test("IR crops and resizes ImageData, retains a closed bitmap's draw and round-trips real blobs", (t) => {
    const { cpp, manifest } = compileIrSource(
        `
async function check() {
    const data = new Uint8ClampedArray([1,2,3,255, 40,50,60,255, 70,80,90,255, 100,110,120,255]);
    const bitmap = await createImageBitmap(new ImageData(data,2,2),1,0,1,2,
        {resizeWidth:2, resizeQuality:"pixelated", imageOrientation:"flipY"});
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", {willReadFrequently:true})!;
    console.log(canvas.width,canvas.height,ctx===canvas.getContext("2d"),ctx.canvas===canvas);
    ctx.drawImage(bitmap,0,0);
    bitmap.close();
    const pixels = ctx.getImageData(0,0,2,4).data;
    console.log(bitmap.width, bitmap.height, pixels[0], pixels[4], pixels[24], pixels[31]);
    const saving = canvas.convertToBlob({type:"image/png"});
    ctx.imageSmoothingEnabled = false;
    canvas.width = 3;
    console.log(ctx.imageSmoothingEnabled);
    console.log(canvas.width,ctx.getImageData(0,0,1,1).data[3]);
    ctx.fillStyle = "#123456";
    ctx.fillRect(0,0,1,1);
    console.log(ctx.getImageData(0,0,1,1).data[0]);
    ctx.clearRect(0,0,1,1);
    console.log(ctx.getImageData(0,0,1,1).data[3]);
    const blob = await saving;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    console.log(blob.type, blob.size === bytes.length, bytes[0], bytes[1]);
    const copy = await createImageBitmap(blob,{premultiplyAlpha:"none", colorSpaceConversion:"none"});
    ctx.drawImage(copy,0,2,1,2,1,0,1,2);
    console.log(copy.width,copy.height,ctx.getImageData(1,0,1,1).data[0]);
    const stripe = new ImageData(new Uint8ClampedArray([240,0,0,255, 0,8,0,255, 0,16,0,255, 0,24,0,255]),4,1);
    const reduced = await createImageBitmap(stripe,{resizeWidth:1,resizeHeight:1,resizeQuality:"high"});
    const nearest = await createImageBitmap(stripe,{resizeWidth:1,resizeHeight:1,resizeQuality:"pixelated"});
    ctx.drawImage(reduced,0,0);
    ctx.drawImage(nearest,1,0);
    const row = ctx.getImageData(0,0,2,1).data;
    console.log(row[0], row[1], row[4], row[5]);
    const jpg = await canvas.convertToBlob({type:"image/jpeg",quality:0.8});
    const jpeg = new Uint8Array(await jpg.arrayBuffer());
    console.log(jpg.type,jpeg[0],jpeg[1]);
    globalThis.close();
}
void check();`,
        { fileName: "offscreen.ts" },
    );
    assert.ok(manifest.features.includes("image:canvas-encode"));
    assert.ok(manifest.features.includes("image:runtime-decode"));
    assert.doesNotMatch(cpp, /bbl::ui_canvas_/);
    if (!tools) {
        t.diagnostic("Native compiler unavailable.");
        return;
    }
    const name = "ir-offscreen-canvas";
    const dir = resolve("artifacts", name);
    mkdirSync(dir, { recursive: true });
    const source = join(dir, "main.cpp");
    writeFileSync(source, cpp + headlessRealmHost({ timeoutMs: 5000 }));
    assert.equal(
        run(name, source, [
            ...irRuntimeMacroFlags(manifest.features),
            ...OBSERVE_CONSOLE_FLAGS,
            "/DBBLITE_HAS_WEBP_DECODER=1",
            join(nativeFixtureVcpkgRoot, "lib/libwebp.lib"),
        ]),
        "2 4 true true\n0 0 100 100 40 255\ntrue\n3 0\n18\n0\nimage/png true 137 80\n2 4 40\n30 12 0 8\nimage/jpeg 255 216\n",
    );
});
