// Copy tasks: `createCopyToTextureTask`'s descriptor, decided once for both
// pipelines.
//
// The name and which targets the copy writes are generation's
// (`TaskDescriptor`); the source texture, targets, viewport lanes and the
// target-ownership flag are spelled from what the run holds
// (`TaskSpellings`).
import ts from "typescript";
import { stringLiteral } from "../../cpp-literals.js";
import { knownCondition } from "../values/model.js";
import type { EngineOptionContext } from "./engine-options.js";
import {
    compilerTaskDescriptor,
    compilerTaskSpellings,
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

/** A copy task: its name, and its creation's options over the engine from what the run spells. */
export interface DecidedCopyTask {
    readonly name: string;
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
    const name = named ? descriptor.knownString("name") : "copy-task";
    // A name computed from what each path folds differently (a loop's
    // element) is spelled from its run-time value; the manifest records
    // what generation folds on each path.
    const computed = named !== undefined && !ts.isStringLiteralLike(named);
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
        cpp: (spellings, engine) => {
            const viewport = hasViewport
                ? `bbl::NormalizedViewport{${["x", "y", "width", "height"]
                      .map((field) => spellings.number("viewport", field))
                      .join(", ")}}`
                : "bbl::NormalizedViewport{}";
            const options =
                `bbl::CopyTaskOptions{${computed ? spellings.string("name", name) : stringLiteral(name)}, ` +
                `${spellings.texture("sourceTexture", "copied")}, ` +
                `${spellings.target("targetTexture")}, ` +
                `${spellings.target("resolveTexture")}, ` +
                `${hasViewport ? "true" : "false"}, ${viewport}}`;
            const owns = owning
                ? spellings.condition("ownsTargetTexture")
                : undefined;
            return owns !== undefined && knownCondition(owns) !== false
                ? `bbl::copy_task_owning_target(${engine}, ${options}, ${owns})`
                : options;
        },
    };
}

/** `createCopyToTextureTask`'s descriptor literal, as the entry compiler compiles it over `engine`. */
export function compileCopyTaskOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
    engine: string,
): string {
    const object = context.expectObjectLiteral(expression);
    const decided = decideCopyTask(compilerTaskDescriptor(context, object));
    context.sceneManifest.recordCopyTask(decided.name);
    return decided.cpp(compilerTaskSpellings(context, object), engine);
}
