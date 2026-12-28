/** Emission contracts and source-mutation checks for glTF lowering families. */
import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import {
    GltfLowerer,
    lowerRootedWorldCpp,
    lowerShPrescaleCpp,
} from "../src/lowering/gltf-lowerer.js";
import { UpstreamSourceStore } from "../src/upstream-source.js";
import { probeValue, rightHandedProbes } from "./right-handed-process.js";
import { pinnedWorldTransformHeader } from "../src/lowering/pinned-world-transform.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { lowerGltfAnimationEvaluator } from "../src/lowering/gltf/animation-evaluator.js";

const store = new UpstreamSourceStore();

function pinnedFile(modulePath: string): ts.SourceFile {
    return store.getSourceFile(modulePath);
}

/** A doctored pin: the module's source with one exact edit applied. */
function mutatedFile(
    modulePath: string,
    needle: string,
    replacement: string,
): ts.SourceFile {
    const source = store.getSource(modulePath);
    assert.ok(
        source.includes(needle),
        `the pinned source no longer contains '${needle}'`,
    );
    return ts.createSourceFile(
        modulePath,
        source.replace(needle, replacement),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
}

/**
 * A store serving one doctored module and the real pin for everything
 * else, for lowerings that take a `LoweringContext` rather than a file.
 */
function mutatedStore(
    modulePath: string,
    needle: string,
    replacement: string,
): UpstreamSourceStore {
    const doctored = mutatedFile(modulePath, needle, replacement);
    const patched = new UpstreamSourceStore();
    const original = patched.getSourceFile.bind(patched);
    patched.getSourceFile = (path: string): ts.SourceFile =>
        path === modulePath ? doctored : original(path);
    return patched;
}

const parserModule = "src/loader-gltf/gltf-parser.ts";
const multiplyModule = "src/math/multiply-mat4-into-buffer.ts";
const composeModule = "src/math/compose-mat4-into-buffer.ts";
const assemblyModule = "src/loader-gltf/ibl-env-assembly.ts";
const loadEnvModule = "src/loader-env/load-env.ts";

test("the emitted loader carries the complete source sampler evaluator", () => {
    const context = new LoweringContext(store);
    const adapter = new GltfLowerer(context).lowerLoaderAdapter();
    assert.ok(adapter.source.includes(lowerGltfAnimationEvaluator(context)));
});

const expectedShPrescale = `std::array<Color3, 9> pre_scale_harmonics(
    const std::array<Color3, 9>& polynomial) {
    constexpr double c00xy = 0.3333338747897695;
    constexpr double c00z = 0.33333298856284405;
    constexpr double c1 = 1.4999984284682104;
    constexpr double c2 = 3.999982863580422;
    constexpr double c20zz = 1.3333326611423701;
    constexpr double c20xy = 0.6666653397393608;
    constexpr double c22 = 1.999991431790211;
    std::array<Color3, 9> result{};
    for (int channel = 0; channel < 3; ++channel) {
        const double x =
            color_channel(polynomial[0], channel);
        const double y =
            color_channel(polynomial[1], channel);
        const double z =
            color_channel(polynomial[2], channel);
        const double xx =
            color_channel(polynomial[3], channel);
        const double yy =
            color_channel(polynomial[4], channel);
        const double zz =
            color_channel(polynomial[5], channel);
        const double yz =
            color_channel(polynomial[6], channel);
        const double zx =
            color_channel(polynomial[7], channel);
        const double xy =
            color_channel(polynomial[8], channel);
        set_color_channel(
            result[0],
            channel,
            static_cast<float>((xx + yy) * c00xy + zz * c00z));
        set_color_channel(
            result[1],
            channel,
            static_cast<float>(y * c1));
        set_color_channel(
            result[2],
            channel,
            static_cast<float>(z * c1));
        set_color_channel(
            result[3],
            channel,
            static_cast<float>(x * c1));
        set_color_channel(
            result[4],
            channel,
            static_cast<float>(xy * c2));
        set_color_channel(
            result[5],
            channel,
            static_cast<float>(yz * c2));
        set_color_channel(
            result[6],
            channel,
            static_cast<float>(zz * c20zz - (xx + yy) * c20xy));
        set_color_channel(
            result[7],
            channel,
            static_cast<float>(zx * c2));
        set_color_channel(
            result[8],
            channel,
            static_cast<float>((xx - yy) * c22));
    }
    return result;
}`;

test("lowers the pinned SH prescale byte-identically to the shipped loader text", () => {
    assert.equal(
        lowerShPrescaleCpp(
            pinnedFile(assemblyModule),
            pinnedFile(loadEnvModule),
        ),
        expectedShPrescale,
    );
});

test("a changed SH band constant flows through both pinned copies", () => {
    const needle = "const C1 = 1.4999984284682104;";
    const replacement = "const C1 = 1.25;";
    const lowered = lowerShPrescaleCpp(
        mutatedFile(assemblyModule, needle, replacement),
        mutatedFile(loadEnvModule, needle, replacement),
    );
    assert.notEqual(lowered, expectedShPrescale);
    assert.match(lowered, /constexpr double c1 = 1\.25;/);
});

test("SH prescale copies that diverge refuse generation", () => {
    // The glTF loader executes ibl-env-assembly's private copy and the
    // .env path lowers load-env's canonical; a value moved in only one
    // is a pin defect to surface, never a value to pick.
    assert.throws(
        () =>
            lowerShPrescaleCpp(
                mutatedFile(
                    assemblyModule,
                    "const C1 = 1.4999984284682104;",
                    "const C1 = 1.25;",
                ),
                pinnedFile(loadEnvModule),
            ),
        /diverged between/,
    );
});

/* ───────────────────────────── round 3 ───────────────────────────── */

// The loader and render plan consume the same generated matrix header.
// Check its signature and accumulation without duplicating the full body.
const expectedMultiplyWriterLines = [
    "template <typename MatA, typename MatB>\nvoid mat4_multiply_into(",
    "const double a0 = static_cast<double>(a[static_cast<std::size_t>(i)]);",
    "((((a0 * b0) + (a4 * b1)) + (a8 * b2)) + (a12 * b3))",
];

const expectedRootedWorld = `const Matrix gltf_rh_to_lh_root{
    -1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f};

Matrix gltf_rooted_world(const Matrix& world) {
    return upstream::matrix_product(gltf_rh_to_lh_root, world);
}`;

test("lowers the pinned matrix multiply through the shared translation", () => {
    const header = pinnedMatrixHeader(new LoweringContext(store));
    for (const line of expectedMultiplyWriterLines) {
        assert.ok(header.includes(line), `multiply emission lost: ${line}`);
    }
    assert.match(
        header,
        /multiply-mat4-into-buffer\.ts#multiplyMat4IntoBuffer\./,
    );
});

test("lowers the RH-to-LH root multiply byte-identically to the shipped loader text", () => {
    assert.equal(
        lowerRootedWorldCpp(pinnedFile(parserModule)),
        expectedRootedWorld,
    );
});

test("a right-handed build's identity root leaves a rooted world as it is", () => {
    assert.ok(!store.rightHanded());
    const [rightHanded, rooted] = rightHandedProbes([
        { probe: "rightHanded" },
        { probe: "gltfRootedWorld" },
    ]);
    assert.equal(probeValue(rightHanded), true);
    assert.equal(
        probeValue(rooted),
        "Matrix gltf_rooted_world(const Matrix& world) {\n    return world;\n}",
    );
});

test("the emitted loader carries the source matrix helpers", () => {
    const adapter = new GltfLowerer(
        new LoweringContext(store),
    ).lowerLoaderAdapter();
    assert.ok(adapter.source.includes(expectedRootedWorld));
    assert.match(adapter.source, /upstream::compose_trs\(/);
});

test("a re-associated pinned matrix product flows into the translation", () => {
    // The canonical-form walk used to refuse this; the whole translation
    // instead carries whatever the pin says, into the loader and the
    // render plan from one emission — drift is visible as changed bytes
    // in both TUs together, never as one TU refusing while the other
    // silently adopts the new order.
    const emitted = pinnedMatrixHeader(
        new LoweringContext(
            mutatedStore(
                multiplyModule,
                "dst[d] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;",
                "dst[d] = a4 * b1 + a0 * b0 + a8 * b2 + a12 * b3;",
            ),
        ),
    );
    assert.ok(
        emitted.includes(
            "((((a4 * b1) + (a0 * b0)) + (a8 * b2)) + (a12 * b3))",
        ),
    );
});

test("a changed compose product flows into the shared composition", () => {
    const emitted = pinnedWorldTransformHeader(
        new LoweringContext(
            mutatedStore(
                composeModule,
                "dst[off + 1] = 2 * (xy + wz) * sx;",
                "dst[off + 1] = 2 * (xy - wz) * sx;",
            ),
        ),
    );
    assert.match(emitted, /\(2\.0 \* \(xy - wz\)\) \* sx/);
});

test("a moved RH-to-LH flip axis flows into the matrix adapter", () => {
    const doctored = mutatedFile(
        parserModule,
        "new F32([-1, 0, 0, 0,  0, 1, 0, 0,",
        "new F32([1, 0, 0, 0,  0, -1, 0, 0,",
    );
    const rooted = lowerRootedWorldCpp(doctored);
    assert.match(
        rooted,
        /gltf_rh_to_lh_root\{\n {4}1\.0f, 0\.0f, 0\.0f, 0\.0f, 0\.0f, -1\.0f,/,
    );
});

test("a root flipping more than one axis refuses", () => {
    assert.throws(
        () =>
            lowerRootedWorldCpp(
                mutatedFile(
                    parserModule,
                    "F32([-1, 0, 0, 0,  0, 1,",
                    "F32([-1, 0, 0, 0,  0, -1,",
                ),
            ),
        /no longer flips at most one axis/,
    );
});
