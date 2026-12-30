// An option composition reads, set once a function run order does not follow
// has registered the scene: refused where the scene certainly composed the
// material before, as after a registration in run order, kept where the order
// is not known.
import assert from "node:assert/strict";
import test from "node:test";
import type { Feature } from "../src/compiler/types.js";
import { compileIrSource } from "../src/ir/compile.js";

const program = (
    body: string,
    outside = "",
): string => `import { addToScene, clearPbrLocalEnvironment, createArcRotateCamera, createBox, createEngine, createGeometryRendererTask, createHemisphericLight, createPbrMaterial, createSceneContext, createSolidTexture2D, createStandardMaterial, disposeScene, enableBentNormals, enableGeometryVelocity, enablePbrLocalCubemap, GeometryTextureType, loadGltf, loadTexture2D, parseNodeMaterialFromSnippet, rebuildMaterial, registerScene, removeFromScene, setNodeSoftTransparentShadow, setPbrAlphaCutoff, setShadowOnly, setStandardLightmapTexture, setStandardSoftTransparentShadow, startEngine, type AssetContainer, type Mesh, type PbrMaterialProps, type SceneContext } from "babylon-lite";
${outside}
async function main(): Promise<void> {
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, createHemisphericLight([0, 1, 0], 1));
    const box = createBox(engine, 1);
    const material = createPbrMaterial({ roughnessFactor: 0.5 });
    box.material = material;
    addToScene(scene, box);
    ${body}
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`;

const REGISTER =
    "const register = async () => { await registerScene(scene); };";
const CUTOFF = "setPbrAlphaCutoff(material, 0.5);";
const SWAP = "const swap = () => { box.material = createPbrMaterial({}); };";
const DROP = "const drop = () => { removeFromScene(scene, box); };";

const compile = (body: string, outside?: string) =>
    compileIrSource(program(body, outside), { fileName: "built.ts" });

const refuses = (name: string, message: RegExp, body: string, outside = "") =>
    assert.throws(() => compile(body, outside), message, name);

test("refuses an option set once a function has registered its material's scene", () => {
    for (const [name, body, outside] of [
        ["closure", `${REGISTER} await register(); ${CUTOFF}`],
        [
            "returned",
            `const register = () => registerScene(scene); await register(); ${CUTOFF}`,
        ],
        ["listed", `${REGISTER} await Promise.all([register()]); ${CUTOFF}`],
        [
            "settled",
            `${REGISTER} await Promise.allSettled([register()]); ${CUTOFF}`,
        ],
        [
            "caught",
            `${REGISTER} await register().catch(console.error); ${CUTOFF}`,
        ],
        ["then", `${REGISTER} await register().then(() => {}); ${CUTOFF}`],
        [
            "awaited later",
            `${REGISTER} const registered = register(); await registered; ${CUTOFF}`,
        ],
        [
            "handled inside",
            `const register = async () => { try { await registerScene(scene); } catch (error) { console.error(error); } }; await register(); ${CUTOFF}`,
        ],
        [
            "after a loop",
            `const register = async () => { for (let turn = 0; turn < 3; turn++) { if (turn === 1) break; } await registerScene(scene); }; await register(); ${CUTOFF}`,
        ],
        [
            "set in a function",
            `${REGISTER} await register(); const set = () => { ${CUTOFF} }; set();`,
        ],
        [
            "nested",
            `${REGISTER} const outer = async () => { await register(); }; await outer(); ${CUTOFF}`,
        ],
        [
            "handled",
            `${REGISTER} try { await register(); } catch (error) { console.error(error); } ${CUTOFF}`,
        ],
        [
            "composed again",
            `${REGISTER} await register(); ${CUTOFF} await rebuildMaterial(scene, material);`,
        ],
        [
            "swapped later",
            `${REGISTER} await register(); ${CUTOFF} box.material = createPbrMaterial({});`,
        ],
        [
            "swapped later by a function",
            `${REGISTER} ${SWAP} await register(); ${CUTOFF} swap();`,
        ],
        [
            "another mesh swapped before by a function",
            `${REGISTER} const second = createBox(engine, 1); addToScene(scene, second); const swap = () => { second.material = createPbrMaterial({}); }; swap(); await register(); ${CUTOFF}`,
        ],
        [
            "another mesh removed before by a function",
            `${REGISTER} const second = createBox(engine, 1); addToScene(scene, second); const drop = () => { removeFromScene(scene, second); }; drop(); await register(); ${CUTOFF}`,
        ],
        [
            "a light removed before",
            `${REGISTER} const light = createHemisphericLight([0, 1, 0], 1); addToScene(scene, light); removeFromScene(scene, light); await register(); ${CUTOFF}`,
        ],
        [
            "another scene disposed",
            `${REGISTER} const other = createSceneContext(engine); await register(); disposeScene(other); ${CUTOFF}`,
        ],
        [
            "field",
            `const owner = new Owner(scene); await owner.register(); ${CUTOFF}`,
            "class Owner { constructor(private readonly scene: SceneContext) {} async register(): Promise<void> { await registerScene(this.scene); } }",
        ],
        [
            "method",
            `const owner = new Owner(); await owner.register(scene); ${CUTOFF}`,
            "class Owner { async register(scene: SceneContext): Promise<void> { await registerScene(scene); } }",
        ],
    ] as const)
        refuses(
            name,
            /setPbrAlphaCutoff composes the alpha-test arm/,
            body,
            outside,
        );
});

