import { isUiTreeRead } from "./properties.js";
import { UiStyleLowering } from "./ui-style-lowering.js";
import {
    DEGRADED_UI_STYLE_PROPERTIES,
    INERT_UI_STYLE_PROPERTIES,
    PROJECTED_UI_STYLE_PROPERTIES,
    UI_LOWERED_STYLE_VALUES,
    UI_SHORTHAND_RESETS,
    auditsUiStyleValue,
    cssPropertyName,
    cssStylePropertyName,
    isCustomStyleProperty,
    nativeUiStyleProperty,
    uiBackgroundShorthandCpp,
    uiRemoveStylePropertyCpp,
    uiSetStylePropertyCpp,
} from "./ui-style-properties.js";
import {
    UI_IDL_ATTRIBUTES,
    UI_REFLECTED_ATTRIBUTES,
    type UiIdlAttribute,
    type UiReflectedAttribute,
    uiAppendChildCpp,
    uiAppendTextCpp,
    uiCreateElementCpp,
    uiDatasetAttribute,
    opensCanvasReadyGate,
    uiDocumentRootCpp,
    uiElementTagRefusal,
    uiSetAttributeCpp,
    uiSetDeclaredAttributeCpp,
    uiSetTextCpp,
    uiPrimaryCanvasCpp,
    UPDATE_WINDOW_DOCUMENT_CPP,
    WINDOW_DOCUMENT_ENGINE_CPP,
} from "./ui-operations.js";
import { numberConstantValue } from "./number-intrinsics.js";
import {
    inVideoProducer,
    programBakesVideos,
} from "./executed-video-function.js";
import {
    contextCanvas,
    isStringValue,
    optionalPresentCpp,
    presenceFlagCpp,
    valueForKind,
} from "./types.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { deploymentDocumentUrl, deploymentUrl } from "./deployment.js";
import {
    emissionArray,
    EmissionSet,
    EmissionMap,
    EmissionWeakMap,
    journaled,
    writable,
} from "./emission-transaction.js";
import ts from "typescript";
import { doubleLiteral } from "../cpp-literals.js";
import {
    deferredUiStyleCapability,
    visitUiStyleSheetDeclarations,
} from "../deferred-ui-style.js";
import { UI_BORDER_IMAGE_LONGHANDS } from "../ui-border-image.js";
import {
    parseHtmlFragment,
    parseHtmlFragments,
    type HtmlFragmentNode,
} from "../host-page-parser.js";
import {
    supportedUiSvgKeyword,
    supportedUiSvgPaint,
} from "../ui-svg-presentation.js";
import { pinCpp } from "./evaluation-order.js";
import { stripUiCssComments } from "../ui-css-syntax.js";
import { documentLookupId } from "../ui-selector.js";
import { nativeHostUiElements } from "./types.js";
import { validateFileAccept } from "./browser-file.js";
import { CompileError } from "./compile-error.js";
import {
    documentEngine,
    documentUrlCpp,
    linkNavigationCpp,
} from "./window-events.js";
import {
    elementDomHandlerFamily,
    emitDomEventHandler,
    eventHandlerResult,
    pinDetached,
    resourceLoadEvent,
} from "./dom-listeners.js";
import {
    elementInterfaceTag,
    isCanvasSurfaceWrite,
    picksElementMembers,
    eventTargetCpp,
    isDocumentReceiver,
    isDomReceiver,
} from "./dom-targets.js";
import {
    documentAssetSource,
    registerUiImageAsset,
    resolveBundledAsset,
} from "./assets.js";
import { packagedUrlAssets, readablePackagedAsset } from "./static-fetch.js";
import {
    canvasContextIds,
    engineCanvasIds,
    implicitEngineCanvasIds,
    isImplicitPrimaryCanvasLookup,
    primaryCanvasIds,
} from "./browser-erasure.js";
import type { DataType } from "./data-types.js";
import type { LoweringServices } from "./lowering-services.js";
import {
    declaredInDomLibrary,
    declaredSymbol,
    calledDeclaration,
    namedMember,
    type NamedMember,
    isLibraryStatic,
    libraryName,
} from "./symbols.js";
import { observesDatasetFields } from "./canvas-instrumentation.js";
import {
    uiMarkupSplit,
    uiMarkupText,
    uiMarkupValueShapes,
    type UiMarkupShape,
} from "./ui-markup-values.js";
import {
    createsFormControls,
    isUiMetadataAttribute,
    parseAuthoredMarkup,
    parseAuthoredSvgMarkup,
    RETAINED_INPUT_TYPES,
    svgContentDocument,
    type UiAuthoredMarkupNode,
} from "./ui-authored-markup.js";
import {
    argumentAt,
    isOperandSelection,
    valueClassOfString,
    valueOperands,
    yieldedOperands,
    writeSites,
    writeSiteOf,
    accessKey,
    isMemberAccess,
} from "./syntax.js";
import { stringConcatPart } from "./expressions.js";
import { isJsonValue } from "./json-bridge.js";
import { stringDomain } from "./string-domain.js";
import type { NativeHostUiNode, Value } from "./types.js";
import {
    dataTypeMayHoldUiElement,
    typeMayMapToUiElement,
} from "./ui-element-analysis.js";
import {
    presentMembers,
    valueKindOf,
    callSignatures,
    unionMembers,
} from "./type-facts.js";
import { knownCondition } from "./values/model.js";
import { urlFilePath } from "../asset-source.js";

/**
 * What a store into a retained element writes: an assignment's right side
 * (`site`), or a value already evaluated (an `Object.assign` source's own
 * property) reported at that source, as `uiStringCpp` takes them.
 */
export interface UiAssigned {
    readonly site: ts.Expression;
    readonly value?: Value;
}

interface UiStaticMarkupNode {
    id: number;
    tag: string;
    classes: ReadonlySet<string>;
    attributes: ReadonlyMap<string, string>;
    children: UiStaticMarkupNode[];
}

type UiMarkupPart =
    | string
    | { kind: "text"; expression: ts.Expression }
    | UiStoredMarkup
    | UiMarkupBranching;

/**
 * A stored markup value: one of its authored shapes, chosen at run time by
 * the fixed fragments the string holds. `value` is the snapshot a branch
 * that settled the shape reads again.
 */
interface UiStoredMarkup {
    kind: "stored";
    expression: ts.Expression;
    shapes: readonly UiMarkupShape[];
    value?: string;
}

/** A condition's two continuations, or a runtime text equal to one of closed authored texts. */
type UiMarkupBranching =
    | {
          kind: "choice";
          condition: ts.Expression;
          yes: UiMarkupPart[];
          no: UiMarkupPart[];
      }
    | {
          kind: "selected";
          expression: ts.Expression;
          alternatives: readonly string[];
      };

/** The closed markups each part of one innerHTML value holds, read once per lowering. */
type UiMarkupDomains = Map<ts.Node, readonly string[] | undefined>;

/** The parts each branch of `part` continues with. */
function uiMarkupBranches(
    part: UiMarkupBranching | UiStoredMarkup,
): UiMarkupPart[][] {
    if (part.kind === "stored")
        return part.shapes.map((shape) => [{ ...part, shapes: [shape] }]);
    return part.kind === "choice"
        ? [part.yes, part.no]
        : part.alternatives.map((alternative) => [alternative]);
}

/**
 * A stored value's shapes, the most fixed text first: a string several
 * match reads as the one that parses the most of it as markup, as the
 * browser parses all of it.
 */
function uiMarkupShapesBySpecificity(
    shapes: readonly UiMarkupShape[],
): UiMarkupShape[] {
    const fixed = (shape: UiMarkupShape): number => uiMarkupText(shape).length;
    return [...shapes].sort((left, right) => fixed(right) - fixed(left));
}

/** The spelling that opens a runtime value's placeholder in a markup source. */
const UI_MARKUP_HOLE_PREFIX = "__BBLITE_UI_MARKUP_";

/** Any placeholder in a markup source. */
const UI_MARKUP_HOLE_PATTERN = `${UI_MARKUP_HOLE_PREFIX}\\d+__`;

/** The placeholder a runtime value takes in a markup source, by its order. */
function uiMarkupHole(index: number): string {
    return `${UI_MARKUP_HOLE_PREFIX}${index}__`;
}

/** The order of the runtime value whose placeholder `text` is as a whole. */
function uiMarkupHoleIndex(text: string): number | undefined {
    const hole = new RegExp(`^${UI_MARKUP_HOLE_PREFIX}(\\d+)__$`).exec(text);
    return hole ? Number(hole[1]) : undefined;
}

/** A markup text's fixed chunks and placeholder orders, in order. */
function uiMarkupChunks(text: string): (string | number)[] {
    return text
        .split(new RegExp(`(${UI_MARKUP_HOLE_PATTERN})`))
        .filter(Boolean)
        .map((chunk) => uiMarkupHoleIndex(chunk) ?? chunk);
}

/**
 * The markup sources `parts` assemble, one per branch path (at most `limit`):
 * runtime text takes the next hole, stored markup its fixed fragments around
 * one, as the structured lowering spells them.
 */
function uiMarkupSources(
    parts: readonly UiMarkupPart[],
    limit: number,
    prefix = "",
    holes = 0,
): string[] {
    let source = prefix;
    let next = holes;
    for (let index = 0; index < parts.length; index++) {
        const part = parts[index]!;
        if (typeof part === "string") source += part;
        else if (part.kind === "text") source += uiMarkupHole(next++);
        else if (part.kind === "stored" && part.shapes.length === 1) {
            const shape = part.shapes[0]!;
            const split = uiMarkupSplit(shape);
            source += split
                ? split.before + uiMarkupHole(next++) + split.after
                : uiMarkupText(shape);
        } else {
            const rest = parts.slice(index + 1);
            const sources: string[] = [];
            for (const branch of uiMarkupBranches(part))
                sources.push(
                    ...uiMarkupSources(
                        [...branch, ...rest],
                        limit - sources.length,
                        source,
                        next,
                    ),
                );
            return sources.slice(0, Math.max(limit, 0));
        }
    }
    return limit > 0 ? [source] : [];
}

/** Compiler state: written in place only through `writable()`; its sets are journaled. */
interface UiStaticElement {
    readonly tag: string;
    /** Every exact class set the element can have at a projected boundary. */
    readonly classAlternatives: readonly Set<string>[];
    readonly classMayMutateDynamically: boolean;
    readonly ids: Set<string>;
    readonly children: Set<number>;
    readonly markupChildren: readonly UiStaticMarkupNode[];
    readonly mutableClasses: Set<string>;
    readonly classShapeKnown: boolean;
    /** False when known child construction sites can occur a runtime number of times. */
    readonly childCardinalityKnown: boolean;
    readonly childShapeKnown: boolean;
}

/** What `uiElementValue` knows of the element an expression names. */
interface UiElementMetadata {
    tag: string | undefined;
}

interface UiPendingClassQuery {
    root: Value;
    className: string;
    site: ts.Node;
}

interface UiProjectionContext extends Pick<
    LoweringServices,
    | "absenceTags"
    | "activeThis"
    | "assets"
    | "assetOutputs"
    | "assetPayloads"
    | "attributeRefusalsTo"
    | "allocateTemporaryCppName"
    | "sourceFile"
    | "sourceFiles"
    | "inlinedCallArgument"
    | "inlinedParameterArgument"
    | "runCallOverHeldData"
    | "checker"
    | "compileBoolean"
    | "conditions"
    | "compileNumber"
    | "compilePlatformCall"
    | "callbacks"
    | "canvasSizeProperty"
    | "compileStringLiteral"
    | "compileValue"
    | "cppString"
    | "dataLowerer"
    | "dataTypes"
    | "defaultEngine"
    | "deferredCapabilities"
    | "emit"
    | "emitDiscardedValue"
    | "eraseBrowserInstrumentation"
    | "evaluator"
    | "expectKind"
    | "expectSameEngine"
    | "fail"
    | "failAtFile"
    | "staticAssetUrlCandidates"
    | "propertyName"
    | "referenceSearch"
    | "refuseLoweredSite"
    | "hasFeature"
    | "hasPresentationHost"
    | "isCanvasElement"
    | "libraryGlobal"
    | "isInFrameCallback"
    | "isInRuntimeControlFlow"
    | "bindings"
    | "sharedClosures"
    | "captureEmittedLines"
    | "enterRuntimeControlFlow"
    | "leaveRuntimeControlFlow"
    | "options"
    | "program"
    | "probeEmission"
    | "reachFeature"
    | "assetRegistry"
    | "reachJsData"
    | "requireDefaultEngine"
    | "requireEngine"
    | "requirePresentationHost"
    | "resolveRecordMember"
    | "resolveThisField"
    | "symbols"
    | "unwrap"
    | "userFunctions"
> {}

/** The document methods that find retained elements (`isNativeHostUiLookup`). */
const DOCUMENT_LOOKUPS: ReadonlySet<string> = new Set([
    "getElementById",
    "querySelector",
    "querySelectorAll",
]);

/**
 * @unjournaled The calls of a helper body `isNativeUiHelperCall` asks
 * about (`helperUiCalls`), by checker: derived from the checked program
 * alone, so every compile of it shares them.
 */
const helperUiCallsByBody = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.Node, readonly ts.CallExpression[]>
>();

/**
 * The calls in `body`, in walk order, that may make it a native UI
 * helper: one whose callee names a document lookup or `createElement`, or
 * one whose callee an unwrap sees through. The callee of any other call is
 * a name or a member access with another name, which answers no.
 */
function helperUiCalls(
    checker: ts.TypeChecker,
    body: ts.Node,
): readonly ts.CallExpression[] {
    let known = helperUiCallsByBody.get(checker);
    if (!known) helperUiCallsByBody.set(checker, (known = new WeakMap()));
    const kept = known.get(body);
    if (kept) return kept;
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const name = isMemberAccess(callee)
                ? namedMember(checker, callee)?.name
                : undefined;
            if (
                !(ts.isIdentifier(callee) || isMemberAccess(callee)) ||
                (name !== undefined &&
                    (DOCUMENT_LOOKUPS.has(name) || name === "createElement"))
            )
                calls.push(node);
        }
        ts.forEachChild(node, visit);
    };
    visit(body);
    known.set(body, calls);
    return calls;
}

/**
 * Attributes of form-control markup generation decides from their literal
 * value: selector classes and ids, styles, control types, links and hiding.
 */
const GENERATION_ATTRIBUTES: ReadonlySet<string> = new Set([
    "class",
    "id",
    "style",
    "type",
    "href",
    "target",
    "rel",
    "hidden",
]);

/**
 * The template operand an SVG image's href is when it is one runtime value,
 * which selects among the packaged images its candidates name.
 */
function uiImageSourceHole(
    node: UiAuthoredMarkupNode & { kind: "element" },
    attribute: { readonly name: string; readonly value: string },
): number | undefined {
    return node.svg && node.tag === "image" && attribute.name === "href"
        ? uiMarkupHoleIndex(attribute.value)
        : undefined;
}

/** A runtime img source's packaged candidates (`packagedUiImageSource`). */
interface UiPackagedImageSource {
    readonly packaged: NonNullable<ReturnType<typeof packagedUrlAssets>>;
    /** Whether a candidate is absolute on the deployment's origin. */
    readonly absolute: boolean;
}

/** Elements whose `value` property is their form value. */
const UI_FORM_VALUE_TAGS = ["textarea", "input", "select", "option", "output"];

/**
 * The `type` keywords of the elements whose `type` is an enumerated
 * attribute limited to known values, the missing and invalid value default
 * first: the getter answers the state's keyword.
 */
const UI_TYPE_KEYWORDS: ReadonlyMap<string, readonly string[]> = new Map([
    [
        "input",
        [
            "text",
            "hidden",
            "search",
            "tel",
            "url",
            "email",
            "password",
            "date",
            "month",
            "week",
            "time",
            "datetime-local",
            "number",
            "range",
            "color",
            "checkbox",
            "radio",
            "file",
            "submit",
            "image",
            "reset",
            "button",
        ],
    ],
    ["button", ["submit", "reset", "button"]],
]);

/** A link's `target` names this browsing context: absent, empty, `_self`, `_parent` or `_top`. */
function linksThisContext(
    attributes: Readonly<Record<string, string>>,
): boolean {
    const target = attributes.target?.toLowerCase();
    return (
        target === undefined ||
        ["", "_self", "_parent", "_top"].includes(target)
    );
}

export class UiProjection {
    /** The retained style lowering: declaration lists, style sheets, their refusals and records. */
    public readonly styles: UiStyleLowering;

    public constructor(private readonly context: UiProjectionContext) {
        this.styles = new UiStyleLowering(context);
    }

    private readonly uiMarkupAlternativeOwners = new EmissionSet<number>();
    private readonly uiMarkupNodeIds = new EmissionMap<number, number>();
    /**
     * @unjournaled Whether the program's candidate markup was parsed together
     * (`prefetchUiMarkup`): a cache of fragments keyed by their source text,
     * filled once per compile whatever a transaction later keeps.
     */
    private uiMarkupPrefetched = false;

    /** `new Image()`: a created img element of the Window document, detached. */
    public compileImageConstructor(
        expression: ts.NewExpression,
    ): Value | undefined {
        if (this.context.libraryGlobal(expression.expression) !== "Image")
            return undefined;
        if (expression.arguments?.length)
            this.context.fail(
                expression,
                "new Image(width, height) is not lowered; write width and height after construction.",
            );
        const engine = this.documentEngine(expression);
        this.context.reachFeature("ui:rml", expression);
        return {
            kind: "ui-element",
            cpp: `bbl::ui_create_element(${engine}, "img")`,
            engineCpp: engine,
            uiTag: "img",
            uiStaticId: this.createUiStaticElement("img"),
        };
    }

    /**
     * A generation-known img source packages its file; a source no file
     * holds packages nothing and fails to load, as the browser's does.
     */
    public registerImageSource(source: string): void {
        if (
            source &&
            readablePackagedAsset(
                this.context,
                resolveBundledAsset(
                    documentAssetSource(this.context, urlFilePath(source)),
                    this.context.options.fileName,
                    this.context.options,
                ),
            )
        )
            registerUiImageAsset(this.context, source, source);
    }

    /**
     * A runtime img src among the packaged images the URL inference finds
     * (`packagedUrlAssets`, as fetch and audio sources): each candidate is
     * packaged where the retained image loads it, and the string selects at
     * run time. The empty string loads nothing; another string the program
     * computes outside the candidates fails to load like a missing file.
     */
    private runtimeUiImageSource(expression: ts.Expression): string {
        const found = this.packagedUiImageSource(
            expression,
            (path) => registerUiImageAsset(this.context, path, path).output,
        );
        if (!found) return this.refuseUiImageSource(expression);
        return this.uiImageSourceUrl(found, () =>
            this.context.dataLowerer.compileKnownValueForSink(
                found.packaged.selected,
                { kind: "string" },
                expression,
            ),
        );
    }

    /**
     * A runtime operand standing as a whole innerHTML img src: `value` holds
     * the text of `sources`, which must be one expression whose packaged
     * image candidates generation can find, as a runtime src write's. The
     * operand was evaluated where the markup text was built: the inference
     * here evaluates nothing, and only the candidates it finds are packaged.
     */
    private uiMarkupImageSourceCpp(
        value: string,
        sources: readonly ts.Expression[],
        site: ts.Node,
    ): string {
        const source = sources.length === 1 ? sources[0] : undefined;
        if (!source)
            return this.context.fail(
                site,
                "Native UI innerHTML img src requires one runtime operand whose packaged image candidates generation can find.",
            );
        const paths: string[] = [];
        const found = this.context.probeEmission(
            () =>
                this.packagedUiImageSource(source, (path) => {
                    paths.push(path);
                    return path;
                }),
            () => false,
        );
        if (!found) return this.refuseUiImageSource(source);
        for (const path of paths)
            registerUiImageAsset(this.context, path, path);
        return this.uiImageSourceUrl(found, () => value);
    }

    private refuseUiImageSource(expression: ts.Expression): never {
        return this.context.fail(
            expression,
            "An img src write requires sources generation can package: string literals, conditionals of them, host data attributes the program never writes, or a runtime string whose packaged image candidates generation can find.",
        );
    }

    /**
     * The URL the retained image loads for a packaged source: a
     * generation-known one's document URL, else the `runtime` string, whose
     * absolute candidates load their path.
     */
    private uiImageSourceUrl(
        found: UiPackagedImageSource,
        runtime: () => string,
    ): string {
        const known = found.packaged.selected.staticString;
        if (known !== undefined)
            return this.context.cppString(
                deploymentDocumentUrl(known, this.context.options),
            );
        const value = runtime();
        return found.absolute
            ? `bbl::ui_document_url(${value}, ${this.context.cppString(deploymentUrl(this.context.options).href)})`
            : value;
    }

