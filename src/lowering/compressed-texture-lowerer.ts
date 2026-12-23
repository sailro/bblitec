// Generation executes the pinned KTX parser and packages its mip descriptors.
// The native reader views those blocks; format and sampler rules come from the pin.
import ts from "typescript";
import { containsPinnedErrorMessage } from "./pinned-error.js";
import { LoweredSource, LoweringContext } from "./context.js";
import { compressedTextureFormat as layout } from "../compressed-texture-format.js";
import { pinnedHeader } from "./pinned-header.js";
import { textureSamplerStateCpp } from "../pinned-address-modes.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import type { PinnedBinding } from "./pinned-numeric-lowerer.js";
import { variableKind, sameSource } from "../compiler/syntax.js";

const KTX_MODULE = "src/texture/ktx-loader.ts";
const FORMATS_MODULE = "src/texture/compressed-formats.ts";
const KTX2_MODULE = "src/texture/ktx2-loader.ts";

/**
 * The block formats both backends bind, by the pin's own WebGPU names.
 *
 * This is `CompressedBlockFormat` in `native/src/pal_gpu_images.hpp`, which
 * is where each backend translates one of these into its own enumerator.
 * The emitted table carries these rows alone so the two ends agree: a
 * container the port cannot upload is refused where the pin refuses an
 * unknown format, rather than parsing cleanly and then failing at the
 * upload with a format nobody named.
 */
export const uploadableCompressedFormats: readonly string[] = [
    "bc1-rgba-unorm",
    "bc2-rgba-unorm",
    "bc3-rgba-unorm",
    "bc7-rgba-unorm",
    "bc7-rgba-unorm-srgb",
    ...[
        "4x4",
        "5x4",
        "5x5",
        "6x5",
        "6x6",
        "8x5",
        "8x6",
        "8x8",
        "10x5",
        "10x6",
        "10x8",
        "10x10",
        "12x10",
        "12x12",
    ].flatMap((block) => [`astc-${block}-unorm`, `astc-${block}-unorm-srgb`]),
];

/** One row of the pinned GL-internal-format table. */
interface CompressedFormatRow {
    gl: number;
    gpuFormat: string;
    blockWidth: number;
    blockHeight: number;
    blockBytes: number;
}

/** One field the parser validates rather than binds: where, and against what. */
interface KtxHeaderGuard {
    offset: number;
    expected: number;
}

/**
 * The KTX1 header as the pinned parser reads it.
 *
 * One derivation serves both ends of the container: the emitted parser
 * reads these offsets, and the packager that writes a transcode writes
 * them. A layout stated twice is a layout that can disagree with itself,
 * and the disagreement would surface as the generated parser misreading
 * its own generated file.
 */
export interface KtxHeaderLayout {
    endianness: KtxHeaderGuard;
    glType: KtxHeaderGuard;
    glFormat: KtxHeaderGuard;
    glInternalFormat: number;
    width: number;
    height: number;
    pixelDepth: number;
    arrayElements: number;
    faces: number;
    mipLevels: number;
    keyValueBytes: number;
    /** The fixed header the level data follows. */
    headerSize: number;
}

export class CompressedTextureLowerer {
    public constructor(private readonly context: LoweringContext) {}

    /** Walked once: the pin does not change between compiles, and both the
     *  emitted table and the transcode packaging ask for the same rows. */
    private rows?: CompressedFormatRow[];

