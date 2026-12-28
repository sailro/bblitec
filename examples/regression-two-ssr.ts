// Two scenes, each with its own camera, light and frame graph, presented in
// the two halves of one surface: a geometry pass, a depth pyramid, a tent
// mip chain, reflections and their PBR composite each. The scenes differ in
// view, colour and composite strength, and the right one presents through a
// second mip chain of another format, so state shared by both graphs shows in
// the wrong half.
import {
    addTask,
    addToScene,
    createArcRotateCamera,
    createBox,
    createCustomPostProcessTask,
    createDepthPyramid,
    createDepthPyramidTask,
    createEngine,
    createEnvironmentSpecularTextureDescription,
    createGenerateMipMapsTask,
    createGeometryRendererTask,
    createGround,
    createHemisphericLight,
    createMipMappedRenderTarget,
    createPbrMaterial,
    createRenderTarget,
    createSceneContext,
    createScreenSpaceReflectionCompositeTask,
    createScreenSpaceReflectionTask,
    GeometryTextureType,
    registerScene,
    startEngine,
    tentMipmapFilter,
    wgsl,
    type ArcRotateCamera,
    type EngineContext,
    type SceneContext,
} from "@babylonjs/lite";

const COPY_WGSL = wgsl`fn applyPostProcess(color:vec4f,uv:vec2f)->vec4f{return color;}`;
const COARSE_WGSL = wgsl`fn applyPostProcess(color:vec4f,uv:vec2f)->vec4f{return textureSampleLevel(sourceTextureSampler,sourceSampler,uv,1);}`;
const DISPLAY_WGSL = wgsl`fn applyPostProcess(color:vec4f,uv:vec2f)->vec4f{return vec4f(pow(clamp(color.rgb,vec3f(0),vec3f(1)),vec3f(1/2.2)),1);}`;

/** A scene without its default render task: a metallic floor and a box, under its own camera and light. */
function createHalfScene(engine: EngineContext, camera: ArcRotateCamera, boxColor: [number, number, number]): SceneContext {
    const scene = createSceneContext(engine, { defaultRenderTask: false });
    scene.clearColor = { r: 0.02, g: 0.03, b: 0.06, a: 1 };
    camera.nearPlane = 0.1;
    camera.farPlane = 50;
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0.3, 1, 0.2], 1.5));
    const floor = createGround(engine, { width: 8, height: 8 });
    floor.material = createPbrMaterial({ baseColorFactor: [0.6, 0.6, 0.65, 1], metallicFactor: 0.9, roughnessFactor: 0.2 });
    addToScene(scene, floor);
    const box = createBox(engine, 1.4);
    box.position.set(0, 0.9, 0);
    box.rotation.y = 0.5;
    box.material = createPbrMaterial({ baseColorFactor: [boxColor[0], boxColor[1], boxColor[2], 1], metallicFactor: 0, roughnessFactor: 0.6 });
    addToScene(scene, box);
    return scene;
}

function createLeftHalf(engine: EngineContext): SceneContext {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.2, 6, { x: 0, y: 0.4, z: 0 });
    const scene = createHalfScene(engine, camera, [0.9, 0.25, 0.1]);
    const color = createRenderTarget({ lbl: "left-color", format: "rgba16float", samples: 1, size: engine });
    const geometry = createGeometryRendererTask(
        {
            name: "left-geometry",
            samples: 1,
            textureDescriptions: [{ type: GeometryTextureType.VIEW_NORMAL }, { type: GeometryTextureType.REFLECTIVITY }, createEnvironmentSpecularTextureDescription()],
            targetTexture: color,
            targetTextureClearColor: scene.clearColor,
        },
        engine,
        scene,
    );
    const depthPyramid = createDepthPyramid(engine, { width: 1, height: 1, reduce: "nearestFarthest" });
    const hiz = createDepthPyramidTask(engine, scene, { name: "left-hiz", pyramid: depthPyramid, source: () => geometry.geometryDepthTexture });
    const radiance = createMipMappedRenderTarget({ lbl: "left-radiance", format: "rgba16float", samples: 1, size: engine });
    const copy = createCustomPostProcessTask({ name: "left-copy", sourceTexture: color, targetTexture: radiance, sourceSamplingMode: "nearest", fragmentWGSL: COPY_WGSL }, engine, scene);
    const mips = createGenerateMipMapsTask({ name: "left-mips", targetTexture: radiance, filter: tentMipmapFilter }, engine, scene);
    const reflections = createScreenSpaceReflectionTask(
        {
            name: "left-reflections",
            sourceTexture: radiance,
            depthPyramid,
            normalTexture: geometry.geometryViewNormalTexture!,
            reflectivityTexture: geometry.geometryReflectivityTexture!,
            camera,
            maxDistance: 20,
            maxSteps: 256,
            thickness: 0.2,
            maxRoughness: 1,
            roughnessFadeStart: 1,
        },
        engine,
        scene,
    );
    const composite = createScreenSpaceReflectionCompositeTask(
        { name: "left-composite", reflections, specularTexture: geometry.geometryEnvironmentSpecularTexture!, colorTexture: color, strength: 1 },
        engine,
        scene,
    );
    const display = createCustomPostProcessTask(
        {
            name: "left-display",
            sourceTexture: composite.outputTexture,
            targetTexture: engine.scRT,
            sourceSamplingMode: "nearest",
            viewport: { x: 0, y: 0, width: 0.5, height: 1 },
            clear: true,
            fragmentWGSL: DISPLAY_WGSL,
        },
        engine,
        scene,
    );
    addTask(scene, geometry);
    addTask(scene, hiz);
    addTask(scene, copy);
    addTask(scene, mips);
    addTask(scene, reflections);
    addTask(scene, composite);
    addTask(scene, display);
    return scene;
}

