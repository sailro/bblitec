// Two scenes sharing one surface, the right one layered over the left: a
// post's shadow falls to the right in one and to the left in the other, on
// grounds of one receiver material variant.
import {
    addToScene,
    createArcRotateCamera,
    createBox,
    createDirectionalLight,
    createEngine,
    createGround,
    createOverlayScene,
    createPcfDirectionalShadowGenerator,
    createSceneContext,
    createStandardMaterial,
    registerSceneWithShadowSupport,
    setShadowTaskCasterMeshes,
    startEngine,
    type DirectionalLight,
    type EngineContext,
    type Mesh,
    type SceneContext,
} from "@babylonjs/lite";

/** A post on a ground under one light, seen in the half of the surface that starts at `x`. */
function fillHalf(engine: EngineContext, scene: SceneContext, x: number, lean: number): { sun: DirectionalLight; post: Mesh } {
    const camera = createArcRotateCamera(-Math.PI / 2, 0.7, 9, { x: 0, y: 0, z: 0 });
    camera.viewport = { x, y: 0, width: 0.5, height: 1 };
    scene.camera = camera;
    const sun = createDirectionalLight([lean, -1, 0.2], 1);
    sun.position.set(-lean * 6, 6, -1.2);
    addToScene(scene, sun);
    const ground = createGround(engine, { width: 7, height: 7 });
    ground.material = createStandardMaterial();
    ground.receiveShadows = true;
    addToScene(scene, ground);
    const post = createBox(engine, 1);
    post.scaling.y = 2;
    post.position.y = 1;
    post.material = createStandardMaterial();
    addToScene(scene, post);
    return { sun, post };
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1 });
    const left = createSceneContext(engine);
    left.clearColor = { r: 0.1, g: 0.1, b: 0.2, a: 1 };
    const { sun: leftSun, post: leftPost } = fillHalf(engine, left, 0, 0.9);
    leftSun.shadowGenerator = createPcfDirectionalShadowGenerator(engine, leftSun, { mapSize: 512 });
    setShadowTaskCasterMeshes(leftSun.shadowGenerator, [leftPost]);

    const { rt, rst } = left.defaultRenderTask!.config;
    const right = createOverlayScene(left, { rt, rst });
    const { sun: rightSun, post: rightPost } = fillHalf(engine, right, 0.5, -0.9);
    rightSun.shadowGenerator = createPcfDirectionalShadowGenerator(engine, rightSun, { mapSize: 512 });
    setShadowTaskCasterMeshes(rightSun.shadowGenerator, [rightPost]);

    await registerSceneWithShadowSupport(left);
    await registerSceneWithShadowSupport(right);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}

main().catch(console.error);
