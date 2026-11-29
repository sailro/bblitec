import { createCompilerProgram } from "../compiler/program.js";
import { emitProgram } from "./emit-cpp.js";
import { lowerProgram } from "./frontend.js";
import { engineStage } from "./engine.js";
import { analyzeStorage } from "./storage.js";

/**
 * Compiles an entry through the IR pipeline in one pass: lower the checked
 * program to IR, fold what generation knows of the browser host and the
 * engine, decide its storage for the whole program, spell C++.
 */
export function compileIrSource(
    source: string,
    fileName: string,
): { cpp: string } {
    const { program, checker, sourceFile } = createCompilerProgram(
        source,
        fileName,
    );
    const ir = lowerProgram(program, checker, sourceFile);
    // What generation knows of the browser host and the engine.
    engineStage(ir, checker);
    return { cpp: emitProgram(ir, analyzeStorage(ir, checker)) };
}