test("refuses each option a scene's build reads, after a function registered it", () => {
    const texture = "const texture = createSolidTexture2D(engine, 1, 0, 0, 1);";
    const drawn = (made: string): string =>
        `const other = ${made}; const second = createBox(engine, 1); second.material = other; addToScene(scene, second);`;
    const node = drawn(
        `await parseNodeMaterialFromSnippet(engine, "", { json: ${JSON.stringify(JSON.stringify({ blocks: [] }))} })`,
    );
    const standard = drawn("createStandardMaterial()");
    for (const [setup, option, message] of [
        ["", "setShadowOnly(material);", /Shadow-only composition requires/],
        [
            "await enablePbrLocalCubemap({ maxCandidates: 2 });",
            "clearPbrLocalEnvironment(material);",
            /local cubemap|Local cubemap/,
        ],
        [
            'const geometry = createGeometryRendererTask({ name: "velocity", samples: 1, textureDescriptions: [{ type: GeometryTextureType.LINEAR_VELOCITY, format: "rgba16float" }] }, engine, scene);',
            "enableGeometryVelocity(geometry, { previousDepth: true });",
            /enableGeometryVelocity is lowered as an unconditional call before/,
        ],
        [texture, "material.ormTexture = texture;", /PBR ormTexture requires/],
        [
            texture,
            "material.baseColorTexture = texture;",
            /PBR baseColorTexture requires/,
        ],
        [
            standard,
            "setStandardSoftTransparentShadow(other);",
            /setStandardSoftTransparentShadow must run before/,
        ],
        [
            `${standard} const map = await loadTexture2D(engine, "https://example.com/map.png");`,
            "setStandardLightmapTexture(other, map);",
            /Standard lightmap texture binding requires setup before/,
        ],
        [
            node,
            "setNodeSoftTransparentShadow(other);",
            /setNodeSoftTransparentShadow must run before/,
        ],
        [
            `${node} ${texture}`,
            "other.inputs.albedo!.texture = texture;",
            /Node input texture changes require setup before/,
        ],
    ] as const) {
        compile(`${setup} ${REGISTER} ${option} await register();`);
        refuses(
            option,
            message,
            `${setup} ${REGISTER} await register(); ${option}`,
        );
    }
});

