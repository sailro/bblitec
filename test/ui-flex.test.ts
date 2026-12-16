import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("flex layout respects intrinsic contributions, margins, order and baselines", (t) =>
    runRmlUiFixture(t, "ui-flex"));
