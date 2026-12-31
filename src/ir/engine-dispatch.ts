/**
 * Shared typed dispatch keys between engine reach (`src/ir/engine-reach.ts`)
 * and engine emission (`src/ir/emit-engine*.ts`): `StoreSpelling` kinds and
 * the handle-member / method / call / `in`-test dispatch keys both sides
 * inspect, owned in one place with compile-time exhaustiveness.
 */
import { inPlaceDeclaration } from "../cpp-in-place.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import type { standardDiffuseTexture } from "../compiler/assignments.js";
import type {
    SsaoRecord,
    SsaoRecordField,
} from "../compiler/intrinsics/ssao-options.js";
import type { PbrTextureSlot } from "../compiler/pbr-texture-slots.js";
import type { Feature } from "../compiler/types.js";
import type { UiAuthoredMarkupNode } from "../compiler/ui-authored-markup.js";
import type {
    UiMarkupElement,
    UiMarkupQuery,
} from "../compiler/ui-static-markup.js";
import { sanitizeCppIdentifier } from "../cpp-literals.js";
import type { RunTimePluginMember } from "./material-plugins.js";
import type { IrExpression, IrFunction } from "./model.js";

/** A member read answered by the runtime function `helper`, reaching `features`. */
const shaderRead = (helper: string, ...features: readonly Feature[]) => ({
    helper,
    features,
});
const declarationRead = (helper: string) =>
    shaderRead(helper, "material:shader-declaration-lists");
const slotMapRead = (helper: string) =>
    shaderRead(
        helper,
        "material:shader-declaration-lists",
        "material:shader-slot-maps",
    );

/**
 * A ShaderMaterial's own members, by the runtime function answering each off
 * its record (`undefined` for a material of another family).
 */
export const SHADER_MATERIAL_READS: ReadonlyMap<
    string,
    ReturnType<typeof shaderRead>
> = new Map([
    ["uniformDecls", declarationRead("shader_uniform_decls_value")],
    [
        "storageBufferDecls",
        declarationRead("shader_storage_buffer_decls_value"),
    ],
    ["samplerDecls", declarationRead("shader_sampler_decls_value")],
    ["attributes", declarationRead("shader_attributes_value")],
    ["vertexSource", declarationRead("shader_vertex_source_value")],
    ["fragmentSource", declarationRead("shader_fragment_source_value")],
    ["_uniformValues", slotMapRead("shader_uniform_slots_value")],
    ["_textureSlots", slotMapRead("shader_texture_slots_value")],
    ["_storageBufferSlots", slotMapRead("shader_storage_buffer_slots_value")],
    ["_uniformVersion", shaderRead("shader_uniform_version_value")],
    ["_resourceVersion", shaderRead("shader_resource_version_value")],
    ["_uboVersion", shaderRead("material_ubo_version_value")],
]);

