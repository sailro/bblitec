/**
 * DOM/UI markup lowering, host-page binding, and URL/fetch helpers for
 * engine reach (`src/ir/engine-reach.ts`).
 */
import { resolve as resolvePath } from "node:path";
import ts from "typescript";
import { resolveBundledAsset } from "../compiler/assets.js";
import type { CompileAsset } from "../compiler/types.js";
import { packagedFiles } from "../compiler/asset-url-domain.js";
import { engineCanvasIds } from "../compiler/browser-erasure.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import {
    deploymentAssetSource,
    deploymentLocation,
    packagedModuleUrl,
} from "../compiler/deployment.js";
import { domInstanceOfCpp } from "../compiler/dom-targets.js";
import {
    hostDatasetSource,
    hostUiCpp,
    hostUiTags,
    linksThisContext,
    surfaceCanvasBindingCpp,
} from "../compiler/host-ui.js";
import { RuntimeSearchParamsRequired } from "../compiler/search-params.js";
import {
    packagedAssetTableCpp,
    packagedDirectory,
    packagedFetchCandidate,
    packagedResponseEntries,
    packagedResponsesRegistrationCpp,
    readablePackagedAsset,
} from "../compiler/static-fetch.js";
import { libraryName } from "../compiler/symbols.js";
import { unwrapExpression } from "../compiler/syntax.js";
import { holdsOnly } from "../compiler/type-facts.js";
import {
    createsFormControls,
    parseAuthoredMarkup,
    svgCreationFeatures,
    svgCreationRefusal,
    SVG_NAMESPACE,
    type UiAuthoredMarkupNode,
} from "../compiler/ui-authored-markup.js";
import {
    isUiChildCollection,
    WINDOW_DOCUMENT_ENGINE_CPP,
} from "../compiler/ui-operations.js";
import {
    lowerUiStaticMarkup,
    uiMarkupChunks,
    uiMarkupElements,
    uiMarkupHole,
    uiMarkupMatches,
    uiMarkupQuery,
    type UiStaticMarkupContext,
    type UiStaticMarkupNode,
} from "../compiler/ui-static-markup.js";
import { UiStyleLowering } from "../compiler/ui-style-lowering.js";
import {
    auditsUiStyleValue,
    nativeUiStyleProperty,
} from "../compiler/ui-style-properties.js";
import { linkNavigationInstallCpp } from "../compiler/window-events.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    DEFAULT_TASK_SCENE_REGISTRATION,
    type EngineOperation,
    type SpelledField,
} from "../engine-operations.js";
import {
    parseHtmlFragments,
    parseHtmlFragment,
    type HtmlFragmentNode,
} from "../host-page-parser.js";
import { loweredLibraryUrlSources } from "../lowered-library-operations.js";
import { uiSelectorId } from "../ui-selector.js";
import { childCollectionKeys, domViewOf, elementTypeTag } from "./emit-dom.js";
import {
    functionCppName,
    STORE_SPELLING_KIND,
    STORED_ENGINE_CPP,
    type StoreSpelling,
} from "./engine-dispatch.js";
import {
    argument,
    GAMEPAD_MEMBERS,
    PathSpellings,
    preparedCall,
    preparedKey,
    reachFeature,
    type ReachState,
} from "./engine-reach-state.js";
import {
    elementCreation,
    engineStore,
    generationValue,
    type GenerationValue,
    heldValue,
    irPrimaryCanvasContext,
    isGenerationRecord,
    localInitializer,
    objectFields,
    passedArguments,
    programCallee,
    returnedLast,
    UNKNOWN_AT_GENERATION,
    unview,
    windowNavigation,
    keepsQuery,
    staysAtQuery,
    withoutPathValues,
} from "./engine.js";
import { IR_DOCUMENT_ROOTS } from "./intrinsics.js";
import { markupFree } from "./markup-text.js";
import type { IrExpression, IrFunction, IrLocal, IrProgram } from "./model.js";
import { refusalUnit, refuse } from "./refusal.js";
import { closedCallValue, closedGenerationValue } from "./shader-builders.js";
import { engineHandleKind } from "./storage.js";
import {
    STRING_ALTERNATIVE_LIMIT,
    stringAlternatives,
} from "./string-alternatives.js";
import { walkFunction } from "./walk.js";

/**
 * The tag, in lower case, of the element a local never reassigned holds
 * from its creation (`const sheet = document.createElement("style")`);
 * undefined for another value.
 */
function createdElementTag(expression: IrExpression): string | undefined {
    const read = unview(expression);
    const created =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    return created && creationTag(created);
}

/** The tag, in lower case, an element creation (`document.createElement("style")`) names (`elementCreation`). */
function creationTag(expression: IrExpression): string | undefined {
    return elementCreation(expression)?.tag;
}

/**
 * The tag of the element a field holds where every store of a field of
 * that name, anywhere in the program, is a plain store of a creation of it
 * (`this._style = document.createElement("style")`) or of no element
 * (`null`, `undefined`), whose text store throws as the browser's does;
 * undefined otherwise.
 */
/**
 * Pre-index, in a single pass over `program`, every property name whose stores
 * all create one element tag (ignoring `null`/`undefined`), replacing per-site
 * whole-program scans (`O(N^2)` → `O(N)`).
 */
function buildFieldElementTags(
    program: IrProgram,
): ReadonlyMap<string, string> {
    const tagsByName = new Map<string, Set<string | undefined>>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                (expression.kind === "assign" ||
                    expression.kind === "update") &&
                expression.target.kind === "property"
            ) {
                const stored =
                    expression.kind === "assign" &&
                    expression.operator === undefined
                        ? unview(expression.value)
                        : undefined;
                if (
                    stored?.kind === "constant" &&
                    (stored.value === null || stored.value === undefined)
                )
                    return;
                const name = expression.target.name;
                let tags = tagsByName.get(name);
                if (!tags) tagsByName.set(name, (tags = new Set()));
                tags.add(
                    expression.kind === "assign" &&
                        expression.operator === undefined
                        ? creationTag(expression.value)
                        : undefined,
                );
            }
        });
    const result = new Map<string, string>();
    for (const [name, tags] of tagsByName) {
        if (tags.size === 1) {
            const [tag] = tags;
            if (tag !== undefined) result.set(name, tag);
        }
    }
    return result;
}

/** Whether a value of `type` is an element, where it may be absent too (a store to it stores to the element, or throws). */
function isUiElement(checker: ts.TypeChecker, type: ts.Type): boolean {
    const symbol = checker.getNonNullableType(type).symbol;
    return symbol !== undefined && isUiElementHandleType(symbol);
}

/**
 * Whether an element's subtree is all retained elements, which a run-time
 * query walks: the element a never-reassigned local holds from its
 * creation, a local or a field whose every store creates one (or stores
 * none), or a page element (`pageElementId`), where every element whose
 * markup is lowered (`holders`), or the element a query finds it in, is
 * known, not it, and not inside it or inside an element other than these.
 * Its parents follow the program's child insertions (`CHILD_INSERTIONS`),
 * each element they insert, and each they insert into other than a
 * document root.
 */
function retainedSubtrees(
    program: IrProgram,
    checker: ts.TypeChecker,
    holders: readonly IrExpression[],
): (element: IrExpression) => boolean {
    type Identity = IrLocal | ts.Symbol;
    const fieldSymbol = (
        object: IrExpression,
        name: string,
    ): ts.Symbol | undefined => {
        const type = checker.getNonNullableType(object.type);
        return (
            type.isTypeParameter() ? (type.getConstraint() ?? type) : type
        ).getProperty(name);
    };
    // A field's or a local's every store creates an element or stores none.
    const created = new Map<Identity, boolean>();
    const store = (holder: Identity, value: IrExpression | undefined) => {
        const stored = value && unview(value);
        const creates =
            stored === undefined ||
            (stored.kind === "constant" &&
                (stored.value === null || stored.value === undefined)) ||
            creationTag(stored) !== undefined;
        created.set(holder, (created.get(holder) ?? true) && creates);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind !== "assign" &&
                    expression.kind !== "update"
                )
                    return;
                const target = expression.target;
                const holder =
                    target.kind === "local"
                        ? target.local
                        : target.kind === "property"
                          ? fieldSymbol(target.object, target.name)
                          : undefined;
                if (!holder) return;
                if (
                    expression.kind === "assign" &&
                    expression.operator === undefined
                )
                    store(holder, expression.value);
                else created.set(holder, false);
            },
            (statement) => {
                if (statement.kind === "declare")
                    store(statement.local, statement.initializer);
            },
        );
    const identity = (element: IrExpression): Identity | undefined => {
        const read = unview(element);
        if (read.kind === "local")
            return (!read.local.reassigned &&
                createdElementTag(read) !== undefined) ||
                created.get(read.local)
                ? read.local
                : undefined;
        const symbol =
            read.kind === "property"
                ? fieldSymbol(read.object, read.name)
                : undefined;
        return symbol && created.get(symbol) ? symbol : undefined;
    };
    // Each element's parents, "unknown" for one other than such an element
    // or a document root.
    const parents = new Map<Identity, Set<Identity | "unknown">>();
    let unknown = false;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                !CHILD_INSERTIONS.has(expression.callee.name)
            )
                return;
            const receiver = expression.callee.receiver;
            const into = receiver && unview(receiver);
            const documentRoot =
                into?.kind === "global" && IR_DOCUMENT_ROOTS.has(into.name);
            const parent = documentRoot
                ? undefined
                : receiver && identity(receiver);
            for (const argument of expression.arguments) {
                if (!isUiElement(checker, argument.value.type)) continue;
                const child = !argument.spread && identity(argument.value);
                if (!child) unknown = true;
                else if (!documentRoot)
                    parents.set(
                        child,
                        (parents.get(child) ?? new Set()).add(
                            parent ?? "unknown",
                        ),
                    );
            }
        });
    // A holder a query finds is inside the element it queries.
    const holderIdentities = holders.map((holder) => {
        const read = unview(holder);
        return read.kind === "call" &&
            read.callee.kind === "intrinsic" &&
            ELEMENT_QUERIES.has(read.callee.name) &&
            read.callee.receiver
            ? identity(read.callee.receiver)
            : identity(holder);
    });
    return (element) => {
        if (holders.length === 0) return true;
        if (unknown) return false;
        const root = identity(element);
        if (!root && pageElementId(element) === undefined) return false;
        for (const holder of holderIdentities) {
            if (!holder) return false;
            const seen = new Set<Identity | "unknown">([holder]);
            for (const each of seen) {
                if (each === root || each === "unknown") return false;
                for (const parent of parents.get(each) ?? []) seen.add(parent);
            }
        }
        return true;
    };
}