    /**
     * The block-compression rows of `compressed-formats.ts`'s own table.
     *
     * Read literal BC rows and expand the pin's closed ASTC block table.
     */
    private formatRows(): CompressedFormatRow[] {
        if (this.rows) return this.rows;
        const file = this.context.sourceFile(FORMATS_MODULE);
        const feature = this.context.stringValue(
            this.context.variableInitializer(file, "BC"),
            file,
        );
        if (feature !== "texture-compression-bc") {
            this.context.contractError(
                file,
                "Pinned compressed-format table no longer binds BC to " +
                    "'texture-compression-bc'.",
            );
        }
        const rows: CompressedFormatRow[] = [];
        // The KTX table's own `add`; the copy-footprint table beside it
        // declares another.
        const table = this.context.functionDeclaration(
            FORMATS_MODULE,
            "getTable",
        ).declaration;
        for (const call of this.context.findNodes(
            table,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                ts.isIdentifier(node.expression) &&
                node.expression.text === "add",
        )) {
            if (call.arguments.length !== 6) {
                this.context.contractError(
                    call,
                    "Pinned compressed-format `add` no longer takes " +
                        "(gl, gpuFormat, feature, blockW, blockH, blockBytes).",
                );
            }
            const [gl, format, featureArgument, blockW, blockH, blockBytes] =
                call.arguments;
            // ASTC rows are expanded from their enclosing loop below.
            if (
                !ts.isIdentifier(featureArgument!) ||
                featureArgument.text !== "BC" ||
                !uploadableCompressedFormats.includes(
                    this.context.stringValue(format!, file),
                )
            ) {
                continue;
            }
            rows.push({
                gl: this.context.numericValue(gl!, file),
                gpuFormat: this.context.stringValue(format!, file),
                blockWidth: this.context.numericValue(blockW!, file),
                blockHeight: this.context.numericValue(blockH!, file),
                blockBytes: this.context.numericValue(blockBytes!, file),
            });
        }
        const blocks = this.context.unwrapExpression(
            this.context.variableInitializer(file, "ASTC_BLOCKS"),
        );
        if (
            this.context.stringValue(
                this.context.variableInitializer(file, "ASTC"),
                file,
            ) !== "texture-compression-astc"
        ) {
            this.context.contractError(file, "Pinned ASTC feature changed.");
        }
        if (!ts.isArrayLiteralExpression(blocks))
            this.context.contractError(
                blocks,
                "Pinned ASTC blocks are not a closed array.",
            );
        const loop = this.context.findNodes(
            file,
            (node): node is ts.ForStatement =>
                ts.isForStatement(node) &&
                node.condition !== undefined &&
                this.context.expressionMatchesShape(
                    node.condition,
                    "i < ASTC_BLOCKS.length",
                ),
        )[0];
        if (!loop?.initializer || !loop.incrementor)
            this.context.contractError(
                file,
                "Pinned ASTC format loop changed.",
            );
        this.context.assertExpressionShape(
            loop.incrementor,
            "i++",
            "ASTC format loop increment",
        );
        const counter = ts.isVariableDeclarationList(loop.initializer)
            ? loop.initializer.declarations
            : [];
        if (
            !ts.isVariableDeclarationList(loop.initializer) ||
            variableKind(loop.initializer) !== "let" ||
            counter.length !== 1 ||
            !ts.isIdentifier(counter[0]!.name) ||
            counter[0]!.name.text !== "i" ||
            !counter[0]!.initializer ||
            !this.context.expressionMatchesShape(counter[0]!.initializer, "0")
        )
            this.context.contractError(
                loop,
                "Pinned ASTC loop no longer starts at zero.",
            );
        this.context.assertExpressionShape(
            this.context.variableInitializer(loop, "tag"),
            "`${w}x${h}`",
            "ASTC block tag",
        );
        const dimensions = this.context.findNodes(
            loop.statement,
            (node): node is ts.VariableDeclaration =>
                ts.isVariableDeclaration(node) &&
                ts.isArrayBindingPattern(node.name),
        )[0];
        if (
            !dimensions?.initializer ||
            !sameSource(dimensions.name, "[w, h]")
        ) {
            this.context.contractError(
                loop,
                "Pinned ASTC dimension binding changed.",
            );
        }
        this.context.assertExpressionShape(
            dimensions.initializer,
            "ASTC_BLOCKS[i]!",
            "ASTC dimensions",
        );
        const astcCalls = this.context.findNodes(
            loop.statement,
            (node): node is ts.CallExpression =>
                ts.isCallExpression(node) &&
                ts.isIdentifier(node.expression) &&
                node.expression.text === "add",
        );
        for (const [index, block] of blocks.elements.entries()) {
            if (
                !ts.isArrayLiteralExpression(block) ||
                block.elements.length !== 2
            ) {
                this.context.contractError(
                    block,
                    "Pinned ASTC block is not a width/height pair.",
                );
            }
            const width = this.context.numericValue(block.elements[0]!, file);
            const height = this.context.numericValue(block.elements[1]!, file);
            for (const call of astcCalls) {
                if (call.arguments.length !== 6)
                    this.context.contractError(
                        call,
                        "Pinned ASTC format row changed.",
                    );
                const [
                    gl,
                    format,
                    featureArgument,
                    blockW,
                    blockH,
                    blockBytes,
                ] = call.arguments;
                const formatExpression = this.context.unwrapExpression(format!);
                if (
                    !ts.isBinaryExpression(gl!) ||
                    gl.operatorToken.kind !== ts.SyntaxKind.PlusToken ||
                    !sameSource(gl.right, "i") ||
                    !ts.isTemplateExpression(formatExpression) ||
                    formatExpression.templateSpans.length !== 1 ||
                    !sameSource(
                        formatExpression.templateSpans[0]!.expression,
                        "tag",
                    ) ||
                    !sameSource(featureArgument, "ASTC") ||
                    !sameSource(blockW, "w") ||
                    !sameSource(blockH, "h")
                ) {
                    this.context.contractError(
                        call,
                        "Pinned ASTC format derivation changed.",
                    );
                }
                const gpuFormat = `${formatExpression.head.text}${width}x${height}${formatExpression.templateSpans[0]!.literal.text}`;
                if (!uploadableCompressedFormats.includes(gpuFormat)) continue;
                rows.push({
                    gl: this.context.numericValue(gl.left, file) + index,
                    gpuFormat,
                    blockWidth: width,
                    blockHeight: height,
                    blockBytes: this.context.numericValue(blockBytes!, file),
                });
            }
        }
        if (rows.length === 0) {
            this.context.contractError(
                file,
                "Pinned compressed-format table declares no " +
                    "block-compression rows.",
            );
        }
        this.rows = rows;
        return rows;
    }