/** What emission spells a recorded store from (`EngineReach.storeSpellings`). */
export type StoreSpelling =
    | {
          readonly kind: "diffuse-texture";
          readonly storage: Parameters<typeof standardDiffuseTexture>[0];
      }
    | { readonly kind: "receive-shadows"; readonly profiled: boolean }
    /**
     * A PBR texture prop's slot (`pbrTextureSlotProp`) on a loaded material;
     * with `view`, on any material, through its PBR view, a Standard record
     * ignoring it, as upstream.
     */
    | {
          readonly kind: "pbr-texture";
          readonly slot: PbrTextureSlot;
          readonly view?: true;
          readonly clear?: true;
      }
    /** A plain post-process effect's settable option, its parameter slot. */
    | { readonly kind: "post-process-param"; readonly slot: number }
    /** A host page's link's `href`, whatever the element's declared type. */
    | { readonly kind: "link-href" }
    /** A composite's scalar, through its generated accessor (`compositeScalarCpp`). */
    | {
          readonly kind: "composite-scalar";
          readonly compositeIndex: number;
      }
    /** A frozen system's column the run writes (`nodeParticleColumnWriteCpp`). */
    | {
          readonly kind: "particle-column";
          readonly set: number;
          readonly system: number;
          readonly column: string;
          readonly index: number;
      }
    /** A frozen system's live count or capacity, read whole (`FROZEN_PARTICLE_READS.countCpp`). */
    | {
          readonly kind: "particle-frozen-count";
          readonly set: number;
          readonly system: number;
          readonly field: "alive" | "capacity";
      }
    /** A frozen system's column element, its index read at run time (`FROZEN_PARTICLE_READS.columnCpp`). */
    | {
          readonly kind: "particle-frozen-column";
          readonly set: number;
          readonly system: number;
          readonly column: string;
      }
    /** A frozen system's sprite sheet the run stores (`frozenParticleSheetCpp`), its cell indices `indices`. */
    | {
          readonly kind: "particle-sheet";
          readonly set: number;
          readonly system: number;
          readonly width: number;
          readonly height: number;
          readonly indices: IrExpression;
      }
    /** A live pure-2D bridge's simulated count, read whole (`particleSprite2DAliveCpp`). */
    | {
          readonly kind: "particle-2d-alive";
          readonly request: number;
          readonly bridge: number;
      }
    /** A live pure-2D bridge's origin lane (`particleSprite2DOriginCpp`). */
    | {
          readonly kind: "particle-2d-origin";
          readonly request: number;
          readonly bridge: number;
          readonly axis: 0 | 1;
      }
    /** `Math.random`'s override where native sets draw from it, or the built-in generator back (`restore`). */
    | { readonly kind: "random-override"; readonly restore: boolean }
    /** A native node-particle set's system scalar (`NATIVE_NODE_PARTICLES.scalarCpp`). */
    | {
          readonly kind: "native-particle-scalar";
          readonly set: number;
          readonly system: number;
          readonly name: string;
      }
    /** A screen-space task's setting (`SCREEN_SPACE_TASK.setting`). */
    | {
          readonly kind: "screen-space-setting";
          readonly field: string;
          readonly value: "boolean" | "number";
      }
    /** An SSAO record's setting (`SSAO_RECORD_FIELDS`), read or stored. */
    | {
          readonly kind: "ssao-setting";
          readonly record: SsaoRecord;
          readonly field: SsaoRecordField;
      }
    /** An SSR task/reduced-resolution/composite setting, read or stored. */
    | {
          readonly kind: "ssr-setting";
          readonly field: string;
          readonly value: "boolean" | "number";
      }
    /** A volumetric fog or fog-extension setting, read or stored. */
    | {
          readonly kind: "volumetric-fog-setting";
          readonly field: string;
          readonly value: "boolean" | "number" | "color3";
      }
    /** A fog volume property, read or stored. */
    | {
          readonly kind: "fog-volume-setting";
          readonly field: string;
          readonly value:
              | "boolean"
              | "number"
              | "string"
              | "color3"
              | "vec3"
              | "distance-fade";
      }
    /**
     * An SSAO task's normal input: read, or stored as none, an attachment,
     * or a choice only run time makes between one and none.
     */
    | {
          readonly kind: "ssao-normal";
          readonly input: "read" | "none" | "attachment" | "choice";
      }
    /** A style declaration's store of a known value generation audits, audited. */
    | { readonly kind: "audited-style" }
    /** A glTF group's `mask` store of a mask generation folded. */
    | {
          readonly kind: "animation-group-mask";
          readonly names: readonly string[];
          readonly include: boolean;
      }
    /** A rect area light's `emissionTexture` store of the image `processAreaLightTexture` made. */
    | { readonly kind: "area-light-emission" }
    /** A glTF container's `entities`, its synthetic root alone (`gltfEntitiesSoleRoot`), read as a list. */
    | { readonly kind: "asset-entities" }
    /** A scene node's `name`, which the engine answers (`scene_node_name_value`). */
    | { readonly kind: "scene-node-name" }
    /** A scene node's `material`, which the engine answers (`scene_node_material_value`). */
    | { readonly kind: "scene-node-material" }
    /** A material store a recursive walk makes only on a mesh (`recursiveMeshWalkStore`), on that mesh (`scene_node_mesh`). */
    | { readonly kind: "walked-mesh-material" }
    /** The `entities` a proven recursive fill loops over (`recursiveMeshFlattenFill`): its list filled from the container's packaged walk (`walk`, `demandMeshWalk`) in the loop's place. */
    | { readonly kind: "mesh-walk-fill"; readonly walk: number }
    /** A tracked material's PBR layer field (`PBR_TRACKED_LAYER_FIELDS`), its record field. */
    | { readonly kind: "tracked-layer-field"; readonly field: string }
    /** A `Texture2D`'s UV transform property (`TEXTURE_UV_PROPERTIES`): its record field, and its value when generation settles it (`invertY`). */
    | {
          readonly kind: "texture-uv";
          readonly record: string;
          readonly known?: boolean;
      }
    /** A material's `plugins` list folded at generation: the signature or index its attach names (`recordMaterialPluginList`). */
    | {
          readonly kind: "material-plugins";
          readonly signature: number;
          readonly members: readonly RunTimePluginMember[];
          /** The list grows the material's own, whose members stay on the material. */
          readonly appended: boolean;
          /** The `folded-read`s the list was folded with, which the store checks. */
          readonly checked?: number;
      }
    /** A material's own `plugins` spread at the head of the list appended to it: its run-time members stay on the material. */
    | { readonly kind: "appended-plugins" }
    /** A read whose `value` generation composed the WGSL of the fold `fold` with: the run's is compared with it. */
    | {
          readonly kind: "folded-read";
          readonly fold: number;
          readonly value: number;
      }
    /** `setAttribute("style", known)`: its declarations, lowered at generation. */
    | { readonly kind: "style-attribute"; readonly declarations: string }
    /** An img's src store whose sources the reach packaged, its lowered source where generation knows it. */
    | { readonly kind: "image-source"; readonly literal?: string }
    /** A created `<style>` element's text: the statements that replace its rules with its sheet's. */
    | {
          readonly kind: "style-sheet";
          readonly statements: (
              engine: string,
              element: string,
          ) => readonly string[];
          /** The statements select the sheet by its once-evaluated text (`bbl_css`). */
          readonly dynamic?: true;
      }
    /** `registerScene` through the scene's default render task (`DEFAULT_TASK_SCENE_REGISTRATION`). */
    | { readonly kind: "default-task-scene-registration" }
    /**
     * A store of strings generation knows, lowered at generation (an
     * `innerHTML`'s markup, `lowerUiStaticMarkup`; a style's `cssText`,
     * `lowerUiAttributeLiteral`): each string it may store and its
     * lowering, the one its run stores chosen at run time where there are
     * several (`stringAlternatives`).
     */
    | {
          readonly kind: "lowered-alternatives";
          readonly alternatives: readonly LoweredAlternative[];
      }
    /**
     * An `innerHTML` store of flat markup (`uiMarkupForm`'s): its known
     * text lowered at generation with a hole for each run-time operand,
     * each operand's text escaped into its hole at run time
     * (`ui_escape_rml`).
     */
    | {
          readonly kind: "lowered-flat";
          /**
           * Whether it is a style's `cssText` (`lowerUiStyleTemplate`):
           * each operand's text joined in as it is, the element's style
           * attribute.
           */
          readonly style?: true;
          /** The lowering's fixed text and its holes, by operand order. */
          readonly chunks: readonly (string | number)[];
          readonly substitutions: readonly IrExpression[];
          /**
           * The operands that may hold markup of their own: where one does
           * at run time (`ui_holds_markup`), the store parses its own
           * chunks, those operands' markup included (`ui_set_inner_html`).
           */
          readonly parsed?: {
              readonly operands: readonly number[];
              readonly chunks: readonly (string | number)[];
          };
      }
    /**
     * An `innerHTML` store of markup creating form controls, which builds
     * retained elements (`spellAuthoredMarkup`): each markup it may store
     * and its element tree.
     */
    | {
          readonly kind: "authored-alternatives";
          readonly alternatives: readonly AuthoredAlternative[];
          /** The engine's link navigation, run before the first link (`linkNavigationInstallCpp`). */
          readonly linkNavigation: (engine: string) => string;
      }
    /** Dynamic querySelector selector alternatives (`stringAlternatives`). */
    | {
          readonly kind: "selector-alternatives";
          readonly alternatives: readonly string[];
      }
    /**
     * A query of an element's known markup: every element the markup, or
     * its alternatives, may hold, which `query` tests at run time.
     */
    | {
          readonly kind: "markup-query";
          readonly nodes: readonly UiMarkupElement[];
          readonly query: UiMarkupQuery;
      }
    /** A run-time fetch's packaged candidates, spelled over the URL it selects by (`packagedFetchCpp`). */
    | {
          readonly kind: "packaged-fetch";
          readonly cpp: (selected: string) => string;
      }
    /** `engine.msaaSamples` traced to the engine whose `createEngine` set it. */
    | {
          readonly kind: "engine-msaa-samples";
          readonly samples: 1 | 4;
      }
    /** Runtime HTML/SVG fragment parsed into retained child elements (`ui_set_inner_html`). */
    | { readonly kind: "runtime-inner-html" };

