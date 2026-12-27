import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("keyframes read each element's own custom properties, without another style sheet", (t) => {
    runRmlUiFixture(t, "ui-keyframe-variables");
});
