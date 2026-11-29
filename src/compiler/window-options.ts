import type { CompileOptions } from "./types.js";

/** The native window an entry opens: its compile options', or the defaults. */
export function compiledWindow(
    options: Pick<CompileOptions, "title" | "width" | "height">,
): { title: string; width: number; height: number } {
    return {
        title: options.title ?? "Babylon Lite Native",
        width: options.width ?? 1280,
        height: options.height ?? 720,
    };
}
