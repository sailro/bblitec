import assert from "node:assert/strict";
import {
    mkdirSync,
    existsSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { packageBabylon } from "../src/babylon-packager.js";

test("packages Babylon scene textures beside rewritten JSON", async () => {
    const root = resolve("artifacts/babylon-packager-test");
    const sourceDirectory = resolve(root, "source");
    const destination = resolve(root, "output/scene/scene.babylon");
    rmSync(root, { recursive: true, force: true });
    mkdirSync(sourceDirectory, { recursive: true });
    writeFileSync(resolve(sourceDirectory, "diffuse image.jpg"), "texture");
    for (const suffix of ["_px", "_nx", "_py", "_ny", "_pz", "_nz"]) {
        writeFileSync(resolve(sourceDirectory, `cube${suffix}.jpg`), suffix);
    }
    writeFileSync(
        resolve(sourceDirectory, "scene.babylon"),
        JSON.stringify({
            materials: [
                {
                    id: "material",
                    diffuseTexture: {
                        name: "diffuse image.jpg",
                        isCube: false,
                    },
                    reflectionTexture: {
                        name: "cube",
                        isCube: true,
                    },
                },
            ],
            meshes: [],
        }),
    );

    try {
        const inputs = new Set<string>();
        await packageBabylon(
            "scene.babylon",
            sourceDirectory,
            destination,
            [],
            true,
            inputs,
        );
        assert.equal(inputs.size, 8);
        for (const name of [
            "scene.babylon",
            "diffuse image.jpg",
            "cube_nz.jpg",
        ])
            assert.ok(inputs.has(resolve(sourceDirectory, name)));
        const document = JSON.parse(readFileSync(destination, "utf8")) as {
            materials: Array<{
                diffuseTexture: { name: string };
                reflectionTexture: { name: string };
            }>;
        };
        const textureName = document.materials[0]!.diffuseTexture.name;
        assert.match(textureName, /^textures\/[0-9a-f]{8}-diffuse_image\.jpg$/);
        assert.equal(
            readFileSync(resolve(destination, "..", textureName), "utf8"),
            "texture",
        );
        const cubeName = document.materials[0]!.reflectionTexture.name;
        assert.match(cubeName, /^textures\/[0-9a-f]{8}-cube$/);
        assert.equal(
            readFileSync(
                resolve(destination, "..", `${cubeName}_px.jpg`),
                "utf8",
            ),
            "_px",
        );
        document.materials[0]!.diffuseTexture.name = "unavailable.png";
        writeFileSync(
            resolve(sourceDirectory, "disabled.babylon"),
            JSON.stringify(document),
        );
        const disabled = resolve(root, "disabled/scene.babylon");
        inputs.clear();
        await packageBabylon(
            "disabled.babylon",
            sourceDirectory,
            disabled,
            [],
            false,
            inputs,
        );
        assert.deepEqual(
            inputs,
            new Set([resolve(sourceDirectory, "disabled.babylon")]),
        );
        assert.deepEqual(JSON.parse(readFileSync(disabled, "utf8")), document);
        assert.equal(existsSync(resolve(disabled, "../textures")), false);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
