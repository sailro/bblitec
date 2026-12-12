export type HandleKind =
    | "custom-event"
    | "task"
    | "dom-event"
    | "dom-event-identity"
    | "worker-media-query"
    | "worker-mutation-observer"
    | "message-port"
    | "message-channel"
    | "transferable"
    | AudioHandleKind
    | "engine"
    | "asset"
    | "effect-wrapper"
    | "gpu-device"
    | "gpu-texture"
    | "gpu-texture-view"
    | "gpu-sampler"
    | "device-recovery"
    | "cube-texture"
    | "depth-pyramid"
    | "ssr-reduced-resolution"
    | "volumetric-fog"
    | "volumetric-fog-self-shadow"
    | "volumetric-fog-environment-ambient"
    | "volumetric-fog-far-field"
    | "volumetric-fog-shadow-controls"
    | "fog-volume"
    | "linear-scene-tasks"
    | "light-cookie"
    | "gpu-environment"
    | "procedural-sky-environment"
    | "gaussian-splat-stream"
    | "navigation"
    | "mesh-lod-asset"
    | "mesh-lod-instance"
    | "mesh-lod-metadata"
    | "mesh-lod-diagnostics"
    | "splat-stream-stats"
    | "gaussian-point-splatting"
    | "gaussian-point-splatting-progress"
    | "splat-voxel-collision"
    | "node-input"
    | "text-data"
    | "text-renderable"
    | "text-layer"
    | "text-renderer"
    | "text-run"
    | "text-run-ref"
    | "picking-info"
    | "offscreen-canvas"
    | "mesh"
    | "animation-group"
    | "vat-bake"
    | "flow-graph"
    | "flow-graph-runtime"
    | "audio-buffer"
    | "audio-engine"
    | "audio-engine-media-stream"
    | "audio-source"
    | "static-sound"
    | "audio-bus"
    | "sound-buffer"
    | "streaming-sound"
    | "audio-element"
    | "audio-context"
    | "camera"
    | "camera-ortho"
    | "property-animation-group"
    | "morph-targets"
    | "ui-element"
    | "utility-layer"
    | "pointer-drag"
    | "gamepad"
    | "gamepad-button"
    | "touch"
    | "scene"
    | "render-target"
    | "render-target-texture"
    | "transmission-grab"
    | "scene-node"
    | "light"
    | "clustered-light"
    | "clustered-light-container"
    | "shadow-generator"
    | "shadow-generator-config"
    | "hierarchy-instance-pool"
    | "thin-instance-pool"
    | "storage-buffer"
    | "compute-storage-texture"
    | "compute-texture-resource"
    | "compute-sampler"
    | "video"
    | "external-texture"
    | "compute-binding-decl"
    | "compute-binding-set"
    | "compute-shader"
    | "compute-dispatch"
    | "compute-task"
    | "compute-one-shot"
    | "compute-uniform-arena"
    | "compute-uniform-writer"
    | "compute-uniform-layout"
    | "uniform-buffer"
    | "material"
    | "physics-world"
    | "physics-native-body"
    | "physics-module"
    | "physics-thin-context"
    | "physics-body-list"
    | "physics-body"
    | "physics-constraint"
    | "physics-aggregate"
    | "physics-viewer"
    | "physics-character-controller"
    | "physics-shape"
    | "billboard-sprite"
    | "billboard-system"
    | "sprite-layer"
    | "sprite-atlas"
    | "sprite-custom-shader"
    | "billboard-custom-shader"
    | "splat-mesh"
    | "texture"
    | "transform-node"
    | "skeleton"
    | "scene-skeleton"
    | "bone"
    | "navigation-obstacle";
type AudioHandleKind =
    "audio-node" | "audio-param" | "media-stream" | "media-stream-track";
export type { TypedArrayKind } from "../../typed-array-classes.js";
/** DOM interfaces with no native instance (`bblite/pal_media_stream.hpp`). */
const UNINHABITED_DOM_OBJECTS = ["MediaRecorder", "BlobEvent"] as const;

