// An environment that arrives once its scene is registered and before the
// engine starts. Registration composes a scene's PBR group, so each sphere
// keeps the environment and the tone mapping its scene had then: the left
// scene loads its environment first, the middle one too late, and the right one
// replaces its own. What a load draws around the scene waits for the next
// build, so neither late ground nor late skybox shows.
import {
    addToScene,
    createArcRotateCamera,
    createEngine,
    createHemisphericLight,
    createOverlayScene,
    createPbrMaterial,
    createSceneContext,
    createSphere,
    loadEnvironment,
    registerScene,
    startEngine,
    type EngineContext,
    type SceneContext,
} from "@babylonjs/lite";

const BRDF_URL = "/brdf-lut.png";
const SPECULAR = "https://assets.babylonjs.com/environments/environmentSpecular.env";
const COUNTRY = "https://playground.babylonjs.com/textures/country.env";
const GROUND = "https://assets.babylonjs.com/core/environments/backgroundGround.png";

/** A lit metal sphere in the third of the surface that starts at `x`. */
function fill(engine: EngineContext, scene: SceneContext, x: number): void {
    const camera = createArcRotateCamera(-Math.PI / 2, 1.2, 5, { x: 0, y: 0, z: 0 });
    camera.nearPlane = 1;
    camera.farPlane = 10000;
    camera.viewport = { x, y: 0, width: 1 / 3, height: 1 };
    scene.camera = camera;
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    const sphere = createSphere(engine, { diameter: 2 });
    sphere.material = createPbrMaterial({ baseColorFactor: [0.9, 0.7, 0.4, 1], metallicFactor: 0.6, roughnessFactor: 0.25 });
    addToScene(scene, sphere);
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);

    const early = createSceneContext(engine);
    early.clearColor = { r: 0.1, g: 0.12, b: 0.2, a: 1 };
    fill(engine, early, 0);
    const { rt, rst } = early.defaultRenderTask!.config;
    const late = createOverlayScene(early, { rt, rst });
    fill(engine, late, 1 / 3);
    const replaced = createOverlayScene(early, { rt, rst });
    fill(engine, replaced, 2 / 3);

    await loadEnvironment(early, SPECULAR, { skipSkybox: true, skipGround: true, brdfUrl: BRDF_URL });
    await loadEnvironment(replaced, SPECULAR, { skipSkybox: true, skipGround: true, brdfUrl: BRDF_URL });

    await registerScene(early);
    await registerScene(late);
    await registerScene(replaced);

    await loadEnvironment(late, SPECULAR, { groundTextureUrl: GROUND, skyboxUrl: SPECULAR, brdfUrl: BRDF_URL });
    await loadEnvironment(replaced, COUNTRY, { skipSkybox: true, skipGround: true, brdfUrl: BRDF_URL });

    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