    /**
     * `suffixToFeature`, folded from its own declaration.
     *
     * The pin writes it as a chain of `if (s.includes(<needle>)) return
     * <feature>` over the lowercased suffix, and the chain IS the contract
     * — the order decides which feature a suffix naming two of them takes
     * — so it is read as that chain rather than restated as a table. A body
     * shaped any other way refuses.
     */
    public suffixFeature(suffix: string): string | undefined {
        const { file, declaration } = this.context.functionDeclaration(
            FORMATS_MODULE,
            "suffixToFeature",
        );
        const lowered = suffix.toLowerCase();
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "s"),
            "suffix.toLowerCase()",
            "suffixToFeature lowercasing",
        );
        // One test is a disjunction — a BC container is spelled three ways
        // — so each guard is read as the set of needles any of which
        // selects it.
        const needles = (test: ts.Expression): string[] => {
            const unwrapped = this.context.unwrapExpression(test);
            if (
                ts.isBinaryExpression(unwrapped) &&
                unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken
            ) {
                return [
                    ...needles(unwrapped.left),
                    ...needles(unwrapped.right),
                ];
            }
            if (
                !ts.isCallExpression(unwrapped) ||
                !ts.isPropertyAccessExpression(unwrapped.expression) ||
                unwrapped.expression.name.text !== "includes" ||
                unwrapped.arguments.length !== 1
            ) {
                this.context.contractError(
                    unwrapped,
                    "Pinned suffixToFeature is no longer a chain of " +
                        "`includes` tests returning a feature.",
                );
            }
            return [this.context.stringValue(unwrapped.arguments[0]!, file)];
        };
        for (const statement of declaration.body!.statements) {
            if (!ts.isIfStatement(statement)) continue;
            const consequent = ts.isBlock(statement.thenStatement)
                ? statement.thenStatement.statements[0]
                : statement.thenStatement;
            if (
                !consequent ||
                !ts.isReturnStatement(consequent) ||
                !consequent.expression
            ) {
                this.context.contractError(
                    statement,
                    "Pinned suffixToFeature is no longer a chain of " +
                        "`includes` tests returning a feature.",
                );
            }
            if (
                needles(statement.expression).some((needle) =>
                    lowered.includes(needle),
                )
            ) {
                return this.context.stringValue(consequent.expression, file);
            }
        }
        return undefined;
    }

    /**
     * `rewriteUrl`, folded from its own declaration: the suffix replaces the
     * last extension of the path, and a query string rides along unchanged.
     */
    public rewriteUrl(baseUrl: string, suffix: string): string {
        const { declaration } = this.context.functionDeclaration(
            KTX_MODULE,
            "rewriteUrl",
        );
        const shapes: ReadonlyArray<[string, string]> = [
            ["qIdx", 'baseUrl.indexOf("?")'],
            ["base", "qIdx >= 0 ? baseUrl.substring(0, qIdx) : baseUrl"],
            ["query", 'qIdx >= 0 ? baseUrl.substring(qIdx) : ""'],
            ["dotIdx", 'base.lastIndexOf(".")'],
        ];
        for (const [name, shape] of shapes) {
            this.context.assertExpressionShape(
                this.context.variableInitializer(declaration, name),
                shape,
                `rewriteUrl ${name}`,
            );
        }
        const returns = this.context.findNodes(
            declaration,
            (node): node is ts.ReturnStatement => ts.isReturnStatement(node),
        );
        const expected = [
            "base + suffix + query",
            "base.substring(0, dotIdx) + suffix + query",
        ];
        if (returns.length !== expected.length) {
            this.context.contractError(
                declaration,
                "Pinned rewriteUrl no longer replaces the last extension.",
            );
        }
        returns.forEach((statement, index) =>
            this.context.assertExpressionShape(
                statement.expression!,
                expected[index]!,
                `rewriteUrl return ${index}`,
            ),
        );
        const queryStart = baseUrl.indexOf("?");
        const base =
            queryStart >= 0 ? baseUrl.substring(0, queryStart) : baseUrl;
        const query = queryStart >= 0 ? baseUrl.substring(queryStart) : "";
        const dot = base.lastIndexOf(".");
        if (dot < 0) return base + suffix + query;
        return base.substring(0, dot) + suffix + query;
    }

    /**
     * The GL internal format a WebGPU format name is stored under.
     *
     * The pinned table maps one way — a KTX1 file states GL and the loader
     * resolves WebGPU — and packaging a transcode needs the other, because
     * what the transcoder produced is a WebGPU format and what it is
     * written into is a KTX1 header. Inverting the pin's own rows is what
     * keeps the two ends agreeing; the first row wins where two GL enums
     * decode to one format (BC1's RGB and RGBA spellings), because the
     * parser resolves both to the same row anyway.
     */
    public glInternalFormat(gpuFormat: string): number {
        const row = this.formatRows().find(
            (candidate) => candidate.gpuFormat === gpuFormat,
        );
        if (!row) {
            throw new Error(
                `The pinned compressed-format table has no KTX1 enum for ` +
                    `'${gpuFormat}', so a transcode to it cannot be ` +
                    "packaged.",
            );
        }
        return row.gl;
    }

    /**
     * `ktx2-loader.ts#srgbFormat`: the sRGB twin of a linear GPU format.
     *
     * The KTX2 decode is sRGB-agnostic — `uploadKtx2Texture2D` transcodes
     * the same blocks either way and uses its `sRGB` argument only to pick
     * this twin over the row `getCompressedFormat` returned — so a
     * transcode baked once is packaged under whichever of the two GL enums
     * the slot that reached the image asked for. The mapping is read off
     * the pin's own switch rather than restated, because a format whose
     * twin upstream renames would otherwise package as its linear self and
     * render one gamma step wrong.
     */
    public srgbGpuFormat(gpuFormat: string): string {
        const twin = this.srgbFormatTwins().get(gpuFormat);
        if (!twin) {
            throw new Error(
                `The pinned sRGB format table has no twin for ` +
                    `'${gpuFormat}', so an sRGB slot cannot be packaged ` +
                    "from it.",
            );
        }
        return twin;
    }

    private srgbFormatTwins(): ReadonlyMap<string, string> {
        if (!this.srgbTwins) {
            const { file, declaration } = this.context.functionDeclaration(
                KTX2_MODULE,
                "srgbFormat",
            );
            const twins = new Map<string, string>();
            for (const clause of this.context.findNodes(
                declaration,
                (node): node is ts.CaseClause => ts.isCaseClause(node),
            )) {
                const statement = clause.statements[0];
                if (
                    clause.statements.length !== 1 ||
                    !statement ||
                    !ts.isReturnStatement(statement) ||
                    !statement.expression
                ) {
                    this.context.contractError(
                        clause,
                        "Pinned srgbFormat case is no longer a single return.",
                    );
                }
                twins.set(
                    this.context.stringValue(clause.expression, file),
                    this.context.stringValue(statement.expression, file),
                );
            }
            if (twins.size === 0) {
                this.context.contractError(
                    declaration,
                    "Pinned srgbFormat no longer maps any format.",
                );
            }
            this.srgbTwins = twins;
        }
        return this.srgbTwins;
    }

    private srgbTwins?: Map<string, string>;

    /**
     * The block dimensions the pinned table gives a GPU format.
     *
     * `ktx-loader.ts` and `ktx2-loader.ts` both pad a level's copy extent
     * up to whole blocks before `writeTexture` — a 2x2 tail mip occupies
     * one 4x4 block — so packaging a capture of one of those uploads has to
     * know the block to check the chain it captured.
     */
    public blockSize(gpuFormat: string): { width: number; height: number } {
        const row = this.formatRows().find(
            (candidate) => candidate.gpuFormat === gpuFormat,
        );
        if (!row) {
            throw new Error(
                `The pinned compressed-format table has no block size for ` +
                    `'${gpuFormat}'.`,
            );
        }
        return { width: row.blockWidth, height: row.blockHeight };
    }

    /** The pinned KTX1 magic, as its own `U8([...])` literal states it. */
    public magicBytes(): number[] {
        const file = this.context.sourceFile(KTX_MODULE);
        const expression = this.context.unwrapExpression(
            this.context.variableInitializer(file, "KTX_MAGIC"),
        );
        if (
            !ts.isNewExpression(expression) ||
            !ts.isIdentifier(expression.expression) ||
            expression.expression.text !== "U8" ||
            expression.arguments?.length !== 1 ||
            !ts.isArrayLiteralExpression(expression.arguments[0]!)
        ) {
            this.context.contractError(
                expression,
                "Pinned KTX_MAGIC is no longer a U8 array literal.",
            );
        }
        return expression.arguments[0].elements.map((element) =>
            this.context.numericValue(element, file),
        );
    }

    /**
     * Each header field's byte offset, taken from the pinned parser's own
     * read of that field.
     *
     * A field the parser binds to a name is located by that name; the three
     * it validates inline — the endianness marker and the two "this is a
     * compressed texture" tests, which are all spelled `!== <constant>` —
     * are located by the message their throw carries, because two of them
     * compare against the same zero.
     */
    public headerLayout(): KtxHeaderLayout {
        const { file, declaration } = this.context.functionDeclaration(
            KTX_MODULE,
            "parseKtx1",
        );
        const offsetOf = (expression: ts.Expression): number => {
            const call = this.context.unwrapExpression(expression);
            if (
                !ts.isCallExpression(call) ||
                !ts.isPropertyAccessExpression(call.expression) ||
                call.expression.name.text !== "getUint32" ||
                call.arguments.length !== 2
            ) {
                this.context.contractError(
                    expression,
                    "Pinned KTX1 header field is no longer a getUint32 read.",
                );
            }
            return this.context.numericValue(call.arguments[0]!, file);
        };
        const named = (name: string): number =>
            offsetOf(this.context.variableInitializer(declaration, name));
        // The one field the parser folds as it reads it: a container
        // declaring no mip level still has its base level.
        const mipLevels = (): number => {
            const initializer = this.context.unwrapExpression(
                this.context.variableInitializer(
                    declaration,
                    "numberOfMipmapLevels",
                ),
            );
            if (
                !ts.isCallExpression(initializer) ||
                !sameSource(initializer.expression, "Math.max") ||
                initializer.arguments.length !== 2 ||
                !sameSource(initializer.arguments[1], "1")
            ) {
                this.context.contractError(
                    initializer,
                    "Pinned KTX1 mip count is no longer Math.max(read, 1).",
                );
            }
            return offsetOf(initializer.arguments[0]!);
        };
        // A guard carries both halves of its contract: where it reads, and
        // what it demands there. Reading the comparand off the pin is what
        // keeps the emitted `!= 0x04030201u` from being this port's own
        // claim about the format.
        const validated = (message: string): KtxHeaderGuard => {
            const guard = this.context.findNodes(
                declaration,
                (node): node is ts.IfStatement =>
                    ts.isIfStatement(node) &&
                    containsPinnedErrorMessage(
                        this.context,
                        node.thenStatement,
                        message,
                    ),
            )[0];
            if (!guard || !ts.isBinaryExpression(guard.expression)) {
                this.context.contractError(
                    declaration,
                    `Pinned KTX1 parser no longer guards '${message}'.`,
                );
            }
            return {
                offset: offsetOf(guard.expression.left),
                expected: this.context.numericValue(
                    guard.expression.right,
                    file,
                ),
            };
        };
        // `let offset = 64 + bytesOfKeyValueData` — the fixed header the
        // level data follows, taken from the pin's own sum rather than
        // restated by both the parser and the packager.
        const headerSum = this.context.unwrapExpression(
            this.context.variableInitializer(declaration, "offset"),
        );
        if (
            !ts.isBinaryExpression(headerSum) ||
            headerSum.operatorToken.kind !== ts.SyntaxKind.PlusToken
        ) {
            this.context.contractError(
                headerSum,
                "Pinned KTX1 level data no longer follows a fixed header " +
                    "plus the key/value block.",
            );
        }
        const headerSize = this.context.numericValue(headerSum.left, file);
        return {
            endianness: validated("unsupported endianness"),
            glType: validated("glType != 0"),
            glFormat: validated("glFormat != 0"),
            glInternalFormat: named("glInternalFormat"),
            width: named("width"),
            height: named("height"),
            pixelDepth: named("pixelDepth"),
            arrayElements: named("numberOfArrayElements"),
            faces: named("numberOfFaces"),
            mipLevels: mipLevels(),
            keyValueBytes: named("bytesOfKeyValueData"),
            headerSize,
        };
    }

    /** Record the pin's writeTexture layout while reading each packaged mip. */
    private lowerMipCopy(): string {
        const { file, declaration } = this.context.functionDeclaration(
            KTX_MODULE,
            "uploadCompressed",
        );
        const loops = this.context.findNodes(declaration, ts.isForStatement);
        const loop = loops[0];
        if (loops.length !== 1 || !loop || !ts.isBlock(loop.statement))
            this.context.contractError(
                declaration,
                "Expected one compressed mip upload loop.",
            );
        const initializer = loop.initializer;
        const index =
            initializer &&
            ts.isVariableDeclarationList(initializer) &&
            initializer.declarations.length === 1
                ? initializer.declarations[0]
                : undefined;
        if (
            !index ||
            !ts.isIdentifier(index.name) ||
            index.name.text !== "i" ||
            !index.initializer ||
            !loop.condition ||
            !loop.incrementor
        )
            this.context.contractError(
                loop,
                "Expected the complete compressed mip traversal.",
            );
        this.context.assertExpressionShape(
            index.initializer,
            "0",
            "compressed mip start",
        );
        this.context.assertExpressionShape(
            loop.condition,
            "i < parsed.mips.length",
            "compressed mip traversal",
        );
        this.context.assertExpressionShape(
            loop.incrementor,
            "i++",
            "compressed mip step",
        );
        const write = this.context.callExpression(loop, "writeTexture");
        const layout = this.context.callObjectArgument(loop, "writeTexture", 2);
        const extent = this.context.callObjectArgument(loop, "writeTexture", 3);
        if (
            write.arguments.length !== 4 ||
            layout.properties.length !== 1 ||
            extent.properties.length !== 2
        )
            this.context.contractError(
                write,
                "Compressed mip copy gained unrepresented upload options.",
            );
        this.context.assertExpressionShape(
            write.expression,
            "device.queue.writeTexture",
            "compressed mip upload",
        );
        this.context.assertExpressionShape(
            write.arguments[0]!,
            "{ texture, mipLevel: i }",
            "compressed mip destination",
        );
        this.context.assertExpressionShape(
            write.arguments[1]!,
            "mip.data",
            "compressed mip bytes",
        );
        const fields = [
            this.context.propertyInitializer(layout, "bytesPerRow"),
            this.context.propertyInitializer(extent, "width"),
            this.context.propertyInitializer(extent, "height"),
        ];
        const members: readonly (readonly [string, string])[] = [
            ["mip.width", "mip.width"],
            ["mip.height", "mip.height"],
            ["fmt.blockW", "format->block_width"],
            ["fmt.blockH", "format->block_height"],
            ["fmt.blockBytes", "format->block_bytes"],
        ];
        const bindings = new Map<string, PinnedBinding>(
            members.map(([name, cpp]) => [
                name,
                { cpp: `static_cast<double>(${cpp})`, type: "scalar" },
            ]),
        );
        return lowerPinnedBody(
            file,
            loop.statement.statements,
            {
                bindings,
                calls: new Map(),
                statement: (statement, lowerer, indent) => {
                    if (ts.isVariableStatement(statement)) {
                        const variable =
                            statement.declarationList.declarations[0];
                        if (
                            statement.declarationList.declarations.length ===
                                1 &&
                            variable &&
                            ts.isIdentifier(variable.name) &&
                            variable.name.text === "mip" &&
                            variable.initializer
                        ) {
                            this.context.assertExpressionShape(
                                variable.initializer,
                                "parsed.mips[i]",
                                "compressed mip input",
                            );
                            return [];
                        }
                    }
                    if (
                        ts.isExpressionStatement(statement) &&
                        statement.expression === write
                    )
                        return [
                            `${indent}mip.copy = {${fields.map((field) => `gpu_u32(gpu_size(${lowerer.expression(field)}))`).join(", ")}};`,
                        ];
                    return undefined;
                },
            },
            "        ",
        );
    }

    private lowerKtx2Texture(): string {
        const { declaration } = this.context.functionDeclaration(
            KTX2_MODULE,
            "makeSampler",
        );
        const returns = this.context.findNodes(
            declaration,
            ts.isReturnStatement,
        );
        if (returns.length !== 1 || !returns[0]?.expression) {
            this.context.contractError(
                declaration,
                "KTX2 sampler requires one return.",
            );
        }
        // This is the same sampler the KTX1 reader below constructs. Guard
        // that equivalence against the source before sharing its native path.
        this.context.assertExpressionShape(
            returns[0].expression,
            `getOrCreateSampler(engine, {
                addressModeU: "repeat", addressModeV: "repeat",
                minFilter: "linear", magFilter: "linear",
                mipmapFilter: mipCount > 1 ? "linear" : "nearest",
                maxAnisotropy: mipCount > 1 ? 4 : 1
            })`,
            "KTX2 shared compressed sampler",
        );
        const conversions = [...this.srgbFormatTwins()]
            .filter(([linear]) => uploadableCompressedFormats.includes(linear))
            .map(([linear, srgb]) => {
                const result = uploadableCompressedFormats.includes(srgb)
                    ? `texture.data.compressed.format = ${JSON.stringify(srgb)};`
                    : `throw std::runtime_error("KTX2: unsupported native sRGB format ${srgb}");`;
                return `    if (srgb && texture.data.compressed.format == ${JSON.stringify(linear)}) { ${result} }`;
            })
            .join("\n");
        return `
// ${this.context.provenance(KTX2_MODULE, "loadKtx2Texture2D", "uploadCompressed; makeSampler; srgbFormat")}
FileTexture ktx2_texture(Engine& engine, std::vector<std::uint8_t> container, bool srgb) {
    FileTexture texture = compressed_texture(engine, std::move(container), true);
${conversions}
    return texture;
}

FileTexture load_ktx2_texture(Engine& engine, const std::string& path, bool srgb) {
    return ktx2_texture(engine, pal::read_binary_file(path), srgb);
}
`;
    }

    public lower(ktx2 = false): LoweredSource {
        const rows = this.formatRows();
        const magic = [...layout.magic].map((character) =>
            character.charCodeAt(0),
        );
        // The pinned upload's own two sampler rules, asserted where it
        // states them: the mip filter follows the chain the container
        // carried, and anisotropy follows every filter in that chain being
        // linear — the same pair `loadTexture2D` states, so one loader
        // cannot silently diverge from the other.
        const { declaration: upload } = this.context.functionDeclaration(
            KTX_MODULE,
            "uploadCompressed",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(upload, "mipF"),
            'parsed.mips.length > 1 ? "linear" : "nearest"',
            "KTX sampler mip filter",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(upload, "allLinear"),
            'minF === "linear" && magF === "linear" && mipF === "linear"',
            "KTX sampler all-linear test",
        );
        const rowLiterals = rows
            .map(
                (row) =>
                    `    {0x${row.gl.toString(16)}u, "${row.gpuFormat}", ` +
                    `${row.blockWidth}u, ${row.blockHeight}u, ` +
                    `${row.blockBytes}u},`,
            )
            .join("\n");
        return {
            modulePath: KTX_MODULE,
            symbolName: "loadKtxTexture2D",
            header: pinnedHeader(
                [
                    "<bblite/runtime.hpp>",
                    "",
                    "<array>",
                    "<cstdint>",
                    "<memory>",
                    "<span>",
                    "<string_view>",
                    "<vector>",
                ],
                `
/**
 * One row of the pinned GL-internal-format table
 * (src/texture/compressed-formats.ts), block-compression rows only.
 */
struct CompressedFormatInfo {
    std::uint32_t gl_internal_format;
    std::string_view gpu_format;
    std::uint32_t block_width;
    std::uint32_t block_height;
    std::uint32_t block_bytes;
};

inline constexpr std::array<CompressedFormatInfo, ${rows.length}>
    compressed_formats{{
${rowLiterals}
}};

/** getCompressedFormat: the row a KTX1 glInternalFormat names, or null. */
const CompressedFormatInfo* compressed_format_for_gl(
    std::uint32_t gl_internal_format);

/** Views of the mip list recorded by the pinned parser at generation. */
CompressedTexture read_compressed_texture(std::vector<std::uint8_t> container);
/** Views of the mip list over an externally owned byte slice (zero-copy). */
CompressedTexture read_compressed_texture(
    std::shared_ptr<const void> owner,
    std::span<const std::uint8_t> bytes);
`,
            ),
            source: `// ${this.context.provenance(
                KTX_MODULE,
                "parseKtx1",
                `${FORMATS_MODULE}#getCompressedFormat; ${KTX_MODULE}#uploadCompressed`,
            )}