function createRightHalf(engine: EngineContext): SceneContext {
    const camera = createArcRotateCamera(-0.4, 0.9, 8, { x: 0, y: 0.4, z: 0 });
    const scene = createHalfScene(engine, camera, [0.1, 0.4, 0.9]);
    const color = createRenderTarget({ lbl: "right-color", format: "rgba16float", samples: 1, size: engine });
    const geometry = createGeometryRendererTask(
        {
            name: "right-geometry",
            samples: 1,
            textureDescriptions: [{ type: GeometryTextureType.VIEW_NORMAL }, { type: GeometryTextureType.REFLECTIVITY }, createEnvironmentSpecularTextureDescription()],
            targetTexture: color,
            targetTextureClearColor: scene.clearColor,
        },
        engine,
        scene,
    );
    const depthPyramid = createDepthPyramid(engine, { width: 1, height: 1, reduce: "nearestFarthest" });
    const hiz = createDepthPyramidTask(engine, scene, { name: "right-hiz", pyramid: depthPyramid, source: () => geometry.geometryDepthTexture });
    const radiance = createMipMappedRenderTarget({ lbl: "right-radiance", format: "rgba16float", samples: 1, size: engine });
    const copy = createCustomPostProcessTask({ name: "right-copy", sourceTexture: color, targetTexture: radiance, sourceSamplingMode: "nearest", fragmentWGSL: COPY_WGSL }, engine, scene);
    const mips = createGenerateMipMapsTask({ name: "right-mips", targetTexture: radiance, filter: tentMipmapFilter }, engine, scene);
    const reflections = createScreenSpaceReflectionTask(
        {
            name: "right-reflections",
            sourceTexture: radiance,
            depthPyramid,
            normalTexture: geometry.geometryViewNormalTexture!,
            reflectivityTexture: geometry.geometryReflectivityTexture!,
            camera,
            maxDistance: 20,
            maxSteps: 256,
            thickness: 0.2,
            maxRoughness: 1,
            roughnessFadeStart: 1,
        },
        engine,
        scene,
    );
    const composite = createScreenSpaceReflectionCompositeTask(
        { name: "right-composite", reflections, specularTexture: geometry.geometryEnvironmentSpecularTexture!, colorTexture: color, strength: 0.35 },
        engine,
        scene,
    );
    // The displayed colour through a second mip chain of another format, read one level down.
    const frame = createMipMappedRenderTarget({ lbl: "right-frame", format: "rgba8unorm", samples: 1, size: engine });
    const display = createCustomPostProcessTask({ name: "right-display", sourceTexture: composite.outputTexture, targetTexture: frame, sourceSamplingMode: "nearest", fragmentWGSL: DISPLAY_WGSL }, engine, scene);
    const frameMips = createGenerateMipMapsTask({ name: "right-frame-mips", targetTexture: frame, filter: tentMipmapFilter }, engine, scene);
    const present = createCustomPostProcessTask({ name: "right-present", sourceTexture: frame, targetTexture: engine.scRT, viewport: { x: 0.5, y: 0, width: 0.5, height: 1 }, clear: false, fragmentWGSL: COARSE_WGSL }, engine, scene);
    addTask(scene, geometry);
    addTask(scene, hiz);
    addTask(scene, copy);
    addTask(scene, mips);
    addTask(scene, reflections);
    addTask(scene, composite);
    addTask(scene, display);
    addTask(scene, frameMips);
    addTask(scene, present);
    return scene;
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1 });
    const left = createLeftHalf(engine);
    const right = createRightHalf(engine);
    await registerScene(left);
    await registerScene(right);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch((error) => {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    canvas.dataset.error = error instanceof Error ? error.message : String(error);
    console.error(error);
});
