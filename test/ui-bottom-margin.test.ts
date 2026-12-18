import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("blocks collapse adjoining descendant and sibling margins across nested flows", (t) => {
    runRmlUiFixture(t, "ui-bottom-margin");
});
