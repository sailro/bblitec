import { createHash } from "node:crypto";
import type { LoweringServices } from "../lowering-services.js";
import { stringLiteral } from "../../cpp-literals.js";
import { computeShaderDefaultEntryPoint } from "../../lowering/compute-shader-lowerer.js";
import type { UniformBufferIntrinsicContext } from "./uniform-buffer.js";

/** A compute program both pipelines record: its artifact name, WGSL and entry point. */
export interface ComputeProgram {
    readonly name: string;
    readonly source: string;
    readonly entryPoint: string;
}

/**
 * A compute shader's creation, which the entry compiler and the IR share:
 * its features, its program (named by its WGSL and entry point) recorded
 * once in the manifest, its options' native members, and its spellings.
 */
export const COMPUTE_SHADER = {
    features: ["compute:shader", "compute:binding-decl"] as const,
    program: (source: string, entryPoint: string): ComputeProgram => ({
        name: `compute-${createHash("sha256")
            .update(JSON.stringify([source, entryPoint]))
            .digest("hex")
            .slice(0, 24)}`,
        source,
        entryPoint,
    }),
    /** Records a program the manifest has not recorded yet (an empty source or entry point records none). */
    record: (
        manifest: Pick<
            ComputeShaderIntrinsicContext["sceneManifest"],
            "reachedComputePrograms"
        >,
        program: ComputeProgram,
    ): void => {
        if (
            program.source.length > 0 &&
            program.entryPoint.length > 0 &&
            !manifest.reachedComputePrograms.some(
                (value) => value.name === program.name,
            )
        )
            manifest.reachedComputePrograms.push(program);
    },
    /** The options' string members, by option name. */
    stringMembers: new Map([
        ["computeSource", "source"],
        ["entryPoint", "entry_point"],
        ["name", "name"],
    ]) as ReadonlyMap<string, string>,
    defaultEntryPoint: computeShaderDefaultEntryPoint,
    knownRefusal:
        "Compute shaders require generation-known WGSL and entry points.",
    realmRefusal: "Compute shaders require a realm-owned engine.",
    unrepresented: (name: string) =>
        `Unrepresented compute shader option ${name}.`,
    createCpp: (engine: string, options: string) =>
        `bbl::create_compute_shader(${engine}, ${options})`,
    /** The packaged artifact a shader runs (`shader->artifact`). */
    artifactCpp: (program: ComputeProgram) =>
        stringLiteral(`${program.name}.comp`),
    prepareCpp: (shader: string) => `bbl::prepare_compute_shader(${shader})`,
    disposeCpp: (shader: string) => `bbl::dispose_compute_shader(${shader})`,
};

interface ComputeShaderIntrinsicContext
    extends
        UniformBufferIntrinsicContext,
        Pick<LoweringServices, "sceneManifest"> {}
