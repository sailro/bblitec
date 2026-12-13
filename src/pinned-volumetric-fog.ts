/**
 * Composes volumetric fog WGSL compute/render shaders and PBR surface task
 * extensions by executing Babylon Lite's own pinned volumetric-fog modules
 * against a strict recording WebGPU device.
 *
 * Zero shader composition logic is reimplemented here: every pass
 * (`fog-inject`, `fog-temporal`, `fog-integrate`, `fog-composite`,
 * `fog-self-shadow`) and every PBR surface extension (`volumetric-fog-self-shadow`)
 * comes verbatim from the pinned `@babylonjs/lite` package.
 */
import type { VolumetricFogProgramManifest } from "./compiler/types.js";
import { importPinnedModule } from "./pinned-shader-composer.js";

export interface ComposedVolumetricFogProgram {
    readonly id: number;
    readonly key: string;
    readonly injectWgsl: string;
    readonly temporalWgsl: string | null;
    readonly integrateWgsl: string;
    readonly compositeWgsl: string;
    readonly selfShadowWgsl: string | null;
    readonly dustCullWgsl: string | null;
    readonly dustDrawWgsl: string | null;
}

interface RecordedShaders {
    readonly byLabel: Map<string, string>;
}

function createFogRecordingDevice(): {
    readonly device: Record<string, unknown>;
    readonly recorded: RecordedShaders;
    readonly makeTexture: (label: string) => Record<string, unknown>;
    readonly makeBuffer: (label: string) => Record<string, unknown>;
} {
    const byLabel = new Map<string, string>();
    const makeView = (label: string) => ({ __kind: "texture-view", label });
    const makeTexture = (
        label: string,
        desc?: {
            size?: {
                width?: number;
                height?: number;
                depthOrArrayLayers?: number;
            };
            format?: string;
            mipLevelCount?: number;
        },
    ) => ({
        __kind: "texture",
        label,
        dimension: "2d",
        width: desc?.size?.width ?? 512,
        height: desc?.size?.height ?? 512,
        depthOrArrayLayers: desc?.size?.depthOrArrayLayers ?? 1,
        format: desc?.format ?? "rgba8unorm",
        mipLevelCount: desc?.mipLevelCount ?? 1,
        createView: () => makeView(label),
        destroy: () => {},
    });
    const makeBuffer = (label: string, size = 64) => ({
        __kind: "buffer",
        label,
        getMappedRange: () => new ArrayBuffer(size),
        unmap: () => {},
        destroy: () => {},
    });
    const device: Record<string, unknown> = {
        limits: {
            maxUniformBufferBindingSize: 65536,
            maxUniformBuffersPerShaderStage: 12,
            maxSampledTexturesPerShaderStage: 16,
            maxSamplersPerShaderStage: 16,
            maxBindingsPerBindGroup: 1000,
            maxBufferSize: 268435456,
            maxComputeWorkgroupsPerDimension: 65535,
            maxStorageBufferBindingSize: 134217728,
        },
        queue: {
            writeBuffer: () => {},
            writeTexture: () => {},
            submit: () => {},
        },
        pushErrorScope: () => {},
        popErrorScope: async () => null,
        createBuffer: (desc: { label?: string; size?: number }) =>
            makeBuffer(desc.label ?? "buffer", desc.size ?? 64),
        createTexture: (desc: {
            label?: string;
            size?: {
                width?: number;
                height?: number;
                depthOrArrayLayers?: number;
            };
            format?: string;
            mipLevelCount?: number;
        }) => makeTexture(desc.label ?? "texture", desc),
        createSampler: (desc: { label?: string }) => ({
            __kind: "sampler",
            label: desc?.label ?? "sampler",
        }),
        createBindGroupLayout: (desc: { entries?: unknown[] }) => ({
            __kind: "bgl",
            entries: desc.entries ?? [],
        }),
        createPipelineLayout: (desc: { bindGroupLayouts?: unknown[] }) => ({
            __kind: "pipeline-layout",
            bindGroupLayouts: desc.bindGroupLayouts ?? [],
        }),
        createBindGroup: (desc: { entries?: unknown[] }) => ({
            __kind: "bind-group",
            entries: desc.entries ?? [],
        }),
        createShaderModule: (desc: { label?: string; code: string }) => {
            if (desc.label) byLabel.set(desc.label, desc.code);
            return {
                __kind: "shader-module",
                label: desc.label ?? "",
                code: desc.code,
                getCompilationInfo: async () => ({ messages: [] }),
            };
        },
        createComputePipeline: (desc: unknown) => ({
            __kind: "compute-pipeline",
            desc,
            getBindGroupLayout: () => ({ __kind: "bgl" }),
        }),
        createComputePipelineAsync: async (desc: unknown) => ({
            __kind: "compute-pipeline",
            desc,
            getBindGroupLayout: () => ({ __kind: "bgl" }),
        }),
        createRenderPipeline: (desc: unknown) => ({
            __kind: "render-pipeline",
            desc,
            getBindGroupLayout: () => ({ __kind: "bgl" }),
        }),
    };
    return { device, recorded: { byLabel }, makeTexture, makeBuffer };
}

