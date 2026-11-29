import { createCompilerProgram } from "../compiler/program.js";
import {
    renderMainIncludes,
    standaloneMainCpp,
} from "../compiler/output-projection.js";
import type { Feature } from "../compiler/types.js";
import { stringLiteral } from "../cpp-literals.js";
import { sceneRegistrationDefinition } from "../engine-operations.js";
import { engineEmission } from "./emit-engine.js";
import { emitProgram, type EngineProgram } from "./emit-cpp.js";
import { lowerProgram } from "./frontend.js";
import { engineStage } from "./engine.js";
import { refuse } from "./refusal.js";
import { analyzeStorage } from "./storage.js";

/**
 * What an engine program compiles with: its window, and the features it
 * reaches, which select the frame's includes. Until the engine stage
 * records the manifest, the features are the entry compiler's.
 */
export interface IrEngineOptions {
    readonly title: string;
    readonly width?: number;
    readonly height?: number;
    readonly features: readonly Feature[];
}

/**
 * Compiles an entry through the IR pipeline in one pass: lower the checked
 * program to IR, fold what generation knows of the browser host and the
 * engine, decide its storage for the whole program, spell C++. An engine
 * program runs in the entry compiler's frame: its includes, the scene
 * registration wrapper and its `main()`.
 */
export function compileIrSource(
    source: string,
    fileName: string,
    options: { readonly engine?: IrEngineOptions } = {},
): { cpp: string } {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    // What generation knows of the browser host and the engine.
    const facts = engineStage(ir);
    const storage = analyzeStorage(ir, checker);
    if (!facts.engine) return { cpp: emitProgram(ir, storage) };
    const window = options.engine;
    if (!window)
        return refuse(
            ir.entry.declaration,
            "An engine program compiles with its window and features (compileIrSource's engine options).",
        );
    const registration = sceneRegistrationDefinition();
    const engine: EngineProgram = {
        facts,
        emission: (engineCpp) =>
            engineEmission({
                title: stringLiteral(window.title),
                width: window.width ?? 1280,
                height: window.height ?? 720,
                engine: engineCpp,
            }),
        frame: {
            head: [
                renderMainIncludes({
                    features: window.features,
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
    return { cpp: emitProgram(ir, storage, engine) };
}
