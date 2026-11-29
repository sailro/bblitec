import type { CompileResultParts } from "../compiler/compile-result.js";
import { projectCompileResult } from "../compiler/compile-result.js";
import { createCompilerProgram } from "../compiler/program.js";
import type { CompileOptions, CompileResult } from "../compiler/types.js";
import { emitProgram } from "./emit-cpp.js";
import { engineReach } from "./engine-reach.js";
import { engineStage } from "./engine.js";
import { lowerProgram } from "./frontend.js";
import type { IrProgram, IrStorage } from "./model.js";
import { analyzeStorage } from "./storage.js";

/** An entry through the IR pipeline before spelling: its program, storage, and result parts. */
export interface IrCompilation {
    readonly ir: IrProgram;
    readonly storage: IrStorage;
    /** The result's parts but the C++, which `emitProgram` spells. */
    readonly parts: Omit<CompileResultParts, "render">;
    /** The program's local files (`CompileManifest.inputs`). */
    readonly inputs: string[];
}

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
    // The IR pipeline follows the entry's name; any other option refuses
    // (an empty deployment environment is none).
    const { fileName = "input.ts", environment, ...others } = options;
    const refused = [
        ...(environment && Object.keys(environment).length > 0
            ? ["environment"]
            : []),
        ...Object.entries(others)
            .filter(([, value]) => value !== undefined)
            .map(([option]) => option),
    ];
    if (refused.length > 0)
        throw new Error(
            `The IR pipeline does not compile with the '${refused.join("', '")}' option yet.`,
        );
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
 * tree), its C++ spelled from the IR.
 */
export function compileIrSource(
    source: string,
    options: CompileOptions = {},
): CompileResult {
    const lowered = lowerIrSource(source, options);
    const result = projectCompileResult({
        ...lowered.parts,
        render: () => {
            const cpp = emitProgram(lowered.ir, lowered.storage);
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
