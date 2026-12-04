
export interface DeferredCapabilitySite {
    id: string;
    origin: "dom" | "babylon" | "default-lib" | "css";
    operation: "call" | "construct" | "read" | "write";
    signature: string;
    signatureHash: string;
    file: string;
    line: number;
    column: number;
    start: number;
    end: number;
    kind: string;
    sourceSha256: string;
    realm: "window" | "worker" | "entry";
    timing: "throw" | "reject";
}








