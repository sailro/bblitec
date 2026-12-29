import assert from "node:assert/strict";
import test from "node:test";
import { AnimationLowerer } from "../src/lowering/animation-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import { doctoredContext } from "./doctored-store.js";
import { cppFunction } from "./native-fixture.js";

const FADE = "src/animation/animation-weight-fade.ts";
const emitted = (context: LoweringContext, signature: string): string =>
    cppFunction(
        new AnimationLowerer(context).lowerPropertyAnimation({
            weightFades: true,
        }).source,
        signature,
    );
const RUN = "void run_manager_weight_fades(";
const INSTALL = "void install_weight_fade_hook(";

test("a manager's fades run after the hook it had, in the pin's order", () => {
    const run = emitted(new LoweringContext(), RUN);
    const prior = run.indexOf("manager.prior_weight_fade_pre_update(");
    const fades = run.indexOf("update_animation_weight_fades(");
    assert.ok(prior >= 0 && prior < fades);
    const edited = emitted(
        doctoredContext(
            FADE,
            "        updateFades(fades, deltaMs);",
            "        updateFades(fades, deltaMs * 2);",
        ),
        RUN,
    );
    assert.match(edited, /delta_ms \* 2\.0/);
});

test("the fade hook installs as the pin decides", () => {
    const install = emitted(new LoweringContext(), INSTALL);
    assert.match(
        install,
        /if \(\(?manager\.pre_update == &run_manager_weight_fades\)?\) \{\s*return;/,
    );
    const edited = emitted(
        doctoredContext(
            FADE,
            `    if (manager._preUpdate === runManagerWeightFades) {
        return;
    }
`,
            "",
        ),
        INSTALL,
    );
    assert.doesNotMatch(edited, /return;/);
    assert.match(edited, /manager\.pre_update = &run_manager_weight_fades;/);
});
