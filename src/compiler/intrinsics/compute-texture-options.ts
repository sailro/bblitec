/**
 * `ComputeStorageTextureOptions`' fields by option name, which every
 * reader shares: each one's native member (`descriptor.` ones on the
 * texture descriptor) and form; the sampler's string modes and its
 * anisotropy; the options a call must pass.
 */
export const COMPUTE_TEXTURE_OPTIONS = {
    required: ["width", "viewDimension", "format"] as readonly string[],
    numbers: new Map([
        ["width", "width"],
        ["height", "height"],
        ["depthOrArrayLayers", "depth"],
    ]) as ReadonlyMap<string, string>,
    flags: new Map([
        ["mipMaps", "mip_maps"],
        ["sampled", "sampled"],
        ["invertY", "invert_y"],
    ]) as ReadonlyMap<string, string>,
    strings: new Map([
        ["format", "descriptor.format"],
        ["viewDimension", "descriptor.dimension"],
        ["label", "descriptor.label"],
    ]) as ReadonlyMap<string, string>,
    samplerModes: new Map([
        ["addressModeU", "address_u"],
        ["addressModeV", "address_v"],
        ["addressModeW", "address_w"],
        ["minFilter", "min_filter"],
        ["magFilter", "mag_filter"],
        ["mipmapFilter", "mip_filter"],
    ]) as ReadonlyMap<string, string>,
    samplerModeCpp: (options: string, mode: string, value: string) =>
        `${options}.descriptor.sampler.${mode} = ${value};`,
    anisotropyCpp: (options: string, value: string) =>
        `${options}.descriptor.sampler.anisotropy = bbl::pal::compute_sampler_anisotropy(${value});`,
    /** An access string appended (`access` takes a string or a list of them). */
    accessCpp: (options: string, access: string) =>
        `${options}.descriptor.accesses.push_back(${access});`,
    accessSuppliedCpp: (options: string) =>
        `${options}.access_supplied = true;`,
    requiredRefusal: (name: string) =>
        `Compute texture options require ${name}.`,
    optionRefusal: (name: string) =>
        `Unrepresented compute texture option: ${name}.`,
    samplerRefusal: (name: string) =>
        `Unrepresented compute sampler option: ${name}.`,
};
