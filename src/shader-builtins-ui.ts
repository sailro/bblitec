/**
 * The retained-UI recorder's draw module on Dawn: one vertex stage and the
 * colour and textured fragments, over the screen block (group 0) and the
 * texture pair (group 1). SDL_GPU draws the same geometry through RmlUi's
 * own compiled shaders; deploying this module gives Dawn its `.slots`
 * sidecars, from which it lays the two groups out.
 */
export function uiDrawWgsl(): string {
    return `struct Screen {
    size: vec2<f32>,
    padding: vec2<f32>,
};

@group(0) @binding(0) var<uniform> screen: Screen;
@group(1) @binding(0) var ui_texture: texture_2d<f32>;
@group(1) @binding(1) var ui_sampler: sampler;

struct VertexInput {
    @location(0) position: vec2<f32>,
    @location(1) color: vec4<f32>,
    @location(2) uv: vec2<f32>,
};

struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec4<f32>,
    @location(1) uv: vec2<f32>,
};

@vertex
fn vs(input: VertexInput) -> VertexOutput {
    var output: VertexOutput;
    output.position = vec4<f32>(
        input.position.x * 2.0 / screen.size.x - 1.0,
        1.0 - input.position.y * 2.0 / screen.size.y,
        0.0,
        1.0);
    output.color = input.color;
    output.uv = input.uv;
    return output;
}

@fragment
fn fs_color(input: VertexOutput) -> @location(0) vec4<f32> {
    return input.color;
}

@fragment
fn fs_texture(input: VertexOutput) -> @location(0) vec4<f32> {
    return input.color * textureSample(ui_texture, ui_sampler, input.uv);
}
`;
}

/** Native retained-UI image operations. One WGSL module serves both GPU backends. */
export function uiFilterFragmentWgsl(): string {
    return `@group(2) @binding(0) var sourceTexture: texture_2d<f32>;
@group(2) @binding(1) var sourceSampler: sampler;
@group(2) @binding(2) var secondaryTexture: texture_2d<f32>;
@group(2) @binding(3) var secondarySampler: sampler;
struct Filter {
    rows: array<vec4<f32>, 4>,
    offset: vec4<f32>,
    parameters: vec4<f32>,
    color: vec4<f32>,
    weights: array<vec4<f32>, 5>,
    uvScale: vec4<f32>,
};
@group(3) @binding(0) var<uniform> effect: Filter;
struct FragmentInput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};
fn clampBackingUv(uv: vec2<f32>, backingSize: vec2<f32>, scale: vec2<f32>) -> vec2<f32> {
    let halfTexel = vec2<f32>(0.5) / backingSize;
    return clamp(uv * scale, halfTexel, max(halfTexel, scale - halfTexel));
}
fn sampleSourceEdge(uv: vec2<f32>, clampEdge: bool) -> vec4<f32> {
    var sampleUv = uv;
    if (clampEdge) {
        sampleUv = clamp(sampleUv, vec2<f32>(0.0), vec2<f32>(1.0));
    } else if (any(sampleUv < vec2<f32>(0.0)) || any(sampleUv > vec2<f32>(1.0))) {
        return vec4<f32>(0.0);
    }
    let backingSize = vec2<f32>(textureDimensions(sourceTexture));
    let clamped = clampBackingUv(sampleUv, backingSize, effect.uvScale.xy);
    return textureSampleLevel(sourceTexture, sourceSampler, clamped, 0.0);
}
fn sampleSource(uv: vec2<f32>) -> vec4<f32> {
    return sampleSourceEdge(uv, false);
}
@fragment
fn mainFragment(input: FragmentInput) -> @location(0) vec4<f32> {
    let mode = u32(effect.parameters.x);
    let source = sampleSource(input.uv);
    if (mode == 1u) {
        let straight = vec4<f32>(source.rgb / max(source.a, 0.0000001), source.a);
        let transformed = clamp(vec4<f32>(dot(effect.rows[0], straight), dot(effect.rows[1], straight),
            dot(effect.rows[2], straight), dot(effect.rows[3], straight)) + effect.offset, vec4<f32>(0.0), vec4<f32>(1.0));
        return vec4<f32>(transformed.rgb * transformed.a, transformed.a);
    }
    if (mode == 2u || mode == 3u) {
        let size = vec2<f32>(textureDimensions(sourceTexture)) * effect.uvScale.xy;
        var sum = vec4<f32>(0.0);
        let radius = i32(effect.parameters.y);
        let clampEdge = effect.parameters.z > 0.5;
        for (var tap = -radius; tap <= radius; tap++) {
            let index = u32(abs(tap));
            let weight = effect.weights[index / 4u][index % 4u];
            if (weight == 0.0) { continue; }
            let delta = select(vec2<f32>(0.0, f32(tap) / size.y), vec2<f32>(f32(tap) / size.x, 0.0), mode == 2u);
            sum += sampleSourceEdge(input.uv + delta, clampEdge) * weight;
        }
        return sum;
    }
    if (mode == 4u) {
        // Linear sampling clamps at the logical layer edge. Weight the footprint inside
        // the layer so the missing texels of a fractional shadow are transparent.
        let backingSize = vec2<f32>(textureDimensions(sourceTexture));
        let size = backingSize * effect.uvScale.xy;
        let point = input.uv * size - effect.parameters.zw;
        let coverage = clamp(min(point, size - point) + vec2<f32>(0.5), vec2<f32>(0.0), vec2<f32>(1.0));
        let clamped = clampBackingUv(point / size, backingSize, effect.uvScale.xy);
        let alpha = textureSampleLevel(sourceTexture, sourceSampler, clamped, 0.0).a;
        return effect.color * (alpha * coverage.x * coverage.y);
    }
    if (mode == 5u || mode == 6u) {
        let secondarySize = vec2<f32>(textureDimensions(secondaryTexture));
        let clamped2 = clampBackingUv(input.uv, secondarySize, effect.uvScale.zw);
        let dst = textureSampleLevel(secondaryTexture, secondarySampler, clamped2, 0.0);
        if (mode == 5u) { return source + dst * (1.0 - source.a); }
        // Premultiplied difference before the final source-over draw.
        let overlap = abs(source.rgb * dst.a - dst.rgb * source.a);
        return vec4<f32>(source.rgb * (1.0 - dst.a) + overlap, source.a);
    }
    return source;
}
`;
}
