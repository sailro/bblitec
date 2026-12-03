import ts from "typescript";
import { doubleLiteral } from "../cpp-literals.js";
import { accessKey, writeSites } from "./syntax.js";
import { namedMember } from "./symbols.js";
import { EmissionSet } from "./emission-transaction.js";
import { recordAt } from "./record-access.js";
import {
    nativeHostUiElements,
    type HostPage,
    type NativeHostUi,
    type NativeHostUiNode,
} from "./types.js";
import {
    uiAppendChildCpp,
    uiAppendTextCpp,
    uiCreateElementCpp,
    uiDocumentRootCpp,
    uiElementTagRefusal,
    uiPrimaryCanvasCpp,
    uiSetAttributeCpp,
} from "./ui-operations.js";
import type { UiStyleLowering } from "./ui-style-lowering.js";

/** A link's `target` names this browsing context: absent, empty, `_self`, `_parent` or `_top`. */
export function linksThisContext(
    attributes: Readonly<Record<string, string>>,
): boolean {
    const target = attributes.target?.toLowerCase();
    return (
        target === undefined ||
        ["", "_self", "_parent", "_top"].includes(target)
    );
}

/**
 * A host page element's dataset value (`element.dataset.key`) as its
 * markup declares it, where no program source may write the attribute: a
 * dataset write or delete of its key, an attribute call naming it or a
 * dynamic name, or an Object.assign into a dataset. Undefined otherwise.
 * Both pipelines read an image source's candidates through it.
 */
