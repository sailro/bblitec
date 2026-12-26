/** The functions a pass over the program makes of its own. */
import ts from "typescript";
import { freshFunctionId, freshLocalId } from "./model.js";
import type { IrExpression, IrFunction, IrLocal, IrProgram } from "./model.js";

export class CreatedFunctions {
    private readonly made: IrFunction[] = [];
    /** The next ids, read from the program once one is needed. */
    private functionId: number | undefined;
    private localId: number | undefined;

    constructor(private readonly program: IrProgram) {}

    /** A function of no parameter and no statement yet, standing for `declaration`. */
    create(
        name: string,
        declaration: ts.Node,
        returnType: ts.Type,
    ): IrFunction {
        this.functionId ??= freshFunctionId(this.program.functions);
        const fn: IrFunction = {
            id: this.functionId++,
            name,
            declaration,
            parameters: [],
            locals: [],
            captures: [],
            body: { statements: [] },
            returnType,
            async: false,
            generator: false,
        };
        this.made.push(fn);
        return fn;
    }

    /** A variable of `fn`. */
    local(
        fn: IrFunction,
        name: string,
        type: ts.Type,
        reassigned = false,
    ): IrLocal {
        const local = this.variable(fn, name, type, reassigned);
        fn.locals.push(local);
        return local;
    }

    /** The next parameter of `fn`. */
    parameter(fn: IrFunction, name: string, type: ts.Type): IrLocal {
        const local = this.variable(fn, name, type, false);
        fn.parameters.push({ local, rest: false });
        return local;
    }

    /** Gives the program the functions made. */
    add(): void {
        if (this.made.length > 0)
            this.program.functions = [...this.program.functions, ...this.made];
    }

    private variable(
        fn: IrFunction,
        name: string,
        type: ts.Type,
        reassigned: boolean,
    ): IrLocal {
        this.localId ??= freshLocalId(this.program);
        return {
            id: this.localId++,
            name,
            type,
            declaration: fn.declaration,
            function: fn,
            captured: false,
            reassigned,
        };
    }
}

/** The library's `Function`, the type of a closure a pass makes. */
export function functionType(checker: ts.TypeChecker): ts.Type | undefined {
    const symbol = checker.resolveName(
        "Function",
        undefined,
        ts.SymbolFlags.Interface,
        false,
    );
    return symbol && checker.getDeclaredTypeOfSymbol(symbol);
}

/** A read of `local` where `node` stands. */
export const readLocal = (node: ts.Node, local: IrLocal): IrExpression => ({
    node,
    type: local.type,
    kind: "local",
    local,
});