/** A query of an element's known markup (`StoreSpelling`). */
export type MarkupQuerySpelling = Extract<
    StoreSpelling,
    { kind: "markup-query" }
>;

/** A markup an `innerHTML` store may store, and the element tree it creates. */
export interface AuthoredAlternative {
    readonly source: string;
    readonly nodes: readonly UiAuthoredMarkupNode[];
}

/** A string a store may store, and its lowering. */
export interface LoweredAlternative {
    readonly source: string;
    readonly lowered: string;
}

/**
 * Exhaustive dispatch keys for `StoreSpelling["kind"]` shared by engine reach
 * and emission.
 */
export const STORE_SPELLING_KIND = {
    diffuseTexture: "diffuse-texture",
    receiveShadows: "receive-shadows",
    pbrTexture: "pbr-texture",
    postProcessParam: "post-process-param",
    linkHref: "link-href",
    compositeScalar: "composite-scalar",
    particleColumn: "particle-column",
    particleFrozenCount: "particle-frozen-count",
    particleFrozenColumn: "particle-frozen-column",
    particleSheet: "particle-sheet",
    particle2dAlive: "particle-2d-alive",
    particle2dOrigin: "particle-2d-origin",
    randomOverride: "random-override",
    nativeParticleScalar: "native-particle-scalar",
    screenSpaceSetting: "screen-space-setting",
    ssaoSetting: "ssao-setting",
    ssrSetting: "ssr-setting",
    volumetricFogSetting: "volumetric-fog-setting",
    fogVolumeSetting: "fog-volume-setting",
    ssaoNormal: "ssao-normal",
    auditedStyle: "audited-style",
    animationGroupMask: "animation-group-mask",
    areaLightEmission: "area-light-emission",
    assetEntities: "asset-entities",
    sceneNodeName: "scene-node-name",
    sceneNodeMaterial: "scene-node-material",
    walkedMeshMaterial: "walked-mesh-material",
    meshWalkFill: "mesh-walk-fill",
    trackedLayerField: "tracked-layer-field",
    textureUv: "texture-uv",
    materialPlugins: "material-plugins",
    appendedPlugins: "appended-plugins",
    foldedRead: "folded-read",
    styleAttribute: "style-attribute",
    imageSource: "image-source",
    styleSheet: "style-sheet",
    defaultTaskSceneRegistration: "default-task-scene-registration",
    loweredAlternatives: "lowered-alternatives",
    loweredFlat: "lowered-flat",
    authoredAlternatives: "authored-alternatives",
    markupQuery: "markup-query",
    selectorAlternatives: "selector-alternatives",
    packagedFetch: "packaged-fetch",
    engineMsaaSamples: "engine-msaa-samples",
    runtimeInnerHtml: "runtime-inner-html",
} as const satisfies Record<string, StoreSpelling["kind"]>;

