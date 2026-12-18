import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("circular and elliptical borders paint and hit the same corners through layout changes", (t) => {
    runRmlUiFixture(t, "ui-border-radius");
});