/** The library operations that change an element's children: its markup is then not all it holds. */
const CHILD_CHANGES: ReadonlySet<string> = new Set([
    "Node.prototype.appendChild",
    "Node.prototype.insertBefore",
    "Node.prototype.removeChild",
    "Node.prototype.replaceChild",
    "ParentNode.prototype.append",
    "ParentNode.prototype.prepend",
    "ParentNode.prototype.replaceChildren",
    "Element.prototype.insertAdjacentElement",
    "Element.prototype.insertAdjacentHTML",
    "Element.prototype.insertAdjacentText",
    "Element.prototype.setHTMLUnsafe",
    "HTMLSelectElement.prototype.add",
]);

/** The library operations that insert their arguments as children: an element passed to one stays itself. */
const CHILD_INSERTIONS: ReadonlySet<string> = new Set([
    "Node.prototype.appendChild",
    "Node.prototype.insertBefore",
    "ParentNode.prototype.append",
    "ParentNode.prototype.prepend",
    "ParentNode.prototype.replaceChildren",
    "HTMLSelectElement.prototype.add",
]);

/** The element queries a run-time walk of the retained tree answers (`ui_query_element`). */
const ELEMENT_QUERIES: ReadonlySet<string> = new Set([
    "ParentNode.prototype.querySelector",
    "ParentNode.prototype.querySelectorAll",
]);

/**
 * The element tree an `innerHTML` store of form controls creates
 * (`parseAuthoredMarkup`), each attribute lowered by
 * `lowerUiAttributeLiteral`. A link of
 * this browsing context navigates, as `location.assign` does: in a window
 * application, whose page then reads its location at run time where the
 * link leads to another query (`RuntimeSearchParamsRequired`, which lowers
 * the program again).
 */
function authoredMarkupNodes(
    html: string,
    context: UiStaticMarkupContext,
    location: {
        readonly realm: boolean;
        readonly runtime: boolean;
        readonly href: string;
    },
): UiAuthoredMarkupNode[] {
    const lower = (node: UiAuthoredMarkupNode): UiAuthoredMarkupNode => {
        if (node.kind !== "element") return node;
        const attributes = Object.fromEntries(
            node.attributes.map(({ name, value }) => [name, value]),
        );
        if (
            node.tag === "a" &&
            attributes.href !== undefined &&
            linksThisContext(attributes)
        ) {
            if (!location.realm)
                context.fail(
                    "with a link, which navigates the window, outside a window application is not reached yet.",
                );
            if (
                !location.runtime &&
                !staysAtQuery(attributes.href, location.href)
            )
                throw new RuntimeSearchParamsRequired(true);
        }
        return {
            ...node,
            attributes: node.attributes.map(({ name, value }) => ({
                name,
                value: context.lowerUiAttributeLiteral(name, value),
            })),
            children: node.children.map(lower),
        };
    };
    return parseAuthoredMarkup(html, (message) => context.fail(message)).map(
        lower,
    );
}

/**
 * The id of a page element an expression looks up by a literal id
 * (`document.getElementById("id")`), in place or through the local, never
 * reassigned, it initializes, or through a helper returning the element
 * its parameter's id looks up (`element("id")`); undefined for another
 * expression.
 */
function pageElementId(expression: IrExpression): string | undefined {
    const lookup = heldValue(expression);
    if (lookup.kind !== "call" || lookup.arguments.some((each) => each.spread))
        return undefined;
    const helper = programCallee(lookup);
    const returned = helper && returnedLast(helper);
    const found = returned ? heldValue(returned.returned) : lookup;
    if (
        found.kind !== "call" ||
        found.callee.kind !== "intrinsic" ||
        found.arguments.length !== 1
    )
        return undefined;
    const byId =
        found.callee.name === "document.getElementById" ||
        found.callee.name === "Document.prototype.getElementById";
    const byQuery =
        found.callee.name === "document.querySelector" ||
        found.callee.name === "Document.prototype.querySelector" ||
        (found.callee.name === "ParentNode.prototype.querySelector" &&
            found.callee.receiver !== undefined &&
            libraryName(found.callee.receiver.type) === "Document");
    if (!byId && !byQuery) return undefined;
    const argument = unview(found.arguments[0]!.value);
    const parameter =
        helper && argument.kind === "local"
            ? helper.parameters.findIndex(
                  (each) => each.local === argument.local && !each.rest,
              )
            : -1;
    const raw = generationValue(
        helper ? (lookup.arguments[parameter]?.value ?? argument) : argument,
    );
    if (typeof raw !== "string" || (helper && parameter < 0)) return undefined;
    return byId ? raw : uiSelectorId(raw);
}

/**
 * Each `innerHTML` store of markup generation knows, lowered by
 * `lowerUiStaticMarkup`, its elements numbered per
 * owner: the local holding an element from its creation, never
 * reassigned. A query of such an owner whose one store is all the content
 * the program gives it finds the markup's elements at generation
 * (`bbl::ui_query_markup`): they are not
 * in the retained tree a run-time query walks, which answers only a query
 * of a created element no such markup may be inside (`retainedSubtrees`);
 * another element query refuses in a program storing markup. A link's
 * href or a store to the window's location navigates.
 */
