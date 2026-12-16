import test from "node:test";
import { runRmlUiFixture } from "./native-fixture.js";

test("retained RmlUi creation and updates decode markup entities and preserve literal text", (t) => {
    runRmlUiFixture(t, "ui-markup-runtime");
});

test("plain text updates retain nodes and hidden text renders after reveal", (t) => {
    runRmlUiFixture(t, "ui-text-updates");
});

test("child and relative selectors track reparenting, sibling and hover changes", (t) => {
    runRmlUiFixture(t, "ui-child-selectors");
});
