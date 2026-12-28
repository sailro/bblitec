import assert from "node:assert/strict";
import test from "node:test";
import { AnimationLowerer } from "../src/lowering/animation-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const STEPS = [0, 100, 150, 25, -5, 300, 200];

/** The weights of three groups under overlapping cross-fades, and each refusal. */
async function sourceResult(): Promise<unknown> {
    const pin = await import("@babylonjs/lite");
    const manager = pin.createAnimationManager();
    const clip = pin.createPropertyAnimationClip("value", [
        {
            path: "value",
            keys: [
                { time: 0, value: 0 },
                { time: 1, value: 8 },
            ],
        },
    ]);
    const add = (options = {}) =>
        pin.createPropertyAnimationGroup(manager, { value: 0 }, clip, options);
    const [first, second, third] = [add(), add(), add()] as const;
    const start = [first, second].map((group) => [
        group.weight,
        group.isPlaying,
        group.currentTime,
        group.speedRatio,
        group.loopAnimation,
    ]);
    pin.setAnimationWeight(third, 0.25);
    pin.crossFadeAnimationGroups(manager, first, second, { durationMs: 400 });
    const weights = STEPS.map((delta, step) => {
        if (step === 2)
            pin.crossFadeAnimationGroups(manager, second, third, {
                durationMs: 200,
                toWeight: 0.75,
            });
        pin.updateAnimationManager(manager, delta);
        return [first, second, third].map((group) => group.weight);
    });
    const refused = (run: () => unknown): string => {
        try {
            run();
        } catch (error) {
            return (error as Error).message;
        }
        return "accepted";
    };
    return {
        start,
        weights,
        refusals: [
            refused(() =>
                pin.crossFadeAnimationGroups(manager, first, second, {
                    durationMs: 0,
                }),
            ),
            refused(() =>
                pin.crossFadeAnimationGroups(manager, first, second, {
                    durationMs: 10,
                    toWeight: 2,
                }),
            ),
            refused(() => pin.setAnimationWeight(first, -1)),
            refused(() => pin.createPropertyAnimationClip("none", [])),
            refused(() => add({ fromTime: 1, toTime: 1 })),
            refused(() =>
                pin.createPropertyAnimationClip("empty", [
                    { path: "value", keys: [] },
                ]),
            ),
            refused(() =>
                pin.createPropertyAnimationClip(
                    "rate",
                    [{ path: "value", keys: [{ time: 0, value: 0 }] }],
                    { frameRate: 0 },
                ),
            ),
        ],
    };
}

test("weight fades and clip and group creation follow the pin, refusals included", async (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const expected = await sourceResult();
    const output = runNativeFixture(native, "animation-weight-fade-check", {
        files: {
            "animation.cpp": new AnimationLowerer(
                new LoweringContext(),
            ).lowerPropertyAnimation({ blending: true, weightFades: true })
                .source,
        },
        args: STEPS.map(String),
    });
    assert.deepEqual(JSON.parse(output), expected);
});