function reachInnerMarkup(
    program: IrProgram,
    {
        checker,
        elementTag,
        storeSpellings,
        lowering,
        location,
    }: {
        readonly checker: ts.TypeChecker;
        readonly elementTag: (object: IrExpression) => string | undefined;
        readonly storeSpellings: PathSpellings<IrExpression, StoreSpelling>;
        readonly lowering: (
            store: IrExpression,
            firstId: number,
        ) => UiStaticMarkupContext;
        /**
         * Whether the program is a window application, and reads its
         * location at run time; a link's navigation, where it does.
         */
        readonly location: {
            readonly realm: boolean;
            readonly runtime: boolean;
            /** The document's URL at generation. */
            readonly href: string;
            readonly linkNavigation: (engine: string) => string;
            /** The host page's elements that have an id: each id's tag (`hostUiTags`). */
            readonly hostTags: ReadonlyMap<string, string>;
        };
    },
): void {
    const stores: (IrExpression & { kind: "assign" })[] = [];
    const adjacentCalls: (IrExpression & { kind: "call" })[] = [];
    /** A navigation of the window, in a window application, as `navigatesToAnotherQuery` checked. */
    const navigates = (site: ts.Node): void => {
        if (!location.realm)
            refuse(
                site,
                "A navigation of the window (a link's href, a store to its location, location.assign) outside a window application is not reached yet.",
            );
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            // A host page's link looked up by its id is a link whatever its
            // declared type: its href store is spelled as one (`link-href`).
            const navigation = windowNavigation(expression, checker, (object) =>
                location.hostTags.get(pageElementId(object) ?? ""),
            );
            if (navigation) navigates(expression.node);
            if (navigation === "page-link")
                storeSpellings.set(expression, {
                    kind: STORE_SPELLING_KIND.linkHref,
                });
            if (
                expression.kind === "call" &&
                expression.callee.kind === "intrinsic" &&
                expression.callee.name ===
                    "Element.prototype.insertAdjacentHTML" &&
                expression.callee.receiver &&
                isUiElement(checker, expression.callee.receiver.type)
            )
                adjacentCalls.push(expression);
            if (
                expression.kind !== "assign" ||
                expression.target.kind !== "property"
            )
                return;
            if (
                expression.target.name === "innerHTML" &&
                isUiElement(checker, expression.target.object.type)
            )
                stores.push(expression);
        });
    if (stores.length === 0 && adjacentCalls.length === 0) return;
    // A flat markup a store builds.
    const flatMarkup = (value: IrExpression) => flatString(value, uiMarkupHole);
    // Each store's markup: the one generation knows, else every markup it
    // may store (`stringAlternatives`).
    const alternativesOf = stringAlternatives(program, (call, values) =>
        closedCallValue(call, checker, values),
    );
    const markups = new Map(
        stores.map((store) => {
            const markup = generationValue(store.value);
            return [
                store,
                store.operator !== undefined
                    ? undefined
                    : typeof markup === "string"
                      ? [markup]
                      : alternativesOf(store.value),
            ] as const;
        }),
    );
    const flats = new Map(
        stores.flatMap((store) => {
            const flat =
                markups.get(store) === undefined && store.operator === undefined
                    ? flatMarkup(store.value)
                    : undefined;
            return flat ? [[store, flat] as const] : [];
        }),
    );
    const adjacentMarkups = new Map(
        adjacentCalls.map((call) => {
            const htmlArg = call.arguments[1];
            const markup =
                htmlArg && !htmlArg.spread
                    ? generationValue(htmlArg.value)
                    : undefined;
            return [
                call,
                !htmlArg || htmlArg.spread
                    ? undefined
                    : typeof markup === "string"
                      ? [markup]
                      : alternativesOf(htmlArg.value),
            ] as const;
        }),
    );
    // Parse SVG fragments in their receiver's namespace. In an HTML template,
    // a bare <image> would become an HTML <img> and lose its SVG semantics.
    const svgStores = new Set(
        stores.filter((store) => {
            return (
                store.target.kind === "property" &&
                elementTag(store.target.object) === "svg"
            );
        }),
    );
    const fragment = (store: (typeof stores)[number], html: string) =>
        svgStores.has(store) ? "<svg>" + html + "</svg>" : html;
    // One browser session parses every known markup.
    parseHtmlFragments([
        ...[...markups].flatMap(([store, each]) =>
            (each ?? []).map((html) => fragment(store, html)),
        ),
        ...[...adjacentMarkups.values()].flatMap((each) => each ?? []),
        ...[...flats].map(([store, flat]) => fragment(store, flat.source)),
    ]);
    // The operands of each flat markup that stand in its text and may hold
    // markup of their own (`markupFree`): a run whose operands do parses the
    // whole markup.
    const parsedOperands = new Map(
        [...flats].flatMap(([store, flat]) => {
            const operands: number[] = [];
            const visit = (nodes: readonly HtmlFragmentNode[]): void => {
                for (const node of nodes)
                    if (node.tag !== undefined) visit(node.children ?? []);
                    else if (node.text !== undefined)
                        for (const chunk of uiMarkupChunks(node.text))
                            if (
                                typeof chunk === "number" &&
                                !markupFree(
                                    flat.substitutions[chunk]!,
                                    alternativesOf,
                                )
                            )
                                operands.push(chunk);
            };
            visit(parseHtmlFragment(fragment(store, flat.source)));
            return operands.length > 0 ? [[store, operands] as const] : [];
        }),
    );
    const ownerOf = (object: IrExpression): IrLocal | undefined => {
        const read = unview(object);
        return read.kind === "local" &&
            !read.local.reassigned &&
            createdElementTag(read) !== undefined
            ? read.local
            : undefined;
    };
    // The owners whose markup creates retained elements,
    // which a run-time query walks.
    const authored = new Set<IrLocal>();
    // The elements whose markup is lowered, not retained.
    const loweredHolders: IrExpression[] = [];
    const owners = new Map<
        IrLocal,
        {
            stores: number;
            nextId: number;
            roots: readonly UiStaticMarkupNode[];
            /** Whether a run chooses its markup among several. */
            chosen: boolean;
        }
    >();
    // Determine whether this realm program performs general element queries
    // outside directly-owned static innerHTML locals: when it does, parse
    // innerHTML stores into retained DOM elements (`ui_set_inner_html`) so
    // every query walks the full retained tree at run time.
    const directInnerHtmlOwners = new Set<IrLocal>();
    for (const store of stores) {
        if (store.target.kind !== "property") continue;
        const owner = ownerOf(store.target.object);
        if (owner) directInnerHtmlOwners.add(owner);
    }
    // A child collection needs the actual nodes, including text, not the
    // renderer-only markup used for unobserved static content.
    const collectionOwners = new Set<IrLocal>();
    let needsRetainedTree = false;
    if (location.realm) {
        for (const fn of program.functions) {
            if (needsRetainedTree) break;
            walkFunction(fn, (expression) => {
                if (
                    (expression.kind === "property" &&
                        isUiChildCollection(expression.name)) ||
                    (expression.kind === "element" &&
                        childCollectionKeys(expression.index.type))
                ) {
                    const owner = ownerOf(expression.object);
                    if (owner && directInnerHtmlOwners.has(owner))
                        collectionOwners.add(owner);
                }
                if (
                    needsRetainedTree ||
                    expression.kind !== "call" ||
                    expression.callee.kind !== "intrinsic" ||
                    !ELEMENT_QUERIES.has(expression.callee.name)
                )
                    return;
                const owner = expression.callee.receiver
                    ? ownerOf(expression.callee.receiver)
                    : undefined;
                if (!owner || !directInnerHtmlOwners.has(owner))
                    needsRetainedTree = true;
            });
        }
    }
    // The owners a query walks, whose markup is one of the two forms on every run.
    const queriedOwners = new Set<IrLocal>();
    if (parsedOperands.size > 0)
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                const owner =
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic" &&
                    ELEMENT_QUERIES.has(expression.callee.name) &&
                    expression.callee.receiver
                        ? ownerOf(expression.callee.receiver)
                        : undefined;
                if (owner) queriedOwners.add(owner);
            });
    const reachRuntimeInnerHtmlFeatures = (
        store: IrExpression & { kind: "assign" },
    ): void => {
        const ctx = lowering(store, 0);
        const visit = (nodes: readonly HtmlFragmentNode[]): void => {
            for (const node of nodes) {
                if (!node.tag) continue;
                if (node.namespace === SVG_NAMESPACE) {
                    for (const feature of svgCreationFeatures(node.tag))
                        ctx.reachFeature(feature);
                    const href =
                        node.tag === "image"
                            ? node.attributes?.href
                            : undefined;
                    if (
                        href &&
                        !href.startsWith("data:") &&
                        uiMarkupChunks(href).every(
                            (chunk) => typeof chunk === "string",
                        )
                    )
                        ctx.registerImageSource(href);
                }
                if (node.children) visit(node.children);
            }
        };
        const sources = markups.get(store);
        if (sources) {
            for (const source of sources)
                visit(parseHtmlFragment(fragment(store, source)));
            return;
        }
        const flat = flats.get(store);
        if (flat) visit(parseHtmlFragment(fragment(store, flat.source)));
        // The operands may hold any markup the program writes: each SVG tag
        // its texts open.
        if (flat && !parsedOperands.has(store)) return;
        const openedTags = (text: string): void => {
            for (const [, tag] of text.matchAll(/<([a-z]+)/gi))
                if (!svgCreationRefusal(SVG_NAMESPACE, tag!.toLowerCase()))
                    svgCreationFeatures(tag!.toLowerCase()).forEach((feature) =>
                        ctx.reachFeature(feature),
                    );
        };
        for (const fn of program.functions)
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "constant" &&
                    typeof expression.value === "string"
                )
                    openedTags(expression.value);
                else if (expression.kind === "template")
                    expression.strings.forEach(openedTags);
            });
    };
    for (const store of stores)
        refusalUnit(
            store.node,
            () => {
                if (store.target.kind !== "property") return;
                const flat = flats.get(store);
                const owner = ownerOf(store.target.object);
                const knownMarkup = markups.get(store);
                if (
                    knownMarkup &&
                    knownMarkup.length === 1 &&
                    knownMarkup[0] === ""
                ) {
                    storeSpellings.set(store, {
                        kind: STORE_SPELLING_KIND.loweredAlternatives,
                        alternatives: [{ source: "", lowered: "" }],
                    });
                    return;
                }
                const svg = svgStores.has(store);
                const spellRuntime = () => {
                    reachRuntimeInnerHtmlFeatures(store);
                    storeSpellings.set(store, {
                        kind: STORE_SPELLING_KIND.runtimeInnerHtml,
                    });
                    if (owner) authored.add(owner);
                };
                if (
                    needsRetainedTree ||
                    svg ||
                    (owner &&
                        parsedOperands.has(store) &&
                        queriedOwners.has(owner)) ||
                    (owner && collectionOwners.has(owner)) ||
                    (location.realm && !flat && knownMarkup === undefined)
                ) {
                    spellRuntime();
                    return;
                }
                if (flat && !createsFormControls(flat.source)) {
                    const known = owner && owners.get(owner);
                    const lowered = lowerUiStaticMarkup(
                        flat.source,
                        lowering(store, known?.nextId ?? 0),
                    );
                    if (owner)
                        owners.set(owner, {
                            stores: (known?.stores ?? 0) + 1,
                            nextId: lowered.nextId,
                            roots: [...lowered.roots],
                            chosen: false,
                        });
                    loweredHolders.push(store.target.object);
                    const operands = parsedOperands.get(store);
                    if (operands) reachRuntimeInnerHtmlFeatures(store);
                    storeSpellings.set(store, {
                        kind: STORE_SPELLING_KIND.loweredFlat,
                        chunks: uiMarkupChunks(lowered.rml),
                        substitutions: flat.substitutions,
                        ...(operands
                            ? {
                                  parsed: {
                                      operands,
                                      chunks: uiMarkupChunks(flat.source),
                                  },
                              }
                            : {}),
                    });
                    return;
                }
                if (flat && location.realm) {
                    spellRuntime();
                    return;
                }
                const markup =
                    knownMarkup ??
                    refuse(
                        store.value.node,
                        `An innerHTML store of markup generation does not know, or of more than ${STRING_ALTERNATIVE_LIMIT} markups it knows, is not reached yet.`,
                    );
                if (markup.some(createsFormControls)) {
                    storeSpellings.set(store, {
                        kind: STORE_SPELLING_KIND.authoredAlternatives,
                        linkNavigation: location.linkNavigation,
                        alternatives: markup.map((html) => ({
                            source: html,
                            nodes: authoredMarkupNodes(
                                html,
                                lowering(store, 0),
                                location,
                            ),
                        })),
                    });
                    if (owner) authored.add(owner);
                    return;
                }
                const known = owner && owners.get(owner);
                // Each alternative's elements numbered after the previous one's.
                let nextId = known?.nextId ?? 0;
                const roots: UiStaticMarkupNode[] = [];
                const alternatives = markup.map((html) => {
                    const lowered = lowerUiStaticMarkup(
                        html,
                        lowering(store, nextId),
                    );
                    nextId = lowered.nextId;
                    roots.push(...lowered.roots);
                    return { source: html, lowered: lowered.rml };
                });
                if (owner)
                    owners.set(owner, {
                        stores: (known?.stores ?? 0) + 1,
                        nextId,
                        roots,
                        chosen: alternatives.length > 1,
                    });
                loweredHolders.push(store.target.object);
                storeSpellings.set(store, {
                    kind: STORE_SPELLING_KIND.loweredAlternatives,
                    alternatives,
                });
            },
            () => undefined,
        );
    for (const call of adjacentCalls)
        refusalUnit(
            call.node,
            () => {
                const posArg = call.arguments[0];
                const pos =
                    posArg && !posArg.spread
                        ? generationValue(posArg.value)
                        : undefined;
                if (pos !== "afterend")
                    refuse(
                        call.node,
                        "insertAdjacentHTML currently supports position 'afterend' with known markup.",
                    );
                const markup =
                    adjacentMarkups.get(call) ??
                    refuse(
                        call.node,
                        `An insertAdjacentHTML of markup generation does not know, or of more than ${STRING_ALTERNATIVE_LIMIT} markups it knows, is not reached yet.`,
                    );
                storeSpellings.set(call, {
                    kind: STORE_SPELLING_KIND.authoredAlternatives,
                    linkNavigation: location.linkNavigation,
                    alternatives: markup.map((html) => ({
                        source: html,
                        nodes: authoredMarkupNodes(
                            html,
                            lowering(call, 0),
                            location,
                        ),
                    })),
                });
            },
            () => undefined,
        );
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                (!ELEMENT_QUERIES.has(expression.callee.name) &&
                    expression.callee.name !== "document.querySelector" &&
                    expression.callee.name !== "document.querySelectorAll" &&
                    expression.callee.name !==
                        "Document.prototype.querySelector" &&
                    expression.callee.name !==
                        "Document.prototype.querySelectorAll" &&
                    expression.callee.name !== "Element.prototype.closest" &&
                    expression.callee.name !== "Element.prototype.matches")
            )
                return;
            const [arg] = expression.arguments;
            if (!arg || arg.spread) return;
            const known = generationValue(arg.value);
            if (typeof known === "string") return;
            const alts = alternativesOf(arg.value);
            if (alts && alts.length > 0) {
                storeSpellings.set(expression, {
                    kind: STORE_SPELLING_KIND.selectorAlternatives,
                    alternatives: alts,
                });
            }
        });
    if (loweredHolders.length === 0) return;
    // Where each owner is given other content, or held where it may be
    // given some.
    const changed = new Map<IrLocal, { fn: IrFunction; node: ts.Node }[]>();
    let walked: IrFunction | undefined;
    const escapes = (value: IrExpression | undefined): void => {
        const owner = value && ownerOf(value);
        if (owner && walked)
            changed.set(owner, [
                ...(changed.get(owner) ?? []),
                { fn: walked, node: value.node },
            ]);
    };
    // An object literal's field holds an owner where the program may get
    // it back: a read of an element through a field of its name, or
    // through a key of an object other than an array.
    const fields: { name: string; value: IrExpression; fn: IrFunction }[] = [];
    const elementFieldReads = new Set<string>();
    let elementKeyReads = false;
    // Whether a query still sees an owner's markup: nothing changes the
    // owner, or every change comes after it in the function declaring the
    // owner, outside a loop the owner outlives.
    const unchangedAt = (owner: IrLocal, fn: IrFunction, query: ts.Node) => {
        const sites = changed.get(owner) ?? [];
        if (sites.length === 0) return true;
        if (fn !== owner.function) return false;
        const declaration = ts.getOriginalNode(fn.declaration);
        const loop = ts.findAncestor(
            query,
            (node) =>
                node === declaration || ts.isIterationStatement(node, false),
        );
        if (
            loop &&
            loop !== declaration &&
            (owner.declaration.pos < loop.pos ||
                owner.declaration.end > loop.end)
        )
            return false;
        return sites.every(
            (site) => site.fn === fn && site.node.getStart() >= query.getEnd(),
        );
    };
    for (const fn of program.functions) {
        walked = fn;
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "assign") {
                    escapes(expression.value);
                    if (
                        expression.target.kind === "property" &&
                        ["textContent", "innerText", "outerHTML"].includes(
                            expression.target.name,
                        )
                    )
                        escapes(expression.target.object);
                } else if (expression.kind === "call") {
                    const callee = expression.callee;
                    const name =
                        callee.kind === "intrinsic" ? callee.name : undefined;
                    if (
                        name &&
                        CHILD_CHANGES.has(name) &&
                        callee.kind === "intrinsic"
                    )
                        escapes(callee.receiver);
                    if (!name || !CHILD_INSERTIONS.has(name))
                        for (const argument of expression.arguments)
                            escapes(argument.value);
                } else if (expression.kind === "array")
                    for (const element of expression.elements)
                        escapes(element.value);
                else if (
                    expression.kind === "new" ||
                    expression.kind === "new-intrinsic"
                )
                    for (const argument of expression.arguments)
                        escapes(argument.value);
                else if (expression.kind === "object")
                    expression.fields.forEach((value, index) =>
                        fields.push({
                            name: expression.layout.fields[index]!.name,
                            value,
                            fn,
                        }),
                    );
                else if (
                    expression.kind === "property" &&
                    isUiElement(checker, expression.type)
                )
                    elementFieldReads.add(expression.name);
                else if (
                    expression.kind === "element" &&
                    isUiElement(checker, expression.type) &&
                    !checker.isArrayLikeType(
                        checker.getNonNullableType(expression.object.type),
                    )
                )
                    elementKeyReads = true;
            },
            (statement) => {
                if (statement.kind === "declare")
                    escapes(statement.initializer);
                else if (statement.kind === "return") escapes(statement.value);
            },
        );
    }
    for (const field of fields)
        if (elementKeyReads || elementFieldReads.has(field.name)) {
            walked = field.fn;
            escapes(field.value);
        }
    let retainedSubtree: ((element: IrExpression) => boolean) | undefined;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                !ELEMENT_QUERIES.has(expression.callee.name)
            )
                return;
            const call = expression;
            const name = expression.callee.name;
            refusalUnit(
                call.node,
                () => {
                    const owner =
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.receiver
                            ? ownerOf(expression.callee.receiver)
                            : undefined;
                    // A query of retained elements walks them at run time.
                    if (owner && authored.has(owner)) return;
                    const markup = owner && owners.get(owner);
                    if (
                        !markup &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.receiver &&
                        (retainedSubtree ??= retainedSubtrees(
                            program,
                            checker,
                            loweredHolders,
                        ))(expression.callee.receiver)
                    )
                        return;
                    if (!markup)
                        refuse(
                            call.node,
                            "An element query in a program storing innerHTML markup, other than of the local holding an element created with known markup or of a created element no such markup may be inside, is not reached yet: the markup's elements are not in the retained tree a run-time query walks.",
                        );
                    if (
                        markup.stores !== 1 ||
                        !unchangedAt(owner, fn, call.node)
                    )
                        refuse(
                            call.node,
                            "Retained UI markup queries require innerHTML owned directly by the queried root.",
                        );
                    const [argument] = call.arguments;
                    const selector =
                        argument && !argument.spread
                            ? generationValue(argument.value)
                            : undefined;
                    if (typeof selector !== "string")
                        refuse(
                            call.node,
                            "A query selector generation does not know is not reached yet.",
                        );
                    const query = uiMarkupQuery(
                        selector,
                        uiSelectorId(selector),
                    );
                    if (!query)
                        refuse(
                            call.node,
                            `Retained UI querySelector selector '${selector}' is not lowered.`,
                        );
                    const nodes = uiMarkupElements(markup.roots).filter(
                        (node) => uiMarkupMatches(node, query),
                    );
                    const all = name.endsWith("All");
                    if (!all && nodes.length === 0)
                        refuse(
                            call.node,
                            `Retained UI querySelector('${selector}') requires a matching node in a complete static innerHTML subtree.`,
                        );
                    storeSpellings.set(
                        call,
                        markup.chosen
                            ? {
                                  kind: STORE_SPELLING_KIND.markupQuery,
                                  nodes: uiMarkupElements(markup.roots),
                                  query,
                              }
                            : {
                                  kind: STORE_SPELLING_KIND.markupQuery,
                                  nodes: all ? nodes : nodes.slice(0, 1),
                              },
                    );
                },
                () => undefined,
            );
        });
}

