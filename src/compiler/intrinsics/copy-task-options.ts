// Copy tasks: `createCopyToTextureTask`'s descriptor, decided once for both
// pipelines.
//
// The name and which targets the copy writes are generation's
// (`TaskDescriptor`); the source texture, targets, viewport lanes and the
// target-ownership flag are spelled from what the run holds
// (`TaskSpellings`).
import ts from "typescript";
import { stringLiteral } from "../../cpp-literals.js";
import {
    type TaskDescriptor,
    type TaskSpellings,
} from "./post-process-options.js";

const COPY_TASK_OPTIONS = [
    "name",
    "sourceTexture",
    "targetTexture",
    "resolveTexture",
    "viewport",
    "ownsTargetTexture",
];

/** A copy task: its name, generation-time options, and creation options over the engine from what the run spells. */
export interface DecidedCopyTask {
    readonly name: string;
    readonly computedName: boolean;
    readonly hasViewport: boolean;
    readonly owning: boolean;
    readonly cpp: (spellings: TaskSpellings, engine: string) => string;
}

/**
 * `createCopyToTextureTask`'s descriptor: a source texture of any aspect
 * copied into a target, a resolve target or both, over a viewport; a task
 * owning its target rebuilds it at every graph build
 * (`ownsTargetTexture`).
 */
export function decideCopyTask(descriptor: TaskDescriptor): DecidedCopyTask {
    for (const name of descriptor.names)
        if (!COPY_TASK_OPTIONS.includes(name))
            descriptor.fail(
                descriptor.property(name) ?? descriptor.site,
                "Reached copy tasks support name, sourceTexture, targetTexture, resolveTexture, viewport, and ownsTargetTexture.",
            );
    const named = descriptor.property("name");
    let name = "copy-task";
    let computed = false;
    if (named) {
        const gen = descriptor.generationString
            ? descriptor.generationString("name")
            : descriptor.knownString("name");
        name = gen ?? "copy-task";
        computed = gen === undefined || !ts.isStringLiteralLike(named);
    }
    if (!descriptor.property("sourceTexture"))
        descriptor.fail(
            descriptor.site,
            "Frame-graph task requires sourceTexture.",
        );
    const target = descriptor.namesTarget("targetTexture");
    if (!target && !descriptor.namesTarget("resolveTexture"))
        descriptor.fail(
            descriptor.site,
            "Copy task requires targetTexture or resolveTexture.",
        );
    const hasViewport = descriptor.property("viewport") !== undefined;
    const owning =
        target && descriptor.property("ownsTargetTexture") !== undefined;
    return {
        name,
        computedName: computed,
        hasViewport,
        owning,
        cpp: (spellings) => {
            const viewport = hasViewport
                ? `bbl::NormalizedViewport{${["x", "y", "width", "height"]
                      .map((field) => spellings.number("viewport", field))
                      .join(", ")}}`
                : "bbl::NormalizedViewport{}";
            return (
                `bbl::CopyTaskOptions{${computed ? spellings.string("name", name) : stringLiteral(name)}, ` +
                `${spellings.texture("sourceTexture", "copied")}, ` +
                `${spellings.target("targetTexture")}, ` +
                `${spellings.target("resolveTexture")}, ` +
                `${hasViewport ? "true" : "false"}, ${viewport}}`
            );
        },
    };
}