#include <bblite/upstream/compressed_texture.hpp>

#include <bblite/pal.hpp>

#include <algorithm>
#include <stdexcept>
#include <string>

namespace bbl::upstream {
namespace {

constexpr std::array<std::uint8_t, ${magic.length}> package_magic{
${magic
    .map((byte) => `    0x${byte.toString(16).padStart(2, "0")},`)
    .join("\n")}
};

std::uint32_t read_u32(
    std::span<const std::uint8_t> bytes,
    std::size_t offset) {
    if (offset + 4 > bytes.size()) {
        throw std::runtime_error("KTX: read past end of file");
    }
    return static_cast<std::uint32_t>(bytes[offset]) |
        (static_cast<std::uint32_t>(bytes[offset + 1]) << 8) |
        (static_cast<std::uint32_t>(bytes[offset + 2]) << 16) |
        (static_cast<std::uint32_t>(bytes[offset + 3]) << 24);
}

std::string hex(std::uint32_t value) {
    static constexpr char digits[] = "0123456789abcdef";
    std::string text;
    do {
        text.insert(text.begin(), digits[value & 0xfu]);
        value >>= 4;
    } while (value != 0);
    return "0x" + text;
}

} // namespace

const CompressedFormatInfo* compressed_format_for_gl(
    std::uint32_t gl_internal_format) {
    for (const CompressedFormatInfo& row : compressed_formats) {
        if (row.gl_internal_format == gl_internal_format) return &row;
    }
    return nullptr;
}

namespace {

CompressedTexture parse_compressed_texture(
    std::shared_ptr<const void> owner,
    std::span<const std::uint8_t> bytes) {
    CompressedTexture texture;
    texture.storage = std::move(owner);
    if (bytes.size() < ${layout.headerBytes} ||
        !std::equal(package_magic.begin(), package_magic.end(), bytes.begin())) {
        throw std::runtime_error("Compressed texture: invalid packaged header");
    }
    const auto gl_format = read_u32(bytes, ${layout.glFormat});
    const auto* format = compressed_format_for_gl(gl_format);
    if (!format) throw std::runtime_error("Compressed texture: unknown format " + hex(gl_format));
    texture.format = format->gpu_format;
    texture.width = read_u32(bytes, ${layout.width});
    texture.height = read_u32(bytes, ${layout.height});
    const auto levels = read_u32(bytes, ${layout.mipCount});
    if (!levels || levels > (bytes.size() - ${layout.headerBytes}) / ${layout.mipBytes}) {
        throw std::runtime_error("Compressed texture: invalid mip table");
    }
    const std::size_t table_end = ${layout.headerBytes} + static_cast<std::size_t>(levels) * ${layout.mipBytes};
    texture.mips.reserve(levels);
    for (std::uint32_t level = 0; level < levels; ++level) {
        const std::size_t entry = ${layout.headerBytes} + static_cast<std::size_t>(level) * ${layout.mipBytes};
        const auto offset = read_u32(bytes, entry + ${layout.mipOffset});
        const auto length = read_u32(bytes, entry + ${layout.mipLength});
        if (offset < table_end || offset > bytes.size() || length > bytes.size() - offset) {
            throw std::runtime_error("Compressed texture: mip data exceeds payload");
        }
        texture.mips.push_back({read_u32(bytes, entry + ${layout.mipWidth}),
            read_u32(bytes, entry + ${layout.mipHeight}),
            bytes.subspan(offset, length), {}});
        auto& mip = texture.mips.back();
${this.lowerMipCopy()}
    }
    return texture;
}

} // namespace

CompressedTexture read_compressed_texture(
    std::shared_ptr<const void> owner,
    std::span<const std::uint8_t> bytes) {
    return parse_compressed_texture(std::move(owner), bytes);
}

CompressedTexture read_compressed_texture(std::vector<std::uint8_t> container) {
    auto storage = std::make_shared<const std::vector<std::uint8_t>>(std::move(container));
    const std::span<const std::uint8_t> bytes(*storage);
    return parse_compressed_texture(std::move(storage), bytes);
}

} // namespace bbl::upstream