interface DataKinds {
    "module-namespace": { kind: "module-namespace"; module: string };
    undefined: { kind: "undefined" };
    null: { kind: "null" };
    error: { kind: "error" };
    file: { kind: "file" };
    blob: { kind: "blob" };
    "file-list": { kind: "file-list" };
    "event-target": { kind: "event-target" };
    "uninhabited-object": {
        kind: "uninhabited-object";
        name: (typeof UNINHABITED_DOM_OBJECTS)[number];
    };
    "http-response": { kind: "http-response" };
    /** A response's Headers object (`js_fetch` headers). */
    "http-headers": { kind: "http-headers" };
    /** A `ReadableStream<Uint8Array>`: a response body. */
    "byte-stream": { kind: "byte-stream" };
    /** A byte stream's `ReadableStreamDefaultReader<Uint8Array>`. */
    "byte-stream-reader": { kind: "byte-stream-reader" };
    /** A byte reader's `read()` result: `{ done, value }`. */
    "byte-read-result": { kind: "byte-read-result" };
    /** A CompressionStream or DecompressionStream: a byte transform's readable side. */
    "byte-transform-stream": { kind: "byte-transform-stream" };
    "abort-controller": { kind: "abort-controller" };
    "abort-signal": { kind: "abort-signal" };
    /** A program source's `ReadableStreamDefaultController` (`pal::BodyStreamController`). */
    "byte-stream-controller": { kind: "byte-stream-controller" };
    /** A fetch's `RequestInit` as the web platform seam carries it (`web_platform::RequestInit`). */
    "request-init": { kind: "request-init" };
    /** A WHATWG URL object. */
    url: { kind: "url" };
    /** A decoded ImageBitmap. */
    "image-bitmap": { kind: "image-bitmap" };
    /** An OffscreenCanvas's 2D context, held as its canvas (`bblite/pal_canvas.hpp`). */
    "offscreen-canvas-2d": { kind: "offscreen-canvas-2d" };
    /** A DOMRect an element's `getBoundingClientRect` measured (`dom-rects.ts`). */
    "dom-rect": { kind: "dom-rect" };
    /** A 2D DOMMatrix, read only (`dom-geometry.ts`). */
    "dom-matrix": { kind: "dom-matrix" };
    /** A DOMPoint (`dom-geometry.ts`). */
    "dom-point": { kind: "dom-point" };
    gpu: { kind: "gpu" };
    "gpu-adapter": { kind: "gpu-adapter" };
    "gpu-adapter-info": { kind: "gpu-adapter-info" };
    /** A requestIdleCallback callback's IdleDeadline (`bblite/pal_idle_callbacks.hpp`). */
    "idle-deadline": { kind: "idle-deadline" };
    /** `indexedDB` (`bblite/js_indexed_db.hpp`). */
    "idb-factory": { kind: "idb-factory" };
    /** An `IDBOpenDBRequest`. */
    "idb-open-request": { kind: "idb-open-request" };
    /** A get, put or delete `IDBRequest`: its result is a dynamic value. */
    "idb-request": { kind: "idb-request" };
    /** An openCursor `IDBRequest`: its result is a cursor or null. */
    "idb-cursor-request": { kind: "idb-cursor-request" };
    /** An `IDBDatabase` connection. */
    "idb-database": { kind: "idb-database" };
    /** An `IDBTransaction`. */
    "idb-transaction": { kind: "idb-transaction" };
    /** An `IDBObjectStore` of a transaction. */
    "idb-object-store": { kind: "idb-object-store" };
    /** An `IDBCursorWithValue`. */
    "idb-cursor": { kind: "idb-cursor" };
    /** A `DOMStringList` (`objectStoreNames`). */
    "dom-string-list": { kind: "dom-string-list" };
    "search-params": { kind: "search-params" };
    promise: { kind: "promise"; result?: DataType };
    "weak-ref": { kind: "weak-ref"; target: DataType };
    storage: { kind: "storage" };
    date: { kind: "date" };
    regexp: { kind: "regexp" };
    "date-time-format": { kind: "date-time-format" };
    "text-decoder": { kind: "text-decoder" };
    "text-encoder": { kind: "text-encoder" };
    collator: { kind: "collator" };
    "number-format": { kind: "number-format" };
    "plural-rules": { kind: "plural-rules" };
    "list-format": { kind: "list-format" };
    number: {
        kind: "number";
    };
    /** An ECMAScript Symbol: a unique identity with a description. */
    symbol: { kind: "symbol" };
    /** An arbitrary-precision ECMAScript BigInt. */
    bigint: { kind: "bigint" };
    /** A prototype object `Object.getPrototypeOf` answers with: an identity, compared. */
    prototype: { kind: "prototype" };
    /** BigInt64Array and BigUint64Array: 64-bit elements read as BigInts. */
    i64array: { kind: "i64array" };
    u64array: { kind: "u64array" };
    "weak-key": { kind: "weak-key" };
    boolean: {
        kind: "boolean";
    };
    arraybuffer: {
        kind: "arraybuffer";
    };
    dataview: {
        kind: "dataview";
    };
    bufferview: {
        kind: "bufferview";
    };
    numberindex: {
        kind: "numberindex";
    };
    "platform-event": {
        kind: "platform-event";
        event: "event" | "mouse" | "keyboard" | "error" | "rejection";
    };
    string: {
        kind: "string";
    };
    handle: {
        kind: "handle";
        handle: HandleKind;
        /** The stored resource carries its proved engine owner beside the handle. */
        ownedEngine?: true;
    };
    function: {
        kind: "function";
        parameters: DataType[];
        /** Checked source contract for callback flow; not part of its native ABI. */
        signatureSite?: string;
        /** Owned table of the reached concrete signatures of a generic callable. */
        generic?: string;
        /** Native parameter index of the final, freshly packed rest array. */
        restParameter?: number;
        result?: DataType;
        /** The represented callable's source completion is provably undefined. */
        undefinedCompletion?: true;
        /** A synchronous completion cannot be a Promise or other thenable. */
        nonThenableCompletion?: true;
        /** The concrete body completes with undefined after awaiting its result. */
        awaitedUndefinedCompletion?: true;
        /** Each call returns a new array no other reference holds (a claimed, proven slot). */
        freshCompletion?: true;
        /**
         * The container this function is stored in observes its JavaScript
         * identity -- a Set membership, a Map key. Such a value carries the
         * identity of the declaration it was materialized from so `delete`
         * and a duplicate `add` answer the way the source does.
         */
        identity?: true;
        /**
         * Source parameters whose type is void/never and therefore have no
         * native argument. Their expressions are still validated at calls; no
         * placeholder runtime value is invented.
         */
        erasedParameters?: number[];
        /** Native parameter positions which accept an omitted source argument. */
        optionalParameters?: number[];
        /**
         * Source sites for parameters whose bodies can demand nullish tags
         * or a retained resource owner (empty for other parameters).
         * Not part of the signature's identity.
         */
        parameterSites?: readonly string[];
    };
    struct: {
        kind: "struct";
        name: string;
    };
    enum: {
        kind: "enum";
        name: string;
    };
    json: {
        kind: "json";
    };
    optional: {
        kind: "optional";
        /** The absent state is known to be undefined, including resized tuple lanes. */
        undefinedOnly?: true;
        inner: DataType;
    };
    /**
     * Storage telling JavaScript's two absent values apart: `undefined`
     * until defined, then `inner`, whose own empty state is `null`. Chosen
     * per source storage only where the program observes the difference;
     * reads expose `inner` with that state as `Value.slotFoundCpp`.
     */
    tagged: {
        kind: "tagged";
        inner: DataType;
    };
    union: {
        kind: "union";
        members: DataType[];
    };
    vector: {
        kind: "vector";
        element: DataType;
    };
    arguments: {
        kind: "arguments";
        element: DataType;
    };
    map: {
        kind: "map";
        /** Erased object identity, with concrete ownership proven at each key sink. */
        weak?: true;
        /** Source object index signature; a JavaScript Map has no enumerable entries. */
        dictionary?: true;
        key: DataType;
        value: DataType;
    };
    set: {
        kind: "set";
        /** A WeakSet: the same strong set storage, told apart by `instanceof`. */
        weak?: true;
        element: DataType;
    };
    iterator: {
        kind: "iterator";
        element: DataType;
        asynchronous?: true;
        traced?: true;
    };
    /**
     * A stored `Iterable<T>`: each iteration opens its source's iterator,
     * so an Array, Set or Map source is iterated afresh and an iterator
     * source continues from its position.
     */
    iterable: {
        kind: "iterable";
        element: DataType;
    };
    span: {
        kind: "span";
        element: DataType;
    };
    tuple: {
        kind: "tuple";
        arity: number;
    };
    product: {
        kind: "product";
        elements: DataType[];
    };
    enummap: {
        kind: "enummap";
        enumName: string;
        element: DataType;
    };
    table: {
        kind: "table";
        dimensions: number[];
    };
    u8array: {
        kind: "u8array";
    };
    i8array: { kind: "i8array" };
    f64array: {
        kind: "f64array";
    };
    f32array: {
        kind: "f32array";
    };
    u16array: {
        kind: "u16array";
    };
    i16array: {
        kind: "i16array";
    };
    u32array: {
        kind: "u32array";
    };
    u8clampedarray: {
        kind: "u8clampedarray";
    };
    i32array: {
        kind: "i32array";
    };
}
type DataKind = keyof DataKinds;
/** The mapped union preserves the correlation between a kind and its payload. */
export type DataType<K extends DataKind = DataKind> = {
    [P in K]: DataKinds[P] & {
        kind: P;
    };
}[K];
