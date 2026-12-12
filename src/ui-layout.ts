/** A CSS number's magnitude, as the native parsers read it. */
export const uiCssMagnitude = String.raw`(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;

/**
 * A CSS length pattern: a magnitude in one of `units` (patterns), or a
 * unitless 0, after an optional sign among `signs` ("" admits none).
 */
export function uiCssLength(units: readonly string[], signs = ""): string {
    const sign = signs ? `[${signs}]?` : "";
    return `(?:${sign}${uiCssMagnitude}(?:${units.join("|")})|${sign}0)`;
}

/**
 * CSS math or a custom property reference, which the native math resolves
 * to a length (`uiCssMathRefusal` reviews its shape).
 */
export const uiResolvedLength = String.raw`(?:calc|min|max|clamp|var)\(.*\)`;

const number = String.raw`\+?${uiCssMagnitude}`;
const lengthUnits = [
    ...["px", "em", "rem", "vw", "vh", "[sld]?vmin", "[sld]?vmax"],
    ...["in", "cm", "mm", "pt", "pc", "%"],
];
const length = uiCssLength(lengthUnits, "+");
const signedLength = uiCssLength(lengthUnits, "+-");
const basis = `(?:auto|${length}|${uiResolvedLength})`;
const direction = "(?:row|row-reverse|column|column-reverse)";
const wrap = "(?:nowrap|wrap|wrap-reverse)";
const ratio = String.raw`${uiCssMagnitude}(?:\s*/\s*${uiCssMagnitude})?`;
const logicalSpacingValues = new Map<string, RegExp>();
for (const [family, value] of [
    ["padding", length],
    ["margin", `(?:auto|${signedLength})`],
]) {
    for (const axis of ["inline", "block"]) {
        logicalSpacingValues.set(
            `${family}-${axis}`,
            new RegExp(`^${value}(?:\\s+${value})?$`),
        );
        for (const edge of ["start", "end"])
            logicalSpacingValues.set(
                `${family}-${axis}-${edge}`,
                new RegExp(`^${value}$`),
            );
    }
}
export const uiLogicalSpacingProperties: readonly string[] = [
    ...logicalSpacingValues.keys(),
];

/** Values whose layout is represented by the pinned layout formatters. */
const layoutValues: ReadonlyMap<string, RegExp> = new Map([
    ...logicalSpacingValues,
    [
        "aspect-ratio",
        new RegExp(
            String.raw`^(?:auto|${ratio}|auto\s+${ratio}|${ratio}\s+auto)$`,
        ),
    ],
    // The display types the pinned layout formatters lay out, with the legacy
    // boxes a -webkit-line-clamp needs (RmlUi 0058).
    [
        "display",
        /^(?:none|block|inline|inline-block|flow-root|flex|inline-flex|table|inline-table|table-row|table-row-group|table-column|table-column-group|table-cell|grid|inline-grid|-webkit-box|-webkit-inline-box)$/,
    ],
    ["-webkit-box-orient", /^(?:horizontal|vertical|inline-axis|block-axis)$/],
    ["-webkit-line-clamp", /^(?:none|[1-9][0-9]*)$/],
    ["float", /^(?:none|left|right)$/],
    ["clear", /^(?:none|left|right|both)$/],
    [
        "align-content",
        /^(?:start|end|flex-start|flex-end|center|space-between|space-around|space-evenly|stretch)$/,
    ],
    [
        "align-self",
        /^(?:auto|start|end|flex-start|flex-end|center|baseline|stretch)$/,
    ],
    [
        "flex",
        new RegExp(
            `^(?:none|initial|auto|${number}(?:\\s+${number})?(?:\\s+${basis})?|${length})$`,
        ),
    ],
    ["flex-basis", new RegExp(`^${basis}$`)],
    ["flex-grow", new RegExp(`^${number}$`)],
    ["flex-shrink", new RegExp(`^${number}$`)],
    ["flex-wrap", new RegExp(`^${wrap}$`)],
    ["order", /^[+-]?[0-9]+$/],
    [
        "flex-flow",
        new RegExp(
            `^(?:${direction}(?:\\s+${wrap})?|${wrap}(?:\\s+${direction})?)$`,
        ),
    ],
    ...["row-gap", "column-gap"].map((property): [string, RegExp] => [
        property,
        new RegExp(`^(?:${length}|${uiResolvedLength})$`),
    ]),
    // A negative padding from math is clamped to zero, as CSS clamps it.
    ...["padding-top", "padding-right", "padding-bottom", "padding-left"].map(
        (property): [string, RegExp] => [
            property,
            new RegExp(`^(?:${length}|${uiResolvedLength})$`),
        ],
    ),
    ...["margin-left", "margin-right"].map((property): [string, RegExp] => [
        property,
        new RegExp(`^(?:auto|${signedLength}|${uiResolvedLength})$`),
    ]),
]);

/** Property membership is independent of value validation. */
export function isUiLayoutProperty(property: string): boolean {
    return layoutValues.has(property);
}

/** Undefined denotes properties reviewed elsewhere. */
export function supportedUiLayoutValue(
    property: string,
    value: string,
): boolean | undefined {
    const pattern = layoutValues.get(property);
    if (!pattern) return undefined;
    const text = value.trim().toLowerCase();
    return (
        pattern.test(text) &&
        [...text.matchAll(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/g)].every(
            (match) => Number.isFinite(Math.fround(Number(match[0]))),
        )
    );
}
