// A loaded container that leaves its scene after a few frames, and the scene's
// own lists and clear colour as the program reads them. A post rises for every
// answer that is the expected one; the container that stays is all that is left
// of the two.
import {
    addToScene,
    createArcRotateCamera,
    createBox,
    createEngine,
    createHemisphericLight,
    createSceneContext,
    createSphere,
    createStandardMaterial,
    loadGltf,
    registerScene,
    removeFromScene,
    startEngine,
    type AssetContainer,
    type EngineContext,
    type Mesh,
    type SceneContext,
} from "@babylonjs/lite";

/** A small box of `scene`, at the bottom of the frame. */
function createPost(engine: EngineContext, scene: SceneContext, x: number): Mesh {
    const post = createBox(engine, 0.3);
    post.position.set(x, -1.9, 0);
    post.material = createStandardMaterial();
    addToScene(scene, post);
    return post;
}

/** Raises `post` when its answer is the expected one. */
function check(answer: boolean, post: Mesh): void {
    if (answer) {
        post.position.y = -1.4;
    }
}

async function frames(count: number): Promise<void> {
    for (let index = 0; index < count; index++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
}

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas, { msaaSamples: 1 });
    const scene = createSceneContext(engine);
    const color = { r: 0.2, g: 0.3, b: 0.4, a: 1 };
    scene.clearColor = color;
    scene.camera = createArcRotateCamera(-Math.PI / 2, Math.PI / 2, 6, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));

    const posts: Mesh[] = [];
    for (let index = 0; index < 8; index++) {
        posts.push(createPost(engine, scene, index * 0.7 - 2.45));
    }
    const ball = createSphere(engine, { diameter: 1.6 });
    ball.material = createStandardMaterial();
    const kept: AssetContainer = { entities: [ball] };
    addToScene(scene, kept);
    const meshes = scene.meshes;
    const groups = scene.animationGroups;
    const before = meshes.length;
    const gone = await loadGltf(engine, "https://models.babylonjs.com/shark.glb");
    addToScene(scene, gone);
    const added = meshes.length;

    await registerScene(scene);
    await startEngine(engine);
    await frames(3);
    check(added > before && meshes === scene.meshes, posts[0]!);
    check(groups.length > 0 && groups.length === gone.animationGroups!.length, posts[1]!);

    removeFromScene(scene, gone);
    check(meshes.length === before, posts[2]!);
    check(groups.length === 0 && gone.animationGroups!.length > 0, posts[3]!);
    check(scene.lights.length === 1, posts[4]!);
    removeFromScene(scene, gone);
    check(scene.meshes.length === before && scene.camera !== null, posts[5]!);

    const night = { r: 0, g: 0, b: 0.1, a: 1 };
    scene.clearColor = night;
    await frames(1);
    check(scene.clearColor === night, posts[6]!);
    scene.clearColor = color;
    color.g = 0.25;
    check(scene.clearColor.g === 0.25, posts[7]!);
    await frames(2);

    canvas.dataset.ready = "true";
}

main().catch(console.error);
