// A ShaderMaterial's built fields, read at generation, and the material
// views derived from them.
//
// The pin's `createShaderMaterial` builds `vertexSource`, `fragmentSource`,
// `uniformDecls`, `samplerDecls` and `storageBufferDecls` from its options,
// so a material whose shader variant generation knows reads each as the
// plain data the pin builds from that variant's options. Its slot maps
// (`_uniformValues`, `_textureSlots`, `_storageBufferSlots`) hold the
// values and resources bound at run time: a read copies the slot objects,
// which keep their identity, and a view given maps of its own slots by
// `Object.defineProperties` installs them (`install_shader_view_slots`).
//
// `createMaterialView(source, { features: 0 })` is an object inheriting the
// source. A program property an `Object.defineProperty` or
// `Object.defineProperties` statement redefines on it makes the view draw
// another program: compiled once per variant the source may have, from
// that variant's options with the redefinitions over them, and selected at
// run time from the view's variant (`derived_shader_variant_<site>`). The
// view keeps the source's slots, so a redefinition keeps the uniforms,
// samplers and storage buffers its source declares, and its program takes
// no uniform defaults (`viewProgramFact`).
import ts from "typescript";
import type { Value } from "./types.js";

/** A `createMaterialView` over a ShaderMaterial. */
export interface ShaderMaterialView {
    /** The source material as the view read it. */
    readonly source: Value;
    /** The declaration of the binding naming the source, when nothing rebinds it. */
    readonly sourceName?: ts.Identifier;
    /** Each program the view may draw, by variant name, to the source variant it derives from. */
    readonly programs: ReadonlyMap<string, string>;
    /** The programs the view was declared with, before any definition. */
    readonly declared: ReadonlyMap<string, string>;
    /** The programs each definition statement left the view with. */
    readonly defined: ReadonlyMap<ts.Statement, ReadonlyMap<string, string>>;
    /**
     * The source's variant is the run time's, so a program is selected
     * from the view's variant even where one variant is created.
     */
    readonly runtimeSource?: true;
}






















