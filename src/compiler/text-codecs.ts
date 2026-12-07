import { UTF8_LABELS } from "./shared-tables.js";

const UTF8_LABEL_SET: ReadonlySet<string> = new Set(UTF8_LABELS);

/** Whether an encoding label names UTF-8, after ASCII whitespace is trimmed. */
export function isUtf8Label(label: string): boolean {
    return UTF8_LABEL_SET.has(
        label.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "").toLowerCase(),
    );
}
