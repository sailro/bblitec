/**
 * The Encoding Standard's labels of UTF-8, the one encoding lowered, as the
 * native decoder admits them (`bbl::js::is_utf8_label`).
 */
const UTF8_LABELS: ReadonlySet<string> = new Set([
    "unicode-1-1-utf-8",
    "unicode11utf8",
    "unicode20utf8",
    "utf-8",
    "utf8",
    "x-unicode20utf8",
]);

/** Whether an encoding label names UTF-8, after ASCII whitespace is trimmed. */
export function isUtf8Label(label: string): boolean {
    return UTF8_LABELS.has(
        label.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "").toLowerCase(),
    );
}
