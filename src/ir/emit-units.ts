/**
 * The C++ files of a program (`emitUnits`): its native structs, classes and
 * closure environments, and the declarations each unit takes of them.
 */
import { site as irSite } from "./site.js";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import {
    commonSourceDirectory,
    packUnitParts,
    scanCode,
    type CodeScan,
    sourceUnitStem,
    type SourceUnit,
} from "../compiler/source-units.js";
import { keyIndex } from "../compiler/syntax.js";
import { indent, stringLiteral, stringViewLiteral } from "../cpp-literals.js";
import { cppWithoutPayloads } from "../compiler/cpp-identifiers.js";
import {
    IR_ERROR_CLASSES,
    optionalOf,
    IR_INTRINSIC_HEADERS,
    abortListenerCall,
    WEB_HEADER,
    closureOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    formatHeld,
    functionRefOf,
    heldEquals,
    orUndefined,
    heldStruct,
    membersOf,
    structOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrBlock,
    IrClass,
    IrFunction,
    IrNativeStruct,
    IrParameter,
    IrProgram,
} from "./model.js";
import { getterProperty, PROXIED_FIELD, isHiddenField } from "./model.js";
import { refuse, refuseEngine, refusalUnit, statementUnit } from "./refusal.js";
import { engineCallName } from "./engine.js";
import { STORED_ENGINE_HANDLE_CPP } from "./engine-dispatch.js";
import { walkFunction } from "./walk.js";
import { listedMembers } from "./constant-folding.js";
import type { EmittedProgram, ProgramEmitter } from "./emit-cpp.js";
import {
    unboxedTypes,
    held,
    dynamicInvoker,
    siteLiteral,
    addKeyCpp,
    hasKeyCpp,
    nativeFieldName,
    isElidedNeverSetField,
    ownKeyOrder,
    containerOf,
    nativeHeld,
    type Spelled,
    type CacheSite,
    siteCachesName,
} from "./emit-spelled.js";

/**
 * The shared web platform headers a program's rows and loaders reach,
 * in the functions a run reaches (not `absorbed`).
 */
function webHeaders(
    program: IrProgram,
    absorbed: ReadonlySet<IrFunction> | undefined,
): string[] {
    const headers = new Set<string>();
    const add = (name: string): void => {
        const header = IR_INTRINSIC_HEADERS.get(name);
        if (header) headers.add(header);
    };
    for (const fn of program.functions)
        if (!absorbed?.has(fn))
            walkFunction(fn, (expression) => {
                if (
                    expression.kind === "call" &&
                    expression.callee.kind === "intrinsic"
                ) {
                    const { name, receiver } = expression.callee;
                    add(name);
                    if (abortListenerCall(name, receiver))
                        headers.add(WEB_HEADER);
                    const op = engineCallName(expression);
                    if (op === "exportSceneAsGlb") {
                        headers.add("ir_web_streams.hpp");
                    } else if (op === "loadGltf") {
                        const sourceType =
                            expression.arguments[1]?.value.type.symbol?.getName();
                        if (
                            sourceType === "Blob" ||
                            sourceType === "ArrayBuffer" ||
                            sourceType === "Uint8Array" ||
                            sourceType === "ArrayBufferLike"
                        )
                            headers.add("ir_web_streams.hpp");
                    }
                } else if (expression.kind === "new-intrinsic")
                    add(expression.name);
                // A web global read as a value (`fetch`).
                else if (expression.kind === "global") add(expression.name);
                // An `instanceof` of a web class reads its table.
                else if (
                    expression.kind === "binary" &&
                    expression.operator === "instanceof" &&
                    expression.right.kind === "global"
                )
                    add(expression.right.name);
            });
    return [...headers];
}

/** How much a unit defining what boxed natives answer holds (`dynamicForms`). */
const DYNAMIC_FORMS_UNIT_BYTES = 250_000;

/** Where a unit's declarations hold the closure environments, and the native structs. */
const STRUCT_PHASES = { environment: 1, struct: 1.5 } as const;

/** A generated struct: a native object's, or the environment of a closure. */
export interface StructPiece {
    readonly name: string;
    readonly forward: string;
    readonly body: string;
    readonly gcTrace?: string;
    readonly fields: readonly StructPieceField[];
}

interface StructPieceField {
    readonly name: string;
    readonly type: string;
    /** Whether it is the shared cell of a captured variable. */
    readonly cell: boolean;
    /** Whether it is a native object, or none: a list or a map of them needs their struct to be made. */
    readonly direct: boolean;
    /** Whether it may hold a traced edge: neither a number, a boolean nor a string. */
    readonly traced: boolean;
    /**
     * Whether it is value-initialized: a native container takes no
     * initializer, which would need the structs it holds complete there.
     */
    readonly initialized: boolean;
}

/** A reference to a native struct, which a declared type is enough for. */
const DIRECT_REFERENCE = /bbl::js::Ref<native_\d+>/g;