function makeStubEncoder(): Record<string, unknown> {
    return {
        beginComputePass: () => ({
            setPipeline: () => {},
            setBindGroup: () => {},
            dispatchWorkgroups: () => {},
            end: () => {},
        }),
        beginRenderPass: () => ({
            setPipeline: () => {},
            setBindGroup: () => {},
            draw: () => {},
            end: () => {},
        }),
        copyBufferToBuffer: () => {},
    };
}

function identityMatrix16(): Float64Array {
    const m = new Float64Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
}

interface FogRecordingScaffold {
    readonly device: Record<string, unknown>;
    readonly recorded: RecordedShaders;
    readonly makeTexture: (label: string) => Record<string, unknown>;
    readonly makeBuffer: (label: string) => Record<string, unknown>;
    readonly engine: Record<string, unknown>;
    readonly sun: Record<string, unknown>;
    readonly scene: Record<string, unknown>;
    readonly sceneTask: Record<string, unknown>;
    readonly tasks: unknown[];
}

function createFogRecordingScaffold(
    samples: number,
    camera: Record<string, unknown>,
    texturePrefix: string,
): FogRecordingScaffold {
    const { device, recorded, makeTexture, makeBuffer } =
        createFogRecordingDevice();
    const engine: Record<string, unknown> = {
        _device: device,
        useFloatingOrigin: false,
    };
    const colorTex = makeTexture(`${texturePrefix}-color`);
    const depthTex = makeTexture(`${texturePrefix}-depth`);
    const sun: Record<string, unknown> = {
        lightType: "directional",
        direction: { x: 0, y: -1, z: -0.5 },
        diffuse: [1, 1, 1],
        intensity: 1,
        worldMatrix: identityMatrix16(),
        _writeLightUbo: () => {},
    };
    const tasks: unknown[] = [];
    const scene: Record<string, unknown> = {
        _kind: "scene",
        _built: false,
        fog: null,
        meshes: [],
        _renderables: [],
        _beforeRender: [] as (() => void)[],
        _disposables: [] as unknown[],
        lights: [sun],
        imageProcessing: { toneMappingEnabled: false },
        surface: {
            engine,
            scRT: { _descriptor: { format: "bgra8unorm", samples: 1 } },
            canvas: { width: 1280, height: 720 },
            _renderingContexts: [] as unknown[],
        },
        camera,
        _frameGraph: { _tasks: tasks },
    };
    (
        scene.surface as { _renderingContexts: unknown[] }
    )._renderingContexts.push(scene);
    const rt = {
        _width: 1280,
        _height: 720,
        _colorTexture: colorTex,
        _colorView: (colorTex.createView as () => unknown)(),
        _depthTexture: depthTex,
        _depthView: (depthTex.createView as () => unknown)(),
        _descriptor: {
            format: "rgba16float",
            samples,
            size: { width: 1280, height: 720 },
        },
    };
    const sceneTask: Record<string, unknown> = {
        name: "scene",
        scene,
        engine,
        _linearSceneColor: true,
        _ob: [] as unknown[],
        _renderables: [],
        _transparentBindings: [],
        _config: { rt },
        _targetSignature: { _sampleCount: samples },
        record() {},
        dispose() {},
        execute() {
            return 0;
        },
    };
    tasks.push(sceneTask);
    return {
        device,
        recorded,
        makeTexture,
        makeBuffer,
        engine,
        sun,
        scene,
        sceneTask,
        tasks,
    };
}

