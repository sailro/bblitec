/** `loadHdrEnvironment`'s options; its skybox's size and position as C++ where given. */
export interface HdrEnvironmentLoadOptions {
    readonly faceSize: number;
    readonly useCubemapSkybox: boolean;
    readonly skipGround: boolean;
    readonly skyboxSize?: string;
    readonly skyboxPosition?: string;
}

/** The option names `loadHdrEnvironment` takes. */
export const HDR_ENVIRONMENT_OPTION_NAMES: readonly string[] = [
    "faceSize",
    "useCubemapSkybox",
    "skipSkybox",
    "skipGround",
    "skyboxSize",
    "skyboxPosition",
];

/** `loadHdrEnvironment` without options: the pin's defaults. */
export const NO_HDR_ENVIRONMENT_OPTIONS: HdrEnvironmentLoadOptions = {
    faceSize: 256,
    useCubemapSkybox: false,
    skipGround: false,
};

/** The options `loadEnvironment` takes. */
export const ENVIRONMENT_OPTION_NAMES: readonly string[] = [
    "groundTextureUrl",
    "skyboxUrl",
    "skyboxSize",
    "brdfUrl",
    "skipSkybox",
    "skipGround",
];

/** The options `loadDdsEnvironment` takes. */
export const DDS_ENVIRONMENT_OPTION_NAMES: readonly string[] = [
    "brdfUrl",
    "skipSkybox",
    "skipGround",
];

/**
 * `addDdsEnvironmentBackground`'s own options.
 *
 * Every member but `enableNoise` is required upstream, so there is no
 * "omitted" arm to fold: the two URLs and the size are read straight
 * through, and the size keeps the caller's value rather than the `.env`
 * loader's zero-means-default spelling, because `computeSceneSize` is
 * handed it as `userSkyboxSize` with no default of its own on this path.
 */
export const DDS_ENVIRONMENT_BACKGROUND_OPTIONS = {
    names: ["groundTextureUrl", "skyboxUrl", "skyboxSize", "enableNoise"],
    refusal:
        "DDS environment background options support groundTextureUrl, skyboxUrl, skyboxSize, and enableNoise.",
    required: (name: string): string =>
        `addDdsEnvironmentBackground requires ${name}.`,
    /** The pin's own default, which every `loadEnvironment` background carries too. */
    enableNoise: true,
} as const;
