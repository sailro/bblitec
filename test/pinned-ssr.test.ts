import assert from "node:assert/strict";
import test from "node:test";
import { composePrefilterCubeShader } from "../src/pinned-ssr.js";
import {
    reflectWgslBindings,
    reflectWgslModule,
    reflectWgslStruct,
    wgslEntryPoints,
} from "../src/shader-ir.js";
import { emitWgslStatements } from "../src/shader-wgsl-emitter.js";

test("the one-face prefilter kernel is the pin's, its face read from the parameter block", async () => {
    const { array, face } = await composePrefilterCubeShader();
    const binding = (wgsl: string, name: string) =>
        reflectWgslBindings(wgsl).find((candidate) => candidate.name === name);
    assert.equal(
        binding(array, "prefiltered")?.type?.text,
        "texture_storage_2d_array<rgba16float,write>",
    );
    assert.equal(
        binding(face, "prefiltered")?.type?.text,
        "texture_storage_2d<rgba16float,write>",
    );
    const members = (wgsl: string): string[] =>
        reflectWgslStruct(wgsl, "Params")!.members.map(
            ({ name, type }) => `${name}:${type.text}`,
        );
    assert.deepEqual(members(face), [
        ...members(array),
        "face:f32",
        "pad0:f32",
    ]);
    const entry = (wgsl: string): string =>
        emitWgslStatements(
            wgslEntryPoints(reflectWgslModule(wgsl), "compute")[0]!.statements,
        );
    // Every statement is the pin's but the four that name the face.
    const pinned = entry(array).split("\n");
    const changed = entry(face)
        .split("\n")
        .flatMap((line, index) =>
            line === pinned[index] ? [] : [[pinned[index], line]],
        );
    assert.equal(changed.length, 4);
    for (const [from, to] of changed) {
        assert.match(from!, /id\.z/);
        assert.doesNotMatch(to!, /id\.z(?! >= 1u)/);
    }
    // The helpers are untouched.
    const helpers = (wgsl: string): string[] =>
        reflectWgslModule(wgsl).declarations.flatMap((declaration) =>
            declaration.kind === "fn" && declaration.name !== "prefilterMain"
                ? [wgsl.slice(declaration.start, declaration.end)]
                : [],
        );
    assert.deepEqual(helpers(face), helpers(array));
});
