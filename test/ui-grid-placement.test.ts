import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("grid placement respects intrinsic growth limits and live spans", (t) =>
    runRmlUiFixture(t, "ui-grid-placement"));
