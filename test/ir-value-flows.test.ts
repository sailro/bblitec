/** The questions `ValueFlows` (src/ir/value-flows.ts) answers, and what one given up leaves. */
import assert from "node:assert/strict";
import test from "node:test";
import { ValueFlows } from "../src/ir/value-flows.js";

test("a question past the changes it may make is given up, and leaves the others their answers", () => {
    const chain = (flows: ValueFlows, length: number) => {
        const object = flows.object();
        const first = flows.holding(object);
        let last = first;
        for (let made = 1; made < length; made++) {
            const next = flows.place();
            flows.flow(last, next);
            last = next;
        }
        return { object, last };
    };
    const flows = new ValueFlows(100);
    const long = chain(flows, 1000);
    const short = chain(flows, 5);
    assert.equal(flows.everyObject(long.last), undefined);
    assert.equal(flows.everyPlace(long.object), false);
    assert.deepEqual([...long.last.holds], []);
    assert.deepEqual([...flows.everyObject(short.last)!], [short.object]);
    assert.equal(flows.everyPlace(short.object), true);
    assert.equal(short.object.places.size, 5);
    // The same question, with room for its changes.
    const roomy = new ValueFlows();
    const { object, last } = chain(roomy, 1000);
    assert.deepEqual([...roomy.everyObject(last)!], [object]);
});
