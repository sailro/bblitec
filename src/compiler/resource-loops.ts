import ts from "typescript";











export interface ParameterizedResourceLoop {
    iterations: number;
}

export type ResourceLoop = ts.ForStatement | ts.ForOfStatement;