test("keeps an option set where its material may not be composed", () => {
    for (const [name, body, outside] of [
        ["before", `${REGISTER} ${CUTOFF} await register();`],
        [
            "branch",
            `const register = async () => { if (performance.now() > 5) await registerScene(scene); }; await register(); ${CUTOFF}`,
        ],
        [
            "left early",
            `const register = async () => { if (performance.now() > 5) return; await registerScene(scene); }; await register(); ${CUTOFF}`,
        ],
        [
            "called in a branch",
            `${REGISTER} if (performance.now() > 5) await register(); ${CUTOFF}`,
        ],
        [
            "not awaited",
            `${REGISTER} const registered = register(); ${CUTOFF} await registered;`,
        ],
        [
            "swapped",
            `${REGISTER} await register(); box.material = createPbrMaterial({}); ${CUTOFF}`,
        ],
        [
            "removed",
            `${REGISTER} await register(); removeFromScene(scene, box); ${CUTOFF}`,
        ],
        [
            "drawn nowhere",
            `${REGISTER} const other = createPbrMaterial({}); await register(); setPbrAlphaCutoff(other, 0.5);`,
        ],
        [
            "drawn later",
            `${REGISTER} await register(); const other = createPbrMaterial({}); setPbrAlphaCutoff(other, 0.5); const second = createBox(engine, 1); second.material = other; addToScene(scene, second);`,
        ],
        [
            "of another scene",
            `const first = createSceneContext(engine); const register = async () => { await registerScene(first); }; await register(); ${CUTOFF} await registerScene(scene);`,
        ],
        [
            "of a factory called twice",
            `${REGISTER} const first = make(); const second = make(); box.material = first; await register(); setPbrAlphaCutoff(second, 0.5);`,
            "function make(): PbrMaterialProps { return createPbrMaterial({ roughnessFactor: 0.3 }); }",
        ],
        [
            "swapped by a function",
            `${REGISTER} ${SWAP} swap(); await register(); ${CUTOFF}`,
        ],
        [
            "swapped as a parameter",
            `${REGISTER} const swap = (mesh: Mesh) => { mesh.material = createPbrMaterial({}); }; swap(box); await register(); ${CUTOFF}`,
        ],
        [
            "swapped in a branch",
            `${REGISTER} if (performance.now() > 5) box.material = createPbrMaterial({}); await register(); ${CUTOFF}`,
        ],
        [
            "swapped by a function in a branch",
            `${REGISTER} ${SWAP} if (performance.now() > 5) swap(); await register(); ${CUTOFF}`,
        ],
        [
            "swapped through functions",
            `${REGISTER} ${SWAP} const outer = () => { swap(); }; outer(); await register(); ${CUTOFF}`,
        ],
        [
            "assigned by a function",
            `${REGISTER} const swap = () => { Object.assign(box, { material: createPbrMaterial({}) }); }; swap(); await register(); ${CUTOFF}`,
        ],
        [
            "swapped by a listener",
            `${REGISTER} canvas.addEventListener("click", () => { box.material = createPbrMaterial({}); }); await register(); ${CUTOFF}`,
        ],
        [
            "swapped where it registers",
            `const register = async () => { box.material = createPbrMaterial({}); await registerScene(scene); }; await register(); ${CUTOFF}`,
        ],
        [
            "swapped by a function once registered",
            `${REGISTER} ${SWAP} await register(); swap(); ${CUTOFF}`,
        ],
        [
            "removed by a function",
            `${REGISTER} ${DROP} drop(); await register(); ${CUTOFF}`,
        ],
        [
            "removed in a branch",
            `${REGISTER} if (performance.now() > 5) removeFromScene(scene, box); await register(); ${CUTOFF}`,
        ],
        [
            "removed where it registers",
            `const register = async () => { removeFromScene(scene, box); await registerScene(scene); }; await register(); ${CUTOFF}`,
        ],
        [
            "swapped before the wait",
            `${REGISTER} const registered = register(); box.material = createPbrMaterial({}); await registered; ${CUTOFF}`,
        ],
        [
            "thrown before",
            `${REGISTER} try { if (performance.now() > 5) throw new Error("late"); await register(); } catch (error) { console.error(error); } ${CUTOFF}`,
        ],
        [
            "raced",
            `${REGISTER} await Promise.race([register(), Promise.resolve()]); ${CUTOFF}`,
        ],
        ["as it was", `${CUTOFF} ${REGISTER} await register(); ${CUTOFF}`],
    ] as const)
        assert.doesNotThrow(() => compile(body, outside), name);
});

