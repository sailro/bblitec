import type { LoweringServices } from "./lowering-services.js";
import { sharedPinnedContext } from "../lowering/context.js";
import { lowerSurfaceResize } from "../lowering/surface-resize.js";

/** The lowered `resizeSurface` every application-realm engine installs. */
export function surfaceResizeFunction(
    context: Pick<LoweringServices, "nativeEmission">,
): string {
    return context.nativeEmission.lowerOnce(
        "resize_surface",
        lowerResizeSurface,
    );
}

/** The pin's `resizeSurface` lowered as the native function `name` (and its `_auxiliary`). */
export function lowerResizeSurface(name: string): {
    prototype: string;
    lines: string[];
} {
    return lowerSurfaceResize(sharedPinnedContext(), name);
}

/** `engine.maxDevicePixelRatio`, the cap its surface resize reads. */
export function surfaceMaxPixelRatioCpp(engine: string): string {
    return `bbl::surface_max_device_pixel_ratio(${engine})`;
}

/** `engine.maxDevicePixelRatio = cap` in an application realm: the cap stored, the surface resized by `resize` (`lowerResizeSurface`). */
export function surfaceMaxPixelRatioStoreCpp(
    engine: string,
    cap: string,
    resize: string,
): string {
    return `bbl::set_surface_max_device_pixel_ratio(${engine}, ${cap}, &${resize})`;
}

/**
 * A realm engine's surface resize installed (`resize`, the lowered
 * `resizeSurface`), as a statement: the pin's `createEngine` resizes its
 * surface once, and every frame head and cap write runs the same resize.
 */
export function surfaceResizeInstallCpp(
    engine: string,
    resize: string,
): string {
    return `bbl::install_surface_resize(*${engine}, &${resize}, &${resize}_auxiliary);`;
}
