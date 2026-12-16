import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("media rules, wheel pixels, proximity snapping, containment, gutter and scrollbar hits match the browser", (t) =>
    runRmlUiFixture(t, "ui-scroll-media"));
