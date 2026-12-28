import type { CameraLowerer } from "../src/lowering/camera-lowerer.js";

/** The ArcRotate camera's generated units as one: its factory after the camera math it calls. */
export function lowerArcRotateUnit(lowerer: CameraLowerer): {
    readonly header: string;
    readonly source: string;
} {
    const math = lowerer.lowerCameraMath();
    return {
        header: math.header,
        source: `${math.source}\n${lowerer.lowerArcRotateOnlyFactory().source}`,
    };
}