const WALK = `function collectMeshes(container: AssetContainer): Mesh[] {
    const out: Mesh[] = [];
    const stack: unknown[] = [...container.entities];
    while (stack.length > 0) {
        const node = stack.pop() as { _gpu?: unknown; material?: unknown; children?: unknown[] } | undefined;
        if (!node) {
            continue;
        }
        if ("_gpu" in node && "material" in node) {
            out.push(node as unknown as Mesh);
        }
        if (node.children?.length) {
            stack.push(...node.children);
        }
    }
    return out;
}`;

test("refuses a bent normal texture stored on a loaded model once a function registered its scene", () => {
    const load =
        'const container = await loadGltf(engine, "https://example.com/model.gltf"); const bent = await loadTexture2D(engine, "https://example.com/bent.png"); enableBentNormals();';
    const store =
        "for (const mesh of collectMeshes(container)) { const each = mesh.material as PbrMaterialProps; each.bentNormalTexture = bent; }";
    const loaded = (body: string) =>
        compileIrSource(program(body, WALK), {
            fileName: "built-model.ts",
            readAssetBytes: () =>
                new TextEncoder().encode(
                    JSON.stringify({
                        asset: { version: "2.0" },
                        scenes: [{ nodes: [0] }],
                        nodes: [{ name: "node" }],
                    }),
                ),
        });
    const add = "addToScene(scene, container);";
    loaded(`${load} ${store} ${add} ${REGISTER} await register();`);
    assert.throws(
        () => loaded(`${load} ${add} ${REGISTER} await register(); ${store}`),
        /PBR bentNormalTexture requires a plain store before scene registration/,
    );
});

test("composes no bent normals enabled once every scene is registered, wherever the registration is", () => {
    const enabled = (body: string): boolean =>
        compile(body).manifest.features.includes(
            "material:bent-normal" satisfies Feature,
        );
    for (const [name, register] of [
        ["in run order", "await registerScene(scene);"],
        ["in a function", `${REGISTER} await register();`],
    ] as const) {
        const late = `${register} enableBentNormals();`;
        assert.equal(enabled(late), false, name);
        assert.equal(enabled(`enableBentNormals(); ${register}`), true, name);
        assert.equal(enabled(`enableBentNormals(); ${late}`), true, name);
        assert.equal(
            enabled(
                `${register} await startEngine(engine); enableBentNormals();`,
            ),
            false,
            name,
        );
    }
    // What a function changed before the registration composes nothing again.
    assert.equal(
        enabled(
            `${REGISTER} ${SWAP} swap(); await register(); enableBentNormals();`,
        ),
        false,
    );
    const refusal = /enableBentNormals is lowered as an unconditional call/;
    for (const after of [
        "await rebuildMaterial(scene, material);",
        'canvas.addEventListener("click", () => { box.material = createPbrMaterial({}); });',
        "const next = createSceneContext(engine); await registerScene(next);",
    ]) {
        for (const register of [
            "await registerScene(scene);",
            `${REGISTER} await register();`,
        ])
            refuses(
                after,
                refusal,
                `${register} enableBentNormals(); ${after}`,
            );
        // Where the program may not register, it composes for every material.
        assert.equal(
            enabled(
                `const register = async () => { if (performance.now() > 5) await registerScene(scene); }; await register(); enableBentNormals(); ${after}`,
            ),
            true,
        );
    }
    refuses(
        "not awaited",
        refusal,
        "const registered = registerScene(scene); enableBentNormals(); await registered;",
    );
});
