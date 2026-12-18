import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("live styles preserve declarations, shorthand resets, removals and grid baselines", (t) => {
    runRmlUiFixture(t, "ui-style-writes");
});
