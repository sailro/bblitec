import { sharedPinnedContext } from "../../lowering/context.js";
import {
    gpuSamplerDescriptorCpp,
    gpuSamplerDescriptorMembers,
} from "../../lowering/gpu-schema.js";
import { pinnedSamplerKey } from "../../lowering/sampler-pool.js";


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


