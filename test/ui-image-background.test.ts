import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("native image inheritance, CSS-wide keywords, scale composition and zero clipping preserve authored state", (t) => {
    runRmlUiFixture(t, "ui-image-background", { imageDecoder: true });
});

test("gradient layers retain their geometry and share large textures only while live", (t) => {
    runRmlUiFixture(t, "ui-gradient-background");
});
