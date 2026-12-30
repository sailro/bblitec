import { sharedPinnedContext } from "../lowering/context.js";
import { lowerSurfaceResize } from "../lowering/surface-resize.js";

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

/** What `bbl::install_surface_resize` installs of `resize`, the lowered `resizeSurface`: its surface's and an auxiliary canvas's. */
export function surfaceResizeCpp(resize: string): string {
    return `&${resize}, &${resize}_auxiliary`;
}
