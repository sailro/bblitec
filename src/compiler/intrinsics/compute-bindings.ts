import { stringLiteral } from "../../cpp-literals.js";

/**
 * A compute binding set (`createComputeBindingSet(shader, resources)`),
 * which the entry compiler and the IR share: each resource by the engine
 * object it is -- a buffer as its whole range, a texture, sampler or
 * storage texture as itself -- or a buffer range record of its buffer,
 * offset and size; its spellings and refusals.
 */
export const COMPUTE_BINDING_SET = {
    feature: "compute:bindings" as const,
    bufferKinds: ["uniform-buffer", "storage-buffer"] as readonly string[],
    resourceKinds: [
        "compute-texture-resource",
        "compute-sampler",
        "compute-storage-texture",
    ] as readonly string[],
    rangeFields: ["offset", "size"] as readonly string[],
    bufferReferenceCpp: (buffer: string) =>
        `bbl::compute_buffer_reference(${buffer})`,
    wholeBufferCpp: (buffer: string) =>
        `bbl::ComputeBufferRange{bbl::compute_buffer_reference(${buffer}), {}, {}}`,
    /** A resource's slot, emptied before it is assigned: own-property presence is independent of an undefined value. */
    slotCpp: (resources: string, name: string) =>
        `${resources}[${stringLiteral(name)}]`,
    emptyCpp: "std::monostate{}",
    createCpp: (shader: string, resources: string) =>
        `bbl::create_compute_binding_set(${shader}, ${resources})`,
    disposeCpp: (bindings: string) =>
        `bbl::dispose_compute_binding_set(${bindings})`,
    nestedRefusal: "Nested compute buffer wrappers are not supported.",
    rangeFieldRefusal: (name: string) =>
        `Unrepresented compute buffer range field ${name}.`,
    resourceRefusal: (name: string) =>
        `Unrepresented compute binding resource ${name}.`,
    presenceRefusal:
        "Compute binding resource records require known own-property presence.",
};