/** The object URL a loader's URL operand names (`bbl::js::object_url_handle`). */
export function objectUrlHandleCpp(
    call: IrExpression,
    url: SpelledField,
): string {
    return `bbl::js::object_url_handle(${
        url.text?.() ??
        refuse(call.node, "A loader's object URL is a string here.")
    })`;
}

/**
 * An asset load in the window application (`bbl::pal::load_realm_*`) as a
 * promise of the loaded handle, rejected as the load is, its throw at the call
 * included (`rejecting_load`), boxed.
 */
export function realmLoadCpp(load: string): string {
    return `bbl::ir::promise_boxed(bbl::pal::rejecting_load([&] { return ${load}; }))`;
}

/**
 * A flat string a store builds (`a${b}c` or `a + b`): its known text with
 * a hole (`hole`) for each run-time operand, which is its text; undefined
 * for another, or for one without a run-time operand.
 */
function flatString(
    value: IrExpression,
    hole: (index: number) => string,
): { source: string; substitutions: IrExpression[] } | undefined {
    const substitutions: IrExpression[] = [];
    let source = "";
    const add = (part: IrExpression): boolean => {
        const read = unview(part);
        const known = generationValue(read);
        if (typeof known === "string") {
            source += known;
            return true;
        }
        // Only split concatenation. Numeric addition inside a hole must
        // finish before its result is converted to text.
        if (
            read.kind === "binary" &&
            read.operator === "+" &&
            holdsOnly(read.type, ["string"])
        )
            return add(read.left) && add(read.right);
        if (read.kind === "template")
            return read.strings.every((text, index) => {
                source += text;
                const each = read.values[index];
                return each === undefined || add(each);
            });
        if (read.kind === "conditional") return false;
        source += hole(substitutions.length);
        substitutions.push(part);
        return true;
    };
    return add(value) && substitutions.length > 0
        ? { source, substitutions }
        : undefined;
}

