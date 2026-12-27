import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("a transform resolved between renders leaves the layer's removed children alone", (t) => {
    runRmlUiFixture(t, "ui-stacking-removal");
});
