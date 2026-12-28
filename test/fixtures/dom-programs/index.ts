import { activeClasses, focusOptions, runtimeSelectors } from "./focus.js";
import { formControls, scripts } from "./forms.js";
import {
    animationFrames,
    callbackFactories,
    eventTargets,
    eventValues,
    recursiveListeners,
    selectedListeners,
    dispatchedOnThePage,
    structuralCapture,
} from "./listeners.js";
import {
    childReplacement,
    nodes,
    optionalParent,
    queries,
    selectedReceiver,
    shapes,
    treeReads,
} from "./tree.js";
import { executedArguments, mixedAbsence, moduleConstants } from "./values.js";

const failures: string[] = [];
function failed(name: string, error: unknown): void {
    failures.push(
        name + ": " + (error instanceof Error ? error.message : "unknown"),
    );
}
/** Each program starts on an empty body and throws what it finds wrong. */
function check(name: string, program: () => void): void {
    document.body.replaceChildren();
    try {
        program();
    } catch (error) {
        failed(name, error);
    }
}
check("queries", queries);
check("nodes", nodes);
check("optional parent", optionalParent);
check("child replacement", childReplacement);
check("selected receiver", selectedReceiver);
check("tree reads", treeReads);
check("recursive listeners", recursiveListeners);
check("dispatched on the page", dispatchedOnThePage);
check("selected listeners", selectedListeners);
check("structural capture", structuralCapture);
check("event targets", eventTargets);
check("event values", eventValues);
check("active classes", activeClasses);
check("focus options", focusOptions);
check("runtime selectors", runtimeSelectors);
check("mixed absence", mixedAbsence);
check("module constants", moduleConstants);
check("executed arguments", executedArguments);
check("form controls", formControls);
check("scripts", scripts);
document.body.replaceChildren();
shapes();
async function frames(
    name: string,
    program: () => Promise<void>,
): Promise<void> {
    try {
        await program();
    } catch (error) {
        failed(name, error);
    }
}
frames("callback factories", callbackFactories)
    .then(() => frames("animation frames", animationFrames))
    .then(() => {
        if (failures.length > 0) throw new Error(failures.join("\n"));
        globalThis.close();
    });
