import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("percentage relative offsets dirty cached descendant absolute offsets when containing block resizes", (t) => {
    runRmlUiFixture(t, "ui-relative-offset");
});
