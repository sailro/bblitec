import assert from "node:assert/strict";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runBulletFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

test(
    "parallel physics preserves bounded contacts, worker ownership, sums and failures",
    { skip: !tools },
    () => {
        const run = (threads: string): string =>
            runBulletFixture(tools!, "physics-multithreading", {
                env: { BBLITE_PHYSICS_THREADS: threads },
            });
        for (const threads of ["1", "4"])
            assert.match(run(threads), /physics-multithreading: ok/);
        assert.throws(
            () => run("0"),
            /BBLITE_PHYSICS_THREADS must be an integer/,
        );
    },
);
