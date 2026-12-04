import type ts from "typescript";
import type { LoweringServices } from "../lowering-services.js";
import type { Value } from "../types.js";
import { absenceOf } from "../values/model.js";
import { sharedPinnedContext } from "../../lowering/context.js";
import {
    gpuSamplerDescriptorCpp,
    gpuSamplerDescriptorMembers,
} from "../../lowering/gpu-schema.js";
import { pinnedSamplerKey } from "../../lowering/sampler-pool.js";

type SamplerDescriptorContext = Pick<LoweringServices, "compileValue" | "fail">;

/**
 * The state of the pool's sampler for a descriptor's members
 * (`getOrCreateSampler`): each member the pool's key reads given or the
 * pool's default, so equal keys are one sampler as upstream.
 */
export function pooledSamplerStateCpp(
    given: ReadonlyMap<string, string | number>,
): string {
    const key = new Map<string, string | number>();
    for (const [name, fallback] of pinnedSamplerKey(sharedPinnedContext())
        .members) {
        const value = given.get(name) ?? fallback;
        if (value !== undefined) key.set(name, value);
    }
    return `bbl::texture_sampler_state(${gpuSamplerDescriptorCpp(key)})`;
}

/** The pool's sampler on the engine's device, of a state (`pooledSamplerStateCpp`). */
export function pooledSamplerCpp(engine: string, state: string): string {
    return `bbl::GpuSampler{bbl::gpu_device_identity(${engine}), ${state}}`;
}

/** A sampler descriptor's refusals, as both pipelines read it. */
export const SAMPLER_DESCRIPTOR_REFUSAL = {
    unknown: "A sampler descriptor must be known at generation.",
    member: (name: string) => `'${name}' is not a GPUSamplerDescriptor member.`,
    kind: (name: string, kind: string) =>
        `A sampler descriptor's '${name}' must be a ${kind} known at generation.`,
} as const;

/**
 * One present member of a `GPUSamplerDescriptor`, as generation knows it:
 * a member of the descriptor, of the kind it declares
 * (`SAMPLER_DESCRIPTOR_REFUSAL` otherwise).
 */
export function samplerDescriptorMember(
    name: string,
    known: unknown,
    fail: (message: string) => never,
): string | number {
    const member =
        gpuSamplerDescriptorMembers.get(name) ??
        fail(SAMPLER_DESCRIPTOR_REFUSAL.member(name));
    return (member.kind === "string" && typeof known === "string") ||
        (member.kind !== "string" && typeof known === "number")
        ? known
        : fail(SAMPLER_DESCRIPTOR_REFUSAL.kind(name, member.kind));
}

/** `device.createSampler(descriptor)`: a new sampler of its members (`samplerDescriptorMember`). */
export function deviceSamplerCpp(
    device: string,
    given: ReadonlyMap<string, string | number>,
): string {
    return `bbl::create_device_sampler(${device}, ${gpuSamplerDescriptorCpp(given)})`;
}

/**
 * `device.createSampler(descriptor?)` on the engine's device: a new sampler
 * object each call, its state the descriptor as WebGPU resolves it.
 */
export function compileDeviceSampler(
    context: SamplerDescriptorContext &
        Pick<LoweringServices, "expectArgumentCount" | "requireEngine">,
    call: ts.CallExpression,
    device: Value,
): Value {
    context.expectArgumentCount(call, 0, 1);
    return {
        kind: "gpu-sampler",
        cpp: deviceSamplerCpp(
            device.cpp,
            samplerDescriptor(context, call.arguments[0]),
        ),
        engineCpp: context.requireEngine(device, call),
        dataType: { kind: "handle", handle: "gpu-sampler" },
    };
}

/**
 * A `GPUSamplerDescriptor`'s present members, each known at generation;
 * the native sampler applies WebGPU's defaults and validation.
 */
function samplerDescriptor(
    context: SamplerDescriptorContext,
    descriptor: ts.Expression | undefined,
): Map<string, string | number> {
    const given = new Map<string, string | number>();
    if (!descriptor) return given;
    const value = context.compileValue(descriptor);
    if (value.kind !== "record" || !value.recordProperties)
        return context.fail(descriptor, SAMPLER_DESCRIPTOR_REFUSAL.unknown);
    for (const [name, field] of Object.entries(value.recordProperties)) {
        if (absenceOf(field) === "undefined") continue;
        const kind = gpuSamplerDescriptorMembers.get(name)?.kind;
        given.set(
            name,
            samplerDescriptorMember(
                name,
                kind === "string" ? field.staticString : field.staticNumber,
                (message) => context.fail(descriptor, message),
            ),
        );
    }
    return given;
}
