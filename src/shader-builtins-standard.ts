import { sharedPinnedContext } from "./lowering/context.js";
import { pinnedMaterialVertex } from "./pinned-material-vertex.js";
import { gpuVertexInputLines } from "./gpu-vertex-attributes.js";

/**
 * The ID/cluster diagnostic vertex stage, emitted only when `idDiagnostics`
 * is enabled. Colour materials use their own composed stages; this stage
 * projects the pinned vertex, eight-influence skinning, and storage-morph
 * operations onto the PAL's `GpuVertex`, unbounded storage bone buffer, and
 * optional storage morph buffers.
 */
export function diagnosticVertexWgsl(
    gpuDeformation = false,
    gpuInstancing = false,
    morphStorage = false,
    context = sharedPinnedContext(),
): string {
    const projected = pinnedMaterialVertex(context, {
        deformation: gpuDeformation,
        instancing: gpuInstancing,
        morphStorage,
    });
    const hasMorph = gpuDeformation && morphStorage;
    return `${projected.provenance}
struct VertexUniforms {
    viewProjection: mat4x4<f32>,
}
@group(1) @binding(0) var<uniform> uniforms: VertexUniforms;
${
    gpuDeformation
        ? `
struct DeformationUniforms {
    options: vec4<f32>,
}
@group(1) @binding(1) var<uniform> deformation: DeformationUniforms;
@group(0) @binding(0) var<storage, read> boneMatrices: array<mat4x4<f32>>;
${
    hasMorph
        ? `
${projected.morphStructs}
@group(0) @binding(1) var<storage, read> morphDeltas: morphDeltasUniforms;
@group(0) @binding(2) var<storage, read> morph: morphUniforms;
`
        : ""
}`
        : ""
}

struct MeshUniforms {
    world: mat4x4<f32>,
}
@group(1) @binding(${gpuDeformation ? 2 : 1}) var<uniform> mesh: MeshUniforms;


struct VertexInput {
${gpuVertexInputLines(["position", "normal", "tangent", "uv", "uv2", "color"])}${
        gpuDeformation
            ? `${gpuVertexInputLines(["joints", "weights", "joints1", "weights1"])}${
                  hasMorph
                      ? `    @builtin(vertex_index) vertexIndex: u32,
`
                      : ""
              }`
            : ""
    }${
        gpuInstancing
            ? `    @location(16) instanceColumn0: vec4<f32>,
    @location(17) instanceColumn1: vec4<f32>,
    @location(18) instanceColumn2: vec4<f32>,
    @location(19) instanceColumn3: vec4<f32>,
`
            : ""
    }};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) worldPosition: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) tangent: vec4<f32>,
    @location(3) uv: vec2<f32>,
    @location(4) localPosition: vec3<f32>,
    @location(5) uv2: vec2<f32>,
    @location(6) color: vec4<f32>,
    @location(7) bitangent: vec3<f32>,
};

${projected.helpers}

@vertex
fn mainVertex(input: VertexInput) -> VertexOutput {
${projected.body}
}
`;
}