/** The generated structs code makes, and those it reads whole from a dynamic value or a document. */
const CONSTRUCTED = /\b((?:native|env)_\d+)\{|\bmake_ref<(native_\d+)>/g;

const READ_WHOLE = /\bread_(?:native|document|elements)<([^()]*?)>\(/g;

/** The struct whose field a document fills, which makes the structs the field refers to. */
const FIELD_FILLED = /\bread_member<&(native_\d+)::/g;

/**
 * The declarations of the access sites sharing one block of their thread
 * (`bbl::ir::SiteCaches`), named `name`: the block, which thread storage
 * holds by one pointer, then each site's accessor, the sites of a kind
 * numbered from zero. No site, no declaration.
 */
function siteCacheDeclarations(
    name: string,
    sites: readonly CacheSite[],
): { readonly block: string; readonly accessors: readonly string[] } {
    const counts = { PropertyCache: 0, MethodCache: 0 };
    const accessors = sites.map(
        (site) =>
            `inline bbl::ir::${site.kind}& ${site.name}() { return ${name}::${site.kind === "PropertyCache" ? "property" : "method"}(${counts[site.kind]++}); }`,
    );
    return {
        block:
            sites.length > 0
                ? `struct ${name}_sites;\nusing ${name} = bbl::ir::SiteCaches<${name}_sites, ${counts.PropertyCache}, ${counts.MethodCache}>;`
                : "",
        accessors,
    };
}

function headerIncludes(headers: readonly string[]): string[] {
    return [...new Set(headers)]
        .sort()
        .map((header) => `#include <bblite/${header}>`);
}

export function emitUnits(
    this: ProgramEmitter,
    entrySource?: string,
): Omit<EmittedProgram, "undecided"> {
    const entry = this.program.entry;
    if (entry.parameters.length > 0)
        refuse(entry.declaration, "The entry takes no parameters.");
    const spelled = this.program.functions.filter(
        (fn) =>
            fn !== entry &&
            !this.constructors.has(fn) &&
            !this.engineProgram?.absorbed.has(fn),
    );
    const classes = this.classOrder();
    const dynamicClasses = classes.filter(
        (cls) => this.nativeClass(cls) === undefined,
    );
    const listed = new Set([
        ...dynamicClasses.flatMap((cls) => [...cls.methods.values()]),
        ...classes.flatMap(listedMembers),
    ]);
    const functions = spelled.filter(
        (fn) => this.storage.reachable(fn) || listed.has(fn),
    );
    for (const fn of [entry, ...functions, ...this.constructors])
        this.lines(fn, () => {
            // A synchronous engine frame runs no event loop
            // (`standaloneMainCpp`); a realm application's does.
            if (
                fn.async &&
                this.engineProgram &&
                !this.engineProgram.facts.realm
            )
                refuseEngine(
                    fn.declaration,
                    "An async function in an engine program is not spelled yet.",
                );
            return [];
        });
    interface UnitPiece {
        readonly source: string;
        readonly headers: readonly string[];
        readonly lines: readonly string[];
        readonly cacheStart: number;
        readonly cacheEnd: number;
    }
    const captureUnit = (source: string, spell: () => string[]): UnitPiece => {
        const cacheStart = this.caches.length;
        const headerStart = this.bodyHeaders.length;
        const lines = spell();
        const cacheEnd = this.caches.length;
        const headers = this.bodyHeaders.slice(headerStart);
        return { source, lines, headers, cacheStart, cacheEnd };
    };
    const fnUnits = functions.map((fn) =>
        captureUnit(fn.declaration.getSourceFile().fileName, () =>
            this.lines(fn, () => this.functionDefinition(fn)),
        ),
    );
    const clsUnits = classes.map((cls) =>
        captureUnit(cls.declaration.getSourceFile().fileName, () =>
            this.lines(cls, () => this.constructorDefinition(cls)),
        ),
    );
    const thunkUnits = dynamicClasses.map((cls) =>
        captureUnit(cls.declaration.getSourceFile().fileName, () =>
            this.lines(cls, () => this.constructionThunk(cls)),
        ),
    );
    // The leaves every unit defines with the shared declarations
    // (`inlineLeaf`), each with its definition; one whose spelling took
    // a cache or a header stays in its unit.
    const leafDefinitions = new Map<IrFunction, readonly string[]>();
    for (const [index, fn] of functions.entries()) {
        const unit = fnUnits[index]!;
        if (
            unit.lines.length > 0 &&
            unit.cacheStart === unit.cacheEnd &&
            unit.headers.length === 0 &&
            this.inlineLeaf(fn)
        )
            leafDefinitions.set(fn, unit.lines);
    }
    const allUnits = [
        ...fnUnits.filter(
            (_, index) => !leafDefinitions.has(functions[index]!),
        ),
        ...clsUnits,
        ...thunkUnits,
    ];
    const totalDefBytes = allUnits.reduce(
        (sum, u) => sum + u.lines.reduce((s, l) => s + l.length + 1, 0),
        0,
    );
    const frame = this.engineProgram?.frame;
    const realm = frame?.namespace;
    const entryFile = entry.declaration.getSourceFile().fileName;
    const manifestSource = entrySource ?? entryFile;
    const entryKey = resolve(entryFile);

    // Group emitted definitions by their owning TypeScript/JS source file.
    const moduleGroups = new Map<
        string,
        { readonly source: string; readonly pieces: UnitPiece[] }
    >();
    for (const unit of allUnits) {
        if (unit.lines.length === 0) continue;
        const key = resolve(unit.source);
        let group = moduleGroups.get(key);
        if (!group) {
            group = { source: unit.source, pieces: [] };
            moduleGroups.set(key, group);
        }
        group.pieces.push(unit);
    }

    const emptyTemplates = (): ReadonlySet<string> => new Set();
    const zeroTemplateWeight = (): number => 0;
    const scans = new Map<UnitPiece, CodeScan>();
    const scanOf = (piece: UnitPiece): CodeScan => {
        let scan = scans.get(piece);
        if (!scan) {
            scan = scanCode(piece.lines.join("\n"));
            scans.set(piece, scan);
        }
        return scan;
    };
    const moduleParts = [...moduleGroups].map(([key, { source, pieces }]) => ({
        key,
        source,
        parts: packUnitParts(
            pieces.map((piece) => ({ piece, scan: scanOf(piece) })),
            emptyTemplates,
            zeroTemplateWeight,
            false,
        ).map((part) => part.map(({ piece }) => piece)),
    }));

    const canSplit =
        moduleParts.length > 1 ||
        (moduleParts.length === 1 &&
            (moduleParts[0]!.key !== entryKey ||
                moduleParts[0]!.parts.length > 1));

    const sharedIncludes = [
        ...(frame
            ? [frame.head]
            : ["// Generated by bblitec's IR pipeline (src/ir/emit-cpp.ts)."]),
        "#include <bblite/ir_runtime.hpp>",
        // The web platform objects the program reaches (`WEB_HEADERS`).
        ...headerIncludes(
            webHeaders(this.program, this.engineProgram?.absorbed),
        ),
    ];
    const forwardDeclEntries: {
        readonly names: readonly string[];
        readonly text: string;
    }[] = [];
    // A leaf's definition follows every function's declaration, so one
    // leaf calls another whatever their order.
    const leafDefinitionEntries: typeof forwardDeclEntries = [];
    const tagLine = (fn: IrFunction): string =>
        `inline char ${this.functionNames.get(fn)!}_tag = 0;`;
    // The functions no call reaches, which a stored value's call or a
    // dispatch may still name: each inline, for the code that does, its
    // closure's tag apart.
    const defined = new Set(functions);
    const uncalledEntries: typeof forwardDeclEntries = [];
    for (const fn of spelled) {
        if (defined.has(fn)) continue;
        const name = this.functionNames.get(fn)!;
        if (this.isTaggedClosure(fn))
            forwardDeclEntries.push({
                names: [`${name}_tag`],
                text: tagLine(fn),
            });
        const stack = this.stackStructs.functions.has(fn);
        const lines = this.lines(fn, () => {
            const heads = new Set([
                `${this.functionHead(fn)} {`,
                ...(stack ? [`${this.stackResultHead(fn)} {`] : []),
                ...(this.boundDefaults(fn)
                    ? [`${this.defaultsHead(fn)} {`]
                    : []),
            ]);
            return this.functionDefinition(fn).map((line) =>
                heads.has(line) ? `inline ${line}` : line,
            );
        });
        if (lines.length > 0)
            uncalledEntries.push({
                names: [name, ...(stack ? [this.stackResultName(fn)] : [])],
                text: lines.join("\n").trimEnd(),
            });
    }
    for (const fn of functions) {
        const settled = this.storage.settled(fn);
        const tagged = this.isTaggedClosure(fn);
        const fnName = this.functionNames.get(fn)!;
        const leaf = leafDefinitions.get(fn);
        // The overload binding a leaf's defaults (`defaultsOverload`).
        const overload = this.lines(fn, () =>
            !settled && this.boundDefaults(fn) ? [this.defaultsHead(fn)] : [],
        )[0];
        const stack = this.stackStructs.functions.has(fn);
        const lines = this.lines(fn, () => [
            `${leaf ? "inline " : ""}${settled ? this.coroutineHead(fn) : this.functionHead(fn)};`,
            ...(overload ? [`${leaf ? "inline " : ""}${overload};`] : []),
            ...(tagged ? [tagLine(fn)] : []),
            ...(stack ? [`${this.stackResultHead(fn)};`] : []),
        ]);
        if (lines.length > 0) {
            forwardDeclEntries.push({
                names: [
                    settled ? `${fnName}_async` : fnName,
                    ...(tagged ? [`${fnName}_tag`] : []),
                    ...(stack ? [this.stackResultName(fn)] : []),
                ],
                text: lines.join("\n"),
            });
            if (leaf)
                leafDefinitionEntries.push({
                    names: [fnName],
                    // Each of its definitions' heads: its first line,
                    // and its overload's.
                    text: leaf
                        .map((line, index) =>
                            index === 0 || line === `${overload} {`
                                ? `inline ${line}`
                                : line,
                        )
                        .join("\n")
                        .trimEnd(),
                });
        }
    }
    for (const cls of classes) {
        const ctorName = this.constructorNames.get(cls)!;
        const lines = this.lines(cls, () => [`${this.constructorHead(cls)};`]);
        if (lines.length > 0) {
            forwardDeclEntries.push({
                names: [ctorName],
                text: lines.join("\n"),
            });
            if (this.nativeClass(cls) === undefined) {
                forwardDeclEntries.push({
                    names: [`${ctorName}_new`],
                    text: `bbl::ir::Value ${ctorName}_new(bbl::ir::Args arguments);`,
                });
            }
        }
    }
    const globalEntries = (): {
        readonly name: string;
        readonly externDecl: string;
        readonly sharedDef: string;
        readonly standaloneDef: string;
    }[] => {
        const entries: {
            readonly name: string;
            readonly externDecl: string;
            readonly sharedDef: string;
            readonly standaloneDef: string;
        }[] = [];
        for (const local of this.globals) {
            this.lines(local, () => {
                const stored = this.storedType(
                    this.storage.representation(local),
                );
                const type = this.statics.has(local)
                    ? stored
                    : this.settled.has(local)
                      ? `bbl::js::InitializedBinding<${stored}>`
                      : `bbl::ir::Binding<${stored}>`;
                const name = this.localBaseName(local);
                const constant = this.constants.get(local);
                if (constant !== undefined) {
                    const decl = `inline constexpr ${stored} ${name} = ${constant};`;
                    entries.push({
                        name,
                        externDecl: decl,
                        sharedDef: "",
                        standaloneDef: decl,
                    });
                } else if (this.lazyGlobal(local)) {
                    const body = `${type}& ${name}() { struct Slot { ${type} value{}; }; return bbl::js::realm_scratch<Slot>().value; }`;
                    entries.push({
                        name,
                        externDecl: `${type}& ${name}();`,
                        sharedDef: body,
                        standaloneDef: `inline ${body}`,
                    });
                } else {
                    const def = this.statics.has(local)
                        ? `thread_local ${type} ${name}{};`
                        : `thread_local ${type} ${name};`;
                    entries.push({
                        name,
                        externDecl: `extern thread_local ${type} ${name};`,
                        sharedDef: def,
                        standaloneDef: def,
                    });
                }
                return [];
            });
        }
        return entries;
    };
    const classDefs = [
        // A native class has no table: its methods are called directly.
        ...dynamicClasses.flatMap((cls) =>
            this.lines(cls, () => this.classDefinition(cls)),
        ),
        ...classes.flatMap((cls) =>
            this.lines(cls, () => this.privateDefinitionsOf(cls)),
        ),
    ];

    const unitCacheLines = (
        name: string,
        sites: readonly CacheSite[],
    ): string[] => {
        const { block, accessors } = siteCacheDeclarations(name, sites);
        return block ? [block, ...accessors] : [];
    };
    const buildStandalone = (entryLines: readonly string[]): string => {
        const bodyHead = [
            ...this.recordReaders.values(),
            ...globalEntries().map((g) => g.standaloneDef),
            ...(this.engineProgram?.facts.engineLocal
                ? [
                      `thread_local bbl::StoredEngine ${STORED_ENGINE_HANDLE_CPP};`,
                  ]
                : []),
            ...unitCacheLines(siteCachesName("main.cpp"), this.caches),
            ...this.globalDefinitions.map((g) => g.decl),
            ...(this.engineProgram?.native.cpp() ?? []),
            "",
            ...forwardDeclEntries.map((entry) => entry.text),
        ];
        const bodyTail = [
            ...leafDefinitionEntries.map((entry) => entry.text),
            "",
            ...classDefs,
            // The entry's own reads name some too.
            ...this.classShapes.values(),
            ...allUnits.flatMap((u) => u.lines),
            ...entryLines,
        ];
        const named =
            uncalledEntries.length > 0
                ? scanCode([...bodyHead, ...bodyTail].join("\n")).identifiers
                : new Set<string>();
        const bodySections = [
            ...bodyHead,
            ...uncalledEntries
                .filter(({ names }) => names.some((name) => named.has(name)))
                .map((entry) => entry.text),
            ...bodyTail,
        ];
        const structs = this.nativeStructDefinitions(bodySections);
        return [
            ...sharedIncludes,
            ...headerIncludes(this.bodyHeaders),
            "",
            ...(realm ? [`namespace ${realm} {`, ""] : []),
            ...(frame?.scene ? [frame.scene] : []),
            ...(frame?.materialFunctions ? [frame.materialFunctions, ""] : []),
            "namespace bbl_program {",
            "",
            ...this.shapeDefinitions.map((s) => `inline ${s.body}`),
            ...structs.before,
            ...bodySections,
            ...structs.after,
            "} // namespace bbl_program",
            frame
                ? frame.main(
                      this.engineProgram?.facts.realm
                          ? "        bbl::ir::start_entry(&bbl_program::entry);"
                          : "        bbl_program::entry();",
                  )
                : "\nint main() { return bbl::ir::run(&bbl_program::entry); }\n",
            ...(realm ? [`}  // namespace ${realm}`] : []),
        ].join("\n");
    };

    if (!canSplit) {
        const entryUnit = captureUnit(entryFile, () =>
            this.lines(entry, () => this.entryDefinition()),
        );
        const output = buildStandalone(entryUnit.lines);
        return {
            cpp: output,
            files: new Map([["main.cpp", output]]),
            sourceUnits: [
                {
                    source: manifestSource,
                    path: "main.cpp",
                    ...(realm ? { realm } : {}),
                },
            ],
        };
    }

    // Source-module multi-TU layout:
    // - `sources/application.hpp` (or `sources/worker_application.hpp` for a worker realm):
    //   minimal shared includes (and inline material helpers), enabling content-addressed
    //   per-module caching in `native/native-header-cache.cmake`.
    // - `sources/_shared.cpp`: shapes, globals, engine native helpers, `reset_shared_caches()`.
    // - `sources/<stem>[.partN].cpp`: one unit per source module (split only when > budget),
    //   receiving only the declarations it transitively references.
    // - `main.cpp`: `entry`, `frame.scene`, and `main()`.
    const headerPath = realm
        ? "sources/worker_application.hpp"
        : "sources/application.hpp";
    const sharedPath = "sources/_shared.cpp";
    const root = commonSourceDirectory(
        entryFile,
        moduleParts.map(({ key }) => key),
    );
    const usedPaths = new Set<string>(["main.cpp", headerPath, sharedPath]);
    const uniquePath = (stem: string, partIndex: number): string => {
        const suffix = partIndex === 0 ? "" : `.part${partIndex}`;
        let candidate = `${stem}${suffix}.cpp`;
        let n = 1;
        while (usedPaths.has(candidate)) {
            candidate = `${stem}_${n}${suffix}.cpp`;
            n++;
        }
        usedPaths.add(candidate);
        return candidate;
    };

    const sharedCacheNames = new Set<string>();
    const collectCaches = (lines: readonly string[]): void => {
        for (const line of lines) {
            for (const m of cppWithoutPayloads(line).matchAll(
                /\bcache_\d+(?:_\d+)?\b/g,
            ))
                sharedCacheNames.add(m[0]);
        }
    };
    collectCaches(this.globalDefinitions.map((g) => g.decl));
    collectCaches(classDefs);
    collectCaches(this.engineProgram?.native.bodies() ?? []);

    /**
     * The caches of the unit at `path` no shared definition reaches:
     * their declarations, and the statement forgetting what they hold.
     */
    const unitLocalCaches = (
        path: string,
        units: readonly {
            readonly cacheStart: number;
            readonly cacheEnd: number;
        }[],
    ): UnitCaches => {
        const sites = units.flatMap((u) =>
            this.caches
                .slice(u.cacheStart, u.cacheEnd)
                .filter((site) => !sharedCacheNames.has(site.name)),
        );
        const name = siteCachesName(path);
        return {
            decls: unitCacheLines(name, sites),
            reset: sites.length > 0 ? `${name}::reset();` : undefined,
        };
    };

    interface UnitCaches {
        readonly decls: readonly string[];
        readonly reset: string | undefined;
    }
    /** The function forgetting a unit's caches, which the entry calls on realm teardown. */
    const resetNameFor = (
        path: string,
        localCaches: UnitCaches,
    ): string | undefined =>
        localCaches.reset ? `reset_${siteCachesName(path)}` : undefined;

    interface PlannedUnit {
        readonly source: string;
        readonly path: string;
        readonly pieces: readonly UnitPiece[];
        readonly localCaches: UnitCaches;
        readonly resetName: string | undefined;
    }
    const plannedUnits: PlannedUnit[] = [];
    for (const { source, parts } of moduleParts) {
        const stem = `sources/${sourceUnitStem(root, source)}`;
        for (const [partIndex, pieces] of parts.entries()) {
            const path = uniquePath(stem, partIndex);
            const localCaches = unitLocalCaches(path, pieces);
            plannedUnits.push({
                source,
                path,
                pieces,
                localCaches,
                resetName: resetNameFor(path, localCaches),
            });
        }
    }

    const entryCacheStart = this.caches.length;
    const entryHeaderStart = this.bodyHeaders.length;
    const hasControlExit = (block: IrBlock): boolean => {
        for (const stmt of block.statements) {
            if (
                stmt.kind === "return" ||
                stmt.kind === "break" ||
                stmt.kind === "continue"
            )
                return true;
            if (stmt.kind === "block" && hasControlExit(stmt.body)) return true;
            if (
                stmt.kind === "if" &&
                (hasControlExit(stmt.then) ||
                    (stmt.otherwise && hasControlExit(stmt.otherwise)))
            )
                return true;
            if (
                stmt.kind === "try" &&
                (hasControlExit(stmt.body) ||
                    (stmt.handler && hasControlExit(stmt.handler)) ||
                    (stmt.finalizer && hasControlExit(stmt.finalizer)))
            )
                return true;
        }
        return false;
    };
    const canOutlineEntry =
        !entry.async &&
        (!this.engineProgram?.facts.engineLocal ||
            Boolean(this.engineProgram.facts.realm)) &&
        entry.body.statements.every(
            (stmt) =>
                stmt.kind !== "declare" ||
                (this.globals.has(stmt.local) && !this.celled(stmt.local)),
        ) &&
        !hasControlExit(entry.body);

    let entryBody: string[];
    const entryStepNames: string[] = [];
    let entryOutlined = false;
    if (canOutlineEntry) {
        const entryScope = this.enteredScope(entry, "void");
        this.findStringIndexes(entry);
        const stmtPieces: UnitPiece[] = [];
        this.openBlocks.push(entry.body);
        try {
            for (const stmt of entry.body.statements) {
                stmtPieces.push(
                    captureUnit(entryFile, () =>
                        refusalUnit(
                            statementUnit(stmt),
                            () => this.statement(stmt, entryScope),
                            () => [],
                        ),
                    ),
                );
            }
        } finally {
            this.openBlocks.pop();
            if (this.engineBlock === entry.body) this.engineBlock = "closed";
        }
        entryBody = stmtPieces.flatMap((p) => p.lines);
        const entryBytes = entryBody.reduce((sum, l) => sum + l.length + 1, 0);
        if (entryBytes > 120_000) {
            entryOutlined = true;
            const chunks: UnitPiece[][] = [];
            let current: UnitPiece[] = [];
            let currentBytes = 0;
            const flushChunk = (): void => {
                if (current.length === 0) return;
                chunks.push(current);
                current = [];
                currentBytes = 0;
            };
            for (const piece of stmtPieces) {
                if (piece.lines.length === 0) continue;
                const pieceBytes = piece.lines.reduce(
                    (s, l) => s + l.length + 1,
                    0,
                );
                if (current.length > 0 && currentBytes + pieceBytes > 80_000)
                    flushChunk();
                current.push(piece);
                currentBytes += pieceBytes;
                if (currentBytes >= 40_000) flushChunk();
            }
            flushChunk();
            // Re-scan caches that entry statements may have emitted inside shared definitions.
            collectCaches(this.globalDefinitions.map((g) => g.decl));
            collectCaches(this.engineProgram?.native.bodies() ?? []);
            for (let k = 0; k < chunks.length; k++) {
                const chunk = chunks[k]!;
                const stepName = `entry_step_${k}`;
                entryStepNames.push(stepName);
                const path = uniquePath("sources/_entry", k);
                const localCaches = unitLocalCaches(path, chunk);
                const wrappedPiece: UnitPiece = {
                    source: entryFile,
                    headers: chunk.flatMap((p) => p.headers),
                    lines: [
                        `void ${stepName}() {`,
                        ...indent(chunk.flatMap((p) => p.lines)),
                        "}",
                        "",
                    ],
                    cacheStart: chunk[0]!.cacheStart,
                    cacheEnd: chunk[chunk.length - 1]!.cacheEnd,
                };
                plannedUnits.push({
                    source: entryFile,
                    path,
                    pieces: [wrappedPiece],
                    localCaches,
                    resetName: resetNameFor(path, localCaches),
                });
            }
        }
    } else {
        entryBody = this.lines(entry, () =>
            this.functionBody(
                entry,
                this.enteredScope(entry, entry.async ? "value" : "void"),
            ),
        );
    }

    const unitResetNames = plannedUnits
        .map((u) => u.resetName)
        .filter((name): name is string => name !== undefined);
    // Re-scan caches that the entry may have emitted inside shared definitions.
    collectCaches(this.globalDefinitions.map((g) => g.decl));
    const entryLocalCaches = unitLocalCaches("main.cpp", [
        {
            cacheStart: entryOutlined ? this.caches.length : entryCacheStart,
            cacheEnd: this.caches.length,
        },
    ]);
    const entryLines = this.wrapEntry(
        entryOutlined ? entryStepNames.map((name) => `${name}();`) : entryBody,
        [
            ...(entryLocalCaches.reset ? [entryLocalCaches.reset] : []),
            "reset_shared_globals();",
            "reset_shared_caches();",
            ...unitResetNames.map((name) => `${name}();`),
        ],
    );
    const sharedCachesName = "caches_shared";
    const sharedSites = this.caches.filter((site) =>
        sharedCacheNames.has(site.name),
    );
    const sharedCaches = siteCacheDeclarations(sharedCachesName, sharedSites);

    // Index every shared declaration by its declared identifier(s) and phase
    // so each translation unit receives only what it transitively reaches.
    interface DeclEntry {
        readonly phase: number;
        readonly names: readonly string[];
        readonly text: string;
        readonly always?: boolean;
        readonly struct?: StructPiece;
    }
    const declEntries: DeclEntry[] = [];
    const addDecl = (
        phase: number,
        names: readonly string[],
        text: string,
        facts: Pick<DeclEntry, "always" | "struct"> = {},
    ): void => {
        if (!text) return;
        declEntries.push({ phase, names, text, ...facts });
    };

    // Phases 0, 1, 1.5, 2: closure environments and native structs (forward decl, body, gc_trace).
    const { memberPieces, structPieces, functionPieces, envPieces } =
        this.nativePieces();
    for (const name of this.callableKinds.values())
        addDecl(0, [name], `struct ${name};`);
    for (const piece of functionPieces) {
        addDecl(2, [piece.name], piece.prototypes);
    }
    for (const [phase, pieces] of [
        [STRUCT_PHASES.environment, envPieces],
        [STRUCT_PHASES.struct, structPieces],
    ] as const)
        for (const piece of pieces) {
            addDecl(0, [piece.name], piece.forward);
            addDecl(phase, [piece.name], piece.body, { struct: piece });
        }
    // What traces a struct, and what boxed structs and functions answer,
    // is defined once, in units of its own (`dynamicForms`).
    for (const piece of memberPieces)
        addDecl(
            2,
            [piece.name, piece.name.replace("native_", "native_class_")],
            piece.prototypes,
        );
    const dynamicForms = [
        ...[...functionPieces, ...memberPieces].map((piece) => piece.body),
        ...[...envPieces, ...structPieces].flatMap(({ gcTrace }) =>
            gcTrace ? [gcTrace.replace(/^inline /, "")] : [],
        ),
    ];

    // Phase 3: shape prototypes (bodies in `sources/_shared.cpp`).
    const shapeBodies: string[] = [];
    for (const shape of this.shapeDefinitions) {
        addDecl(3, [shape.name], shape.proto);
        shapeBodies.push(shape.body);
    }

    // Phase 4: record readers.
    for (const [structId, reader] of this.recordReaders.entries()) {
        addDecl(4, [`native_${structId}_at`], reader);
    }

    // Phase 5: globals (definitions in `sources/_shared.cpp`).
    const globalBodies: string[] = [];
    for (const g of globalEntries()) {
        addDecl(5, [g.name], g.externDecl);
        if (g.sharedDef) globalBodies.push(g.sharedDef);
    }
    if (this.engineProgram?.facts.engineLocal) {
        addDecl(
            5,
            [STORED_ENGINE_HANDLE_CPP],
            `extern thread_local bbl::StoredEngine ${STORED_ENGINE_HANDLE_CPP};`,
        );
    }

    // Phase 6: shared inline caches, their block first.
    addDecl(6, [sharedCachesName], sharedCaches.block);
    for (const [index, site] of sharedSites.entries()) {
        addDecl(6, [site.name], sharedCaches.accessors[index]!);
    }

    // Phase 7: engine native helper prototypes (bodies in `sources/_shared.cpp`).
    for (const [name, def] of this.engineProgram?.native.entries() ?? []) {
        addDecl(7, [name], def.prototype);
    }

    // Phase 8: function, constructor, and dynamic-thunk forward declarations.
    for (const entry of forwardDeclEntries) {
        addDecl(8, entry.names, entry.text);
    }

    // Phase 8.5: the inline definitions, the uncalled functions' first.
    for (const entry of [...uncalledEntries, ...leafDefinitionEntries]) {
        addDecl(8.5, entry.names, entry.text);
    }

    // Phase 9: inline library-global helpers (`firstUseGlobal`).
    for (const global of this.globalDefinitions) {
        addDecl(9, [global.name], global.decl);
    }

    // Phase 10: dynamic class tables (in base-before-derived order), private names, class shapes.
    for (const cls of dynamicClasses) {
        const lines = this.lines(cls, () => this.classDefinition(cls));
        if (lines.length === 0) continue;
        const thunkNames: string[] = [];
        for (const method of cls.methods.values())
            thunkNames.push(`${this.functionNames.get(method)!}_thunk`);
        for (const accessor of cls.accessors.values()) {
            if (accessor.get)
                thunkNames.push(
                    `${this.functionNames.get(accessor.get)!}_thunk`,
                );
            if (accessor.set)
                thunkNames.push(
                    `${this.functionNames.get(accessor.set)!}_thunk`,
                );
        }
        addDecl(
            10,
            [this.classNames.get(cls)!, ...thunkNames],
            lines.join("\n"),
        );
    }
    for (const cls of classes) {
        const lines = this.lines(cls, () => this.privateDefinitionsOf(cls));
        if (lines.length === 0) continue;
        const names: string[] = [];
        for (const priv of cls.privates) {
            const spelled = this.privateNames.get(priv)!;
            names.push(spelled, `${spelled}_method`);
            if (
                priv.member.kind === "method" &&
                this.privateMethodValues.has(priv)
            ) {
                names.push(
                    `${this.functionNames.get(priv.member.function)!}_thunk`,
                );
            }
        }
        addDecl(10, names, lines.join("\n"));
    }
    for (const [cls, line] of this.classShapes) {
        addDecl(10, [`class_shape_${cls.id}`], line);
    }

    const byName = new Map<string, number[]>();
    const alwaysSelected: number[] = [];
    for (let i = 0; i < declEntries.length; i++) {
        const entryDecl = declEntries[i]!;
        if (entryDecl.always) alwaysSelected.push(i);
        for (const name of entryDecl.names) {
            const list = byName.get(name);
            if (list) list.push(i);
            else byName.set(name, [i]);
        }
    }
    /**
     * What a declaration reaches: `whole` where it names a type, and,
     * of a struct's field holding a reference, the forward declaration
     * alone (`named`: the type itself, where the unit names the field,
     * which it must to read through it).
     */
    interface DeclReach {
        readonly whole: readonly number[];
        readonly named: readonly (readonly [string, readonly number[]])[];
        /** The names code in it may read through. */
        readonly identifiers: readonly string[];
        /**
         * What a struct's lists and maps refer to, which making one
         * needs whole, and all its fields do, which reading one does.
         */
        readonly contained: readonly number[];
        readonly referenced: readonly number[];
        readonly makes: readonly string[];
        readonly reads: readonly string[];
        readonly fills: readonly string[];
    }
    type Made = Pick<DeclReach, "makes" | "reads" | "fills">;
    const madeIn = (cpp: string): Made => {
        const text = cppWithoutPayloads(cpp);
        return {
            fills: [
                ...new Set(
                    [...text.matchAll(FIELD_FILLED)].map(
                        ([, struct]) => struct!,
                    ),
                ),
            ],
            makes: [
                ...new Set(
                    [...text.matchAll(CONSTRUCTED)].map(
                        ([, literal, made]) => (literal ?? made)!,
                    ),
                ),
            ],
            reads: [
                ...new Set(
                    [...text.matchAll(READ_WHOLE)].flatMap(
                        ([, type]) => type!.match(/\bnative_\d+\b/g) ?? [],
                    ),
                ),
            ],
        };
    };
    const nothing = {
        contained: [],
        referenced: [],
        makes: [],
        reads: [],
        fills: [],
    };
    const declaring = (identifiers: readonly string[]): number[] =>
        identifiers.flatMap((ident) => byName.get(ident) ?? []);
    const declReach = declEntries.map((entryDecl): DeclReach => {
        const targetsOf = (text: string): number[] =>
            declaring([...scanCode(text).identifiers]);
        const { struct } = entryDecl;
        // A forward declaration names its type alone.
        if (entryDecl.phase === 0)
            return { whole: [], named: [], identifiers: [], ...nothing };
        if (!struct) {
            const identifiers = [...scanCode(entryDecl.text).identifiers];
            return {
                ...nothing,
                whole: [...new Set(declaring(identifiers))],
                named: [],
                identifiers,
                ...madeIn(entryDecl.text),
            };
        }
        const whole = new Set(declaring(entryDecl.names));
        const contained = new Set<number>();
        const allReferenced = new Set<number>();
        const named: [string, number[]][] = [];
        for (const { name, type, direct } of struct.fields) {
            const targets = targetsOf(type);
            const rest = type.replaceAll(DIRECT_REFERENCE, "");
            const held = new Set(rest === type ? targets : targetsOf(rest));
            const referenced: number[] = [];
            for (const target of targets)
                if (held.has(target) || declEntries[target]!.phase === 0)
                    whole.add(target);
                else referenced.push(target);
            if (referenced.length === 0) continue;
            // A captured reference is read by the closure's function,
            // whose prototype names its type; making the closure needs
            // what a captured list refers to.
            if (entryDecl.phase === STRUCT_PHASES.environment) {
                if (!direct) for (const each of referenced) whole.add(each);
                continue;
            }
            named.push([name, referenced]);
            for (const each of referenced) {
                allReferenced.add(each);
                if (!direct) contained.add(each);
            }
        }
        return {
            whole: [...whole],
            named,
            identifiers: [],
            contained: [...contained],
            referenced: [...allReferenced],
            makes: [],
            reads: [],
            fills: [],
        };
    });
    const selectDecls = (
        lines: readonly string[],
        scans: readonly CodeScan[],
    ): string[] => {
        const selected = new Set<number>(alwaysSelected);
        const queue: number[] = [...alwaysSelected];
        const select = (targets: readonly number[]): void => {
            for (const target of targets)
                if (!selected.has(target)) {
                    selected.add(target);
                    queue.push(target);
                }
        };
        // The names read through, and the references waiting for one.
        const names = new Set<string>();
        const waiting = new Map<string, (readonly number[])[]>();
        const name = (ident: string): void => {
            if (names.has(ident)) return;
            names.add(ident);
            for (const targets of waiting.get(ident) ?? []) select(targets);
            waiting.delete(ident);
        };
        const structNamed = (ident: string): number | undefined =>
            byName.get(ident)?.find((each) => declEntries[each]!.struct);
        const made = new Set<string>();
        const read = new Set<number>();
        const readWhole = (struct: number | undefined): void => {
            if (struct === undefined || read.has(struct)) return;
            read.add(struct);
            select([struct]);
            for (const each of declReach[struct]!.referenced)
                if (declEntries[each]!.struct) readWhole(each);
                else select([each]);
        };
        const filled = new Set<string>();
        const makes = (code: Made): void => {
            for (const ident of code.makes) {
                if (made.has(ident)) continue;
                made.add(ident);
                const struct = structNamed(ident);
                if (struct !== undefined) select(declReach[struct]!.contained);
            }
            for (const ident of code.fills) {
                if (filled.has(ident)) continue;
                filled.add(ident);
                const struct = structNamed(ident);
                if (struct === undefined) continue;
                for (const each of declReach[struct]!.referenced) {
                    select([each]);
                    select(declReach[each]!.contained);
                }
            }
            for (const ident of code.reads) readWhole(structNamed(ident));
        };
        for (const { identifiers } of scans)
            for (const ident of identifiers) {
                name(ident);
                select(byName.get(ident) ?? []);
            }
        makes(madeIn(lines.join("\n")));
        while (queue.length > 0) {
            const reach = declReach[queue.pop()!]!;
            reach.identifiers.forEach(name);
            select(reach.whole);
            makes(reach);
            for (const [field, targets] of reach.named) {
                if (names.has(field)) select(targets);
                else {
                    const list = waiting.get(field);
                    if (list) list.push(targets);
                    else waiting.set(field, [targets]);
                }
            }
        }
        const ordered = [...selected].sort(
            (a, b) => declEntries[a]!.phase - declEntries[b]!.phase || a - b,
        );
        return ordered.map((i) => declEntries[i]!.text);
    };

    const wrapRealm = (lines: readonly string[]): string[] =>
        realm
            ? [`namespace ${realm} {`, "", ...lines, `}  // namespace ${realm}`]
            : [...lines];

    const applicationHpp = [
        "#pragma once",
        ...sharedIncludes,
        "",
        ...(frame?.sceneRegistrationPrototype
            ? [
                  "namespace bblscene {",
                  frame.sceneRegistrationPrototype,
                  "}  // namespace bblscene",
                  "",
              ]
            : []),
        ...(frame?.materialFunctions ? [frame.materialFunctions, ""] : []),
    ].join("\n");

    const files = new Map<string, string>();
    const sourceUnits: SourceUnit[] = [
        {
            source: manifestSource,
            path: "main.cpp",
            ...(realm ? { realm } : {}),
        },
        {
            source: manifestSource,
            path: sharedPath,
            ...(realm ? { realm } : {}),
        },
    ];
    files.set(headerPath, applicationHpp);

    const chunkedResetHelper = (
        fnName: string,
        stmts: readonly string[],
    ): string[] => {
        if (stmts.length <= 250) {
            return [`void ${fnName}() { ${stmts.join(" ")} }`];
        }
        const helpers: string[] = [];
        const calls: string[] = [];
        for (let i = 0; i < stmts.length; i += 250) {
            const sub = `${fnName}_${helpers.length}`;
            helpers.push(
                `static void ${sub}() { ${stmts.slice(i, i + 250).join(" ")} }`,
            );
            calls.push(`${sub}();`);
        }
        return [...helpers, `void ${fnName}() { ${calls.join(" ")} }`];
    };
    const sharedBodyLines = [
        ...shapeBodies,
        ...globalBodies,
        ...(this.engineProgram?.facts.engineLocal
            ? [`thread_local bbl::StoredEngine ${STORED_ENGINE_HANDLE_CPP};`]
            : []),
        ...(this.engineProgram?.native.bodies() ?? []),
        ...chunkedResetHelper("reset_shared_globals", this.globalResets()),
        `void reset_shared_caches() { ${sharedSites.length > 0 ? `${sharedCachesName}::reset(); ` : ""}}`,
    ];
    // `own`: the unit's lines before its pieces'.
    const unitCpp = (
        path: string,
        own: readonly string[],
        pieces: readonly UnitPiece[] = [],
    ): string => {
        const lines = [...own, ...pieces.flatMap((piece) => piece.lines)];
        return [
            "// Generated by bblitec's IR pipeline. Do not edit.",
            `#include "${relative(dirname(path), headerPath).replaceAll("\\", "/")}"`,
            ...headerIncludes(pieces.flatMap((piece) => piece.headers)),
            "",
            ...wrapRealm([
                "namespace bbl_program {",
                "",
                ...selectDecls(lines, [
                    scanCode(own.join("\n")),
                    ...pieces.map(scanOf),
                ]),
                "",
                ...lines,
                "",
                "} // namespace bbl_program",
            ]),
            "",
        ].join("\n");
    };
    files.set(sharedPath, unitCpp(sharedPath, sharedBodyLines));

    let forms: string[] = [];
    let formsBytes = 0;
    let formsUnits = 0;
    const flushForms = (): void => {
        if (forms.length === 0) return;
        const path = uniquePath("sources/_dynamic", formsUnits++);
        files.set(path, unitCpp(path, forms));
        sourceUnits.push({
            source: manifestSource,
            path,
            ...(realm ? { realm } : {}),
        });
        forms = [];
        formsBytes = 0;
    };
    for (const form of dynamicForms) {
        if (formsBytes + form.length > DYNAMIC_FORMS_UNIT_BYTES) flushForms();
        forms.push(form);
        formsBytes += form.length;
    }
    flushForms();

    for (const unit of plannedUnits) {
        files.set(
            unit.path,
            unitCpp(
                unit.path,
                [
                    ...unit.localCaches.decls,
                    ...(unit.resetName
                        ? [
                              `void ${unit.resetName}() { ${unit.localCaches.reset} }`,
                          ]
                        : []),
                ],
                unit.pieces,
            ),
        );
        sourceUnits.push({
            source: unit.source,
            path: unit.path,
            ...(realm ? { realm } : {}),
        });
    }

    const entryBodyLines = [...entryLocalCaches.decls, ...entryLines];
    const mainText = frame
        ? frame.main(
              this.engineProgram?.facts.realm
                  ? "        bbl::ir::start_entry(&bbl_program::entry);"
                  : "        bbl_program::entry();",
          )
        : "\nint main() { return bbl::ir::run(&bbl_program::entry); }\n";
    const mainLines = [...entryBodyLines, mainText];
    const mainCpp = [
        "// Generated by bblitec's IR pipeline. Do not edit.",
        `#include "${headerPath}"`,
        ...(entryOutlined
            ? []
            : headerIncludes(this.bodyHeaders.slice(entryHeaderStart))),
        "",
        ...wrapRealm([
            ...(frame?.scene ? [frame.scene] : []),
            "namespace bbl_program {",
            "",
            ...selectDecls(mainLines, [scanCode(mainLines.join("\n"))]),
            "void reset_shared_globals();",
            "void reset_shared_caches();",
            ...unitResetNames.map((name) => `void ${name}();`),
            ...entryStepNames.map((name) => `void ${name}();`),
            "",
            ...entryBodyLines,
            "} // namespace bbl_program",
            mainText,
        ]),
        "",
    ].join("\n");
    files.set("main.cpp", mainCpp);

    // Keep standalone `cpp` projection for small programs and unit-test
    // inspections without doubling memory on very large applications.
    const standaloneCpp =
        totalDefBytes <= 2_000_000
            ? buildStandalone(this.wrapEntry(entryBody))
            : mainCpp;
    return { cpp: standaloneCpp, files, sourceUnits };
}

/** The classes, each after its base: a class table names its base's. */
export function classOrder(this: ProgramEmitter): IrClass[] {
    const ordered: IrClass[] = [];
    const visit = (cls: IrClass): void => {
        if (ordered.includes(cls)) return;
        if (cls.base) visit(cls.base);
        ordered.push(cls);
    };
    this.program.classes.forEach(visit);
    return ordered;
}

/** Whether a `Held` value can cross the dynamic `bbl::ir::Value` boundary. */
export function isDynamicBoxable(this: ProgramEmitter, kind: Held): boolean {
    if (typeof kind === "string") return kind !== "dataview";
    if (kind.kind === "handle") return true;
    const inner = optionalOf(kind)?.value;
    if (inner) return this.isDynamicBoxable(inner);
    const closure = closureOf(kind);
    if (closure !== undefined)
        return this.storage.boxedFunction(this.closureFunction(closure));
    const reference = functionRefOf(kind);
    if (reference)
        return (
            this.isDynamicBoxable(reference.result) &&
            reference.parameters.every((each) => this.isDynamicBoxable(each))
        );
    const variant = variantOf(kind);
    if (variant)
        return variant.members.every(
            (member) => member !== "json" && this.isDynamicBoxable(member),
        );
    return structOf(kind) !== undefined || containerOf(kind);
}

/**
 * Records the structs and functions a value held as `kind` reaches from a
 * dynamic place; `way` says how, from the operation that holds it there.
 * One only `read` back from such a place is asked nothing dynamically.
 */
export function reachesDynamic(
    this: ProgramEmitter,
    kind: Held,
    way: string,
    read = false,
): void {
    if (typeof kind === "string") return;
    const known = (id: number | string, recorded: boolean): boolean => {
        if (recorded && (read || this.reachedBoxed.has(id))) return true;
        if (!read) this.reachedBoxed.add(id);
        return false;
    };
    const closure = closureOf(kind);
    const reference = functionRefOf(kind);
    if (closure !== undefined || reference) {
        if (!this.isDynamicBoxable(kind)) {
            if (read) return;
            const { declaration, name } = reference
                ? { declaration: undefined, name: formatHeld(kind) }
                : this.closureFunction(closure!);
            this.undecidedDynamic.set(
                `${name}${declaration ? ` at ${irSite(declaration)}` : ""}`,
                way,
            );
            return;
        }
        const name = reference
            ? this.callableKind(reference)
            : this.heldType(kind);
        if (known(name, this.boxedFunctions.has(name))) return;
        this.boxedFunctions.set(name, kind);
        const parameters = reference
            ? reference.parameters
            : this.closureFunction(closure!).parameters.map((parameter) =>
                  this.localHeld(parameter.local),
              );
        for (const each of [this.calledResult(kind), ...parameters])
            this.reachesDynamic(each, `${way} > ${name}()`, read);
        return;
    }
    const struct = structOf(kind);
    if (struct !== undefined) {
        if (known(struct, this.boxedStructs.has(struct))) return;
        this.boxedStructs.add(struct);
        for (const field of this.nativeStruct(struct).fields) {
            const kind = this.storedHeld(field.representation);
            this.reachesDynamic(
                getterProperty(field.name) === undefined
                    ? kind
                    : this.calledResult(kind),
                `${way} > native_${struct}.${field.name}`,
                read,
            );
        }
        const cls = this.structClass(struct);
        for (const member of [
            ...(cls?.methods.values() ?? []),
            ...[...(cls?.accessors.values() ?? [])].flatMap(
                (accessor) => accessor.get ?? [],
            ),
        ])
            this.reachesDynamic(
                held(this.resultRepresentation(member)),
                `${way} > native_${struct}.${member.name}`,
                read,
            );
        return;
    }
    for (const inner of [
        optionalOf(kind)?.value,
        elementsOf(kind),
        entriesOf(kind)?.key,
        entriesOf(kind)?.value,
        dictionaryOf(kind),
        membersOf(kind),
        ...(variantOf(kind)?.members ?? []),
    ])
        if (inner) this.reachesDynamic(inner, way, read);
}

/** How a call of the function held as `kind` holds its result. */
export function calledResult(this: ProgramEmitter, kind: Held): Held {
    const callee = optionalOf(kind)?.value ?? kind;
    const closure = closureOf(callee);
    return closure === undefined
        ? (functionRefOf(callee)?.result ?? "value")
        : held(this.resultRepresentation(this.closureFunction(closure)));
}

/** A native value in a dynamic place (`bbl::ir::box_native`). */
export function boxNative(
    this: ProgramEmitter,
    cpp: string,
    from: Held,
    node: ts.Node,
): string {
    if (!this.isDynamicBoxable(from))
        return refuse(
            node,
            `A native ${formatHeld(from)} is used as a value; storage holds no conversion.`,
        );
    this.reachesDynamic(from, `boxed at ${irSite(node)}`, this.spellingForms);
    return `bbl::ir::box_native(${cpp}${optionalOf(from)?.absent === "null" ? ", true" : ""})`;
}

/** The native value a dynamic place holds (`bbl::ir::unbox_native`, `bbl::ir::read_native`). */
export function unboxNative(
    this: ProgramEmitter,
    cpp: string,
    to: Held,
    node: ts.Node,
): string {
    if (!this.isDynamicBoxable(to))
        return refuse(
            node,
            `A value is used as a native ${formatHeld(to)}; storage holds no conversion.`,
        );
    this.reachesDynamic(to, `read back at ${irSite(node)}`, true);
    // Plain data may be a value the analysis does not follow, read as
    // what its place's type says.
    const data = !unboxedTypes.has(to) && this.isData(to);
    if (data) this.readsData(to);
    return `bbl::ir::${data ? "read" : "unbox"}_native<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
}

/** The type naming a `FunctionRef`'s signature, which its dynamic form is found by. */
export function callableKind(
    this: ProgramEmitter,
    reference: NonNullable<ReturnType<typeof functionRefOf>>,
): string {
    const signature = [reference.result, ...reference.parameters]
        .map(formatHeld)
        .join();
    const known = this.callableKinds.get(signature);
    if (known) return known;
    const name = `callable_${this.callableKinds.size}`;
    this.callableKinds.set(signature, name);
    return name;
}

/**
 * The dynamic form of a boxed native function (`bbl::ir::box_native`):
 * a function value of its identity that calls it with the arguments it
 * unboxes, tagged for `native_if` to read the native one back.
 */
export function boxedFunctionPieces(this: ProgramEmitter): {
    readonly name: string;
    readonly prototypes: string;
    readonly body: string;
}[] {
    const { declaration: node } = this.program.entry;
    // Spelling one may reach others: a function it takes or returns.
    const pieces: ReturnType<typeof this.boxedFunctionPieces> = [];
    for (const [name, kind] of this.boxedFunctions) {
        const type = this.heldType(kind);
        const boxed = `bbl::ir::Value boxed_function([[maybe_unused]] const ${type}& function)`;
        const tag = `const void* function_tag(std::type_identity<${type}>)`;
        const reference = functionRefOf(kind);
        const closure = closureOf(kind);
        const fn =
            closure === undefined ? undefined : this.closureFunction(closure);
        const call = fn
            ? this.dynamicCallBody(fn, fn.declaration)
            : this.returnedValue(
                  `environment(${reference!.parameters
                      .map((parameter, index) =>
                          unboxedTypes.has(parameter)
                              ? `bbl::ir::shared_argument<${this.heldType(parameter)}>(arguments, ${index})`
                              : this.convert(
                                    `bbl::ir::argument(arguments, ${index})`,
                                    "value",
                                    parameter,
                                    node,
                                ),
                      )
                      .join(", ")})`,
                  reference!.result,
                  node,
              );
        pieces.push({
            name,
            prototypes: `${boxed};\n${tag};`,
            body: [
                `${tag} {`,
                ...(fn
                    ? [`    return &${this.functionNames.get(fn)!}_tag;`]
                    : ["    static char tag = 0;", "    return &tag;"]),
                "}",
                `${boxed} {`,
                `    return bbl::ir::Value(bbl::ir::Function(function.identity(), bbl::js::make_tagged_closure(function_tag(std::type_identity<${type}>{}), function, ${dynamicInvoker(call)})));`,
                "}",
            ].join("\n"),
        });
    }
    return pieces;
}

/**
 * What a boxed native struct answers a dynamic access with: a read, a
 * store and an `in` test by key (`native_get`, `native_set`,
 * `native_has`), found through its namespace.
 */
export function nativeMemberPieces(this: ProgramEmitter): {
    readonly name: string;
    readonly prototypes: string;
    readonly body: string;
}[] {
    return [...this.boxedStructs].map((id) => {
        const struct = this.nativeStruct(id);
        const name = `native_${id}`;
        const reference = `const bbl::js::Ref<${name}>& object`;
        const get = `std::optional<bbl::ir::Value> native_get([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key)`;
        const set = `bool native_set([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key, [[maybe_unused]] const bbl::ir::Value& value)`;
        const has = `std::optional<bool> native_has([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key)`;
        const remove = `bool native_remove([[maybe_unused]] ${reference}, [[maybe_unused]] std::string_view key)`;
        const list = `void native_keys([[maybe_unused]] ${reference}, [[maybe_unused]] std::vector<std::string_view>& keys)`;
        const reads: string[] = [];
        const stores: string[] = [];
        const tests: string[] = [];
        /** The tests of fields the keys the object keeps leave out. */
        const hiddenTests: string[] = [];
        const removals: string[] = [];
        // The tests telling whether the object has each key: a field's
        // own, a getter's of the same name.
        const keys = new Map<string, string[]>();
        const own = (key: string, present: string): void => {
            const tests = keys.get(key);
            if (tests) tests.push(present);
            else keys.set(key, [present]);
        };
        const at = (key: string, answer: string): string =>
            `    if (key == ${stringLiteral(key)}) ${answer}`;
        const accessors = this.structClass(id)?.accessors;
        const node = this.program.entry.declaration;
        for (const [key, accessor] of accessors ?? []) {
            if (
                accessor.get &&
                this.isDynamicBoxable(
                    held(this.resultRepresentation(accessor.get)),
                )
            )
                reads.push(
                    at(
                        key,
                        `return ${this.convert(`${this.functionNames.get(accessor.get)!}(bbl::js::Ref<${name}>(object))`, held(this.resultRepresentation(accessor.get)), "value", node)};`,
                    ),
                );
        }
        /**
         * Whether a tuple has the element at `index`: every literal does, or
         * one at it or after it is set, a literal's last one being so.
         */
        const hasElement = (index: number): string => {
            const { fields, length = 0 } = struct;
            if (!fields[index]!.unset) return "true";
            const set = fields
                .slice(index, length)
                .map((field, offset) =>
                    this.fieldPresent(
                        `object->${nativeFieldName(field.name, index + offset)}`,
                        this.storedHeld(field.representation),
                        field,
                    ),
                );
            return set.length === 0 ? "false" : `(${set.join(" || ")})`;
        };
        if (struct.length !== undefined) {
            const count = struct.fields
                .slice(0, struct.length)
                .reduce(
                    (shorter, field, index) =>
                        field.unset
                            ? `(${hasElement(index)} ? ${(index + 1).toFixed(1)} : ${shorter})`
                            : (index + 1).toFixed(1),
                    "0.0",
                );
            reads.push(at("length", `return bbl::ir::Value(${count});`));
        }
        const cls = this.structClass(id);
        for (const key of [
            ...(accessors?.keys() ?? []),
            ...(cls?.methods.keys() ?? []),
            ...(struct.length === undefined ? [] : ["length"]),
        ])
            tests.push(at(key, "return true;"));
        for (const field of struct.fields) {
            const property = getterProperty(field.name);
            if (property === undefined) continue;
            const given = this.nativeGetterRead(id, "object", field.name, node);
            const { present } = given;
            own(property, present);
            if (given.held === "void" || this.isDynamicBoxable(given.held))
                reads.push(
                    at(
                        property,
                        `{ if (${present}) return ${this.convertSpelled(given, "value", node)}; }`,
                    ),
                );
            tests.push(at(property, `{ if (${present}) return true; }`));
        }
        for (const [index, field] of struct.fields.entries()) {
            if (
                accessors?.has(field.name) ||
                getterProperty(field.name) !== undefined
            )
                continue;
            const kind = this.storedHeld(field.representation);
            if (isElidedNeverSetField(struct, field)) {
                if (!field.unset) {
                    own(field.name, "true");
                    tests.push(at(field.name, "return true;"));
                }
                reads.push(
                    at(
                        field.name,
                        struct.keyed
                            ? "return bbl::ir::unnamed_member(object->keys_, key).value_or(bbl::ir::Value());"
                            : "return bbl::ir::Value();",
                    ),
                );
                continue;
            }
            const cpp = `object->${nativeFieldName(field.name, index)}`;
            const isSet =
                struct.length === undefined
                    ? this.fieldPresent(cpp, kind, field)
                    : hasElement(index);
            own(field.name, isSet);
            tests.push(at(field.name, `return ${isSet};`));
            if (field.name === PROXIED_FIELD) hiddenTests.push(tests.at(-1)!);
            removals.push(
                at(
                    field.name,
                    `{ ${this.fieldRemoval(id, field.name, "object")} return true; }`,
                ),
            );
            // A clone reads a view of bytes as the native one it is.
            if (kind !== "dataview" && !this.isDynamicBoxable(kind)) {
                const refusal = `throw bbl::ir::Unsupported(${stringLiteral(`The property ${field.name}, a native ${formatHeld(kind)}, has no dynamic form.`)});`;
                reads.push(at(field.name, refusal));
                stores.push(at(field.name, refusal));
                continue;
            }
            reads.push(
                at(
                    field.name,
                    `return ${kind === "dataview" ? `bbl::ir::box_native(${cpp})` : this.convert(cpp, kind, "value", node)};`,
                ),
            );
            stores.push(
                at(
                    field.name,
                    `{ ${struct.keyed && field.unset ? addKeyCpp("object", field.name) : ""}${cpp} = ${kind === "dataview" ? `bbl::ir::read_native<${this.heldType(kind)}>(value, ${stringLiteral(irSite(node))})` : this.convert("value", "value", kind, node)}; return true; }`,
                ),
            );
        }
        return {
            name,
            prototypes: `${get};\n${set};\n${has};\n${remove};\n${list};${cls ? `\nextern const bbl::ir::Class native_class_${id};\nconst bbl::ir::Class* native_class(${reference});` : ""}`,
            body: [
                `${get} {`,
                ...reads,
                struct.keyed
                    ? "    return bbl::ir::unnamed_member(object->keys_, key);"
                    : "    return std::nullopt;",
                "}",
                `${set} {`,
                ...(struct.frozen
                    ? [
                          `    if (object->frozen_) throw bbl::js::NamedError("TypeError", "Cannot assign to read only property '" + std::string(key) + "' of object '#<Object>'");`,
                      ]
                    : []),
                ...stores,
                struct.keyed
                    ? "    return bbl::ir::set_unnamed_member(object->keys_, key, value);"
                    : "    return false;",
                "}",
                `${has} {`,
                ...(struct.keyed
                    ? [
                          "    if (object->keys_->find(key)) return true;",
                          ...hiddenTests,
                      ]
                    : tests),
                "    return bbl::js::object_prototype_has_property(key);",
                "}",
                `${remove} {`,
                ...removals,
                ...(struct.keyed
                    ? ["    bbl::ir::remove_key(object->keys_, key);"]
                    : []),
                "    return true;",
                "}",
                `${list} {`,
                ...(struct.keyed
                    ? [
                          "    for (const auto& property : object->keys_->properties()) keys.push_back(property.key);",
                      ]
                    : ownKeyOrder([
                          ...new Set(
                              struct.fields.map(
                                  ({ name }) => getterProperty(name) ?? name,
                              ),
                          ),
                      ]).flatMap((key) => {
                          const tests = isHiddenField(key)
                              ? undefined
                              : keys.get(key);
                          return tests
                              ? [
                                    `    ${tests.includes("true") ? "" : `if (${tests.join(" || ")}) `}keys.push_back(${stringViewLiteral(key)});`,
                                ]
                              : [];
                      })),
                "}",
                ...(cls
                    ? [
                          ...this.nativeClassTable(id, cls),
                          `const bbl::ir::Class* native_class(const bbl::js::Ref<${name}>&) { return &native_class_${id}; }`,
                      ]
                    : []),
            ].join("\n"),
        };
    });
}

/** What the getter field `name` of the native struct `id` at `object` gives, and whether the object has it. */
export function nativeGetterRead(
    this: ProgramEmitter,
    id: number,
    object: string,
    name: string,
    node: ts.Node,
): Spelled & { readonly present: string } {
    const { field, cpp: member } = this.structField(id, name)!;
    const kind = this.storedHeld(field.representation);
    const cpp = `${object}->${member}`;
    return {
        ...this.valueCall(
            { cpp, held: kind, node, effects: true, constant: false },
            [],
            this.scopeOf(this.program.entry, "value"),
            node,
        ),
        present: this.fieldPresent(cpp, kind, field),
    };
}

/** Whether a native struct's field at `cpp`, held as `kind`, is set: one some literal lacks may not be. */
export function fieldPresent(
    this: ProgramEmitter,
    cpp: string,
    kind: Held,
    field: IrNativeStruct["fields"][number],
): string {
    return field.unset
        ? this.negateTest(this.nullish({ cpp, held: kind }, "undefined")).cpp
        : "true";
}

/** The statements deleting property `name` of a native literal's `object`: none where it never has it. */
export function fieldRemoval(
    this: ProgramEmitter,
    id: number,
    name: string,
    object: string,
): string {
    const struct = this.nativeStruct(id);
    const own = this.heldField(id, name);
    const removal = !own
        ? struct.keyed
            ? `bbl::ir::remove_key(${object}->keys_, ${stringLiteral(name)});`
            : ""
        : own.field.unset
          ? `${struct.keyed ? `bbl::ir::remove_key(${object}->keys_, ${stringLiteral(name)}); ` : ""}${object}->${own.cpp} = {};`
          : `throw bbl::ir::Unsupported(${stringLiteral(`A delete of the property ${name}, which its type says every object has.`)});`;
    return struct.frozen && removal !== ""
        ? `if (${object}->frozen_) throw bbl::js::NamedError("TypeError", ${stringLiteral(`Cannot delete property '${name}' of #<Object>`)}); ${removal}`
        : removal;
}

/** Whether the native object `object` has the property `key`, its prototype's included. */
export function structHasKey(
    this: ProgramEmitter,
    id: number,
    object: string,
    key: string,
): string {
    const struct = this.nativeStruct(id);
    const cls = this.structClass(id);
    if (cls?.methods.has(key) || cls?.accessors.has(key)) return "true";
    const index = struct.fields.findIndex(
        ({ name }) => name === key || getterProperty(name) === key,
    );
    const field = struct.fields[index];
    if (
        struct.keyed &&
        !isHiddenField(key) &&
        (field ? field.unset && field.name === key : !(key in Object.prototype))
    )
        return hasKeyCpp(object, key);
    if (!field || (field.unset && isElidedNeverSetField(struct, field)))
        return key in Object.prototype ? "true" : "false";
    return this.fieldPresent(
        `${object}->${nativeFieldName(field.name, index)}`,
        this.storedHeld(field.representation),
        field,
    );
}

/** Whether `fn` takes or returns a native allocation that cannot cross `bbl::ir::Value`. */
export function hasUnboxableNativeSignature(
    this: ProgramEmitter,
    fn: IrFunction,
): boolean {
    return (
        fn.parameters.some((parameter) => {
            const paramHeld = this.localHeld(parameter.local);
            if (parameter.rest)
                return (
                    paramHeld !== "value" && elementsOf(paramHeld) !== "value"
                );
            return !this.isDynamicBoxable(paramHeld);
        }) || !this.isDynamicBoxable(held(this.resultRepresentation(fn)))
    );
}

/**
 * The method's entry in its class's table: arguments unboxed, the result
 * boxed; `struct`, the native one its class's instances are.
 */
export function methodThunk(
    this: ProgramEmitter,
    method: IrFunction,
    struct?: number,
): string[] {
    const name = `${this.functionNames.get(method)!}_thunk`;
    const unboxable =
        this.hasUnboxableNativeSignature(method) ||
        this.storage.settled(method) !== undefined;
    if (
        unboxable &&
        (this.storage.closedMethodOnly(method) || struct !== undefined)
    ) {
        return [
            `inline bbl::ir::Value ${name}(const bbl::ir::Value&, [[maybe_unused]] bbl::ir::Args) {`,
            '    throw bbl::ir::Unsupported("Closed-set interface method called dynamically.");',
            "}",
        ];
    }
    const call = `${this.functionNames.get(method)!}(${[
        struct === undefined
            ? "self"
            : this.convert(
                  "self",
                  "value",
                  heldStruct(struct),
                  method.declaration,
              ),
        ...this.dynamicArguments(method.parameters, "arguments"),
    ].join(", ")})`;
    const result = held(this.resultRepresentation(method));
    return [
        `inline bbl::ir::Value ${name}(const bbl::ir::Value& self, [[maybe_unused]] bbl::ir::Args arguments) {`,
        `    return ${this.convert(call, result, "value", method.declaration)};`,
        "}",
    ];
}

/**
 * A class's base in its table: a program class's, or the library error
 * class it extends (its instances are errors too).
 */
export function baseClass(this: ProgramEmitter, cls: IrClass): string {
    if (cls.base) return `&${this.classNames.get(cls.base)!}`;
    if (cls.libraryBase === undefined) return "nullptr";
    const error = IR_ERROR_CLASSES.get(cls.libraryBase);
    if (!error)
        return refuse(
            cls.declaration,
            `A class extending the library's ${cls.libraryBase} is not spelled yet.`,
        );
    return `&${error}`;
}

/**
 * `new C(...)` through a value holding the class (`construct`): an
 * instance, its constructor run with the arguments unboxed.
 */
export function constructionThunk(
    this: ProgramEmitter,
    cls: IrClass,
): string[] {
    const name = this.constructorNames.get(cls)!;
    if (cls.construct && this.cellCaptures(cls.construct).length > 0)
        return [
            `bbl::ir::Value ${name}_new([[maybe_unused]] bbl::ir::Args arguments) {`,
            '    throw bbl::ir::Unsupported("A capturing class constructor called dynamically is not represented.");',
            "}",
            "",
        ];
    if (
        cls.construct &&
        this.storage.closedMethodOnly(cls.construct) &&
        this.hasUnboxableNativeSignature(cls.construct)
    )
        return [
            `bbl::ir::Value ${name}_new([[maybe_unused]] bbl::ir::Args arguments) {`,
            '    throw bbl::ir::Unsupported("Closed class constructor called dynamically.");',
            "}",
            "",
        ];
    return [
        `bbl::ir::Value ${name}_new([[maybe_unused]] bbl::ir::Args arguments) {`,
        `    auto self = bbl::ir::make_instance(${this.classNames.get(cls)!});`,
        `    ${name}(${["self", ...this.dynamicArguments(this.constructorParameters(cls), "arguments")].join(", ")});`,
        "    return self;",
        "}",
        "",
    ];
}

/** The table of a native class's boxed instances: its name and its methods. */
export function nativeClassTable(
    this: ProgramEmitter,
    struct: number,
    cls: IrClass,
): string[] {
    const methods = [...cls.methods].filter(([, method]) =>
        this.storage.reachable(method),
    );
    return [
        ...methods.flatMap(([, method]) => this.methodThunk(method, struct)),
        `const bbl::ir::Class native_class_${struct}{${stringLiteral(cls.name)}, nullptr, {${methods
            .map(
                ([name, method]) =>
                    `{${stringLiteral(name)}, &${this.functionNames.get(method)!}_thunk}`,
            )
            .join(", ")}}, {}, nullptr, {}};`,
    ];
}

/** The table naming a class where a value's is asked (`instanceof`). */
export function classTable(this: ProgramEmitter, cls: IrClass): string {
    const instances = this.storage.instances(cls);
    if (instances.kind !== "struct") return this.classNames.get(cls)!;
    this.reachesDynamic(
        heldStruct(instances.id),
        `the class ${cls.name} asked of a value`,
    );
    return `native_class_${instances.id}`;
}

/** A class's table: its name, its base, its methods. */
export function classDefinition(this: ProgramEmitter, cls: IrClass): string[] {
    const methods = [...cls.methods];
    const accessors = [...cls.accessors];
    const functions = [
        ...methods.map(([, method]) => method),
        ...accessors.flatMap(([, accessor]) =>
            [accessor.get, accessor.set].filter(
                (fn): fn is IrFunction => fn !== undefined,
            ),
        ),
    ];
    for (const fn of functions)
        if (this.cellCaptures(fn).length > 0)
            refuse(
                fn.declaration,
                "A method or an accessor capturing a local is not spelled yet.",
            );
    const thunk = (fn: IrFunction | undefined): string =>
        fn ? `&${this.functionNames.get(fn)!}_thunk` : "nullptr";
    return [
        ...functions.flatMap((fn) => this.methodThunk(fn)),
        `inline const bbl::ir::Class ${this.classNames.get(cls)!}{${stringLiteral(cls.name)}, ${this.baseClass(cls)}, {${methods
            .map(
                ([name, method]) =>
                    `{${stringLiteral(name)}, ${thunk(method)}}`,
            )
            .join(", ")}}, {${accessors
            .map(
                ([name, accessor]) =>
                    `{${stringLiteral(name)}, ${thunk(accessor.get)}, ${thunk(accessor.set)}}`,
            )
            .join(", ")}}, &${this.constructorNames.get(cls)!}_new, {${[
            // The program reaches them by name; a dynamic use of one refuses.
            ...cls.statics.keys(),
        ]
            .map((name) => `{${stringLiteral(name)}, nullptr}`)
            .join(", ")}}};`,
        "",
    ];
}

/** The parameters a class's construction takes: its constructor's or, implicitly, its base's. */
export function constructorParameters(
    this: ProgramEmitter,
    cls: IrClass,
): readonly IrParameter[] {
    if (cls.construct) return cls.construct.parameters;
    return cls.base ? this.constructorParameters(cls.base) : [];
}

export function constructorHead(this: ProgramEmitter, cls: IrClass): string {
    const name = this.constructorNames.get(cls)!;
    const construct = cls.construct;
    if (construct) {
        return `void ${name}(${this.parameterList(construct)})`;
    }
    const parameters = this.constructorParameters(cls).map(
        (parameter, index) => `${this.parameterType(parameter)} a${index}`,
    );
    return `void ${name}(${[`[[maybe_unused]] const ${this.heldType(held(this.storage.instances(cls)))}& self`, ...parameters].join(", ")})`;
}

/** A class's constructor; an implicit one passes its arguments to the base's. */
export function constructorDefinition(
    this: ProgramEmitter,
    cls: IrClass,
): string[] {
    const construct = cls.construct;
    if (construct) {
        const scope = this.enteredScope(construct, "void");
        return [
            `${this.constructorHead(cls)} {`,
            ...indent(this.functionBody(construct, scope)),
            "}",
            "",
        ];
    }
    const forwarded = this.constructorParameters(cls).map(
        (_, index) => `std::move(a${index})`,
    );
    return [
        `${this.constructorHead(cls)} {`,
        ...(cls.base
            ? [
                  `    ${this.constructorNames.get(cls.base)!}(${["self", ...forwarded].join(", ")});`,
              ]
            : []),
        "}",
        "",
    ];
}

/** The field `name` of a generated struct, holding a `kind`, or the cell of type `cell` that does. */
export function structPieceField(
    this: ProgramEmitter,
    name: string,
    kind: Held,
    cell?: string,
): StructPieceField {
    const plain = cell === undefined;
    return {
        name,
        type: cell ?? this.heldType(kind),
        cell: !plain,
        direct:
            plain && structOf(optionalOf(kind)?.value ?? kind) !== undefined,
        traced:
            !plain ||
            (kind !== "number" && kind !== "boolean" && kind !== "string"),
        initialized: plain && !nativeHeld(kind),
    };
}

/** The struct `name`: `before`, its fields, `after`; one whose fields hold traced edges traces them, and `edges`. */
function structPiece(
    name: string,
    fields: readonly StructPieceField[],
    before: readonly string[],
    after: readonly string[],
    edges: readonly string[] = [],
): StructPiece {
    const traced = [
        ...fields.filter((field) => field.traced).map(({ name }) => name),
        ...edges,
    ];
    const head = "gc_trace(const bbl::js::TraceVisitor& visitor) const";
    return {
        name,
        fields,
        forward: `struct ${name};`,
        body: [
            `struct ${name} {`,
            ...before,
            ...fields.map(
                (field) =>
                    `    ${field.type} ${field.name}${field.initialized ? "{}" : ""};`,
            ),
            ...after,
            ...(traced.length > 0 ? [`    void ${head};`] : []),
            "};",
        ].join("\n"),
        ...(traced.length > 0
            ? {
                  gcTrace: `inline void ${name}::${head} { ${traced.map((each) => `visitor(${each});`).join(" ")} }`,
              }
            : {}),
    };
}

/** The native structs, declared first since their fields reference each other. */
export function nativeStructPieces(this: ProgramEmitter): StructPiece[] {
    const holders = this.unnamedHolders();
    return [...this.nativeStructs.values()].map((struct) => {
        const boxed = this.boxedStructs.has(struct.id);
        const holder = holders.has(struct.id);
        return structPiece(
            `native_${struct.id}`,
            struct.fields.flatMap((field, index) =>
                isElidedNeverSetField(struct, field)
                    ? []
                    : [
                          this.structPieceField(
                              nativeFieldName(field.name, index),
                              this.storedHeld(field.representation),
                          ),
                      ],
            ),
            [
                // Data gives a place of it no absent value (`read_document`).
                ...(this.readStructs.has(struct.id) && struct.absent === "none"
                    ? ["    using never_absent = void;"]
                    : []),
                // What its reference is in a dynamic place (`box_native`).
                ...(boxed && struct.absent === "null"
                    ? ["    static constexpr bool absent_null = true;"]
                    : []),
                ...(boxed && struct.length !== undefined
                    ? ["    static constexpr bool is_tuple = true;"]
                    : []),
            ],
            [
                // Its own keys, in order (`IrNativeStruct.keyed`).
                ...(struct.keyed
                    ? [
                          `    ${holder ? "bbl::ir::OwnKeys" : "const bbl::ir::Shape*"} keys_ = &bbl::ir::Shape::root(nullptr);`,
                      ]
                    : []),
                ...(struct.frozen ? ["    bool frozen_ = false;"] : []),
            ],
            holder ? ["keys_"] : [],
        );
    });
}

/**
 * Nominal closure-environment structs (`env_N`), topologically ordered so
 * any environment embedded by value precedes its container.
 */
export function closureEnvPieces(this: ProgramEmitter): StructPiece[] {
    const computed = new Map<number, readonly StructPieceField[]>();
    const fieldsOf = (fnIndex: number): readonly StructPieceField[] => {
        const existing = computed.get(fnIndex);
        if (existing) return existing;
        const fn = this.closureFunction(fnIndex);
        const fields = this.cellCaptures(fn).map((local, index) =>
            this.structPieceField(
                `c${index}`,
                this.localHeld(local),
                this.celled(local) ? this.cellType(local) : undefined,
            ),
        );
        if (this.withSelf.has(fn) && this.lexicalThis(fn))
            fields.push(
                this.structPieceField(`c${fields.length}`, this.selfHeld(fn)),
            );
        computed.set(fnIndex, fields);
        return fields;
    };
    // Computing field types can discover nested `env_M` references; expand to a fixed point.
    for (let size = -1; size !== this.usedClosureEnvs.size;) {
        size = this.usedClosureEnvs.size;
        for (const fnIndex of [...this.usedClosureEnvs]) fieldsOf(fnIndex);
    }
    const ordered: number[] = [];
    const visited = new Set<number>();
    const visiting = new Set<number>();
    const visit = (fnIndex: number): void => {
        if (visited.has(fnIndex) || visiting.has(fnIndex)) return;
        visiting.add(fnIndex);
        for (const { type, cell } of fieldsOf(fnIndex)) {
            // A cell's type needs no complete environment.
            if (cell) continue;
            for (const [, dep] of type.matchAll(/\benv_(\d+)\b/g))
                if (this.usedClosureEnvs.has(Number(dep))) visit(Number(dep));
        }
        visiting.delete(fnIndex);
        visited.add(fnIndex);
        ordered.push(fnIndex);
    };
    for (const fnIndex of [...this.usedClosureEnvs].sort((a, b) => a - b))
        visit(fnIndex);
    return ordered.map((fnIndex) => {
        const name = `env_${fnIndex}`;
        const fields = fieldsOf(fnIndex);
        const identity = this.storage.identifiedFunction(
            this.closureFunction(fnIndex),
        )
            ? [
                  "    std::size_t id = bbl::js::next_callback_identity();",
                  "    [[nodiscard]] std::size_t identity() const noexcept { return id; }",
                  `    [[nodiscard]] friend bool operator==(const ${name}& left, const ${name}& right) noexcept { return left.id == right.id; }`,
              ]
            : [];
        if (fields.length === 0 && identity.length === 0)
            return {
                name,
                fields,
                forward: `struct ${name};`,
                body: `struct ${name} : bbl::js::EmptyEnvironment {};`,
            };
        return structPiece(
            name,
            fields,
            ["    using js_function = void;"],
            identity,
        );
    });
}

/**
 * The native structs and closure environments `referencedIn` reaches,
 * before it; what the boxed ones answer, which calls its functions, after.
 */
export function nativeStructDefinitions(
    this: ProgramEmitter,
    referencedIn: readonly string[],
): {
    readonly before: string[];
    readonly after: string[];
} {
    const { memberPieces, structPieces, functionPieces, envPieces } =
        this.nativePieces();
    const kindPieces = [...this.callableKinds.values()].map((name) => ({
        name,
        forward: `struct ${name};`,
        body: "",
        gcTrace: undefined,
    }));
    const allPieces = [...envPieces, ...kindPieces, ...structPieces];
    let pieces = allPieces;
    if (allPieces.length > 0) {
        const byName = new Map(allPieces.map((p) => [p.name, p]));
        const functionBodies = new Map(
            functionPieces.map((p) => [p.name, p.body]),
        );
        const needed = new Set<string>();
        const queue: string[] = [];
        const scan = (text: string): void => {
            for (const match of text.matchAll(
                /\b(?:native|env|callable)_\d+\b/g,
            )) {
                const name = match[0];
                if (byName.has(name) && !needed.has(name)) {
                    needed.add(name);
                    queue.push(name);
                }
            }
        };
        for (const text of referencedIn) scan(text);
        while (queue.length > 0) {
            const name = queue.pop()!;
            scan(byName.get(name)!.body);
            scan(functionBodies.get(name) ?? "");
        }
        pieces = allPieces.filter((p) => needed.has(p.name));
    }
    const names = new Set(pieces.map((p) => p.name));
    const members = [...functionPieces, ...memberPieces].filter((p) =>
        names.has(p.name),
    );
    const before = [
        ...pieces.map((p) => p.forward),
        ...pieces.map((p) => p.body),
        // Traced once every struct is complete: a field's traceability
        // is its struct's.
        ...pieces.flatMap((p) => (p.gcTrace ? [p.gcTrace] : [])),
        ...members.map((p) => p.prototypes),
    ];
    return { before, after: members.map((p) => p.body) };
}

/**
 * `record[index]` of a native struct whose keys are array indices
 * (`IrStorage`'s record by index): its field the index names, undefined
 * (none for a struct's reference) where it names no field. Its reader
 * is defined once (`recordReaders`).
 */
export function recordRead(
    this: ProgramEmitter,
    struct: number,
    record: string,
    index: string,
    indexHeld: Held,
    resultHeld: Held,
    node: ts.Node,
): Spelled {
    const structMeta = this.nativeStruct(struct);
    const fields = structMeta.fields;
    if (fields.length === 0)
        return refuse(node, "A native struct is read at a computed key.");
    const kind = this.storedHeld(fields[0]!.representation);
    // Fields of several kinds, a mixed tuple's, are each converted.
    if (
        !fields.every(
            (field) =>
                keyIndex(field.name) !== undefined &&
                heldEquals(this.storedHeld(field.representation), kind),
        )
    ) {
        const target = resultHeld === "void" ? "value" : resultHeld;
        const none = this.lackedAs(target, node);
        const keyCpp =
            indexHeld === "string"
                ? index
                : `bbl::ir::property_key(${this.convert(index, indexHeld, "value", node)})`;
        const keyVar = this.temporary();
        const arms = fields.map((field, slot) => {
            if (isElidedNeverSetField(structMeta, field))
                return `if (${keyVar} == ${stringLiteral(field.name)}) return ${none};`;
            const fHeld = this.storedHeld(field.representation);
            const fCpp = `${record}->${nativeFieldName(field.name, slot)}`;
            if (
                field.neverSet ||
                (fHeld === "value" && structOf(target) !== undefined)
            )
                return `if (${keyVar} == ${stringLiteral(field.name)}) { if (bbl::ir::is_nullish(${fCpp})) return ${this.heldType(target)}{}; throw bbl::ir::Unsupported("A native struct field is not nullish."); }`;
            return `if (${keyVar} == ${stringLiteral(field.name)}) return ${this.convert(fCpp, fHeld, target, node)};`;
        });
        return {
            cpp: `[&]() -> ${this.heldType(target)} { const std::string ${keyVar} = ${keyCpp}; ${arms.join(" ")} return ${none}; }()`,
            held: target,
        };
    }
    const name = `native_${struct}_at`;
    const read = structOf(kind) !== undefined ? kind : orUndefined(kind);
    const none = this.lackedAs(read, node);
    if (!this.recordReaders.has(struct))
        this.recordReaders.set(
            struct,
            // A switch over the index's integer: one jump.
            [
                `inline ${this.heldType(read)} ${name}(const bbl::js::Ref<native_${struct}>& record, double index) {`,
                `    if (index >= 0.0 && index <= 999999999.0 && index == std::trunc(index)) {`,
                "        switch (static_cast<std::int32_t>(index)) {",
                ...fields.map((field, slot) =>
                    isElidedNeverSetField(structMeta, field)
                        ? `        case ${field.name}: return ${none};`
                        : `        case ${field.name}: return ${this.convert(`record->${nativeFieldName(field.name, slot)}`, kind, read, node)};`,
                ),
                "        default: break;",
                "        }",
                "    }",
                `    return ${none};`,
                "}",
            ].join("\n"),
        );
    const numericIndex =
        indexHeld === "number"
            ? index
            : this.numeric({ cpp: index, held: indexHeld }, node);
    return { cpp: `${name}(${record}, ${numericIndex})`, held: read };
}