namespace bbl {

// src/texture/ktx-loader.ts uploadCompressed, minus the upload itself: the
// sampler is the pin's, its mip filter following the chain the container
// carried and its anisotropy following every filter in that chain being
// linear. invert_y is the texture-OBJECT property, which this loader leaves
// unset and basis-loader.ts sets — it is what decides the Standard UV
// block's V flip, not an upload-time row swap.
FileTexture compressed_texture(
    Engine& engine,
    std::vector<std::uint8_t> container,
    bool invert_y) {
    FileTexture texture;
    texture.data.compressed =
        upstream::read_compressed_texture(std::move(container));
    const bool chain = texture.data.compressed.mips.size() > 1;
    texture.data.sampler = ${textureSamplerStateCpp({
        minFilter: "TextureFilter::linear",
        magFilter: "TextureFilter::linear",
        mipmapMode:
            "chain ? TextureMipmapMode::linear : TextureMipmapMode::nearest",
        addressModeU: "TextureAddressMode::repeat",
        addressModeV: "TextureAddressMode::repeat",
        anisotropy: "chain ? 4.0f : 1.0f",
        maxLod: "1000.0f",
    })};
    texture.data.uv_invert_y = invert_y;
    texture.width = texture.data.compressed.width;
    texture.height = texture.data.compressed.height;
    texture.identity = engine.next_file_texture_identity++;
    return texture;
}

FileTexture load_compressed_texture(
    Engine& engine,
    const std::string& path,
    bool invert_y) {
    return compressed_texture(engine, pal::read_binary_file(path), invert_y);
}

FileTexture load_compressed_texture_variants(
    Engine& engine,
    const std::vector<std::string>& paths,
    bool invert_y) {
    if (paths.empty()) throw std::runtime_error("Compressed texture variants are empty.");
    FileTexture texture = load_compressed_texture(engine, paths.front(), invert_y);
    auto alternatives = std::make_shared<std::vector<CompressedTexture>>();
    alternatives->reserve(paths.size() - 1);
    for (std::size_t index = 1; index < paths.size(); ++index) {
        auto candidate = upstream::read_compressed_texture(pal::read_binary_file(paths[index]));
        if (candidate.width != texture.width || candidate.height != texture.height ||
            (candidate.mips.size() > 1) != (texture.data.compressed.mips.size() > 1)) {
            throw std::runtime_error("Compressed texture variants require matching dimensions and sampler rules.");
        }
        alternatives->push_back(std::move(candidate));
    }
    texture.data.compressed_alternatives = std::move(alternatives);
    return texture;
}
${ktx2 ? this.lowerKtx2Texture() : ""}

} // namespace bbl
`,
        };
    }
}