/**
 * The stores the engine's state joins, by their owner's kind: a mesh's id
 * and a light's include set, which join when the set is stored
 * (`includedMeshesDefinition`).
 */
export function joinedStoreKind(
    owner: string | undefined,
    name: string,
): "mesh-id" | "light-include" | undefined {
    if ((owner === "mesh" || owner === "runtime-mesh") && name === "id")
        return "mesh-id";
    if (owner === "light" && name === "includedOnlyMeshIds")
        return "light-include";
    return undefined;
}

/** A store whose place in run order the engine's state reads (`joinedStoreKind`). */
export function joinedStore(expression: IrExpression): boolean {
    return (
        engineStore(expression) &&
        expression.kind === "assign" &&
        expression.target.kind === "property" &&
        joinedStoreKind(
            engineHandleKind(expression.target.object.type),
            expression.target.name,
        ) !== undefined
    );
}

/**
 * A clear colour an engine object retains and reads each frame (a sprite
 * renderer's `clearValue`, an effect task's `clearColor`): an object
 * literal, each absent channel the pin's default, else a colour whose four
 * channels generation knows, so no write changes it after emission reads
 * them at run time (`clearColorCpp`). `knownLiteral` requires a
 * literal's channels known too.
 */
export function retainedClearColor(
    color: IrExpression | undefined,
    knownLiteral: boolean,
    refusal: string,
): void {
    if (!color) return;
    const known = generationValue(color);
    const literal = unview(color).kind === "object";
    // Its channels `names` (all it has by default), each a number.
    const numbers = (names?: readonly string[]): boolean =>
        isGenerationRecord(known) &&
        (names ?? Object.keys(known)).every(
            (name) => typeof known[name] === "number",
        );
    if (literal ? knownLiteral && !numbers() : !numbers(["r", "g", "b", "a"]))
        refuse(color.node, refusal);
}

/**
 * The sources an img's src store may select: a string generation knows, each arm's of
 * a choice, or a host element's dataset value no source writes
 * (`hostDatasetSource`); undefined otherwise.
 */
function imageSources(
    state: ReachState,
    value: IrExpression,
): readonly string[] | undefined {
    const known = generationValue(value);
    if (typeof known === "string") return [known];
    const read = unview(value);
    if (read.kind === "conditional") {
        const then = imageSources(state, read.then);
        const otherwise = imageSources(state, read.otherwise);
        return then && otherwise ? [...then, ...otherwise] : undefined;
    }
    if (read.kind !== "property") return undefined;
    const dataset = unview(read.object);
    const id =
        dataset.kind === "property" && dataset.name === "dataset"
            ? pageElementId(dataset.object)
            : undefined;
    const source =
        id === undefined
            ? undefined
            : hostDatasetSource(
                  {
                      checker: state.checker,
                      unwrap: unwrapExpression,
                      sourceFiles: () => state.compilerProgram.getSourceFiles(),
                      options: state.options,
                  },
                  id,
                  read.name,
              );
    return source === undefined ? undefined : [source];
}

/**
 * The URLs a fetch of a known prefix and a run-time name ending it may
 * request (`fetch(BASE + name)`, `${BASE}/${name}`): each file of the
 * local directory the prefix names (`packagedDirectory`); undefined for
 * another URL.
 */
export function directoryUrls(
    state: ReachState,
    url: IrExpression,
    node: ts.Node,
): readonly string[] | undefined {
    // Through a local never reassigned, its initializer.
    const value = heldValue(url);
    let prefix: string | undefined;
    if (value.kind === "binary" && value.operator === "+") {
        const head = generationValue(value.left);
        if (typeof head === "string") prefix = head;
    } else if (value.kind === "template") {
        let head = value.strings[0] ?? "";
        for (const [index, substitution] of value.values.entries()) {
            const known = generationValue(substitution);
            if (typeof known === "string") {
                head += known + (value.strings[index + 1] ?? "");
                continue;
            }
            if (
                index === value.values.length - 1 &&
                (value.strings[index + 1] ?? "") === ""
            )
                prefix = head;
            break;
        }
    }
    if (prefix === undefined) return undefined;
    const found = packagedDirectory(
        { options: state.options },
        prefix,
        () => true,
    );
    if (!found) return undefined;
    if ("refusal" in found) return refuse(node, found.refusal);
    return found.files.map((file) => file.logicalSource);
}

/** The native table of the packaged files `urls` name (`packagedModuleUrl`), each registered as an asset of `kind`. */
export function packagedUrlsTableCpp(
    state: ReachState,
    urls: readonly string[],
    kind: CompileAsset["kind"],
): string {
    return packagedAssetTableCpp(
        urls.map((url) => ({
            key: url,
            output: state.assetRegistry.registerAsset(
                packagedModuleUrl(url),
                kind,
            ).output,
        })),
        stringLiteral,
    );
}

/**
 * The packaged files a URL whose unknown parts the known ones frame
 * may name (`${BASE}/${name}.png`): those of the one directory its
 * known prefix names matching the frame (`packagedFiles`); undefined
 * for another URL.
 */
export function patternUrls(
    state: ReachState,
    url: IrExpression,
): readonly string[] | undefined {
    const value = heldValue(url);
    if (value.kind !== "template") return undefined;
    const parts: (string | undefined)[] = [value.strings[0] ?? ""];
    for (const [index, each] of value.values.entries()) {
        const known = generationValue(each);
        parts.push(
            typeof known === "string" || typeof known === "number"
                ? String(known)
                : undefined,
            value.strings[index + 1] ?? "",
        );
    }
    return parts.includes(undefined)
        ? packagedFiles(
              { options: state.options, fail: refuse },
              url.node,
              parts,
          )
        : undefined;
}

