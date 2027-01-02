import { mkdirSync, writeFileSync } from "node:fs";
import test from "node:test";
import { PNG } from "pngjs";
import { runRmlUiFixture } from "./native-fixture.js";

test("Canvas2D retains image pixels, sampling quality and mirrored source rectangles", (t) => {
    const frame = new PNG({ width: 4, height: 4 });
    for (let y = 0; y < 4; ++y)
        for (let x = 0; x < 4; ++x)
            frame.data.set(
                x === 3 && y === 3
                    ? [200, 100, 50, 128]
                    : [60 * x, 60 * y, 100, 255],
                (y * 4 + x) * 4,
            );
    mkdirSync("artifacts/ui-canvas-images", { recursive: true });
    writeFileSync(
        "artifacts/ui-canvas-images/frame.png",
        PNG.sync.write(frame),
    );
    // Every value at every alpha, in the red channel.
    const translucent = new PNG({ width: 256, height: 256 });
    for (let alpha = 0; alpha < 256; ++alpha)
        for (let value = 0; value < 256; ++value)
            translucent.data.set(
                [value, 0, 255, alpha],
                (alpha * 256 + value) * 4,
            );
    writeFileSync(
        "artifacts/ui-canvas-images/translucent.png",
        PNG.sync.write(translucent),
    );
    runRmlUiFixture(t, "ui-canvas-images", {
        imageDecoder: true,
        // Link the pixel implementation from the media unit as the product does.
        macros: {
            BBLITE_WORKERS: 1,
            BBLITE_HAS_BROWSER_FILE: 1,
            BBLITE_SEPARATE_RUNTIME_UNITS: 1,
        },
    });
});