export async function composeVolumetricFogProgram(
    spec: VolumetricFogProgramManifest,
): Promise<ComposedVolumetricFogProgram> {
    const [
        volFogMod,
        colorFieldMod,
        emissionMod,
        envAmbientMod,
        farFieldMod,
        selfShadowMod,
        shadowInputsMod,
        cameraMod,
        fogVolumeMod,
        fogVolumesMod,
        fogLightsMod,
        fogClusteredMod,
        shadowControlsMod,
        lightCookieMod,
        fogDustMod,
    ] = await Promise.all([
        importPinnedModule<{
            enableVolumetricFog: (
                scene: Record<string, unknown>,
                engine: Record<string, unknown>,
                options: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("volumetric-fog/volumetric-fog.js"),
        importPinnedModule<{
            enableVolumetricFogColorField: (
                fog: Record<string, unknown>,
                field: Record<string, unknown>,
            ) => void;
        }>("volumetric-fog/volumetric-fog-color-field.js"),
        importPinnedModule<{
            enableVolumetricFogEmissionField: (
                fog: Record<string, unknown>,
                field: Record<string, unknown>,
            ) => void;
        }>("volumetric-fog/volumetric-fog-emission.js"),
        importPinnedModule<{
            enableVolumetricFogEnvironmentAmbient: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => unknown;
        }>("volumetric-fog/volumetric-fog-environment.js"),
        importPinnedModule<{
            enableVolumetricFogFarField: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => unknown;
        }>("volumetric-fog/volumetric-fog-far-field.js"),
        importPinnedModule<{
            enableVolumetricFogSelfShadowing: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => unknown;
        }>("volumetric-fog/volumetric-fog-self-shadow.js"),
        importPinnedModule<{
            setShadowTaskCasterMeshes: (
                generator: Record<string, unknown>,
                meshes: unknown[],
            ) => void;
        }>("frame-graph/shadow-inputs.js"),
        importPinnedModule<{
            createArcRotateCamera: (
                alpha: number,
                beta: number,
                radius: number,
                target: { x: number; y: number; z: number },
            ) => Record<string, unknown>;
        }>("camera/arc-rotate.js"),
        importPinnedModule<{
            createFogVolume: (
                options: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("volumetric-fog/fog-volume.js"),
        importPinnedModule<{
            enableVolumetricFogVolumes: (
                fog: Record<string, unknown>,
                volumes: unknown[],
            ) => void;
        }>("volumetric-fog/volumetric-fog-volumes.js"),
        importPinnedModule<{
            enableVolumetricFogLights: (
                fog: Record<string, unknown>,
                lights: unknown[],
            ) => void;
        }>("volumetric-fog/volumetric-fog-lights.js"),
        importPinnedModule<{
            enableVolumetricFogClusteredLights: (
                fog: Record<string, unknown>,
                container: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => void;
        }>("volumetric-fog/volumetric-fog-clustered.js"),
        importPinnedModule<{
            enableVolumetricFogShadowControls: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("volumetric-fog/volumetric-fog-shadow-controls.js"),
        importPinnedModule<{
            enableLightCookie: (
                scene: Record<string, unknown>,
                light: Record<string, unknown>,
                options: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("light/light-cookie.js"),
        importPinnedModule<{
            createVolumetricFogDustTask: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("volumetric-fog/volumetric-fog-dust.js"),
    ]);

    const camera = cameraMod.createArcRotateCamera(-Math.PI / 2, 1.5, 10, {
        x: 0,
        y: 0,
        z: 0,
    });
    camera.nearPlane = 0.1;
    camera.farPlane = 1000;
    const {
        device,
        recorded,
        makeTexture,
        makeBuffer,
        engine,
        sun,
        scene,
        sceneTask,
        tasks,
    } = createFogRecordingScaffold(spec.samples, camera, "scene");

    if (spec.sunShadowType !== "none") {
        const generator: Record<string, unknown> = {
            _light: sun,
            _shadowType: spec.sunShadowType,
            _version: 0,
            _depthTexture: makeTexture("shadow-depth"),
            _depthSampler: { __kind: "sampler", label: "shadow-sampler" },
            _shadowUBO: makeBuffer("shadow-ubo"),
        };
        shadowInputsMod.setShadowTaskCasterMeshes(generator, []);
        sun.shadowGenerator = generator;
        tasks.push({ name: "shadow" });
    }

    const hasVolumes = spec.volumes !== undefined && spec.volumes !== null;
    const fogOptions: Record<string, unknown> = {
        density: hasVolumes ? 0 : 0.02,
        maxDensity: hasVolumes ? Math.max(10, spec.volumes.count * 2) : 1.0,
        height: 0,
        heightFalloff: 0.05,
        albedo: [1, 1, 1],
        ambientRadiance: [0.05, 0.05, 0.05],
        sun: spec.selectedLights ? null : sun,
        sunRadianceScale: 1,
        anisotropy: 0.5,
        maxDistance: 60,
        tileSize: 8,
        depthSlices: 128,
        depthMapping: spec.depthMapping,
        rayDistanceSampling: spec.rayDistanceSampling,
        temporalReprojection: spec.temporalReprojection,
        temporalHistoryWeight: 0.85,
        shadowsEnabled:
            spec.sunShadowType !== "none" ||
            (spec.selectedLights?.some((l) => l.shadowType !== "none") ??
                false),
    };
    if (spec.densityShader !== null && !hasVolumes) {
        fogOptions.densitySource = {
            shader: spec.densityShader,
            uniformFloatCount: spec.densityUniformFloatCount,
            ...(spec.densityUniformFloatCount > 0
                ? {
                      writeUniforms: (data: Float32Array) => {
                          data.fill(0);
                      },
                  }
                : {}),
        };
    }

    if (spec.lightCookies) {
        const cookieTex = makeTexture("light-cookie-src");
        lightCookieMod.enableLightCookie(scene, sun, {
            texture: {
                texture: cookieTex,
                view: (cookieTex.createView as () => unknown)(),
                width: 512,
                height: 512,
                invertY: false,
            },
            position: [0, 0, 0],
            right: [1, 0, 0],
            up: [0, 1, 0],
        });
    }

    const fog = volFogMod.enableVolumetricFog(scene, engine, fogOptions);

    if (spec.shadowControls) {
        shadowControlsMod.enableVolumetricFogShadowControls(fog, {});
    }

    if (spec.selectedLights && spec.selectedLights.length > 0) {
        const selectedEntries = spec.selectedLights.map((entry, idx) => {
            const lightObj: Record<string, unknown> = {
                lightType: entry.kind,
                direction: { x: 0, y: -1, z: -0.5 },
                diffuse: [1, 1, 1],
                diffuseColor: [1, 1, 1],
                groundColor: [0.2, 0.2, 0.2],
                intensity: 1,
                range: 20,
                angle: 0.8,
                exponent: 2,
                worldMatrix: identityMatrix16(),
            };
            if (entry.shadowType !== "none") {
                const generator: Record<string, unknown> = {
                    _light: lightObj,
                    _shadowType: entry.shadowType,
                    _version: 0,
                    _depthTexture: makeTexture(`shadow-depth-${idx}`),
                    _depthSampler: {
                        __kind: "sampler",
                        label: `shadow-sampler-${idx}`,
                    },
                    _shadowUBO: makeBuffer(`shadow-ubo-${idx}`),
                };
                shadowInputsMod.setShadowTaskCasterMeshes(generator, []);
                lightObj.shadowGenerator = generator;
                if (
                    !(
                        scene._frameGraph as { _tasks: { name?: string }[] }
                    )._tasks.some((t) => t.name === "shadow")
                ) {
                    tasks.push({ name: "shadow" });
                }
            }
            (scene.lights as unknown[]).push(lightObj);
            return {
                light: lightObj,
                falloff: entry.falloff,
                shadows: entry.shadowType !== "none",
                radianceScale: 1,
            };
        });
        fogLightsMod.enableVolumetricFogLights(fog, selectedEntries);
    }

    if (spec.clusteredLights) {
        const clusterContainer: Record<string, unknown> = {
            pointLights: [],
            spotLights: [],
            horizontalTiles: 16,
            verticalTiles: 9,
            zSlices: 24,
            _version: 0,
        };
        const clusterShared: Record<string, unknown> = {
            _device: device,
            _hasSpots: spec.clusteredLights.hasSpots,
            paramsBuffer: makeBuffer("cluster-params"),
            lightsView: (
                makeTexture("cluster-lights").createView as () => unknown
            )(),
            cellsView: (
                makeTexture("cluster-cells").createView as () => unknown
            )(),
            indicesView: (
                makeTexture("cluster-indices").createView as () => unknown
            )(),
            refresh: () => {},
        };
        scene._clusteredLightContainer = clusterContainer;
        scene._clusteredLightGpuState = clusterShared;
        fogClusteredMod.enableVolumetricFogClusteredLights(
            fog,
            clusterContainer,
            { falloff: spec.clusteredLights.falloff },
        );
    }

    if (hasVolumes) {
        const vSpec = spec.volumes;
        const maskTextures = Array.from({ length: vSpec.maskCount }, (_, i) => {
            const tex = makeTexture(`fog-volume-mask-${i}`);
            tex.dimension = "3d";
            return {
                texture: tex,
                view: (tex.createView as () => unknown)(),
                width: 4,
                height: 4,
                depth: 4,
            };
        });
        const volumes: Record<string, unknown>[] = [];
        for (let i = 0; i < vSpec.count; i++) {
            const src = vSpec.sources[i];
            const maskTex = i < maskTextures.length ? maskTextures[i] : null;
            const vol = fogVolumeMod.createFogVolume({
                name: `v${i}`,
                shape: "box",
                size: [4, 4, 4],
                density: 0.1,
                maxDensity: 0.5,
                ...(maskTex ? { densityMask: { texture: maskTex } } : {}),
                ...(src
                    ? {
                          densitySource: {
                              shader: src.shader,
                              functionName: src.functionName,
                              ...(src.includes
                                  ? { includes: [...src.includes] }
                                  : {}),
                              uniformFloatCount: src.uniformFloatCount,
                              ...(src.uniformFloatCount > 0
                                  ? {
                                        writeUniforms: (d: Float32Array) => {
                                            d.fill(0);
                                        },
                                    }
                                  : {}),
                          },
                      }
                    : {}),
            });
            volumes.push(vol);
        }
        fogVolumesMod.enableVolumetricFogVolumes(fog, volumes);
    }

    if (spec.selfShadow) {
        selfShadowMod.enableVolumetricFogSelfShadowing(fog, {
            resolution: 64,
            extent: 40,
            surfaces: false,
        });
    }
    if (spec.farField) {
        farFieldMod.enableVolumetricFogFarField(fog, { maxOpacity: 0.85 });
    }
    for (const term of spec.mediumTerms) {
        if (term.key === "fog-environment-ambient") {
            envAmbientMod.enableVolumetricFogEnvironmentAmbient(fog, {
                intensity: 1,
            });
        } else if (term.key === "fog-color-field") {
            colorFieldMod.enableVolumetricFogColorField(fog, {
                shader: term.shader,
                uniformFloatCount: term.uniformFloatCount,
                ...(term.uniformFloatCount > 0
                    ? {
                          writeUniforms: (data: Float32Array) => {
                              data.fill(0);
                          },
                      }
                    : {}),
            });
        } else if (term.key === "fog-emission-field") {
            emissionMod.enableVolumetricFogEmissionField(fog, {
                shader: term.shader,
                uniformFloatCount: term.uniformFloatCount,
                ...(term.uniformFloatCount > 0
                    ? {
                          writeUniforms: (data: Float32Array) => {
                              data.fill(0);
                          },
                      }
                    : {}),
            });
        } else {
            throw new Error(
                `Unsupported volumetric fog medium term '${term.key}'.`,
            );
        }
    }

    // Run pinned _preload and record so Babylon Lite composes inject, temporal,
    // integrate, and composite shaders verbatim.
    await (sceneTask._preload as () => Promise<void>)();
    (sceneTask.record as () => void)();

    // Trigger self-shadow march shader creation if installed.
    if (spec.selfShadow) {
        const transport = fog._lightTransport as {
            _beforeInjection: (
                encoder: unknown,
                params: unknown,
                densityParams: unknown,
                camera: unknown,
            ) => void;
        };
        const gpuState = fog._gpu as {
            paramsBuffer: unknown;
            densityParamsBuffer: unknown;
        };
        transport._beforeInjection(
            makeStubEncoder(),
            gpuState.paramsBuffer,
            gpuState.densityParamsBuffer,
            scene.camera,
        );
    }

    const injectWgsl = recorded.byLabel.get("fog-inject");
    const integrateWgsl =
        recorded.byLabel.get("fog-shadow-ray-integrate") ??
        recorded.byLabel.get("fog-medium-integrate") ??
        recorded.byLabel.get("fog-integrate");
    const compositeWgsl = recorded.byLabel.get("fog-composite");
    const temporalWgsl = recorded.byLabel.get("fog-temporal") ?? null;
    const selfShadowWgsl = recorded.byLabel.get("fog-self-shadow") ?? null;

    if (!injectWgsl || !integrateWgsl || !compositeWgsl) {
        throw new Error(
            `Pinned volumetric fog recording for '${spec.key}' missed required shaders (got: ${[...recorded.byLabel.keys()].join(", ")}).`,
        );
    }
    if (spec.temporalReprojection && !temporalWgsl) {
        throw new Error(
            `Pinned volumetric fog recording for '${spec.key}' missed fog-temporal shader.`,
        );
    }
    if (spec.selfShadow && !selfShadowWgsl) {
        throw new Error(
            `Pinned volumetric fog recording for '${spec.key}' missed fog-self-shadow shader.`,
        );
    }

    let dustCullWgsl: string | null = null;
    let dustDrawWgsl: string | null = null;
    if (spec.dust) {
        const dustTask = fogDustMod.createVolumetricFogDustTask(fog, {
            name: "volumetric-fog-dust",
        });
        tasks.push(dustTask);
        (dustTask.record as () => void)();
        dustCullWgsl = recorded.byLabel.get("volumetric-fog-dust-cull") ?? null;
        dustDrawWgsl = recorded.byLabel.get("volumetric-fog-dust-draw") ?? null;
        if (!dustCullWgsl || !dustDrawWgsl) {
            throw new Error(
                `Pinned volumetric fog dust recording for '${spec.key}' missed required shaders.`,
            );
        }
    }

    return {
        id: spec.id,
        key: spec.key,
        injectWgsl,
        temporalWgsl,
        integrateWgsl,
        compositeWgsl,
        selfShadowWgsl,
        dustCullWgsl,
        dustDrawWgsl,
    };
}

let cachedLightCookieBlitWgsl: string | undefined;

/**
 * Extracts the pinned light-cookie blit WGSL directly from
 * `src/light/light-cookie.ts` by running `enableLightCookie` and its first
 * frame update on a recording device.
 */
export async function composeLightCookieBlitShader(): Promise<string> {
    if (cachedLightCookieBlitWgsl !== undefined)
        return cachedLightCookieBlitWgsl;
    const lightCookieMod = await importPinnedModule<{
        enableLightCookie: (
            scene: Record<string, unknown>,
            light: Record<string, unknown>,
            options: Record<string, unknown>,
        ) => Record<string, unknown>;
    }>("light/light-cookie.js");
    const { engine, recorded, makeTexture, sun, scene } =
        createFogRecordingScaffold(
            1,
            {
                nearPlane: 0.1,
                farPlane: 1000,
                fov: 0.8,
                worldMatrix: identityMatrix16(),
                ortho: null,
                viewport: null,
            },
            "cookie",
        );
    const cookieTex = makeTexture("light-cookie-src");
    lightCookieMod.enableLightCookie(scene, sun, {
        texture: {
            texture: cookieTex,
            view: (cookieTex.createView as () => unknown)(),
            width: 512,
            height: 512,
            invertY: false,
        },
        position: [0, 0, 0],
        right: [1, 0, 0],
        up: [0, 1, 0],
    });
    engine._currentEncoder = makeStubEncoder();
    for (const cb of scene._beforeRender as (() => void)[]) cb();
    const blitWgsl = recorded.byLabel.get("light-cookie-blit");
    if (!blitWgsl) {
        throw new Error(
            "Pinned light-cookie recording missed light-cookie-blit shader.",
        );
    }
    cachedLightCookieBlitWgsl = blitWgsl;
    return blitWgsl;
}

export interface VolumetricFogPbrTaskExtensions {
    readonly opaque?: unknown;
    readonly alpha?: unknown;
}

const cachedPbrTaskExtensions = new Map<
    string,
    VolumetricFogPbrTaskExtensions
>();

/**
 * Extracts the exact PBR task extensions installed by
 * `enableVolumetricFogSelfShadowing(fog, { surfaces: true })` and/or
 * `enableVolumetricFogTransparency(fog)` directly from Babylon Lite's pinned
 * modules, and ensures `_installPbrTaskComposition` is registered so
 * `composePbr` splices them identically to upstream.
 */
export async function pinnedVolumetricFogPbrTaskExtensions(options: {
    readonly selfShadowSurfaces: boolean;
    readonly lightCookies?: boolean;
    readonly transparency?: {
        readonly depthMapping: VolumetricFogProgramManifest["depthMapping"];
        readonly rayDistanceSampling: boolean;
        readonly temporalReprojection: boolean;
        readonly farField: boolean;
    };
}): Promise<VolumetricFogPbrTaskExtensions> {
    const key = JSON.stringify(options);
    const cached = cachedPbrTaskExtensions.get(key);
    if (cached !== undefined) return cached;

    const [
        volFogMod,
        selfShadowMod,
        transparentMod,
        farFieldMod,
        lightCookieMod,
        pbrRenderable,
    ] = await Promise.all([
        importPinnedModule<{
            enableVolumetricFog: (
                scene: Record<string, unknown>,
                engine: Record<string, unknown>,
                options: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("volumetric-fog/volumetric-fog.js"),
        importPinnedModule<{
            enableVolumetricFogSelfShadowing: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => unknown;
        }>("volumetric-fog/volumetric-fog-self-shadow.js"),
        importPinnedModule<{
            enableVolumetricFogTransparency: (
                fog: Record<string, unknown>,
            ) => void;
        }>("volumetric-fog/volumetric-fog-transparent.js"),
        importPinnedModule<{
            enableVolumetricFogFarField: (
                fog: Record<string, unknown>,
                options?: Record<string, unknown>,
            ) => unknown;
        }>("volumetric-fog/volumetric-fog-far-field.js"),
        importPinnedModule<{
            enableLightCookie: (
                scene: Record<string, unknown>,
                light: Record<string, unknown>,
                options: Record<string, unknown>,
            ) => Record<string, unknown>;
        }>("light/light-cookie.js"),
        importPinnedModule<{
            _resolvePbrTaskExtension?: (
                s: unknown,
                f: number,
                f2: number,
            ) => unknown;
        }>("material/pbr/pbr-renderable.js"),
    ]);

    const { engine, makeTexture, sun, scene } = createFogRecordingScaffold(
        1,
        {
            nearPlane: 0.1,
            farPlane: 1000,
            fov: 0.8,
            worldMatrix: identityMatrix16(),
            ortho: null,
            viewport: null,
        },
        "ss",
    );

    if (options.lightCookies) {
        const cookieTex = makeTexture("light-cookie-src");
        lightCookieMod.enableLightCookie(scene, sun, {
            texture: {
                texture: cookieTex,
                view: (cookieTex.createView as () => unknown)(),
                width: 512,
                height: 512,
                invertY: false,
            },
            position: [0, 0, 0],
            right: [1, 0, 0],
            up: [0, 1, 0],
        });
    }

    if (options.selfShadowSurfaces || options.transparency) {
        const fog = volFogMod.enableVolumetricFog(scene, engine, {
            density: 0.02,
            sun,
            ...(options.transparency
                ? {
                      depthMapping: options.transparency.depthMapping,
                      rayDistanceSampling:
                          options.transparency.rayDistanceSampling,
                      temporalReprojection:
                          options.transparency.temporalReprojection,
                  }
                : {}),
        });

        if (options.transparency?.farField) {
            farFieldMod.enableVolumetricFogFarField(fog, { maxOpacity: 0.85 });
        }
        if (options.transparency) {
            transparentMod.enableVolumetricFogTransparency(fog);
        }
        if (options.selfShadowSurfaces) {
            selfShadowMod.enableVolumetricFogSelfShadowing(fog, {
                resolution: 64,
                extent: 40,
                surfaces: true,
            });
        }
    }

    const opaque = pbrRenderable._resolvePbrTaskExtension?.(scene, 0, 0);
    const alpha = pbrRenderable._resolvePbrTaskExtension?.(scene, 64, 0);
    if ((options.selfShadowSurfaces || options.lightCookies) && !opaque) {
        throw new Error(
            "Failed to resolve pinned PBR task extension for opaque surfaces.",
        );
    }
    if ((options.transparency || options.lightCookies) && !alpha) {
        throw new Error(
            "Failed to resolve pinned PBR task extension for alpha surfaces.",
        );
    }
    const result: VolumetricFogPbrTaskExtensions = {
        ...(opaque !== undefined ? { opaque } : {}),
        ...(alpha !== undefined ? { alpha } : {}),
    };
    cachedPbrTaskExtensions.set(key, result);
    return result;
}