/** Higher bound for packaged asset URL alternatives (e.g. sound banks, asset tables). */
const URL_ALTERNATIVE_LIMIT = 256;

function stringsOf(state: ReachState, expression: IrExpression) {
    return (state.alternatives ??= stringAlternatives(
        state.program,
        (call, values) => closedCallValue(call, state.checker, values),
    ))(expression);
}

/** String alternatives for packaged asset URLs (`fetch`, `loadTexture2D`), with a higher asset-table bound. */
export function urlStringsOf(state: ReachState, expression: IrExpression) {
    return (state.urlAlternatives ??= stringAlternatives(
        state.program,
        (call, values) => closedCallValue(call, state.checker, values),
        URL_ALTERNATIVE_LIMIT,
    ))(expression);
}

/**
 * The packaged URLs a texture load's URL selects among at run time: the
 * strings it may be (`stringsOf`), where generation knows no one on
 * every path. Undefined for a URL generation knows, or one it does not
 * know among.
 */
export function selectedUrls(
    state: ReachState,
    url: IrExpression | undefined,
): readonly string[] | undefined {
    const raw =
        url &&
        typeof withoutPathValues(() => generationUrl(state, url)) !== "string"
            ? (urlStringsOf(state, url) ?? patternUrls(state, url))
            : undefined;
    if (!raw || raw.length <= 1) return raw;
    const filtered = raw.filter((each) => {
        const logical = packagedModuleUrl(each);
        const source = resolveBundledAsset(
            logical,
            state.options.fileName,
            state.options,
        );
        return !(
            deploymentAssetSource(logical, state.options) === source &&
            !readablePackagedAsset({ options: state.options }, source)
        );
    });
    return filtered.length > 0 ? filtered : raw;
}

export function awaitedCalls(state: ReachState): Set<IrExpression> {
    if (state.awaited) return state.awaited;
    const found = new Set<IrExpression>();
    for (const fn of state.program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind === "await")
                found.add(unview(expression.value));
        });
    return (state.awaited = found);
}

const PROMISE_CONTINUATION_METHODS = new Set(["then", "catch", "finally"]);
const PROMISE_CONTINUATION_INTRINSICS = new Set([
    "Promise.prototype.then",
    "Promise.prototype.catch",
    "Promise.prototype.finally",
]);

/**
 * Calls whose returned promise is consumed via `await` or `.then`/`.catch`/`.finally`,
 * so an application realm can run the load off the realm thread on `NativeWorkers`.
 */
export function promisedCalls(state: ReachState): Set<IrExpression> {
    if (state.promised) return state.promised;
    const found = new Set<IrExpression>(awaitedCalls(state));
    for (const fn of state.program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "call") return;
            const { callee } = expression;
            if (
                callee.kind === "method" &&
                PROMISE_CONTINUATION_METHODS.has(callee.name)
            ) {
                found.add(unview(callee.receiver));
            } else if (
                callee.kind === "intrinsic" &&
                callee.receiver !== undefined &&
                PROMISE_CONTINUATION_INTRINSICS.has(callee.name)
            ) {
                found.add(unview(callee.receiver));
            }
        });
    return (state.promised = found);
}

/**
 * What generation knows of a value, else a closed builder's text over
 * the arguments it knows (`closedCallValue`: a URL helper's), a URL
 * the module's own names as the package does (`packagedModuleUrl`).
 */
export function generationUrl(
    state: ReachState,
    value: IrExpression,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const generated = generationValue(value);
    const built =
        generated === UNKNOWN_AT_GENERATION
            ? closedCallValue(value, state.checker)
            : generated;
    return typeof built === "string" ? packagedModuleUrl(built) : generated;
}

export function knownString(
    state: ReachState,
    call: IrExpression,
    index: number,
    name: string,
) {
    const value = argument(call, index);
    const known = value && generationUrl(state, value);
    if (!value || typeof known !== "string")
        return refuse(
            value?.node ?? call.node,
            `${name} takes a URL generation knows here.`,
        );
    return { value, url: known };
}

/**
 * A lowered library's URL sources (`LIBRARY_URL_SOURCES`): the strings
 * a run may pass, each packaged file it selects registered with the
 * realm before the call, so the library's requests read the package; an
 * absolute HTTP(S) URL no package holds is fetched over HTTP.
 */
export function libraryUrlSources(
    state: ReachState,
    name: string,
    call: IrExpression,
    reached: EngineOperation,
): void {
    for (const [index, source] of loweredLibraryUrlSources(name) ?? []) {
        const url = argument(call, index);
        if (!url) continue;
        const known = generationValue(url);
        const urls = holdsOnly(url.type, ["string"])
            ? typeof known === "string"
                ? [known]
                : (selectedUrls(state, url) ??
                  patternUrls(state, url) ??
                  directoryUrls(state, url, url.node))
            : undefined;
        if (!urls) return refuse(url.node, source.refusal);
        // A URL a module built against its own (a closed builder's
        // `new URL(path, import.meta.url)`) as the package names it; its
        // response keyed by the URL the run requests.
        const candidates = urls
            .map((requested) => ({
                requested,
                named: packagedModuleUrl(requested),
            }))
            .filter(({ named }) => source.accepts(named))
            .map(({ requested, named }) => ({
                logicalSource: requested,
                output: packagedFetchCandidate(state, named).output,
            }))
            .filter((candidate) => candidate.output !== "");
        if (candidates.length === 0) {
            if (
                urls.every((each) =>
                    /^https?:\/\//i.test(packagedModuleUrl(each)),
                )
            )
                continue;
            return refuse(url.node, source.refusal);
        }
        reachFeature(state, "platform:packaged-fetch", call.node);
        const context = { cppString: stringLiteral, options: state.options };
        const entries = packagedResponseEntries(context, candidates);
        const registration = `[] { static const std::array<bbl::pal::PackagedFetchEntry, ${entries.length}> table{{${entries.join(", ")}}}; static thread_local const bool registered = ${packagedResponsesRegistrationCpp(context, "table")}; return registered; }()`;
        const spell =
            reached.spellOperands ??
            refuse(call.node, `${name} is spelled over its operands.`);
        state.preparedCalls.set(
            call,
            preparedCall(
                preparedKey(name, "packaged-fetch", entries),
                (engine, operands) =>
                    `(static_cast<void>(${registration}), ${spell(engine, operands)})`,
                { features: ["platform:packaged-fetch"] },
            ),
        );
    }
}

/**
 * The files bytes may be, where they are an awaited `arrayBuffer()` of a
 * local's awaited packaged fetch (`await (await fetch(url)).arrayBuffer()`);
 * undefined where generation cannot trace them.
 */
export function fetchedBytesFiles(
    state: ReachState,
    bytes: IrExpression | undefined,
): readonly string[] | undefined {
    // Through the local a hoisted await holds them in (`hoistNestedAwaits`).
    const awaited = bytes && heldValue(bytes);
    const read = awaited?.kind === "await" ? unview(awaited.value) : undefined;
    if (
        read?.kind !== "call" ||
        read.callee.kind !== "intrinsic" ||
        read.callee.name !== "Body.prototype.arrayBuffer" ||
        !read.callee.receiver
    )
        return undefined;
    const response = unview(read.callee.receiver);
    const initializer =
        response.kind === "local" && !response.local.reassigned
            ? localInitializer(response.local)
            : undefined;
    const fetched = initializer && unview(initializer);
    const call = fetched?.kind === "await" ? unview(fetched.value) : undefined;
    return call && state.fetchedFiles.get(call);
}

/**
 * Post-walk DOM and UI lowering passes: created `<style>` elements, known
 * style attributes, `innerHTML` markup lowering, gamepad member checks,
 * `instanceof` DOM checks, and host-page markup binding.
 */
/** The document's URL with the query generation starts it at. */
function generationHref(options: ReachState["options"]): string {
    return deploymentLocation(
        { ...options, runtimeLocationSearch: false },
        "href",
    )!;
}

/**
 * Whether a realm program whose query generation folded navigates to
 * another query (`keepsQuery`): it is lowered again, reading its location at
 * run time, before the full reach.
 */
export function navigatesToAnotherQuery(state: ReachState): boolean {
    if (!state.facts.realm || state.options.runtimeLocationSearch === true)
        return false;
    const { checker } = state;
    const hostTags = hostUiTags(state.options.hostPage?.hostUi);
    const href = generationHref(state.options);
    return state.program.functions.some((fn) => {
        let found = false;
        walkFunction(fn, (expression) => {
            found ||=
                windowNavigation(expression, checker, (object) =>
                    hostTags.get(pageElementId(object) ?? ""),
                ) !== undefined && !keepsQuery(expression, href);
        });
        return found;
    });
}

