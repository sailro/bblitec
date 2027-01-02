import test from "node:test";
import {
    optionalNativeFixtureTools,
    runGeneratedPhysicsFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();
for (const thin of [false, true])
    test(
        `collision callbacks preserve identities, deferred release and finally semantics (thin=${thin})`,
        { skip: !tools },
        () => {
            runGeneratedPhysicsFixture(
                tools!,
                "physics-events",
                [
                    "physics:world",
                    ...(thin ? (["physics:thin-instances"] as const) : []),
                ],
                {
                    variant: thin ? "thin" : "ordinary",
                    flags: [`/DTEST_THIN=${thin ? 1 : 0}`],
                },
            );
        },
    );

test(
    "an observer registered before floating origin reads no region's events",
    { skip: !tools },
    () => {
        runGeneratedPhysicsFixture(tools!, "physics-region-events", [
            "physics:world",
            "physics:trigger",
            "physics:floating-origin",
        ]);
    },
);
