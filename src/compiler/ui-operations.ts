/**
 * The retained UI's element operations (`bblite/pal_ui.hpp`) as both
 * compilers spell them: the rules a created element's tag follows and the
 * native call each DOM operation is. The entry compiler adds its static
 * projection of the document around them; the IR pipeline spells them as
 * they come.
 */

/** Tags the retained projection creates for itself, which a program may not. */
export const UI_IMPLEMENTATION_TAGS: ReadonlySet<string> = new Set([
    "bbl-grid-children",
    "bbl-grid-track",
]);

/**
 * Why a program-created element of `tag` refuses, named as `subject`
 * (`Native UI element`), or undefined: a tag is an HTML name the
 * projection does not reserve.
 */
export function uiElementTagRefusal(
    tag: string,
    subject: string,
): string | undefined {
    if (!/^[a-z][a-z0-9-]*$/i.test(tag))
        return `${subject} tag '${tag}' is not valid.`;
    if (UI_IMPLEMENTATION_TAGS.has(tag.toLowerCase()))
        return `${subject} tag '${tag}' is reserved for the retained projection.`;
    return undefined;
}

/** A new element of a (lower-case) tag; an SVG one in the SVG namespace. */
export function uiCreateElementCpp(
    engine: string,
    tag: string,
    svg = false,
): string {
    return `bbl::ui_create_${svg ? "svg_" : ""}element(${engine}, ${tag})`;
}

/** `parent.appendChild(child)`: the child. */
export function uiAppendChildCpp(
    engine: string,
    parent: string,
    child: string,
): string {
    return `bbl::ui_append_child(${engine}, ${parent}, ${child})`;
}

/** A text node of `text` appended to `parent`. */
export function uiAppendTextCpp(
    engine: string,
    parent: string,
    text: string,
): string {
    return `bbl::ui_append_text(${engine}, ${parent}, ${text})`;
}

/**
 * The attributes whose write the entry compiler lowers beyond
 * `ui_set_attribute`, by what it knows of the element: a file input's
 * (`type`, `accept`, `multiple`, directories), a link's navigation, an
 * image source, a style declaration list, `hidden`.
 */
export const UI_PROJECTED_ATTRIBUTES: ReadonlySet<string> = new Set([
    "type",
    "accept",
    "multiple",
    "webkitdirectory",
    "directory",
    "href",
    "src",
    "poster",
    "style",
    "hidden",
]);

/** `element.setAttribute(name, value)`. */
export function uiSetAttributeCpp(
    engine: string,
    element: string,
    name: string,
    value: string,
): string {
    return `bbl::ui_set_attribute(${engine}, ${element}, ${name}, ${value})`;
}

/** Why a static class-list token refuses, or undefined for a valid class name. */
export function uiClassNameRefusal(token: string): string | undefined {
    return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(token)
        ? undefined
        : `Native UI class name '${token}' is not valid.`;
}

/**
 * A class-list update. `add` and `remove` run the token list's update
 * steps, setting the token's presence to `enabled`; a `toggle` changes
 * the list only with the class's presence: a forced one to `enabled`, an
 * unforced one (no `enabled`) flipping it and yielding its presence.
 */
export function uiClassCpp(
    engine: string,
    element: string,
    token: string,
    toggle: boolean,
    enabled?: string,
): string {
    const native = toggle ? "ui_toggle_class" : "ui_set_class";
    return `bbl::${native}(${engine}, ${element}, ${token}${enabled === undefined ? "" : `, ${enabled}`})`;
}