// Compile-time check: every StoreSpelling["kind"] variant must appear in STORE_SPELLING_KIND.
type MissingStoreSpellingKind = Exclude<
    StoreSpelling["kind"],
    (typeof STORE_SPELLING_KIND)[keyof typeof STORE_SPELLING_KIND]
>;
const _assertStoreSpellingKindsExhaustive: readonly MissingStoreSpellingKind[] =
    [];
void _assertStoreSpellingKindsExhaustive;

/** Engine call names handled specially by both engine reach and engine emission. */
export const ENGINE_CALL_DISPATCH = {
    createEngine: "createEngine",
    registerScene: "registerScene",
    startEngine: "startEngine",
} as const;

/** `key in handle` tests recognized by both engine reach and engine emission. */
export const ENGINE_IN_TEST_DISPATCH = {
    thinInstances: {
        key: "thinInstances",
        feature: "scene:node-transforms",
    },
} as const;

/** Engine-object property names dispatched across both engine reach and engine emission. */
export const ENGINE_MEMBER_DISPATCH = {
    camera: "camera",
    canvas: "canvas",
    currentTime: "currentTime",
    diffuseTexture: "diffuseTexture",
    emissionTexture: "emissionTexture",
    enabled: "enabled",
    entities: "entities",
    executionEnabled: "executionEnabled",
    height: "height",
    id: "id",
    imageProcessing: "imageProcessing",
    includedOnlyMeshIds: "includedOnlyMeshIds",
    length: "length",
    lights: "lights",
    mask: "mask",
    material: "material",
    maxDevicePixelRatio: "maxDevicePixelRatio",
    msaaSamples: "msaaSamples",
    name: "name",
    parent: "parent",
    plugins: "plugins",
    position: "position",
    positionPx: "positionPx",
    receiveShadows: "receiveShadows",
    renderOrder: "renderOrder",
    runs: "runs",
    sampler: "sampler",
    shadowGenerator: "shadowGenerator",
    target: "target",
    texture: "texture",
    toneMapping: "toneMapping",
    toneMappingEnabled: "toneMappingEnabled",
    value: "value",
    view: "view",
    viewport: "viewport",
    width: "width",
} as const;

