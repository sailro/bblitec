import type ts from "typescript";
import { createHash } from "node:crypto";
import type { Value } from "../types.js";
import type { LoweringServices } from "../lowering-services.js";
import { argumentAt } from "../syntax.js";
import { stringLiteral } from "../../cpp-literals.js";
import { computeShaderDefaultEntryPoint } from "../../lowering/compute-shader-lowerer.js";
import {
    retainedOptions,
    emitPresentOption,
    emitScalarOption,
} from "./retained-options.js";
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

export interface ComputeShaderIntrinsicContext
    extends
        UniformBufferIntrinsicContext,
        Pick<LoweringServices, "sceneManifest"> {}
export function compileComputeShaderIntrinsic(
    context: ComputeShaderIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (
        name !== "createComputeShader" &&
        name !== "disposeComputeShader" &&
        name !== "prepareComputeShader"
    )
        return undefined;
    if (name === "prepareComputeShader") {
        context.expectArgumentCount(call, 1, 1);
        const shader = context.compileValue(argumentAt(call, 0));
        context.expectKind(shader, "compute-shader", call);
        return {
            kind: "promise",
            cpp: COMPUTE_SHADER.prepareCpp(shader.cpp),
            promiseType: "bbl::js::PromiseVoid",
            promiseResult: { kind: "void", cpp: "" },
        };
    }
    if (name === "disposeComputeShader") {
        context.expectArgumentCount(call, 1, 1);
        const shader = context.compileValue(argumentAt(call, 0));
        context.expectKind(shader, "compute-shader", call);
        return {
            kind: "void",
            cpp: COMPUTE_SHADER.disposeCpp(shader.cpp),
        };
    }
    context.expectArgumentCount(call, 2, 2);
    for (const feature of COMPUTE_SHADER.features)
        context.reachFeature(feature, call);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", call);
    if (!engine.ownedEngineCpp)
        return context.fail(call, COMPUTE_SHADER.realmRefusal);
    const site = argumentAt(call, 1),
        value = context.compileValue(site),
        fields = retainedOptions(context, value, site);
    const source = fields.find((field) => field.name === "computeSource")?.value
        ?.staticString;
    const entryField = fields.find((field) => field.name === "entryPoint"),
        entry = entryField
            ? entryField.value?.staticString
            : COMPUTE_SHADER.defaultEntryPoint();
    if (source === undefined || entry === undefined)
        return context.fail(site, COMPUTE_SHADER.knownRefusal);
    const program = COMPUTE_SHADER.program(source, entry);
    COMPUTE_SHADER.record(context.sceneManifest, program);
    const target = context.allocateTemporaryCppName("compute_shader_options");
    context.emit(`bbl::ComputeShaderOptions ${target};`);
    for (const field of fields)
        emitPresentOption(context, field, (member) => {
            const stringMember = COMPUTE_SHADER.stringMembers.get(member.name);
            if (stringMember) {
                emitScalarOption(
                    context,
                    member,
                    "string",
                    `${target}.${stringMember}`,
                    site,
                );
                return;
            }
            if (member.name !== "bindings")
                return context.fail(
                    site,
                    COMPUTE_SHADER.unrepresented(member.name),
                );
            if (member.value?.kind === "tuple" && member.value.tupleElements) {
                for (const item of member.value.tupleElements) {
                    context.expectKind(item, "compute-binding-decl", site);
                    context.emit({
                        kind: "expression",
                        code: `${target}.bindings.push_back(${item.cpp});`,
                    });
                }
                return;
            }
            if (
                member.type?.kind !== "vector" ||
                member.type.element.kind !== "handle" ||
                member.type.element.handle !== "compute-binding-decl"
            )
                return context.fail(
                    site,
                    "Compute shader bindings require retained declarations.",
                );
            context.emit({
                kind: "expression",
                code: `${target}.bindings.assign(${member.cpp}.begin(), ${member.cpp}.end());`,
            });
        });
    const shader = context.allocateTemporaryCppName("compute_shader");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: shader,
        initializer: COMPUTE_SHADER.createCpp(engine.ownedEngineCpp, target),
    });
    context.emit({
        kind: "expression",
        code: `${shader}->artifact = ${COMPUTE_SHADER.artifactCpp(program)};`,
    });
    return {
        kind: "compute-shader",
        dataType: { kind: "handle", handle: "compute-shader" },
        engineCpp: engine.cpp,
        cpp: shader,
    };
}