export function hostDatasetSource(
    context: {
        readonly checker: ts.TypeChecker;
        readonly unwrap: (expression: ts.Expression) => ts.Expression;
        readonly sourceFiles: () => readonly ts.SourceFile[];
        readonly options: { readonly hostPage?: HostPage };
    },
    id: string,
    key: string,
): string | undefined {
    const attribute = `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    const host = [
        ...nativeHostUiElements(
            context.options.hostPage?.hostUi?.elements ?? [],
        ),
    ].find((element) => element.attributes?.id === id);
    const source = host?.attributes?.[attribute];
    if (source === undefined) return undefined;
    const isDataset = (node: ts.Expression): boolean => {
        const value = context.unwrap(node);
        return (
            ts.isPropertyAccessExpression(value) &&
            value.name.text === "dataset"
        );
    };
    const writesKey = (target: ts.Expression): boolean => {
        const value = context.unwrap(target);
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
                context.checker,
                context.unwrap(node.expression),
            )?.name;
            const first = node.arguments[0]
                ? context.unwrap(node.arguments[0])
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
    return context
        .sourceFiles()
        .some((file) => !file.isDeclarationFile && writes(file))
        ? undefined
        : source;
}

/** The host page's elements that have an id: each id's lowercase tag. */
export function hostUiTags(
    hostUi: NativeHostUi | undefined,
): Map<string, string> {
    const tags = new Map<string, string>();
    for (const element of nativeHostUiElements(hostUi?.elements ?? [])) {
        const id = element.attributes?.id;
        if (id !== undefined) tags.set(id, element.tag.toLowerCase());
    }
    return tags;
}

/**
 * The engine's surface bound to a retained canvas element of its page: it
 * presents into the element's box, whose client rect layout reports.
 */
export function surfaceCanvasBindingCpp(
    engine: string,
    canvas: string,
): string[] {
    return [
        `${engine}.surface_canvas = ${canvas};`,
        `${recordAt(`${engine}.ui_elements`, canvas)}.client_rect_requested = true;`,
    ];
}

/**
 * What the host page's markup lowers with: the engine whose document holds
 * it, the primary canvas ids the program looks up, and the owners its
 * elements reach (style sheets and attributes, packaged img sources, a
 * retained video, link navigation, a startup program).
 */
export interface HostUiContext {
    readonly page: HostPage | undefined;
    readonly engine: string;
    readonly primaryIds: readonly string[];
    readonly styles: Pick<
        UiStyleLowering,
        "uiStyleSheetRuleStatements" | "lowerUiAttributeLiteral"
    >;
    cppString(text: string): string;
    allocateTemporaryCppName(label: string): string;
    failAtFile(message: string): never;
    registerImageSource(source: string): void;
    requireRetainedVideo(): void;
    /** The engine's link navigation, installed by the first link to this context. */
    linkNavigationCpp(): string;
    /** A checked page startup program's lines, by its script's file. */
    readonly startup: ((fileName: string) => string[]) | undefined;
}

/**
 * The host page's markup as retained UI statements on its engine's
 * document: its style sheets into the head, its html and body attributes,
 * then its elements in order, each attached once its children are (a
 * startup page attaches each first, as its scripts run in document order).
 */
export function hostUiCpp(context: HostUiContext): string[] {
    const { page, engine, startup } = context;
    const hostUi = page?.hostUi;
    const indent = "    ".repeat(2);
    const emitted = context.primaryIds.map(
        (id) =>
            `${indent}static_cast<void>(${uiPrimaryCanvasCpp(engine, context.cppString(id))});`,
    );
    const ids = new EmissionSet<string>(context.primaryIds);

    // The document's own sheets precede its markup, as a page's head does.
    const sheets = page?.hostUi
        ? (page.hostUi.styleSheets ?? []).map((sheet) => ({
              text: sheet.text,
              origin: { file: sheet.file ?? page.path, line: sheet.line },
          }))
        : [];
    for (const { text, origin } of sheets) {
        const handle = context.allocateTemporaryCppName("host_ui_style");
        emitted.push(
            `${indent}const auto ${handle} = ${uiCreateElementCpp(engine, '"style"')};`,
            ...context.styles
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
                `${indent}${uiSetAttributeCpp(engine, uiDocumentRootCpp(engine, part), context.cppString(name), context.cppString(context.styles.lowerUiAttributeLiteral(name, value)))};`,
            );
    }

    let linkNavigation = false;
    const appendElement = (element: NativeHostUiNode, parent?: string) => {
        if (element.tag === undefined) {
            emitted.push(
                `${indent}${uiAppendTextCpp(engine, parent ?? "{}", context.cppString(element.text))};`,
            );
            return;
        }
        const normalizedTag = element.tag.toLowerCase();
        const tagRefusal = uiElementTagRefusal(
            element.tag,
            "Native host UI element",
        );
        if (tagRefusal) context.failAtFile(tagRefusal);
        if (normalizedTag === "video") context.requireRetainedVideo();
        const handle = context.allocateTemporaryCppName("host_ui_element");
        if (element.startupScript && normalizedTag !== "script")
            context.failAtFile(
                "A checked page startup program requires a script element.",
            );
        emitted.push(
            `${indent}const auto ${handle} = ` +
                (element.startupScript
                    ? `bbl::ui_create_compiled_script(${engine});`
                    : `${uiCreateElementCpp(engine, context.cppString(normalizedTag))};`),
        );
        if (element.text !== undefined) {
            emitted.push(
                `${indent}bbl::ui_set_text(${engine}, ${handle}, ` +
                    `${context.cppString(element.text)});`,
            );
        }
        for (const [name, sourceValue] of Object.entries(
            element.attributes ?? {},
        )) {
            if (name === "id") {
                if (ids.has(sourceValue)) {
                    context.failAtFile(
                        `Native host UI element id '${sourceValue}' is duplicated.`,
                    );
                }
                ids.add(sourceValue);
            }
            const value = context.styles.lowerUiAttributeLiteral(
                name,
                sourceValue,
            );
            if (element.tag === "img" && name === "src")
                context.registerImageSource(value);
            if (
                normalizedTag === "a" &&
                name === "href" &&
                linksThisContext(element.attributes ?? {}) &&
                !linkNavigation
            ) {
                linkNavigation = true;
                emitted.push(`${indent}${context.linkNavigationCpp()};`);
            }
            emitted.push(
                `${indent}${uiSetAttributeCpp(engine, handle, context.cppString(name), context.cppString(value))};`,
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
                context.failAtFile(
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
    return emitted;
}
