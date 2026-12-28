import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { PINNED_CONTRACT_DIGESTS } from "../src/lowering/pinned-contract-digests.js";
import { doctoredContext } from "./doctored-store.js";

test("every recorded function digest ignores layout and refuses a changed body at its pinned module", () => {
    const context = new LoweringContext();
    for (const rows of Object.values(PINNED_CONTRACT_DIGESTS)) {
        if (typeof rows === "string") continue;
        for (const [key, digest] of Object.entries(rows)) {
            // A row without a module is a slice its own contract selects.
            const [module, name] = key.split("#");
            if (name === undefined) continue;
            const { declaration } = context.functionDeclaration(module!, name);
            const text = declaration.getText();
            const body =
                declaration.body!.getStart() - declaration.getStart() + 1;
            const check = (inserted: string): void =>
                doctoredContext(
                    module!,
                    text,
                    text.slice(0, body) + inserted + text.slice(body),
                ).assertPinnedFunctionDigests({ [key]: digest }, "contract");
            check("\n\n    /* layout */ ");
            assert.throws(
                () => check(" void 0; "),
                (error: Error) =>
                    error.message.includes(module!) &&
                    error.message.includes(
                        `${key} contract statements changed`,
                    ),
                key,
            );
        }
    }
});
