import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerPhysicsGravity } from "../src/lowering/physics-gravity-lowerer.js";
import { PhysicsLowerer } from "../src/lowering/physics-lowerer.js";
import {
    lowerPhysicsHeightfield,
    physicsHeightfieldModule,
} from "../src/lowering/physics-heightfield-lowerer.js";
import { importPinnedModuleWithExports } from "../src/pinned-shader-composer.js";
import { UpstreamSourceStore } from "../src/upstream-source.js";
import {
    optionalNativeFixtureTools,
    runGeneratedPhysicsFixture,
} from "./native-fixture.js";

const store = new UpstreamSourceStore();
test("heightfield and gravity contracts reject unrepresented constructor or dispatch changes", () => {
    for (const [module, before, after, lower] of [
        [
            physicsHeightfieldModule,
            "[scaleX, 1, scaleZ]",
            "[scaleZ, 1, scaleX]",
            lowerPhysicsHeightfield,
        ],
        [
            physicsHeightfieldModule,
            "return { _hkShape: hkShape, _type: PhysicsShapeType.HEIGHTFIELD };",
            "return { _hkShape: hkShape, _type: PhysicsShapeType.MESH };",
            lowerPhysicsHeightfield,
        ],
        [
            "src/physics/havok.ts",
            "[gravity.x, gravity.y, gravity.z], worldPosition",
            "[gravity.z, gravity.y, gravity.x], worldPosition",
            (context: LoweringContext) => lowerPhysicsGravity(context, true),
        ],
        [
            "src/physics/havok-floating-origin.ts",
            "setGravity: _setGravity",
            "setGravity: _setVelocityLimits",
            (context: LoweringContext) =>
                new PhysicsLowerer(context).lowerPhysics({
                    floatingOrigin: true,
                }),
        ],
    ] as const) {
        class Changed extends LoweringContext {
            public override sourceFile(path: string): ts.SourceFile {
                if (path !== module) return super.sourceFile(path);
                const source = store.getSource(path);
                assert(source.includes(before));
                return ts.createSourceFile(
                    path,
                    source.replace(before, after),
                    ts.ScriptTarget.Latest,
                    true,
                );
            }
        }
        assert.throws(
            () => lower(new Changed(store)),
            /changed|exactly|setGravity hook/,
        );
    }
});

const tools = optionalNativeFixtureTools();
test(
    "heightfields preserve pinned ground samples, rays, contacts and region gravity",
    { skip: !tools },
    async () => {
        const pin = await importPinnedModuleWithExports<{
            optionsFromGroundMesh(
                this: void,
                mesh: {
                    _cpuPositions: Float32Array;
                    worldMatrix: Float32Array;
                },
            ): {
                numX: number;
                numZ: number;
                sizeX: number;
                sizeZ: number;
                data: Float32Array;
            };
        }>("physics/havok-heightfield.js", ["optionsFromGroundMesh"]);
        const floats = (values: ArrayLike<number>): string =>
            [...new Uint32Array(Float32Array.from(values).buffer)]
                .map((word) => `std::bit_cast<float>(${word}u)`)
                .join(", ");
        const cases: string[] = [];
        const matrices = [
            [1, 1, 1],
            [1.5, 0.75, 1.5],
            [2, 1, 0.5],
            [0.5, 2, 2],
        ].map((scale) =>
            Float32Array.from([
                scale[0]!,
                0,
                0,
                0,
                0,
                scale[1]!,
                0,
                0,
                0,
                0,
                scale[2]!,
                0,
                1.125,
                3.2,
                -0.375,
                1,
            ]),
        );
        // A non-diagonal transform observes every world-space coefficient in the pin.
        matrices.push(
            Float32Array.from([
                0.8, 0.2, 0.4, 0, 0.3, 1.1, -0.2, 0, -0.4, 0.1, 0.9, 0, -2.25,
                4.5, 0.75, 1,
            ]),
        );
        for (const count of [2, 3, 5])
            for (const matrix of matrices) {
                const coordinates: number[] = [];
                for (let z = 0; z < count; ++z)
                    for (let x = 0; x < count; ++x) {
                        coordinates.push(
                            x - (count - 1) / 2,
                            ((x * 7 + z * 3) % 11) / 7,
                            z - (count - 1) / 2,
                        );
                    }
                const positions = Float32Array.from(coordinates);
                const expected = pin.optionsFromGroundMesh({
                    _cpuPositions: positions,
                    worldMatrix: matrix,
                });
                cases.push(`{
            const auto result = u::pinned_ground_heightfield(std::vector<float>{${floats(positions)}}, {${floats(matrix)}});
            assert(result.numX == ${expected.numX} && result.numZ == ${expected.numZ});
            assert(result.sizeX == ${expected.sizeX} && result.sizeZ == ${expected.sizeZ});
            assert((result.data == std::vector<float>{${floats(expected.data)}}));
        }`);
            }
        // The fixture also drives a region's gravity, which is the
        // floating-origin module's arm.
        const result = runGeneratedPhysicsFixture(
            tools!,
            "physics-heightfield",
            ["physics:world", "physics:heightfield", "physics:floating-origin"],
            {
                flags: ["/DBBLITE_PHYSICS_VIEWER=1"],
                files: {
                    "heightfield-ground-cases.inc": cases.join("\n"),
                },
            },
        );
        assert.match(result, /physics-heightfield: ok/);
        writeFileSync(
            "artifacts/physics-heightfield-check/measurements.txt",
            result,
        );
    },
);
