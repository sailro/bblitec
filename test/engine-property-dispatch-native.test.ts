import test from "node:test";
import {
    optionalNativeFixtureTools,
    runHeaderFixture,
} from "./native-fixture.js";

test("an engine object held as a value stores each property as its typed store does, or refuses naming it", (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runHeaderFixture(tools, "engine-property-dispatch-check", [
        "/DBBLITE_SCENE_NODE_TRANSFORMS=0",
        "/DBBLITE_HAS_FRAME_GRAPH_RENDERER=1",
    ]);
});