export function reachUiPostPasses(state: ReachState): {
    readonly lines: string[];
    readonly surface: boolean;
    readonly dynamicImageStores: ReadonlySet<IrFunction>;
} {
    const dynamicImageStores = new Set<IrFunction>();
    // A created <style> element's text is its sheet, lowered at generation
    // (`UiStyleLowering`): the element held
    // in a local from its creation, or in a field every store of which
    // creates one (`buildFieldElementTags`), which its text's stores name.
    const fieldTags = buildFieldElementTags(state.program);
    const heldCreations = new Set<IrExpression>();
    const elementTag = (object: IrExpression): string | undefined => {
        const read = unview(object);
        return (
            createdElementTag(read) ??
            (read.kind === "property" ? fieldTags.get(read.name) : undefined) ??
            elementTypeTag(state.checker.getNonNullableType(object.type))
        );
    };
    for (const fn of state.program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "property" &&
                    fieldTags.has(expression.target.name)
                )
                    heldCreations.add(unview(expression.value));
                if (
                    expression.kind === "assign" &&
                    expression.target.kind === "local" &&
                    elementTypeTag(
                        state.checker.getNonNullableType(
                            expression.target.local.type,
                        ),
                    ) === "style"
                )
                    heldCreations.add(unview(expression.value));
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer &&
                    !statement.local.reassigned
                )
                    heldCreations.add(unview(statement.initializer));
            },
        );
    for (const fn of state.program.functions)
        walkFunction(fn, (expression) =>
            refusalUnit(
                undefined,
                () => {
                    if (
                        creationTag(expression) === "style" &&
                        !heldCreations.has(expression)
                    )
                        refuse(
                            expression.node,
                            "A created <style> element held other than in a local from its creation is not reached yet.",
                        );
                    // A known style attribute (`lowerUiAttributeLiteral`).
                    if (
                        expression.kind === "call" &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.name ===
                            "Element.prototype.setAttribute"
                    ) {
                        const [name, value] = expression.arguments;
                        const attribute =
                            name && !name.spread
                                ? generationValue(name.value)
                                : undefined;
                        const known =
                            value && !value.spread
                                ? generationValue(value.value)
                                : undefined;
                        if (
                            typeof attribute === "string" &&
                            attribute.toLowerCase() === "style" &&
                            typeof known === "string"
                        )
                            state.storeSpellings.set(expression, {
                                kind: STORE_SPELLING_KIND.styleAttribute,
                                declarations:
                                    state.uiStyles.lowerUiAttributeLiteral(
                                        "style",
                                        known,
                                        value!.value.node,
                                    ),
                            });
                        return;
                    }
                    if (
                        expression.kind === "call" &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.name === "Object.assign"
                    ) {
                        const [target, source] = expression.arguments;
                        if (
                            target &&
                            !target.spread &&
                            source &&
                            !source.spread &&
                            domViewOf(target.value) === "style"
                        ) {
                            const fields = objectFields(source.value);
                            if (fields) {
                                let auditedAny = false;
                                for (const [propName, fieldExpr] of fields) {
                                    const native =
                                        nativeUiStyleProperty(propName);
                                    const known = generationValue(fieldExpr);
                                    if (
                                        auditsUiStyleValue(native) &&
                                        typeof known === "string" &&
                                        known !== ""
                                    ) {
                                        state.uiStyles.auditUiStyleDeclarations(
                                            `${native}:${known}`,
                                            fieldExpr.node,
                                        );
                                        auditedAny = true;
                                    }
                                }
                                if (auditedAny)
                                    state.storeSpellings.set(expression, {
                                        kind: STORE_SPELLING_KIND.auditedStyle,
                                    });
                            }
                        }
                        return;
                    }
                    if (
                        expression.kind === "call" &&
                        expression.callee.kind === "intrinsic" &&
                        expression.callee.name ===
                            "CSSStyleDeclaration.prototype.setProperty"
                    ) {
                        const [nameArg, valueArg] = expression.arguments;
                        if (
                            nameArg &&
                            !nameArg.spread &&
                            valueArg &&
                            !valueArg.spread
                        ) {
                            const knownName = generationValue(nameArg.value);
                            const knownValue = generationValue(valueArg.value);
                            if (
                                typeof knownName === "string" &&
                                typeof knownValue === "string" &&
                                knownValue !== ""
                            ) {
                                const native = nativeUiStyleProperty(knownName);
                                if (auditsUiStyleValue(native)) {
                                    state.uiStyles.auditUiStyleDeclarations(
                                        `${native}:${knownValue}`,
                                        valueArg.value.node,
                                    );
                                    state.storeSpellings.set(expression, {
                                        kind: STORE_SPELLING_KIND.auditedStyle,
                                    });
                                }
                            }
                        }
                        return;
                    }
                    if (
                        expression.kind !== "assign" ||
                        expression.target.kind !== "property"
                    )
                        return;
                    // A style's `cssText`, the element's style attribute: each string
                    // generation knows it may store, lowered as a known one is.
                    if (
                        domViewOf(expression.target.object) === "style" &&
                        expression.target.name === "cssText" &&
                        expression.operator === undefined
                    ) {
                        const sources = stringsOf(state, expression.value);
                        if (sources)
                            state.storeSpellings.set(expression, {
                                kind: STORE_SPELLING_KIND.loweredAlternatives,
                                alternatives: sources.map((source) => ({
                                    source,
                                    lowered:
                                        state.uiStyles.lowerUiAttributeLiteral(
                                            "style",
                                            source,
                                            expression.value.node,
                                        ),
                                })),
                            });
                        // A template of run-time operands: its known text lowered
                        // with a hole for each (`lowerUiStyleTemplate`).
                        const flat =
                            sources === undefined
                                ? flatString(
                                      expression.value,
                                      UiStyleLowering.uiStyleHole,
                                  )
                                : undefined;
                        if (flat)
                            state.storeSpellings.set(expression, {
                                kind: STORE_SPELLING_KIND.loweredFlat,
                                style: true,
                                chunks: state.uiStyles.lowerUiStyleTemplate(
                                    flat.source,
                                    new Set(
                                        flat.substitutions.flatMap(
                                            (each, index) =>
                                                holdsOnly(each.type, ["number"])
                                                    ? [index]
                                                    : [],
                                        ),
                                    ),
                                    expression.value.node,
                                ),
                                substitutions: flat.substitutions,
                            });
                        return;
                    }
                    // A known value of a style property generation audits
                    // (`auditsUiStyleValue`).
                    if (domViewOf(expression.target.object) === "style") {
                        const native = nativeUiStyleProperty(
                            expression.target.name,
                        );
                        const known =
                            expression.operator === undefined
                                ? generationValue(expression.value)
                                : undefined;
                        if (
                            auditsUiStyleValue(native) &&
                            typeof known === "string" &&
                            known !== ""
                        ) {
                            state.uiStyles.auditUiStyleDeclarations(
                                `${native}:${known}`,
                                expression.value.node,
                            );
                            state.storeSpellings.set(expression, {
                                kind: STORE_SPELLING_KIND.auditedStyle,
                            });
                        }
                        return;
                    }
                    // Known img sources are packaged. A dynamic source can
                    // also name a Blob created in this realm.
                    if (
                        expression.target.name === "src" &&
                        expression.operator === undefined &&
                        elementTypeTag(expression.target.object.type) === "img"
                    ) {
                        const sources = imageSources(state, expression.value);
                        if (!sources) {
                            dynamicImageStores.add(fn);
                            return;
                        }
                        for (const source of sources)
                            state.assetRegistry.registerImageSource(source);
                        const known = generationValue(expression.value);
                        state.storeSpellings.set(expression, {
                            kind: STORE_SPELLING_KIND.imageSource,
                            ...(typeof known === "string"
                                ? {
                                      literal:
                                          state.uiStyles.lowerUiAttributeLiteral(
                                              "src",
                                              known,
                                              expression.value.node,
                                          ),
                                  }
                                : {}),
                        });
                        return;
                    }
                    if (
                        (expression.target.name !== "textContent" &&
                            expression.target.name !== "innerText") ||
                        elementTag(expression.target.object) !== "style"
                    )
                        return;
                    const sheet =
                        expression.operator === undefined
                            ? closedGenerationValue(
                                  expression.value,
                                  state.checker,
                              )
                            : undefined;
                    if (typeof sheet === "string") {
                        const lowered = state.uiStyles.lowerUiStyleSheet(
                            sheet,
                            expression.node,
                        );
                        state.storeSpellings.set(expression, {
                            kind: STORE_SPELLING_KIND.styleSheet,
                            statements: (engine, element) =>
                                state.uiStyles.uiStyleSheetCpp(
                                    engine,
                                    element,
                                    lowered,
                                ),
                        });
                        return;
                    }
                    const sheets =
                        expression.operator === undefined
                            ? (urlStringsOf(state, expression.value) ??
                              (() => {
                                  if (!state.facts.realm) return undefined;
                                  const read = unview(expression.value);
                                  if (
                                      read.kind !== "local" ||
                                      read.local.reassigned
                                  )
                                      return undefined;
                                  const passed = passedArguments(read.local);
                                  if (!passed || passed.length === 0)
                                      return undefined;
                                  const found = new Set<string>();
                                  for (const arg of passed) {
                                      const direct = closedGenerationValue(
                                          arg,
                                          state.checker,
                                      );
                                      if (typeof direct === "string") {
                                          found.add(direct);
                                          continue;
                                      }
                                      for (const alt of urlStringsOf(
                                          state,
                                          arg,
                                      ) ?? [])
                                          found.add(alt);
                                  }
                                  return found.size > 0
                                      ? [...found]
                                      : undefined;
                              })())
                            : undefined;
                    if (!sheets || sheets.length === 0)
                        refuse(
                            expression.value.node,
                            "A <style> element's text is a sheet generation knows here, stored whole.",
                        );
                    const loweredSheets = sheets.flatMap((source) => {
                        const lowered = refusalUnit(
                            expression.value.node,
                            () =>
                                state.uiStyles.lowerUiStyleSheet(
                                    source,
                                    expression.node,
                                ),
                            () => undefined,
                        );
                        return lowered ? [{ source, lowered }] : [];
                    });
                    state.storeSpellings.set(expression, {
                        kind: STORE_SPELLING_KIND.styleSheet,
                        dynamic: true,
                        statements: (engine, element) =>
                            loweredSheets.map(
                                ({ source, lowered }, index) =>
                                    `${index === 0 ? "if" : "else if"} (bbl_css == ${stringLiteral(source)}) { ${state.uiStyles.uiStyleSheetCpp(engine, element, lowered).join(" ")} }`,
                            ),
                    });
                },
                () => undefined,
            ),
        );
    // A gamepad's snapshot (`gamepad_value`) holds the members the
    // platform answers: a read of another refuses.
    for (const fn of state.program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "property") return;
            const owner = libraryName(
                state.checker.getNonNullableType(expression.object.type),
            );
            const members = owner ? GAMEPAD_MEMBERS.get(owner) : undefined;
            if (members && !members.includes(expression.name))
                refusalUnit(
                    expression.node,
                    () =>
                        refuse(
                            expression.node,
                            `A ${owner}'s ${expression.name} is not read yet: its snapshot holds ${members.join(", ")}.`,
                        ),
                    () => undefined,
                );
        });
    // A node or element interface's `instanceof` tests a native DOM target
    // (`domInstanceOfCpp`).
    for (const fn of state.program.functions)
        walkFunction(fn, (expression) => {
            const right =
                expression.kind === "binary" &&
                expression.operator === "instanceof"
                    ? unview(expression.right)
                    : undefined;
            if (
                right?.kind === "global" &&
                domInstanceOfCpp(right.name, "") !== undefined
            ) {
                reachFeature(state, "input:dom", expression.node);
                reachFeature(state, "ui:rml", expression.node);
            }
        });
    reachInnerMarkup(state.program, {
        elementTag,
        checker: state.checker,
        storeSpellings: state.storeSpellings,
        location: {
            realm: state.facts.realm,
            runtime: state.options.runtimeLocationSearch === true,
            href: generationHref(state.options),
            linkNavigation: (engine) =>
                linkNavigationInstallCpp(engine, state.options),
            hostTags: hostUiTags(state.options.hostPage?.hostUi),
        },
        lowering: (store, firstId) =>
            ({
                firstId,
                fail: (message) =>
                    refuse(store.node, `Native UI innerHTML ${message}`),
                registerImageSource: (source) =>
                    state.assetRegistry.registerImageSource(source),
                lowerUiAttributeLiteral: (name, value) =>
                    state.uiStyles.lowerUiAttributeLiteral(
                        name,
                        value,
                        store.node,
                    ),
                reachFeature: (feature) =>
                    reachFeature(state, feature, store.node),
            }) satisfies UiStaticMarkupContext,
    });
    /**
     * The host page's markup (`hostUiCpp`)
     * on its engine's document: a realm's is the window's, made before the
     * entry runs, under the ids it looks its primary canvas up by; the scene
     * engine's is made once the engine is created, which binds its surface
     * to the page's canvas its createEngine looks up.
     */
    const page = state.options.hostPage;
    const hostPage = (): { lines: string[]; surface: boolean } => {
        const requiresDocument = page?.hostUi && !page.hostUi.languageOnly;
        if (requiresDocument && !state.facts.realm && !state.facts.engine)
            refuse(
                state.sourceFile,
                "A host page's markup in a program without an engine or a document realm is not lowered by the IR pipeline yet.",
            );
        if (!page?.hostUi && !state.facts.primaryCanvasIds.length)
            return { lines: [], surface: false };
        const engine = state.facts.realm
            ? WINDOW_DOCUMENT_ENGINE_CPP
            : STORED_ENGINE_CPP;
        if (requiresDocument) reachFeature(state, "ui:rml", state.sourceFile);
        // A presentation host presents its primary canvas.
        if (state.facts.presentationHost)
            for (const feature of [
                "ui:rml",
                "backend:sdl",
                "renderer:canvas",
            ] as const)
                reachFeature(state, feature, state.sourceFile);
        let temporaries = 0;
        const lines = hostUiCpp({
            page,
            engine,
            primaryIds: state.facts.primaryCanvasIds,
            styles: state.uiStyles,
            cppString: stringLiteral,
            allocateTemporaryCppName: (label) => `${label}_${++temporaries}`,
            failAtFile: (message) => refuse(state.sourceFile, message),
            registerImageSource: (source) =>
                state.assetRegistry.registerImageSource(source),
            requireRetainedVideo: () =>
                refuse(
                    state.sourceFile,
                    "A host page's video element is not lowered by the IR pipeline yet.",
                ),
            // A link of this browsing context navigates: in a window
            // application, whose page then reads its location at run time.
            linkNavigationCpp: () => {
                if (!state.facts.realm)
                    refuse(
                        state.sourceFile,
                        "A navigation of the window (a host page's link) outside a window application is not reached yet.",
                    );
                if (state.options.runtimeLocationSearch !== true)
                    throw new RuntimeSearchParamsRequired(true);
                return linkNavigationInstallCpp(engine, state.options);
            },
            // A startup script's function, which the page runs at the
            // script's parser position (`IrProgram.startup`).
            startup: page?.startup?.length
                ? (fileName) => {
                      const script = state.program.startup.find(
                          (fn) =>
                              resolvePath(
                                  fn.declaration.getSourceFile().fileName,
                              ) === resolvePath(fileName),
                      );
                      if (!script)
                          refuse(
                              state.sourceFile,
                              `Missing page startup script '${fileName}'.`,
                          );
                      return [`bbl_program::${functionCppName(script)}();`];
                  }
                : undefined,
        }).map((line) => line.trimStart());
        const tags = hostUiTags(page?.hostUi);
        if (state.facts.realm || ![...tags.values()].includes("canvas"))
            return { lines, surface: false };
        const hosted = [
            ...engineCanvasIds(
                irPrimaryCanvasContext(
                    state.compilerProgram,
                    state.checker,
                    state.sourceFile,
                    page,
                ),
            ),
        ].filter((id) => tags.has(id));
        const [id, ...others] = hosted;
        if (id === undefined) return { lines, surface: false };
        if (others.length > 0)
            refuse(
                state.sourceFile,
                "An engine surface looked up among several host page elements is not lowered by the IR pipeline yet.",
            );
        if (tags.get(id) !== "canvas")
            refuse(
                state.sourceFile,
                "An engine surface requires a retained canvas element.",
            );
        reachFeature(state, "renderer:surface", state.sourceFile);
        for (const site of state.sceneRegistrations)
            for (const feature of DEFAULT_TASK_SCENE_REGISTRATION.features)
                reachFeature(state, feature, site.node);
        const canvas = "host_ui_surface";
        return {
            lines: [
                ...lines,
                `const auto ${canvas} = bbl::ui_get_element_by_id(${engine}, ${stringLiteral(id)});`,
                ...surfaceCanvasBindingCpp(engine, canvas),
            ],
            surface: true,
        };
    };
    const hostPageMarkup = refusalUnit(state.sourceFile, hostPage, () => ({
        lines: [],
        surface: false,
    }));
    // A setter on a profiled PBR material stamps every material of its
    // creation: reached where each is made, and nowhere else.
    for (const [name, stamp] of state.profiledStamps) {
        const made = state.profiledPbrMaterials.get(stamp.index) ?? new Set();
        const mismatch =
            made.has(undefined) ||
            stamp.runs.has(undefined) ||
            made.size !== stamp.runs.size ||
            [...made].some((where) => !stamp.runs.has(where));
        if (mismatch) {
            if (
                name.startsWith("setPbrEmissive\0") &&
                !made.has(undefined) &&
                !stamp.runs.has(undefined)
            ) {
                state.sceneManifest.cloneScenePbrWithoutEmissive(stamp.index);
                continue;
            }
            refusalUnit(
                stamp.node,
                () =>
                    refuse(
                        stamp.node,
                        `${name.split("\0")[0]} on one of the PBR materials a creation at run time makes is not reached yet: their record is the profile they all share.`,
                    ),
                () => undefined,
            );
        }
    }
    return { ...hostPageMarkup, dynamicImageStores };
}
