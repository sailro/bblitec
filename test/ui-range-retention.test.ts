import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("range controls retain identity across parent replacement and safely release overlapping textures", (t) => {
    runRmlUiFixture(t, "ui-range-retention");
});