/** Engine-object method names dispatched across both engine reach and engine emission. */
export const ENGINE_METHOD_DISPATCH = {
    addEventListener: "addEventListener",
    createSampler: "createSampler",
    createView: "createView",
    disable: "disable",
    removeEventListener: "removeEventListener",
    set: "set",
    setInstances: "setInstances",
    updateData: "updateData",
    updateUniforms: "updateUniforms",
} as const;

/** Whether `handle` is one of the scene-node handle kinds (`mesh`, `transform-node`, `scene-node`). */
export function isSceneNodeHandle(
    handle: EngineObjectKind | undefined,
): handle is "mesh" | "transform-node" | "scene-node" {
    return (
        handle === "mesh" ||
        handle === "transform-node" ||
        handle === "scene-node"
    );
}

/** The thread-local `bbl::StoredEngine` handle holding the program's engine. */
export const STORED_ENGINE_HANDLE_CPP = "stored_engine";

/** The program's engine through its stored engine, which any function reaches once the engine is created. */
export const STORED_ENGINE_CPP = `(*${STORED_ENGINE_HANDLE_CPP})`;

/**
 * The scope answering the dynamic reads of `engine`'s objects held as values, an element's URLs
 * against the document's (`documentUrlCpp`); `slot` is the stored handle it resets as it ends.
 */
export function installEngineReadsCpp(
    engine: string,
    documentUrl: string,
    slot?: string,
): string {
    return `bbl::ir::install_engine_object_reads(${[
        engine,
        `[] { return std::string(${documentUrl}); }`,
        ...(slot ? [slot] : []),
    ].join(", ")})`;
}

/** The C++ name of a program function, in `bbl_program`. */
export function functionCppName(fn: IrFunction): string {
    return `f${fn.id}_${sanitizeCppIdentifier(fn.name) || "anonymous"}`;
}

/** Structured declaration options for `evaluatedOnceCpp`. */
interface EvaluatedOnceOptions {
    /** Storage that keeps its value: bind by `const T&`. */
    readonly unchanging?: boolean;
    /** Prefix `[[maybe_unused]]` on the declaration. */
    readonly maybeUnused?: boolean;
    /** Qualify the declared binding as `const`. */
    readonly isConst?: boolean;
    /** `cpp` names a C++ variable: copy via `bbl::ir::read_now(cpp)`. */
    readonly copyVariable?: boolean;
}

/**
 * `name`, declared as `type`, holding `cpp` evaluated once: by reference
 * where `cpp` names storage that keeps its value (`unchanging`); a local
 * that may change before `name`'s last use, copied as read
 * (`bbl::ir::read_now`); another value, as it is.
 */
export function evaluatedOnceCpp(
    type: string,
    name: string,
    cpp: string,
    options: EvaluatedOnceOptions = {},
): string {
    const attribute = options.maybeUnused ? "[[maybe_unused]] " : "";
    if (options.unchanging)
        return options.isConst || type !== "auto"
            ? `${attribute}const ${type}& ${name} = ${cpp};`
            : `${attribute}auto& ${name} = ${cpp};`;
    const qualifier = options.isConst ? "const " : "";
    const declared = inPlaceDeclaration(cpp);
    if (declared)
        return `${declared.run ? `${declared.run} ` : ""}${attribute}${qualifier}${type === "auto" ? declared.type : type} ${name} = ${declared.value};`;
    return options.copyVariable
        ? `${attribute}${qualifier}${type} ${name} = bbl::ir::read_now(${cpp});`
        : `${attribute}${qualifier}${type} ${name} = ${cpp};`;
}