    /**
     * The packaged images the URL inference finds for a runtime img source
     * (`packagedUrlAssets`, as fetch and audio sources), each candidate's
     * document path passed to `register` for the output it loads from;
     * undefined when there is none.
     */
    private packagedUiImageSource(
        expression: ts.Expression,
        register: (path: string) => string,
    ): UiPackagedImageSource | undefined {
        const options = this.context.options;
        // An absolute candidate on the deployment's origin loads its path.
        let absolute = false;
        const packaged = packagedUrlAssets(
            this.context,
            expression,
            (_, logicalSource) => {
                const path = deploymentDocumentUrl(logicalSource, options);
                absolute ||= path !== logicalSource;
                if (!/^\/?[^/:?#][^:?#]*(?:[?#].*)?$/.test(path))
                    this.context.fail(
                        expression,
                        `An img src candidate '${logicalSource}' must be a root-relative or relative URL, or one on the deployment's origin.`,
                    );
                return register(path);
            },
            (source) => /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(source),
            (url) => url === "",
        );
        // A generation-known source with no packaged file fails to load.
        return packaged &&
            (packaged.selected.staticString !== undefined ||
                packaged.assets.length > 0)
            ? { packaged, absolute }
            : undefined;
    }

    /**
     * A retained video element, created at `site` or by the host page: one
     * meaning of `HTMLVideoElement` storage per program, so a program whose
     * storage holds generation-baked videos (`programBakesVideos`) refuses
     * it, but for the producer's own video (`inVideoProducer`).
     */
    public requireRetainedVideo(site?: ts.Node): void {
        if (
            !programBakesVideos(this.context.checker, this.context.program) ||
            (site && inVideoProducer(this.context.checker, site))
        )
            return;
        const message =
            "A retained <video> element cannot share a program with a video producer generation bakes: the program's HTMLVideoElement storage holds the baked videos.";
        if (site) this.context.fail(site, message);
        else this.context.failAtFile(message);
    }

    public documentEngine(node: ts.Node): string {
        if (
            !this.context.options.workers &&
            this.context.defaultEngine() === undefined
        )
            throw new ApplicationRealmRequired();
        return (
            documentEngine(this.context, node) ??
            this.context.requireDefaultEngine(node)
        );
    }

    /** Calls through stored Documents retain the selected owner before arguments run. */
    public documentReceiverEngine(
        expression: ts.Expression,
        prepared?: Value,
    ): string {
        if (this.context.libraryGlobal(expression) === "document")
            return this.documentEngine(expression);
        const value = prepared ?? this.context.compileValue(expression);
        const target = pinDetached(
            this.context,
            {
                kind: "data",
                cpp: eventTargetCpp(this.context, value, expression),
                dataType: { kind: "event-target" },
            },
            "document_receiver",
            expression,
        );
        const engine = this.context.allocateTemporaryCppName("document_owner");
        this.context.emit({
            kind: "expression",
            code: `auto& ${engine} = bbl::dom_document_owner(${target.cpp});`,
        });
        return engine;
    }

    private documentRootTag(expression: ts.Expression): string | undefined {
        const owner = this.context.unwrap(expression);
        if (
            !ts.isPropertyAccessExpression(owner) ||
            !["documentElement", "head", "body"].includes(owner.name.text) ||
            this.context.libraryGlobal(owner.expression) !== "document"
        )
            return undefined;
        return owner.name.text === "documentElement" ? "html" : owner.name.text;
    }

    public documentRootValue(expression: ts.Expression): Value | undefined {
        const tag = this.documentRootTag(expression);
        if (!tag) return undefined;
        const owner = this.context.unwrap(expression);
        const engine = this.documentEngine(owner);
        this.context.reachFeature("ui:rml", owner);
        if (!this.uiDocumentRootIds.has("html")) {
            for (const tag of ["html", "head", "body"])
                this.uiDocumentRootIds.set(
                    tag,
                    this.createUiStaticElement(tag),
                );
            const html = this.uiDocumentRootIds.get("html")!;
            const body = this.uiStaticElements.get(
                this.uiDocumentRootIds.get("body")!,
            )!;
            for (const child of this.uiStaticRootOrder)
                body.children.add(child);
            this.uiStaticElements
                .get(html)!
                .children.add(this.uiDocumentRootIds.get("head")!);
            this.uiStaticElements
                .get(html)!
                .children.add(this.uiDocumentRootIds.get("body")!);
            this.uiStaticRootOrder.splice(
                0,
                this.uiStaticRootOrder.length,
                html,
            );
        }
        const part = tag === "html" ? "Html" : tag === "head" ? "Head" : "Body";
        return {
            kind: "ui-element",
            cpp: uiDocumentRootCpp(engine, part),
            engineCpp: engine,
            uiTag: tag,
            uiStaticId: this.uiDocumentRootIds.get(tag)!,
            truthinessCpp: "true",
        };
    }

    /**
     * The boolean content attribute an IDL attribute reflects, refused on
     * an element that does not declare it; `receiver` is the element's
     * expression.
     */
    public booleanAttribute(
        element: Value,
        property: string,
        receiver: ts.Expression,
        site: ts.Node,
    ): string | undefined {
        if (property === "open") {
            if (element.uiTag && element.uiTag !== "details")
                this.context.fail(site, "UI open requires a details element.");
            return property;
        }
        // A video's media flags, which only reflect: it has no decoder.
        if (["loop", "controls", "autoplay"].includes(property)) {
            if (this.declaresUiTags(element, receiver, ["video"]) !== true)
                this.context.fail(
                    site,
                    `UI ${property} requires a video element.`,
                );
            return property;
        }
        if (property !== "hidden" && property !== "disabled") return undefined;
        if (
            property === "disabled" &&
            element.uiTag &&
            !["button", "input", "textarea", "select", "option"].includes(
                element.uiTag,
            )
        ) {
            this.context.fail(
                site,
                "UI disabled requires a supported form control.",
            );
        }
        return property;
    }

    /** An element handle stored under a non-null type, as the element it holds. */
    public elementOfHandle(
        value: Value,
        expression: ts.Expression,
    ): Value<"ui-element"> | undefined {
        if (
            value.kind !== "data" ||
            value.dataType?.kind !== "handle" ||
            value.dataType.handle !== "ui-element"
        )
            return undefined;
        return valueForKind("ui-element", {
            ...value,
            engineCpp: value.dataType.ownedEngine
                ? this.context.requireEngine(value, expression)
                : (value.engineCpp ??
                  this.documentEngine(this.context.unwrap(expression))),
        });
    }

    public uiElementValue(expression: ts.Expression): Value | undefined {
        const root = this.documentRootValue(expression);
        if (root) return root;
        const owner = this.context.unwrap(expression);
        const asElement = (value: Value | undefined): Value | undefined => {
            if (!value) return undefined;
            if (this.presentsPrimaryCanvas(value)) {
                return Object.assign(
                    writable(value),
                    this.primaryPresentationCanvas(owner),
                );
            }
            const tracked = this.trackedUiElementMetadata(value);
            const withTrackedTag = (
                element: Value<"ui-element">,
            ): Value<"ui-element"> => {
                const uiTag =
                    element.uiTag === undefined
                        ? (tracked.tag ??
                          this.declaredUiTag(element, expression))
                        : undefined;
                const uiStaticId =
                    element.uiStaticId === undefined
                        ? tracked.staticId
                        : undefined;
                const lookupId = element.uiHostId ?? element.uiLookupId;
                const canvas = element.uiCanvas
                    ? {}
                    : lookupId !== undefined
                      ? this.hostCanvas(
                            lookupId,
                            element.uiTag ?? uiTag,
                            expression,
                        )
                      : this.storedCanvasRole(element, expression);
                return uiTag === undefined &&
                    uiStaticId === undefined &&
                    !canvas.uiCanvas
                    ? element
                    : {
                          ...element,
                          ...canvas,
                          ...(uiTag === undefined ? {} : { uiTag }),
                          ...(uiStaticId === undefined ? {} : { uiStaticId }),
                      };
            };
            if (value.kind === "ui-element") {
                return withTrackedTag(value);
            }
            if (value.kind !== "data" || !value.dataType) {
                return undefined;
            }
            const target = this.narrowedTargetElement(value, expression);
            if (target) return target;
            const narrowed = this.context.dataLowerer.narrowOptional(
                value,
                expression,
            );
            if (
                narrowed.kind === "data" &&
                narrowed.dataType?.kind === "event-target"
            )
                return undefined;
            if (narrowed.kind === "ui-element") {
                return withTrackedTag(narrowed);
            }
            const handle = this.elementOfHandle(narrowed, expression);
            if (handle) return withTrackedTag(handle);
            if (
                value.dataType.kind !== "optional" ||
                value.dataType.inner.kind !== "handle" ||
                value.dataType.inner.handle !== "ui-element"
            ) {
                return undefined;
            }
            const present = this.context.dataLowerer.narrowOptional(
                value,
                expression,
                true,
            );
            return withTrackedTag(
                valueForKind("ui-element", {
                    ...present,
                    optionalFoundCpp:
                        presenceFlagCpp(value) ?? optionalPresentCpp(value.cpp),
                    engineCpp: value.dataType.inner.ownedEngine
                        ? this.context.requireEngine(present, expression)
                        : (value.engineCpp ??
                          present.engineCpp ??
                          this.documentEngine(owner)),
                }),
            );
        };
        if (ts.isIdentifier(owner)) {
            return asElement(this.context.bindings.lookupOptional(owner));
        }
        if (
            ts.isPropertyAccessExpression(owner) &&
            owner.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
            return asElement(this.context.resolveThisField(owner.name.text));
        }
        const drawn =
            ts.isPropertyAccessExpression(owner) && owner.name.text === "canvas"
                ? contextCanvas(this.uiElementValue(owner.expression))
                : undefined;
        if (drawn) return drawn;
        if (
            ts.isPropertyAccessExpression(owner) ||
            ts.isElementAccessExpression(owner)
        ) {
            // This is also an erasure probe, not permission to lower arbitrary
            // members (such as Set.add or a captured GPU device's queue): an
            // element's member, or one typed as members picked from one.
            const type = this.context.dataLowerer.dataTypeAt(expression);
            const inner = type?.kind === "optional" ? type.inner : type;
            if (
                (inner?.kind !== "handle" || inner.handle !== "ui-element") &&
                !picksElementMembers(
                    this.context.checker,
                    this.context.checker.getTypeAtLocation(expression),
                )
            ) {
                return undefined;
            }
        }
        if (ts.isPropertyAccessExpression(owner)) {
            let value =
                this.context.resolveRecordMember(owner) ??
                this.context.dataLowerer.compileDataPath(owner, "read");
            // An event target, also once `instanceof` narrowed the read
            // itself (`e.target instanceof HTMLElement && e.target.style`):
            // the member's declared type still names the target.
            if (
                !value &&
                [
                    this.context.dataLowerer.dataTypeAt(owner),
                    this.declaredMemberType(owner),
                ].some(
                    (type) =>
                        (type?.kind === "optional" ? type.inner : type)
                            ?.kind === "event-target",
                )
            )
                value = this.context.compileValue(owner);
            // Tree reads can produce a nullable element directly rather than
            // a stored data path. Its presence and handle share one evaluation.
            if (value?.dataType?.kind === "optional")
                value = this.context.bindings.pinValueToTemporary(
                    value,
                    "ui_receiver",
                    owner,
                );
            return asElement(value);
        }
        if (ts.isElementAccessExpression(owner)) {
            return asElement(
                this.context.dataLowerer.compileDataPath(owner, "read"),
            );
        }
        if (ts.isCallExpression(owner)) {
            const callee = namedMember(
                this.context.checker,
                this.context.unwrap(owner.expression),
            );
            if (callee?.name === "getContext") {
                const canvas = this.uiElementValue(callee.expression);
                if (canvas?.uiCanvas) {
                    return { ...canvas, uiCanvasContext: true };
                }
            }
            if (callee && this.isUiElementLookup(owner, callee)) {
                const value = this.context.compilePlatformCall(owner);
                return asElement(
                    value?.kind === "data" &&
                        value.dataType?.kind === "optional"
                        ? this.context.bindings.pinValueToTemporary(
                              value,
                              "ui_lookup",
                              owner,
                          )
                        : value,
                );
            }
        }
        return undefined;
    }

    /**
     * An event target the program narrowed to an element interface, viewed
     * as that element; the view throws when the target is not an Element of
     * its owning document.
     */
    public narrowedTargetElement(
        value: Value,
        expression: ts.Expression,
    ): Value<"ui-element"> | undefined {
        const target = this.narrowedTarget(value, expression);
        return target === undefined ? undefined : this.targetElement(target);
    }

    /** A member read's declared type, before the program's narrowing. */
    private declaredMemberType(
        member: ts.PropertyAccessExpression,
    ): DataType | undefined {
        const symbol = declaredSymbol(this.context.checker, member.name);
        return symbol
            ? this.context.dataTypes.fromTsType(
                  this.context.checker.getTypeOfSymbol(symbol),
                  member,
              )
            : undefined;
    }

    /** The element view of a pinned event target. */
    public targetElement(target: string): Value<"ui-element"> {
        return valueForKind("ui-element", {
            cpp: `bbl::dom_target_element(${target})`,
            dataType: { kind: "handle", handle: "ui-element" },
            engineCpp: `bbl::dom_target_owner(${target})`,
        });
    }

    /** An event target the program narrowed to an element interface, pinned for one read. */
    public narrowedTarget(
        value: Value,
        expression: ts.Expression,
    ): string | undefined {
        if (value.kind !== "data") return undefined;
        const optional = value.dataType?.kind === "optional";
        const inner =
            value.dataType?.kind === "optional"
                ? value.dataType.inner
                : value.dataType;
        const requested = this.context.dataLowerer.dataTypeAt(expression);
        if (
            inner?.kind !== "event-target" ||
            requested?.kind !== "handle" ||
            requested.handle !== "ui-element"
        )
            return undefined;
        const narrowed = this.context.dataLowerer.narrowOptional(
            value,
            expression,
            optional,
        );
        if (
            narrowed.kind !== "data" ||
            narrowed.dataType?.kind !== "event-target"
        )
            return undefined;
        const selected = { ...narrowed };
        delete selected.nativeBinding;
        return this.context.bindings.pinValueToTemporary(
            selected,
            "event_target",
            expression,
        ).cpp;
    }

    /**
     * The element's tag, or the one its declared HTML interface names when
     * storage (a record field, a container) did not carry the tag.
     */
    public declaredUiTag(
        element: Value,
        expression: ts.Expression,
    ): string | undefined {
        if (element.uiTag !== undefined) return element.uiTag;
        return elementInterfaceTag(
            this.context.checker
                .getNonNullableType(
                    this.context.checker.getTypeAtLocation(expression),
                )
                .getSymbol()?.name ?? "",
        );
    }

    /**
     * `form.elements.namedItem(name)` on a retained form: its first listed
     * control in tree order whose id or name is `name`, or null.
     */
    public compileFormNamedItem(call: ts.CallExpression): Value | undefined {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        const collection = callee && this.context.unwrap(callee.expression);
        if (
            callee?.name !== "namedItem" ||
            !collection ||
            !ts.isPropertyAccessExpression(collection) ||
            collection.name.text !== "elements"
        )
            return undefined;
        const form = this.compileUiElementReceiver(collection.expression);
        if (form?.kind !== "ui-element") return undefined;
        if (this.declaresUiTags(form, collection.expression, ["form"]) !== true)
            this.context.fail(
                collection,
                "elements is a form's controls collection; this element is not declared a <form>.",
            );
        if (call.arguments.length !== 1)
            this.context.fail(call, "namedItem takes one name.");
        const engine = this.context.requireEngine(form, call);
        const name = this.uiStringCpp(argumentAt(call, 0), "namedItem name");
        this.context.reachFeature("ui:rml", call);
        this.context.reachJsData();
        return {
            kind: "data",
            cpp: `bbl::ui_form_named_item(${engine}, ${form.cpp}, ${name})`,
            dataType: {
                kind: "optional",
                inner: { kind: "handle", handle: "ui-element" },
            },
            engineCpp: engine,
            impure: true,
        };
    }

    /**
     * `new FormData(form?)`: the form's entry list, an ordered name/value
     * list held as URLSearchParams' storage.
     */
    public compileFormData(node: ts.NewExpression): Value | undefined {
        if (this.context.libraryGlobal(node.expression) !== "FormData")
            return undefined;
        const args = node.arguments ?? [];
        if (args.length > 1)
            this.context.fail(
                node,
                "FormData with a submitter is not lowered; a native form has no submit button.",
            );
        const type = { kind: "search-params" } as const;
        const params = this.context.dataTypes.cppType(type);
        this.context.reachJsData();
        if (args.length === 0)
            return {
                kind: "data",
                cpp: `${params}::from_pairs(std::vector<std::array<std::string, 2>>{})`,
                dataType: type,
                freshData: true,
                impure: true,
            };
        const form = this.compileUiElementReceiver(args[0]!);
        if (
            form?.kind !== "ui-element" ||
            this.declaresUiTags(form, args[0]!, ["form"]) !== true
        )
            return this.context.fail(
                args[0]!,
                "FormData reads a retained <form>'s controls.",
            );
        this.context.reachFeature("ui:rml", node);
        return {
            kind: "data",
            cpp: `${params}::from_pairs(bbl::ui_form_entries(${this.context.requireEngine(form, node)}, ${form.cpp}))`,
            dataType: type,
            freshData: true,
            impure: true,
        };
    }

    /**
     * Whether the element is one of `tags`: its own tag, or every member of
     * its declared (possibly union) HTML interface type when storage did not
     * carry the tag. Undefined means every tag is unknown and a write needs
     * a native tag check; false means the declaration cannot guarantee it.
     */
    private declaresUiTags(
        element: Value,
        expression: ts.Expression,
        tags: readonly string[],
    ): boolean | undefined {
        if (element.uiTag !== undefined) return tags.includes(element.uiTag);
        const type = this.context.checker.getNonNullableType(
            this.context.checker.getTypeAtLocation(expression),
        );
        const declared = unionMembers(type).map((member) =>
            elementInterfaceTag(member.getSymbol()?.name ?? ""),
        );
        if (declared.every((tag) => tag === undefined)) return undefined;
        return declared.every((tag) => tag !== undefined && tags.includes(tag));
    }

    /**
     * The values an image source expression can take, when generation knows
     * them all: string literals, conditionals over them, and dataset reads of
     * a host-page element whose data attribute the program never writes.
     */
    private uiImageSourceCandidates(
        expression: ts.Expression,
    ): string[] | undefined {
        const fixed = this.tryUiStaticString(expression);
        if (fixed !== undefined) return [fixed];
        const value = this.context.unwrap(expression);
        if (isOperandSelection(value))
            return this.selectedCandidates(value, (operand) =>
                this.uiImageSourceCandidates(operand),
            );
        if (
            !ts.isPropertyAccessExpression(value) ||
            !ts.isPropertyAccessExpression(value.expression) ||
            value.expression.name.text !== "dataset"
        )
            return undefined;
        const owner = this.uiElementValue(value.expression.expression);
        const id = owner?.uiHostId ?? owner?.uiLookupId;
        const attribute = `data-${value.name.text.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
        const host =
            id === undefined
                ? undefined
                : [
                      ...nativeHostUiElements(
                          this.context.options.hostPage?.hostUi?.elements ?? [],
                      ),
                  ].find((element) => element.attributes?.id === id);
        const source = host?.attributes?.[attribute];
        return source !== undefined && !this.programWritesUiAttribute(attribute)
            ? [source]
            : undefined;
    }

    /**
     * Whether any program source may write the named attribute: a dataset
     * write or delete of its key, an attribute call naming it or a dynamic
     * name, or an Object.assign into a dataset.
     */
    private programWritesUiAttribute(attribute: string): boolean {
        const key = attribute
            .slice("data-".length)
            .replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
        const isDataset = (node: ts.Expression): boolean => {
            const value = this.context.unwrap(node);
            return (
                ts.isPropertyAccessExpression(value) &&
                value.name.text === "dataset"
            );
        };
        const writesKey = (target: ts.Expression): boolean => {
            const value = this.context.unwrap(target);
            if (
                (!ts.isPropertyAccessExpression(value) &&
                    !ts.isElementAccessExpression(value)) ||
                !isDataset(value.expression)
            )
                return false;
            // A key only the run time knows may be this one.
            const name = accessKey(value);
            return name === undefined || name === key;
        };
        const writes = (node: ts.Node): boolean => {
            if (writeSites(node).some(({ target }) => writesKey(target)))
                return true;
            if (ts.isCallExpression(node)) {
                const name = namedMember(
                    this.context.checker,
                    this.context.unwrap(node.expression),
                )?.name;
                const first = node.arguments[0]
                    ? this.context.unwrap(node.arguments[0])
                    : undefined;
                if (
                    (name === "setAttribute" ||
                        name === "removeAttribute" ||
                        name === "toggleAttribute" ||
                        name === "setAttributeNS" ||
                        name === "removeAttributeNS") &&
                    (!first ||
                        !ts.isStringLiteralLike(first) ||
                        first.text.toLowerCase() === attribute)
                )
                    return true;
                if (name === "assign" && first && isDataset(first)) return true;
            }
            return ts.forEachChild(node, writes) ?? false;
        };
        return this.context
            .sourceFiles()
            .some((file) => !file.isDeclarationFile && writes(file));
    }

    /** Evaluate helper receivers at admitted operations, not during erasure probes. */
    public compileUiElementReceiver(
        expression: ts.Expression,
    ): Value | undefined {
        const known = this.uiElementValue(expression);
        if (known)
            return known.engineCpp
                ? known
                : { ...known, engineCpp: this.documentEngine(expression) };
        const owner = this.context.unwrap(expression);
        // The checker types a selection as the union of its operands, which
        // no one data type names; each yielded operand answers for itself.
        const holdsElement = (node: ts.Expression): boolean => {
            const value = this.context.unwrap(node);
            if (isOperandSelection(value))
                return valueOperands(value, this.context.unwrap).every(
                    holdsElement,
                );
            const type = this.context.dataLowerer.dataTypeAt(node);
            const inner = type?.kind === "optional" ? type.inner : type;
            return inner?.kind === "handle" && inner.handle === "ui-element";
        };
        // A tree read of a retained element is one, whatever DOM interface
        // (`ParentNode`, `ChildNode`) the checker gives it; decided without
        // compiling the receiver, which the read below compiles once.
        const elementReceiver = (node: ts.Expression): boolean => {
            const value = this.context.unwrap(node);
            return (
                this.uiElementValue(node) !== undefined ||
                holdsElement(node) ||
                (ts.isPropertyAccessExpression(value) &&
                    isUiTreeRead(value.name.text) &&
                    elementReceiver(value.expression))
            );
        };
        const treeRead =
            ts.isPropertyAccessExpression(owner) &&
            isUiTreeRead(owner.name.text) &&
            elementReceiver(owner.expression);
        // The focused element is a retained element (the fullscreen one is
        // an optional handle, read by its own owner).
        if (
            !treeRead &&
            this.documentStateElement(owner) !== "activeElement" &&
            (!(ts.isCallExpression(owner) || isOperandSelection(owner)) ||
                !holdsElement(expression))
        )
            return undefined;
        // A selection (`a ? b : c`, `a ?? b`) yields one of its operands'
        // handles, evaluated once.
        const value = this.context.dataLowerer.narrowOptional(
            this.context.compileValue(expression),
            expression,
        );
        if (value.kind !== "ui-element")
            this.context.fail(
                expression,
                ts.isCallExpression(owner)
                    ? "A DOM helper must return a retained element."
                    : "A selected element receiver must select retained elements.",
            );
        // Nullable receivers keep their safe storage until the admitted
        // operation enters its presence branch; pinning the payload here
        // dereferences it.
        const receiver =
            presenceFlagCpp(value) !== undefined
                ? value
                : this.context.bindings.pinValueToTemporary(
                      value,
                      "ui_receiver",
                      expression,
                  );
        return ts.isCallExpression(owner) || receiver.engineCpp
            ? receiver
            : { ...receiver, engineCpp: this.documentEngine(expression) };
    }

    /** Whether `uiElementValue` answers a UI element here, and its tag. */
    private uiElementMetadata(
        expression: ts.Expression,
    ): UiElementMetadata | undefined {
        const analyzed = this.analyzedUiElementMetadata(expression);
        return analyzed === "lower"
            ? this.loweredUiElementMetadata(expression)
            : analyzed;
    }

    /**
     * `uiElementMetadata` without lowering where `uiElementValue`'s arm is
     * decided before it lowers anything: a `this` field by its bound value,
     * another member or element read by its checker type, a call by its
     * method. "lower" everywhere else.
     */
    public analyzedUiElementMetadata(
        expression: ts.Expression,
    ): UiElementMetadata | undefined | "lower" {
        // A document root selects its engine, which can refuse.
        if (this.documentRootTag(expression)) return "lower";
        const owner = this.context.unwrap(expression);
        if (
            ts.isPropertyAccessExpression(owner) &&
            owner.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
            const value =
                this.context.activeThis()?.recordProperties?.[owner.name.text];
            if (!value) return undefined;
            if (this.presentsPrimaryCanvas(value)) return "lower";
            if (value.kind === "ui-element")
                return { tag: this.trackedUiElementMetadata(value).tag };
            return value.kind === "data" &&
                value.dataType &&
                dataTypeMayHoldUiElement(value.dataType)
                ? "lower"
                : undefined;
        }
        if (
            ts.isPropertyAccessExpression(owner) ||
            ts.isElementAccessExpression(owner)
        ) {
            return typeMayMapToUiElement(
                this.context.checker.getTypeAtLocation(expression),
                this.context.checker,
            )
                ? "lower"
                : undefined;
        }
        if (ts.isCallExpression(owner)) {
            const callee = namedMember(
                this.context.checker,
                this.context.unwrap(owner.expression),
            );
            return callee &&
                (callee.name === "getContext" ||
                    this.isUiElementLookup(owner, callee))
                ? "lower"
                : undefined;
        }
        return "lower";
    }

    /** A call `uiElementValue` lowers through the platform call: a query, a closest ancestor, a host lookup. */
    private isUiElementLookup(
        call: ts.CallExpression,
        callee: NamedMember,
    ): boolean {
        if (isDocumentReceiver(this.context, callee.expression))
            return this.isNativeHostUiLookup(call);
        return callee.name === "querySelector" || callee.name === "closest";
    }

    /** `uiElementMetadata` by lowering the expression in a declined probe. */
    public loweredUiElementMetadata(
        expression: ts.Expression,
    ): UiElementMetadata | undefined {
        let metadata: UiElementMetadata | undefined;
        this.context.probeEmission(() => {
            const element = this.uiElementValue(expression);
            if (element?.kind === "ui-element")
                metadata = { tag: element.uiTag };
            return undefined;
        });
        return metadata;
    }

    /**
     * Storage keeps an element handle, not its canvas role: a 2D context is
     * its canvas's handle, and a stored canvas is a retained one, as the
     * declared interface says.
     */
    private storedCanvasRole(
        element: Value<"ui-element">,
        expression: ts.Expression,
    ): Pick<Value, "uiCanvas" | "uiCanvasContext"> {
        const type = element.dataType;
        if (type?.kind !== "handle" || type.handle !== "ui-element") return {};
        const declared = libraryName(
            this.context.checker.getNonNullableType(
                this.context.checker.getTypeAtLocation(expression),
            ),
        );
        if (declared === "CanvasRenderingContext2D")
            return { uiCanvas: true, uiCanvasContext: true };
        return declared === "HTMLCanvasElement" && type.ownedEngine
            ? { uiCanvas: true }
            : {};
    }

    /** A browser value naming the primary canvas, which a presentation host lowers to its element. */
    private presentsPrimaryCanvas(value: Value): boolean {
        return (
            this.context.hasPresentationHost() &&
            value.browserValue?.kind === "object" &&
            !!value.browserValue.primaryCanvas
        );
    }

    /** An element value's tag and construction identity, or what its data storage recorded. */
    private trackedUiElementMetadata(value: Value): {
        tag: string | undefined;
        staticId: number | undefined;
    } {
        const stored =
            this.uiElementMetadataByDataStorage.get(value.cpp) ??
            (value.optionalStorageCpp
                ? this.uiElementMetadataByDataStorage.get(
                      value.optionalStorageCpp,
                  )
                : undefined);
        return {
            tag: value.uiTag ?? stored?.tag,
            staticId: value.uiStaticId ?? stored?.staticId,
        };
    }

    public uiCreatedElementTag(expression: ts.Expression): string | undefined {
        const direct = this.uiElementMetadata(expression)?.tag;
        if (direct) return direct;
        if (isDomReceiver(this.context, expression, "HTMLStyleElement"))
            return "style";
        const owner = this.context.unwrap(expression);
        if (!ts.isIdentifier(owner)) return undefined;
        const declaration =
            this.context.symbols.valueSymbol(owner)?.valueDeclaration;
        if (
            !declaration ||
            !ts.isVariableDeclaration(declaration) ||
            !declaration.initializer
        ) {
            return undefined;
        }
        return this.uiCreationTag(declaration.initializer);
    }

    public uiCreationTag(expression: ts.Expression): string | undefined {
        const creation = this.uiCreationCall(expression);
        const tag = creation
            ? this.tryUiStaticString(argumentAt(creation, 0))
            : undefined;
        return tag?.toLowerCase();
    }

    public uiCreationCall(
        expression: ts.Expression,
    ): ts.CallExpression | undefined {
        const initializer = this.context.unwrap(expression);
        return ts.isCallExpression(initializer) &&
            namedMember(this.context.checker, initializer.expression)?.name ===
                "createElement" &&
            initializer.arguments.length === 1
            ? initializer
            : undefined;
    }

    /** Which element the document's state names (`document.activeElement`, `document.fullscreenElement`), if `value` reads one. */
    private documentStateElement(
        value: ts.Expression,
    ): "activeElement" | "fullscreenElement" | undefined {
        return ts.isPropertyAccessExpression(value) &&
            (value.name.text === "activeElement" ||
                value.name.text === "fullscreenElement") &&
            this.context.libraryGlobal(value.expression) === "document"
            ? value.name.text
            : undefined;
    }

    /** Whether an expression is already known to produce retained UI state. */
    public isNativeUiValueExpression(expression: ts.Expression): boolean {
        if (this.documentRootTag(expression)) return true;
        if (this.primaryCanvasDataset(expression)) return true;
        const value = this.context.unwrap(expression);
        if (this.documentStateElement(value) !== undefined) return true;
        if (ts.isElementAccessExpression(value)) {
            const dataType = this.context.dataLowerer.dataTypeAt(value);
            return (
                dataType?.kind === "handle" && dataType.handle === "ui-element"
            );
        }
        if (ts.isIdentifier(value)) {
            return (
                this.context.bindings.lookupOptional(value)?.kind ===
                "ui-element"
            );
        }
        if (ts.isPropertyAccessExpression(value)) {
            return this.uiElementMetadata(value) !== undefined;
        }
        if (!ts.isCallExpression(value)) return false;
        // Classifying a lookup must not evaluate its ID argument. The normal
        // call lowerer owns those effects when the expression is reached.
        if (this.isNativeHostUiLookup(value)) return true;
        if (this.uiElementMetadata(value) !== undefined) {
            return true;
        }
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(value.expression),
        );
        const createsElement =
            callee !== undefined &&
            (callee.name === "createElement" ||
                callee.name === "createElementNS" ||
                callee.name === "createTextNode") &&
            isDocumentReceiver(this.context, callee.expression) &&
            value.arguments[0] !== undefined &&
            // A generation-known string, as the creation lowering reads it
            // (`createElementNS(SVG_NS, tag)` with a const namespace).
            this.tryUiStaticString(value.arguments[0]) !== undefined;
        return createsElement || this.isNativeUiHelperCall(value);
    }

    /**
     * The string a write stores. With `nulls`, a dynamic value converts as
     * WebIDL converts it for that attribute: `DOMString?` (`textContent`)
     * stores null and undefined as the empty string,
     * `[LegacyNullToEmptyString] DOMString` (`innerText`) null alone; any
     * other value is its ToString.
     */
    public uiStringCpp(
        expression: ts.Expression,
        purpose: string,
        knownValue?: Value,
        nulls?: "nullable" | "legacy-null-to-empty",
    ): string {
        const staticValue = knownValue
            ? knownValue.staticString
            : this.tryUiStaticString(expression);
        if (staticValue !== undefined) {
            return this.context.cppString(staticValue);
        }
        // A field a shared record layout may hold absent is still the string
        // its record type declares.
        const value = this.context.dataLowerer.stringReceiver(
            this.context.dataLowerer.narrowOptional(
                knownValue ?? this.context.compileValue(expression),
                expression,
            ),
            expression,
        );
        if (isStringValue(value)) {
            return value.cpp;
        }
        // A parsed document the program reads as a string is stored as the
        // string sink stores one.
        if (
            isJsonValue(value) &&
            this.context.dataLowerer.dataTypeAt(expression)?.kind === "string"
        )
            return this.context.dataLowerer.compileKnownValueForSink(
                value,
                { kind: "string" },
                expression,
            );
        if (nulls && isJsonValue(value))
            return `bbl::js::${nulls === "nullable" ? "nullable_dom_string" : "legacy_null_dom_string"}(${value.cpp})`;
        this.context.fail(
            expression,
            `${purpose} requires a string, received ${value.kind}.`,
        );
    }

    public uiAttributeName(expression: ts.Expression): string {
        return this.context.compileStringLiteral(expression);
    }

    public uiStylePropertyName(expression: ts.Expression): string {
        return cssPropertyName(this.context.compileStringLiteral(expression));
    }

    public tryUiStaticString(expression: ts.Expression): string | undefined {
        try {
            return this.context.evaluator.compileStringLiteral(expression);
        } catch (error) {
            if (error instanceof CompileError) return undefined;
            throw error;
        }
    }

    /**
     * The static texts and operands of a template or `+` concatenation, in
     * order, or undefined for any other expression. Template spans are
     * operands; with `runtimeOperands`, a string `+` admits runtime operands
     * too, and nested templates and concatenations in operands are collected.
     */
    public collectUiStringParts(
        expression: ts.Expression,
        runtimeOperands = false,
    ): Array<string | ts.Expression> | undefined {
        const parts: Array<string | ts.Expression> = [];
        const operand = (node: ts.Expression): void => {
            if (!collect(node)) parts.push(node);
        };
        const collect = (node: ts.Expression): boolean => {
            const value = this.tryUiStaticString(node);
            if (value !== undefined) {
                parts.push(value);
                return true;
            }
            const current = this.context.unwrap(node);
            if (ts.isTemplateExpression(current)) {
                parts.push(current.head.text);
                for (const span of current.templateSpans) {
                    if (runtimeOperands) operand(span.expression);
                    else parts.push(span.expression);
                    parts.push(span.literal.text);
                }
                return true;
            }
            // A numeric `+` is one operand (`1 + 2 + "x"` spells 3).
            if (
                !ts.isBinaryExpression(current) ||
                current.operatorToken.kind !== ts.SyntaxKind.PlusToken ||
                valueKindOf(this.context.checker.getTypeAtLocation(current)) !==
                    "string"
            )
                return false;
            if (!runtimeOperands)
                return collect(current.left) && collect(current.right);
            operand(current.left);
            operand(current.right);
            return true;
        };
        return collect(expression) ? parts : undefined;
    }

    private uiTemplateSubstitutionCpp(
        expression: ts.Expression,
        purpose: string,
    ): string {
        return this.uiTemplateValueCpp(
            this.context.compileValue(expression),
            expression,
            purpose,
        );
    }

    private uiTemplateValueCpp(
        value: Value,
        expression: ts.Expression,
        purpose: string,
    ): string {
        if (value.staticString !== undefined) {
            return this.context.cppString(value.staticString);
        }
        if (value.staticNumber !== undefined) {
            return this.context.cppString(String(value.staticNumber));
        }
        if (value.kind === "number") {
            return `bbl::js::number_to_string(${value.cpp})`;
        }
        if (isStringValue(value)) {
            return value.cpp;
        }
        this.context.fail(
            expression,
            `${purpose} template substitutions must be strings or numbers.`,
        );
    }

    /** A stored number, from its expression or its evaluated value. */
    private assignedNumber({ site, value }: UiAssigned): string {
        return value
            ? this.context.dataLowerer.compileKnownValueForSink(
                  value,
                  { kind: "number" },
                  site,
              )
            : this.context.compileNumber(site, "double");
    }

    private assignedValue({ site, value }: UiAssigned): Value {
        return value ?? this.context.compileValue(site);
    }

    /** A stored text the lowering requires at generation. */
    private assignedStaticString({ site, value }: UiAssigned): string {
        if (!value) return this.context.compileStringLiteral(site);
        return (
            value.staticString ??
            this.context.fail(
                site,
                "Expected a static string for a retained element property.",
                "static-value-required",
            )
        );
    }

    /** The assigned expression, for a store whose lowering reads its syntax. */
    private assignedExpression(
        { site, value }: UiAssigned,
        property: string,
    ): ts.Expression {
        return value
            ? this.context.fail(
                  site,
                  `Retained element property '${property}' is lowered from an assignment's own expression, not an Object.assign source.`,
              )
            : site;
    }

    public uiBooleanCpp(
        expression: ts.Expression,
        purpose: string,
        knownValue?: Value,
        // `hidden` takes a string of its own (`"until-found"`), not ToBoolean.
        toBoolean = true,
    ): string {
        const value = knownValue ?? this.context.compileValue(expression);
        if (
            value.kind === "boolean" ||
            (value.kind === "data" && value.dataType?.kind === "boolean")
        ) {
            return value.cpp;
        }
        // A boolean property converts any other value as ToBoolean does.
        const truthy = toBoolean
            ? this.context.dataLowerer.truthinessCondition(value)
            : undefined;
        if (truthy !== undefined) return truthy;
        this.context.fail(
            expression,
            `${purpose} requires a boolean, received ${value.kind}.`,
        );
    }

    public createUiStaticElement(tag: string): number {
        const id = this.uiElementIds++;
        this.uiStaticElements.set(id, {
            tag,
            classAlternatives: [new EmissionSet()],
            classMayMutateDynamically: false,
            ids: new EmissionSet(),
            children: new EmissionSet(),
            markupChildren: [],
            mutableClasses: new EmissionSet(),
            classShapeKnown: true,
            childCardinalityKnown: true,
            childShapeKnown: true,
        });
        return id;
    }

    private uiStaticElement(value: Value): UiStaticElement | undefined {
        return value.uiStaticId === undefined
            ? undefined
            : this.uiStaticElements.get(value.uiStaticId);
    }

    /**
     * The candidates of each operand a selection yields, keeping the strings
     * of the value classes it passes on (`a || "x"` never yields an empty `a`).
     */
    private selectedCandidates(
        selection: ts.Expression,
        candidates: (operand: ts.Expression) => string[] | undefined,
    ): string[] | undefined {
        const found: string[] = [];
        for (const { operand, classes } of yieldedOperands(
            selection,
            this.context.unwrap,
        )) {
            const strings = candidates(operand);
            if (!strings) return undefined;
            found.push(
                ...strings.filter((text) =>
                    classes.has(valueClassOfString(text)),
                ),
            );
        }
        return found;
    }

    private uiStringCandidates(
        expression: ts.Expression,
        budget = 32,
    ): string[] | undefined {
        const exact = this.tryUiStaticString(expression);
        if (exact !== undefined) return [exact];
        const value = this.context.unwrap(expression);
        if (isOperandSelection(value)) {
            const found = this.selectedCandidates(value, (operand) =>
                this.uiStringCandidates(operand, budget),
            );
            return found && [...new EmissionSet(found)].slice(0, budget);
        }
        if (
            ts.isBinaryExpression(value) &&
            value.operatorToken.kind === ts.SyntaxKind.PlusToken
        ) {
            const left = this.uiStringCandidates(value.left, budget);
            const right = this.uiStringCandidates(value.right, budget);
            if (!left || !right || left.length * right.length > budget) {
                return undefined;
            }
            return left.flatMap((prefix) =>
                right.map((suffix) => prefix + suffix),
            );
        }
        return undefined;
    }

    private static uiClassSetKey(classes: ReadonlySet<string>): string {
        return [...classes].sort().join("\u0000");
    }

    private setUiClassAlternatives(
        element: UiStaticElement,
        alternatives: readonly ReadonlySet<string>[],
    ): void {
        const unique = new EmissionMap<string, Set<string>>();
        for (const alternative of alternatives) {
            const stored = new EmissionSet(alternative);
            unique.set(UiProjection.uiClassSetKey(stored), stored);
        }
        if (unique.size > 32) {
            writable(element).classShapeKnown = false;
            return;
        }
        writable(element).classAlternatives = [...unique.values()];
    }

    /**
     * A class or id write: its candidate texts from `expression`, or the
     * `knownValue` already evaluated (`null` when that value is not static).
     */
    public recordUiStaticAttribute(
        value: Value,
        name: string,
        expression: ts.Expression,
        knownValue?: string | null,
    ): void {
        const element = this.uiStaticElement(value);
        const candidates =
            knownValue === undefined
                ? this.uiStringCandidates(expression)
                : knownValue === null
                  ? undefined
                  : [knownValue];
        if (!element) return;
        if (name === "class") {
            if (!candidates) {
                writable(element).classShapeKnown = false;
                return;
            }
            const alternatives: Set<string>[] = [];
            for (const candidate of candidates) {
                const classes = new EmissionSet<string>();
                for (const token of candidate.split(/\s+/).filter(Boolean)) {
                    if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(token)) {
                        classes.add(token);
                    } else {
                        writable(element).classShapeKnown = false;
                    }
                }
                alternatives.push(classes);
            }
            const dynamic = this.uiStaticMutationIsDynamic();
            if (dynamic) writable(element).classMayMutateDynamically = true;
            this.setUiClassAlternatives(
                element,
                dynamic || element.classMayMutateDynamically
                    ? [...element.classAlternatives, ...alternatives]
                    : alternatives,
            );
        } else if (name === "id") {
            if (!candidates) return;
            for (const candidate of candidates) {
                if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(candidate)) {
                    element.ids.add(candidate);
                }
            }
        }
    }

    public recordUiStaticClass(
        value: Value,
        name: string,
        method: "add" | "remove" | "toggle",
        enabled: string,
    ): void {
        const element = this.uiStaticElement(value);
        if (!element) return;
        if (this.uiStaticMutationIsDynamic()) {
            writable(element).classMayMutateDynamically = true;
        }
        element.mutableClasses.add(name);
        const alternatives: Set<string>[] = [...element.classAlternatives];
        for (const current of element.classAlternatives) {
            const mutate = (add: boolean): void => {
                const next = new EmissionSet(current);
                if (add) next.add(name);
                else next.delete(name);
                alternatives.push(next);
            };
            if (
                method === "add" ||
                (method === "toggle" && knownCondition(enabled) === true)
            ) {
                mutate(true);
            } else if (
                method === "remove" ||
                (method === "toggle" && knownCondition(enabled) === false)
            ) {
                mutate(false);
            } else {
                mutate(true);
                mutate(false);
            }
        }
        this.setUiClassAlternatives(element, alternatives);
    }

    /**
     * A classList mutation by a run-time token: any of its candidate texts
     * may be added or removed, and without candidates the element's classes
     * are unknown. Either way only certainty is lost, which is what the
     * class queries rely on.
     */
    public recordUiRuntimeClass(value: Value, expression: ts.Expression): void {
        const element = this.uiStaticElement(value);
        if (!element) return;
        const candidates = this.uiStringCandidates(expression);
        if (
            !candidates ||
            candidates.some((token) => !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(token))
        ) {
            writable(element).classShapeKnown = false;
            return;
        }
        for (const token of candidates)
            this.recordUiStaticClass(value, token, "toggle", "");
    }

    /** A child joining `parent`; one that does not join last leaves the child order unknown. */
    public recordUiStaticAppend(
        parent: Value,
        child: Value,
        last = true,
    ): void {
        const parentElement = this.uiStaticElement(parent);
        if (!parentElement) return;
        if (!last) writable(parentElement).childShapeKnown = false;
        if (child.uiStaticId === undefined) {
            writable(parentElement).childCardinalityKnown = false;
            writable(parentElement).childShapeKnown = false;
            return;
        }
        if (this.uiStaticMutationIsDynamic()) {
            parentElement.children.add(child.uiStaticId);
            writable(parentElement).childCardinalityKnown = false;
            for (const element of this.uiStaticElements.values()) {
                if (element.children.has(child.uiStaticId)) {
                    writable(element).childCardinalityKnown = false;
                }
            }
            return;
        }
        for (const element of this.uiStaticElements.values()) {
            element.children.delete(child.uiStaticId);
        }
        const rootIndex = this.uiStaticRootOrder.indexOf(child.uiStaticId);
        if (rootIndex >= 0) this.uiStaticRootOrder.splice(rootIndex, 1);
        parentElement.children.add(child.uiStaticId);
    }

    /**
     * A child joining `reference`'s parent beside it. A reference without a
     * recorded parent leaves the model unchanged, as an unknown receiver's
     * insertBefore does.
     */
    public recordUiStaticSiblingInsertion(
        reference: Value,
        child: Value,
    ): void {
        const id = reference.uiStaticId;
        if (id === undefined) return;
        if (this.uiStaticRootOrder.includes(id)) {
            this.recordUiStaticRootAppend(child);
            return;
        }
        for (const [parentId, parent] of [...this.uiStaticElements])
            if (parent.children.has(id))
                this.recordUiStaticAppend(
                    { kind: "ui-element", cpp: "", uiStaticId: parentId },
                    child,
                    false,
                );
    }

    public recordUiStaticReplaceChildren(parent: Value): void {
        const element = this.uiStaticElement(parent);
        if (!element) return;
        if (this.uiStaticMutationIsDynamic()) {
            writable(element).childCardinalityKnown = false;
            return;
        }
        element.children.clear();
        writable(element).markupChildren = [];
    }

    private uiStaticMutationIsDynamic(): boolean {
        return (
            this.context.isInRuntimeControlFlow() ||
            this.context.isInFrameCallback()
        );
    }

    public recordUiStaticRootAppend(child: Value): void {
        const id = child.uiStaticId;
        const element = this.uiStaticElement(child);
        if (id === undefined || !element || this.uiStaticMutationIsDynamic()) {
            return;
        }
        const previous = this.uiStaticRootOrder.indexOf(id);
        if (previous >= 0) this.uiStaticRootOrder.splice(previous, 1);
        const body = this.uiDocumentRootIds.get("body");
        if (body !== undefined) {
            const children = this.uiStaticElements.get(body)!.children;
            children.delete(id);
            children.add(id);
            return;
        }
        this.uiStaticRootOrder.push(id);
    }

    public recordUiStaticRemoval(element: Value): void {
        const id = element.uiStaticId;
        const staticElement = this.uiStaticElement(element);
        if (id === undefined || !staticElement) {
            return;
        }
        const dynamic = this.uiStaticMutationIsDynamic();
        for (const parent of this.uiStaticElements.values()) {
            if (!parent.children.has(id)) continue;
            if (dynamic) writable(parent).childCardinalityKnown = false;
            else parent.children.delete(id);
        }
        if (dynamic) {
            if (staticElement.tag === "style") {
                this.uiConditionallyRemovedStyles.add(id);
            }
            return;
        }
        const rootIndex = this.uiStaticRootOrder.indexOf(id);
        if (rootIndex >= 0) this.uiStaticRootOrder.splice(rootIndex, 1);
    }

    private recordUiStaticMarkup(
        ownerId: number | undefined,
        children: UiStaticMarkupNode[],
    ): void {
        if (ownerId === undefined) return;
        const owner = this.uiStaticElements.get(ownerId);
        if (owner) writable(owner.markupChildren).push(...children);
    }

    /**
     * The reviewed retained-UI style surface (AP-3). Every property here was
     * reached by the pinned applications, the host pages, or the
     * registered corpus scenes, and lowers with browser-equivalent meaning
     * (directly or through the compatibility rewrites below). A property in
     * none of the four sets refuses at generation naming itself, so an
     * unreviewed declaration can never silently drop into the projection.
     */
    /** Closed markup alternatives one innerHTML write lowers beyond its first. */
    private static readonly UI_MARKUP_ALTERNATIVES = 32;

    /** @unjournaled innerHTML sources whose closed domain is plain text (a pure analysis result). */
    private readonly uiPlainMarkupTexts = new Set<ts.Node>();

    /**
     * Whether strict admission passes `property: value` as an inert hint:
     * deferred mode then has nothing to defer for it.
     */
    public static admitsInertHint(
        property: string,
        value: string | undefined,
    ): boolean {
        if (!INERT_UI_STYLE_PROPERTIES.has(property)) return false;
        const keywords = UiStyleLowering.PRESENTATION_KEYWORDS.get(property);
        return (
            !keywords ||
            (value !== undefined &&
                keywords.includes(value.trim().toLowerCase()))
        );
    }

    /** Construction-site topology used only to prove bounded DOM projections. */
    private readonly uiStaticElements = new EmissionMap<
        number,
        UiStaticElement
    >();

    /** Static element metadata assigned into nullable UI-handle storage. */
    public readonly uiElementMetadataByDataStorage = new EmissionMap<
        string,
        { tag: string; staticId?: number }
    >();

    /** Most recently lowered identity for a createElement expression. */
    public readonly uiStaticIdsByCreation = new EmissionWeakMap<
        ts.CallExpression,
        number
    >();

    public readonly uiPendingClassQueries: UiPendingClassQuery[] =
        emissionArray([]);

    /** Final direct-document order for statically sequenced root mutations. */
    private readonly uiStaticRootOrder: number[] = emissionArray([]);
    private readonly uiDocumentRootIds = new EmissionMap<string, number>();
    private readonly uiConditionallyRemovedStyles = new EmissionSet<number>();

    @journaled private accessor uiElementIds = 0;

    public refuseEngineCanvasContext(site: ts.Node): never {
        return this.context.fail(
            site,
            "The primary canvas already belongs to a Babylon engine; it cannot also acquire a Canvas2D context.",
        );
    }

    /**
     * A host lookup of a canvas the program asks for a 2D context finds a
     * retained canvas, one per id; a canvas handed to createEngine cannot be
     * drawn on as well.
     */
    public hostCanvas(
        id: string,
        tag: string | undefined,
        site: ts.Node,
    ): Pick<Value, "uiCanvas"> {
        if (tag !== "canvas" || !canvasContextIds(this.context).has(id))
            return {};
        if (engineCanvasIds(this.context).has(id))
            this.refuseEngineCanvasContext(site);
        return { uiCanvas: true };
    }

    /**
     * The same reviewed-surface enforcement for one `style.<property>`
     * write or read, where the CSS name is static and the value may be a
     * runtime string.
     */
    public auditUiStylePropertyName(cssName: string, site: ts.Node): void {
        cssName = cssStylePropertyName(cssName);
        if (isCustomStyleProperty(cssName)) return;
        if (DEGRADED_UI_STYLE_PROPERTIES.has(cssName)) {
            this.styles.uiDegradedStyleProperties.add(cssName);
            return;
        }
        if (
            INERT_UI_STYLE_PROPERTIES.has(cssName) ||
            PROJECTED_UI_STYLE_PROPERTIES.has(cssName)
        ) {
            return;
        }
        this.styles.uiStyleRefusal(
            site,
            cssName,
            "it is outside the reviewed retained-UI surface",
        );
    }

    public uiStaticDescendants(rootId: number): {
        elements: Set<number>;
        markup: UiStaticMarkupNode[];
        complete: boolean;
        markupAlternatives: boolean;
    } {
        const elements = new EmissionSet<number>();
        const markup: UiStaticMarkupNode[] = [];
        let complete = true;
        let markupAlternatives = false;
        const addMarkup = (node: UiStaticMarkupNode): void => {
            markup.push(node);
            for (const child of node.children) addMarkup(child);
        };
        const visit = (id: number): void => {
            markupAlternatives ||= this.uiMarkupAlternativeOwners.has(id);
            const parent = this.uiStaticElements.get(id);
            if (!parent) {
                complete = false;
                return;
            }
            complete = complete && parent.childShapeKnown;
            for (const node of parent.markupChildren) addMarkup(node);
            for (const childId of parent.children) {
                if (elements.has(childId)) continue;
                elements.add(childId);
                visit(childId);
            }
        };
        visit(rootId);
        return { elements, markup, complete, markupAlternatives };
    }

    private uiStaticElementAlwaysHasClass(
        element: UiStaticElement,
        className: string,
    ): boolean {
        return (
            element.classAlternatives.length > 0 &&
            element.classAlternatives.every((classes) => classes.has(className))
        );
    }

    public validateUiStaticProjection(): void {
        for (const query of this.uiPendingClassQueries) {
            if (query.root.uiStaticId === undefined) {
                this.context.refuseLoweredSite(
                    query.site,
                    "Retained UI querySelectorAll requires a statically-known retained root.",
                    query.site,
                );
                continue;
            }
            const descendants = this.uiStaticDescendants(query.root.uiStaticId);
            const unknownClass = [...descendants.elements].some(
                (id) => !this.uiStaticElements.get(id)?.classShapeKnown,
            );
            const retainedMatches = [...descendants.elements].filter((id) => {
                const element = this.uiStaticElements.get(id);
                return (
                    element !== undefined &&
                    this.uiStaticElementAlwaysHasClass(element, query.className)
                );
            });
            const markupMatches = descendants.markup.filter((node) =>
                node.classes.has(query.className),
            );
            if (
                !descendants.complete ||
                unknownClass ||
                retainedMatches.length === 0 ||
                markupMatches.length > 0
            ) {
                this.context.refuseLoweredSite(
                    query.site,
                    `Retained UI querySelectorAll('.${query.className}') ` +
                        "requires a complete statically-known retained subtree " +
                        "with at least one matching retained element and no " +
                        "matching innerHTML-only node.",
                    query.site,
                );
            }
        }
    }

    private compileUiStyleString(
        expression: ts.Expression,
        ownerId?: number,
    ): string {
        const staticValue = this.tryUiStaticString(expression);
        if (staticValue !== undefined) {
            const lowered = this.styles.lowerUiAttributeLiteral(
                "style",
                staticValue,
                expression,
            );
            return this.context.cppString(lowered);
        }
        const unwrapped = this.context.unwrap(expression);
        const auditCandidates = (candidate: ts.Expression): void => {
            if (ownerId === undefined || !this.uiStaticElements.has(ownerId))
                return;
            for (const value of this.uiStringCandidates(candidate) ?? [])
                this.styles.lowerUiAttributeLiteral("style", value, expression);
        };
        if (ts.isConditionalExpression(unwrapped)) {
            auditCandidates(unwrapped);
            return (
                `(${this.context.conditions.compileCondition(unwrapped.condition)} ? ` +
                `${this.compileUiStyleString(unwrapped.whenTrue)} : ` +
                `${this.compileUiStyleString(unwrapped.whenFalse)})`
            );
        }
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
        ) {
            const containsConditional = (node: ts.Expression): boolean => {
                const current = this.context.unwrap(node);
                return (
                    ts.isConditionalExpression(current) ||
                    (ts.isBinaryExpression(current) &&
                        current.operatorToken.kind ===
                            ts.SyntaxKind.PlusToken &&
                        (containsConditional(current.left) ||
                            containsConditional(current.right)))
                );
            };
            if (containsConditional(unwrapped)) {
                auditCandidates(unwrapped);
                return (
                    `std::string(${this.compileUiStyleString(unwrapped.left)}) + ` +
                    this.compileUiStyleString(unwrapped.right)
                );
            }
        }
        const sourceParts = this.collectUiStringParts(unwrapped);
        if (sourceParts) {
            const substitutions: ts.Expression[] = [];
            let source = "";
            for (const part of sourceParts) {
                if (typeof part === "string") {
                    source += part;
                } else {
                    source += `__BBLITE_UI_STYLE_${substitutions.length}__`;
                    substitutions.push(part);
                }
            }
            const enclosing = this.styles.numericStyleHoles;
            this.styles.numericStyleHoles = new Set(
                substitutions.flatMap((substitution, index) =>
                    unionMembers(
                        this.context.checker.getTypeAtLocation(substitution),
                    ).every((member) => valueKindOf(member) === "number")
                        ? [index]
                        : [],
                ),
            );
            let lowered: string;
            try {
                lowered = this.styles.lowerUiAttributeLiteral(
                    "style",
                    source,
                    expression,
                );
            } finally {
                this.styles.numericStyleHoles = enclosing;
            }
            const chunks = lowered.split(
                /(__BBLITE_UI_(?:STYLE|ASSET)_\d+__)/g,
            );
            const parts: string[] = [];
            for (const chunk of chunks) {
                if (!chunk) continue;
                const marker = chunk.match(
                    /^__BBLITE_UI_(STYLE|ASSET)_(\d+)__$/,
                );
                if (!marker) {
                    parts.push(this.context.cppString(chunk));
                    continue;
                }
                const substitution = this.uiTemplateSubstitutionCpp(
                    substitutions[Number(marker[2])]!,
                    "Native UI cssText",
                );
                parts.push(substitution);
            }
            this.context.reachJsData();
            return `bbl::js::concat(${parts.join(", ")})`;
        }
        this.context.fail(
            expression,
            "Native UI cssText must be a template or static fragments joined by string concatenation or a conditional.",
        );
    }

    /**
     * Where a stylesheet's text is written: through the argument of each
     * inlined call whose read-only parameter carries it, to a constant's
     * initializer. The sheet's refusals and traps point there.
     */
    private uiSheetSource(expression: ts.Expression): ts.Expression {
        let source = expression;
        for (;;) {
            const node = this.context.unwrap(source);
            if (!ts.isIdentifier(node)) return source;
            let next: ts.Expression;
            try {
                next =
                    this.context.userFunctions.inlinedArgument(node, (name) =>
                        this.context.bindings.scopeOf(name),
                    ) ?? this.context.evaluator.resolveStaticExpression(node);
            } catch (error) {
                if (error instanceof CompileError) return source;
                throw error;
            }
            if (next === node) {
                const declaration = declaredSymbol(
                    this.context.checker,
                    node,
                )?.valueDeclaration;
                if (declaration && ts.isParameter(declaration)) {
                    // Shared native bodies cannot attach a caller's sheet source.
                    // The shared-body probe retries this operation at its call site.
                    this.context.compileStringLiteral(node);
                    this.context.fail(
                        node,
                        "Stylesheet text through a parameter requires a call-site specialization.",
                        "static-value-required",
                    );
                }
                return source;
            }
            source = next;
        }
    }

    /**
     * Classify missing CSS runtime work without swallowing a compiler
     * refusal: text generation cannot read refuses at its own lowering.
     */
    private deferredUiStyleCapabilities(
        expression: ts.Expression,
        sheet: boolean,
    ): string[] {
        if (!this.context.options.deferredCapabilities) return [];
        let source = this.tryUiStaticString(expression);
        if (source === undefined) {
            const parts = sheet
                ? undefined
                : this.collectUiStringParts(expression);
            if (!parts) return [];
            source = parts
                .map((part) =>
                    typeof part === "string" ? part : "__BBLITE_DYNAMIC_CSS__",
                )
                .join("");
        }
        const capabilities = new Set<string>();
        const visit = (declarations: string): void => {
            UiStyleLowering.forEachUiStyleDeclaration(
                stripUiCssComments(declarations),
                (declaration) => {
                    const colon = declaration.indexOf(":");
                    if (colon < 0) return;
                    const property = cssPropertyName(
                        declaration.slice(0, colon).trim(),
                    );
                    const value = declaration.slice(colon + 1).trim();
                    if (UiProjection.admitsInertHint(property, value)) return;
                    const capability = deferredUiStyleCapability(
                        property,
                        value,
                    );
                    if (capability) capabilities.add(capability);
                },
            );
        };
        if (sheet) visitUiStyleSheetDeclarations(source, visit);
        else visit(source);
        return [...capabilities];
    }

    /** Evaluate the retained receiver and string normally, then fail at installation. */
    private emitDeferredUiStyle(
        element: Value,
        expression: ts.Expression,
        site: ts.Node,
        capabilities: readonly string[],
        signature: string,
        knownValue?: Value,
    ): boolean {
        if (!this.context.options.deferredCapabilities || !capabilities.length)
            return false;
        pinDetached(this.context, element, "style_receiver");
        const cpp = this.uiStringCpp(
            expression,
            "Deferred UI style operation",
            knownValue,
        );
        this.context.emitDiscardedValue({ kind: "string", cpp });
        for (const id of capabilities) {
            const trap = this.context.deferredCapabilities.emitKnown(site, {
                id,
                origin: "css",
                operation: "write",
                signature,
                timing: "throw",
            });
            if (trap) this.context.emitDiscardedValue(trap);
        }
        return true;
    }

    /**
     * Parse, in one browser session per compile, every markup source the
     * program's innerHTML writes can lower (`uiMarkupForm`, each branch of
     * structured markup), and every string literal that opens a tag, which
     * a write reaches through a parameter or binding. A write whose form
     * refuses is left to its own lowering, which reports it.
     */
    private prefetchUiMarkup(): void {
        if (this.uiMarkupPrefetched) return;
        this.uiMarkupPrefetched = true;
        const candidates: string[] = [];
        const visit = (node: ts.Node): void => {
            if (ts.isStringLiteralLike(node) && /<[A-Za-z!/]/.test(node.text))
                candidates.push(node.text);
            else if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(node.left) &&
                node.left.name.text === "innerHTML"
            ) {
                try {
                    const domains: UiMarkupDomains = new Map();
                    const form = this.uiMarkupForm(node.right, domains);
                    candidates.push(
                        ...(form.kind === "structured"
                            ? uiMarkupSources(
                                  this.uiMarkupParts(node.right, domains),
                                  UiProjection.UI_MARKUP_ALTERNATIVES + 1,
                              )
                            : isDomReceiver(
                                    this.context,
                                    node.left.expression,
                                    "SVGElement",
                                )
                              ? [svgContentDocument(form.source)]
                              : [form.source]),
                    );
                } catch (error) {
                    if (!(error instanceof CompileError)) throw error;
                }
            }
            ts.forEachChild(node, visit);
        };
        for (const source of this.context.sourceFiles()) visit(source);
        parseHtmlFragments(candidates);
    }

    /**
     * `imageSources`, when given, admits a runtime operand as a whole img
     * `src` and collects its hole index; elsewhere attribute values are static.
     */
    private lowerUiMarkupLiteral(
        value: string,
        site?: ts.Node,
        ownerId?: number,
        imageSources?: Set<number>,
    ): string {
        this.prefetchUiMarkup();
        const fail = (message: string): never => {
            if (site) this.context.fail(site, `Native UI innerHTML ${message}`);
            this.context.failAtFile(`Native UI innerHTML ${message}`);
        };
        const roots: UiStaticMarkupNode[] = [];
        let nextMarkupNodeId =
            ownerId === undefined
                ? 0
                : (this.uiMarkupNodeIds.get(ownerId) ?? 0);
        interface SvgPaint {
            usesCurrentColor: boolean;
            usesLiteralPaint: boolean;
            fill: string;
            stroke: string;
        }
        const escapeAttribute = (text: string): string =>
            text
                .replaceAll("&", "&amp;")
                .replaceAll('"', "&quot;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;");
        const escapeText = (text: string): string =>
            text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
        const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
        const pathData =
            /^(?:(?:[MmLlHhVvCcSsQqTtAaZz])|(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|[\s,])*$/;
        const svgAttributeSchemas: Record<
            "svg" | "path" | "rect" | "image",
            {
                allowed: ReadonlySet<string>;
                numeric: ReadonlySet<string>;
            }
        > = {
            svg: {
                allowed: new EmissionSet([
                    "viewbox",
                    "fill",
                    "stroke",
                    "stroke-width",
                    "stroke-linecap",
                    "stroke-linejoin",
                    "width",
                    "height",
                    "xmlns",
                    "preserveaspectratio",
                ]),
                numeric: new EmissionSet(["width", "height", "stroke-width"]),
            },
            path: {
                allowed: new EmissionSet([
                    "d",
                    "fill",
                    "stroke",
                    "stroke-width",
                    "stroke-linecap",
                    "stroke-linejoin",
                ]),
                numeric: new EmissionSet(["stroke-width"]),
            },
            rect: {
                allowed: new EmissionSet([
                    "x",
                    "y",
                    "width",
                    "height",
                    "rx",
                    "ry",
                    "fill",
                    "stroke",
                    "stroke-width",
                ]),
                numeric: new EmissionSet([
                    "x",
                    "y",
                    "width",
                    "height",
                    "rx",
                    "ry",
                    "stroke-width",
                ]),
            },
            // A packaged raster drawn at its viewport rectangle; the PAL
            // inlines it for RmlUi's SVG plugin.
            image: {
                allowed: new EmissionSet([
                    "href",
                    "x",
                    "y",
                    "width",
                    "height",
                    "preserveaspectratio",
                ]),
                numeric: new EmissionSet(["x", "y", "width", "height"]),
            },
        };
        const markupHole = new RegExp(UI_MARKUP_HOLE_PATTERN, "i");
        // The browser's tree for the markup; a runtime operand stands in it as
        // a text placeholder, which may sit only where text does.
        const lowerNodes = (
            nodes: readonly HtmlFragmentNode[],
            parent: UiStaticMarkupNode | undefined,
            svgPaint: SvgPaint | undefined,
        ): string =>
            nodes.map((node) => lowerNode(node, parent, svgPaint)).join("");
        const lowerNode = (
            node: HtmlFragmentNode,
            parent: UiStaticMarkupNode | undefined,
            insideSvgPaint: SvgPaint | undefined,
        ): string => {
            const insideSvg = insideSvgPaint !== undefined;
            if ("comment" in node) {
                // Keep the source so comment-only markup still refuses DOM
                // traversal: the retained tree has no comment-node records.
                return `<!--${escapeAttribute(node.comment)}-->`;
            }
            if (node.tag === undefined) {
                if (insideSvg && node.text.trim().length > 0)
                    fail("does not support text inside <svg>.");
                if (new RegExp(`</?${UI_MARKUP_HOLE_PATTERN}`).test(node.text))
                    fail("requires a static tag name.");
                return escapeText(node.text);
            }
            const tag = node.tag.toLowerCase();
            // Controls own state only as retained elements (`emitUiAuthoredMarkup`).
            if (
                !insideSvg &&
                ["input", "select", "option", "textarea"].includes(tag)
            )
                fail(
                    `form control <${tag}> requires static markup assigned to innerHTML.`,
                );
            const svgPaint: SvgPaint | undefined =
                tag === "svg"
                    ? {
                          usesCurrentColor: false,
                          usesLiteralPaint: false,
                          fill: "black",
                          stroke: "none",
                      }
                    : insideSvgPaint;
            if (
                (!insideSvg &&
                    !/^(?:div|span|h1|h2|p|button|b|strong|a|label|img|svg)$/.test(
                        tag,
                    )) ||
                (insideSvg && !/^(?:path|rect|image)$/.test(tag))
            ) {
                fail(`tag '<${tag}>' is outside the bounded HTML/SVG subset.`);
            }
            const attributes = Object.entries(node.attributes ?? {}).map(
                ([name, attributeValue]) => ({ name, value: attributeValue }),
            );
            const classes = new EmissionSet<string>();
            const attributeNames = new EmissionSet<string>();
            const loweredAttributes: Array<{ name: string; value: string }> =
                [];
            const validateSharedSvgAttribute = (
                name: string,
                lowerName: string,
                value: string,
            ): string => {
                if (
                    (lowerName === "fill" || lowerName === "stroke") &&
                    !supportedUiSvgPaint(value)
                ) {
                    fail(
                        `attribute '${name}' on <${tag}> has an unsupported color.`,
                    );
                }
                if (supportedUiSvgKeyword(lowerName, value) === false) {
                    fail(`attribute '${lowerName}' has an unsupported value.`);
                }
                return value.toLowerCase() === "currentcolor" ? "white" : value;
            };
            let percentageViewport = false;
            for (const attribute of attributes) {
                const name = attribute.name;
                const lowerName = name.toLowerCase();
                attributeNames.add(lowerName);
                if (markupHole.test(name))
                    fail(`requires static attribute names on <${tag}>.`);
                const imageHole =
                    tag === "img" && lowerName === "src"
                        ? uiMarkupHoleIndex(attribute.value)
                        : undefined;
                if (imageHole !== undefined && imageSources)
                    imageSources.add(imageHole);
                else if (attribute.value.includes(UI_MARKUP_HOLE_PREFIX)) {
                    fail(
                        tag === "img" && lowerName === "src"
                            ? "requires an img src that is static or one runtime operand as a whole."
                            : `requires static attribute '${name}' on <${tag}>.`,
                    );
                }
                let attributeValue = attribute.value;
                // A root viewport may be a percentage of its CSS box.
                const viewportPercentage =
                    tag === "svg" &&
                    (lowerName === "width" || lowerName === "height") &&
                    /^(?:\d+(?:\.\d*)?|\.\d+)%$/.test(attributeValue.trim());
                percentageViewport ||= viewportPercentage;
                if (!insideSvg && tag !== "svg") {
                    const allowed = new EmissionSet([
                        "class",
                        "style",
                        "id",
                        "role",
                        "hidden",
                        "draggable",
                        ...(tag === "button" ? ["type", "disabled"] : []),
                        ...(tag === "a" ? ["href", "target", "rel"] : []),
                        ...(tag === "img"
                            ? [
                                  "src",
                                  "alt",
                                  "width",
                                  "height",
                                  "fetchpriority",
                                  "loading",
                              ]
                            : []),
                    ]);
                    if (
                        !allowed.has(lowerName) &&
                        !isUiMetadataAttribute(lowerName)
                    ) {
                        fail(
                            `attribute '${name}' is not supported on <${tag}>.`,
                        );
                    }
                    if (tag === "img" && lowerName === "src") {
                        if (!imageHole)
                            this.registerImageSource(attributeValue);
                    } else if (
                        tag === "img" &&
                        (lowerName === "width" || lowerName === "height") &&
                        !/^\d+$/.test(attributeValue)
                    ) {
                        fail(
                            `<img> ${lowerName} requires a nonnegative integer.`,
                        );
                    } else if (lowerName === "class") {
                        for (const className of attributeValue
                            .split(/\s+/)
                            .filter(Boolean)) {
                            if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(className)) {
                                fail(`class '${className}' is not valid.`);
                            }
                            classes.add(className);
                        }
                    } else if (lowerName === "hidden") {
                        attributeValue = this.styles.lowerUiAttributeLiteral(
                            lowerName,
                            attributeValue,
                            site,
                        );
                    } else if (
                        lowerName === "draggable" &&
                        attributeValue.toLowerCase() !== "false"
                    ) {
                        fail(
                            "draggable supports only 'false'; authored drags are unavailable.",
                        );
                    } else if (
                        lowerName === "fetchpriority" &&
                        !/^(?:auto|high|low)$/i.test(attributeValue)
                    ) {
                        fail("<img> fetchpriority requires auto, high or low.");
                    } else if (lowerName === "style") {
                        attributeValue = this.styles.lowerUiAttributeLiteral(
                            "style",
                            attributeValue,
                            site,
                        );
                        if (/^(?:div|h1|h2|p)$/.test(tag)) {
                            attributeValue = `display:block;${attributeValue}`;
                        }
                    } else if (
                        lowerName === "type" &&
                        attributeValue.toLowerCase() !== "button"
                    ) {
                        fail("<button> supports only type='button'.");
                    } else if (
                        lowerName === "href" &&
                        !/^https:\/\//i.test(attributeValue)
                    ) {
                        fail("<a> requires a static HTTPS href.");
                    } else if (
                        lowerName === "target" &&
                        attributeValue !== "_blank"
                    ) {
                        fail("<a> supports only target='_blank'.");
                    } else if (
                        lowerName === "rel" &&
                        attributeValue !== "noopener"
                    ) {
                        fail("<a> supports only rel='noopener'.");
                    }
                } else {
                    const svgTag = tag as keyof typeof svgAttributeSchemas;
                    const schema = svgAttributeSchemas[svgTag];
                    if (
                        !schema.allowed.has(lowerName) &&
                        !isUiMetadataAttribute(lowerName)
                    ) {
                        fail(
                            `attribute '${name}' is not supported on <${tag}>.`,
                        );
                    }
                    if (
                        schema.numeric.has(lowerName) &&
                        !numeric.test(attributeValue) &&
                        !viewportPercentage
                    ) {
                        fail(
                            `attribute '${name}' on <${tag}> must be numeric.`,
                        );
                    }
                    if (
                        tag === "path" &&
                        lowerName === "d" &&
                        !pathData.test(attributeValue)
                    ) {
                        fail(
                            "attribute 'd' contains unsupported SVG path data.",
                        );
                    }
                    if (
                        tag === "svg" &&
                        lowerName === "viewbox" &&
                        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)){3}$/.test(
                            attributeValue.trim(),
                        )
                    ) {
                        fail("attribute 'viewBox' must contain four numbers.");
                    }
                    if (
                        tag === "svg" &&
                        lowerName === "xmlns" &&
                        attributeValue !== "http://www.w3.org/2000/svg"
                    ) {
                        fail("attribute 'xmlns' has an unsupported value.");
                    }
                    if (tag === "image" && lowerName === "href") {
                        if (
                            !/^[^:?#&"<>\\]+\.(?:png|jpe?g)$/i.test(
                                attributeValue,
                            )
                        )
                            fail(
                                "<image> href requires a packaged PNG or JPEG path.",
                            );
                        this.registerImageSource(attributeValue);
                    }
                    if (
                        (tag === "image" || tag === "svg") &&
                        lowerName === "preserveaspectratio" &&
                        !/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(
                            attributeValue.trim(),
                        )
                    ) {
                        fail(
                            `<${tag}> preserveAspectRatio requires none or an alignment with meet or slice.`,
                        );
                    }
                    if (
                        tag === "image" &&
                        (lowerName === "width" || lowerName === "height") &&
                        Number(attributeValue) < 0
                    ) {
                        fail(`<image> ${lowerName} must be nonnegative.`);
                    }
                }
                if (tag === "svg" || tag === "path" || tag === "rect") {
                    attributeValue = validateSharedSvgAttribute(
                        name,
                        lowerName,
                        attributeValue,
                    );
                }
                if (
                    tag === "svg" &&
                    svgPaint &&
                    (lowerName === "fill" || lowerName === "stroke")
                ) {
                    svgPaint[lowerName] = attribute.value.trim().toLowerCase();
                }
                loweredAttributes.push({
                    // The PAL replaces a packaged image reference with its data,
                    // and requires an author size where a percentage viewport
                    // stood (RmlUi would read it as pixels).
                    name: viewportPercentage
                        ? `data-bbl-viewport-${lowerName}`
                        : lowerName === "viewbox"
                          ? "viewBox"
                          : lowerName === "preserveaspectratio"
                            ? "preserveAspectRatio"
                            : tag === "image" && lowerName === "href"
                              ? "data-bbl-href"
                              : lowerName,
                    value: attributeValue,
                });
            }
            // The rasterized document stretches to the root's box: exact only
            // when a percentage viewport does not letterbox its viewBox.
            if (
                percentageViewport &&
                attributes
                    .find(
                        (attribute) =>
                            attribute.name.toLowerCase() ===
                            "preserveaspectratio",
                    )
                    ?.value.trim() !== "none"
            )
                fail(
                    "a percentage viewport requires preserveAspectRatio none: the viewBox stretches to the box.",
                );
            // currentColor tints the whole rasterized SVG, an image included.
            if (tag === "image" && svgPaint) {
                svgPaint.usesLiteralPaint = true;
                if (svgPaint.usesCurrentColor)
                    fail(
                        "cannot mix currentColor with an <image> because whole-image tinting would recolor it.",
                    );
            }
            if ((tag === "path" || tag === "rect") && svgPaint) {
                const declaredPaint = (name: "fill" | "stroke"): string =>
                    attributes
                        .find(
                            (attribute) =>
                                attribute.name.toLowerCase() === name,
                        )
                        ?.value.trim()
                        .toLowerCase() ?? svgPaint[name];
                for (const paint of [
                    declaredPaint("fill"),
                    declaredPaint("stroke"),
                ]) {
                    if (paint === "none") continue;
                    if (paint === "currentcolor") {
                        svgPaint.usesCurrentColor = true;
                    } else {
                        svgPaint.usesLiteralPaint = true;
                    }
                }
                if (svgPaint.usesCurrentColor && svgPaint.usesLiteralPaint) {
                    fail(
                        "cannot mix currentColor with literal SVG paints (including the implicit default fill:black) because whole-image tinting would recolor the other paint; 'none' is non-paint.",
                    );
                }
            }
            if (tag === "path" && !attributeNames.has("d")) {
                fail("<path> requires static path data in attribute 'd'.");
            }
            // x and y default to 0; a rect without a size draws nothing.
            if (
                tag === "rect" &&
                !["width", "height"].every((name) => attributeNames.has(name))
            ) {
                fail("<rect> requires static width and height.");
            }
            if (
                tag === "image" &&
                !["href", "width", "height"].every((name) =>
                    attributeNames.has(name),
                )
            ) {
                fail("<image> requires a static href, width and height.");
            }
            const lowered: UiStaticMarkupNode = {
                id: nextMarkupNodeId++,
                tag,
                classes,
                attributes: new EmissionMap(
                    loweredAttributes.map(({ name, value }) => [
                        name.toLowerCase(),
                        value,
                    ]),
                ),
                children: [],
            };
            if (parent) parent.children.push(lowered);
            else roots.push(lowered);
            if (tag === "svg") this.context.reachFeature("ui:inline-svg", site);
            if (tag === "image")
                this.context.reachFeature("ui:svg-image", site);
            const children = lowerNodes(node.children ?? [], lowered, svgPaint);
            const renderedAttributes = loweredAttributes
                .map(
                    ({ name, value: attributeValue }) =>
                        ` ${name}="${escapeAttribute(attributeValue)}"`,
                )
                .join("");
            const currentColor =
                tag === "svg" && svgPaint?.usesCurrentColor
                    ? ' data-bbl-current-color="true"'
                    : "";
            const opening = `<${tag}${renderedAttributes} data-bbl-node="${lowered.id}"`;
            // Void elements and SVG shapes close themselves, as RML spells them.
            if (
                tag === "img" ||
                tag === "path" ||
                tag === "rect" ||
                tag === "image"
            )
                return `${opening}/>${children}`;
            return `${opening}${currentColor}>${children}</${tag}>`;
        };
        const output = lowerNodes(
            parseHtmlFragment(value),
            undefined,
            undefined,
        );
        if (ownerId !== undefined)
            this.uiMarkupNodeIds.set(ownerId, nextMarkupNodeId);
        this.recordUiStaticMarkup(ownerId, roots);
        return output;
    }

    /**
     * How an innerHTML value lowers: a static string, a flat template or
     * concatenation whose runtime operands become holes, or structured
     * markup (choices or stored markup).
     */
    private uiMarkupForm(
        expression: ts.Expression,
        domains: UiMarkupDomains,
    ):
        | { kind: "static"; source: string }
        | { kind: "flat"; source: string; substitutions: ts.Expression[] }
        | { kind: "structured" } {
        const staticValue = this.tryUiStaticString(expression);
        if (staticValue !== undefined)
            return { kind: "static", source: staticValue };
        const unwrapped = this.context.unwrap(expression);
        const sourceParts = ts.isConditionalExpression(unwrapped)
            ? undefined
            : this.collectUiStringParts(unwrapped);
        if (
            !sourceParts ||
            sourceParts.some(
                (part) =>
                    typeof part !== "string" &&
                    (ts.isConditionalExpression(this.context.unwrap(part)) ||
                        this.uiStoredMarkupShapes(part) ||
                        this.uiMarkupAlternatives(part, domains)),
            )
        )
            return { kind: "structured" };
        const substitutions: ts.Expression[] = [];
        let source = "";
        for (const part of sourceParts) {
            if (typeof part === "string") {
                source += part;
            } else {
                source += uiMarkupHole(substitutions.length);
                substitutions.push(part);
            }
        }
        return { kind: "flat", source, substitutions };
    }

    private compileUiMarkupString(
        expression: ts.Expression,
        ownerId?: number,
    ): string {
        const domains: UiMarkupDomains = new Map();
        const form = this.uiMarkupForm(expression, domains);
        if (form.kind === "static")
            return this.context.cppString(
                this.lowerUiMarkupLiteral(form.source, expression, ownerId),
            );
        if (form.kind === "structured")
            return this.compileUiStructuredMarkup(expression, domains, ownerId);
        const { source, substitutions } = form;
        const imageSources = new Set<number>();
        const lowered = this.lowerUiMarkupLiteral(
            source,
            expression,
            ownerId,
            imageSources,
        );
        this.context.reachJsData();
        return this.uiMarkupConcat(lowered, (index) => {
            const text = this.uiTemplateSubstitutionCpp(
                substitutions[index]!,
                "Native UI innerHTML",
            );
            return imageSources.has(index)
                ? this.uiMarkupImageSourceCpp(
                      text,
                      [substitutions[index]!],
                      expression,
                  )
                : text;
        });
    }

    private uiMarkupConcat(
        lowered: string,
        substitution: (index: number) => string,
    ): string {
        const parts = uiMarkupChunks(lowered).map((chunk) =>
            typeof chunk === "number"
                ? `bbl::ui_escape_rml(${substitution(chunk)})`
                : this.context.cppString(chunk),
        );
        return `bbl::js::concat(${parts.join(", ")})`;
    }

    /**
     * Markup creating form controls, or any markup an SVG element receives,
     * parsed into its element tree: a static string, or a flat template whose
     * runtime operands are text (escaped, as in projected markup), each a hole
     * the tree's text or an attribute value holds. An attribute generation
     * decides ({@link GENERATION_ATTRIBUTES}) takes none.
     */
    private uiAuthoredMarkup(
        expression: ts.Expression,
        svgReceiver: boolean,
    ):
        | {
              nodes: UiAuthoredMarkupNode[];
              substitutions: readonly ts.Expression[];
          }
        | undefined {
        const fail = (message: string): never =>
            this.context.fail(expression, `Native UI innerHTML ${message}`);
        const form = this.uiMarkupForm(expression, new Map());
        if (form.kind === "structured") {
            if (svgReceiver)
                fail(
                    "on an SVG element requires a static string or a flat template.",
                );
            return undefined;
        }
        this.prefetchUiMarkup();
        if (!svgReceiver && !createsFormControls(form.source)) return undefined;
        const nodes = svgReceiver
            ? parseAuthoredSvgMarkup(form.source, fail)
            : parseAuthoredMarkup(form.source, fail);
        const holed = (node: UiAuthoredMarkupNode): boolean =>
            node.kind === "element" &&
            (node.tag.includes(UI_MARKUP_HOLE_PREFIX) ||
                node.attributes.some(
                    (attribute) =>
                        new RegExp(UI_MARKUP_HOLE_PATTERN, "i").test(
                            attribute.name,
                        ) ||
                        (GENERATION_ATTRIBUTES.has(attribute.name) &&
                            attribute.value.includes(UI_MARKUP_HOLE_PREFIX) &&
                            uiImageSourceHole(node, attribute) === undefined),
                ) ||
                node.children.some(holed));
        if (nodes.some(holed))
            fail(
                `${svgReceiver ? "on an SVG element" : "with form controls"} takes runtime text in text and attribute values, not in tag or attribute names or ${[...GENERATION_ATTRIBUTES].join(", ")}.`,
            );
        return {
            nodes,
            substitutions: form.kind === "flat" ? form.substitutions : [],
        };
    }

    /**
     * Builds static form-control or SVG markup as the retained elements
     * createElement or createElementNS would create, so its controls own
     * value, checkedness, selectedness and listeners, and its shapes draw as
     * retained SVG. Each element is complete before it joins its parent.
     */
    private emitUiAuthoredMarkup(
        receiver: Value,
        engine: string,
        {
            nodes,
            substitutions,
        }: NonNullable<ReturnType<UiProjection["uiAuthoredMarkup"]>>,
        site: ts.Expression,
    ): void {
        // An SVG image's runtime href selects among packaged candidates.
        const imageSources = new Set<number>();
        const findImageSources = (node: UiAuthoredMarkupNode): void => {
            if (node.kind !== "element") return;
            for (const attribute of node.attributes) {
                const hole = uiImageSourceHole(node, attribute);
                if (hole !== undefined) imageSources.add(hole);
            }
            node.children.forEach(findImageSources);
        };
        nodes.forEach(findImageSources);
        // The template's operands run before the assignment, in order.
        const texts = substitutions.map((substitution, index) =>
            imageSources.has(index)
                ? this.context.bindings.pinValueToTemporary(
                      {
                          kind: "string",
                          cpp: this.runtimeUiImageSource(substitution),
                          dataType: { kind: "string" },
                      },
                      "markup_image",
                      substitution,
                  ).cpp
                : this.uiTemplateValueCpp(
                      this.context.bindings.pinValueToTemporary(
                          this.context.compileValue(substitution),
                          "markup_text",
                          substitution,
                      ),
                      substitution,
                      "Native UI innerHTML",
                  ),
        );
        const textCpp = (value: string): string => {
            if (!value.includes(UI_MARKUP_HOLE_PREFIX))
                return this.context.cppString(value);
            this.context.reachJsData();
            const parts = uiMarkupChunks(value).map((chunk) =>
                typeof chunk === "number"
                    ? texts[chunk]!
                    : this.context.cppString(chunk),
            );
            return `bbl::js::concat(${parts.join(", ")})`;
        };
        let linkNavigation = false;
        this.recordUiStaticReplaceChildren(receiver);
        this.context.emit({
            kind: "expression",
            code: `bbl::ui_set_inner_rml(${engine}, ${receiver.cpp}, "");`,
        });
        const emit = (code: string): void =>
            this.context.emit({ kind: "expression", code: `${code};` });
        const build = (parent: Value, node: UiAuthoredMarkupNode): void => {
            if (node.kind === "text") {
                this.recordUiStaticAppend(parent, {
                    kind: "ui-element",
                    cpp: "",
                    uiStaticId: this.createUiStaticElement("#text"),
                });
                emit(
                    `bbl::ui_append_text(${engine}, ${parent.cpp}, ${textCpp(node.text)})`,
                );
                return;
            }
            const name =
                this.context.allocateTemporaryCppName("markup_element");
            this.context.emit({
                kind: "declaration",
                type: "const auto",
                name,
                initializer: `bbl::ui_create_${node.svg ? "svg_" : ""}element(${engine}, ${this.context.cppString(node.tag)})`,
            });
            if (node.svg) this.context.reachFeature("ui:inline-svg", site);
            if (node.svg && node.tag === "image")
                this.context.reachFeature("ui:svg-image", site);
            const element: Value = {
                kind: "ui-element",
                cpp: name,
                engineCpp: engine,
                uiTag: node.tag,
                uiStaticId: this.createUiStaticElement(node.tag),
            };
            // A link navigates as `location.assign` does (docs/ui.md).
            if (
                node.tag === "a" &&
                !linkNavigation &&
                node.attributes.some(({ name }) => name === "href") &&
                linksThisContext(
                    Object.fromEntries(
                        node.attributes.map(({ name, value }) => [name, value]),
                    ),
                )
            ) {
                linkNavigation = true;
                emit(linkNavigationCpp(this.context, engine, site));
            }
            for (const attribute of node.attributes) {
                const value = this.styles.lowerUiAttributeLiteral(
                    attribute.name,
                    attribute.value,
                    site,
                );
                if (
                    node.svg &&
                    node.tag === "image" &&
                    attribute.name === "href" &&
                    !value.includes(UI_MARKUP_HOLE_PREFIX)
                )
                    this.registerImageSource(value);
                if (attribute.name === "class" || attribute.name === "id")
                    this.recordUiStaticAttribute(
                        element,
                        attribute.name,
                        site,
                        value,
                    );
                emit(
                    `bbl::ui_set_attribute(${engine}, ${name}, ${this.context.cppString(attribute.name)}, ${textCpp(value)})`,
                );
            }
            const [text] = node.children;
            if (node.children.length === 1 && text?.kind === "text")
                emit(
                    `bbl::ui_set_text(${engine}, ${name}, ${textCpp(text.text)})`,
                );
            else for (const child of node.children) build(element, child);
            emit(
                `static_cast<void>(bbl::ui_append_child(${engine}, ${parent.cpp}, ${name}))`,
            );
            this.recordUiStaticAppend(parent, element);
        };
        for (const node of nodes) build(receiver, node);
    }

    /**
     * The shapes of a value whose fixed fragments carry markup. Several whole
     * closed values are selected by value instead (the string domain).
     */
    private uiStoredMarkupShapes(
        expression: ts.Expression,
    ): readonly UiMarkupShape[] | undefined {
        const shapes = uiMarkupValueShapes(expression, {
            checker: this.context.checker,
            immutable: (node) =>
                this.context.bindings.isImmutableVariable(node),
            rebound: (node) =>
                this.context.sharedClosures.identifierIsRebound(node),
        });
        const markup = shapes.some((shape) =>
            shape.some((part) => typeof part === "string" && /[<>]/.test(part)),
        );
        return markup &&
            (shapes.length === 1 ||
                shapes.some((shape) => uiMarkupSplit(shape) !== undefined))
            ? shapes
            : undefined;
    }

    /** Whether a stored string holds `shape`'s fixed fragments around its span. */
    private uiMarkupShapeTest(value: string, shape: UiMarkupShape): string {
        const split = uiMarkupSplit(shape);
        if (!split)
            return `${value} == ${this.context.cppString(uiMarkupText(shape))}`;
        const { before, after } = split;
        return [
            `bbl::js::string_length(${value}) >= ${before.length + after.length}`,
            ...(before
                ? [
                      `bbl::js::string_starts_with(${value}, ${this.context.cppString(before)})`,
                  ]
                : []),
            ...(after
                ? [
                      `bbl::js::string_ends_with(${value}, ${this.context.cppString(after)})`,
                  ]
                : []),
        ].join(" && ");
    }

    /** The closed authored markups a runtime text holds one of (its closed string domain). */
    private uiMarkupAlternatives(
        expression: ts.Expression,
        domains: UiMarkupDomains,
    ): readonly string[] | undefined {
        const node = this.context.unwrap(expression);
        if (domains.has(node)) return domains.get(node);
        const texts = stringDomain(this.context, node, {
            label: "Native UI innerHTML markup",
        });
        const alternatives = texts?.some((text) => /[<>]/.test(text))
            ? texts
            : undefined;
        // A closed set of texts without tags or character references
        // parses to that text: written as markup, it is its text content.
        if (
            texts?.length &&
            !alternatives &&
            texts.every((text) => !/[<&]/.test(text))
        )
            this.uiPlainMarkupTexts.add(node);
        domains.set(node, alternatives);
        return alternatives;
    }

    /** The closed markup parts of an innerHTML source: text, runtime text, stored markup, choices and selections. */
    private uiMarkupParts(
        source: ts.Expression,
        domains: UiMarkupDomains,
    ): UiMarkupPart[] {
        const exact = this.tryUiStaticString(source);
        if (exact !== undefined) return [exact];
        const node = this.context.unwrap(source);
        if (ts.isTemplateExpression(node))
            return [
                node.head.text,
                ...node.templateSpans.flatMap((span) => [
                    ...this.uiMarkupParts(span.expression, domains),
                    span.literal.text,
                ]),
            ];
        if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
            valueKindOf(this.context.checker.getTypeAtLocation(node)) ===
                "string"
        )
            return [
                ...this.uiMarkupParts(node.left, domains),
                ...this.uiMarkupParts(node.right, domains),
            ];
        if (ts.isConditionalExpression(node))
            return [
                {
                    kind: "choice",
                    condition: node.condition,
                    yes: this.uiMarkupParts(node.whenTrue, domains),
                    no: this.uiMarkupParts(node.whenFalse, domains),
                },
            ];
        const shapes = this.uiStoredMarkupShapes(node);
        if (shapes) {
            if (
                shapes.some(
                    (shape) =>
                        shape.filter((part) => typeof part !== "string")
                            .length > 1,
                )
            )
                this.context.fail(
                    source,
                    "Native UI stored markup requires one runtime text span within fixed authored fragments.",
                );
            return [{ kind: "stored", expression: source, shapes }];
        }
        const alternatives = this.uiMarkupAlternatives(node, domains);
        if (alternatives)
            return [{ kind: "selected", expression: source, alternatives }];
        return [{ kind: "text", expression: source }];
    }

    /** Closed structure is parsed after branches are selected; runtime text remains escaped. */
    private compileUiStructuredMarkup(
        expression: ts.Expression,
        domains: UiMarkupDomains,
        ownerId?: number,
    ): string {
        const sourceParts = this.uiMarkupParts(expression, domains);
        if (
            sourceParts.length === 1 &&
            typeof sourceParts[0] !== "string" &&
            sourceParts[0]?.kind === "text" &&
            !this.uiPlainMarkupTexts.has(
                this.context.unwrap(sourceParts[0].expression),
            )
        )
            this.context.fail(
                expression,
                "Native UI innerHTML requires closed authored markup provenance.",
            );
        let remaining = UiProjection.UI_MARKUP_ALTERNATIVES;
        const hasChoices = (parts: readonly UiMarkupPart[]): boolean =>
            parts.some(
                (part) =>
                    typeof part !== "string" &&
                    (part.kind === "choice" ||
                        (part.kind === "selected" &&
                            part.alternatives.length > 1) ||
                        (part.kind === "stored" && part.shapes.length > 1)),
            );
        if (ownerId !== undefined && hasChoices(sourceParts))
            this.uiMarkupAlternativeOwners.add(ownerId);
        const snapshot = (source: ts.Expression): string => {
            const value = this.context.bindings.pinValueToTemporary(
                this.context.compileValue(source),
                "markup_text",
                source,
            );
            return this.uiTemplateValueCpp(
                value,
                source,
                "Native UI innerHTML",
            );
        };
        // Each hole's text and the expressions that built it.
        interface Hole {
            cpp: string;
            sources: readonly ts.Expression[];
        }
        const emit = (
            pending: readonly UiMarkupPart[],
            prefix: string,
            substitutions: readonly Hole[],
        ): string => {
            let source = prefix;
            const values = [...substitutions];
            const text = (
                cpp: string,
                sources: readonly ts.Expression[],
            ): void => {
                source += uiMarkupHole(values.length);
                values.push({ cpp, sources });
            };
            for (let index = 0; index < pending.length; index++) {
                const part = pending[index]!;
                if (typeof part === "string") source += part;
                else if (part.kind === "text")
                    text(snapshot(part.expression), [part.expression]);
                else if (part.kind === "stored" && part.shapes.length === 1) {
                    const value = part.value ?? snapshot(part.expression);
                    const shape = part.shapes[0]!;
                    const split = uiMarkupSplit(shape);
                    if (!split) source += uiMarkupText(shape);
                    else {
                        const { before, span, after } = split;
                        source += before;
                        text(
                            `bbl::js::string_substring(${value}, ${before.length}, bbl::js::string_length(${value}) - ${after.length})`,
                            span.sources,
                        );
                        source += after;
                    }
                } else {
                    const continued = (
                        parts: readonly UiMarkupPart[],
                    ): UiMarkupPart[] => [
                        ...parts,
                        ...pending.slice(index + 1),
                    ];
                    const branch = (parts: readonly UiMarkupPart[]): string => {
                        let result = "";
                        const lines = this.context.captureEmittedLines(() => {
                            this.context.enterRuntimeControlFlow();
                            try {
                                result = emit(continued(parts), source, values);
                            } finally {
                                this.context.leaveRuntimeControlFlow();
                            }
                        });
                        return `${lines.join("\n")}\nreturn ${result};`;
                    };
                    if (part.kind === "stored") {
                        const value = snapshot(part.expression);
                        const shapes = uiMarkupShapesBySpecificity(part.shapes);
                        const stored = (
                            shape: UiMarkupShape,
                        ): UiMarkupPart[] => [
                            { ...part, shapes: [shape], value },
                        ];
                        // The string holds one of the shapes: the last needs no test.
                        const tests = shapes
                            .slice(0, -1)
                            .map(
                                (shape) =>
                                    `if (${this.uiMarkupShapeTest(value, shape)}) {\n${branch(stored(shape))}\n}\n`,
                            )
                            .join("");
                        return `([&]() -> std::string { ${tests}{\n${branch(stored(shapes.at(-1)!))}\n} }())`;
                    }
                    if (part.kind === "selected") {
                        const value = this.context.bindings.pinValueToTemporary(
                            this.context.compileValue(part.expression),
                            "markup_text",
                            part.expression,
                        );
                        const { alternatives } = part;
                        if (value.staticString !== undefined)
                            return emit(
                                continued([value.staticString]),
                                source,
                                values,
                            );
                        if (alternatives.length === 1)
                            return emit(
                                continued(alternatives),
                                source,
                                values,
                            );
                        const text = this.uiTemplateValueCpp(
                            value,
                            part.expression,
                            "Native UI innerHTML",
                        );
                        // The text is one of the alternatives: the last needs no test.
                        const tests = alternatives
                            .slice(0, -1)
                            .map(
                                (alternative) =>
                                    `if (${text} == ${this.context.cppString(alternative)}) {\n${branch([alternative])}\n}\n`,
                            )
                            .join("");
                        return `([&]() -> std::string { ${tests}{\n${branch([alternatives.at(-1)!])}\n} }())`;
                    }
                    const condition = this.context.conditions.compileCondition(
                        part.condition,
                    );
                    if (knownCondition(condition) !== undefined)
                        return emit(
                            continued(
                                knownCondition(condition) === true
                                    ? part.yes
                                    : part.no,
                            ),
                            source,
                            values,
                        );
                    return `([&]() -> std::string { if (${condition}) {\n${branch(part.yes)}\n} else {\n${branch(part.no)}\n} }())`;
                }
            }
            if (--remaining < 0)
                this.context.fail(
                    expression,
                    "Native UI innerHTML exceeds 32 closed markup alternatives.",
                );
            const imageSources = new Set<number>();
            const lowered = this.context.probeEmission(() =>
                this.lowerUiMarkupLiteral(
                    source,
                    expression,
                    ownerId,
                    imageSources,
                ),
            );
            return this.uiMarkupConcat(lowered, (index) => {
                const hole = values[index]!;
                return imageSources.has(index)
                    ? this.uiMarkupImageSourceCpp(
                          hole.cpp,
                          hole.sources,
                          expression,
                      )
                    : hole.cpp;
            });
        };
        this.context.reachJsData();
        return emit(sourceParts, "", []);
    }

    /**
     * `element.on<type> = handler`: the HTML event handler of an event the
     * element's listeners represent. The first handler joins the listeners in
     * registration order, a later one replaces it in place and `null` removes
     * it. A handler that can return `false` (which cancels the event) and
     * events without a native listener family refuse.
     */
    private emitUiEventHandlerProperty(
        element: Value,
        property: string,
        receiver: ts.Expression,
        right: ts.Expression,
        site: ts.Node,
    ): void {
        const type = property.slice(2);
        const handlerType = this.context.checker.getTypeAtLocation(right);
        const nullish = presentMembers(handlerType).length === 0;
        if (
            !nullish &&
            callSignatures(this.context.checker, handlerType, "exact")
                .length === 0
        )
            this.context.fail(
                right,
                `Native UI event handler property '${property}' requires a function or null.`,
            );
        const handler = nullish ? undefined : right;
        if (handler)
            this.context.callbacks.hoistForwardCallbackBindings(handler);
        if (element.uiFileInput && (type === "change" || type === "input"))
            this.context.reachFeature("browser:file", site);
        const family =
            elementDomHandlerFamily(type) ??
            (resourceLoadEvent(this.context, element, receiver, type)
                ? "pointer"
                : undefined);
        if (!family)
            this.context.fail(
                site,
                `Native UI event handler property '${property}' is not lowered: '${type}' has no native element listener.`,
            );
        emitDomEventHandler(
            this.context,
            element,
            family,
            type,
            handler,
            receiver,
        );
    }

    /**
     * The content attribute a string IDL attribute reflects. `type` is an
     * enumerated attribute whose missing value is not empty, so only its
     * writes reflect (`uiIdlAttributeRead` reads it); min/max/step belong
     * to inputs.
     */
    public reflectedUiAttribute(
        element: Value,
        property: string,
        receiver: ts.Expression,
        site: ts.Node,
    ): UiReflectedAttribute | undefined {
        const reflected = UI_REFLECTED_ATTRIBUTES.get(property);
        if (
            reflected?.tags !== undefined &&
            !this.declaresUiTags(element, receiver, reflected.tags)
        )
            this.context.fail(
                site,
                `UI ${property} requires a <${reflected.tags.join("> or <")}> element.`,
            );
        return reflected;
    }

    /**
     * An IDL attribute with an HTML getter or setter of its own, when the
     * element declares it (`UI_IDL_ATTRIBUTES`).
     */
    private uiIdlAttribute(
        element: Value,
        property: string,
        receiver: ts.Expression,
        site: ts.Node,
    ): UiIdlAttribute | undefined {
        const attributes = UI_IDL_ATTRIBUTES.get(property);
        if (!attributes) return undefined;
        const declared = attributes.find(
            (attribute) =>
                !attribute.tags ||
                this.declaresUiTags(element, receiver, attribute.tags),
        );
        if (declared) return declared;
        const refused = attributes.find(
            (attribute) => attribute.refusedElsewhere,
        );
        return refused?.tags
            ? this.context.fail(
                  site,
                  `UI ${property} requires a <${refused.tags.join("> or <")}> element.`,
              )
            : undefined;
    }

    /** The native write of an IDL attribute `uiIdlAttribute` names. */
    private emitUiIdlAttributeWrite(
        element: Value,
        engine: string,
        property: string,
        assigned: UiAssigned,
        receiver: ts.Expression,
        site: ts.Node,
    ): boolean {
        const attribute = this.uiIdlAttribute(
            element,
            property,
            receiver,
            site,
        );
        if (!attribute) return false;
        const target = `${engine}, ${element.cpp}`;
        const emit = (code: string): true => {
            this.context.emit({ kind: "expression", code: `${code};` });
            return true;
        };
        switch (attribute.kind) {
            case "script-async":
                return emit(
                    `bbl::ui_set_script_async(${target}, ${this.uiBooleanCpp(assigned.site, "UI script async", assigned.value)})`,
                );
            case "url":
                if (attribute.fetches === "image") {
                    this.emitUiImageSource(
                        element,
                        engine,
                        attribute.attribute,
                        assigned,
                    );
                    return true;
                }
                // Only an application realm's task queue dispatches a
                // script's error.
                if (
                    attribute.fetches === "script" &&
                    !this.context.options.workers
                )
                    throw new ApplicationRealmRequired();
                return emit(
                    `bbl::ui_set_attribute(${target}, ${this.context.cppString(attribute.attribute)}, ${this.uiStringCpp(assigned.site, `UI ${property}`, assigned.value)})`,
                );
            case "max-length":
                return emit(
                    `bbl::ui_set_max_length(${target}, ${this.assignedNumber(assigned)})`,
                );
            case "draggable": {
                // Only `false`, which matches a native UI that starts no
                // element drags; `true` would need drag-and-drop.
                if (this.assignedValue(assigned).staticBoolean !== false)
                    return this.context.fail(
                        assigned.site,
                        "Element drag-and-drop is not lowered natively: only draggable = false is.",
                    );
                return emit(
                    `bbl::ui_set_attribute(${target}, "draggable", "false")`,
                );
            }
            case "spellcheck":
                return emit(
                    `bbl::ui_set_attribute(${target}, "spellcheck", std::string((${this.uiBooleanCpp(assigned.site, "UI spellcheck", assigned.value)}) ? "true" : "false"))`,
                );
            case "enumerated":
                return emit(
                    `bbl::ui_set_attribute(${target}, ${this.context.cppString(attribute.attribute)}, ${this.uiStringCpp(assigned.site, `UI ${property}`, assigned.value)})`,
                );
            case "scroll":
                return emit(
                    `bbl::ui_set_scroll_offset(${target}, ${attribute.left}, ${this.assignedNumber(assigned)})`,
                );
            case "dimension":
                return emit(
                    `bbl::ui_set_dimension_attribute(${target}, ${this.context.cppString(property)}, ${this.assignedNumber(assigned)})`,
                );
            case "muted":
                return emit(
                    `bbl::ui_video_set_muted(${target}, ${this.uiBooleanCpp(assigned.site, "UI muted", assigned.value)})`,
                );
            case "paused":
            case "readback":
                return this.context.fail(
                    site,
                    `HTMLVideoElement.${property} writes are not lowered: a video element without a decoder never loads a source to seek.`,
                );
        }
    }

    /** The native read of an IDL attribute `uiIdlAttribute` names. */
    public uiIdlAttributeRead(
        element: Value,
        property: string,
        receiver: ts.Expression,
        site: ts.Node,
    ): Value | undefined {
        // A link's href is its attribute resolved against the document URL.
        if (
            property === "href" &&
            this.declaresUiTags(element, receiver, ["a", "area"]) === true
        ) {
            this.context.reachJsData();
            return {
                kind: "string",
                cpp: `bbl::js::hyperlink_href(bbl::ui_dataset_value(${this.context.requireEngine(element, site)}, ${element.cpp}, "href"), ${documentUrlCpp(this.context)})`,
                dataType: { kind: "string" },
                freshData: true,
                impure: true,
            };
        }
        if (
            property === "autocomplete" &&
            this.declaresUiTags(element, receiver, [
                "input",
                "textarea",
                "select",
                "form",
            ])
        )
            return this.context.fail(
                site,
                "Reading autocomplete (the IDL-exposed autofill value) is not lowered natively.",
            );
        const types =
            property === "type"
                ? [...UI_TYPE_KEYWORDS].find(([tag]) =>
                      this.declaresUiTags(element, receiver, [tag]),
                  )?.[1]
                : undefined;
        const engineTarget = (): string =>
            `${this.context.requireEngine(element, site)}, ${element.cpp}`;
        const read = (
            cpp: string,
            kind: "boolean" | "number" | "string",
        ): Value => ({
            kind,
            cpp,
            dataType: { kind },
            impure: true,
            ...(kind === "string" ? { freshData: true } : {}),
        });
        const enumerated = (
            target: string,
            name: string,
            keywords: readonly string[],
            missing?: string,
            empty?: string,
        ): Value => {
            const defaults =
                empty !== undefined
                    ? [missing ?? "", empty]
                    : missing !== undefined
                      ? [missing]
                      : [];
            const cpp = this.context.cppString.bind(this.context);
            return read(
                `bbl::ui_get_enumerated_attribute(${[
                    target,
                    cpp(name),
                    `{${keywords.map(cpp).join(", ")}}`,
                    ...defaults.map(cpp),
                ].join(", ")})`,
                "string",
            );
        };
        if (types) return enumerated(engineTarget(), "type", types, types[0]);
        const attribute = this.uiIdlAttribute(
            element,
            property,
            receiver,
            site,
        );
        if (!attribute) return undefined;
        const target = engineTarget();
        switch (attribute.kind) {
            case "script-async":
                return read(`bbl::ui_script_async(${target})`, "boolean");
            case "url":
                return read(
                    `bbl::ui_get_url_attribute(${target}, ${this.context.cppString(attribute.attribute)}, ${this.context.cppString(deploymentUrl(this.context.options).href)})`,
                    "string",
                );
            case "max-length":
                return read(`bbl::ui_get_max_length(${target})`, "number");
            case "draggable":
                return read(`bbl::ui_get_draggable(${target})`, "boolean");
            case "spellcheck":
                return read(`bbl::ui_get_spellcheck(${target})`, "boolean");
            case "enumerated":
                return enumerated(
                    target,
                    attribute.attribute,
                    attribute.keywords,
                    attribute.missing,
                    attribute.empty,
                );
            case "scroll":
                return read(
                    `bbl::ui_scroll_offset(${target}, ${attribute.left})`,
                    "number",
                );
            case "dimension":
                // An img's getters read its rendered or natural size.
                return this.declaresUiTags(element, receiver, ["video"])
                    ? read(
                          `bbl::ui_dimension_attribute(${target}, ${this.context.cppString(property)})`,
                          "number",
                      )
                    : undefined;
            case "muted":
                return read(`bbl::ui_video_muted(${target})`, "boolean");
            case "paused":
                return read(`bbl::ui_video_paused(${target})`, "boolean");
            case "readback":
                // No source ever loads: the playback position stays at 0,
                // the media never ends and its duration is unknown.
                return attribute.value === "ended"
                    ? { kind: "boolean", cpp: "false" }
                    : numberConstantValue(
                          attribute.value === "currentTime" ? 0 : NaN,
                      );
        }
    }

    /** Retained controls dispatching input and change from their own state. */
    public isUiFormControl(element: Value, expression: ts.Expression): boolean {
        return ["input", "textarea", "select"].includes(
            this.declaredUiTag(element, expression) ?? "",
        );
    }

    /**
     * A per-element listener or handler outside shared DOM dispatch (form
     * input/change, a file input's change): it receives a mouse event
     * view. A handler's false result cancels its event.
     */
    public compileUiElementCallback(
        callback: ts.Expression,
        handler = false,
    ): string {
        const parameter =
            this.context.allocateTemporaryCppName("ui_pointer_event");
        return this.context.callbacks.compilePlatformCallback(
            callback,
            { cppType: "const bbl::PlatformMouseEvent&", name: parameter },
            [{ kind: "platform-mouse-event", cpp: parameter, readOnly: true }],
            undefined,
            true,
            false,
            handler
                ? eventHandlerResult(this.context, parameter, callback)
                : undefined,
        ).cpp;
    }

    public compileUiBrowserFileAttribute(
        element: Value,
        engine: string,
        name: string,
        assigned: UiAssigned,
        site: ts.Node,
        syntax: "property" | "attribute",
        receiver: ts.Expression,
    ): string | undefined {
        if (element.uiTag === "input") {
            if (
                name === "multiple" ||
                name === "webkitdirectory" ||
                name === "directory"
            ) {
                this.context.fail(
                    site,
                    `File input ${syntax} '${name}' is not supported; the native picker accepts one file and no directories.`,
                );
            }
            if (name === "type") {
                const inputType =
                    this.assignedStaticString(assigned).toLowerCase();
                if (inputType !== "file") {
                    if (
                        RETAINED_INPUT_TYPES.has(inputType) &&
                        !element.uiFileInput
                    ) {
                        return `bbl::ui_set_attribute(${engine}, ${element.cpp}, "type", ${this.context.cppString(inputType)})`;
                    }
                    this.context.fail(
                        assigned.site,
                        `Retained native <input> type '${inputType}' is not represented; static text, search, password, range, checkbox, color and file inputs are supported, without changing a file input into another control.`,
                    );
                }
                writable(element).uiFileInput = true;
                this.context.reachFeature("browser:file", site);
                return `bbl::ui_set_file_input(${engine}, ${element.cpp})`;
            }
            if (name === "accept") {
                if (!element.uiFileInput) {
                    this.context.fail(
                        site,
                        "input accept requires a preceding static type='file'.",
                    );
                }
                const accept = validateFileAccept(
                    this.context,
                    this.assignedStaticString(assigned),
                    assigned.site,
                );
                this.context.reachFeature("browser:file", site);
                return (
                    `bbl::ui_set_file_accept(${engine}, ${element.cpp}, ` +
                    `${this.context.cppString(accept)})`
                );
            }
        }
        if (this.declaresUiTags(element, receiver, ["a", "area"]) !== true)
            return undefined;
        if (name === "href") {
            const url = this.assignedValue(assigned);
            // A document URL is the link's `href` attribute; activating the
            // link navigates as `location.assign` does (docs/ui.md).
            if (
                url.kind === "string" ||
                (url.kind === "data" && url.dataType?.kind === "string")
            ) {
                if (element.uiDownload)
                    this.context.fail(
                        site,
                        "A native download anchor's href requires an object URL.",
                    );
                writable(element).uiLinkHref = true;
                return `(${linkNavigationCpp(this.context, engine, site)}, bbl::ui_set_attribute(${engine}, ${element.cpp}, "href", ${url.cpp}))`;
            }
            if (element.uiLinkHref)
                this.context.fail(
                    site,
                    "A native link anchor's href cannot become an object URL.",
                );
            this.context.expectKind(url, "object-url", assigned.site);
            this.context.expectSameEngine(element, url, site);
            this.context.reachFeature("browser:file", site);
            return `bbl::ui_set_download_url(${engine}, ${element.cpp}, ${url.cpp})`;
        }
        if (name === "download") {
            if (element.uiLinkHref)
                this.context.fail(
                    site,
                    "A native download anchor's href requires an object URL.",
                );
            writable(element).uiDownload = true;
            this.context.reachFeature("browser:file", site);
            return (
                `bbl::ui_set_download_name(${engine}, ${element.cpp}, ` +
                `${this.uiStringCpp(assigned.site, "anchor download", assigned.value)})`
            );
        }
        return undefined;
    }

    public emitUiDatasetProperty(
        element: Value,
        property: string,
        value: Value,
        site: ts.Expression,
    ): void {
        if (opensCanvasReadyGate(element.uiTag, property))
            this.windowCanvasReadyGate = true;
        const name = uiDatasetAttribute(property);
        this.context.reachJsData();
        const text =
            isStringValue(value) && !value.slotFoundCpp
                ? value.cpp
                : `bbl::js::concat(${stringConcatPart(this.context, value, site)})`;
        this.context.emit({
            kind: "expression",
            code: `${uiSetAttributeCpp(this.context.requireEngine(element, site), element.cpp, this.context.cppString(name), text)};`,
        });
    }

    /**
     * A DOM write erased by contract: one the engine's drawing surface owns
     * (`isCanvasSurfaceWrite`), a canvas dataset member the program never
     * reads back, or, outside Worker hosts, any other dataset member nothing
     * can observe. Assignments consume these here; a browser-erasure path
     * that drops a whole statement asks the same question before refusing an
     * element write it drops.
     */
    public erasesByContract(expression: ts.BinaryExpression): boolean {
        if (isCanvasSurfaceWrite(this.context, expression)) return true;
        if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken)
            return false;
        const canvasDataset = this.canvasDatasetMember(expression.left);
        return canvasDataset
            ? !canvasDataset.read
            : this.unobservedDatasetWrite(expression.left);
    }

    public emitUiPropertyAssignment(expression: ts.BinaryExpression): boolean {
        const globalLeft = this.context.unwrap(expression.left);
        if (this.erasesByContract(expression)) {
            this.context.eraseBrowserInstrumentation(expression.pos);
            return true;
        }
        // A canvas's dataset read back is the capture handshake.
        const canvasDataset = this.canvasDatasetMember(expression.left);
        if (
            canvasDataset &&
            expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ) {
            if (canvasDataset.key === "ready")
                this.primaryCanvasReadyGate = true;
            this.context.emit({
                kind: "expression",
                code: `bbl::set_canvas_dataset(${this.context.requireDefaultEngine(expression)}, ${this.context.cppString(canvasDataset.key)}, ${this.uiStringCpp(expression.right, "Dataset assignment")});`,
            });
            return true;
        }
        // Any other retained element's dataset is its data-* attributes.
        if (
            (ts.isPropertyAccessExpression(globalLeft) ||
                ts.isElementAccessExpression(globalLeft)) &&
            ts.isPropertyAccessExpression(globalLeft.expression) &&
            globalLeft.expression.name.text === "dataset"
        ) {
            const receiver = globalLeft.expression.expression;
            const element = this.compileUiElementReceiver(receiver);
            if (element) {
                if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken)
                    this.context.fail(
                        expression,
                        "Compound retained dataset assignments require a represented attribute update.",
                    );
                const target = pinDetached(
                    this.context,
                    element,
                    "dataset_target",
                );
                const property = ts.isPropertyAccessExpression(globalLeft)
                    ? globalLeft.name.text
                    : this.tryUiStaticString(globalLeft.argumentExpression);
                if (property === undefined)
                    this.context.fail(
                        globalLeft,
                        "Retained dataset assignments require a static property name.",
                        "static-value-required",
                    );
                this.emitUiDatasetProperty(
                    target,
                    property,
                    this.context.compileValue(expression.right),
                    expression.right,
                );
                return true;
            }
        }
        if (
            expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken &&
            ts.isPropertyAccessExpression(globalLeft) &&
            (globalLeft.name.text === "textContent" ||
                globalLeft.name.text === "innerText") &&
            this.compileUiElementReceiver(globalLeft.expression)
        )
            this.context.fail(
                expression,
                "Compound retained text assignments require a represented text getter.",
            );
        if (
            this.context.hasFeature("engine:device-recovery") &&
            ts.isPropertyAccessExpression(globalLeft) &&
            this.context.libraryGlobal(globalLeft.expression) ===
                "globalThis" &&
            expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            (ts.isArrowFunction(expression.right) ||
                ts.isFunctionExpression(expression.right))
        ) {
            this.context.emit({
                kind: "expression",
                code: `bbl::set_global_callback(${this.context.requireDefaultEngine(expression)}, ${this.context.cppString(globalLeft.name.text)}, ${this.context.callbacks.compileVoidCallback(expression.right)});`,
            });
            return true;
        }
        if (
            expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
            !ts.isPropertyAccessExpression(expression.left)
        ) {
            if (
                ts.isPropertyAccessExpression(expression.left) &&
                this.compileUiElementReceiver(expression.left.expression)
            )
                this.context.fail(
                    expression,
                    `Compound assignment to retained element property '${expression.left.name.text}' is not lowered natively.`,
                );
            return false;
        }
        const property = expression.left.name.text;
        const directElement = this.compileUiElementReceiver(
            expression.left.expression,
        );
        if (directElement) {
            const deferredProperty = this.context.deferredCapabilities.property(
                expression.left,
                directElement,
                expression.right,
            );
            if (deferredProperty) {
                this.context.emit({
                    kind: "expression",
                    code: `${deferredProperty.cpp};`,
                });
                return true;
            }
            this.emitUiElementStore(
                directElement,
                expression.left.expression,
                property,
                { site: expression.right },
                expression.left,
            );
            return true;
        }
        const style = this.context.unwrap(expression.left.expression);
        if (
            !ts.isPropertyAccessExpression(style) ||
            style.name.text !== "style"
        ) {
            return false;
        }
        if (
            property === "cursor" &&
            this.context.isCanvasElement(style.expression)
        ) {
            this.context.emit({
                kind: "expression",
                code:
                    `bbl::set_canvas_cursor(${this.context.requireDefaultEngine(expression)}, ` +
                    `${this.uiStringCpp(expression.right, "canvas style.cursor")});`,
            });
            return true;
        }
        const styleElement = this.compileUiElementReceiver(style.expression);
        if (!styleElement) return false;
        const engine = this.context.requireEngine(
            styleElement,
            expression.left,
        );
        if (property === "cssText") {
            if (
                this.emitDeferredUiStyle(
                    styleElement,
                    expression.right,
                    expression,
                    this.deferredUiStyleCapabilities(expression.right, false),
                    "CSSStyleDeclaration.cssText: string",
                )
            )
                return true;
            this.context.emit({
                kind: "expression",
                code:
                    `bbl::ui_set_attribute(${engine}, ${styleElement.cpp}, ` +
                    `${this.context.cppString("style")}, ${this.compileUiStyleString(
                        expression.right,
                        styleElement.uiStaticId,
                    )});`,
            });
            return true;
        }
        this.emitUiStyleProperty(
            styleElement,
            property,
            expression.right,
            expression.left.name,
        );
        return true;
    }

    /**
     * `element.property = assigned`: one store into a retained element, from
     * an assignment or from an `Object.assign` source's own property, which
     * runs the same setter. `receiver` is the element's expression.
     */
    public emitUiElementStore(
        element: Value,
        receiver: ts.Expression,
        property: string,
        assigned: UiAssigned,
        site: ts.Node,
    ): void {
        const engine = this.context.requireEngine(element, site);
        if (property === "checked") {
            if (element.uiTag && element.uiTag !== "input")
                this.context.fail(
                    site,
                    "UI checked requires an input element.",
                );
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_checked(${engine}, ${element.cpp}, ${this.uiBooleanCpp(assigned.site, "UI checked", assigned.value)});`,
            });
            return;
        }
        if (property === "tabIndex") {
            if (
                element.uiCanvas ||
                element.uiTag === "canvas" ||
                this.context.isCanvasElement(receiver)
            )
                this.context.fail(
                    site,
                    "A native canvas keeps tabIndex 0: keyboard focus targets the SDL surface.",
                );
            const pinned = pinDetached(
                this.context,
                element,
                "tab_index_receiver",
                receiver,
            );
            const order = this.assignedValue(assigned);
            if (
                order.staticNumber !== undefined &&
                order.staticNumber > 0 &&
                order.staticNumber < 2 ** 31
            )
                this.context.fail(
                    assigned.site,
                    "Positive tabIndex values are not supported: native sequential focus navigation follows tree order.",
                );
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_tab_index(${this.context.requireEngine(pinned, site)}, ${pinned.cpp}, ${this.context.dataLowerer.compileKnownValueForSink(order, { kind: "number" }, assigned.site)});`,
            });
            return;
        }
        if (property === "selected") {
            if (element.uiTag && element.uiTag !== "option")
                this.context.fail(
                    site,
                    "UI selected requires an option element.",
                );
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_selected(${engine}, ${element.cpp}, ${this.uiBooleanCpp(assigned.site, "UI selected", assigned.value)});`,
            });
            return;
        }
        const booleanAttribute = this.booleanAttribute(
            element,
            property,
            receiver,
            site,
        );
        if (booleanAttribute) {
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_boolean_attribute(${engine}, ${element.cpp}, ${this.context.cppString(booleanAttribute)}, ${this.uiBooleanCpp(assigned.site, `UI ${booleanAttribute}`, assigned.value, booleanAttribute !== "hidden")});`,
            });
            return;
        }
        if (
            property === "value" &&
            this.declaresUiTags(element, receiver, UI_FORM_VALUE_TAGS) &&
            !element.uiFileInput
        ) {
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_form_value(${engine}, ${element.cpp}, ${this.uiStringCpp(assigned.site, "Form value", assigned.value)});`,
            });
            return;
        }
        const browserFile = this.compileUiBrowserFileAttribute(
            element,
            engine,
            property,
            assigned,
            site,
            "property",
            receiver,
        );
        if (browserFile) {
            this.context.emit({
                kind: "expression",
                code: `${browserFile};`,
            });
            return;
        }
        if (/^on[a-z]+$/.test(property)) {
            this.emitUiEventHandlerProperty(
                element,
                property,
                receiver,
                this.assignedExpression(assigned, property),
                site,
            );
            return;
        }
        if (
            element.uiCanvas &&
            !element.uiCanvasContext &&
            (property === "width" || property === "height")
        ) {
            this.context.emit({
                kind: "expression",
                code:
                    `bbl::ui_canvas_set_${property}(${engine}, ${element.cpp}, ` +
                    `${this.assignedNumber(assigned)});`,
            });
            return;
        }
        if (element.uiCanvasContext) {
            if (property === "fillStyle" || property === "strokeStyle") {
                this.context.emit({
                    kind: "expression",
                    code:
                        `bbl::ui_canvas_set_${property === "fillStyle" ? "fill_style" : "stroke_style"}(` +
                        `${engine}, ${element.cpp}, ` +
                        `${this.uiStringCpp(assigned.site, `Canvas2D ${property}`, assigned.value)});`,
                });
                return;
            }
            if (property === "lineWidth") {
                this.context.emit({
                    kind: "expression",
                    code:
                        `bbl::ui_canvas_set_line_width(${engine}, ${element.cpp}, ` +
                        `${this.assignedNumber(assigned)});`,
                });
                return;
            }
            if (property === "lineJoin" || property === "lineCap") {
                this.context.emit({
                    kind: "expression",
                    code:
                        `bbl::ui_canvas_set_${property === "lineJoin" ? "line_join" : "line_cap"}(` +
                        `${engine}, ${element.cpp}, ` +
                        `${this.uiStringCpp(assigned.site, `Canvas2D ${property}`, assigned.value)});`,
                });
                return;
            }
            if (property === "imageSmoothingEnabled") {
                this.context.emit({
                    kind: "expression",
                    code:
                        `bbl::ui_canvas_set_image_smoothing(${engine}, ${element.cpp}, ` +
                        `${this.uiBooleanCpp(assigned.site, "Canvas2D imageSmoothingEnabled", assigned.value)});`,
                });
                return;
            }
            if (
                property === "font" ||
                property === "textBaseline" ||
                property === "shadowColor" ||
                property === "imageSmoothingQuality"
            ) {
                const runtimeProperty =
                    property === "textBaseline"
                        ? "text_baseline"
                        : property === "shadowColor"
                          ? "shadow_color"
                          : property === "imageSmoothingQuality"
                            ? "image_smoothing_quality"
                            : "font";
                this.context.emit({
                    kind: "expression",
                    code:
                        `bbl::ui_canvas_set_${runtimeProperty}(${engine}, ${element.cpp}, ` +
                        `${this.uiStringCpp(assigned.site, `Canvas2D ${property}`, assigned.value)});`,
                });
                return;
            }
            if (property === "shadowBlur") {
                this.context.emit({
                    kind: "expression",
                    code:
                        `bbl::ui_canvas_set_shadow_blur(${engine}, ${element.cpp}, ` +
                        `${this.assignedNumber(assigned)});`,
                });
                return;
            }
        }
        if (
            ["textContent", "innerText", "innerHTML", "text"].includes(
                property,
            ) &&
            this.declaresUiTags(element, receiver, ["script"])
        )
            this.context.fail(
                site,
                "Inline script text does not run natively: there is no JavaScript engine.",
            );
        if (property === "textContent" || property === "innerText") {
            this.recordUiStaticReplaceChildren(element);
            let textCpp: string;
            if (this.uiCreatedElementTag(receiver) === "style") {
                const right = this.assignedExpression(assigned, property);
                const source = this.uiSheetSource(right);
                if (
                    this.emitDeferredUiStyle(
                        element,
                        right,
                        source === right ? site : source,
                        this.deferredUiStyleCapabilities(right, true),
                        `HTMLStyleElement.${property}: string`,
                    )
                )
                    return;
                const sheet = this.context.compileStringLiteral(right);
                textCpp = this.context.cppString(sheet);
                for (const code of this.styles.uiStyleSheetRuleStatements(
                    engine,
                    element.cpp,
                    sheet,
                    source,
                    element.uiStaticId,
                ))
                    this.context.emit({ kind: "expression", code });
            } else {
                textCpp = this.uiStringCpp(
                    assigned.site,
                    `UI ${property}`,
                    assigned.value,
                    property === "textContent"
                        ? "nullable"
                        : "legacy-null-to-empty",
                );
            }
            this.context.emit({
                kind: "expression",
                code: `${uiSetTextCpp(engine, element.cpp, textCpp)};`,
            });
            return;
        }
        if (property === "innerHTML") {
            const right = this.assignedExpression(assigned, property);
            const pinned = pinDetached(
                this.context,
                element,
                "markup_receiver",
                receiver,
            );
            const authored = this.uiAuthoredMarkup(
                right,
                isDomReceiver(this.context, receiver, "SVGElement"),
            );
            if (authored) {
                this.emitUiAuthoredMarkup(pinned, engine, authored, right);
                return;
            }
            const markup = this.context.probeEmission(() => {
                this.recordUiStaticReplaceChildren(pinned);
                return this.compileUiMarkupString(right, pinned.uiStaticId);
            });
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_inner_rml(${engine}, ${pinned.cpp}, ${markup});`,
            });
            return;
        }
        if (
            this.emitUiIdlAttributeWrite(
                element,
                engine,
                property,
                assigned,
                receiver,
                site,
            )
        )
            return;
        // An element whose tag neither its value nor its declared type knows
        // (a lookup a classic page script makes) is checked when written.
        const declared = UI_REFLECTED_ATTRIBUTES.get(property);
        const checkedTags =
            declared?.tags !== undefined &&
            this.declaresUiTags(element, receiver, declared.tags) === undefined
                ? declared.tags
                : undefined;
        const attribute = checkedTags
            ? declared?.attribute
            : this.reflectedUiAttribute(element, property, receiver, site)
                  ?.attribute;
        if (attribute) {
            if (attribute === "href")
                this.context.emit({
                    kind: "expression",
                    code: `${linkNavigationCpp(this.context, engine, site)};`,
                });
            if (attribute === "class" || attribute === "id") {
                this.recordUiStaticAttribute(
                    element,
                    attribute,
                    assigned.site,
                    assigned.value && (assigned.value.staticString ?? null),
                );
            }
            const value = this.uiStringCpp(
                assigned.site,
                `UI ${property}`,
                assigned.value,
            );
            this.context.emit({
                kind: "expression",
                code: `${
                    checkedTags
                        ? uiSetDeclaredAttributeCpp(
                              engine,
                              element.cpp,
                              checkedTags.map((tag) =>
                                  this.context.cppString(tag),
                              ),
                              this.context.cppString(property),
                              this.context.cppString(attribute),
                              value,
                          )
                        : uiSetAttributeCpp(
                              engine,
                              element.cpp,
                              this.context.cppString(attribute),
                              value,
                          )
                };`,
            });
            return;
        }
        const tag = this.declaredUiTag(element, receiver);
        if (property === "src" && tag === "img") {
            this.emitUiImageSource(element, engine, "src", assigned);
            return;
        }
        this.context.fail(
            site,
            `Retained element property '${property}' assignment is not lowered natively.`,
        );
    }

    /**
     * An image source attribute write (an img's `src`, a video's
     * `poster`): every source the write can select is packaged, and the
     * selection itself runs as written.
     */
    private emitUiImageSource(
        element: Value,
        engine: string,
        attribute: "src" | "poster",
        assigned: UiAssigned,
    ): void {
        const right = this.assignedExpression(assigned, attribute);
        const sources = this.uiImageSourceCandidates(right);
        if (!sources) {
            this.context.emit({
                kind: "expression",
                code: `bbl::ui_set_attribute(${engine}, ${element.cpp}, "${attribute}", ${this.runtimeUiImageSource(right)});`,
            });
            return;
        }
        for (const source of sources) this.registerImageSource(source);
        const fixed = this.tryUiStaticString(right);
        this.context.emit({
            kind: "expression",
            code:
                `bbl::ui_set_attribute(${engine}, ${element.cpp}, "${attribute}", ` +
                `${
                    fixed !== undefined
                        ? this.context.cppString(
                              this.styles.lowerUiAttributeLiteral(
                                  attribute,
                                  fixed,
                                  right,
                              ),
                          )
                        : this.uiStringCpp(
                              assigned.site,
                              `UI ${element.uiTag ?? "img"} ${attribute}`,
                              assigned.value,
                          )
                });`,
        });
    }

    public emitUiStyleProperty(
        element: Value,
        property: string,
        valueExpression: ts.Expression,
        site: ts.Node,
        knownValue?: Value,
        important = false,
    ): void {
        const nativeProperty = nativeUiStyleProperty(property);
        const knownString = knownValue
            ? knownValue.staticString
            : this.tryUiStaticString(valueExpression);
        // The PAL flags an important declaration's own properties; a custom
        // property or the background shorthand's longhands it does not.
        if (
            important &&
            (nativeProperty.startsWith("--") || property === "background")
        )
            this.context.fail(
                site,
                `An important '${property}' declaration is not represented.`,
            );
        const capability =
            !important &&
            this.context.options.deferredCapabilities &&
            !UiProjection.admitsInertHint(nativeProperty, knownString) &&
            deferredUiStyleCapability(nativeProperty, knownString);
        if (
            capability &&
            this.emitDeferredUiStyle(
                element,
                valueExpression,
                site,
                [capability],
                `CSSStyleDeclaration.${property}: string`,
                knownValue,
            )
        )
            return;
        this.auditUiStylePropertyName(property, site);
        const styleElement = pinDetached(
            this.context,
            element,
            "style_receiver",
        );
        const engine = this.context.requireEngine(styleElement, site);
        if (auditsUiStyleValue(nativeProperty)) {
            const value = knownString;
            if (value !== undefined && value !== "")
                this.styles.auditUiStyleDeclarations(
                    `${nativeProperty}:${value}`,
                    valueExpression,
                );
        }
        // Border images lower only from static text; other lowered values
        // pass a runtime string through as written.
        const staticValue =
            nativeProperty === "border-image" ||
            UI_BORDER_IMAGE_LONGHANDS.has(nativeProperty)
                ? (knownString ??
                  this.context.fail(
                      site,
                      "UI border-image requires a generation-known string.",
                  ))
                : UI_LOWERED_STYLE_VALUES.has(nativeProperty)
                  ? knownString
                  : undefined;
        const styleValue =
            staticValue !== undefined
                ? this.context.cppString(
                      this.styles.lowerUiStyleValue(
                          nativeProperty,
                          staticValue,
                          valueExpression,
                      ),
                  )
                : this.uiStringCpp(
                      valueExpression,
                      `UI style.${property}`,
                      knownValue,
                  );
        if (property === "background") {
            this.emitUiBackgroundShorthand(
                engine,
                styleElement.cpp,
                knownString,
                styleValue,
            );
            return;
        }
        // A shorthand resets the longhands it omits, once its value is
        // evaluated, before it sets the ones it names.
        const resets = UI_SHORTHAND_RESETS.get(property) ?? [];
        let written = styleValue;
        if (
            resets.length > 0 &&
            staticValue === undefined &&
            knownString === undefined
        ) {
            written = this.context.allocateTemporaryCppName("style_value");
            this.context.emit({
                kind: "declaration",
                type: "std::string",
                name: written,
                initializer: styleValue,
            });
        }
        for (const [name, value] of resets) {
            this.context.emit({
                kind: "expression",
                code: `${uiSetStylePropertyCpp(engine, styleElement.cpp, this.context.cppString(nativeUiStyleProperty(name)), this.context.cppString(value))};`,
            });
        }
        this.context.emit({
            kind: "expression",
            code: `${uiSetStylePropertyCpp(engine, styleElement.cpp, this.context.cppString(nativeProperty), written, important)};`,
        });
    }

    /**
     * A `background` write: each longhand but the colour at the value's
     * CSS-wide keyword (RmlUi's cascade resolves it) or else its initial
     * value, chosen at generation for a `known` value and else at run time;
     * then the value, which the PAL tells apart as a colour or plain gradient
     * layers.
     */
    private emitUiBackgroundShorthand(
        engine: string,
        element: string,
        known: string | undefined,
        value: string,
    ): void {
        const shorthand =
            known === undefined
                ? pinCpp(this.context, value, "background", "const auto&")
                : value;
        for (const code of uiBackgroundShorthandCpp(
            engine,
            element,
            known,
            shorthand,
            (text) => this.context.cppString(text),
        ))
            this.context.emit({ kind: "expression", code: `${code};` });
    }

    public removeUiStyleProperty(
        element: Value,
        property: string,
        site: ts.Expression,
    ): Value {
        const nativeProperty = nativeUiStyleProperty(property);
        this.auditUiStylePropertyName(property, site);
        const engine = this.context.requireEngine(element, site);
        return {
            kind: "string",
            cpp: uiRemoveStylePropertyCpp(
                engine,
                element.cpp,
                this.context.cppString(nativeProperty),
            ),
        };
    }

    /**
     * The native document's primary canvas, created on first use under the
     * id the program looks it up by, so a retained-UI `#id` rule or query
     * finds the element the program means. One element carries one id.
     */
    public primaryPresentationCanvas(node: ts.Node): Value {
        const engine = this.context.requirePresentationHost(node);
        if (!this.presentationCanvasValue) {
            const ids = [...primaryCanvasIds(this.context)];
            if (ids.length !== 1)
                this.context.fail(
                    node,
                    `The native primary canvas carries one id; this program looks it up by ${ids.map((id) => JSON.stringify(id)).join(", ")}.`,
                );
            this.context.reachFeature("ui:rml", node);
            this.context.reachFeature("backend:sdl", node);
            this.context.reachFeature("renderer:canvas", node);
            this.presentationCanvasValue = {
                kind: "ui-element",
                cpp: uiPrimaryCanvasCpp(
                    engine,
                    this.context.cppString(ids[0]!),
                ),
                engineCpp: engine,
                uiTag: "canvas",
                uiCanvas: true,
                uiPrimaryCanvas: true,
                truthinessCpp: "true",
            };
        }
        return this.presentationCanvasValue;
    }

    @journaled public accessor presentationCanvasValue: Value | undefined;

    @journaled public accessor primaryCanvasReadyGate = false;
    @journaled public accessor windowCanvasReadyGate = false;

    private readonly canvasDatasetReads = new EmissionWeakMap<
        ts.SourceFile,
        boolean
    >();

    /** Write-only dataset instrumentation erases; readback requires retained DOM state. */
    private readsCanvasDataset(source: ts.SourceFile): boolean {
        const cached = this.canvasDatasetReads.get(source);
        if (cached !== undefined) return cached;
        let found = false;
        const visit = (node: ts.Node): void => {
            if (found) return;
            if (ts.isPropertyAccessExpression(node)) {
                const dataset = this.context.unwrap(node.expression);
                if (
                    ts.isPropertyAccessExpression(dataset) &&
                    dataset.name.text === "dataset" &&
                    this.context.isCanvasElement(dataset.expression) &&
                    !(
                        ts.isBinaryExpression(node.parent) &&
                        node.parent.left === node &&
                        node.parent.operatorToken.kind ===
                            ts.SyntaxKind.EqualsToken
                    )
                ) {
                    found = true;
                    return;
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
        this.canvasDatasetReads.set(source, found);
        return found;
    }

    public primaryCanvasDataset(expression: ts.Expression): string | undefined {
        const member = this.canvasDatasetMember(expression);
        return member?.read ? member.key : undefined;
    }

    private readonly observedDatasetFields = new EmissionMap<string, boolean>();

    /**
     * An element dataset member outside Worker hosts that nothing in the
     * program or its host can observe (`observesDatasetFields`, other writes
     * of the field aside): capture instrumentation, as erasable as an
     * unobserved metadata helper.
     */
    private unobservedDatasetWrite(expression: ts.Expression): boolean {
        if (this.context.options.workers) return false;
        const member = this.context.unwrap(expression);
        if (!ts.isPropertyAccessExpression(member)) return false;
        const dataset = this.context.unwrap(member.expression);
        if (
            !ts.isPropertyAccessExpression(dataset) ||
            dataset.name.text !== "dataset"
        )
            return false;
        const map = this.context.checker.getTypeAtLocation(dataset).getSymbol();
        if (map?.name !== "DOMStringMap" || !declaredInDomLibrary(map))
            return false;
        const field = member.name.text;
        let observed = this.observedDatasetFields.get(field);
        if (observed === undefined) {
            observed = observesDatasetFields(
                this.context.checker,
                this.context.sourceFiles(),
                new Set([field]),
                this.context.options.hostPage?.hostUi,
                (node) =>
                    ts.isPropertyAccessExpression(node) &&
                    node.name.text === field &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === "dataset" &&
                    // A store or delete that does not read the field first.
                    ["assign", "delete", "loop"].includes(
                        writeSiteOf(node)?.kind ?? "",
                    )
                        ? "self"
                        : undefined,
            );
            this.observedDatasetFields.set(field, observed);
        }
        return !observed;
    }

    /**
     * A canvas's dataset member outside Worker hosts: the capture handshake
     * the native engine keeps when its program reads the dataset back, and
     * unobservable instrumentation otherwise.
     */
    private canvasDatasetMember(
        expression: ts.Expression,
    ): { key: string; read: boolean } | undefined {
        if (this.context.options.workers) return undefined;
        const value = this.context.unwrap(expression);
        if (!ts.isPropertyAccessExpression(value)) return undefined;
        const dataset = this.context.unwrap(value.expression);
        return ts.isPropertyAccessExpression(dataset) &&
            dataset.name.text === "dataset" &&
            this.context.isCanvasElement(dataset.expression)
            ? {
                  key: value.name.text,
                  read: this.readsCanvasDataset(value.getSourceFile()),
              }
            : undefined;
    }

    @journaled public accessor nativeHostUiTagsCache:
        ReadonlyMap<string, string> | undefined;

    public nativeHostUiTags(): ReadonlyMap<string, string> {
        if (this.nativeHostUiTagsCache) return this.nativeHostUiTagsCache;
        const tags = new EmissionMap<string, string>();
        for (const element of nativeHostUiElements(
            this.context.options.hostPage?.hostUi?.elements ?? [],
        )) {
            const id = element.attributes?.id;
            if (id !== undefined) tags.set(id, element.tag.toLowerCase());
        }
        this.nativeHostUiTagsCache = tags;
        return tags;
    }

    /** Checked Document queries reach their retained owner, activating a Window realm when needed. */
    public isNativeHostUiLookup(call: ts.CallExpression): boolean {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        if (
            !callee ||
            !DOCUMENT_LOOKUPS.has(callee.name) ||
            !isDocumentReceiver(this.context, callee.expression) ||
            call.arguments.length !== 1
        ) {
            return false;
        }
        // The primary presentation canvas already belongs to its scene or
        // standalone Canvas2D host. A lookup cannot activate another owner
        // before that host is constructed. Explicit companion elements and
        // application realms still use the retained document representation.
        if (!this.context.options.workers) {
            if (isImplicitPrimaryCanvasLookup(this.context, call)) return false;
            const id = this.lookupElementId(call);
            if (
                id !== undefined &&
                primaryCanvasIds(this.context).has(id) &&
                !this.nativeHostUiTags().has(id)
            )
                return false;
        }
        return true;
    }

    /**
     * The id a document `getElementById`/`querySelector` call finds one
     * element by (`documentLookupId`), when its argument is a literal or an
     * inlined helper's parameter bound to one: a demo's
     * `bindToggle(buttonId, ...)` looks its button up by the literal every
     * call site passes, which the inlined binding still carries as a static
     * string.
     */
    public lookupElementId(call: ts.CallExpression): string | undefined {
        const callee = namedMember(
            this.context.checker,
            this.context.unwrap(call.expression),
        );
        const argument = this.context.unwrap(argumentAt(call, 0));
        const text = ts.isStringLiteralLike(argument)
            ? argument.text
            : ts.isIdentifier(argument)
              ? this.context.bindings.lookupOptional(argument)?.staticString
              : undefined;
        return callee && text !== undefined
            ? documentLookupId(callee.name, text)
            : undefined;
    }

    /**
     * A local helper returning a scene-created retained element must be
     * inlined before DOM erasure gets to classify its result type. Canvas
     * helpers deliberately do not qualify: live Canvas2D belongs to its own
     * bounded IR rather than the retained element tree.
     */
    private isNativeUiHelperCall(call: ts.CallExpression): boolean {
        const declaration = calledDeclaration(this.context.checker, call);
        if (
            !declaration ||
            (!ts.isFunctionDeclaration(declaration) &&
                !ts.isMethodDeclaration(declaration) &&
                !ts.isFunctionExpression(declaration) &&
                !ts.isArrowFunction(declaration)) ||
            !declaration.body
        ) {
            return false;
        }
        return helperUiCalls(this.context.checker, declaration.body).some(
            (node) => {
                if (this.isNativeHostUiLookup(node)) return true;
                if (
                    !isLibraryStatic(
                        this.context.checker,
                        this.context.unwrap(node.expression),
                        "document",
                        "createElement",
                    )
                )
                    return false;
                const tag = node.arguments[0];
                return (
                    tag !== undefined &&
                    ts.isStringLiteralLike(tag) &&
                    tag.text.toLowerCase() !== "canvas"
                );
            },
        );
    }

    public compileHostUi(startup?: (fileName: string) => string[]): string[] {
        const page = this.context.options.hostPage;
        const hostUi = page?.hostUi;
        const primaryIds =
            this.context.options.workers &&
            !this.context.options.workers.namespace &&
            this.context.defaultEngine()
                ? implicitEngineCanvasIds(
                      this.context,
                      this.nativeHostUiTags(),
                      (message) => this.context.failAtFile(message),
                  )
                : [];
        if (!hostUi && primaryIds.length === 0) return [];
        if (this.context.options.workers)
            this.context.reachFeature(
                "platform:window",
                this.context.sourceFile,
            );
        const engine = this.context.options.workers
            ? WINDOW_DOCUMENT_ENGINE_CPP
            : this.context.defaultEngine();
        if (!engine) {
            this.context.failAtFile(
                "A native host page requires a scene engine.",
            );
        }
        // The reaching "site" is the host page itself: a scene whose UI is
        // only its page has no call in its own source to name, and leaving
        // the site empty would attribute the activation to the compiled
        // scene TypeScript. A scene-source reach recorded during
        // the walk still wins, by `reachFeature`'s first-reach rule.
        this.context.reachFeature(
            "ui:rml",
            page?.hostUi ? `${page.path} (host page)` : this.context.sourceFile,
        );
        const indent = "    ".repeat(2);
        const emitted = primaryIds.map(
            (id) =>
                `${indent}static_cast<void>(${uiPrimaryCanvasCpp(engine, this.context.cppString(id))});`,
        );
        const ids = new EmissionSet<string>(primaryIds);

        // The document's own sheets precede its markup, as a page's head does.
        const sheets = page?.hostUi
            ? (page.hostUi.styleSheets ?? []).map((sheet) => ({
                  text: sheet.text,
                  origin: { file: sheet.file ?? page.path, line: sheet.line },
              }))
            : [];
        for (const { text, origin } of sheets) {
            const handle =
                this.context.allocateTemporaryCppName("host_ui_style");
            emitted.push(
                `${indent}const auto ${handle} = ${uiCreateElementCpp(engine, '"style"')};`,
                ...this.styles
                    .uiStyleSheetRuleStatements(
                        engine,
                        handle,
                        text,
                        undefined,
                        undefined,
                        origin,
                    )
                    .map((statement) => indent + statement),
                `${indent}${uiAppendChildCpp(engine, uiDocumentRootCpp(engine, "Head"), handle)};`,
            );
        }
        if (hostUi?.viewportFitCover)
            emitted.push(`${indent}${engine}.ui_viewport_fit_cover = true;`);
        for (const [part, attributes] of [
            ["Html", hostUi?.htmlAttributes],
            ["Body", hostUi?.bodyAttributes],
        ] as const) {
            for (const [name, value] of Object.entries(attributes ?? {}))
                emitted.push(
                    `${indent}${uiSetAttributeCpp(engine, uiDocumentRootCpp(engine, part), this.context.cppString(name), this.context.cppString(this.styles.lowerUiAttributeLiteral(name, value)))};`,
                );
        }

        let linkNavigation = false;
        const appendElement = (element: NativeHostUiNode, parent?: string) => {
            if (element.tag === undefined) {
                emitted.push(
                    `${indent}${uiAppendTextCpp(engine, parent ?? "{}", this.context.cppString(element.text))};`,
                );
                return;
            }
            const normalizedTag = element.tag.toLowerCase();
            const tagRefusal = uiElementTagRefusal(
                element.tag,
                "Native host UI element",
            );
            if (tagRefusal) this.context.failAtFile(tagRefusal);
            if (normalizedTag === "video") this.requireRetainedVideo();
            const handle =
                this.context.allocateTemporaryCppName("host_ui_element");
            if (element.startupScript && normalizedTag !== "script")
                this.context.failAtFile(
                    "A checked page startup program requires a script element.",
                );
            emitted.push(
                `${indent}const auto ${handle} = ` +
                    (element.startupScript
                        ? `bbl::ui_create_compiled_script(${engine});`
                        : `${uiCreateElementCpp(engine, this.context.cppString(normalizedTag))};`),
            );
            if (element.text !== undefined) {
                emitted.push(
                    `${indent}bbl::ui_set_text(${engine}, ${handle}, ` +
                        `${this.context.cppString(element.text)});`,
                );
            }
            for (const [name, sourceValue] of Object.entries(
                element.attributes ?? {},
            )) {
                if (name === "id") {
                    if (ids.has(sourceValue)) {
                        this.context.failAtFile(
                            `Native host UI element id '${sourceValue}' is duplicated.`,
                        );
                    }
                    ids.add(sourceValue);
                }
                const value = this.styles.lowerUiAttributeLiteral(
                    name,
                    sourceValue,
                );
                if (element.tag === "img" && name === "src")
                    this.registerImageSource(value);
                if (
                    normalizedTag === "a" &&
                    name === "href" &&
                    linksThisContext(element.attributes ?? {}) &&
                    !linkNavigation
                ) {
                    linkNavigation = true;
                    emitted.push(
                        `${indent}${linkNavigationCpp(this.context, engine, this.context.sourceFile)};`,
                    );
                }
                emitted.push(
                    `${indent}${uiSetAttributeCpp(engine, handle, this.context.cppString(name), this.context.cppString(value))};`,
                );
                // A canvas's width and height attributes are its backing
                // store's size, parsed as HTML non-negative integers; an
                // unparsable one keeps the default.
                const size = /^[\t\n\f\r ]*\+?(\d+)/.exec(sourceValue)?.[1];
                if (
                    normalizedTag === "canvas" &&
                    (name === "width" || name === "height") &&
                    size !== undefined
                )
                    emitted.push(
                        `${indent}bbl::ui_canvas_set_${name}(${engine}, ${handle}, ${doubleLiteral(Number(size))});`,
                    );
            }
            const attach = parent
                ? `${indent}${uiAppendChildCpp(engine, parent, handle)};`
                : `${indent}bbl::ui_append_to_root(${engine}, ${handle});`;
            if (startup) emitted.push(attach);
            for (const child of element.children ?? []) {
                appendElement(child, handle);
            }
            if (!startup) emitted.push(attach);
            if (element.startupScript) {
                if (!startup)
                    this.context.failAtFile(
                        "A host script requires a checked page startup program.",
                    );
                emitted.push(
                    `${indent}bbl::pal::EventLoop::current().dispatch_callback([&] {`,
                    ...startup(element.startupScript).map(
                        (line) => indent + "    " + line,
                    ),
                    `${indent}});`,
                );
            }
        };
        for (const element of hostUi?.elements ?? []) {
            appendElement(element);
        }
        if (this.context.options.workers)
            emitted.push(`${indent}${UPDATE_WINDOW_DOCUMENT_CPP}`);
        return emitted;
    }
}
