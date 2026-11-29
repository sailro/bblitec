import type { CompileResultParts } from "../compiler/compile-result.js";
import { projectCompileResult } from "../compiler/compile-result.js";
import {
    renderMainIncludes,
    standaloneMainCpp,
} from "../compiler/output-projection.js";
import { createCompilerProgram } from "../compiler/program.js";
import type {
    CompileOptions,
    CompileResult,
    Feature,
} from "../compiler/types.js";
import { compiledWindow } from "../compiler/window-options.js";
import { stringLiteral } from "../cpp-literals.js";
import { sceneRegistrationDefinition } from "../engine-operations.js";
import { emitProgram, type EngineProgram } from "./emit-cpp.js";
import { engineEmission } from "./emit-engine.js";
import { engineReach } from "./engine-reach.js";
import { engineStage, type EngineFacts } from "./engine.js";
import { lowerProgram } from "./frontend.js";
import type { IrProgram, IrStorage } from "./model.js";
import { analyzeStorage } from "./storage.js";

/** An entry through the IR pipeline before spelling: its program, storage, and result parts. */
export interface IrCompilation {
    readonly ir: IrProgram;
    readonly facts: EngineFacts;
    readonly storage: IrStorage;
    /** The result's parts but the C++, which `emitProgram` spells. */
    readonly parts: Omit<CompileResultParts, "render">;
    /** The program's local files (`CompileManifest.inputs`). */
    readonly inputs: string[];
}

/**
 * The compile options the IR pipeline takes: those it follows (the entry's
 * name, its window), and those only a construct it does not lower yet
 * reads, which refuses at its site: the deployment's public URL and
 * public directory (asset URLs and files), the page's search (reads of
 * `location.search`). Any other option refuses.
 */
const TAKEN_OPTIONS: ReadonlySet<string> = new Set([
    "fileName",
    "title",
    "width",
    "height",
    "publicUrl",
    "publicDir",
    "search",
    "initialSearch",
]);

/**
 * Lowers an entry through the IR pipeline up to spelling: the checked
 * program to IR, what generation knows of the browser host and the
 * engine folded in, the engine reach recorded through the entry
 * compiler's owners, storage decided for the whole program.
 */
export function lowerIrSource(
    source: string,
    options: CompileOptions = {},
): IrCompilation {
    // An empty deployment environment is none.
    const { environment, ...others } = options;
    const refused = [
        ...(environment && Object.keys(environment).length > 0
            ? ["environment"]
            : []),
        ...Object.entries(others)
            .filter(
                ([option, value]) =>
                    value !== undefined && !TAKEN_OPTIONS.has(option),
            )
            .map(([option]) => option),
    ];
    if (refused.length > 0)
        throw new Error(
            `The IR pipeline does not compile with the '${refused.join("', '")}' option yet.`,
        );
    const fileName = options.fileName ?? "input.ts";
    const { program, checker, sourceFile, localFiles } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    // What generation knows of the browser host and the engine.
    const facts = engineStage(ir, checker);
    const reach = engineReach(ir, facts, sourceFile, fileName);
    return {
        ir,
        facts,
        storage: analyzeStorage(ir, checker),
        parts: {
            features: reach.features,
            featureSites: reach.featureSites,
            records: (features) =>
                reach.sceneManifest.manifestRecords(
                    reach.adaptations(features),
                ),
            source: fileName,
            assets: [],
            assetPayloads: new Map(),
        },
        inputs: localFiles,
    };
}

/**
 * Compiles an entry through the IR pipeline: the compile result the entry
 * compiler's writers write (`main.cpp`, `manifest.json`, the generated
 * tree), its C++ spelled from the IR. An engine program runs in the entry
 * compiler's frame: the includes its reached features select, the scene
 * registration wrapper and its `main()`, in the window its options open.
 */
export function compileIrSource(
    source: string,
    options: CompileOptions = {},
): CompileResult {
    const lowered = lowerIrSource(source, options);
    const window = compiledWindow(options);
    const result = projectCompileResult({
        ...lowered.parts,
        render: (features) => {
            const cpp = emitProgram(
                lowered.ir,
                lowered.storage,
                lowered.facts.engine
                    ? engineProgram(lowered.facts, window, features)
                    : undefined,
            );
            return {
                cpp,
                files: new Map([["main.cpp", cpp]]),
                sourceUnits: [
                    { source: lowered.parts.source, path: "main.cpp" },
                ],
            };
        },
    });
    result.manifest.inputs = lowered.inputs;
    return result;
}

/** What emission takes of an engine program: its facts, its window, the frame its features select. */
function engineProgram(
    facts: EngineFacts,
    window: ReturnType<typeof compiledWindow>,
    features: readonly Feature[],
): EngineProgram {
    const registration = sceneRegistrationDefinition();
    return {
        facts,
        emission: (engineCpp) =>
            engineEmission({
                title: stringLiteral(window.title),
                width: window.width,
                height: window.height,
                engine: engineCpp,
            }),
        frame: {
            head: [
                renderMainIncludes({
                    features: [...features],
                    jsDataReached: false,
                    imageDecodeReached: false,
                    jsRandomReached: false,
                    throwReached: false,
                    postProcessCompositeCount: 0,
                    screenSpaceTaskCount: 0,
                }),
                "namespace bblscene {",
                "",
                registration.prototype,
                "",
                ...registration.lines,
                "",
                "}  // namespace bblscene",
                "",
            ].join("\n"),
            main: (entry) => standaloneMainCpp({ body: entry }),
        },
    };
}
